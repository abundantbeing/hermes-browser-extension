"""Read-only view of one agent for the browser extension's Edit profile pop-up.

Same authentication as the profile roster, and only for profiles this listener serves. It answers a
fixed list of settings by name, so a provider key in config.yaml is never part of the answer.
"""
from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any

from .listener_routes import add_get_route
from .profile_routes import ROSTER_PATH, _denied, _inside, _served_profiles

logger = logging.getLogger(__name__)
SETTINGS_PATH = f"{ROSTER_PATH}/{{name}}/settings"
ROUTE_PATHS = (SETTINGS_PATH,)
SETTINGS_OBJECT = "hermes.browser_companion.agent_settings"
MAX_SOUL = 262_144
_NO_STORE = {"Cache-Control": "no-store"}

HELPER_TASKS = (
    "vision", "compression", "approval", "mcp", "title_generation", "review", "voice_chat",
    "triage_specifier", "kanban_decomposer", "profile_describer", "curator",
)

SETTINGS = (
    "display.personality",
    "display.show_reasoning",
    "timezone",
    "agent.reasoning_effort",
    "agent.image_input_mode",
    "memory.memory_enabled",
    "memory.user_profile_enabled",
    "memory.provider",
    "memory.memory_char_limit",
    "memory.user_char_limit",
    "context.engine",
    "compression.enabled",
    "compression.threshold",
    "compression.target_ratio",
    "compression.protect_last_n",
    "voice.voice_chat_mode",
    "voice.auto_tts",
    "voice.greeting",
    "voice.instructions",
    "voice.concise_responses",
    "voice.max_recording_seconds",
    "stt.enabled",
    "stt.provider",
    "stt.language",
    "tts.provider",
    "terminal.cwd",
    "terminal.persistent_shell",
    "terminal.timeout",
    "file_read_max_chars",
    "agent.max_turns",
    "agent.api_max_retries",
    "tool_output.max_bytes",
    "tool_output.max_lines",
    "checkpoints.max_snapshots",
    "delegation.provider",
    "delegation.model",
    "delegation.reasoning_effort",
    "delegation.max_concurrent_children",
    "delegation.max_iterations",
    "delegation.child_timeout_seconds",
    "stt.elevenlabs.model_id",
    "approvals.mode",
    "approvals.timeout",
    "approvals.mcp_reload_confirm",
    "command_allowlist",
    "security.redact_secrets",
    "security.allow_private_urls",
    "checkpoints.enabled",
    "browser.use_real_profile",
    "browser.allow_private_urls",
    "browser.auto_local_for_private_urls",
    "code_execution.mode",
    "terminal.backend",
    *(f"tts.{name}.{leaf}" for name, leaves in (
        ("edge", ("voice",)), ("openai", ("voice", "model")), ("elevenlabs", ("voice_id", "model_id")),
        ("xai", ("voice_id",)), ("minimax", ("voice_id", "model")), ("mistral", ("voice_id", "model")),
        ("gemini", ("voice", "model")), ("neutts", ("model",)), ("kittentts", ("voice", "model")),
        ("piper", ("voice",)), ("deepinfra", ("voice", "model")),
    ) for leaf in leaves),
    "model.context_length",
    "agent.service_tier",
    "agent.tool_use_enforcement",
    "compression.codex_gpt55_autoraise",
    "auxiliary.compression.timeout",
    "stt.streaming",
    "stt.echo_transcripts",
    "stt.local.language",
    "stt.elevenlabs.language_code",
    "stt.elevenlabs.tag_audio_events",
    "stt.elevenlabs.diarize",
    "stt.openai.streaming_model",
    "stt.gemini.mode",
    *(f"tts.xai.{leaf}" for leaf in (
        "language", "speed", "auto_speech_tags", "optimize_streaming_latency", "sample_rate", "bit_rate")),
    "tts.neutts.device",
    *(f"voice.{name}_live.{leaf}" for name in ("gpt", "grok", "gemini", "elevenlabs")
      for leaf in ("model", "voice", "instructions")),
    "voice.gemini_live.google_search",
    "voice.gemini_live.turn_detection",
    *(f"terminal.{name}_image" for name in ("docker", "singularity", "modal", "daytona", "vercel")),
    "terminal.env_passthrough",
    "tool_output.max_line_length",
    "updates.non_interactive_local_changes",
    "moa.default_preset",
    *(f"auxiliary.{task}.{leaf}" for task in HELPER_TASKS for leaf in ("provider", "model", "reasoning_effort")),
    *(f"stt.{name}.model" for name in ("local", "openai", "groq", "mistral", "xai", "deepinfra", "gemini")),
)


def _error(status: int, code: str, message: str) -> Any:
    from aiohttp import web

    return web.json_response(
        {"error": {"message": message, "type": "companion_error", "code": code}}, status=status, headers=_NO_STORE)


def _lookup(config: Any, key: str) -> tuple[bool, Any]:
    node = config
    for part in key.split("."):
        if not isinstance(node, dict) or part not in node:
            return False, None
        node = node[part]
    return True, node


def _plain(value: Any) -> bool:
    if isinstance(value, list):
        return len(value) <= 500 and all(isinstance(item, str) for item in value)
    return value is None or isinstance(value, (bool, int, float, str))


def _route(value: Any) -> dict[str, str]:
    """Provider and model only: an entry can also hold an address and a key."""
    if not isinstance(value, dict):
        return {"provider": "", "model": ""}
    return {key: str(value.get(key) or "")[:300] for key in ("provider", "model")}


def _routes(value: Any) -> list[dict[str, str]]:
    return [_route(item) for item in value[:50] if isinstance(item, dict)] if isinstance(value, list) else []


def _pick_model_lists(config: Any, picked: dict[str, Any]) -> None:
    found, chain = _lookup(config, "fallback_providers")
    if found:
        picked["fallback_providers"] = _routes(chain)
    found, presets = _lookup(config, "moa.presets")
    if found and isinstance(presets, dict):
        picked.setdefault("moa", {})["presets"] = {
            str(name)[:120]: {
                "reference_models": _routes(preset.get("reference_models")), "aggregator": _route(preset.get("aggregator"))}
            for name, preset in list(presets.items())[:50] if isinstance(preset, dict)
        }


def pick_settings(config: Any) -> dict[str, Any]:
    """The listed keys only, nested the way config.yaml nests them."""
    picked: dict[str, Any] = {}
    for key in SETTINGS:
        found, value = _lookup(config, key)
        if not found or not _plain(value):
            continue
        node = picked
        *parents, leaf = key.split(".")
        for part in parents:
            node = node.setdefault(part, {})
        node[leaf] = value
    _pick_model_lists(config, picked)
    found, personalities = _lookup(config, "agent.personalities")
    if found and isinstance(personalities, dict):
        picked.setdefault("agent", {})["personalities"] = {str(name)[:120]: "" for name in list(personalities)[:200]}
    return picked


def _is_listener_home(home: Path) -> bool:
    from hermes_constants import get_hermes_home

    try:
        return get_hermes_home().resolve() == home.resolve()
    except OSError:
        return False


def _read_config(home: Path) -> dict[str, Any]:
    from hermes_cli.config import load_config
    from hermes_constants import reset_hermes_home_override, set_hermes_home_override

    token = set_hermes_home_override(str(home))
    try:
        loaded = load_config()
    finally:
        reset_hermes_home_override(token)
    return loaded if isinstance(loaded, dict) else {}


def _read_soul(home: Path) -> str | None:
    path = home / "SOUL.md"
    if not _inside(home, path):
        return None
    if not path.is_file():
        return ""
    if path.stat().st_size > MAX_SOUL:
        return None
    return path.read_text(encoding="utf-8-sig", errors="replace")


def _description(name: str) -> str:
    from hermes_cli.profiles import list_profiles

    for info in list_profiles(lazy_skill_count=True):
        if info.name == name:
            return str(info.description or "")
    return ""


def build_snapshot(name: str, home: Path) -> dict[str, Any]:
    config = _read_config(home)
    model = config.get("model")
    model = model if isinstance(model, dict) else {"default": model}
    return {
        "object": SETTINGS_OBJECT,
        "profile": name,
        "description": _description(name),
        "soul": _read_soul(home),
        "model": {"provider": str(model.get("provider") or ""), "default": str(model.get("default") or "")},
        "config": pick_settings(config),
        "own": _is_listener_home(home),
    }


def wire_extra(router, adapter):
    from aiohttp import web

    async def read(request):
        denied = _denied(adapter, request)
        if denied is not None:
            return denied
        name = str(request.match_info.get("name", ""))
        try:
            home = (await asyncio.to_thread(_served_profiles, adapter)).get(name)
            if home is None:
                return _error(404, "agent_not_served", "This listener does not serve that profile.")
            snapshot = await asyncio.to_thread(build_snapshot, name, home)
        except Exception:
            logger.exception("Companion agent settings unavailable")
            return _error(503, "agent_settings_unavailable", "The profile could not be read.")
        return web.json_response(snapshot, headers=_NO_STORE)

    add_get_route(router, SETTINGS_PATH, read)
