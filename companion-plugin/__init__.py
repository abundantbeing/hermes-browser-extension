"""Hermes Browser Extension plugin — context cache for Hermes Agent.

Registers tools and lifecycle hooks that let the Hermes agent query the
current browser context captured from the Hermes Browser Extension. The
plugin is fail-soft: when the extension is not connected or no context
has been captured, all tools gracefully report unavailable.

It passively caches browser context from conversation messages (embedded by
the extension as Browser Context Protocol prompt blocks) and from explicit
tool calls. Its HTTP surface includes readiness, browser-context, Hermes Control,
and read-only profile roster and avatar routes on the API server.

It also carries Hermes Control for a Hermes whose core has no extension control:
one tool per browser action (control_tools.py), served by a broker
(control_broker.py) the extension registers with. The tools are always listed
and act only in the browser of the session that attached it, while it is attached.
"""

from __future__ import annotations

import logging
from pathlib import Path

from . import context_routes, control_routes, control_tools, hooks, profile_registry, profile_routes, status_route, tools
from .context_store import BrowserContextStore, MalformedDurableReceiptState
from .control_broker import get_control_broker

logger = logging.getLogger(__name__)

# Module ``STORE`` is the default-profile instance (single-profile gateways and tests).
STORE = BrowserContextStore()

# What register() installs; the readiness route reports exactly these names and
# a test keeps them equal to plugin.yaml and to the real registrations.
TOOL_NAMES = (
    "browser_context_status",
    "browser_get_context",
    "browser_clear_context",
    "browser_event_log",
    "browser_control_status",
    "browser_context_journal",
    "browser_text_utility",
    *control_tools.TOOL_NAMES,
)
HOOK_NAMES = ("pre_llm_call", "pre_tool_call", "post_tool_call")


def _chain(*wires):
    """One ``wire_extra`` that runs each given one; the status route's factory takes a single hook."""

    def wire(router, adapter) -> None:
        for wire_one in wires:
            wire_one(router, adapter)

    return wire


def register(ctx) -> None:
    """Register companion plugin tools, hooks, and bundled skill."""
    global STORE
    durable_receipts = ctx.get_config("durable_receipts", default=True)
    receipt_limit = ctx.get_config("receipt_limit", default=8)
    # The live PluginContext always has `state`; the catalog validator's
    # recording context does not, so a missing one means memory-only receipts.
    try:
        profile = getattr(ctx, "profile_name", "default")
    except Exception:
        profile = "default"
    name = profile_registry.normalize_profile(profile)
    if name == "default":
        store = STORE
    else:
        store = profile_registry.ensure_context_store(profile)
    STORE = store

    state = getattr(ctx, "state", None)
    if state is None:
        # The catalog validator's recording context has no state, so receipts are memory-only. A
        # reused store (the default-profile singleton or the per-profile registry) must not keep
        # the durable binding from the previous registration.
        store.detach_durable_state()
    else:
        try:
            # All-or-nothing under the store lock: a clean reload re-arms the store in one step
            # (a concurrent receipt is neither dropped nor torn), and a refused or failed state
            # leaves the store detached before the error leaves.
            store.configure_durable_state(
                state,
                enabled=durable_receipts is True,
                receipt_limit=receipt_limit,
            )
        except MalformedDurableReceiptState as error:
            # Damaged persisted receipts must not take the plugin down. The store refuses the state
            # and leaves it exactly as found (so the damage stays inspectable), and stays detached
            # (configure_durable_state detaches on any failure), so no later receipt can write over
            # the damage. This profile then runs with memory-only receipts, and the reason is in
            # the log. Only this malformed-state error is swallowed; a failing host state backend
            # (OSError, or a plain RuntimeError from get/set) still surfaces.
            logger.warning(
                "hermes-browser-extension: durable receipts disabled for profile %r: %s",
                name,
                error,
            )
    # Phase 8 Task 31: metadata-only rotation journal, persisted under the
    # plugin's profile-scoped data dir (mode 0600 where supported) when one
    # exists, memory-only otherwise.
    try:
        data_dir = getattr(state, "data_dir", None)
    except Exception:
        data_dir = None
    store.configure_journal(data_dir)
    # Tell tools which store to use (compatibility; handlers use profile_registry)
    tools.set_store(store)
    hooks.set_store(store)

    # ── Tools ──────────────────────────────────────────────────────────
    ctx.register_tool(
        name="browser_context_status",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_STATUS,
        handler=tools.browser_context_status,
        description="Check whether browser context is currently cached and available.",
        emoji="🌐",
    )

    ctx.register_tool(
        name="browser_get_context",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_GET_CONTEXT,
        handler=tools.browser_get_context,
        description="Consume this turn's cached browser context once, using its opaque context_id.",
        emoji="📄",
    )

    ctx.register_tool(
        name="browser_clear_context",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_CLEAR_CONTEXT,
        handler=tools.browser_clear_context,
        description="Clear the cached browser context. The next extension prompt will re-populate it.",
        emoji="🗑️",
    )

    ctx.register_tool(
        name="browser_event_log",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_EVENT_LOG,
        handler=tools.browser_event_log,
        description="Return recent browser companion events for diagnostics.",
        emoji="📋",
    )

    ctx.register_tool(
        name="browser_control_status",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_CONTROL_STATUS,
        handler=tools.browser_control_status,
        description="Return historical owner-scoped Browser control metadata; never live authority.",
        emoji="🧭",
    )

    ctx.register_tool(
        name="browser_context_journal",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_JOURNAL,
        handler=tools.browser_context_journal,
        description="Return the metadata-only owner-scoped journal of stored browser-context deliveries; never page data.",
        emoji="📒",
    )

    ctx.register_tool(
        name="browser_text_utility",
        toolset="hermes-browser-extension",
        schema=tools.SCHEMA_TEXT_UTILITY,
        handler=tools.browser_text_utility,
        description="Run bounded deterministic text cleanup, bullets, stats, or diff without a model call.",
        emoji="⚙️",
    )

    # ── Hermes Control tools ───────────────────────────────────────────
    broker = get_control_broker(profile)
    version = status_route.plugin_version()
    without_control = tuple(name for name in TOOL_NAMES if name not in control_tools.TOOL_NAMES)
    planned_tools = without_control if control_tools.core_extension_control_on() else TOOL_NAMES
    routes_queued = status_route.register_status_route(
        ctx,
        tools=planned_tools,
        hooks=HOOK_NAMES,
        version=version,
        wire_extra=_chain(
            context_routes.make_wire_extra(name),
            control_routes.make_wire_extra(name),
            profile_routes.make_wire_extra(),
        ),
        routes=(*status_route.ROUTE_PATHS, *control_routes.ROUTE_PATHS, *profile_routes.ROUTE_PATHS),
    )
    if status_route.route_seam_refused(ctx, routes_queued):
        control_tools.configure_profile(broker=broker, profile=profile, data_dir=data_dir)
        control_listed = False
    else:
        control_listed = control_tools.register_control_tools(ctx, broker=broker, profile=profile, data_dir=data_dir)
    listed_tools = TOOL_NAMES if control_listed else without_control
    profile_registry.register_listener_profile(
        profile=profile,
        store=store,
        broker=broker,
        tools=listed_tools,
        hooks=HOOK_NAMES,
        version=version,
    )

    # ── Hooks ──────────────────────────────────────────────────────────
    ctx.register_hook("pre_llm_call", hooks.pre_llm_call)
    ctx.register_hook("pre_tool_call", hooks.pre_tool_call)
    ctx.register_hook("post_tool_call", hooks.post_tool_call)

    # ── Bundled skill ──────────────────────────────────────────────────
    skills_dir = Path(__file__).resolve().parent / "skills"
    skill_md = skills_dir / "hermes-browser-extension" / "SKILL.md"
    if skill_md.is_file():
        ctx.register_skill("hermes-browser-extension", skill_md)
