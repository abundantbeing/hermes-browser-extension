export const PANEL_STYLES = Object.freeze(['new', 'classic']);
export const PANEL_STYLE_STORAGE_KEY = 'hermesBrowserPanelStyle';
export const NEW_LOOK_INTRO_STORAGE_KEY = 'hermesBrowserNewLookIntroSeen';

export function normalizePanelStyle(value) {
  return value === 'classic' ? 'classic' : 'new';
}

export function readPanelStyleHint(storage = globalThis.localStorage) {
  try {
    return normalizePanelStyle(storage?.getItem?.(PANEL_STYLE_STORAGE_KEY));
  } catch {
    return 'new';
  }
}

export function writePanelStyleHint(style, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(PANEL_STYLE_STORAGE_KEY, normalizePanelStyle(style));
  } catch {
    return false;
  }
  return true;
}

export function applyPanelStyle(root, style) {
  const value = normalizePanelStyle(style);
  if (root?.dataset) root.dataset.panelStyle = value;
  return value;
}

export function shouldShowNewLookIntro({ seen = false, style = 'new', onboarding = false } = {}) {
  return seen !== true && normalizePanelStyle(style) === 'new' && onboarding !== true;
}

export async function readPanelStylePreferences(storageArea) {
  try {
    const saved = await storageArea?.get?.([PANEL_STYLE_STORAGE_KEY, NEW_LOOK_INTRO_STORAGE_KEY]) || {};
    return {
      style: normalizePanelStyle(saved[PANEL_STYLE_STORAGE_KEY]),
      introSeen: saved[NEW_LOOK_INTRO_STORAGE_KEY] === true,
    };
  } catch {
    return { style: 'new', introSeen: false };
  }
}

export async function savePanelStyle(storageArea, style, { introSeen = true } = {}) {
  const value = normalizePanelStyle(style);
  await storageArea?.set?.({ [PANEL_STYLE_STORAGE_KEY]: value, ...(introSeen ? { [NEW_LOOK_INTRO_STORAGE_KEY]: true } : {}) });
  return value;
}
