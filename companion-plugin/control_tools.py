"""Hermes Control tools: the agent acting in the person's own browser.

One tool per browser action the extension can run, registered under its tab_*
name (``tab_click``, ``tab_list``, ...; control_schemas.TOOL_NAMES) and run as the
wire action (``browser_click``, ``browser_tabs``, ...). A handler resolves the
controller from the trusted ``session_id`` Hermes passes it (never from the
model's arguments) within this plugin's profile, sends the action over the
broker and returns the extension's answer as a string.

Fail-soft and fail-closed at once. With no controller attached, a controller for
another session, several controllers for this one, an offline browser, a timeout
or a refusal, the handler returns a plain error result the model can act on; it
never raises into the agent and never reaches a browser that is not this
session's. The tools are always listed, so the tool list never changes during a
conversation (prompt caching); with no browser attached a call answers
``no_browser``. The extension, not this module, decides what the person approves.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import concurrent.futures
import contextvars
import ipaddress
import json
import logging
import os
import re
import secrets
import tempfile
import threading
import time
import unicodedata
import urllib.parse
from pathlib import Path
from typing import Any, Callable, Optional

from . import profile_registry
from .context_store import _trusted_identifier
from .control_broker import (
    BACKGROUND_SESSION,
    CONTROL_ACTIONS,
    ControlBroker,
    ControllerCancelled,
    ControllerRejected,
    ControllerTimeout,
    ControllerUnavailable,
    get_control_broker,
)
from .control_schemas import CONTROL_SCHEMAS, TOOL_NAMES as TOOL_FOR_ACTION

logger = logging.getLogger(__name__)

TOOLSET = "hermes-browser-extension"
# What the model calls, one per wire action, in the broker's order.
TOOL_NAMES = tuple(TOOL_FOR_ACTION[action] for action in CONTROL_ACTIONS)

# A screenshot is a PNG the extension caps at 1.5M characters of base64. It goes to
# a file, never into the tool result, so it cannot flood the model's context.
_PNG_PREFIX = "data:image/png;base64,"
_SCREENSHOT_KEEP = 8
_SCREENSHOT_MAX_AGE_SECONDS = 3600
# How often the idle reaper looks. An hour's expiry needs no finer clock, and a thread waking 20 times a
# second inside the gateway made a closed controller's disconnect late often enough to fail the control tests.
_SCREENSHOT_PRUNE_INTERVAL_SECONDS = 60.0
_INLINE_SCREENSHOT_TIMEOUT_SECONDS = 30.0
_INLINE_SCREENSHOT_QUESTION = "What does this screenshot of the person's browser tab show?"
_INLINE_SCREENSHOT_NOTE = "The screenshot from this call is attached. Look at it with your own vision."

_CLOUD_METADATA_HOSTS = frozenset({"metadata.google.internal", "metadata.goog", "instance-data", "100.100.100.200"})
_CLOUD_METADATA_NETWORKS = (ipaddress.ip_network("169.254.0.0/16"), ipaddress.ip_network("fd00:ec2::/32"))
# A path separator as it appears in a URL, plain or percent-encoded (once or twice).
_SLASH = r"(?:/|%(?:25)?2[Ff])"
# Key and token shapes that must never leave in a URL a page, or a prompt injection, could read back.
_SECRET_IN_URL = re.compile(
    r"(?:sk-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"
    r"|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}"
    r"|npm_[A-Za-z0-9]{30,}|ya29\.[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
    # Provider, tool and chat-platform shapes Hermes Agent's agent/redact.py knows; the extension's
    # SECRET_PATTERNS carries the same set (tests/redaction-hermes-token-shapes.test.mjs).
    r"|(?:gsk_|xai-|r8_|pplx-|fw_|fpk_|tvly-(?:dev-|prod-)?|fal_|bb_live_)[A-Za-z0-9]{20,}"
    r"|ntn_[A-Za-z0-9]{40,}|lin_(?:api|oauth)_[A-Za-z0-9]{32,}"
    r"|syt_[A-Za-z0-9]{4,}_[A-Za-z0-9]{10,}_[A-Za-z0-9]{6}|fc-[a-f0-9]{32}|secret_[A-Za-z0-9]{43}|sk_[a-f0-9]{48}"
    r"|do[opr]_v1_[a-f0-9]{64}|\d{8,12}(?::|%(?:25)?3[Aa])[A-Za-z0-9_-]{30,}"
    # These bodies carry separators (hyphens, underscores, dots, `=`), as the shared redactor's do.
    r"|pk-lf-[A-Za-z0-9-]{20,}|xapp-\d+-[A-Za-z0-9-]{10,}|xoxe-[A-Za-z0-9-]{10,}"
    r"|pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{20,}|(?:gAAAAA|ATATT3)[A-Za-z0-9_=-]{40,}"
    r"|PMAK-[a-f0-9]{24}-[a-f0-9]{34}"
    r"|gl(?:pat|dt|rt|rtr|cbt|ptt|ft|imt|agent|soat|ffct|wt|oas)-[A-Za-z0-9_.-]{20,}"
    r"|GR1348941[A-Za-z0-9_-]{20,}|1//0[A-Za-z0-9_-]{40,}"
    # A Discord bot token. No boundary before or after: this guard refuses on any hit, so a token that
    # follows `-`, `_`, `.`, a letter, or has characters appended must not get through on a boundary rule.
    r"|[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,40}"
    # Slack and Discord incoming webhook URLs, with their slashes plain or percent-encoded.
    + r"|" + _SLASH + r"services" + _SLASH + r"T[A-Z0-9]{8,}" + _SLASH + r"B[A-Z0-9]{8,}" + _SLASH + r"[A-Za-z0-9]{20,}"
    + r"|" + _SLASH + r"api(?:" + _SLASH + r"v\d+)?" + _SLASH + r"webhooks" + _SLASH + r"\d{17,20}" + _SLASH + r"[A-Za-z0-9_-]{60,})"
)

_config: dict[str, Any] = {"broker": None, "profile": "default", "screenshot_dir": None}
_media_by_profile: dict[str, Any] = {}
_screenshot_stop = threading.Event()
_screenshot_worker: threading.Thread | None = None


def _ensure_screenshot_worker() -> None:
    global _screenshot_worker
    if _screenshot_worker is not None and _screenshot_worker.is_alive():
        return
    _screenshot_stop.clear()

    def loop() -> None:
        while not _screenshot_stop.wait(_SCREENSHOT_PRUNE_INTERVAL_SECONDS):
            try:
                _prune_screenshots(_screenshot_directory())
            except OSError:
                continue

    _screenshot_worker = threading.Thread(target=loop, name="browser-screenshot-expiry", daemon=True)
    _screenshot_worker.start()


def configured_profile_name() -> str:
    """Profile last set by ``configure()``; used when Hermes does not pass runtime profile context."""
    return str(_config.get("profile") or "default").strip() or "default"


def _profile_for_control(kwargs: dict[str, Any]) -> str:
    """Active profile for control tool dispatch (runtime context, then configure fallback)."""
    if kwargs.get("profile_name"):
        return profile_registry.normalize_profile(str(kwargs["profile_name"]))
    resolved = profile_registry.resolve_turn_profile(kwargs)
    configured = configured_profile_name()
    # Multiplex turns name the profile in Hermes' runtime scope. Harnesses and older
    # gateways may leave that unset while register() still pinned one in configure().
    if resolved != "default":
        return resolved
    if configured != "default":
        return configured
    return resolved


def configure(*, broker: Optional[ControlBroker] = None, profile: str = "default", screenshot_dir: Any = None) -> None:
    """Point the handlers at a broker, the plugin's profile and a screenshot directory (``None``: the temp dir)."""
    _config["broker"] = broker
    _config["profile"] = str(profile or "default")
    _config["screenshot_dir"] = Path(screenshot_dir) if screenshot_dir else None
    # Clear stale screenshots left by a previous process, even if no new
    # screenshot is taken in this one. Idle-time cleanup still needs a reaper.
    try:
        _prune_screenshots(_screenshot_directory())
    except OSError:
        logger.warning("could not prune Hermes Control screenshots at startup", exc_info=True)
    _ensure_screenshot_worker()


def _broker(kwargs: Optional[dict[str, Any]] = None) -> ControlBroker:
    resolved_profile = _profile_for_control(kwargs or {})
    configured = _config.get("broker")
    if configured is not None and configured_profile_name() == resolved_profile:
        return configured
    return get_control_broker(resolved_profile)


_session_db_lock = threading.Lock()
# One store per control profile: a multiplex gateway serves several profiles, and each has its own lineage.
_session_dbs: dict[str, Any] = {}


def _open_session_db(profile: str) -> Any:
    """Open ``profile``'s own Hermes session store; raise when it cannot be resolved."""
    try:
        from persistence_assembly import open_persistence, profile_scope
    except ImportError:
        # Hermes before the storage interface (hermes_state's SessionDB is removed in v0.27.0).
        from hermes_constants import get_default_hermes_root
        from hermes_state import SessionDB

        root = get_default_hermes_root()
        home = root if profile == "default" else root / "profiles" / profile
        return SessionDB(db_path=home / "state.db")
    scope = profile_scope(profile)
    if getattr(scope, "name", None) != profile:
        raise LookupError(f"no store scope for profile {profile!r}")
    return open_persistence(scope)


def _get_session_db(profile: str) -> Any:
    """``profile``'s Hermes session store, or ``None`` outside Hermes or when it cannot open (never retried per call)."""
    with _session_db_lock:
        if profile not in _session_dbs:
            try:
                _session_dbs[profile] = _open_session_db(profile)
            except Exception:
                logger.debug("Hermes Control has no session store for compression lineage in %s", profile, exc_info=True)
                _session_dbs[profile] = False
        return _session_dbs[profile] or None


def _compression_ancestors(session_id: str, profile: str) -> list[str]:
    """Sessions this one continues through context compression, nearest first.

    Compression ends the running session and continues the same conversation
    under a new id. The extension registered its controller on the chat's
    original session, so the agent's later tool calls carry the new id. The
    lineage comes from Hermes itself (``store.lineage.lineage``, or
    ``SessionDB.get_compression_lineage`` on a core that predates the storage interface),
    which accepts a hop only when the child really is that session's
    compression continuation: a delegated subagent, branch or reset keeps a
    ``parent_session_id`` but is not one, even after its parent later ends by
    compression. The lineage is read from ``profile``'s own store, the profile
    whose controllers the caller then queries. When Hermes cannot establish
    the lineage, no browser is inherited.
    """
    db = _get_session_db(profile)
    if db is None:
        return []
    try:
        if hasattr(db, "get_compression_lineage"):
            lineage = db.get_compression_lineage(session_id)
        else:
            lineage = db.lineage.lineage(session_id)
    except Exception:
        logger.debug("Hermes Control could not read the compression lineage of %s", session_id, exc_info=True)
        return []
    if not isinstance(lineage, (list, tuple)) or session_id not in lineage:
        return []
    earlier = [_trusted_identifier(item) for item in lineage[: lineage.index(session_id)]]
    if not all(earlier):
        return []
    return list(reversed(earlier))


def _session_lane_scopes(broker: ControlBroker, profile: str, session_id: str) -> list:
    """Controllers attached for ``session_id``, else for the session it continues after compression."""
    scopes = broker.lane_scopes(profile_id=profile, session_id=session_id)
    if scopes:
        return scopes
    for ancestor in _compression_ancestors(session_id, profile):
        scopes = broker.lane_scopes(profile_id=profile, session_id=ancestor)
        if scopes:
            return scopes
    return []


def _background_chat(session_id: str, profile: str) -> str:
    """The id background task tabs know a chat by: its first session, so compression keeps the same chat."""
    ancestors = _compression_ancestors(session_id, profile)
    return ancestors[-1] if ancestors else session_id


def _end_background_chats(kwargs: dict[str, Any], session_ids: Any) -> None:
    context = dict(kwargs)
    if not context.get("profile_name") and isinstance(context.get("profile"), str):
        context["profile_name"] = context["profile"]
    try:
        profile = _profile_for_control(context)
    except Exception:
        logger.warning("could not resolve the profile of an ended chat; using %r", configured_profile_name(), exc_info=True)
        profile = configured_profile_name()
    try:
        broker = _broker({**context, "profile_name": profile})
    except Exception:
        logger.warning("could not reach the browser control broker to end a background chat", exc_info=True)
        return
    for value in session_ids:
        session_id = _trusted_identifier(value)
        if not session_id or session_id == BACKGROUND_SESSION:
            continue
        try:
            chat = _background_chat(session_id, profile)
        except Exception:
            logger.warning("could not read the compression history of ended chat %r", session_id, exc_info=True)
            chat = session_id
        try:
            broker.end_background_chat(profile, chat)
        except Exception:
            logger.warning("could not end background chat %r", chat, exc_info=True)


def end_background_chat(**kwargs: Any) -> None:
    """``on_session_finalize``: the chat ended, so its background task tabs and grant end too. A gateway shutdown keeps it."""
    if kwargs.get("platform") == "gateway" and kwargs.get("reason") == "shutdown":
        return
    _end_background_chats(kwargs, (kwargs.get("session_id"),))


def end_reset_background_chat(**kwargs: Any) -> None:
    """``on_session_reset``: ``session_id`` names the chat /new opened, so the chat that ended is ``old_session_id``."""
    _end_background_chats(kwargs, (kwargs.get("old_session_id"),))


def end_deleted_background_chats(**kwargs: Any) -> None:
    """``on_session_delete``: every removed or archived chat ends its background task tabs and grant."""
    deleted = kwargs.get("deleted_ids")
    ids = (kwargs.get("session_id"), *(deleted if isinstance(deleted, (list, tuple)) else ()))
    _end_background_chats(kwargs, dict.fromkeys(ids))


def background_browser_available(session_id: str, kwargs: dict[str, Any]) -> bool:
    """Whether this session can use the opted-in background controller."""
    if core_extension_control_on():
        return False
    broker = _broker(kwargs)
    profile = _profile_for_control(kwargs)
    if _session_lane_scopes(broker, profile, session_id):
        return False
    available = [
        scope for scope in broker.lane_scopes(profile_id=profile, session_id=BACKGROUND_SESSION)
        if broker.select(scope, "browser_tab_create") is not None
    ]
    return len(available) == 1


def _failure(code: str, message: str) -> str:
    return json.dumps({"success": False, "error": message, "code": code}, ensure_ascii=False)


# ── Argument and URL checks ───────────────────────────────────────────


_SPECIAL_SCHEMES = frozenset({"http", "https", "ws", "wss", "ftp"})
_NUMERIC_LABEL = re.compile(r"0[xX][0-9a-fA-F]*|[0-9]+")
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def _ipv4_number(part: str) -> int:
    """One label of a WHATWG IPv4 host: decimal, 0x hex or leading-0 octal."""
    if part[:2] in ("0x", "0X"):
        digits, base = part[2:], 16
    elif len(part) > 1 and part.startswith("0"):
        digits, base = part[1:], 8
    else:
        digits, base = part, 10
    return int(digits, base) if digits else 0


def _numeric_ipv4(host: str) -> Optional[ipaddress.IPv4Address]:
    """The address a browser reads from a host whose last label is a number (``2852039166``,
    ``0xa9fea9fe``, ``0251.0376.0251.0376``, ``169.254.43518``), as the WHATWG URL parser does.
    ``None`` for a host that is a name; ``ValueError`` for a numeric host a browser would refuse."""
    labels = host.split(".")
    if len(labels) > 1 and labels[-1] == "":
        labels.pop()
    if not _NUMERIC_LABEL.fullmatch(labels[-1]):
        return None
    if len(labels) > 4:
        raise ValueError("too many IPv4 parts")
    numbers = [_ipv4_number(label) for label in labels]
    if any(number > 255 for number in numbers[:-1]) or numbers[-1] >= 256 ** (5 - len(numbers)):
        raise ValueError("IPv4 part out of range")
    return ipaddress.IPv4Address(numbers[-1] + sum(number * 256 ** (3 - index) for index, number in enumerate(numbers[:-1])))


def _host_of(url: str) -> str:
    """The host a browser would take from ``url``: whitespace the URL parser drops removed, backslashes read as
    slashes, a special scheme's missing slashes supplied, the host percent-decoded and compatibility-folded
    (full-width digits) and lower-cased. ``""`` when there is none; ``ValueError`` when it cannot be read."""
    text = re.sub(r"[\t\r\n]", "", unicodedata.normalize("NFKC", url.strip())).replace("\\", "/")
    scheme = re.match(r"([A-Za-z][A-Za-z0-9+.\-]*):/*", text)
    if scheme and scheme.group(1).lower() in _SPECIAL_SCHEMES:
        text = f"{scheme.group(1)}://{text[scheme.end():]}"
    host = urllib.parse.urlsplit(text).hostname or ""
    return unicodedata.normalize("NFKC", urllib.parse.unquote(host)).lower().rstrip(".")


def _metadata_address(host: str) -> bool:
    """Whether a normalized host is, in any spelling, a cloud metadata address."""
    if host in _CLOUD_METADATA_HOSTS:
        return True
    if ":" in host:
        address: Any = ipaddress.IPv6Address(host.split("%", 1)[0])
        embedded = address.ipv4_mapped
        if embedded is None and int(address) < 2**32:  # IPv4-compatible (::a.b.c.d)
            embedded = ipaddress.IPv4Address(int(address))
        if embedded is None and address in _NAT64:
            embedded = ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
        candidates = [address] + ([embedded] if embedded is not None else [])
    else:
        numeric = _numeric_ipv4(host)
        candidates = [numeric] if numeric is not None else []
    return any(candidate in network for candidate in candidates for network in _CLOUD_METADATA_NETWORKS if candidate.version == network.version)


def _blocked_url(url: str) -> Optional[str]:
    """Why a URL must not be opened, or ``None``. The person's own browser may reach local and private
    addresses on purpose; only cloud metadata endpoints and URLs that embed a secret are refused. The host
    is read the way a browser reads it, so a decimal, hex, octal or IPv4-mapped spelling does not get past."""
    if _SECRET_IN_URL.search(url) or _SECRET_IN_URL.search(urllib.parse.unquote(url)):
        return "Blocked: the URL contains what appears to be an API key or token. Secrets must not be sent in URLs."
    try:
        if _metadata_address(_host_of(url)):
            return "Blocked: the URL targets a cloud metadata endpoint."
    except ValueError:
        return "Blocked: the URL's host could not be read safely."
    return None


def _url_refusal(action: str, args: dict[str, Any]) -> Optional[str]:
    """A refusal for an action that opens a URL (navigate, new tab, and each navigate step of a batch)."""
    if action in ("browser_navigate", "browser_tab_create"):
        url = args.get("url")
        return _blocked_url(url) if isinstance(url, str) else None
    if action == "browser_batch" and isinstance(args.get("actions"), list):
        for index, step in enumerate(args["actions"]):
            if isinstance(step, dict) and step.get("action") == "navigate" and isinstance(step.get("url"), str):
                reason = _blocked_url(step["url"])
                if reason:
                    return f"{TOOL_FOR_ACTION[action]}: step {index + 1} (navigate): {reason} Nothing was run."
    return None


def _missing_argument(action: str, args: dict[str, Any]) -> Optional[str]:
    """What a call lacks, from the schema's required list (a click needs a ref or both coordinates)."""
    tool = TOOL_FOR_ACTION[action]
    if action == "browser_click":
        if "ref" in args or ("x" in args and "y" in args):
            return None
        return f"{tool} needs a ref, or both x and y."
    if action == "browser_select":
        if "values" not in args:
            if args.get("value") is None or isinstance(args.get("value"), (list, dict)):
                return f"{tool} needs a string value or a list of labels in values."
        else:
            if any(key in args for key in ("value", "option", "index", "label")):
                return f"{tool}: do not combine values with value, option, index or label."
            labels = args["values"]
            # Mirror JS String.length and trim (including BOM), without changing the labels.
            if (not isinstance(labels, list) or not 2 <= len(labels) <= 20
                    or any(not isinstance(label, str) or len(label) > 128
                           or not label.replace("\ufeff", "").strip()
                           or len(label.encode("utf-16-le", "surrogatepass")) > 256 for label in labels)
                    or len(set(labels)) != len(labels)):
                return f"{tool}: values must be 2–20 unique nonblank visible labels of at most 128 characters each."
    if action == "browser_batch" and isinstance(args.get("actions"), list):
        for step in args["actions"]:
            if isinstance(step, dict) and ("values" in step or isinstance(step.get("value"), list)):
                return f"{tool}: use tab_select separately for multiple labels."
    missing = [name for name in CONTROL_SCHEMAS[tool]["parameters"]["required"] if args.get(name) is None]
    return f"{tool} needs: {', '.join(missing)}." if missing else None


# ── Results ───────────────────────────────────────────────────────────


def _screenshot_directory() -> Path:
    return _config["screenshot_dir"] or Path(tempfile.gettempdir()) / "hermes-browser-control"


def _prune_screenshots(directory: Path) -> None:
    now = time.time()
    shots = sorted(directory.glob("shot-*.png"), key=lambda path: path.stat().st_mtime, reverse=True)
    for index, path in enumerate(shots):
        try:
            if index >= _SCREENSHOT_KEEP or now - path.stat().st_mtime > _SCREENSHOT_MAX_AGE_SECONDS:
                path.unlink()
        except OSError:
            continue


def _save_screenshot(data_url: str) -> Optional[str]:
    """Write the PNG to a private file and return its path, or ``None`` when it cannot be decoded or saved."""
    if not data_url.startswith(_PNG_PREFIX):
        return None
    try:
        image = base64.b64decode(data_url[len(_PNG_PREFIX):], validate=True)
    except (binascii.Error, ValueError):
        return None
    directory = _screenshot_directory()
    try:
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"shot-{secrets.token_hex(8)}.png"
        _ensure_screenshot_worker()
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(image)
        _prune_screenshots(directory)
    except OSError:
        logger.warning("could not save a Hermes Control screenshot", exc_info=True)
        return None
    return str(path)


def configure_media(profile: str, media: Any) -> None:
    """Keep the profile's ``ctx.media`` facade, which can hand a screenshot to a vision model inline."""
    name = profile_registry.normalize_profile(profile)
    if media is None:
        _media_by_profile.pop(name, None)
    else:
        _media_by_profile[name] = media


def _plugin_media(ctx: Any) -> Any:
    try:
        media = getattr(ctx, "media", None)
    except Exception:
        return None
    if not callable(getattr(media, "accepts_images", None)) or not callable(getattr(media, "native_image", None)):
        return None
    return media


def _run_coroutine(make: Callable[[], Any]) -> Any:
    async def bounded() -> Any:
        return await asyncio.wait_for(make(), _INLINE_SCREENSHOT_TIMEOUT_SECONDS)

    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(bounded())
    context = contextvars.copy_context()
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    try:
        return pool.submit(context.run, asyncio.run, bounded()).result(timeout=_INLINE_SCREENSHOT_TIMEOUT_SECONDS + 5)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def _inline_screenshot(text: str, path: str, profile: str) -> Optional[dict[str, Any]]:
    """The screenshot as a multimodal result when this profile's model takes images in tool results, else ``None``."""
    media = _media_by_profile.get(profile_registry.normalize_profile(profile))
    if media is None:
        return None
    try:
        if media.accepts_images() is not True:
            return None
        image = _run_coroutine(lambda: media.native_image(path, _INLINE_SCREENSHOT_QUESTION))
    except Exception:
        logger.debug("Hermes Control screenshot stays a file path: the inline image was not prepared", exc_info=True)
        return None
    data_url = getattr(image, "data_url", None)
    if not isinstance(data_url, str) or not data_url.startswith("data:image/"):
        return None
    return {
        "_multimodal": True,
        "content": [
            {"type": "text", "text": f"{text}\n\n{_INLINE_SCREENSHOT_NOTE}"},
            {"type": "image_url", "image_url": {"url": data_url}},
        ],
        "text_summary": text,
        "meta": {"screenshot_path": path, "native_vision": True},
    }


def _result_text(action: str, result: Any, profile: str = "default") -> Any:
    if action == "browser_screenshot" and isinstance(result, dict) and "dataUrl" in result:
        path = _save_screenshot(str(result.get("dataUrl") or ""))
        if path is None:
            return _failure("screenshot_unavailable", "The screenshot could not be saved.")
        kept = {key: value for key, value in result.items() if key != "dataUrl"}
        text = json.dumps({**kept, "screenshot_path": path, "media": f"MEDIA:{path}"}, ensure_ascii=False)
        return _inline_screenshot(text, path, profile) or text
    if isinstance(result, str):
        return result
    return json.dumps(result, ensure_ascii=False, default=str)


def _rejection(error: ControllerRejected) -> str:
    detail = error.detail
    if isinstance(detail, dict):
        message = str(detail.get("message") or detail.get("code") or "The browser refused the action.")
        return _failure(str(detail.get("code") or "rejected"), message)
    return _failure("rejected", str(detail or "The browser refused the action."))


def _approval_tool_call_id_variable() -> Any:
    try:
        from approval.context import _approval_tool_call_id
    except ImportError:
        from tools.approval_context import _approval_tool_call_id
    return _approval_tool_call_id


def _tool_call_id(passed: Any = None) -> Optional[str]:
    """The id of the tool call being run; the extension keys a cancel by it. A Hermes that passes
    handlers ``tool_call_id`` gives it directly; an older one has it only in its approval context."""
    if isinstance(passed, str) and passed.strip():
        return passed.strip()
    try:
        return _approval_tool_call_id_variable().get() or None
    except Exception:
        return None


# ── Dispatch ──────────────────────────────────────────────────────────


def run_control_action(action: str, args: Any, kwargs: Optional[dict[str, Any]] = None) -> Any:
    """Run one action in this session's browser and return the result or a plain error, as a string
    (a screenshot may come back as Hermes' multimodal result instead)."""
    values = args if isinstance(args, dict) else {}
    session_id = _trusted_identifier((kwargs or {}).get("session_id"))
    if not session_id or session_id == BACKGROUND_SESSION:
        return _failure("no_session", "Hermes did not say which session this call belongs to, so no browser can be chosen.")
    problem = _missing_argument(action, values)
    if problem:
        return _failure("invalid_arguments", problem)
    refusal = _url_refusal(action, values)
    if refusal:
        return _failure("url_blocked", refusal)

    tool = TOOL_FOR_ACTION[action]
    profile = _profile_for_control(kwargs or {})
    broker = _broker(kwargs)
    scopes = _session_lane_scopes(broker, profile, session_id)
    background_scopes = [
        scope for scope in broker.lane_scopes(profile_id=profile, session_id=BACKGROUND_SESSION)
        if broker.offered_capabilities(scope) is not None
    ]
    if not scopes and not background_scopes:
        return _failure(
            "no_browser",
            "No browser is connected for this session. Open Chrome with Background task tabs enabled, or manually "
            "attach a tab in Hermes Control. Report the error instead of switching browsers.",
        )
    if len(scopes or background_scopes) > 1:
        return _failure(
            "ambiguous_browser",
            "More than one browser is connected for this session, and Hermes will not guess which one to drive. "
            "Ask the person to leave Hermes Control on in only one browser.",
        )
    if scopes and broker.select(scopes[0], action) is None:
        scope = scopes[0]
        offered = broker.offered_capabilities(scope)
        if offered is not None:
            if action == "browser_screenshot" and "browser_screenshot" not in offered and "browser_navigate" in offered:
                return _failure(
                    "permission_required",
                    f"{tool} needs screenshot permission in this Firefox browser. Ask the person to click "
                    f"Allow screenshots on Firefox in the Hermes Browser Extension Settings, then retry {tool}.",
                )
            names = sorted(TOOL_FOR_ACTION[name] for name in offered if name in TOOL_FOR_ACTION)
            return _failure(
                "browser_unavailable",
                f"This browser's Hermes Control does not offer {tool}: the browser cannot do it (Firefox, for one, has no trusted "
                f"clicks, typing or key presses). It does offer: {', '.join(names) or 'nothing'}. Use one of those, or ask the person "
                f"to do this step themselves. Do not retry {tool}.",
            )
        return _failure(
            "browser_unavailable",
            f"The browser for this session is offline or cannot run {tool}. Ask the person to check Hermes Control in the extension.",
        )
    tool_call_id = _tool_call_id((kwargs or {}).get("tool_call_id"))
    try:
        if scopes:
            try:
                result = broker.dispatch(scopes[0], action=action, arguments=values, tool_call_id=tool_call_id)
                return _result_text(action, result, profile)
            except ControllerRejected as error:
                # Only a pre-execution refusal permits trying the isolated lane.
                if (not isinstance(error.detail, dict)
                        or error.detail.get("code") not in ("target_unavailable", "target_not_attached")
                        or len(background_scopes) != 1):
                    raise
        if broker.select(background_scopes[0], action) is None:
            return _failure(
                "background_action_unavailable",
                f"{tool} is unavailable in background task tabs. Use individual page actions or manually attach a tab.",
            )
        result = broker.dispatch(
            background_scopes[0], action=action, arguments=values, tool_call_id=tool_call_id,
            background_session=_background_chat(session_id, profile),
        )
    except ControllerUnavailable:
        return _failure("browser_unavailable", f"The browser for this session went offline before {tool} ran.")
    except ControllerTimeout:
        return _failure(
            "timeout",
            f"The browser did not answer {tool} in time. It may still have run: take a snapshot before repeating it.",
        )
    except ControllerCancelled:
        return _failure("cancelled", f"{tool} was cancelled: the browser disconnected or the call was stopped.")
    except ControllerRejected as error:
        return _rejection(error)
    except Exception as error:  # never raise into the agent
        logger.exception("Hermes Control %s failed", tool)
        return _failure("control_error", f"{tool} failed: {type(error).__name__}.")
    return _result_text(action, result, profile)


def make_handler(action: str) -> Callable[..., Any]:
    def handler(args: Optional[dict[str, Any]] = None, **kwargs: Any) -> Any:
        return run_control_action(action, args, kwargs)

    handler.__name__ = TOOL_FOR_ACTION[action]
    return handler


def core_extension_control_on() -> bool:
    """True on a Hermes that still carries extension control itself (0.22.5 and earlier) with it switched on.
    The extension registers on core's route first, so there it attaches to core's broker."""
    try:
        from gateway.browser_control_broker import browser_control_enabled

        return browser_control_enabled() is True
    except Exception:
        return False


def configure_profile(*, broker: Optional[ControlBroker] = None, profile: str = "default", data_dir: Any = None) -> None:
    """``configure()`` for a loaded profile: its broker, and its own screenshot folder under ``data_dir``."""
    configure(broker=broker, profile=profile, screenshot_dir=Path(data_dir) / "control-screenshots" if data_dir else None)


def register_control_tools(ctx: Any, *, broker: Optional[ControlBroker] = None, profile: str = "default", data_dir: Any = None) -> bool:
    """Register every Hermes Control tool under its tab_* name; those names belong to no Hermes core tool
    and no other catalog plugin. Where core's own extension control is on, register none (they could
    only answer no_browser) and return False. Decided once at load, so the tool list never changes."""
    configure_profile(broker=broker, profile=profile, data_dir=data_dir)
    configure_media(profile, _plugin_media(ctx))
    if core_extension_control_on():
        logger.info("Hermes Control: this Hermes carries extension control itself; the tab_* tools are not registered")
        return False
    for action in CONTROL_ACTIONS:
        tool = TOOL_FOR_ACTION[action]
        ctx.register_tool(
            name=tool,
            toolset=TOOLSET,
            schema=CONTROL_SCHEMAS[tool],
            handler=make_handler(action),
            description=f"Hermes Control: {tool} in the person's own browser, through the Hermes Browser Extension.",
            emoji="🖱️",
        )
    return True
