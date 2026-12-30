# Connection guide

Everything you need to connect the Hermes Browser Extension to your Hermes, wherever that Hermes runs. Start with the quick way below. The rest of the guide is for setting up an address, a key or Hermes Control by hand.

## The quick way: Connect to Hermes

Press **Connect to Hermes** in the side panel and say where your Hermes runs. The panel looks for it and asks only for what that Hermes needs.

| Hermes is… | Choose | What happens |
| --- | --- | --- |
| On this computer (WSL2 and Docker with published ports too) | **This computer** | With Hermes Web on, you sign in and need no key. Without it, the panel shows the command that prints your key and a field to paste it. |
| On a VPS, a home server or another computer | **Another computer** | Enter its name or address, such as `hermes.example.com` or `192.168.1.50`. You don't need the port. Then sign in, or paste the key. |
| On your tailnet | **Another computer** | Enter the Tailscale name or address, such as `hermes-box.tail1234.ts.net` or `100.101.102.103`. |
| On Hermes Cloud | **Hermes Cloud** | The panel uses the agent you are signed in to in this browser. If none is open, it opens Hermes Cloud for you. |

- **Sign-in needs Hermes Web or a dashboard with sign-in.** Turn Hermes Web on once with `hermes webapp` on the machine that runs Hermes. For another computer, also give it an address: see [Open the chat in Hermes Web](#open-the-chat-in-hermes-web).
- **Ports it tries:** 8642 (the API server), 9120 (Hermes Web) and the standard HTTPS port. If yours is different, add it to the address, for example `hermes.example.com:8443`.
- **Servers on the internet are only tried over HTTPS.** Plain HTTP is tried only for private addresses: your own network, your tailnet and this computer.
- **Looking for Hermes sends no key and no sign-in.** They go only to the Hermes you then connect to.
- **Through an SSH tunnel,** use **Manual setup**, because the tunnel's port is your choice.

## Add another connection

**Settings > Connections > Add connection** uses the same finding as **Connect to Hermes**, so a second, third or tenth gateway is as easy as the first:

1. Choose where it is: **This computer**, **Another computer** or **Hermes Cloud**.
2. For another computer, type its name or address (a Tailscale name, a LAN address or an HTTPS address; no port needed). Leave the name empty and the connection is named from the host or Cloud agent.
3. Press **Next**. The panel finds that Hermes and picks the sign-in or API key route for you. **Options** keeps custom headers and a self-signed certificate out of the way until you need them.
4. Press **Add connection**. The connection is tested before it is added and switched to; a failed or cancelled add leaves the current connection and the saved list as they were.

The same Hermes added twice is refused with its saved name, so check the saved cards to switch to it instead. **Manage connections** in the agent menu opens the same list and Add window.

Every saved connection keeps its own address, sign-in or key, headers and — for Hermes Cloud — its own agent origin. You can keep several of each kind, including two remote machines or two Cloud agents, and switch between them in any order. A saved Cloud entry finds its own signed-in agent tab by origin even when another tab is active; if the tab is closed, **Connect to Hermes** opens that agent's page and continues once it loads.

## How a connection works

There are two ways in: a **sign-in** to Hermes Web or a Hermes dashboard, which needs no key, and the **Hermes API server**, the HTTP API that Hermes' gateway serves. The API server needs two things:

1. **An address the browser can reach.** On the same computer this is `http://127.0.0.1:8642`.
2. **The API server key**, `API_SERVER_KEY` from the Hermes `.env`.

Hermes turns the API server on as soon as `API_SERVER_KEY` is set, and it refuses to start the API server without a key of at least 16 characters. That is true on `127.0.0.1` too. A missing or short key is the most common reason nothing answers.

You do **not** need to add the extension to `API_SERVER_CORS_ORIGINS` for chat, page context and sessions any more. **Hermes Control still needs it** (see [Hermes Control needs the origin](#hermes-control-needs-the-origin)).

For chat, page context and sessions:
- The extension removes the `Origin` header from its own API requests to the gateway you connected, which is the header Hermes refuses unless it is listed.
- Builds from source after this change do this, and so will the next release.
- The Firefox add-on 0.4.1 and browsers that ignore extension network rules (see [If a message is refused with a 403](#if-a-message-is-refused-with-a-403)) still need the line.
- When the panel sees that refusal, it names the exact line to add.

**The Hermes plugin is not needed for chat.** Chat, page context, sessions, models and attachments work without it. The plugin adds Hermes Control (Hermes operating your tabs) and Background task tabs. See [Add Hermes Control](#add-hermes-control-the-plugin).

## Step 1: give Hermes an API key

Skip this if you connect by signing in.

Do this on the machine that runs Hermes.

1. Check for an existing key and its length:

   ```bash
   hermes config get API_SERVER_KEY
   hermes config get API_SERVER_KEY --raw | tr -d '\n' | wc -c
   ```

   The first command masks the value (`99e9...674b`, or `***` for a short one), so it shows only whether a key exists (`Config key not set: API_SERVER_KEY` means none). The second prints the real length without printing the key; on PowerShell, `(hermes config get API_SERVER_KEY --raw).Trim().Length` does the same. Reuse a key that is already set and at least 16 characters long. `hermes config set` **replaces** the key: other clients, scripts and extensions that still use the old value lose access after you restart the gateway. Generate a new key only when you intend that rotation.

2. If you need a new key, make one of 32 or more random characters:

   ```bash
   # macOS, Linux, WSL
   openssl rand -hex 32
   ```

   ```powershell
   # Windows PowerShell: 32 random bytes as 64 hex characters
   $bytes = New-Object byte[] 32
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   -join ($bytes | ForEach-Object { $_.ToString('x2') })
   ```

3. Save it in Hermes when it is new or too short:

   ```bash
   hermes config set API_SERVER_KEY <the-key>
   ```

   Or add `API_SERVER_KEY=<the-key>` to the Hermes `.env` yourself. `hermes config env-path` prints where that file is:
   - `~/.hermes/.env` on macOS, Linux and WSL;
   - `%LOCALAPPDATA%\hermes\.env` on a new native Windows install (older installs use `%USERPROFILE%\.hermes\.env`);
   - `$HERMES_HOME/.env` if you moved the data folder.

4. Restart the gateway so it picks the key up:

   ```bash
   hermes gateway restart      # Hermes runs as a service
   hermes gateway run          # or run it in the foreground
   ```

5. Check it from the same machine:

   ```bash
   curl http://127.0.0.1:8642/health
   curl -H "Authorization: Bearer <the-key>" http://127.0.0.1:8642/v1/models
   ```

   ```powershell
   # Windows PowerShell 5.1: curl is Invoke-WebRequest and does not accept -H; use curl.exe or Invoke-RestMethod
   curl.exe http://127.0.0.1:8642/health
   curl.exe -H "Authorization: Bearer <the-key>" http://127.0.0.1:8642/v1/models

   # Or with built-in cmdlets:
   Invoke-RestMethod http://127.0.0.1:8642/health
   Invoke-RestMethod http://127.0.0.1:8642/v1/models -Headers @{ Authorization = "Bearer <the-key>" }
   ```

   The first command should print a small JSON status. The second should list at least one model.

Read the key with `hermes config get API_SERVER_KEY --raw` when you need to paste it into the extension.

On Windows, `Copy_Hermes_Browser_API_Key.cmd` in this repository copies the key from your Hermes `.env` to the clipboard.

## Step 2: connect the extension

1. Open the side panel (the Hermes icon, Alt+H on Chromium, Ctrl+Shift+H for the Firefox sidebar).
2. Press **Connect to Hermes** (see [the quick way](#the-quick-way-connect-to-hermes)). To enter everything yourself, choose **Manual setup** there or use **Settings > Connections > Add**.
3. Pick where Hermes is, enter the address and paste the key:

   | Hermes is… | Choose | Address |
   | --- | --- | --- |
   | On this computer (including WSL2 and Docker with a published port) | This computer / **Local gateway** | `http://127.0.0.1:8642` |
   | On another computer, through an SSH tunnel | **Local gateway** | `http://127.0.0.1:<tunnel port>` |
   | On another computer, through Tailscale, a VPN or your LAN | **Remote gateway** with the key | The address from the matching section below |
   | Behind your own HTTPS reverse proxy | **Remote gateway** with the key | `https://hermes.example.com` |
   | Hermes Cloud | **Hermes Cloud** | No address. Open your signed-in Cloud agent tab first. |

4. Press **Test connection**, then send a message.

**Settings > Connections** keeps several connections, so you can switch between, say, Hermes on this computer and Hermes on a VPS. Each keeps its own address, key and options in this browser only, and each Hermes Cloud connection keeps its own agent origin. Adding another connection uses the same Hermes finding and sign-in-or-key choice as **Connect to Hermes** (see [Add another connection](#add-another-connection)), tests it before switching, names it from its host or Cloud agent when you leave the name empty, and refuses to save the same Hermes twice.

**Planning to use Hermes Control?** It runs only on a gateway at a `127.0.0.1` / `localhost` address (**Local gateway**) or at an `https://` address (**Remote gateway**). Chat works over plain `http://` to another machine, but Hermes Control refuses it, because its control connection must not cross a network unencrypted. The recipes below say which kind of address each one gives you: an SSH tunnel and `tailscale serve` both work with Hermes Control, a plain LAN or tailnet IP address is chat only.

## Where is your Hermes?

### On this computer

Use `http://127.0.0.1:8642` (or the `API_SERVER_PORT` you set). The API server listens on `127.0.0.1` by default, which is the safest choice. Nothing else is needed.

### In WSL2, with the browser on Windows

WSL2 forwards `localhost` to Windows by default, so `http://127.0.0.1:8642` usually works from the Windows browser.

If it does not, your WSL networking mode does not forward `localhost`:
1. Set `API_SERVER_HOST=0.0.0.0` in the Hermes `.env` inside WSL and restart the gateway.
2. Find WSL's address with `hostname -I`, run inside WSL.
3. Connect to `http://<that-address>:8642` as a Remote gateway.

Keep the Windows firewall closed to other machines.

### In Docker

Bind the API server to every interface **inside** the container, and publish the port only on the host's loopback:

```bash
docker run ... \
  -e API_SERVER_KEY=<the-key> \
  -e API_SERVER_HOST=0.0.0.0 \
  -p 127.0.0.1:8642:8642 \
  <your-hermes-image>
```

Then connect to `http://127.0.0.1:8642`. Publishing `-p 8642:8642` without `127.0.0.1:` exposes the API server to your network.

### On a VPS or another computer, over Tailscale (recommended for remote)

Keep the API server on loopback on the Hermes machine and let Tailscale give it a private HTTPS address:

```bash
# on the Hermes machine
tailscale serve --bg 8642
```

Tailscale prints an address like `https://hermes-box.tail1234.ts.net`. Add a **Remote gateway** with that address and the key and install the [companion plugin](#add-hermes-control-the-plugin) on the Hermes machine.

**What you get on `https://…ts.net` (Remote API + key + plugin):**
- **Page context:** available after you approve **Share page context with this connection** in Settings (default off).
- **Hermes Control:** works on tabs you explicitly attach once you enable **Settings > Permissions & Control > Hermes Control** (full clicks/typing on Chromium, read/navigate/tabs on Firefox).
- **Still local-only:** **Background task tabs** are refused over remote connections (`background_browser_local_only`).

Without `tailscale serve`, you can instead:
1. Set `API_SERVER_HOST` to the machine's Tailscale IP (`100.x.y.z`).
2. Restart the gateway.
3. Connect to `http://100.x.y.z:8642`.

The API server is then reachable only inside your tailnet. That address is plain HTTP, so it is chat only: use `tailscale serve` for Hermes Control.

### On a VPS or another computer, over an SSH tunnel

Keep the API server on loopback on the server and forward a local port to it. Use a local port that your own Hermes does not use:

```bash
ssh -N -L 18642:127.0.0.1:8642 user@your-server
```

While that command runs, add a **Local gateway** (this computer) at `http://127.0.0.1:18642` with the server's key. Hermes Control needs a loopback address, so this recipe uses **Local gateway** for transport even though Hermes runs on the remote machine. The extension cannot open the tunnel itself: start it before you connect, and keep it running. A tool like `autossh` or a system service keeps it up.

**Local gateway** also scans this computer for a Hermes Desktop dashboard. If Hermes is still running here while you use the tunnel, that local dashboard's bots can appear beside the remote one, and chat can fall back to the local gateway when the tunnel drops. **Stop the Hermes gateway on this computer** before you connect through the tunnel, or use a browser machine with no local Hermes. Prefer `tailscale serve` on the server when you need Hermes Control without that constraint.

**Page context boundary:** Chat and page context sent through the tunnel **leave this computer** and are handled by the **remote** Hermes. That is not the same as Hermes running locally on this machine. The extension decides **Share page context** from the gateway URL only: a loopback address is treated as local and **does not** show the remote consent gate. Understand that boundary before you share page context over a tunnel. For the remote consent gate, connect as **Remote gateway** (for example with `tailscale serve`) instead of a loopback tunnel.

### On another computer on your home or office network

1. On the Hermes machine, set `API_SERVER_HOST=0.0.0.0` (or that machine's LAN address) and restart the gateway.
2. Allow port 8642 through that machine's firewall for your local network only.
3. Add a **Remote gateway** at `http://<lan-address>:8642`, for example `http://192.168.1.50:8642`.

Plain HTTP is fine for chat on a network you trust, but Hermes Control needs a loopback or HTTPS address: for it, use an SSH tunnel to that computer (and connect to the tunnel as this computer) or put HTTPS in front. Do not forward port 8642 on your router.

### Behind an HTTPS reverse proxy

Point the proxy at `http://127.0.0.1:8642` and keep the API server on loopback. Replies stream as server-sent events, so turn response buffering off and allow long requests.

Caddy (streams by default):

```caddyfile
hermes.example.com {
  reverse_proxy 127.0.0.1:8642
}
```

nginx (the `map` goes in the `http` block; the `Upgrade` and `Connection` lines carry Hermes Control's WebSocket):

```nginx
map $http_upgrade $connection_upgrade {
  default upgrade;
  ''      close;
}

server {
  # listen 443 ssl; server_name hermes.example.com; ssl_certificate ...;
  location / {
    proxy_pass http://127.0.0.1:8642;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_buffering off;
    proxy_read_timeout 3600s;
  }
}
```

Add a **Remote gateway** at `https://hermes.example.com` with the key and install the [companion plugin](#add-hermes-control-the-plugin) on the Hermes machine. If the proxy asks for its own sign-in header (for example Cloudflare Access service tokens), add those under **Options > Custom headers** for that connection.

**What you get behind an HTTPS reverse proxy (Remote API + key + plugin):**
- **Page context:** available after you approve **Share page context with this connection** in Settings (default off).
- **Hermes Control:** works on tabs you explicitly attach once you enable **Settings > Permissions & Control > Hermes Control** (WebSocket upgrade must be forwarded as shown above).
- **Still local-only:** **Background task tabs** are refused over remote connections.

If the proxy uses a certificate your browser does not trust yet, Add connection offers to open the address in a tab so you can accept it. Do **not** expose the API server to the internet without HTTPS and the key. It runs the real Hermes, with its tools.

### Several Hermes bots (named profiles)

One gateway serves every profile at one address. Hermes answers a named profile under `/p/<profile>/` on that address, and the extension adds that part itself when you pick the profile:

- Connect to the gateway's plain address, for example `http://127.0.0.1:8642`. Do not add `/p/<profile>` to the address: the extension would add it a second time.
- Pick the profile in the side panel's bot list.

Each named profile has its own `API_SERVER_KEY` in `~/.hermes/profiles/<profile>/.env`, but the extension stores **one** key per saved connection. **Test connection** and the bot list call the listener's plain routes (`/api/sessions`, and the like) with that key; choosing a profile only changes `activeProfile`, not the key. Paste the **listener** `API_SERVER_KEY` (from the default `~/.hermes/.env`) into the extension, and keep every profile's key the same as that listener key until the extension supports separate profile credentials.

### Hermes Cloud

Hermes Cloud uses **Trusted Dashboard Attach**:

1. Open your signed-in Cloud agent tab, or choose **Hermes Cloud** and let **Connect to Hermes** open Hermes Cloud in a new tab. Sign in and open your agent there.
2. Press **Connect to Hermes** again and approve the agent's address. That first approval is the explicit trust for that agent's HTTPS origin.
3. Add it from **Settings > Connections > Add connection** to keep it beside your other connections. The saved entry remembers that agent's origin, and shows the agent's host on its card.

The agent tab does not have to be the one you are looking at. A saved Cloud connection looks for its own agent's origin again whenever it reconnects, even if another Cloud or gateway tab is active, and if its tab was closed it opens that agent's page and continues once the page loads. Two saved Cloud agents each keep their own origin and switch independently; a saved entry never reconnects to a different agent or falls back to the active tab's agent.

The extension binds trust to that exact HTTPS origin, and verifies the tab again before minting. It mints a short-lived, single-use WebSocket ticket in the page, then verifies the WebSocket handshake before reporting success. The ticket is kept in memory only and is never stored or logged. Cloud never falls back to localhost or to a stored Local API key.

Page context, attachments, and Hermes Control on Hermes Cloud:
- Automatic browser page text, selected text, and open-tab context stay off until you approve **Share page context with this connection** in Settings for that exact verified Cloud account, profile, and origin (default off, fail closed).
- Files and images you explicitly attach in the composer still send over the dashboard socket.
- Hermes Control (tab actions, clicks, and typing) works on Cloud only when the gateway supports `browser.controller.register` over the dashboard socket; it cannot use the plugin's HTTP Control routes.
- The extension does not read dashboard cookies, store a Cloud password, or add `cookies` or `nativeMessaging` permissions.

If the connected Cloud agent does not expose `/api/auth/ws-ticket`, `/api/ws` or the required session and model RPC methods:
- The extension reports the missing capability and leaves Local and Remote settings untouched.
- Update that agent's Hermes runtime using the [official Hermes Agent installation and update docs](https://hermes-agent.nousresearch.com/docs/getting-started/installation).
- The extension never redirects Cloud to `127.0.0.1` as a fallback.

### A self-hosted dashboard, without the API server

If you run Hermes elsewhere and only expose its sign-in-protected dashboard (`hermes dashboard`), select **Remote gateway**, enter the dashboard's `https://` address and leave the key blank. With no key, the extension connects over the dashboard's `/api/ws` socket instead of the REST API server. This remains a Remote gateway connection; it is not relabeled as Hermes Cloud.

The easiest way in is **Connect to Hermes > Another computer**: enter the dashboard's address and sign in. The panel then keeps its own sign-in, and no dashboard tab has to stay open.

On a dashboard without that sign-in, the panel uses a single-use WebSocket ticket minted from a signed-in dashboard tab:
- Open the dashboard address in a normal browser tab, sign in, and keep that tab open.
- The extension mints the ticket first-party from that tab, then opens the socket.
- **Test connection** opens the socket and loads models, which confirms the whole path.

Limits in this mode:
- Automatic page context stays off until you approve **Share page context with this connection** for that exact verified dashboard account, profile, and origin; explicit user-chosen attachments still send over the socket, and Hermes Control needs gateway support for `browser.controller.register` over the socket (no plugin HTTP fallback).
- The skills list and REST profile endpoints are unavailable, because those routes are REST-only and the dashboard's REST routes are not reachable cross-origin. The profile list can still load through `profiles.list` over the socket when the gateway supports it.
- Image handling depends on what the gateway accepts over the socket. See the capability rows in Settings > About & Diagnostics.
- Projects, moving a session and Compact context work here only if the gateway reports session authority. This combination has not been exercised against a live gateway.

A remote connection never looks for, or talks to, a Hermes Dashboard on this computer, even if one is running.

## Open the chat in Hermes Web

The **Hermes Web** button in the side panel opens Hermes Web, the Webapp your gateway serves, on the chat that is on screen and the bot you picked (a named profile adds `?profile=<name>`). Turn it on once on the Hermes machine with `hermes webapp`. Settings > Connections has a **Hermes Web address** for each connection:

| Hermes is… | Hermes Web address | On the Hermes machine |
| --- | --- | --- |
| On this computer | Leave it empty: the panel uses `http://127.0.0.1:9120`. | `hermes webapp` once; it signs this browser in. |
| On a VPS over an SSH tunnel | Leave it empty and forward port 9120 as well: `ssh -N -L 18642:127.0.0.1:8642 -L 9120:127.0.0.1:9120 user@your-server`. On another local port, enter that address, for example `http://127.0.0.1:19120`. | `hermes webapp --no-open`, then open the link it prints in this browser. |
| Over Tailscale | `https://hermes-box.tail1234.ts.net:9120` after `tailscale serve --bg --https=9120 http://127.0.0.1:9120`, or `http://100.x.y.z:9120` on the tailnet address. | `hermes webapp register --public-url https://hermes-box.tail1234.ts.net:9120` (or `hermes webapp register --lan` for the tailnet address), then `hermes gateway restart`. |
| Behind an HTTPS reverse proxy | The proxy's `https://` address for port 9120, with its path if it has one. | `hermes webapp register --public-url <that address>`, then `hermes gateway restart`. |
| Hermes Cloud | Leave it empty: once your agent's dashboard says its Hermes Web is ready, the panel asks your signed-in agent tab for its address. Until then, enter it. | Nothing. |

A Hermes Web address on another computer asks you to sign in with your Nous account, or with the password set by `hermes webapp password`.

## Add Hermes Control (the plugin)

Hermes Control lets Hermes operate tabs you attach. On current Hermes it comes from the extension's Hermes plugin. Install it on the machine that runs Hermes, for each profile you chat with, then restart the gateway:

```bash
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes -p <profile> plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable   # a named profile
hermes gateway restart
```

The catalog name, `hermes plugins install hermes-browser-extension --enable`, installs the version pinned in the Hermes plugin catalog (`hermes plugins info hermes-browser-extension` shows it). Through Hermes 1.1.1 that is 0.4.1, and Hermes Control cannot attach with it on Hermes 0.23.5 and newer: registration answers 503 `session_db_unavailable`, and the panel says the plugin could not open the session store. Hermes 0.22.x has no plugin catalog. Hermes refuses `--force` over a catalog copy (*is pinned*), so to replace one, remove it first:

```bash
hermes plugins remove hermes-browser-extension
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes gateway restart
```

Then press **Test connection** and turn Hermes Control on under **Settings > Permissions & Control**. Settings > About & Diagnostics shows whether the plugin is loaded. [companion-plugin/install.md](../companion-plugin/install.md) has the details.

## Hermes Control needs the origin

Hermes Control opens a WebSocket to the gateway. Chrome does not apply the extension's header rule to a WebSocket handshake (checked in Chrome for Testing 157 with a service worker and an extension page), so that handshake always carries `Origin: chrome-extension://<id>`, and Hermes answers a bare 403 to an origin it does not list. The side panel then says Hermes refused the Control connection and to add the extension's origin to `API_SERVER_CORS_ORIGINS` (**Copy Diagnostics** lists it as **Extension origin**); Chrome's extension error log shows `WebSocket connection … failed: Error during WebSocket handshake: Unexpected response code: 403`. Chat keeps working.

Add the extension's origin as described below, restart the gateway, and press **Test connection**. A Hermes Control connection that already had the origin listed is unaffected.

## If a message is refused with a 403

The extension removes `Origin` with a browser network rule. A browser that ignores extension network rules, and the Firefox add-on 0.4.1, still send it, and then Hermes refuses with a bare 403. The panel says so and names the line to add. To fix it by hand:

1. Copy the extension's origin. **Settings > About & Diagnostics > Copy Diagnostics** includes it as **Extension origin**.
   - It looks like `chrome-extension://<id>` on Chromium.
   - On Firefox it is `moz-extension://<uuid>`. Firefox assigns a new UUID when the add-on is reinstalled.
2. Add it to the Hermes `.env`, comma-separated if you have several:

   ```bash
   API_SERVER_CORS_ORIGINS=chrome-extension://<id>
   ```

3. Restart the gateway.

An unpacked build's id comes from its folder path, so it changes if you move the folder.

## Compatibility matrix

| Surface | Supported in v0.5.0 | Fallback / note |
| --- | --- | --- |
| Chrome / Edge / Chromium 116+ side panel | Yes | Primary public support target. |
| Brave / Comet / Chromium forks | Best-effort | Must expose the Chromium Side Panel API. |
| Firefox | Install from [AMO](https://addons.mozilla.org/firefox/addon/hermes-browser-extension/) (Firefox 142+) | Chat and context in a sidebar declared with `sidebar_action`, plus a restricted Hermes Control (read, navigate, scroll, screenshots you allow, tabs). The Firefox package omits the `debugger`, `offscreen` and `sidePanel` permissions, so there is no trusted input (no clicks or typing) and no control of controls inside frames. Every row and its reason: [firefox.md](./firefox.md). |
| Safari | Not shipped | No Safari package is included. |
| Local Hermes API server | Yes | Default path: `http://127.0.0.1:8642`, with `API_SERVER_KEY`. |
| Hermes Cloud | Yes, Trusted Dashboard Attach | Requires a signed-in HTTPS Hermes Cloud agent tab. Page context stays off until approved per verified account/origin; explicit attachments send; Hermes Control needs gateway `browser.controller.register` support. |
| Remote API server | Yes, explicit address and key | Use Tailscale, an SSH tunnel, a trusted LAN or VPN, or an HTTPS reverse proxy; do not expose Hermes naked to the internet. |
| Self-hosted remote dashboard WebSocket | Best-effort | Select Remote gateway with an HTTPS dashboard address and no API key. Page context stays off until approved per verified account/origin; explicit attachments send; Hermes Control needs gateway `browser.controller.register` support. |
| Connect to Hermes | Yes | Finds Hermes on this computer, another computer or Hermes Cloud, then asks for a sign-in or the key. |
| Full-page Hermes Web view | Retired | The side panel is the supported browser surface. |
| Browser Context Protocol | Yes | Typed `hermes.browser.turn.v2` envelopes, with the v1 payload compatibility path. |
| Hermes Assist | Yes, site-aware preview/review | 31 writing environments. Never submits. |
| Page comments | Yes | Attach menu. Queues beside Ask Hermes. |
| Hermes Control | Yes (Experimental) | Opt-in MV3 controller that acts only on tabs you attach, with explicit approval gates. Needs the extension's Hermes plugin on current Hermes. Reaches controls in same-site frames of an attached page; frames from other sites are not read or acted on. Restricted on Firefox: see [firefox.md](./firefox.md). |
| Projects, move a session, Compact context | Needs session authority | Needs the dashboard WebSocket and a gateway whose `gateway.ready` reports session authority. A REST-only connection, an older gateway or one that answers "method not found" gets a plain reason instead, and Recents and the older compaction keep working. Checked against a test gateway, not yet a released Hermes. |
| Capability states | Yes | Settings > About & Diagnostics lists what this connection can do, with state, reason, source and age. A feature the gateway does not advertise reads "Not advertised by this gateway". |
| `nativeMessaging` | No | Not requested or required. |

Something not working? [troubleshooting.md](./troubleshooting.md#cannot-connect) lists each connection message and what to do about it.
