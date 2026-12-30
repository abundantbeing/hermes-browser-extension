# Hermes Browser Extension

Browser-native side panel for [Hermes Agent](https://hermes-agent.nousresearch.com/docs) — connect active web context through a local gateway, Hermes Cloud, or a self-hosted remote gateway.

> Created by **Jon Komet** (`@abundantbeing`). Community extension for [Hermes Agent](https://github.com/NousResearch/hermes-agent) by [Nous Research](https://nousresearch.com). MIT licensed.

<p align="center">
  <a href="https://github.com/abundantbeing/hermes-browser-extension/releases/download/v0.5.0/hermes-browser-extension-v0.5.0-launch.mp4"><img src="./assets/readme/hermes-browser-v050-launch.webp" alt="The v0.5.0 launch video: the new look, the agent menu, all your chats in one place, and the pull requests that went into the release" width="800" /></a>
</p>

<p align="center">
  <a href="https://github.com/abundantbeing/hermes-browser-extension/releases/download/v0.5.0/hermes-browser-extension-v0.5.0-launch.mp4">Get the full video with sound</a>
</p>

<p align="center">
  <strong>v0.5.0 · Chromium and Firefox · Local / Hermes Cloud / Remote · Full Hermes runtime tools</strong>
</p>

<p align="center">
  <a href="https://github.com/abundantbeing/hermes-browser-extension/releases/latest"><img src="https://img.shields.io/github/v/release/abundantbeing/hermes-browser-extension?label=release&color=111111" alt="Latest release" /></a>
  <a href="https://addons.mozilla.org/firefox/addon/hermes-browser-extension/"><img src="https://img.shields.io/amo/v/hermes-browser-extension?logo=firefoxbrowser&logoColor=white&label=Firefox%20Add-ons&color=FF7139" alt="Firefox Add-ons" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111" alt="MIT license" /></a>
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://img.shields.io/badge/built%20for-Hermes%20Agent-111111" alt="Built for Hermes Agent" /></a>
  <a href="https://nousresearch.com"><img src="https://img.shields.io/badge/ecosystem-Nous%20Research-111111" alt="Nous Research" /></a>
  <a href="https://github.com/abundantbeing/hermes-browser-extension/stargazers"><img src="https://img.shields.io/github/stars/abundantbeing/hermes-browser-extension?color=111111" alt="GitHub stars" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black" alt="JavaScript" />
  <img src="https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white" alt="HTML5" />
  <img src="https://img.shields.io/badge/CSS-663399?logo=css&logoColor=white" alt="CSS" />
  <img src="https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white" alt="Python" />
  <img src="https://img.shields.io/badge/Node.js-20%2B-5FA04E?logo=nodedotjs&logoColor=white" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Chromium-116%2B-4285F4?logo=googlechrome&logoColor=white" alt="Chromium 116+" />
  <img src="https://img.shields.io/badge/Firefox-142%2B-FF7139?logo=firefoxbrowser&logoColor=white" alt="Firefox 142+" />
</p>

<p align="center">
  <a href="https://ko-fi.com/T8Z726J5YZ"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support Jon Komet on Ko-fi" /></a>
</p>

## What it is

Hermes Browser Extension is not a browser chatbot. It is a Chromium side panel or Firefox sidebar for the real Hermes Agent runtime. Hermes Control is complete on Chromium and restricted on Firefox, where it can read pages, open addresses and manage tabs but cannot click or type ([what works on Firefox](./guides/firefox.md)). Choose a local gateway, attach to a signed-in Hermes Cloud agent tab, or connect to a self-hosted remote API/dashboard. Local and remote API connections can use the models, tools, skills, sessions, memory, and MCP servers already configured in Hermes; Cloud and dashboard-ticket connections keep automatic page context off until you approve **Share page context with this connection** for that exact verified connection (explicit file and image attachments still send). Hermes Control on those transports needs a gateway that supports `browser.controller.register` over the dashboard socket; it cannot use the plugin's HTTP Control routes.

- **A new look, with Classic one click away.** Rounded surfaces, your messages as bubbles on the right, flat replies under the agent's avatar and name, and a glass composer whose dithered rim lights up as you type. **Settings > Appearance > Panel style** switches between **New look** and **Classic** at any time; first-time setup lets you pick one with a drawn preview of each, and existing users see a one-time notice that offers the switch back. Settings keeps its category layout in both.
- **Pick any agent from the top left.** The agent's face in the new look, or the Hermes wing in Classic, opens a searchable agent menu that lists every agent on every saved connection, the connected one first. Choose an agent, then **Bot chat** (that agent's own chat) or **Regular session** (a new chat on that agent). The three dots beside an agent open **Edit profile**, and **New agent** and **Manage connections** sit at the bottom of the menu. An agent on another connection switches the connection first and opens once it has loaded. In Classic the wing stays still until you point at it, gives a short hint, and flaps with a dithered trail in your theme's colours when clicked.
- **Tools in the + menu.** The + button opens a drawer attached to the composer: Files, Folders, Images, **Screenshot** and **Comment on page**, then the tools (commands, Hermes Control, threads and the **Chat only** switch), so the composer is the last thing in the panel. Send with the arrow in the composer or Enter. While Chat only is on, the + button carries a mark.
- **Every agent has a Bot chat.** Every agent on your Hermes has its own Bot chat, listed with its model in the **Bot chats** tab of Chats and groups; Settings > Agents & Bot chats keeps roster density, animated avatars and cron jobs. There is no Bot Mode switch or button any more. Run group chats where several agents reply in one room. **Current group-chat limitation:** page-context delivery is not yet reliable; do not assume group bots can see the active page. Hermes Control is not shown in group chats. Individual bot chats retain their existing page-context and control behavior. Chat-only and remote group turns do not capture page context.
- **Chats and groups.** In the new look, the **Chats and groups** button in the header opens a sheet with three tabs: **Sessions**, grouped by day with each session's source and time and a menu of session options, **Bot chats**, and **Group chats**, with a **New group chat** button. All can be searched. Inside a group chat the top-left button shows the group's agents and name. Classic keeps its session list in the header.
- **Replies show their work.** In the new look each reply carries the agent's avatar and name, a folded **Thought** row with a one-line preview, and tool rows with each call's target, status and how long it took. The footer under a reply shows the time, a running timer while the agent works (Classic shows it too), Copy, Read aloud and **Branch chat**, which opens a copy of the chat from the latest reply on gateways that can copy a session (not in Bot Chats or group chats). Footer buttons are pixel icons with tooltips.
- **File attachments** show one card per file per message. **Preview** opens the file in a sheet inside the panel: Markdown formatted, text, code, CSV and JSON as text, PDFs and images in place, video and audio with controls, and HTML without its scripts. From the preview you can **Open in new tab**, put the file in a **Split view** beside this window, **Open on computer** (reveal it in its folder through local Hermes) or **Save** a copy. Files you send open in the same preview. Two file paths in one sentence both get a card.
- **Video generation card.** While Hermes makes a video with `video_generate`, the reply shows a card shaped to the requested aspect ratio, with a film strip and an elapsed clock. When the video is ready the card becomes the player, with **Open in new tab** and **Save video**; if the call fails, the card says why. A reopened chat shows the same player.
- **Screenshot** in the + menu offers **Snap region** (drag a box on the page; Esc or right-click cancels), **Snap visible tab** and **Snap full page** (the page is scrolled and stitched, then put back where it was; very long pages are attached in up to four parts or stop at about 16,000 pixels). The picture is staged as an image attachment only when you choose it. Screenshots are never captured automatically.
- **Hermes Control** sets which tabs Hermes may operate: This tab, Selected tabs, or a Task set of tabs you pick explicitly.
- **Live sessions**: running chats are highlighted in Sessions. On gateways that expose live sessions, reopen a working chat to follow its reply and tool activity. Supported live sessions offer Steer, Queue, and Stop instead of idle send controls, and steers sent from another client appear in the followed transcript. On gateways with session authority, chats running in the CLI, Desktop or another window are listed too, and Stop is aimed at the run it was started for. Chats from Hermes Desktop, the TUI and the CLI continue in the panel over the Hermes Web socket when it is reachable; where the panel cannot send into a chat another Hermes app started, the chat opens read only with **Start a new chat**.
- **Hermes Web** opens the Webapp served by your gateway, on the chat you are in when that chat already has a reply.
- **Projects**: on a dashboard connection to a gateway with session authority, the sessions drawer has a Recents | Projects strip. List projects, open one, start a session in its folder, create a project from a folder path on the machine running Hermes, or move a session to another project or folder. Where the gateway cannot do this, the tab says why and Recents keeps working.
- **Response style and chat layout**: Vivid UI (cards, tables and charts when they help), Rich text or Plain text, with bubbles on both sides or for your messages only. First-time setup walks through language, look (New look or Classic), theme, font, style and layout, and ends with Connect to Hermes. Settings > Appearance & Themes can run it again. See [guides/haui-v1.md](./guides/haui-v1.md).
- **Context**: each session's own context window, read from the gateway, with a ring in the composer. On gateways with session authority, Compact context replaces older messages with a summary and reads the session back before it says it worked.
- **Capability states**: Settings > About & Diagnostics shows what this connection can do (available, cached, unsupported and so on), with the reason, source and age, and the support report prints the same rows.
- **Tool activity**: a compact expandable list keeps calls out of the reply. Inspect individual calls, close the list without hiding thinking, and keep your place while activity updates.
- **Message tools**: Copy, Edit, and Restore checkpoint on supported turns, with day dividers, message times, and theme-aware bubbles. History refreshes keep the current question in place when Hermes merges older and newer turns, without hiding genuine repeated messages.
- **Reasoning effort**: choose the picker in **Settings > Models > Effort picker**: the Line slider, five drawn sliders (Sparks, Wave, Dither, Bars and Stars) that grow livelier as effort rises, or Buttons. The drawn sliders follow your theme and hold still with reduced motion. The choice is remembered. When Hermes 1.0.6 or later says the selected model and route offer GPT-6.3 Astra's **Persistent** reasoning, Persistent is the top level; on a model without it the panel sends Ultra. In a group chat each bot keeps its own effort.
- **Hermes Assist** drafts beside supported text composers and never sends, posts, or submits for you. Its button beside a writing field carries the icon you pick in Settings > Hermes Assist (the wing, the staff or the Nous girl) and follows the page's light or dark theme.
- **Read aloud**: every finished reply has a speaker button that reads the answer only, and only when you press it. It uses your Hermes profile's voice when the dashboard is reachable on this computer, and the browser's own voice otherwise.
- **Saved connections**: keep several gateways of any kind under Settings > Connections and switch between them from cards. Hermes on this computer, on a VPS or tailnet, and on Hermes Cloud can sit side by side, several of each. **Add connection** finds Hermes the way Connect to Hermes does, names it for you, and will not save the same Hermes twice.
- **Page comments**: **Comment on page** in the + menu puts an overlay on the page: click or drag to leave a numbered comment, or switch to **Pick** to attach elements without a note (arrow keys move to the parent or child element); a comment left blank attaches the element too. Pins stay on the page, password and payment fields cannot be picked, and pages without page access or that you excluded refuse the overlay. The comments wait in a small pill above the composer that opens as a drawer, where you edit, focus and remove them and **Send all** to Hermes. What a comment carries from the page reaches Hermes marked as untrusted page content.
- **Settings**: a category home opens one section at a time, with Back navigation, edited-category markers, and direct links from related controls.
- **Appearance**: Light, Dark, or System mode, twelve themes, text zoom, and a font list. Everforest has forest greens and warm parchment; Classic Hermes has amber gold and navy; Anti-Nous has crimson, navy reading panels, and fine gold trim. Nous Light keeps its white shell and Nous Blue accents. **Background** turns the artwork behind the chat on or off, and picks **Shuffle** (a new picture each time the panel opens), one of the built-in pictures, or your own upload (PNG, JPG, WebP or GIF up to 8 MB, kept on this device). A **Dither overlay** draws a pixel pattern over it in your theme's colours, in eight styles (Bayer, Halftone, Scanline, Grain, Aurora, Rain, Ripple and Stars), with **Motion** or **Still**; it pauses while the panel is hidden and stays still when your system asks for less motion. A live preview shows the result. **Activity packs** (Cobalt Matrix, Signal Minimal and Pixel Pulse) play on every loading screen and, unless you pick Kaomoji, in the thinking bubble while Hermes works.
- **Pixel icons**: icon-only buttons across the panel use the pixel icon set, each with a translated name and a hover tooltip.


The full list of changes per version lives in the [changelog](./CHANGELOG.md) and the [releases](https://github.com/abundantbeing/hermes-browser-extension/releases).

## Visual tour

Screenshots use the Nous theme in Dark mode, with mock agents and files. The file card, preview and video shots show the Classic panel style; they work the same in the new look.

| New look | Classic | Agent menu |
| --- | --- | --- |
| <img src="./assets/readme/hermes-browser-v050-new-look-chat.png" alt="The new look: the agent's face at the top left, plain header icons, the user's message as a bubble on the right, a flat reply from Hermes with its model, and the composer at the bottom" width="260" /> | <img src="./assets/readme/hermes-browser-v050-classic-look.png" alt="The same chat in the Classic panel style, with the Hermes wing and the session list at the top, square buttons and the reply in a bordered card" width="260" /> | <img src="./assets/readme/hermes-browser-v050-agent-menu.png" alt="The agent menu with a search box, the agents Hermes, Scout, Ledger and Muse under the connected Home connection, Atlas and Quill under a second saved connection, and New agent and Manage connections at the bottom" width="260" /> |
| Chats and groups | Group chat | Choose your look in setup |
| <img src="./assets/readme/hermes-browser-v050-chats-and-groups.png" alt="The Chats and groups sheet on its Sessions tab, with Bot chats and Group chats tabs, search, the agent's Bot chat on top, and sessions grouped by day with their source and message count" width="260" /> | <img src="./assets/readme/hermes-browser-v050-group-chat.png" alt="A group chat named Launch crew with the group's agents and name at the top left, a message that mentions Scout and Muse, and replies from Scout, Muse and Hermes with their models" width="260" /> | <img src="./assets/readme/hermes-browser-v050-setup-look.png" alt="First-time setup, the Choose your look step, with drawn previews of the New look and Classic" width="260" /> |
| File cards | File preview | Video generation |
| <img src="./assets/readme/hermes-browser-v050-file-cards.png" alt="A reply naming three files, each with a one-row file card with Preview, Open in new tab, Open on computer and Save icon buttons; the archive has no Open button" width="260" /> | <img src="./assets/readme/hermes-browser-v050-file-preview.png" alt="A Markdown file shown formatted in the preview sheet, with Open in new tab, Split view, Open on computer, Save and Close buttons in its header" width="260" /> | <img src="./assets/readme/hermes-browser-v050-video-card.png" alt="A finished video_generate call: the reply's card has become a video player with the file name, the 16:9 ratio, and Open in new tab, Open on computer and Save buttons" width="260" /> |
| Background with a dither | Background settings | Activity pack loading screen |
| <img src="./assets/readme/hermes-browser-v050-background-dither.png" alt="A chat in the new look with the caduceus background artwork and the Halftone dither drawn over it" width="260" /> | <img src="./assets/readme/hermes-browser-v050-background-settings.png" alt="Settings, Background: Backgrounds on or No background cards, a live preview, the Background image switch, Shuffle, the built-in pictures and Upload, and the Dither overlay switch" width="260" /> | <img src="./assets/readme/hermes-browser-v050-loading-activity-pack.png" alt="The new look starting a new session: the activity pack's pixel loader centered on the panel with Starting a new session and Warming up" width="260" /> |

**Page comments.** Comment mode on a page, with numbered pins, and the comments in the drawer above the composer, ready to send.

| On the page | In the panel |
| --- | --- |
| <img src="./assets/readme/hermes-browser-v050-page-comments.png" alt="A pricing page with the comment toolbar (Comment, Pick, the list, Send all and Done), two numbered pins on the Team plan, and the picker outlining the next element" width="520" /> | <img src="./assets/readme/hermes-browser-v050-comment-drawer.png" alt="The Page comments drawer above the composer listing each comment with its note, a snapshot of the element, focus, edit and remove buttons, and Send all" width="260" /> |

**Effort picker.** One of the drawn styles, Sparks, set to High:

<img src="./assets/readme/hermes-browser-v050-effort-sparks.png" alt="The effort picker drawn in the Sparks style at Extra high, with Slider and Buttons switches" width="400" />

## Requirements

- Hermes Agent installed and working, with its API server key set (`API_SERVER_KEY`, 16 or more characters). Hermes Cloud instead needs a signed-in HTTPS agent tab.
- Hermes Agent 0.22 or later. The extension and its plugin were checked against the routes and plugin API of Hermes 1.0.6 through 1.1.1 (the newest release) and `main`, and the tests run them against simulated Hermes 0.22.5, 0.23.5, 1.0.6, 1.0.7, 1.0.8 and 1.1.1 gateways. Persistent effort for GPT-6.3 Astra needs Hermes 1.0.6 or later. [guides/agent-setup.md](./guides/agent-setup.md#1-find-out-where-hermes-runs-which-version-and-which-browser) has the table of what each version needs.
- Chrome, Edge, Brave, Comet, or another Chromium browser with Side Panel API support (Chrome 116+), or Firefox 142+ from [AMO](https://addons.mozilla.org/firefox/addon/hermes-browser-extension/), the Mozilla Add-ons listing.
- Node.js 20+ to build the Chromium extension from source. `npm run build:firefox` is for local/dev Firefox builds only.
- For Hermes Control on current Hermes: the extension's Hermes plugin (one command, below).

## Firefox scope

Hermes Browser Extension on Firefox is a chat-and-context client with a restricted Hermes Control: pairing, the sidebar (declared with `sidebar_action`, not the Chromium side panel), streaming replies, attachments, and page-context capture all work, and Hermes Control can read the page, open addresses, scroll, take a screenshot you allow, and list, open, switch and close tabs. Firefox has no equivalent to Chromium's `debugger` API, so the Firefox package omits that permission, and that means no trusted input (no clicks, typing or key presses) and no control of controls inside frames on Firefox. Hermes Control says so when it is asked for one of those, and Settings > About & Diagnostics lists every Firefox limit before you start a task. The newer panel screens (first-time setup, Projects, capability states, Compact context) use no Chromium-only API, but they were not exercised in the Firefox sidebar. The same holds for the v0.5.0 screens (the new look, the agent menu, the history sheet, file preview, the video card, backgrounds and page comments): their screenshots and checks were made in Chromium.

If you need Hermes to click or type on your behalf, load the extension in Chrome, Edge, Brave, or another Chromium browser. [guides/firefox.md](./guides/firefox.md) has the table of what is supported, limited, experimental and unavailable on each surface, and why; the general compatibility matrix is in [guides/connection-guide.md](./guides/connection-guide.md).

## Hermes Control

Hermes Control lets Hermes operate a tab you attach. It is opt-in and off until you turn it on. It is complete on Chromium; Firefox has a restricted version (no clicks, typing or frame control, see [guides/firefox.md](./guides/firefox.md)).

- **Current Hermes needs the extension's Hermes plugin for it.** Hermes 0.22.5 and earlier carry Hermes Control themselves. Hermes builds from October 24, 2026 on (canary, and every release after 0.22.5) get it from the `hermes-browser-extension` plugin: run `hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable` (add `--profile <name>` per bot) and restart the gateway. [companion-plugin/README.md](./companion-plugin/README.md) lists everything it needs.
- **Several tabs at once.** Hermes can list the tabs it may use, open pages in new background tabs, act in any of them by tab id without changing what you are looking at, close tabs (after asking you), and group the ones it opened. A link Hermes clicks that opens a new tab becomes a tab it can use, and every result says which tab it ran in.
- **Background task tabs (opt in, Chromium).** Turn it on under Settings > Permissions & Control and one chat on your local Hermes gateway, including one from a messaging app, can open and work in its own tab group without you attaching a tab. The grant belongs to the first chat that uses it: other chats are refused until that chat ends, which turns the option off again, and Settings says the option is in use by a chat. Actions that may change the page wait for **Approve once** on the Hermes Control card, which names the background task tab; a rejection or timeout leaves the page unchanged. With no Hermes panel visibly showing that request, it opens a small approval window and the toolbar icon shows a badge. Opening a new task tab does not ask first, and the card does not bring the tab forward unless **Active task tabs** is on and you approve that switch (a tab already in front is not asked about again). With **Panel opening** set to attach to the current tab, Chrome closes the panel when a task tab comes forward; **Keep open across tabs** keeps it. **Stop** and **Pause** on the card also end task tab work. It never touches your other tabs, and turning it off stops control. It needs the Hermes plugin at 0.4.1 or later.
- **The attached tab is announced to the model.** Each turn tells Hermes the tab is ready and lists its interactive elements with refs, so the first click works without a separate snapshot or navigate step.
- **Every action returns the updated page.** Click, type, scroll, and navigate give back a compact, redacted view of the page with fresh refs, so Hermes can chain steps.
- **One debugger session per attached tab.** Chrome shows its debugging banner while a tab is attached. The session detaches when you detach the tab, pause or turn off control, or after 60 seconds without a command.
- **Approvals still gate risky actions.** Actions that may change the page or tab set (click, type, fill, select, navigate, or opening or grouping tabs) wait for your approval, as do other consequential or privileged actions. Restricted pages and sensitive fields stay blocked. **YOLO mode** (off by default, on the Hermes Control card in Settings > Permissions & Control) skips the card for those ordinary steps until the browser closes; submit, send, pay, confirm, order and delete buttons, Enter, paste, tab switches, dialogs and privileged actions still ask, and sensitive fields stay blocked. See [guides/security.md](./guides/security.md).
- **Frames are read and judged again at action time.** Hermes can reach controls inside same-site frames of an attached page, such as a live chat box. A frame on a restricted page is never read, and a click, type or hover is refused if the frame it would land in has moved to a restricted address since the page was read or is covered by one. Frames from another site, which Chrome runs in their own process, are not read or acted on.

## Quick start

There are four steps. Step 1 happens on the machine that runs Hermes; the rest happen in your browser. **Skip step 1 if you sign in** with Hermes Web, a Hermes dashboard or Hermes Cloud: those need no key. If Hermes runs anywhere other than this computer, see [guides/connection-guide.md](./guides/connection-guide.md) for the address to use. That covers another machine, WSL, Docker, Tailscale, an SSH tunnel, a reverse proxy and named profiles.

### 1. Give Hermes an API key

Hermes serves the API the extension talks to once `API_SERVER_KEY` is set. It refuses a key shorter than 16 characters, even on `127.0.0.1`.

1. Check whether a key is already set, and how long it is:

   ```bash
   hermes config get API_SERVER_KEY
   hermes config get API_SERVER_KEY --raw | tr -d '\n' | wc -c
   ```

   The first command masks the value (`99e9...674b`, or `***` for a short one), so it can tell you only whether a key exists: `Config key not set: API_SERVER_KEY` means none. The second prints the real length without printing the key, and a usable key is 16 or more. On PowerShell, `(hermes config get API_SERVER_KEY --raw).Trim().Length` does the same.

2. If the value is missing or shorter than 16 characters, set one:

   ```bash
   hermes config set API_SERVER_KEY "$(openssl rand -hex 32)"
   ```

   If a usable key is already there, **reuse it**. `config set` replaces the key: every other client still using the old key stops working. Only generate a new one when you mean to rotate.

   Instead of `config set`, you can add `API_SERVER_KEY=<32+ random characters>` to the Hermes `.env` yourself; `hermes config env-path` shows where that file is.

3. Restart the gateway and check it answers:

   ```bash
   hermes gateway restart
   curl http://127.0.0.1:8642/health
   ```

   Use `hermes gateway run` instead of `restart` if you run Hermes in the foreground. If `hermes gateway status` says `Running manually, not as a system service`, `restart` stops the running gateway and then keeps running as the new one in your terminal; use `hermes gateway run --replace`, from a second terminal or with `nohup … &`, to swap it without tying up a shell. The `curl` line should answer with a small JSON status.

To read the saved key, run `hermes config get API_SERVER_KEY --raw` in your own terminal. Keep it private; paste it into the extension in step 3.

On Windows:
- PowerShell has no `openssl`. The [connection guide](./guides/connection-guide.md#step-1-give-hermes-an-api-key) has a PowerShell line that makes a key.
- `Copy_Hermes_Browser_API_Key.cmd` in this repository copies the saved key to the clipboard.

You do not need to add the extension to `API_SERVER_CORS_ORIGINS`. Hermes refuses requests that carry an `Origin` header it doesn't list, and the extension removes that header from its own requests to your gateway. Hermes Control is the exception: its socket is a WebSocket, and Chrome does not apply the extension's header rule to a WebSocket handshake, so the socket always carries the extension's `chrome-extension://<id>` origin. Until Hermes accepts that socket without it, Control needs the origin in `API_SERVER_CORS_ORIGINS`. Chat, page context and sessions work without it; if you turn on Hermes Control, add the extension's origin (the panel says to add it when the Control socket is refused; **Settings > About & Diagnostics > Copy Diagnostics** lists it as **Extension origin**) and restart the gateway.

### 2. Install the extension

**Chrome, Edge, Brave, Comet**

```bash
git clone https://github.com/abundantbeing/hermes-browser-extension.git
cd hermes-browser-extension
npm install
npm run build
```

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this repo's `dist/` folder: not the repo root and not `extension/`.
4. Pin the Hermes icon and click it (or press Alt+H) to open the side panel.

On Windows, `Setup_Hermes_Browser_Extension.cmd --clip` builds the extension, opens your default browser's extensions page and copies your Hermes key to the clipboard (without `--clip` it does not touch the clipboard).

`npm run build` regenerates `extension/lib/hermes-context-registry-data.mjs` from your installed Hermes, so `git status` shows that one tracked file as modified after every build. Discard it before you update, or `git pull` stops with *Your local changes would be overwritten* whenever a release refreshes that file:

```bash
git checkout -- extension/lib/hermes-context-registry-data.mjs
git pull
npm install
npm run build
```

Then click **Reload** on the Hermes Browser Extension card.

**Firefox**

1. Open [AMO](https://addons.mozilla.org/firefox/addon/hermes-browser-extension/) in Firefox.
2. Click **Add to Firefox** and confirm the permission prompt.
3. The extension opens in the Firefox sidebar (Ctrl+Shift+H).

AMO delivers signed updates automatically. Do not sideload the GitHub source zip or tar.gz: those are source archives, not a Firefox add-on.

The Firefox add-on 0.4.1 still sends the `Origin` header. If its first message is refused with a 403, add the origin the panel names to `API_SERVER_CORS_ORIGINS`; see [If a message is refused with a 403](./guides/connection-guide.md#if-a-message-is-refused-with-a-403).

### 3. Connect

1. In the side panel, press **Connect to Hermes** and choose where your Hermes runs:
   - **This computer:** the panel finds it on its own.
   - **Another computer:** enter its Tailscale name, IP address or web address. You don't need the port.
   - **Hermes Cloud:** the panel uses the agent you are signed in to in this browser, or opens Hermes Cloud for you.
2. Sign in if the panel offers it. Otherwise paste the key from step 1; the panel shows the command that prints it.
3. Open a normal `https://` page and ask: `Summarize this page in one sentence.`

To enter an address and key by hand, or to connect through an SSH tunnel, choose **Manual setup**.

### 4. Optional: let Hermes operate your tabs

Chat, page context, sessions, models and attachments work now. Two features need the extension's Hermes plugin:
- **Hermes Control**: Hermes clicking, typing and working in tabs you attach.
- **Background task tabs**.

Install the plugin on the machine that runs Hermes, then restart the gateway. For a named bot, add `-p <profile>` before `plugins`.

```bash
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes gateway restart
hermes plugins list
```

`hermes plugins list` should show `hermes-browser-extension` at 0.4.2 or later; 0.5.0 also hands Hermes 1.0.8 and later its screenshots inline. The catalog name (`hermes plugins install hermes-browser-extension --enable`) installs the commit the Hermes catalog pinned, which through Hermes 1.1.1 is plugin 0.4.1: it loads on Hermes 0.23.5 and newer, but Hermes Control cannot attach, and the panel says the plugin could not open the session store. If you already have that copy, replace it:

```bash
hermes plugins remove hermes-browser-extension
hermes plugins install https://github.com/abundantbeing/hermes-browser-extension.git#companion-plugin --enable
hermes gateway restart
```

Hermes 0.22.x has no plugin catalog, so the repository URL is the only form there.

Then turn Hermes Control on under **Settings > Permissions & Control**. [companion-plugin/README.md](./companion-plugin/README.md) lists what the plugin needs and how to get its newest version.

### Using an AI agent to set this up

Send your agent one link and ask it to set the extension up for you:

```text
https://github.com/abundantbeing/hermes-browser-extension/blob/main/guides/agent-setup.md
```

[guides/agent-setup.md](./guides/agent-setup.md) is written for an agent: it checks your Hermes version, sets the API key, installs the extension from the latest release, installs the Hermes plugin for Hermes Control, and verifies each step, and it says which steps only you can do in the browser. [llms.txt](./llms.txt) at the repository root points agents to it.

## Connect to Hermes

Settings offers the same three connection choices as Hermes Desktop:

| Connection mode | Use it for | Transport and boundary |
| --- | --- | --- |
| **Local gateway** | Hermes running on this machine (including WSL2 and Docker with a published port), or another machine reached through an SSH tunnel | Local API server, default `http://127.0.0.1:8642`, with `API_SERVER_KEY`. |
| **Hermes Cloud** | A signed-in Hermes Cloud agent open in a normal browser tab | Trusted Dashboard Attach mints a short-lived, single-use WebSocket ticket from the active HTTPS agent tab. Automatic page context stays off until you approve **Share page context with this connection** for that exact account; explicit file and image attachments still send; Hermes Control needs gateway support for `browser.controller.register` over the dashboard socket. |
| **Remote gateway** | A self-hosted Hermes on another machine: Tailscale, a LAN or VPN, or an HTTPS reverse proxy | With a key: remote API server — use `https://` (`tailscale serve` or an HTTPS reverse proxy) plus the companion plugin for Hermes Control on attached tabs; plain `http://` to another machine refuses Control; background task tabs stay local-only. Without a key: signed-in HTTPS dashboard ticket/WebSocket; Hermes Control there needs gateway support for `browser.controller.register` over that socket (no plugin HTTP Control). |

[guides/connection-guide.md](./guides/connection-guide.md) has the exact setup for each place Hermes can run:
- this computer, WSL2 or Docker;
- a VPS over Tailscale or an SSH tunnel;
- another computer on your network;
- an HTTPS reverse proxy;
- named profiles;
- Hermes Cloud, or a dashboard-only Hermes.

Existing installations migrate automatically:
- Earlier `local-api` settings become Local gateway.
- Earlier `remote-api` and `remote-dashboard` settings stay Remote gateway.
- A legacy remote dashboard is never silently relabeled as Hermes Cloud.

### Saved connections

**Settings > Connections** lists your saved connections as cards that show each one's kind and address. Select a card to switch.

- **Add** uses the same finding and sign-in-or-key choice as **Connect to Hermes**:
  - where it is: this computer, another computer or Hermes Cloud;
  - it finds Hermes from a bare name or address, then offers the browser sign-in or an API key;
  - **Options** keeps custom headers for a gateway behind an authenticating proxy, and a note for a gateway with its own certificate, one press away.

  The connection is named from its host or Cloud agent when you leave the name empty, and the same Hermes cannot be saved twice. The connection is tested before it is added and switched to. If the test fails, you can try again, open the address in a tab to accept its certificate, or add it untested. A failed or cancelled add leaves the current connection and the saved list as they were.
- **Options** changes the headers and the certificate note of the connection you are using.
- **Rename** opens a name field in place.
- **Delete** opens a window that lists your connections, so you choose which one to remove, and says what it removes.

Custom headers go with every request the extension makes to that address, streamed replies included, and to nothing else. A browser cannot put headers on the dashboard's live WebSocket connection.

A private network needs nothing special. For a VPS or remote host with full Hermes Control, run `tailscale serve --bg 8642` (or put an HTTPS reverse proxy with WebSocket support in front of `127.0.0.1:8642`), install the [companion plugin](./companion-plugin/README.md) on that Hermes, add a **Remote gateway** at that `https://` address with your API key, and approve **Share page context** and **Hermes Control** in Settings (background task tabs stay local-only). Plain `http://` over Tailscale or WireGuard works for chat and consent-gated page context, but Hermes Control refuses remote `http://`. An SSH tunnel is a port on this computer, so add it as a **Local gateway** at `http://127.0.0.1:<tunnel port>` for Hermes Control and API transport only, not because Hermes runs locally. An extension cannot open an SSH session itself. **Local gateway** also discovers Hermes dashboards on this computer: stop the local Hermes gateway before you connect through a tunnel to a remote machine, or bots from both can mix. Page context over a tunnel **leaves this computer** for the remote Hermes; the extension still treats loopback URLs as local and **does not** show the remote **Share page context** gate (see the [SSH tunnel section](./guides/connection-guide.md#on-a-vps-or-another-computer-over-an-ssh-tunnel)).

Each entry keeps its own gateway address, API key, dashboard settings and, for Hermes Cloud, its own agent address in browser-local storage. Your existing setup becomes the first entry. Only one saved connection is active at a time. Switching:
- saves the current settings and closes the old connection;
- reloads the panel with a fresh chat on the selected gateway.

Earlier conversations stay in that gateway's session list. Turn Hermes Control on again when you need it on the new connection.

Do **not** expose the Hermes API server naked to the public internet: it runs the real Hermes, with its tools. Keep it on `127.0.0.1` and reach it through Tailscale, an SSH tunnel or an HTTPS reverse proxy.

## Security model

Hermes Browser Extension is intentionally conservative:

- Local gateway by default; remote API server support requires an explicit URL, token, and CORS allowlist.
- Hermes Cloud and self-hosted dashboard attach require an explicit HTTPS origin, the exact active signed-in tab, and a short-lived single-use WebSocket ticket kept only in memory.
- Cloud and dashboard-ticket connections fail closed and keep automatic browser page text, selected text, and open-tab context off until you approve **Share page context with this connection** for that exact verified origin, account, profile, and transport; explicit user-chosen attachments still send, and Hermes Control there requires gateway support for `browser.controller.register` over the dashboard socket (the plugin's HTTP Control routes are not used).
- Strong bearer/API key required for API access.
- Page content is wrapped as untrusted context before it reaches Hermes, and the common ways to hide text from you (CSS, transparent or zero-size text, unreachable placement, comments) are filtered out. That narrows what a page can slip in but does not catch every trick, so the model still sees page text as untrusted. A trap page with hidden instructions is part of the tests.
- Credential-bearing URLs are omitted from active, selected, open-tab, pinned-scope, prompt, receipt, and payload-hash surfaces.
- Page context capture is read-only. Page control exists only through opt-in Hermes Control (complete on Chromium, restricted on Firefox), which acts on tabs you attach and pauses risky actions for approval. Hermes Assist may insert a reviewed draft into a supported focused composer only after an explicit user action; it never clicks Send/Post/Submit, navigates, checks out, or performs browser-control workflows.
- Chromium builds request `debugger` for opt-in Hermes Control; Firefox builds omit it. No `nativeMessaging`, `cookies`, `history`, or `bookmarks` permissions. `downloads` is limited to explicit user-requested generated-image/artifact saves.
- Restricted pages include browser internals, extension pages, and obvious banking/crypto/password/payment/health/government-tax categories.

Before you turn on Hermes Control, read [**Using the Hermes Browser Extension safely**](guides/security.md): what an agent in your browser can and cannot do, and a setup that keeps a mistake small.

See [`SECURITY.md`](SECURITY.md), [`PERMISSIONS.md`](PERMISSIONS.md), [`DATA-FLOW.md`](DATA-FLOW.md), and [`PRIVACY.md`](PRIVACY.md) for details.

## Troubleshooting

### Self-hosted LAN or router dashboards look blank

Some self-hosted dashboards (router admin UIs, Clash or mihomo panels, other Vue or workbox PWAs on private IP addresses) can stop painting when a browser extension injects heavy page scripts at `document_idle`. Hermes now skips its page-context bundle on private and LAN hosts by default. Chat, Hermes Control, and Hermes Web launch still work; only Assist, extraction, and inline page helpers stay off until you opt in.

In **Settings → Permissions → Private and LAN pages**, turn on **Run page scripts on private and LAN sites** when you want page context on those addresses. To block page scripts on a specific origin (public or private), add it under **Exclude these origins from page scripts** (one origin per line, for example `https://192.168.8.1:9443`). The side panel explains when page context is skipped on the active tab.

Private or LAN hosts (the same classifier the extension and guard use):

| Kind | Examples |
| --- | --- |
| IPv4 loopback | `127.0.0.0/8` (including `127.0.0.2`) |
| RFC1918 | `10.0.0.0/8`, `172.16.0.0–172.31.255.0`, `192.168.0.0/16` |
| Link-local / CGNAT | `169.254.0.0/16`, Tailscale `100.64.0.0/10` (`100.64.x.x–100.127.x.x`) |
| IPv6 loopback / ULA / link-local | `::1`, `fc00::/7`, `fe80::/10` |
| Local names | `localhost`, `*.localhost`, `*.local`, `*.lan`, `*.internal`, `*.home.arpa`, `*.ts.net` |
| Single-label hostnames | names with no dots (for example a machine name on the LAN) |

Port-specific excludes (for example `https://example.com:9443`) are enforced at runtime in the install guard, not via registration match patterns, so other ports on the same host stay eligible for page scripts unless you exclude them too.

### Tools available to the agent

Tools available to the agent come from your Hermes setup. See the [Hermes docs](https://hermes-agent.nousresearch.com/docs).

### I loaded the extension but nothing works

Make sure you loaded `dist/`, not the repo root. The selected folder must contain `manifest.json` directly.

### Chrome still shows an older version after updating

The browser is still using an old unpacked folder or an unpacked extension card that was not reloaded. The card on the extensions page should show the same version as the `manifest.json` inside the folder you loaded, whether that folder is an extracted release or your own `dist/`.

Fix:

1. Extract/download the release you want, or run `npm run build` locally.
2. Open `chrome://extensions` or `edge://extensions`.
3. On the Hermes Browser Extension card, click **Reload**.
4. If it still shows an older version, click **Remove**, then **Load unpacked** again and select that fresh folder. Removing the card deletes its saved connections and settings, so try **Reload** first.
5. Click **service worker** / **Inspect views** only for debugging; it is not the version source.

### Skills or profiles do not load

Startup shows Skills and Profiles separately. A current Hermes connection can load profiles and skills through its API routes when no dashboard is available. Older connections keep the dashboard path, and a missing route preserves the last loaded details instead of clearing them. A connected gateway does not guarantee that every catalog route is available, and each route is advertised on its own.

Images attached earlier in a session load again when the gateway serves its stored files. On a gateway that does not, the panel keeps the previews it still has and shows the file names for the rest.

After the Hermes backend is responding again, reopen the panel or use **Test connection** to retry. Existing skills and profiles are not deleted by a catalog timeout.

### Voice dictation records but no text appears

Hermes transcription needs an advertised API transcription route or a reachable dashboard transcription route. If neither is available, the panel uses browser speech when that browser supports it. A slow or unavailable browser speech download now falls through instead of leaving the click waiting, but browser speech itself depends on the browser.

### A reply is not read aloud

The speaker button beside Copy reads the finished reply aloud when you press it. With the Hermes dashboard reachable on this computer it uses your Hermes profile's own voice (the `tts` setting of that profile) through the dashboard's `/api/audio/speak` route; otherwise it uses the browser's speech voices, which are the ones your operating system offers. Settings → About & Diagnostics shows a **Voice (read aloud)** row naming the route in use: Gateway TTS, Browser speech or None. If Hermes has no voice set up or cannot make the audio, that row says the last read fell back to the browser's voice and gives Hermes' reason.

### Filing a support issue

Open Settings → **About & Diagnostics** → **Copy Diagnostics** and paste the report into the GitHub issue or support thread.

The copied block includes version/build, browser family, gateway origin, connection state, each capability's state, source, age and reason, selected model/provider, context mode, extractor mode, last visible error, and a bounded gateway failure classification when available. It intentionally excludes API keys, bearer tokens, cookies, page text, selected text, tab titles, raw tracebacks, local paths, and full tab URLs.

### The side panel says it cannot connect

[guides/troubleshooting.md](./guides/troubleshooting.md#cannot-connect) lists each connection message and its fix. Start with these two checks on the machine that runs Hermes:

```bash
curl http://127.0.0.1:8642/health
curl -H "Authorization: Bearer <API_SERVER_KEY>" http://127.0.0.1:8642/v1/models
```

- **The first command gets no answer:** the gateway or its API server is not running. Set `API_SERVER_KEY` (16 or more characters), restart the gateway, and check the address and port.
- **The second command returns 401:** the key does not match. Paste the key from the Hermes `.env` into the extension again; `hermes config env-path` shows where that file is. For a named profile, use the listener key from the default `.env` and keep every profile's key aligned with it (see [named profiles](./guides/connection-guide.md#several-hermes-bots-named-profiles)).
- **A message is refused with a 403 and no error body:** your browser sent the `Origin` header Hermes refuses. Add the origin the panel names to `API_SERVER_CORS_ORIGINS` and restart the gateway.

Sometimes the browser only reports a failed fetch. It then cannot tell whether the gateway refused the connection, blocked the request, or received the message before the response was lost. The side panel keeps your draft and offers **Check connection**, and it never resends on its own. Check the session history before you send again: a lost response can hide a message that did arrive, and sending it twice would duplicate the turn.

More troubleshooting, including runtime warnings and native Hermes computer use, is in [guides/troubleshooting.md](./guides/troubleshooting.md).

## Development

```bash
npm test
npm run check:js
npm run check:manifest
npm run verify
npm run build
npm run package
```

```text
extension/          MV3 source: sidepanel, background worker, content scripts, lib/
companion-plugin/   the Hermes plugin (hermes-browser-extension): Hermes Control on current Hermes, browser-context tools and hooks (see its README.md and install.md)
scripts/            build, Firefox packaging, manifest checks
tests/              node:test suite
dist/               generated unpacked build (load this one)
```

## Relationship to Hermes Agent

[Hermes Agent](https://github.com/NousResearch/hermes-agent) is an open-source project by Nous Research. Hermes Browser Extension is a community extension by Jon Komet that connects through a local gateway, Hermes Cloud agent tab, or self-hosted remote gateway. It is designed to live at the edge of the ecosystem without adding core tool-schema footprint.

Useful links:

- Hermes docs: <https://hermes-agent.nousresearch.com/docs>
- Hermes API server docs: <https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server>
- Hermes upstream repo: <https://github.com/NousResearch/hermes-agent>

## Star History

<a href="https://www.star-history.com/?repos=abundantbeing%2Fhermes-browser-extension&type=timeline&legend=bottom-right">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=abundantbeing%2Fhermes-browser-extension&type=timeline&theme=dark&legend=bottom-right&sealed_token=GF2Z0Dz8jAbfQ0SpqcdyUM458IUVYJKcy5MvICCmRG32E-UfAG6Ifb8GTV6LXCDIhyY0J5WPOLlIKbSrn1F9Me-7Zrpt3XoN-eFEkORrH9Kg6WT433Gtug" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=abundantbeing%2Fhermes-browser-extension&type=timeline&legend=bottom-right&sealed_token=GF2Z0Dz8jAbfQ0SpqcdyUM458IUVYJKcy5MvICCmRG32E-UfAG6Ifb8GTV6LXCDIhyY0J5WPOLlIKbSrn1F9Me-7Zrpt3XoN-eFEkORrH9Kg6WT433Gtug" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=abundantbeing%2Fhermes-browser-extension&type=timeline&legend=bottom-right&sealed_token=GF2Z0Dz8jAbfQ0SpqcdyUM458IUVYJKcy5MvICCmRG32E-UfAG6Ifb8GTV6LXCDIhyY0J5WPOLlIKbSrn1F9Me-7Zrpt3XoN-eFEkORrH9Kg6WT433Gtug" />
 </picture>
</a>

## Contributors

External contributions that have shipped are credited in [`CONTRIBUTORS.md`](CONTRIBUTORS.md). Interface icons are [pixelarticons](https://github.com/halfmage/pixelarticons) (MIT); its licence ships in `extension/assets/icons/pixel/`. **Rules** signature typefaces (Blaze Type) ship under Nous Research's commercial license; see [`extension/assets/fonts/README.md`](extension/assets/fonts/README.md).

## Author

Built by **Jon Komet** (`@abundantbeing`). If this extension saves you time, [support the work on Ko-fi](https://ko-fi.com/T8Z726J5YZ).

## License

MIT. See [`LICENSE`](LICENSE).
