# Troubleshooting

## Cannot connect

Check the machine that runs Hermes first. These two commands tell you most of what is wrong:

```bash
curl http://127.0.0.1:8642/health
curl -H "Authorization: Bearer <API_SERVER_KEY>" http://127.0.0.1:8642/v1/models
```

| You see | What it means | What to do |
| --- | --- | --- |
| `curl /health` gets no answer, or the panel says *"The extension could not open a connection to the Hermes API"* or *"Nothing answered at this address."* | Nothing is listening at that address. | Check that `API_SERVER_KEY` is set and is 16 or more characters: without it Hermes does not start the API server, even on `127.0.0.1`. Restart the gateway (`hermes gateway restart`), then check the address and port. For a remote gateway, start the tunnel or VPN first. See the [connection guide](./connection-guide.md#where-is-your-hermes). |
| *"Hermes API token was rejected"* or *"The gateway did not accept this key."* with a key you believe is right | Either the key differs from the gateway's, or, on a release before the `Origin` fix, the request was refused for its `Origin` header (the same bare 403). | Paste the key again from the Hermes `.env` (`hermes config env-path` shows where it is). A named profile has its own key in `profiles/<name>/.env`. If the key is right and models load but the first message fails, see the next row. |
| Models load, but sending a message fails with a 403, or *"Browser blocked this request at the origin layer"* | Hermes refused the request because of its `Origin` header. Current builds remove that header. The Firefox add-on 0.4.1 and browsers that ignore extension network rules still send it. | Add the origin the panel names to `API_SERVER_CORS_ORIGINS` in the Hermes `.env` and restart the gateway. [Connection guide: 403](./connection-guide.md#if-a-message-is-refused-with-a-403). |
| *"Hermes isn't answering on this computer."* | Neither the API server (port 8642) nor Hermes Web (port 9120) answered. | Run `hermes webapp` on this computer, then choose **Connect to Hermes** again. If your Hermes uses another port, choose **Manual setup**. |
| *"Nothing answered at …"* after you enter an address | This computer can't reach Hermes there, or it uses another port. | Check that Hermes is running and that Tailscale or your VPN is connected. The panel tries ports 8642, 9120 and standard HTTPS; add any other port to the address. |
| *"Use an https:// address for a server on the internet."* | Plain HTTP would send your key or sign-in unprotected. | Put HTTPS in front, for example with `tailscale serve`. See the [connection guide](./connection-guide.md#where-is-your-hermes). |
| *"That key doesn't match this Hermes."* | The key belongs to another Hermes or was replaced. | Run the command the panel shows on the machine that runs Hermes and paste what it prints. |
| *"This address answered, but not as Hermes."* | The address is something else: often the dashboard (port 9119) or the Webapp (port 9120) instead of the API server (port 8642). | Use the API server's address, `http://<host>:8642` by default. |
| *"This Hermes runtime does not expose the requested extension route yet."* | The gateway is running but lacks a route this feature uses. | Update Hermes. For Hermes Control, install the extension's Hermes plugin for that profile and restart the gateway (see below). |
| The test passes over HTTPS in a tab but not in the panel | The gateway uses a certificate the browser has not accepted. | In Add connection, choose **Open address**, accept the certificate in that tab, then test again. |
| Replies stop after a few seconds behind nginx or another proxy | The proxy buffers or cuts the streamed reply. | Turn buffering off and raise the read timeout. The [connection guide](./connection-guide.md#behind-an-https-reverse-proxy) has the lines. |
| Hermes Control is missing, or says it is not available | Current Hermes gets Hermes Control from the extension's plugin. | `hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable` for that profile (the catalog name installs plugin 0.4.1, which cannot attach), restart the gateway, press **Test connection**. See [Hermes Control says it is not available](#hermes-control-says-it-is-not-available-on-this-hermes). |
| Adding a connection says *"That Hermes is already saved as …"* | The same kind and address (or the same Hermes Cloud agent origin) is already a saved connection. | Select that saved card to switch to it, or change the address if this is a different gateway. Rename or delete the old entry first if you meant to replace it. |
| A saved Hermes Cloud connection says it opened Hermes Cloud, or switched to a different agent | Its own agent tab was closed, or a different Cloud agent tab is open. | The saved entry remembers its agent's origin. Press **Connect to Hermes**; it opens that agent's page if needed and continues once the page loads. Sign in there if asked. It never reconnects to another agent. |

**Settings > About & Diagnostics > Copy Diagnostics** collects your version, connection and each capability's state. Paste it into a GitHub issue if none of this helps. It leaves out keys, tokens and page text.

### The side panel shows a runtime warning but still says connected

v0.3.0 introduced separate connection and runtime warnings. When a gateway answers a request with a runtime error, the Browser stays connected and shows a warning instead of labeling the gateway unreachable. Check the Hermes Agent logs for the failing dependency or component.

For tracebacks like `int() argument must be a string, a bytes-like object or a real number, not 'NoneType'`, check the Hermes Agent logs on the machine running the gateway. If the traceback mentions `computer_use` or `cua-driver`, run:

```bash
hermes computer-use doctor
```

That diagnostic belongs to the Hermes runtime/tool layer, not to Browser extension packaging or Chrome permissions.

### Profiles, skills, or voice dictation fail after a Hermes update

Current Hermes can serve profiles and skills through API routes when no dashboard is available. If those routes are missing, the extension keeps the last loaded profile details and tries the older dashboard path. It does not clear a working roster because one discovery route changed. Profiles, skills, and transcription each need their own advertised route, so a connection that loads one of them may still be missing another.

Pictures attached to a message are stored on the machine running Hermes. Reopening the session shows them when that gateway serves stored files, and the panel keeps the previews it still holds when it does not. A session that is open keeps refreshing while its reply runs; reopening it from the session list is no longer needed to see new output.

Voice dictation uses the API transcription route first, then the dashboard route, then browser speech. A dashboard that does not provide its session token is skipped. Browser speech can still fail independently when the browser has not finished installing its language pack or does not support the requested recognition mode.

### A reply is not read aloud, or the voice is not the one I set in Hermes

The speaker button uses the Hermes dashboard's `/api/audio/speak` route, which synthesizes with the active profile's `tts` setting and returns the audio to the panel. It needs the Hermes Desktop dashboard (or the Hermes Web listener you are signed in to) to be reachable from this computer, the same as dictation through the dashboard. Settings → About & Diagnostics → **Voice (read aloud)** shows which route is active. If it says Browser speech, the dashboard was not reachable or has no speech route, and the browser's own voice reads; if it says the last read fell back, Hermes could not make the audio (no text-to-speech provider or key for that profile is the usual cause) and its reason is shown there. A gateway on another computer uses the browser voice for now.

### The Projects tab says projects are not available

Projects and Move need the Hermes dashboard WebSocket and a gateway that advertises session authority. The tab names which of these is missing: a REST-only connection, a gateway that did not report session authority (update Hermes), a connection that has not finished connecting, or a gateway that answered "method not found" for a projects call. Recents keeps working in every case. A project's folder is a path on the machine running Hermes, so type it; a browser cannot browse that machine's folders. If a move says it was not confirmed, or that the connection dropped, open the move again and check the session's folder before relying on it.

### Compact context is disabled, or says it did nothing

The button is disabled with its reason when the connection is REST-only, the gateway has no session authority, Hermes answered "method not found", or a turn is running (stop it first). "Nothing to compact" means the session is already short enough. If the answer was lost, nothing is sent twice: check the session, then press Compact again. Compaction waits up to three minutes for the summary.

### A capability row reads Cached, Unknown or "Not advertised by this gateway"

Cached means the answer is old or its connection has closed; it is shown for information and never used to start anything. Reconnect and open Settings again to renew it. "Not advertised" means the gateway did not say, which is different from unsupported. The Browser Companion Plugin row reads this way only until the extension has asked the plugin itself (a read-only status route on the API server, with `/v1/toolsets` as a cross-check); after that it says ready, outdated, disabled, not installed or unreachable with the exact reason. "Not installed" means not loaded on that gateway: not installed, not enabled for the profile, or the gateway was not restarted since. `node scripts/enable-bot-companion-tools.mjs --list` on the Hermes machine shows where the plugin is installed for each profile.

### My message says it was not delivered, refused, busy, or the session is gone

Your draft is kept and the reason appears in a toast. A busy session is another window or client running a turn in it, and the gateway stays connected. A refused message is sent once, never in a loop. "Not delivered" means Hermes has no record of the message and the session is idle; nothing is resent automatically, so send it again yourself, but check the history first if Hermes stores messages in a form this panel might not recognise. "Session gone" means the gateway no longer has the session, and no new session is created under it.

### Hermes Control refuses with `restricted_frame`

A frame on the attached page is on a restricted address, has moved to one since the page was read, or is laid over the control, or the click would land in a frame from another site that Chrome runs in its own process. Those frames are not read or acted on. Ask Hermes for a fresh view of the page, or act on the control yourself.

### Hermes Control says it is not available on this Hermes

Hermes builds from October 24, 2026 on (canary, and every release after 0.22.5) no longer carry extension control themselves; the extension's Hermes plugin brings it back. Install it for the profile you chat with, `hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable` (for a named bot, `hermes -p <name> plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable`; the catalog name installs plugin 0.4.1 through Hermes 1.1.1, which cannot attach), restart the gateway, then press **Test connection** and turn Hermes Control on again. Settings > About & Diagnostics shows whether the plugin is loaded. On a gateway that serves several bots at one address, install the plugin for each bot and restart once. The plugin adds its status and Hermes Control routes at their plain paths only, for the profile that registered them. A named bot with its own gateway address gets them there. On a shared address, a named bot's Hermes Control and plugin status need Hermes to serve that bot's own plugin routes under `/p/<bot>/api/plugins/...` ([NousResearch/hermes-agent#147703](https://github.com/NousResearch/hermes-agent/pull/147703)); until your Hermes has that, those requests answer 404 *Unknown or unconfigured profile*, so use the default bot for Hermes Control there. Chat with named bots is unaffected. See [companion-plugin/README.md](../companion-plugin/README.md).

### Hermes Control says Hermes refused the Control connection (handshake 403)

The gateway accepted the registration but refused the Control WebSocket: Chrome sends the extension's `chrome-extension://<id>` origin on a WebSocket handshake, and Hermes answers 403 to an origin that is not in `API_SERVER_CORS_ORIGINS`. Chat is unaffected. Add the extension's origin (**Settings > About & Diagnostics > Copy Diagnostics**, **Extension origin**) to `API_SERVER_CORS_ORIGINS` in the Hermes `.env`, restart the gateway and press **Test connection**; see [Hermes Control needs the origin](./connection-guide.md#hermes-control-needs-the-origin). An unpacked build's id changes when its folder moves.

### Hermes Control never attaches and the panel says the plugin could not open the session store

The panel says *The Hermes plugin could not open this Hermes's session store*, and older panels say *Session database unavailable*. The plugin copy cannot find the gateway's session store. A plugin older than 0.4.2 does this on Hermes 0.23.5 and newer: it loads and the status route answers, but registering a controller returns 503 `session_db_unavailable`. The Hermes plugin catalog can still pin 0.4.1, so a plain `hermes plugins install hermes-browser-extension --enable` lands on it (`hermes plugins list` shows the version). Replace it with this repository's copy and restart the gateway:

```bash
hermes plugins remove hermes-browser-extension
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes gateway restart
```

Use `--profile <name>` on both commands for a named bot. Press **Test connection** afterwards and attach a tab again. If the plugin is already 0.4.2 or later (0.5.0 adds inline screenshots on Hermes 1.0.8 and later, but 0.4.2 is enough to attach), the gateway log (`logs/gateway.log` under the Hermes home) says why the store could not be opened.

### The plugin is reported as an older copy under its old name

Before 0.4.0 the plugin was called `hermes-browser-companion`, and its control tools were named `browser_*`, which Hermes' own Camofox plugin also uses. Remove the old copy and install the new one: `hermes plugins remove hermes-browser-companion`, then `hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable` (each with `--profile <name>` for a named bot), and restart the gateway.

### Plugin tools say "unavailable"

A copy of the plugin staged before the hook-worker fix cannot hand its authorization to its tools under Hermes' hook worker, so every owner-gated tool reports unavailable. Compare the `version` in the installed `plugin.yaml` with this repository's (`node scripts/enable-bot-companion-tools.mjs --list` does it for every profile), reinstall with `hermes plugins install ... --force` (or move an old nested copy out first) and restart that profile's gateway. See [companion-plugin/install.md](../companion-plugin/install.md).

### Native Hermes computer use is not working

Hermes Browser Extension does not control your desktop. Chromium builds request the `debugger` permission only for opt-in Hermes Control, which drives tabs you attach; Firefox builds omit it. Native desktop control is separate and comes from Hermes Agent's `computer_use` toolset via `cua-driver`.

On the machine running Hermes, verify computer use directly:

```bash
hermes tools list
hermes computer-use status
hermes computer-use doctor
```

If `doctor` says the driver is missing:

```bash
hermes computer-use install
```

Then start a fresh Hermes session with the toolset enabled:

```bash
hermes -t computer_use chat
```

Common blockers from the Hermes docs:

- Windows over SSH runs in Session 0 and cannot see the interactive desktop; use the console/RDP session or the cua-driver Windows autostart pattern.
- Elevated/admin windows cannot be driven by a normal-integrity Hermes process on Windows.
- macOS needs Accessibility + Screen Recording permissions.
- Linux needs a reachable X11/Wayland display and AT-SPI.

