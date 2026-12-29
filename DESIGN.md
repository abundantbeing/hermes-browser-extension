# Design rules

These rules cover everything people see in Hermes Browser Extension: the side panel, the full view, Settings, and what the extension draws on a web page.

The panel has two looks. **New look** is the default. **Classic** is the original look, and people can switch back to it in Settings > Appearance. A change is only done when it is right in both.

| | New look | Classic |
| --- | --- | --- |
| In one line | Soft and rounded, few lines, plain icons | Sharp and rectangular, outlined boxes |
| Marked in the page by | `html[data-panel-style="new"]` | `html:not([data-panel-style="new"])` |
| Styles | `extension/lib/new-look.css` and the other `new-look-*.css` files | `extension/sidepanel.css` and `extension/lib/classic-history-sheet.css` |

Each rule says what to do, what not to do, and what guards it. The checks and tests after **Guard** run in `npm run verify`, so breaking the rule fails the build. Only `npm run test:e2e:layout` runs apart, because it needs a browser. "By eye" means someone has to look at a picture of it in both looks.

If two rules seem to clash, the later part wins: a New look or Classic rule beats a shared one.

- [Part 1: What both looks share](#part-1-what-both-looks-share)
- [Side by side](#side-by-side)
- [Part 2: New look](#part-2-new-look)
- [Part 3: Classic](#part-3-classic)
- [Before you call it done](#before-you-call-it-done)

---

## Part 1: What both looks share

### No shadows

Cards, menus, pop-ups, drawers, tooltips, bubbles, status messages and anything drawn on a web page sit flat. A border and a solid background separate them from what is behind.

- **Do:** give the surface its own background and one clear border.
- **Don't:** put a shadow behind it. Hard or soft, big or small, dark or tinted, in CSS or set from a script.
- **What may stay:** a focus ring (`0 0 0 2px`), an inset selection line, light inside a loading animation, and light around the logo. The few exceptions are listed with a reason in `scripts/card-shadow-allowlist.json`.
- **Guard:** `npm run check:card-shadows`.

### Every line has a job

- **Do:** use one border to show where a thing starts and ends, and one thin divider between groups.
- **Don't:** draw a frame around a frame, a second line next to a border, or a divider that stops short of the edge. If you can remove a line and nothing gets harder to read, remove it.
- **Guard:** by eye.

### Borders

- **Do:** draw floating surfaces with `1px solid` in `--hermes-line-strong`, or in `rgba(var(--hermes-fg-rgb), 0.44)`. The border has to be easy to see on light and dark pages, because there is no shadow to help it.
- **Do:** let lines inside a surface be weaker than the border around it.
- **Don't:** use a different strength for each menu.
- **Guard:** by eye, in light and dark.

### Color comes from the theme

There are twelve built-in themes, each with a light and a dark mode, plus the ones people import or make.

- **Do:** take every color from a token: `--hermes-accent` for what is active, `--hermes-fg` and `--hermes-ink` for text, `--hermes-paper`, `--hermes-app-bg` and `--hermes-menu-bg` for backgrounds, `--hermes-line` and `--hermes-line-strong` for lines.
- **Do:** tint a quiet area with the theme's own text color, for example `rgba(var(--hermes-fg-rgb), 0.04)`.
- **Don't:** write a fixed blue, or darken an area with black. Black turns to muddy gray in light mode.
- **Don't:** let one theme's color show up in another. An open button is blue in Nous and takes the accent of the theme everywhere else.
- **Guard:** `tests/theme-contrast.test.mjs` for hover, focus and text contrast. The rest by eye.

### Nous dark is cobalt

Nous is the default theme and dark is the default mode. Its dark mode is a deep cobalt blue, almost black at the back (`--hermes-app-bg` is `#020418`), with cobalt for filled buttons and your own messages.

- **Don't:** drift back to gray, purple or a bright mid blue background.
- **Guard:** by eye.

### Icons are pixel art

- **Do:** use the pixel icons that ship with the extension, drawn with `pixelUiIcon` or `setPixelIconButton` from `extension/lib/pixel-icon-button.mjs`. A new one sits on the same 24 by 24 grid in whole 2 pixel cells.
- **Don't:** use smooth line icons, emoji or text characters as icons.
- **Guard:** `tests/pixel-icons.test.mjs` and `tests/pixel-icon-buttons.test.mjs`.

### Every icon button says what it does

- **Do:** give a button that shows only an icon a label (`aria-label`) and a tooltip (`data-tip`), in every language. Keep it at least 28 pixels to hit.
- **Don't:** show a tooltip on a button that already shows its name.
- **Guard:** `npm run check:layout-guards` and `tests/pixel-icon-buttons.test.mjs`.

### Focus ring

- **Do:** show the theme's ring when someone reaches a control with the keyboard: `2px solid var(--hermes-accent)`. It follows the control's corners, so it is square in Classic. `extension/lib/focus-ring.css` gives every button, link, field, summary and tabbable element this ring unless its own rule draws a different focus look.
- **Do:** draw it inside a row that sits in a drawer or a menu that scrolls, so the edge never clips it.
- **Do:** move focus into the plus drawer only when it was opened from the keyboard. A mouse click leaves focus on the plus, with no ring.
- **Don't:** let the browser's own ring show (`outline: auto`), or remove a ring without another visible change.
- **Guard:** `tests/focus-ring.test.mjs` and `npm run test:e2e:focus-rings` (every control in the chat, the plus drawer, the model menu, Chats and groups, the agent menu and every Settings page, both looks, light and dark).

### Agent pictures have no circle

- **Do:** show the agent's picture as it is, in the top bar, replies, group chats, lists and menus.
- **Don't:** clip it round, put a disc behind it, or draw a ring around it. The one frame that stays is around a group's own picture, where people set it: round in the New look, square in Classic.
- **Do:** let a pet move by default, and stand still when the person asked for less motion.
- **Guard:** `tests/chat-avatar-no-circle.test.mjs`.

### Chats and groups

- **Do:** keep sessions, bot chats and group chats behind one button in the top bar, Chats and groups. Each session row shows its time and where it came from, such as Desktop, CLI or Telegram.
- **Do:** list every agent under Bot chats, however many there are.
- **Don't:** add a second button or a separate screen for any of these.
- **Guard:** by eye.

### Agent menu and Edit profile

- **Do:** open the agent menu from the top left: the agent's picture in the New look, the wing in Classic. It lists every connection with its agents. New agent and Manage connections sit at the bottom.
- **Do:** show three dots when someone points at an agent. They lead to Edit profile.
- **Do:** open Edit profile, New agent and New group chat as pop-ups inside the panel, in the panel's own style.
- **Don't:** send people to another screen to change an agent.
- **Guard:** `tests/topbar-group-trigger.test.mjs` for the list. The rest by eye.

### Chat box

- **Do:** keep the tools in one row under the text: plus, model, then the context ring, voice and send.
- **Don't:** paint a darker rectangle behind the tools or the text, in any state.
- **Don't:** let the stop button cover the voice button, at any width.
- **Do:** line Jump to latest up with the outer edge of the chat box, to the pixel, in both looks and in right to left.
- **Do:** keep the extension's own dictation animation, in the colors of the theme.
- **Guard:** `npm run check:layout-guards` for covered controls, `npm run test:e2e:jump-edge` for Jump to latest. The rest by eye, at rest, while typing and during a reply.

### Plus button

- **Do:** use a plus sign, small and bold, in the theme's color on a soft tint.
- **Don't:** use a paperclip, a bright filled button at rest, or a ring around the button.
- **Guard:** by eye.

### Plus menu

The menu stays short, so Tools can be reached without scrolling at the usual panel height.

| Order | New look | Classic |
| --- | --- | --- |
| 1 | Page context, Follow active tab | (in the page row above the text) |
| 2 | Files, Folder, Images | Files, Folder, Images |
| 3 | Screenshot, Comment on page | Screenshot, Comment on page |
| 4 | Tools | Tools |
| 5 | Chat only | Chat only |

- **Don't:** add an entry for something that already works another way. A picture is pasted with the keyboard, so there is no Paste image. Comment on page also picks an element, so there is no separate picker.
- **Don't:** show the Chat only switch anywhere else in the panel.
- **Do:** give every row icon one color, the normal text color, in both looks. Blue (the accent) is only for a row that is switched on. This holds for rows added later too, because the rule styles every `.attach-menu-icon` in the menu.
- **Guard:** `tests/plus-drawer-icon-colors.test.mjs`, and by eye.

### Drawers grow out of the chat box

The plus menu and the page comments open as a drawer.

- **Do:** let the drawer slide up out of the top edge of the chat box, at the same width. Box and drawer read as one shape, with one border around both and one line between them.
- **Do:** cap its height and let it scroll inside. A list of page comments shows about two at a time and scrolls for the rest.
- **Do:** open one drawer at a time, and close it with Escape or a click outside.
- **Don't:** float it over the chat box, let it grow over the whole chat, or let its lines cross the lines of the chat box.
- **Guard:** by eye, with a long draft, with files attached, during a reply and in a short panel.

### Attachments and page comments

- **Do:** keep them small. Twelve images and four files still fit without pushing the chat away.
- **Do:** open an attached image or file in the side panel when someone clicks it.
- **Do:** allow as many images and files as Hermes accepts, and say which ones will not go before sending.
- **Don't:** add a limit of our own.
- **Guard:** by eye, with one item and with sixteen.

### Model names

- **Do:** show named GPT models by name and version only: Astra 6.3, Luna 5.6, Terra 5.6, Sol 5.6.
- **Do:** keep "GPT" where the number is the whole name, as in GPT 5.5. Other makers keep their names as they are.
- **Do:** get the name from `friendlyModelName`, so it reads the same on the button, in the menu, in the reply header and in Settings.
- **Guard:** by eye.

### Effort

- **Do:** run from Minimal, Low, Medium, High, Extra high and Max to Ultra. Persistent shows only for Astra 6.3.
- **Do:** drop to the model's own highest level when it lacks the one that was picked.
- **Don't:** show a level that the model does not have.
- **Guard:** `tests/effort-picker-model-levels.test.mjs`.

### Thinking and loading

People choose between activity packs and kaomoji faces in Settings > Appearance.

| | Activity packs (default) | Kaomoji |
| --- | --- | --- |
| Thinking bubble | The pack's icon, then the words | The face, then the words |
| Tool rows | An icon for the kind of work, moving while it runs | No icon |
| Loading a chat | The pack's animation | The pack's animation |

- **Do:** ship exactly three packs: Cobalt Matrix, Signal Minimal and Pixel Pulse.
- **Do:** center the loader in the free space when a chat opens or starts.
- **Do:** keep the extension's logo on the very first screen.
- **Don't:** ever show a pack and a face together.
- **Guard:** `tests/activity-packs.test.mjs` and `tests/activity-loading-panel.test.mjs`.

### Group chats

- **Do:** show who is talking with the agent's picture and name above each message.
- **Do:** write each @ mention in that agent's own color. The color stays the same for the whole chat.
- **Do:** let a click on an agent's picture change its model for that group chat only.
- **Don't:** fill the message bubbles with a color per agent.
- **Guard:** by eye, in light and dark.

### Settings show what you will get

Any setting that changes how something looks is a row of visual cards, so people see what they pick before they pick it. That covers theme, light or dark, look, response style, chat layout, backgrounds, dither, motion, text size, loading animations, effort pickers, and anything like them that comes later.

- **Do:** put a small picture of the result on each card. Animate it when the setting is about motion.
- **Do:** reuse the cards we have: `.backdrop-style-choice`, `.activity-pack-choice`, `.presentation-card`, `.density-card`, or `mountSelectCards` in `extension/lib/select-cards.mjs` when a `<select>` already holds the value.
- **Do:** make the cards work in both looks and every theme. Keep a still frame for reduced motion, and pause while the panel is hidden.
- **Do:** keep the theme cards small, so the whole set can be compared at a glance.
- **Don't:** offer a plain text list, a dropdown or an on/off word for something visual.
- **Guard:** by eye. Text fields in Settings are covered by `npm run check:settings-form-field-inset`.

### Backgrounds

- **Do:** keep the art behind the chat calm enough to read on top of. Themes can tint it.
- **Do:** let people pick one picture, shuffle them, upload their own, choose a dither style, make it still, or turn the background off altogether.
- **Don't:** let a pattern run through text at a strength that makes it harder to read.
- **Guard:** `tests/backdrop.test.mjs` and `tests/backdrop-off.test.mjs`.

### Headlines

- **Do:** give rules that use the tall headline font, `var(--hermes-font-display)`, room to breathe: `--hermes-display-tracking` (0.04em) and `--hermes-display-line-height` (1.25).
- **Don't:** cut off the bottom of letters with a tight `overflow: hidden`.
- **Guard:** `npm run check:display-typography`.

### Motion

- **Do:** keep it short and with a purpose: a drawer that slides out of its box, or an icon that shows what kind of work is going on.
- **Do:** respect `prefers-reduced-motion`. A loop becomes one still frame and a slide becomes instant.
- **Do:** stop every loop while the panel is hidden.
- **Don't:** move anything just to decorate.
- **Guard:** `tests/backdrop.test.mjs` and `tests/activity-packs.test.mjs` for their own loops. The rest by eye, with reduced motion on.

### Text size

- **Do:** size text as `calc(12px * var(--hermes-text-zoom, 1))`, so it follows the text size setting. That runs from 75% to 200%.
- **Do:** let boxes grow with their text.
- **Don't:** give a box with text in it a fixed height.
- **Guard:** by eye, at 100% and 150%.

### Narrow panels and long words

- **Do:** check every view at 320, 420 and 700 pixels wide, in English, German and Russian.
- **Do:** let a label wrap or shrink before it is cut. When a title is too long, end it with an ellipsis and give the full text in the tooltip.
- **Don't:** cut a word in the middle, let a button cover text, or let two controls touch.
- **Do:** let Settings text wrap evenly (`text-wrap-style: pretty`), so a hint never ends with one word alone on its last line.
- **Don't:** keep an empty strip for a scrollbar. The thumb floats over the content, see `extension/lib/overlay-scrollbar.mjs`.
- **Guard:** `npm run check:layout-guards`, `npm run test:e2e:layout`, the lint rule against `scrollbar-gutter`, and `tests/settings-text-wrap.test.mjs`.

### Languages and right to left

- **Do:** put every word people see in all 21 languages.
- **Do:** use logical properties, such as `margin-inline-start` and `inset-inline-end`, so Arabic mirrors by itself.
- **Don't:** space letters apart or force capitals in Arabic.
- **Do:** give general examples in hints, such as "daily digest, reminders". Never the names of someone's own agents, jobs or chats.
- **Guard:** `npm run check:i18n`, `tests/rtl-typography.test.mjs` and `tests/private-example-names.test.mjs`.

### What we draw on a web page

The comment bar, note cards, pins and Hermes Assist sit on pages we do not control.

- **Do:** give them a solid background and a border that shows on white and on black.
- **Do:** use the colors of the panel's theme.
- **Don't:** use a shadow to stand out from the page, or cover more of the page than needed.
- **Guard:** `npm run check:card-shadows`, and by eye on a light and a dark page.

### Off by default

A new part of the panel has to earn its space. When something is useful to some people only, it starts off, with a switch in Settings.

| Off until someone turns it on | Where |
| --- | --- |
| What Hermes saw, under a reply | Settings > Appearance |
| Kaomoji faces | Settings > Appearance |
| Moving dither in Classic | Settings > Appearance |

- **Do:** put a part back in the place it had when someone turns it on.
- **Guard:** by eye, with a new browser profile.

### Pictures for the README and pull requests

- **Do:** use Nous dark, the model Astra 6.3, and made-up names, chats and pages.
- **Do:** show three things when a look changes: before, New look, and Classic now.
- **Do:** look at every picture before it goes out. Broken borders, overlaps, cut words and empty boxes get fixed first, with a check so they stay fixed.
- **Do:** replace only the picture that changed, in the same place.
- **Don't:** show a real person, account, address or key.
- **Guard:** by eye.

---

## Side by side

| | New look | Classic |
| --- | --- | --- |
| Cards, menus, pop-ups | Rounded, `--look-radius` (12px) | Square |
| Small controls and rows inside them | `--look-radius-sm` (8px) | Square |
| Pills: model button, tags, jump to latest | Fully round | Square |
| Round buttons in the chat box | Circles | Squares |
| Switches | Round | Square |
| Your messages | Rounded, tight bottom corner | Rounded, tight bottom corner |
| Replies | Flat on the page, no box | In an outlined bubble with one tight corner |
| Reply header | Picture, name, model, time | Dot and name |
| Top left | The agent's picture with a green mark when online | The Hermes wing |
| Session name in the top bar | No | Yes, a dropdown |
| Top bar icons | Plain, no boxes | Each in an outlined box |
| Top bar background | Same as the page | Its own |
| Chat box | One rounded box | One square border |
| Page and tabs | In the plus menu | In a row that slides up from the handle |
| Attachments and comments | One floating row above the chat box | Attachments in the box, comments in a rectangle |
| Model menu | Search, stars, makers' logos, effort at the bottom | Provider boxes, list, options below |
| Leaving a group chat | Chats and groups, from the group's button | The session dropdown |
| Status message | Rounded, title in normal case | Square, title in capitals, accent line on top |
| Dither over the background | On, moving | Off |
| Scrollbar | Its own | Its own, square |

---

## Part 2: New look

### Shape

- **Do:** round everything with the three steps we have: `--look-radius-sm` for controls and rows, `--look-radius` for cards, menus and pop-ups, `--look-radius-lg` (18px) for the chat box and messages. Pills are `999px` and round buttons are `50%`.
- **Do:** keep an inner corner smaller than the corner around it.
- **Don't:** leave a square control or a square pop-up in the New look.
- **Guard:** `npm run check:layout-guards` for controls, `tests/design-rules.test.mjs` for cards and menus.

### Top bar

- **Do:** put the agent's picture alone on the left, with a small green mark when it is online. On the right: new chat, Chats and groups, Hermes in the browser, Settings.
- **Do:** let the bar have the same background as the page, with one faint line under it, in every theme.
- **Don't:** show the session name, or put boxes around the icons.
- **Guard:** `tests/new-look-topbar.test.mjs`.

### Inside a group chat

- **Do:** let the button at the top left become the group: its agents' pictures and its name. A click opens Chats and groups. Picking a session brings back the last agent.
- **Don't:** add a second bar or a pill under the top bar for the group.
- **Guard:** `tests/topbar-group-trigger.test.mjs`.

### Chat box

- **Do:** draw one rounded box with one border. The page Hermes reads and the tab choice sit at the top of the plus menu.
- **Don't:** put a handle, a lip or a second row on top of the box.
- **Guard:** by eye.

### The floating row

- **Do:** show attachments and page comments as small pills in one row that floats just above the chat box. They share that row.
- **Do:** keep it to a single line. When there is more than fits, the row scrolls sideways.
- **Do:** open the comments as a drawer from the chat box when someone clicks their pill.
- **Don't:** put attachments at the bottom of the chat box, and don't stack a second row or a card.
- **Guard:** by eye.

### Replies

- **Do:** start a reply with one line: the agent's picture, its name in bold, then the model and the time in a quieter color. The time counts while the reply runs.
- **Do:** set the reply itself flat on the page.
- **Do:** show the thinking bubble as one small rounded pill: icon or face, then the words.
- **Do:** fold thoughts and tool calls into quiet rounded rows.
- **Don't:** put a box around the whole reply, and don't show the time twice.
- **Guard:** by eye, during and after a reply.

### Model menu

- **Do:** put search at the top, then favorites, then the models grouped by provider. Each row has the maker's logo, the short name, what it can do, and a star.
- **Do:** put the effort control at the bottom of the menu.
- **Don't:** use big boxes to choose a provider.
- **Guard:** by eye.

### Scrollbar

- **Do:** use the New look's own scrollbar everywhere it scrolls: chat, menus, drawers, Settings, pop-ups and code.
- **Don't:** let the browser's gray bar show, or use Classic's square thumb.
- **Guard:** by eye.

### Status messages and pop-ups

- **Do:** round them, write the title in normal case, and use one border all around.
- **Don't:** use capitals for the title or a thick line on top. Those belong to Classic.
- **Guard:** `tests/design-rules.test.mjs` for the corners. The rest by eye.

---

## Part 3: Classic

Classic stays what it was. People who choose it want the look they know, so a change to the New look never leaks into it. A shared fix does reach it.

- **Do:** scope New look styles to `html[data-panel-style="new"]`.
- **Guard:** `tests/panel-style.test.mjs`.

### Shape

- **Do:** draw sharp rectangles: buttons, fields, cards, menus, pop-ups, drawers, tags and switches all have square corners.
- **Do:** keep the message bubbles rounded with one tight corner. They are the one exception.
- **Don't:** soften a corner by a few pixels.
- **Guard:** `npm run check:layout-guards` for controls and menus, `tests/design-rules.test.mjs` for cards and pop-ups.

### Top bar

- **Do:** keep the wing on the left, the session dropdown in the middle, and an outlined box around each icon on the right.
- **Do:** open the agent menu from the wing.
- **Don't:** bring in the New look's agent button, green mark or plain icons.
- **Guard:** by eye.

### Chat box

- **Do:** draw exactly one border around the chat box.
- **Do:** let the handle sit on the top line of that border, in the middle. It has the color of the border in every theme, light and dark, also while someone is typing. It is only a line, with square ends: no box, tab, frame or grip around it. At rest it is a 3px line, a little thicker than the 1px border. While someone types it grows to 7px, taller than the 3px focused border, so it still stands out above and below it.
- **Do:** let the page row, the plus drawer and the comments drawer all grow up out of that one border.
- **Don't:** put an outer frame around the chat box, or a second line above it.
- **Do:** make the border and handle read stronger while someone types than at rest. In light mode they take a deeper shade of the theme's own accent: deeper green in Everforest, deeper gold in Classic, deeper pink in Aphrodite. Never a gray, never near black, never the hue of another color.
- **Guard:** `tests/classic-handle-shape.test.mjs`, `npm run test:e2e:focus-contrast` (every theme, light and dark, rest against typing, at least 3:1, and the typing color within 20 degrees of the accent's hue without fading to gray), and by eye in every theme, at rest and while typing.

### Page row

- **Do:** let the handle show and hide the page and tab choice. The row slides up out of the box and back down, and the panel remembers which one people left it on.
- **Do:** keep the page title on one line, with its buttons beside it.
- **Guard:** `npm run test:e2e:layout`.

### Attachments and comments

- **Do:** keep attachments in their open spot at the bottom of the chat box.
- **Do:** show page comments as one small rectangle that opens as a drawer.
- **Don't:** use the New look's floating pills.
- **Guard:** by eye.

### Group chats

- **Do:** leave a group chat through the session dropdown.
- **Guard:** by eye.

### Scrollbar

- **Do:** keep Classic's own thumb: square, 8px wide, in the theme's text color with a line around it.
- **Guard:** `tests/overlay-scrollbar.test.mjs`.

---

## Before you call it done

1. Run `npm run verify`. It includes every check named above except the browser one.
2. Run `npm run test:e2e:layout` when you changed a layout.
3. Take a picture of what you changed in both looks, in light and dark, and look at it closely.
4. If you found something broken, fix it and add a check, so it cannot come back.
5. If your change needs a new rule, or bends one, change this file in the same pull request.
