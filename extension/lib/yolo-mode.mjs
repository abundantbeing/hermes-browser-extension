export const YOLO_MODE_STORAGE_KEY = 'hermesYoloMode';
const YOLO_BADGE_COLOR = '#d51f4e';

export function yoloModeSupported(storageSession) {
  return typeof storageSession?.get === 'function'
    && typeof storageSession?.set === 'function'
    && typeof storageSession?.remove === 'function';
}

export async function readYoloMode(storageSession) {
  if (typeof storageSession?.get !== 'function') return false;
  try {
    const stored = await storageSession.get(YOLO_MODE_STORAGE_KEY);
    return stored?.[YOLO_MODE_STORAGE_KEY] === true;
  } catch {
    return false;
  }
}

export async function writeYoloMode(storageSession, on) {
  if (!yoloModeSupported(storageSession)) throw new Error('yolo_mode_unavailable');
  if (on === true) {
    await storageSession.set({ [YOLO_MODE_STORAGE_KEY]: true });
    return true;
  }
  await storageSession.remove(YOLO_MODE_STORAGE_KEY);
  return false;
}

export function yoloModeChange(changes, area) {
  if (area !== 'session' || !changes || !Object.hasOwn(changes, YOLO_MODE_STORAGE_KEY)) return null;
  return changes[YOLO_MODE_STORAGE_KEY]?.newValue === true;
}

export function yoloModeBadge(on, translate = (key) => key) {
  if (on !== true) return null;
  return Object.freeze({ text: 'YOLO', color: YOLO_BADGE_COLOR, title: translate('yolo.badge_title') });
}

export async function applyYoloToolbarBadge(action, badge, state = {}) {
  if (typeof action?.setBadgeText !== 'function') return;
  if (badge) {
    if (state.defaultTitle == null && typeof action.getTitle === 'function') state.defaultTitle = String(await action.getTitle({}) ?? '');
    await action.setBadgeBackgroundColor?.({ color: badge.color });
    await action.setTitle?.({ title: badge.title });
    await action.setBadgeText({ text: badge.text });
    return;
  }
  await action.setBadgeText({ text: '' });
  if (state.defaultTitle != null) {
    await action.setTitle?.({ title: state.defaultTitle });
    state.defaultTitle = null;
  }
}

export function serialYoloBadgeSync(sync) {
  let chain = Promise.resolve();
  return () => {
    const run = chain.then(() => sync());
    chain = run.catch(() => {});
    return run;
  };
}
