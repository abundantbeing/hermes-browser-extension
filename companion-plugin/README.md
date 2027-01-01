# Hermes Browser Extension: the Hermes plugin

The Hermes side of the [Hermes Browser Extension](https://github.com/abundantbeing/hermes-browser-extension),
the browser extension that connects your own browser to your Hermes Agent. It is
not a separate browser: it works in the browser you already use, in the tabs you
choose to share.

The plugin gives Hermes two things:

- **Hermes Control.** Your agent works in your real browser tabs, the ones you
  attach and the ones it opens, across several tabs at once: it reads pages,
  clicks, types, fills forms, scrolls, opens pages in new background tabs,
  switches between them, closes and groups them. The extension asks you before
  anything consequential (sending, buying, deleting, switching what you are
  looking at), and it never touches password or payment fields.
- **Browser context.** The page, selection and tabs you send with a message
  reach the agent as untrusted reference data, through seven read-only tools.

## What you need

| You need | For |
|---|---|
| **Hermes Agent 0.22 or newer**, with its API server on: `API_SERVER_KEY` set, 16 or more characters | Everything |
| **The Hermes Browser Extension**, connected to that Hermes | Everything |
| **This plugin**, installed and enabled for every Hermes profile the extension talks to, then that profile's gateway restarted | Hermes Control on Hermes builds without built-in extension control (canary builds from Oct 24, 2026, and every release after 0.22.5); the browser-context tools on any Hermes |
| **A Chromium-based browser** (Chrome, Edge, Brave, Comet, Arc, ...) | Hermes Control. Firefox gets a restricted Hermes Control (read, navigate, scroll, screenshots, tabs; no clicks or typing, since it has no debugger API), see [guides/firefox.md](../guides/firefox.md) |
| **The extension's address in `API_SERVER_CORS_ORIGINS`** (`chrome-extension://<id>`) | Required for Hermes Control: Chrome keeps the origin on the Control connection's opening handshake and Hermes answers 403 without it. For chat and context only the Firefox add-on 0.4.1 and browsers that ignore extension network rules need it; current builds remove the `Origin` header Hermes refuses. When it is needed, the panel says to add it, and Copy Diagnostics lists the origin |

Hermes 0.22.5 and earlier still carry Hermes Control in Hermes itself; where it is
switched on, the extension uses that, this plugin registers no `tab_*` tools, and it
adds the browser-context tools.

Things to know:

- **Named profiles (bots).** Each profile needs the plugin enabled and its own
  `API_SERVER_KEY`. The plugin adds its routes at their plain paths only, for the
  profile whose `register()` added them. A named profile with its own gateway
  address gets them there. On a gateway that serves several profiles at one
  address, a named profile's Hermes Control and plugin status need Hermes to serve
  that profile's own plugin routes under `/p/<profile>/api/plugins/...`
  (NousResearch/hermes-agent#147703); until your Hermes has that, use the default
  profile for Hermes Control there. Chat with named profiles is unaffected.
- **Hermes Cloud and keyless dashboard connections** gate opt-in page context
  in the extension through its per-connection consent ledger and send it over
  the dashboard WebSocket, so those turns skip this plugin's HTTP context-upload
  route. If this plugin is enabled on that profile, its hooks still receive those
  turns, including any page context you approved. The plugin's Control HTTP
  routes are not reachable on those transports.
- **One browser per chat.** Hermes Control drives the browser that attached the
  chat; two browsers on the same chat are refused rather than guessed between.

## Install

```bash
# from the Hermes plugin catalog: the version the catalog has reviewed and pinned
hermes plugins install hermes-browser-extension --enable

# or the newest version, straight from this repository
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable

# then restart the gateway, and check
hermes gateway restart
hermes plugins list
```

Both commands install the same plugin. The catalog name installs the commit the
Hermes plugin catalog pinned (`hermes plugins info hermes-browser-extension` shows its
version), which can lag a release; a catalog copy older than 0.4.2 cannot attach Hermes
Control on Hermes 0.23.5 and newer. Through Hermes 1.1.1 the catalog still pins 0.4.1,
so use the repository URL for Hermes Control. The repository URL installs the newest commit, and
is the only form Hermes 0.22.x accepts.

For a named profile, put `-p <name>` before `plugins` (`--profile <name>` after the
command also works). Install it for each profile you chat with, then restart the
gateway once. Already on 0.4.0?
Update it the same way (`hermes plugins update hermes-browser-extension --profile <name>`;
for a catalog copy, `hermes plugins remove` and then the URL install, because Hermes
refuses `--force` over a catalog copy), because Background task tabs need the
0.4.1 plugin. Then, in the extension,
open **Settings › About & Diagnostics**: the plugin's row says whether it is
loaded, its version and its tools. To use Hermes Control, turn it on in the
**Hermes Control** panel and attach a tab.

Coming from the plugin's previous name, `hermes-browser-companion`? Remove that
copy first (`hermes plugins remove hermes-browser-companion`): both register the
same context tools. The extension flags an old copy in About & Diagnostics.

[install.md](install.md) has per-profile commands, upgrading, every route and
the full tool reference.

## What it adds to Hermes

- **Twenty Hermes Control tools**, always listed and acting only while your
  browser is attached to the chat or Background task tabs are authorized: `tab_list`, `tab_create`, `tab_activate`, `tab_close`,
  `tab_group`, `tab_ungroup` to manage tabs, and `tab_navigate`, `tab_back`,
  `tab_snapshot`, `tab_screenshot`, `tab_click`, `tab_type`, `tab_fill`,
  `tab_select`, `tab_press`, `tab_hover`, `tab_drag`, `tab_scroll`,
  `tab_scroll_to` and `tab_batch` to act in a page. Every page action takes a
  `tab_id`, so the agent can work in a background tab without moving you, and
  every result says which tab it ran in. They are separate from Hermes'
  `browser_exec` and from other plugins' `browser_*` tools.
- **Seven context tools**: `browser_context_status`, `browser_get_context`,
  `browser_clear_context`, `browser_event_log`, `browser_control_status`,
  `browser_context_journal`, `browser_text_utility`.
- Six hooks (`pre_llm_call`, `pre_tool_call`, `post_tool_call`, and
  `on_session_finalize`, `on_session_reset`, `on_session_delete`, which end a
  chat's Background task tabs), one bundled skill (`hermes-browser-extension`)
  and eight routes on the API server under `/api/plugins/hermes-browser-extension/`
  (status, browser context, actions, Hermes Control's registration and live connection, and
  the bot roster and avatar), each behind the API server's own authentication.

## Selecting multiple options

Use `tab_select` with `value` for a single option. For a native `<select multiple>`
use `values` instead to **replace** the selection, not append to it. Include every
option you want to keep. For example, with a fresh reference from `tab_snapshot`:

```json
{"ref":"@e12","values":["North","South"]}
```

Supply 2 to 20 distinct, nonblank, exact visible labels (up to 128 UTF-16 code
units each). Do not mix `values` with a scalar selector or use it in `tab_batch`.
Use an attached tab, not a background task tab. The companion and extension
must both support this feature. It requires explicit
approval even in YOLO mode. A custom menu alone is not a native multi-select.
After dependent fields update, take a fresh snapshot and verify the selected
options. If a selection cannot be verified, inspect the form before retrying:
page handlers may already have run. Selection does not confirm server results.

## Background task tabs

For a paired local Chromium gateway with the companion plugin’s tab tools, enable **Background task tabs** once,
in the Hermes Control card under **Settings > Permissions & Control**. With the browser open, gateway chats
such as Feishu can use `tab_create` to open a page without Attach. The first page
opens an independent background group, and later pages from the same Hermes
session join it. Existing tabs are outside its scope. The grant belongs to the
first chat that uses it after it is turned on: other chats get
`grant_other_chat`. A chat continued through context compression keeps it.
When that chat ends (`on_session_finalize`, the chat `/new` closed in
`on_session_reset`, or each chat `on_session_delete` removes), the plugin tells
the extension, which releases the chat's tabs and turns **Background task
tabs** off. A browser that is offline then hears it when it attaches again. A
gateway restart does not end the chat. Use individual page actions in this mode. Use manual Attach for batches and actions that require the foreground or an approval.

Turn off **Background task tabs** to revoke the background connection. Chrome
may leave task tabs open after revocation or an extension restart. A new worker
does not take control of those old tabs. Cancelling Chrome’s debugging banner also removes that tab from the background session.

## Disclosure

- **It acts in your browser only through the extension, and only in the tabs you
  attached or it opened.** What needs your approval is decided in the extension.
  Raw CDP, page scripts and file transfer are not part of it, and the plugin
  refuses URLs that point at cloud-metadata addresses or carry an API key.
- **No outbound network calls.** It opens no connection to any host. The extension
  connects to the plugin's routes on your Hermes API server, never the other way.
- **No credentials.** It reads no secret, `.env` file, token store or OAuth state,
  declares no `requires_env` and asks for no privileged capability
  (`capabilities: []`).
- **No shell commands, no background processes, no telemetry.**
- **Page data stays in memory.** Context a turn delivers is held for at most 300
  seconds, bound to that turn, and consumed on read. What it writes to disk is
  metadata only (opaque ids, hashes, tool names, timestamps) under its own profile
  data directory, plus screenshots the agent takes: private files, the eight
  newest kept for an hour at most. A model that takes images in tool results
  (Hermes 1.0.8 and later) also sees the screenshot inline.
- **What it reads outside its own data.** Its own `plugin.yaml`, for the
  version it reports. For the bot roster and avatar routes, each served
  profile's `profile.yaml` (only the bot's title, shape, colour and picture are
  returned) and its avatar image. For Hermes Control, the compression lineage of
  the chat a tool call comes from, read from Hermes' own session store, so a
  chat Hermes compressed keeps its attached browser.
