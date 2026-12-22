export const PANEL_STYLES = Object.freeze(['new', 'classic']);
export const PANEL_STYLE_STORAGE_KEY = 'hermesBrowserPanelStyle';
export const NEW_LOOK_INTRO_STORAGE_KEY = 'hermesBrowserNewLookIntroSeen';
export const EXISTING_USER_STORAGE_KEYS = Object.freeze(['hermesOnboardingCompleted', 'hermesBrowserIntroSeen']);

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
    const saved = await storageArea?.get?.([PANEL_STYLE_STORAGE_KEY, NEW_LOOK_INTRO_STORAGE_KEY, ...EXISTING_USER_STORAGE_KEYS]) || {};
    return {
      style: normalizePanelStyle(saved[PANEL_STYLE_STORAGE_KEY]),
      introSeen: saved[NEW_LOOK_INTRO_STORAGE_KEY] === true,
      existingUser: EXISTING_USER_STORAGE_KEYS.some((key) => saved[key] === true),
      loaded: true,
    };
  } catch {
    return { style: 'new', introSeen: false, existingUser: false, loaded: false };
  }
}

export function newLookIntroDecision({ loaded = false, introSeen = false, existingUser = false, style = 'new', onboarding = false } = {}) {
  if (loaded !== true || introSeen === true) return 'none';
  if (existingUser !== true || onboarding === true) return 'skip';
  return shouldShowNewLookIntro({ seen: introSeen, style }) ? 'show' : 'skip';
}

const FOCUSABLE_SELECTOR = 'button, input, select, textarea, a[href], [tabindex]';

export function focusableInDialog(dialog) {
  return [...(dialog?.querySelectorAll?.(FOCUSABLE_SELECTOR) || [])].filter((item) => !item.disabled
    && item.type !== 'hidden'
    && item.getAttribute('tabindex') !== '-1'
    && !item.closest('[hidden], [inert]'));
}

export function keepFocusInDialog(event, dialog) {
  if (event?.key !== 'Tab' || !dialog) return false;
  const items = focusableInDialog(dialog);
  if (!items.length) return false;
  const first = items[0];
  const last = items[items.length - 1];
  const active = dialog.ownerDocument?.activeElement;
  const outside = !dialog.contains(active);
  if (event.shiftKey ? (active === first || outside) : (active === last || outside)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return true;
  }
  return false;
}

export async function savePanelStyle(storageArea, style, { introSeen = true } = {}) {
  const value = normalizePanelStyle(style);
  await storageArea?.set?.({ [PANEL_STYLE_STORAGE_KEY]: value, ...(introSeen ? { [NEW_LOOK_INTRO_STORAGE_KEY]: true } : {}) });
  return value;
}
