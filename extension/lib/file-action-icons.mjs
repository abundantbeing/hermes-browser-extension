const PATHS = Object.freeze({
  eye: 'M8 5h8v2H8zM4 7h4v2H4zm12 0h4v2h-4zM2 9h2v6H2zm18 0h2v6h-2zM4 15h4v2H4zm12 0h4v2h-4zM8 17h8v2H8zm2-7h4v4h-4z',
  'open-tab': 'M12 2h10v2H12zm8 2h2v8h-2zm-2 0h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zM2 4h8v2H2zm0 2h2v14H2zm0 14h20v2H2zm18-6h2v6h-2z',
  'split-view': 'M2 4h20v2H2zm0 14h20v2H2zM2 6h2v12H2zm18 0h2v12h-2zm-9 0h2v12h-2z',
  download: 'M11 3h2v14h-2zM7 11h2v2H7zm8 0h2v2h-2zm-6 2h2v2H9zm4 0h2v2h-2zM3 15h2v4H3zm16 0h2v4h-2zM3 19h18v2H3z',
  monitor: 'M4 2h16v2H4zm0 14h16v2H4zM2 4h2v12H2zm18 0h2v12h-2zm-9 14h2v2h-2zm-3 2h8v2H8z',
  close: 'M7 19H5V17H7V19ZM19 19H17V17H19V19ZM9 15V17H7V15H9ZM17 17H15V15H17V17ZM11 15H9V13H11V15ZM15 15H13V13H15V15ZM13 13H11V11H13V13ZM11 11H9V9H11V11ZM15 11H13V9H15V11ZM9 9H7V7H9V9ZM17 9H15V7H17V9ZM7 7H5V5H7V7ZM19 7H17V5H19V7Z',
});

export const DRAWN_FILE_ACTION_GLYPHS = Object.freeze(['eye', 'open-tab', 'split-view', 'download']);

export const FILE_ACTION_GLYPHS = Object.freeze({
  preview: 'eye',
  open: 'open-tab',
  'open-tab': 'open-tab',
  split: 'split-view',
  'open-on-computer': 'monitor',
  save: 'download',
  close: 'close',
});

export function fileActionIconPath(glyph) {
  return PATHS[glyph] || '';
}

export function fileActionIconMarkup(action) {
  const glyph = FILE_ACTION_GLYPHS[action];
  if (!glyph) return '';
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="${glyph}"><path d="${PATHS[glyph]}"/></svg>`;
}

export function decorateFileActionButton(button, action, label) {
  if (!button) return button;
  const text = String(label || '');
  button.textContent = '';
  const markup = fileActionIconMarkup(action);
  if (markup && typeof button.insertAdjacentHTML === 'function') button.insertAdjacentHTML('afterbegin', markup);
  button.classList?.add('file-action-icon');
  if (text) {
    button.setAttribute('aria-label', text);
    button.dataset.tip = text;
  }
  return button;
}
