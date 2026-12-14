"""Owner-scoped, consume-on-read Browser Context Protocol storage.

The companion plugin receives Browser Context Protocol (BCP) v2 turn
messages as untrusted user content.  A record is therefore bound to the
trusted Hermes execution owner before it can be observed or consumed by a
tool.  The process-local store is TTL- and LRU-bounded and deliberately has
no unscoped "latest context" accessor.
"""

from __future__ import annotations

from collections import OrderedDict
from copy import deepcopy
from dataclasses import dataclass, field
import hashlib
import hmac
import json
import re
import secrets
import threading
from time import time
from typing import Any, Callable, Optional

from .journal import BrowserContextJournal

BCP_TURN_PROTOCOL_ID = "hermes.browser.turn.v2"
BCP_CONTEXT_PROTOCOL_ID = "hermes.browser.context.v1"
DEFAULT_TTL_SECONDS = 300.0
DEFAULT_MAX_ENTRIES = 100
DEFAULT_MAX_ENTRIES_PER_PRINCIPAL = 10
DEFAULT_MAX_EVENTS = 200
DEFAULT_RECEIPT_LIMIT = 8
# An uploaded envelope waits for the owning session's next reference turn for as
# long as a stored record lives; one slot per session, a few sessions at most.
DEFAULT_UPLOAD_TTL_SECONDS = 300.0
DEFAULT_MAX_UPLOAD_SESSIONS = 20
_DURABLE_RECEIPTS_KEY = "receipts_v1"
# The exact fields one persisted receipt row may carry. Anything else (args, results, page text)
# is a forbidden field and drops the row on read rather than reaching a caller.
_DURABLE_RECEIPT_KEYS = frozenset({
    "tool_name", "ok", "duration_ms", "controller_id",
    "tab_id", "document_generation", "observed_at",
})
_MAX_BCP_TURN_CHARS = 64_000
_MAX_IDENTIFIER_CHARS = 256

_UNAVAILABLE = {"available": False, "reason": "Browser context unavailable."}


class MalformedDurableReceiptState(RuntimeError):
    """Persisted companion receipt state this build cannot read (strict validation only).

    ``register()`` catches only this subclass, so a ``RuntimeError`` raised by the host's state
    backend (a failing ``get`` or ``set``) still surfaces like any other backend error instead of
    being reported as damaged receipt state.
    """

# Browser-supplied metadata that is copied into diagnostics, receipts and the
# journal must look like an opaque identifier: a UUID, a hex hash or a short
# slug.  The extension redacts the whole envelope before sending it, but this
# plugin does not rely on that: anything with spaces, URL punctuation, redaction
# placeholders or a well-known credential prefix is dropped instead of being
# persisted or shown to the agent.
_OPAQUE_UUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_OPAQUE_HEX = re.compile(r"[0-9a-fA-F]{8,128}")
_OPAQUE_SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:\-]{0,63}")
_CREDENTIAL_SHAPE = re.compile(
    r"(?i)^(?:(?:sk|pk|rk|api|key|tok|token|secret|pass|pwd|bearer|basic|auth)[-_.:]"
    r"|gh[pousr]_|github_pat_|xox[abprs]-|akia[0-9a-z]{8}|asia[0-9a-z]{8}|eyj[a-z0-9_-]{6})"
)

# Per-process salt: owner correlation values shown to the agent cannot be
# brute-forced back into a private session id, yet stay stable within a run.
_FINGERPRINT_SALT = secrets.token_bytes(16)


@dataclass(frozen=True)
class ContextOwner:
    """Trusted Hermes execution identity for a browser context record."""

    principal_id: str
    session_id: str
    turn_id: str
    task_id: str


def _trusted_identifier(value: Any) -> str:
    """Normalize one trusted hook value without consulting model/tool input."""
    if value is None:
        return ""
    value = str(value).strip()
    return value[:_MAX_IDENTIFIER_CHARS]


def owner_from_hook_kwargs(kwargs: dict[str, Any]) -> ContextOwner | None:
    """Build an owner only from trusted Hermes hook kwargs.

    Tool arguments and browser-provided BCP data are intentionally ignored.
    Session, turn, and task IDs are required because they are the trusted
    execution identifiers shared by pre-LLM, pre-tool, and post-tool hooks.
    """
    session_id = _trusted_identifier(kwargs.get("session_id"))
    turn_id = _trusted_identifier(kwargs.get("turn_id"))
    task_id = _trusted_identifier(kwargs.get("task_id"))
    if not session_id or not turn_id or not task_id:
        return None
    return ContextOwner(
        principal_id=f"session:{session_id}",
        session_id=session_id,
        turn_id=turn_id,
        task_id=task_id,
    )


def _is_plain_dict(value: Any) -> bool:
    return isinstance(value, dict)


def _is_string_list(value: Any) -> bool:
    return isinstance(value, list)


def _bounded_identifier(value: Any, limit: int = 160) -> str:
    """Return ``value`` only when it is a short opaque token, else ``""``."""
    if not isinstance(value, str) or not value or len(value) > limit:
        return ""
    if _OPAQUE_UUID.fullmatch(value) or _OPAQUE_HEX.fullmatch(value):
        return value
    if _OPAQUE_SLUG.fullmatch(value) and not _CREDENTIAL_SHAPE.match(value):
        return value
    return ""


def _unknown_control() -> dict[str, Any]:
    return {
        "availability": "unknown",
        "lease_owned": False,
        "controller_id": "",
        "browser_profile_id": "",
        "tab_id": 0,
        "frame_id": 0,
        "document_generation": 0,
    }


def _normalize_browser_control(value: Any) -> dict[str, Any]:
    """Retain only validated historical control metadata from an untrusted turn."""
    if not isinstance(value, dict):
        return _unknown_control()
    availability = value.get("availability")
    if value.get("route") == "extension-controller" and availability == "unsupported":
        # The gateway has no extension control; no exclusivity rule rides on this state.
        return {**_unknown_control(), "availability": "unsupported"}
    if value.get("route") != "extension-controller" or value.get("isolated_fallback") != "forbidden":
        return _unknown_control()
    if availability == "unavailable":
        return {**_unknown_control(), "availability": "unavailable"}
    if availability == "not_requested":
        # Hermes Control was off for this turn: an explicit "off" record, not an unknown one.
        return {**_unknown_control(), "availability": "not_requested"}
    if availability != "available":
        return _unknown_control()
    controller_id = _bounded_identifier(value.get("controller_id"))
    browser_profile_id = _bounded_identifier(value.get("browser_profile_id"))
    tab_id = value.get("tab_id")
    frame_id = value.get("frame_id")
    document_generation = value.get("document_generation")
    lease_owned = value.get("lease_owned")
    integer_values = (tab_id, frame_id, document_generation)
    if (
        not controller_id
        or not browser_profile_id
        or any(isinstance(item, bool) or not isinstance(item, int) for item in integer_values)
        or tab_id <= 0
        or frame_id < 0
        or document_generation <= 0
        or not isinstance(lease_owned, bool)
    ):
        return _unknown_control()
    return {
        "availability": "available",
        "lease_owned": lease_owned,
        "controller_id": controller_id,
        "browser_profile_id": browser_profile_id,
        "tab_id": tab_id,
        "frame_id": frame_id,
        "document_generation": document_generation,
    }


def parse_bcp_v2_turn(text: str) -> dict[str, Any] | None:
    """Return a normalized BCP v2 browser payload, or ``None`` fail-closed.

    The current user message must be one JSON BCP v2 turn envelope.  Legacy
    prose blocks, reference-only turns, malformed JSON, and arbitrary JSON
    objects are deliberately not cached.
    """
    raw = str(text or "")
    if not raw or len(raw) > _MAX_BCP_TURN_CHARS:
        return None
    try:
        envelope = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    if not _is_plain_dict(envelope) or envelope.get("protocol") != BCP_TURN_PROTOCOL_ID:
        return None

    human_input = envelope.get("human_input")
    browser_context = envelope.get("browser_context")
    attachment_context = envelope.get("attachment_context")
    receipt = envelope.get("source_receipt")
    if not all(_is_plain_dict(value) for value in (human_input, browser_context, attachment_context, receipt)):
        return None
    if human_input.get("source") != "composer" or not isinstance(human_input.get("text"), str):
        return None
    if not _is_string_list(attachment_context.get("items")):
        return None
    if receipt.get("protocol") != BCP_TURN_PROTOCOL_ID or receipt.get("version") != 2:
        return None
    if browser_context.get("delivery") != "full" or receipt.get("delivery") != "full":
        return None

    payload = browser_context.get("payload")
    if not _is_plain_dict(payload) or payload.get("protocol") != BCP_CONTEXT_PROTOCOL_ID:
        return None
    if not all(_is_plain_dict(payload.get(key)) for key in ("contextScope", "settings", "activeTab", "pageContext")):
        return None
    if not _is_string_list(payload.get("tabs")) or not _is_string_list(payload.get("selectedTabs")):
        return None

    context_hash = receipt.get("context_hash", "")
    if not isinstance(context_hash, str):
        return None
    scope = payload["contextScope"].get("mode", "unknown")
    if not isinstance(scope, str):
        return None
    context_hash = _bounded_identifier(context_hash, 80)
    scope = _bounded_identifier(scope, 80) or "unknown"

    # json.loads already created only JSON-safe values. Deep-copy so a caller
    # cannot mutate a cached payload after this function returns.
    return {
        "payload": deepcopy(payload),
        "browser_control": _normalize_browser_control(envelope.get("browser_control")),
        "provenance": {
            "protocol": BCP_TURN_PROTOCOL_ID,
            "delivery": "full",
            "context_hash": context_hash,
        },
        "payload_hash": context_hash,
        "scope": scope,
    }


def parse_bcp_v2_reference(text: str) -> str | None:
    """Return the context hash of a valid BCP v2 *reference* turn, else ``None``.

    A reference turn carries no payload, only the hash of context the extension
    sent earlier.  The hash is what lets an uploaded envelope be adopted for the
    turn: a turn that names the same hash asked for exactly that context.
    """
    raw = str(text or "")
    if not raw or len(raw) > _MAX_BCP_TURN_CHARS:
        return None
    try:
        envelope = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    if not _is_plain_dict(envelope) or envelope.get("protocol") != BCP_TURN_PROTOCOL_ID:
        return None
    browser_context = envelope.get("browser_context")
    receipt = envelope.get("source_receipt")
    if not _is_plain_dict(browser_context) or not _is_plain_dict(receipt):
        return None
    if receipt.get("protocol") != BCP_TURN_PROTOCOL_ID or receipt.get("version") != 2:
        return None
    if browser_context.get("delivery") != "reference" or receipt.get("delivery") != "reference":
        return None
    named = _bounded_identifier(browser_context.get("context_hash"), 80)
    if not named or named != _bounded_identifier(receipt.get("context_hash"), 80):
        return None
    return named


def _principal_fingerprint(owner: ContextOwner) -> str:
    """Return a diagnostic-safe owner correlation value, never a raw ID."""
    return hmac.new(_FINGERPRINT_SALT, owner.principal_id.encode("utf-8"), hashlib.sha256).hexdigest()[:16]


def _owner_fingerprint(owner: ContextOwner) -> str:
    """Bind durable diagnostics to the exact trusted execution owner tuple."""
    material = "\0".join((owner.principal_id, owner.session_id, owner.turn_id, owner.task_id))
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


@dataclass
class BrowserContextRecord:
    """One opaque capability bound to one trusted Hermes owner tuple."""

    context_id: str
    owner: ContextOwner
    payload: dict[str, Any] | None
    provenance: dict[str, Any]
    payload_hash: str
    scope: str
    browser_control: dict[str, Any]
    created_at: float
    expires_at: float
    consumed_at: float | None = None

    @property
    def consumed(self) -> bool:
        return self.consumed_at is not None


@dataclass
class _UploadedContext:
    """One validated envelope waiting for its session's next reference turn."""

    normalized: dict[str, Any]
    created_at: float
    expires_at: float


@dataclass
class _StoredEvent:
    name: str
    data: dict[str, Any]
    owner: ContextOwner
    ts: float


@dataclass
class BrowserContextStore:
    """Thread-safe owner-scoped cache for BCP v2 browser context records."""

    ttl_seconds: float = DEFAULT_TTL_SECONDS
    max_entries: int = DEFAULT_MAX_ENTRIES
    max_entries_per_principal: int = DEFAULT_MAX_ENTRIES_PER_PRINCIPAL
    max_events: int = DEFAULT_MAX_EVENTS
    upload_ttl_seconds: float = DEFAULT_UPLOAD_TTL_SECONDS
    max_upload_sessions: int = DEFAULT_MAX_UPLOAD_SESSIONS
    clock: Callable[[], float] = time
    _records: OrderedDict[str, BrowserContextRecord] = field(default_factory=OrderedDict, init=False, repr=False)
    _events: list[_StoredEvent] = field(default_factory=list, init=False, repr=False)
    _uploads: OrderedDict[tuple[str, str, str], _UploadedContext] = field(default_factory=OrderedDict, init=False, repr=False)
    # Host-provided profile state (Hermes' profile-scoped KV). Assumed to be a plain local mapping
    # that never calls back into this store: its ``get``/``set`` are invoked while ``_lock`` is
    # held (configure, record, receipts). If it ever becomes a remote or callback-based store,
    # the lock-internal I/O has to be revisited.
    _durable_state: Any = field(default=None, init=False, repr=False)
    _durable_receipts_enabled: bool = field(default=False, init=False, repr=False)
    _receipt_limit: int = field(default=DEFAULT_RECEIPT_LIMIT, init=False, repr=False)
    _journal: Optional[BrowserContextJournal] = field(default=None, init=False, repr=False)
    _lock: threading.RLock = field(default_factory=threading.RLock, init=False, repr=False)
    _stop: threading.Event = field(default_factory=threading.Event, init=False, repr=False)
    _expiry: threading.Thread = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self._expiry = threading.Thread(
            target=self._expire_loop,
            name="browser-context-expiry",
            daemon=True,
        )
        self._expiry.start()

    def _expire_loop(self) -> None:
        while not self._stop.wait(0.05):
            with self._lock:
                now = self._now()
                self._prune_expired_locked(now)
                self._prune_uploads_locked(now)

    def close(self) -> None:
        """Drop cached payloads and stop the idle expiry worker."""
        self._stop.set()
        self._expiry.join(timeout=1)
        with self._lock:
            for record in self._records.values():
                record.payload = None
            for upload in self._uploads.values():
                if isinstance(upload.normalized, dict):
                    upload.normalized["payload"] = None
            self._records.clear()
            self._uploads.clear()

    def _now(self) -> float:
        return float(self.clock())

    @staticmethod
    def _normalize_receipt_limit(value: Any) -> int:
        try:
            return max(1, min(int(value), DEFAULT_RECEIPT_LIMIT))
        except (TypeError, ValueError):
            return DEFAULT_RECEIPT_LIMIT

    @staticmethod
    def _valid_durable_receipt_row(row: Any) -> Optional[dict[str, Any]]:
        """One validated row as a deep copy, or ``None`` when the row cannot be trusted."""
        if not isinstance(row, dict) or set(row) != {"owner", "receipt"}:
            return None
        owner = row.get("owner")
        receipt = row.get("receipt")
        if not isinstance(owner, str) or len(owner) != 64 or not isinstance(receipt, dict):
            return None
        if set(receipt) != _DURABLE_RECEIPT_KEYS:
            return None
        if (
            not isinstance(receipt["tool_name"], str)
            or not isinstance(receipt["ok"], bool)
            or isinstance(receipt["duration_ms"], bool)
            or not isinstance(receipt["duration_ms"], int)
            or not isinstance(receipt["controller_id"], str)
            or isinstance(receipt["tab_id"], bool)
            or not isinstance(receipt["tab_id"], int)
            or isinstance(receipt["document_generation"], bool)
            or not isinstance(receipt["document_generation"], int)
            or isinstance(receipt["observed_at"], bool)
            or not isinstance(receipt["observed_at"], (int, float))
        ):
            return None
        return deepcopy(row)

    @classmethod
    def _validate_durable_receipts(cls, value: Any, *, strict: bool = True) -> list[dict[str, Any]]:
        """Every row of the persisted receipt state that validates; ``strict`` says what damage does.

        Persisted state is written by one version and read back by whatever starts next, so an
        interrupted write, a downgrade or a schema change can leave a row this build cannot read.

        ``strict`` is for ``configure_durable_state``, the one read at registration: it raises
        :class:`MalformedDurableReceiptState` (a ``RuntimeError``), so a damaged state stays
        visible and untouched for whoever has to look at it instead of being quietly replaced
        with fresh receipts. The runtime paths (recording and reading receipts)
        are not strict — a row that appeared after a clean start must not make every later tool
        receipt raise — so they skip it, and the next recorded receipt writes the cleaned list back.
        Either way nothing unvalidated is returned: rows are re-validated deep copies, and a row
        carrying a field outside the receipt schema (args, results, page text) is dropped like any
        other bad row.
        """
        if value is None:
            return []
        if not isinstance(value, list):
            if strict:
                raise MalformedDurableReceiptState(
                    "Malformed durable companion receipt state: root must be a list")
            return []
        rows: list[dict[str, Any]] = []
        for item in value:
            row = cls._valid_durable_receipt_row(item)
            if row is None:
                if strict:
                    raise MalformedDurableReceiptState(
                        "Malformed durable companion receipt state: invalid row")
                continue
            rows.append(row)
        return rows

    def detach_durable_state(self) -> None:
        """Stop using durable receipts without reading or writing the persisted state."""
        with self._lock:
            self._durable_state = None
            self._durable_receipts_enabled = False

    def configure_durable_state(self, state: Any, *, enabled: bool, receipt_limit: Any = 8) -> None:
        """Attach Hermes-owned profile state after validating it without mutation.

        A damaged state raises here and is left exactly as found — the caller decides whether the
        plugin runs without durable receipts (``register()`` does) or refuses outright. The whole
        call runs under the store lock and is all-or-nothing: on any failure (malformed state, a
        failing ``state.get`` or trim ``state.set``) the store is left detached, so a binding from
        an earlier registration never stays armed and no half-configured binding is visible. A
        reader or recorder running concurrently sees either the previous binding or the new one,
        never a mix.
        """
        with self._lock:
            try:
                rows = self._validate_durable_receipts(state.get(_DURABLE_RECEIPTS_KEY, default=[]))
                limit = self._normalize_receipt_limit(receipt_limit)
                if len(rows) > limit:
                    state.set(_DURABLE_RECEIPTS_KEY, rows[-limit:])
                self._durable_state = state
                self._durable_receipts_enabled = enabled is True
                self._receipt_limit = limit
            except BaseException:
                # Detach while still holding the lock the failed attempt took, so a concurrent
                # record can never observe the old binding between the failure and the detach.
                self._durable_state = None
                self._durable_receipts_enabled = False
                raise

    def configure_journal(self, data_dir: Any = None, *, max_rows: Any = 500) -> None:
        """Attach the metadata-only rotation journal (Phase 8 Task 31).

        ``data_dir`` may be a :class:`pathlib.Path`-compatible durable
        directory (mode 0600 on the journal file where supported) or
        ``None`` for a memory-only journal.  Journaling records metadata
        rows about stored context; it never authorizes ``browser_get_context``
        and never holds payload bytes.
        """
        try:
            bounded = max(1, min(int(max_rows), 500))
        except (TypeError, ValueError):
            bounded = 500
        journal = BrowserContextJournal(max_rows=bounded)
        if data_dir is not None:
            try:
                from pathlib import Path

                journal = BrowserContextJournal(
                    max_rows=bounded,
                    data_dir=Path(data_dir),
                )
            except Exception:
                journal = BrowserContextJournal(max_rows=bounded)
        with self._lock:
            self._journal = journal

    def _prune_expired_locked(self, now: float) -> None:
        for context_id, record in list(self._records.items()):
            if record.expires_at <= now:
                record.payload = None
                del self._records[context_id]

    def _evict_locked(self) -> None:
        max_entries = max(1, int(self.max_entries))
        max_per_principal = max(1, int(self.max_entries_per_principal))
        while len(self._records) > max_entries:
            _context_id, record = self._records.popitem(last=False)
            record.payload = None

        principals = {record.owner.principal_id for record in self._records.values()}
        for principal_id in principals:
            while sum(record.owner.principal_id == principal_id for record in self._records.values()) > max_per_principal:
                for context_id, record in self._records.items():
                    if record.owner.principal_id == principal_id:
                        record.payload = None
                        del self._records[context_id]
                        break

    @staticmethod
    def _metadata(record: BrowserContextRecord) -> dict[str, Any]:
        return {
            "available": True,
            "context_id": record.context_id,
            "protocol": record.provenance["protocol"],
            "payload_hash": record.payload_hash,
            "scope": record.scope,
            "created_at": record.created_at,
            "expires_at": record.expires_at,
        }

    def put_bcp_v2(self, text: str, owner: ContextOwner) -> dict[str, Any]:
        """Validate and store one BCP v2 full-context turn for ``owner``."""
        normalized = parse_bcp_v2_turn(text)
        if normalized is None:
            return dict(_UNAVAILABLE)
        return self._store_normalized(normalized, owner)

    def _store_normalized(self, normalized: dict[str, Any], owner: ContextOwner) -> dict[str, Any]:
        """Bind one already-validated payload to the trusted ``owner``."""
        now = self._now()
        ttl = max(0.0, float(self.ttl_seconds))
        record = BrowserContextRecord(
            context_id=secrets.token_hex(16),
            owner=owner,
            payload=normalized["payload"],
            provenance=normalized["provenance"],
            payload_hash=normalized["payload_hash"],
            scope=normalized["scope"],
            browser_control=normalized["browser_control"],
            created_at=now,
            expires_at=now + ttl,
        )
        with self._lock:
            self._prune_expired_locked(now)
            self._records[record.context_id] = record
            self._evict_locked()
            self._record_event_locked(
                "browser.context.updated",
                {"protocol": record.provenance["protocol"], "scope": record.scope},
                owner,
                now,
            )
            self._record_journal_locked(record, owner, now)
            return self._metadata(record)

    # -- Side-channel upload (the extension's HTTP route) ------------------
    #
    # An upload names a session, not an execution owner: the owner tuple needs a
    # turn and task id that only Hermes' hooks know.  So the validated envelope
    # waits in a bounded session-and-hash shelf and is bound to an owner only when a
    # trusted hook sees a reference turn for that same session naming the same
    # context hash.  Tools still reach it only through the owner-scoped record,
    # the opaque context id and the one-shot lease.

    def _prune_uploads_locked(self, now: float) -> None:
        for session_id, upload in list(self._uploads.items()):
            if upload.expires_at <= now:
                upload.normalized["payload"] = None
                del self._uploads[session_id]

    def put_session_upload(self, session_id: Any, text: str) -> dict[str, Any]:
        """Validate one uploaded BCP v2 full-context envelope for ``session_id``.

        Returns metadata only (never the payload), or the unavailable answer when
        the session id is unusable or the envelope is not a valid full turn.
        """
        session = _trusted_identifier(session_id)
        normalized = parse_bcp_v2_turn(text) if session else None
        if normalized is None or not normalized["payload_hash"]:
            return dict(_UNAVAILABLE)
        now = self._now()
        ttl = max(0.0, float(self.upload_ttl_seconds))
        upload = _UploadedContext(normalized=normalized, created_at=now, expires_at=now + ttl)
        with self._lock:
            self._prune_uploads_locked(now)
            self._uploads[(session, normalized["payload_hash"], secrets.token_hex(16))] = upload
            while len(self._uploads) > max(1, int(self.max_upload_sessions)):
                _oldest, dropped = self._uploads.popitem(last=False)
                dropped.normalized["payload"] = None
            return {
                "available": True,
                "protocol": normalized["provenance"]["protocol"],
                "payload_hash": normalized["payload_hash"],
                "scope": normalized["scope"],
                "created_at": upload.created_at,
                "expires_at": upload.expires_at,
            }

    def adopt_upload_for_owner(self, text: str, owner: ContextOwner) -> dict[str, Any]:
        """Bind a waiting upload to ``owner`` when this turn names its hash.

        ``text`` is the trusted current user message.  Only a valid reference
        turn whose context hash equals the upload's, in the same session the
        hook reports, adopts it; anything else leaves the shelf untouched.
        """
        named = parse_bcp_v2_reference(text)
        if named is None:
            return dict(_UNAVAILABLE)
        now = self._now()
        with self._lock:
            self._prune_uploads_locked(now)
            key = next((key for key in self._uploads if key[0] == owner.session_id and key[1] == named), None)
            if key is None:
                return dict(_UNAVAILABLE)
            upload = self._uploads.pop(key)
            normalized = upload.normalized
        return self._store_normalized(normalized, owner)

    def session_status(self, session_id: Any) -> dict[str, Any]:
        """Counts, ages and the hash of what is held for one session. Metadata only."""
        session = _trusted_identifier(session_id)
        now = self._now()
        held: list[BrowserContextRecord] = []
        consumed = 0
        pending: dict[str, Any] = {"present": False}
        with self._lock:
            self._prune_expired_locked(now)
            self._prune_uploads_locked(now)
            if session:
                for record in self._records.values():
                    if record.owner.session_id != session:
                        continue
                    if record.consumed or record.payload is None:
                        consumed += 1
                    else:
                        held.append(record)
                upload = next((upload for key, upload in reversed(self._uploads.items()) if key[0] == session), None)
                if upload is not None:
                    pending = {
                        "present": True,
                        "payload_hash": upload.normalized["payload_hash"],
                        "scope": upload.normalized["scope"],
                        "age_ms": max(0, int((now - upload.created_at) * 1000)),
                        "expires_in_ms": max(0, int((upload.expires_at - now) * 1000)),
                    }
        newest = max(held, key=lambda record: record.created_at) if held else None
        oldest = min(held, key=lambda record: record.created_at) if held else None
        return {
            "held": len(held),
            "consumed": consumed,
            "payload_hash": newest.payload_hash if newest else "",
            "scope": newest.scope if newest else "",
            "newest_age_ms": max(0, int((now - newest.created_at) * 1000)) if newest else None,
            "oldest_age_ms": max(0, int((now - oldest.created_at) * 1000)) if oldest else None,
            "expires_in_ms": max(0, int((newest.expires_at - now) * 1000)) if newest else None,
            "pending_upload": pending,
            "live": False,
        }

    def status_for_owner(self, owner: ContextOwner) -> dict[str, Any]:
        """Return current-owner metadata only; this never consumes payload."""
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            for context_id in reversed(self._records):
                record = self._records[context_id]
                if record.owner == owner and not record.consumed and record.payload is not None:
                    self._records.move_to_end(context_id)
                    return self._metadata(record)
        return dict(_UNAVAILABLE)

    def _latest_record_for_owner_locked(self, owner: ContextOwner) -> BrowserContextRecord | None:
        for context_id in reversed(self._records):
            record = self._records[context_id]
            if record.owner == owner and not record.consumed and record.payload is not None:
                return record
        return None

    def control_status_for_owner(self, owner: ContextOwner) -> dict[str, Any]:
        """Return historical envelope truth only; never query or authorize control."""
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            record = self._latest_record_for_owner_locked(owner)
            if record is None:
                return dict(_UNAVAILABLE)
            return {
                "context_id": record.context_id,
                "observed_at": record.created_at,
                "age_ms": max(0, int((now - record.created_at) * 1000)),
                "live": False,
                "control": deepcopy(record.browser_control),
            }

    def record_tool_receipt(
        self,
        owner: ContextOwner,
        *,
        tool_name: Any,
        ok: Any,
        duration_ms: Any,
        forbidden: Any = None,
    ) -> dict[str, Any]:
        """Persist one bounded redacted receipt; ``forbidden`` is never inspected."""
        del forbidden
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            record = self._latest_record_for_owner_locked(owner)
            control = record.browser_control if record is not None else _unknown_control()
            try:
                duration = max(0, min(int(duration_ms), 3_600_000))
            except (TypeError, ValueError):
                duration = 0
            receipt = {
                "tool_name": str(tool_name or "unknown")[:120],
                "ok": ok is True,
                "duration_ms": duration,
                "controller_id": _bounded_identifier(control.get("controller_id")),
                "tab_id": int(control.get("tab_id") or 0),
                "document_generation": int(control.get("document_generation") or 0),
                "observed_at": now,
            }
            if self._durable_receipts_enabled and self._durable_state is not None:
                rows = self._validate_durable_receipts(
                    self._durable_state.get(_DURABLE_RECEIPTS_KEY, default=[]),
                    strict=False,
                )
                rows.append({"owner": _owner_fingerprint(owner), "receipt": receipt})
                self._durable_state.set(_DURABLE_RECEIPTS_KEY, rows[-self._receipt_limit :])
            return deepcopy(receipt)

    def receipts_for_owner(self, owner: ContextOwner, limit: Any = 8) -> list[dict[str, Any]]:
        with self._lock:
            if not self._durable_receipts_enabled or self._durable_state is None:
                return []
            rows = self._validate_durable_receipts(
                self._durable_state.get(_DURABLE_RECEIPTS_KEY, default=[]),
                strict=False,
            )
            bounded = self._normalize_receipt_limit(limit)
            owner_key = _owner_fingerprint(owner)
            return [deepcopy(row["receipt"]) for row in rows if row["owner"] == owner_key][-bounded:]

    def consume_for_owner(self, context_id: str, owner: ContextOwner) -> dict[str, Any] | None:
        """Atomically consume ``context_id`` only for its exact trusted owner."""
        if not isinstance(context_id, str) or len(context_id) != 32:
            return None
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            record = self._records.get(context_id)
            if record is None or record.owner != owner or record.consumed or record.payload is None:
                return None
            payload = record.payload
            record.payload = None
            record.consumed_at = now
            self._records.move_to_end(context_id)
            self._record_event_locked("browser.context.consumed", {}, owner, now)
            return {
                **self._metadata(record),
                "payload": payload,
                "provenance": deepcopy(record.provenance),
            }

    def clear_for_owner(self, owner: ContextOwner) -> dict[str, Any]:
        """Remove only records owned by the exact current execution tuple."""
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            for context_id, record in list(self._records.items()):
                if record.owner == owner:
                    record.payload = None
                    del self._records[context_id]
            self._record_event_locked("browser.context.cleared", {}, owner, now)
        return dict(_UNAVAILABLE)

    def _record_event_locked(self, name: str, data: dict[str, Any], owner: ContextOwner, now: float) -> None:
        self._events.append(_StoredEvent(name=name, data=deepcopy(data), owner=owner, ts=now))
        if len(self._events) > max(1, int(self.max_events)):
            del self._events[: len(self._events) - max(1, int(self.max_events))]

    def _record_journal_locked(
        self,
        record: BrowserContextRecord,
        owner: ContextOwner,
        now: float,
    ) -> None:
        """Append one metadata-only journal row for a stored record.

        Only fields from the validated record metadata and its
        ``browser_control`` subset participate; page text, DOM, typed
        values, arguments, and results are structurally absent.  Journaling
        is best-effort: a failure never fails the store itself, and it
        never grants any context capability.
        """
        journal = self._journal
        if journal is None:
            return
        control = record.browser_control if isinstance(record.browser_control, dict) else {}
        try:
            journal.record(
                owner,
                {
                    "ts": now,
                    "context_id": record.context_id,
                    "payload_hash": record.payload_hash[:80],
                    "scope": record.scope[:80] or "unknown",
                    "controller_id": _bounded_identifier(control.get("controller_id")),
                    "browser_profile_id": _bounded_identifier(
                        control.get("browser_profile_id")
                    ),
                    "tab_id": int(control.get("tab_id") or 0),
                    "lease_owned": control.get("lease_owned") is True,
                    "delivery": record.provenance.get("delivery", "full")[:40],
                },
            )
        except Exception:
            # Diagnostics must never break the trusted store path.
            return

    def journal_for_owner(self, owner: ContextOwner, limit: Any = 50) -> dict[str, Any]:
        """Return bounded owner-scoped journal metadata rows.

        The returned envelope mirrors the other diagnostics accessors:
        ``{"available": bool, "rows": [...]}`` with rows deep-copied.  The
        journal is metadata-only and never authorizes ``browser_get_context``.
        """
        journal = self._journal
        if journal is None:
            return {"available": False, "rows": []}
        try:
            rows = journal.rows_for_owner(owner, limit=limit)
        except Exception:
            return {"available": False, "rows": []}
        return {"available": bool(rows), "rows": deepcopy(rows)}

    def record_event(self, name: str, data: dict[str, Any] | None, owner: ContextOwner) -> None:
        """Record a pre-redacted diagnostic event for one exact owner tuple."""
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            self._record_event_locked(str(name)[:120], dict(data or {}), owner, now)

    def event_log_for_owner(self, owner: ContextOwner, limit: int) -> dict[str, Any]:
        """Return bounded, owner-scoped redacted diagnostics."""
        bounded_limit = max(1, min(int(limit), 50))
        now = self._now()
        with self._lock:
            self._prune_expired_locked(now)
            rows = [event for event in self._events if event.owner == owner][-bounded_limit:]
            events = [
                {
                    "name": event.name,
                    "data": deepcopy(event.data),
                    "ts": event.ts,
                    "owner": _principal_fingerprint(event.owner),
                }
                for event in rows
            ]
        return {"available": bool(events), "events": events}
