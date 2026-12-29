# Setting up the Hermes Browser Extension for a user (for AI agents)

You are an AI agent, possibly Hermes itself, and a person sent you this page and asked you to set up the Hermes Browser Extension. This page is the whole job: follow the steps in order, and do not invent others. The short version of every step is in [the checklist](#checklist) at the end.

Stable address of this guide: `https://github.com/abundantbeing/hermes-browser-extension/blob/main/guides/agent-setup.md`. The repository root also has [`llms.txt`](../llms.txt), which points here.

The steps happen in two places:
- **On the machine that runs Hermes.** You can usually do these yourself.
- **In the person's browser.** Only the person can do these: Chrome does not let a program load an unpacked extension, press its buttons or paste into it. Tell them exactly what to click.

Rules for the whole setup:
- Ask the person before you restart the gateway: a restart briefly interrupts every bot and chat on it.
- Never paste the key into a chat log, an issue or a commit, and never print it in your own output. The person pastes it into the extension.
- Do not ask the person to add anything to `API_SERVER_CORS_ORIGINS` unless [step 6](#6-optional-hermes-control) or [step 8](#8-if-something-fails) says so.

## 1. Find out where Hermes runs, which version, and which browser

Ask, or check:
- Is Hermes on this same computer as the browser, in WSL, in Docker, on a VPS, on another computer, or Hermes Cloud?
- Is the browser Chrome, Edge, Brave or another Chromium browser, or Firefox?
- Do they want Hermes to operate their tabs (Hermes Control), or only chat with page context?

On the Hermes machine:

```bash
hermes --version
hermes gateway status
```

| Hermes version | Chat and page context | Hermes Control |
| --- | --- | --- |
| Older than 0.22 | Update Hermes first (`hermes update`). | Update Hermes first. |
| 0.22.x | Works. | Built into Hermes 0.22.5 and earlier. The plugin adds the browser-context tools; install it from the repository URL, because 0.22.x has no plugin catalog. |
| 0.23.x to 1.1.x, up to 1.1.1 | Works. | Needs the plugin, installed from the repository URL: the Hermes plugin catalog still pins plugin 0.4.1, which cannot attach Hermes Control on Hermes 0.23.5 and later. |
| Newer than 1.1.1 | Works. | Needs the plugin. Use the repository URL unless `hermes plugins info hermes-browser-extension` shows a catalog version of 0.4.2 or later. Plugin 0.5.0 also returns screenshots inline on Hermes 1.0.8 and later. |

For Hermes Cloud, skip to the [connection guide's Hermes Cloud section](./connection-guide.md#hermes-cloud). It needs no key and no Hermes-side change.

## 2. On the Hermes machine: make sure the API server has a key

```bash
hermes config get API_SERVER_KEY
hermes config get API_SERVER_KEY --raw | tr -d '\n' | wc -c
```

The first command masks the value (`99e9...674b`, or `***` for a short one): it shows only whether a key exists (`Config key not set: API_SERVER_KEY` means none), never its length. The second prints the real length without printing the key. On PowerShell, use `(hermes config get API_SERVER_KEY --raw).Trim().Length`.

Reuse the key when that length is 16 or more. Only set a new one when the key is missing, too short, or the person asked to rotate it; warn them that rotation invalidates every other client still on the old key.

If it is unset or shorter than 16 characters, set one and restart the gateway:

```bash
hermes config set API_SERVER_KEY "$(openssl rand -hex 32)"
hermes gateway restart
```

- On native Windows without `openssl`, use the PowerShell lines in the [connection guide](./connection-guide.md#step-1-give-hermes-an-api-key), which turn 32 random bytes into 64 hex characters.
- `hermes config env-path` shows the `.env` file.
- Restarting the gateway briefly interrupts every bot and chat on it. **Ask the person before you restart.**
- Run `hermes gateway status` before the first restart. When it says `Running manually, not as a system service`, the person started the gateway with `hermes gateway run`, and `hermes gateway restart` does not return: it stops that gateway and starts the new one in the foreground of your command, so your shell stays blocked on it. Start it detached instead, and wait for `/health`:

  ```bash
  # macOS, Linux, WSL
  old=$(hermes gateway status | grep -o 'PID: [0-9]*' | head -1)
  nohup hermes gateway run --replace --quiet > /dev/null 2>&1 &
  for i in $(seq 1 30); do
    sleep 2
    now=$(hermes gateway status | grep -o 'PID: [0-9]*' | head -1)
    [ -n "$now" ] && [ "$now" != "$old" ] && curl -sf http://127.0.0.1:8642/health && break
  done
  ```

  The loop waits until the gateway's PID differs from the one before the replace and `/health` answers, so a reply from the old gateway cannot pass for the new one. On native Windows there is no `nohup`: open a second PowerShell window and run `hermes gateway run --replace` there.

  `--replace` stops the running gateway first. The gateway writes its own log under the Hermes home (`logs/gateway.log`), so nothing needs to be redirected to a shared directory such as `/tmp`. With a service (`hermes gateway install`), `hermes gateway restart` returns normally. Every restart in the steps below follows this rule.

Then check the API server, without printing the key:

```bash
curl -sf http://127.0.0.1:8642/health
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer $(hermes config get API_SERVER_KEY --raw | tr -d '\n')" \
  http://127.0.0.1:8642/v1/models
```

- The first prints a small JSON status (current Hermes includes its `version`). The second must print `200`; `401` means the key is wrong.
- On native Windows PowerShell 5.1, `curl` is `Invoke-WebRequest` and does not accept `-H`. Use the `curl.exe` or `Invoke-RestMethod` lines in the [connection guide](./connection-guide.md#step-1-give-hermes-an-api-key) instead.
- Both commands must succeed before you go on.
- To read the key back, the person runs `hermes config get API_SERVER_KEY --raw` in their own terminal.
- Never paste the key into a chat log, an issue or a commit. The person will paste it into the extension.

## 3. Choose the address the browser will use

| Hermes is… | Address for the extension | What you do on the Hermes side |
| --- | --- | --- |
| On the same computer | `http://127.0.0.1:8642` | Nothing more. |
| In WSL2, browser on Windows | `http://127.0.0.1:8642` | If that fails, set `API_SERVER_HOST=0.0.0.0` in WSL's Hermes `.env`, restart, and use the WSL IP from `hostname -I`. |
| In Docker | `http://127.0.0.1:8642` | Run the container with `-e API_SERVER_HOST=0.0.0.0 -p 127.0.0.1:8642:8642`. |
| On a VPS or another computer with Tailscale | The `https://….ts.net` address `tailscale serve --bg 8642` prints | Run that command on the Hermes machine. |
| On a VPS reached over SSH | `http://127.0.0.1:18642`, as a **Local gateway** | The person runs `ssh -N -L 18642:127.0.0.1:8642 user@server` and keeps it open. **Local gateway** is for transport and Hermes Control, not local Hermes. Stop the local Hermes gateway first so dashboard discovery does not mix bots. Tell them page context **leaves this computer** through the tunnel; loopback URLs are treated as local, so the extension **does not** show remote **Share page context** consent for this address. |
| On another computer on the same LAN | `http://<lan-ip>:8642` | Set `API_SERVER_HOST=0.0.0.0`, allow port 8642 for the LAN only, restart. |
| Behind an HTTPS reverse proxy | `https://hermes.example.com` | Proxy to `127.0.0.1:8642` with response buffering off. See the [connection guide](./connection-guide.md#behind-an-https-reverse-proxy). |

Never bind the API server to a public interface without HTTPS in front of it.

If they want Hermes Control, the address must be `127.0.0.1` / `localhost` (Local gateway, which includes an SSH tunnel) or `https://` (Remote gateway, such as `tailscale serve` or an HTTPS reverse proxy with WebSocket upgrade): Hermes Control refuses a remote `http://` address. A plain LAN or tailnet `http://` IP cannot run Hermes Control (chat and consent-gated page context only); offer `tailscale serve`, an HTTPS reverse proxy, or an SSH tunnel instead.

For a named profile:
- keep the plain gateway address: do not add `/p/<profile>`, because the extension adds it when the person picks the profile in the side panel's bot list;
- paste the **listener** `API_SERVER_KEY` from `~/.hermes/.env` into the extension. The saved connection holds one key; test and the bot list use the listener's plain routes with it. Every profile's `API_SERVER_KEY` must match that listener key (set the same value in each `profiles/<profile>/.env`) until the extension can store per-profile credentials.

## 4. Install the extension in the browser

There is no Chrome Web Store listing. Chromium browsers load the extension unpacked from a folder; Firefox installs it from Mozilla's add-on site.

**Chromium, from the latest release (no Node.js needed).** Run this on the computer with the browser. If that is not the Hermes machine, give the person these commands to run there.

```bash
tag=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/abundantbeing/hermes-browser-extension/releases/latest)
tag=${tag##*/}
base=https://github.com/abundantbeing/hermes-browser-extension/releases/download/$tag
mkdir -p ~/Downloads/hermes-browser-extension-$tag && cd ~/Downloads/hermes-browser-extension-$tag &&
  curl -fsSLO "$base/hermes-browser-extension-$tag-chromium.tar.gz" &&
  curl -fsSLO "$base/SHA256SUMS-$tag.txt" &&
  sha256sum --ignore-missing -c "SHA256SUMS-$tag.txt" &&
  rm -rf ~/hermes-browser-extension.new &&
  mkdir ~/hermes-browser-extension.new &&
  tar -xzf "hermes-browser-extension-$tag-chromium.tar.gz" -C ~/hermes-browser-extension.new &&
  { [ ! -e ~/hermes-browser-extension ] || { rm -rf ~/hermes-browser-extension.old && mv ~/hermes-browser-extension ~/hermes-browser-extension.old; }; } &&
  { mv ~/hermes-browser-extension.new ~/hermes-browser-extension || { [ ! -e ~/hermes-browser-extension.old ] || mv ~/hermes-browser-extension.old ~/hermes-browser-extension; false; }; } &&
  rm -rf ~/hermes-browser-extension.old
```

- On macOS, use `shasum -a 256 --ignore-missing -c` in place of `sha256sum --ignore-missing -c`.
- The commands are chained, so a failed download or a checksum that does not print `OK` stops the block before anything is extracted or replaced.
- The release is extracted into a fresh `~/hermes-browser-extension.new` and only then swapped in, so no file from an older release is left behind. The previous folder is kept as `~/hermes-browser-extension.old` until the swap succeeds and is moved back if it fails, so running the block again after a failure is safe.
- Keep `~/hermes-browser-extension` where it is: Chrome derives an unpacked extension's id, and so its origin, from the folder's path.
- To update later, run the same block again (it replaces the folder's contents and keeps its path), then click **Reload** on the extension's card.

**Chromium, from source.** You can run these commands in a clone of the repository:

```bash
git clone https://github.com/abundantbeing/hermes-browser-extension.git
cd hermes-browser-extension
npm install
npm run build
```

The folder to load is the repository's `dist/` folder. On Windows, `Setup_Hermes_Browser_Extension.cmd --clip` builds the extension, opens the extensions page and copies the key to the clipboard; without `--clip` it copies nothing.

Then tell the person:

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`), turn on **Developer mode**, click **Load unpacked**, and choose the folder: `~/hermes-browser-extension` for a release, or `dist/` for a source build. Not the repository root and not `extension/`.
2. Pin the Hermes icon and click it, or press Alt+H, to open the side panel.

**Firefox.** The person opens [the add-on on AMO](https://addons.mozilla.org/firefox/addon/hermes-browser-extension/) in Firefox, clicks **Add to Firefox**, and opens the sidebar with Ctrl+Shift+H. Do not sideload a GitHub archive: AMO delivers signed updates.

## 5. Connect the extension to Hermes (the person does this)

Stock Hermes has no pairing routes, so **Connect to Hermes** cannot pair on its own. Pairing is the person pasting the key into Manual setup. Tell them:

1. Finish first-time setup, and on its last step choose **Manual setup**. Do not wait on **Connect to Hermes**. Later connections go through **Settings > Connections > Add**.
2. Choose **Local gateway** for a `127.0.0.1` address (an SSH tunnel included), or **Remote gateway** for anything else. Enter the address from step 3.
3. Paste the key. If Hermes runs on this same computer and the person agrees, you can put the key on their clipboard without it passing through your output: `hermes config get API_SERVER_KEY --raw | tr -d '\n' | pbcopy` on macOS, `| xclip -selection clipboard` or `| wl-copy` on Linux, `Copy_Hermes_Browser_API_Key.cmd` on Windows. Otherwise they read it with `hermes config get API_SERVER_KEY --raw` in their own terminal.
4. Click **Test connection**, then **Save settings**. Test connection checks `/health` and then `/v1/models` with the key, so it fails on a wrong key.

## 6. Optional: Hermes Control

If they want Hermes to operate their tabs, install the plugin on the Hermes machine for each profile they chat with, then restart the gateway (ask first):

```bash
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes -p <profile> plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes gateway restart
hermes plugins list
```

- Hermes runs its own security scan on install. If it asks whether to continue, show the person what it flagged and let them decide.
- `hermes plugins list` must show `hermes-browser-extension` at 0.4.2 or later (0.5.0 adds inline screenshots on Hermes 1.0.8 and later). If a catalog copy is already installed (`hermes plugins install hermes-browser-extension` installs the catalog's pin, 0.4.1 through Hermes 1.1.1), remove it first: `hermes plugins remove hermes-browser-extension`, then the repository install. `hermes plugins install … --force` is refused over a catalog copy ("is pinned").
- Use `--profile <profile>` (or `-p <profile>` before `plugins`) for a named profile.

Check that the gateway loaded it, without printing the key:

```bash
curl -s -H "Authorization: Bearer $(hermes config get API_SERVER_KEY --raw | tr -d '\n')" \
  http://127.0.0.1:8642/api/plugins/hermes-browser-extension/status
```

The answer is JSON with `"plugin": "hermes-browser-extension"`, its `version`, the `profile`, and a `tools` list that includes the `tab_*` tools. A 404 means the plugin is not loaded for this profile or the gateway has not been restarted since it was installed. When `tools` has only `browser_*` names, the Hermes Control tools are left out: either this Hermes carries Hermes Control itself (0.22.5 and earlier), or plugin host isolation (`plugins.isolation: host`) refuses the plugin's routes.

Hermes Control needs the extension's origin in `API_SERVER_CORS_ORIGINS`, unlike chat: its socket is a WebSocket, Chrome keeps the `Origin` header on a WebSocket handshake, and Hermes answers 403 to an origin it does not list. Ask the person for the origin (**Settings > About & Diagnostics > Copy Diagnostics**, **Extension origin**; `chrome-extension://<id>`), add it to the Hermes `.env`, keeping any origins already there, comma-separated:

```bash
API_SERVER_CORS_ORIGINS=chrome-extension://<id>
```

and restart the gateway (ask first).

Then tell the person:
1. Press **Test connection**.
2. Turn on **Settings > Permissions & Control > Hermes Control**.
3. Attach a tab. The Hermes Control card reads READY.

Hermes Control clicks and types only in Chromium (Firefox has a restricted version), works over both Local gateways and HTTPS Remote API gateways (`tailscale serve` or HTTPS reverse proxy), and keeps **Background task tabs** local-only (refused on remote gateways). Before they turn it on, point them to [security.md](./security.md): an agent working in their signed-in browser can do what they can.

## 7. Confirm

Ask the person to open a normal web page and send *"Summarize this page in one sentence."* A reply about that page means chat and page context work. With Hermes Control on, ask them to attach the tab and send *"What is the title of the tab I attached?"*; a reply that reads the tab means Control works.

## 8. If something fails

Match what the person sees:

| They see | Cause and fix |
| --- | --- |
| Test connection fails on `/health` | Wrong address, the gateway is not running, or (WSL, Docker, LAN) it is bound to loopback only. Recheck step 3. |
| Test connection fails on the key | The key in the extension differs from `API_SERVER_KEY`. Have them paste it again (step 5). |
| The first message is refused with a 403 | The Firefox add-on 0.4.1 and browsers that ignore extension network rules still send an `Origin` Hermes refuses. Add the origin the panel names to `API_SERVER_CORS_ORIGINS` and restart (ask first). |
| *Hermes Control isn't available on this Hermes* | The plugin is not loaded for this profile. Install it as in step 6 and restart. |
| *The Control connection closed before it opened (code 1006)* | The extension's origin is not in `API_SERVER_CORS_ORIGINS`. Add it as in step 6 and restart. An unpacked extension's id changes when its folder moves. |
| *The Hermes plugin could not open this Hermes's session store* | Usually plugin 0.4.1 (the catalog's copy) on Hermes 0.23.5 or later. Replace it with the repository copy as in step 6. Otherwise the gateway log (`logs/gateway.log` under the Hermes home) names the cause. |
| Settings > About & Diagnostics says the plugin is an older copy, or under its old name | Remove `hermes-browser-companion` if listed, install the repository copy, restart. |
| A named profile's Hermes Control fails on a gateway that serves several profiles at one address | Hermes does not yet serve a named profile's plugin routes under `/p/<profile>/` there (NousResearch/hermes-agent#147703). Use the default profile for Hermes Control on that gateway. |

[troubleshooting.md](./troubleshooting.md#cannot-connect) has more, and **Settings > About & Diagnostics > Copy Diagnostics** gives a report the person can share; it carries no key.

## Checklist

1. `hermes --version`; pick the row in step 1.
2. A key of 16 or more characters is set; `/health` answers; `/v1/models` answers `200` with the key.
3. The address is chosen for where Hermes runs.
4. The extension is loaded: the release folder or `dist/` through **Load unpacked** (Chromium), or AMO (Firefox).
5. The person: **Manual setup**, address, key, **Test connection**, **Save settings**.
6. Optional: the plugin from the repository URL at 0.4.2 or later (0.5.0 for inline screenshots on Hermes 1.0.8 and later), its status route lists `tab_*` tools, the extension origin is in `API_SERVER_CORS_ORIGINS`, the gateway restarted (asked first), Hermes Control on, a tab attached.
7. The person sends *"Summarize this page in one sentence."* and gets an answer.
