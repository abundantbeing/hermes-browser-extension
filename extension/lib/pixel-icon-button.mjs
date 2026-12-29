const ICON_PATHS = Object.freeze({
  'arrow-up': ['M11 20h2V4h-2zm2-12h2V6h-2zm2 2h2V8h-2zm2 2h2v-2h-2zm-6-4H9V6h2z', 'M15 10H7V8h8zm2 2H5v-2h12z'],
  'arrow-down': ['M13 12h6v2h-2v2h-2v2h-2v2h-2v-2H9v-2H7v-2H5v-2h6V4h2v8Z'],
  'arrow-left': ['M20 11v2H4v-2zM8 13v2H6v-2zm2 2v2H8v-2zm2 2v2h-2v-2zm-4-6V9H6v2z', 'M10 15V7H8v8zm2 2V5h-2v12z'],
  'arrow-right': ['M4 11v2h16v-2zm12 2v2h2v-2zm-2 2v2h2v-2zm-2 2v2h2v-2zm4-6V9h2v2z', 'M14 15V7h2v8zm-2 2V5h2v12z'],
  'chevron-down': ['M13 16h-2v-2h2v2Zm-2-2H9v-2h2v2Zm4 0h-2v-2h2v2Zm-6-2H7v-2h2v2Zm8 0h-2v-2h2v2ZM7 10H5V8h2v2Zm12 0h-2V8h2v2Z'],
  close: ['M7 19H5V17H7V19ZM19 19H17V17H19V19ZM9 15V17H7V15H9ZM17 17H15V15H17V17ZM11 15H9V13H11V15ZM15 15H13V13H15V15ZM13 13H11V11H13V13ZM11 11H9V9H11V11ZM15 11H13V9H15V11ZM9 9H7V7H9V9ZM17 9H15V7H17V9ZM7 7H5V5H7V7ZM19 7H17V5H19V7Z'],
  copy: ['M8 6h12v2H8zM4 2h12v2H4zm2 6h2v12H6zM2 4h2v12H2zm6 16h12v2H8zM20 8h2v12h-2zm-4-4h2v2h-2zM4 16h2v2H4z'],
  pencil: ['M4 16H6V18H8V20H10V22H2V14H4V16ZM12 20H10V18H12V20ZM14 18H12V16H14V18ZM10 16H8V14H10V16ZM16 16H14V14H16V16ZM6 14H4V12H6V14ZM12 14H10V12H12V14ZM18 14H16V12H18V14ZM8 12H6V10H8V12ZM14 12H12V10H14V12ZM20 12H18V10H20V12ZM10 10H8V8H10V10ZM18 10H16V8H18V10ZM22 10H20V8H22V10ZM12 8H10V6H12V8ZM16 8H14V6H16V8ZM20 8H18V6H20V8ZM14 6H12V4H14V6ZM18 6H16V4H18V6ZM16 4H14V2H16V4Z'],
  trash: ['M18 22H6V20H18V22ZM9 6H15V4H17V6H22V8H20V20H18V8H6V20H4V8H2V6H7V4H9V6ZM15 4H9V2H15V4Z'],
  folder: ['M2 4h8v2h-8zM2 6h2v2h-2zM8 6h14v2h-14zM2 8h2v2h-2zM20 8h2v2h-2zM2 10h2v2h-2zM20 10h2v2h-2zM2 12h2v2h-2zM20 12h2v2h-2zM2 14h2v2h-2zM20 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM2 18h2v2h-2zM20 18h2v2h-2zM2 20h20v2h-20z'],
  'folder-plus': ['M4 4h6v2H4zm0 14h10v2H4zM20 8h2v6h-2zM2 6h2v12H2zm8 0h10v2H10zm12 12v2h-6v-2z', 'M18 16h2v6h-2z'],
  'settings-cog': ['M4 20h3v-2h4v4h2v-4h4v2h-2v4H9v-4H7v2H2v-5h2v3Zm18 2h-5v-2h3v-3h2v5ZM6 11H2v2h4v4H4v-2H0V9h4V7h2v4Zm14-2h4v6h-4v2h-2v-4h4v-2h-4V7h2v2Zm-6 7h-4v-2h4v2Zm-4-2H8v-4h2v4Zm6 0h-2v-4h2v4Zm-2-4h-4V8h4v2ZM7 4H4v3H2V2h5v2Zm8 0h2V2h5v5h-2V4h-3v2h-4V2h-2v4H7V4h2V0h6v4Z'],
  plus: ['M13 11h7v2h-7v7h-2v-7H4v-2h7V4h2v7Z'],
  'plus-bold': ['M10 4h4v2h-4zM10 6h4v2h-4zM10 8h4v2h-4zM4 10h16v2h-16zM4 12h16v2h-16zM10 14h4v2h-4zM10 16h4v2h-4zM10 18h4v2h-4z'],
  'minus-bold': ['M4 10h16v2h-16zM4 12h16v2h-16z'],
  reload: ['M16 4h2v6h-2zm-2-2h2v2h-2zm0 2h2v8h-2zM4 8H2v5h2z', 'M4 6h16v2H4zm4 14H6v-6h2zm2 2H8v-2h2zm0-2H8v-8h2zm10-4h2v-5h-2z', 'M20 18H4v-2h16z'],
  refresh: ['M13 20H9V18H13V20ZM19 16H21V18H19V20H17V18H15V16H17V8H19V16ZM9 18H7V16H9V18ZM7 6H9V8H7V16H5V8H3V6H5V4H7V6ZM15 16H13V14H15V16ZM23 16H21V14H23V16ZM3 10H1V8H3V10ZM11 10H9V8H11V10ZM17 8H15V6H17V8ZM15 6H11V4H15V6Z'],
  file: ['M6 4H4v16h2zm10-2H6v2h10zm4 4h-2v14h2zm-2 14H6v2h12zM16 4h2v2h-2zm-4 0h2v6h-2z', 'M12 8h6v2h-6z'],
  image: ['M4 2h16v2H4zm0 18h16v2H4zM2 4h2v16H2zm18 0h2v16h-2zm-4 8h2v2h-2zm-2 2h2v2h-2zm4 0h2v2h-2zm-8 0h2v2h-2zm2 2h2v2h-2zm2 2h2v2h-2z', 'M20 16h2v2h-2zM8 16h2v2H8zm-2 2h2v2H6zM8 6h2v2H8zM6 8h2v2H6zm2 2h2v2H8zm2-2h2v2h-2z'],
  link: ['M4 6h7v2H4zm0 10h7v2H4zM2 8h2v8H2zm18-2h-7v2h7zm0 10h-7v2h7zm2-8h-2v8h2zM7 11h10v2H7z'],
  notes: ['M6 8h2v12H6zM2 4h2v12H2zm18 4h2v8h-2zM8 6h12v2H8zM4 2h12v2H4zm14 14h2v2h-2zm-2 2h2v2h-2zm-8 2h8v2H8zm6-6h6v2h-6z', 'M14 14h2v6h-2zm2-10h2v2h-2zM4 16h2v2H4z'],
  upload: ['M19 21H5v-2h14v2ZM5 19H3v-4h2v4Zm16 0h-2v-4h2v4ZM13 5h2v2h2v2h-4v8h-2V9H7V7h2V5h2V3h2v2Z'],
  'magic-edit': ['M16 2h4v2h-4zm2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2H8zm-2 2h2v2H6zm-2 2h2v2H4zm-2-2h2v4H2zm2-2h2v2H4zm2-2h2v2H6zm2-2h2v2H8zm2-2h2v2h-2zm2-2h2v2h-2zm2-2h2v2h-2zm0 2h2v2h-2zm2-2h2v2h-2zm0 8h2v2h-2zm0 8h2v2h-2zm-4-4h2v2h-2zm8 0h2v2h-2zm-6-2h2v2h-2zm4 0h2v2h-2zm0 4h2v2h-2zm-4 0h2v2h-2zM4 2h2v2H4zM2 4h2v2H2zm2 2h2v2H4zm2-2h2v2H6zm14 6h2v2h-2zM8 20h2v2H8z'],
  camera: ['M4 5h4v2H4zm4-2h8v2H8zm8 2h4v2h-4zM2 7h2v12H2zm2 12h16v2H4zM20 7h2v12h-2zM10 8h4v2h-4zm0 6h4v2h-4zm-2-4h2v4H8zm6 0h2v4h-2z'],
  clipboard: ['M4 6h2v14H4zm2 14h12v2H6zM18 6h2v14h-2zM6 4h2v2H6zm10 0h2v2h-2zm-6-2h4v2h-4zm0 4h4v2h-4zM8 2h2v6H8zm6 0h2v6h-2z'],
  zap: ['M4 13h8v6h2v2h-2v2h-2v-8H2v-4h2v2Zm12 6h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2v-2h2v2Zm-6-6h8v4h-2v-2h-8V5h-2V3h2V1h2v8Zm-8 2H4V9h2v2Zm2-2H6V7h2v2Zm2-2H8V5h2v2Z'],
  search: ['M6 2h8v2h-8zM4 4h2v2h-2zM14 4h2v2h-2zM2 6h2v2h-2zM16 6h2v2h-2zM2 8h2v2h-2zM16 8h2v2h-2zM2 10h2v2h-2zM16 10h2v2h-2zM2 12h2v2h-2zM16 12h2v2h-2zM4 14h2v2h-2zM14 14h2v2h-2zM6 16h8v2h-8zM16 16h2v2h-2zM16 18h4v2h-4zM18 20h4v2h-4z'],
  globe: ['M6 2h12v2H6zm0 18h12v2H6zM4 4h2v2H4zm5 0h2v2H9zm0 14h2v2H9zm4 0h2v2h-2zM7 6h2v12H7zm8 0h2v12h-2zm-2-2h2v2h-2zm7 0h-2v2h2zM2 6h2v12H2zm20 0h-2v12h2zM4 18h2v2H4zm16 0h-2v2h2z', 'M3 11h18v2H3z'],
  lightbulb: ['M9 4h6v2H9zM7 6h2v2H7zm8 0h2v2h-2zm4-2h2v2h-2zm2-2h2v2h-2zM0 10h3v2H0zm21 0h3v2h-3zM3 4h2v2H3zM1 2h2v2H1zm6 12h2v2H7zm8 0h2v2h-2zM5 8h2v6H5zm12 0h2v6h-2zm-8 8h6v2H9zm0 4h6v2H9zm0-2h2v2H9zm4 0h2v2h-2zM11 0h2v3h-2z'],
  tab: ['M2 6h2v12H2zm2 12h16v2H4zM20 6h2v12h-2zM4 4h16v2H4zm8 2h8v4h-8z'],
  'sort-vertical': ['M16 4h2v16h-2zm-2 10h2v4h-2zm-2 0h2v2h-2zm6 0h2v4h-2zm2 0h2v2h-2zM6 20h2V4H6zM4 10h2V6H4zm-2 0h2V8H2zm6 0h2V6H8zm2 0h2V8h-2z'],
  'checkbox-on': ['M4 2h16v2H4zm0 18h16v2H4zM2 4h2v16H2zm18 0h2v16h-2zM7 12h2v2H7zm2 2h2v2H9zm2-2h2v2h-2zm2-2h2v2h-2zm2-2h2v2h-2z'],
  'arrows-horizontal': ['M13 13v-2h10v2zm6 2v-2h2v2zm-2 2v-2h2v2zm2-6V9h2v2z', 'M17 15V7h2v8zm-6-2v-2H1v2zm-6 2v-2H3v2zm2 2v-2H5v2zm-2-6V9H3v2z', 'M7 15V7H5v8z'],
  bug: ['M2 5h2v4H2zm20 0h-2v4h2zM4 9h2v2H4zm16 0h-2v2h2zM2 13h4v2H2zm20 0h-4v2h4zM4 17h2v2H4zm16 0h-2v2h2zM2 19h2v2H2zm20 0h-2v2h2zM6 11h12v2H6z', 'M6 7h2v12H6zm10 0h2v12h-2zM8 19h8v2H8zM8 5h8v2H8z', 'M11 15h2v6h-2zM8 1h2v6H8zm6 0h2v6h-2z'],
  'circle-question': ['M18 22H6V20H18V22ZM6 20H4V18H6V20ZM20 20H18V18H20V20ZM4 18H2V6H4V18ZM13 18H11V16H13V18ZM22 18H20V6H22V18ZM15 13H13V15H11V11H15V13ZM17 11H15V8H17V11ZM9 10H7V8H9V10ZM15 8H9V6H15V8ZM6 6H4V4H6V6ZM20 6H18V4H20V6ZM18 4H6V2H18V4Z'],
  history: ['M8 0h10v2h-10zM6 2h2v2h-2zM18 2h2v2h-2zM0 4h2v2h-2zM4 4h2v2h-2zM20 4h2v2h-2zM0 6h4v2h-4zM12 6h2v2h-2zM22 6h2v2h-2zM0 8h6v2h-6zM12 8h2v2h-2zM22 8h2v2h-2zM12 10h2v2h-2zM22 10h2v2h-2zM0 12h2v2h-2zM12 12h6v2h-6zM22 12h2v2h-2zM0 14h2v2h-2zM22 14h2v2h-2zM2 16h2v2h-2zM20 16h2v2h-2zM4 18h2v2h-2zM18 18h2v2h-2zM6 20h12v2h-12z'],
  cpu: ['M5 3h14v2H5zm0 16h14v2H5zM3 5h2v14H3zm16 0h2v14h-2zM9 7h6v2H9zm0 8h6v2H9zM7 9h2v6H7zm8 0h2v6h-2zm-4-8h2v2h-2zm0 20h2v2h-2zM1 11h2v2H1zm20 0h2v2h-2zm0-4h2v2h-2zm0 8h2v2h-2zM1 15h2v2H1zm0-8h2v2H1zm6-6h2v2H7zm8 0h2v2h-2zm0 20h2v2h-2zm-8 0h2v2H7z'],
  plug: ['M16 18h-3v4h-2v-4H8v-2h8v2Zm-8-2H6v-2h2v2Zm10 0h-2v-2h2v2Zm-8-9h4V2h2v5h5v2h-1v5h-2V9H6v5H4V9H3V7h5V2h2v5Z'],
  undo: ['M18 20h-6v-2h6v2Zm2-2h-2v-8h2v8Zm-10-4H8v-2H6v-2H4V8h2V6h2V4h2v4h8v2h-8v4Z'],
  compass: ['M18 22H6V20H18V22ZM6 20H4V18H6V20ZM20 20H18V18H20V20ZM10 16H12V18H10V19H8V10H10V16ZM4 18H2V6H4V18ZM22 18H20V6H22V18ZM14 16H12V14H14V16ZM16 14H14V8H12V6H14V5H16V14ZM13 13H11V11H13V13ZM12 10H10V8H12V10ZM6 6H4V4H6V6ZM20 6H18V4H20V6ZM18 4H6V2H18V4Z'],
  message: ['M20 2H4v2h16zm0 14H6v2h14zm2-12h-2v12h2zM4 4H2v18h2zm2 14H4v2h2z'],
  stop: ['M20 20H4V4H20V20ZM6 18H18V6H6V18ZM14 14H10V10H14V14Z'],
  terminal: ['M4 2h16v2H4zm0 18h16v2H4zM2 4h2v16H2zm18 0h2v16h-2zM6 16h2v2H6zm2-2h2v2H8zm-2-2h2v2H6z'],
  bulletlist: ['M10 5h12v2H10zm0 4h8v2h-8zm0 4h12v2H10zm0 4h8v2h-8zm-4-6H4V9h2v2ZM4 9H2V7h2v2Zm4 0H6V7h2v2ZM6 7H4V5h2v2Zm-2 6h2v2H4zm0 4h2v2H4zm-2 0v-2h2v2zm4 0v-2h2v2z'],
  sparkles: ['M11 1h2v4h-2zm0 22h2v-4h-2zM9 5h2v4H9zm0 14h2v-4H9zm4-14h2v4h-2zm0 14h2v-4h-2zM5 9h4v2H5zm14 0h-4v2h4zM1 11h4v2H1zm22 0h-4v2h4zM5 13h4v2H5zm14 0h-4v2h4zm0-12h2v6h-2z', 'M17 3h6v2h-6zM3 17h2v2H3zm-2 2h2v2H1zm2 2h2v2H3zm2-2h2v2H5z'],
  star: ['M10 0h4v2h-4zM8 2h2v2h-2zM14 2h2v2h-2zM8 4h2v2h-2zM14 4h2v2h-2zM0 6h8v2h-8zM16 6h8v2h-8zM0 8h2v2h-2zM22 8h2v2h-2zM2 10h2v2h-2zM20 10h2v2h-2zM4 12h2v2h-2zM18 12h2v2h-2zM4 14h2v2h-2zM18 14h2v2h-2zM2 16h2v2h-2zM10 16h4v2h-4zM20 16h2v2h-2zM2 18h2v2h-2zM8 18h2v2h-2zM14 18h2v2h-2zM20 18h2v2h-2zM2 20h6v2h-6zM16 20h6v2h-6z'],
  'star-filled': ['M10 0h4v2h-4zM8 2h8v2h-8zM8 4h8v2h-8zM0 6h24v2h-24zM0 8h24v2h-24zM2 10h20v2h-20zM4 12h16v2h-16zM4 14h16v2h-16zM2 16h20v2h-20zM2 18h8v2h-8zM14 18h8v2h-8zM2 20h6v2h-6zM16 20h6v2h-6z'],
});

export const COMMAND_PIXEL_ICONS = Object.freeze({
  summarize: 'notes',
  tldr: 'zap',
  extract: 'search',
  translate: 'globe',
  explain: 'lightbulb',
  rewrite: 'pencil',
  tabs: 'tab',
  'sort-tabs': 'sort-vertical',
  actions: 'zap',
  'action-items': 'checkbox-on',
  compare: 'arrows-horizontal',
  find: 'search',
  issue: 'bug',
  help: 'circle-question',
  sessions: 'history',
  new: 'plus',
  retry: 'reload',
  model: 'cpu',
  provider: 'plug',
  reset: 'refresh',
  rollback: 'undo',
  steer: 'compass',
  bg: 'zap',
  btw: 'message',
  stop: 'stop',
  queue: 'bulletlist',
  skills: 'sparkles',
  quit: 'close',
  refresh: 'reload',
});

export const ATTACHMENT_PIXEL_ICONS = Object.freeze({
  file: 'file',
  folder: 'folder',
  image: 'image',
  url: 'link',
  text: 'notes',
});

function iconMarkup(name) {
  const paths = ICON_PATHS[name].map((d) => `<path d="${d}"/>`).join('');
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="${name}">${paths}</svg>`;
}

export const PIXEL_UI_ICONS = Object.freeze(Object.fromEntries(Object.keys(ICON_PATHS).map((name) => [name, iconMarkup(name)])));

export function pixelUiIcon(doc, name) {
  const template = doc.createElement('template');
  template.innerHTML = PIXEL_UI_ICONS[name] || PIXEL_UI_ICONS.close;
  return template.content.firstChild;
}

export function commandPixelIcon(doc, command) {
  return pixelUiIcon(doc, COMMAND_PIXEL_ICONS[String(command?.name || command || '')] || 'terminal');
}

export function setPixelIconButton(button, { icon, label } = {}) {
  if (!button) return button;
  const doc = button.ownerDocument;
  button.classList.add('pixel-icon-button');
  if (icon) button.replaceChildren(pixelUiIcon(doc, icon));
  if (label) setPixelIconLabel(button, label);
  return button;
}

export function setPixelIconLabel(button, label) {
  if (!button) return;
  const text = String(label || '');
  button.setAttribute('aria-label', text);
  button.dataset.tip = text;
  button.removeAttribute('title');
}

function placeTip(tip, anchor, view) {
  const gap = 6;
  const margin = 4;
  const rect = anchor.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const viewWidth = view.innerWidth || 0;
  const viewHeight = view.innerHeight || 0;
  const below = rect.top - gap - height < margin;
  let top = below ? rect.bottom + gap : rect.top - gap - height;
  if (below && top + height > viewHeight - margin) top = Math.max(margin, viewHeight - margin - height);
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.min(Math.max(margin, left), Math.max(margin, viewWidth - margin - width));
  tip.style.top = `${Math.round(top)}px`;
  tip.style.left = `${Math.round(left)}px`;
  tip.dataset.side = below ? 'below' : 'above';
}

export function installPixelIconTips(doc = globalThis.document) {
  if (!doc?.body || doc.__pixelIconTips) return doc?.__pixelIconTips || null;
  const view = doc.defaultView || globalThis;
  const tip = doc.createElement('div');
  tip.className = 'pixel-icon-tip';
  tip.setAttribute('role', 'tooltip');
  tip.id = 'pixelIconTip';
  tip.hidden = true;
  doc.body.append(tip);
  let current = null;
  let timer = 0;

  const hide = () => {
    view.clearTimeout(timer);
    timer = 0;
    if (current && !current.dataset.reasonTip) current.removeAttribute('aria-describedby');
    current = null;
    tip.hidden = true;
  };
  const show = (button, delay) => {
    const text = button.dataset.tip || button.dataset.reasonTip;
    if (!text) return;
    view.clearTimeout(timer);
    current = button;
    const reveal = () => {
      if (current !== button || !button.isConnected) return;
      const host = button.closest('dialog[open]') || doc.body;
      if (tip.parentNode !== host) host.append(tip);
      tip.textContent = text;
      tip.hidden = false;
      placeTip(tip, button, view);
      if (!button.dataset.reasonTip) button.setAttribute('aria-describedby', tip.id);
    };
    if (delay) timer = view.setTimeout(reveal, delay);
    else reveal();
  };
  const buttonFrom = (target) => target?.closest?.('.pixel-icon-button[data-tip], [data-reason-tip]') || null;

  doc.addEventListener('pointerover', (event) => {
    const button = buttonFrom(event.target);
    if (button === current) return;
    if (button) show(button, 250);
    else if (current) hide();
  });
  doc.addEventListener('focusin', (event) => {
    const button = buttonFrom(event.target);
    if (button && button.matches(':focus-visible')) show(button, 0);
  });
  doc.addEventListener('focusout', hide);
  doc.addEventListener('pointerdown', hide, true);
  doc.addEventListener('scroll', hide, true);
  doc.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
  view.addEventListener('blur', hide);
  doc.__pixelIconTips = { tip, hide };
  return doc.__pixelIconTips;
}
