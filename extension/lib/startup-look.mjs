export const LOADING_STYLES = Object.freeze(['logo', 'wing']);
export const LOADING_STYLE_STORAGE_KEY = 'hermesBrowserLoadingStyle';
export const DEFAULT_LOADING_STYLE = 'logo';

const DONE_STATUSES = new Set(['ready', 'legacy', 'fallback', 'observed', 'skipped']);
const FAILED_STATUSES = new Set(['error', 'unreachable', 'unconfigured', 'blocked']);
const TRAIL_LAYERS = 3;

export function normalizeLoadingStyle(value) {
  return LOADING_STYLES.includes(value) ? value : DEFAULT_LOADING_STYLE;
}

export function readLoadingStyleHint(storage = globalThis.localStorage) {
  try {
    return normalizeLoadingStyle(storage?.getItem?.(LOADING_STYLE_STORAGE_KEY));
  } catch {
    return DEFAULT_LOADING_STYLE;
  }
}

export function writeLoadingStyleHint(style, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(LOADING_STYLE_STORAGE_KEY, normalizeLoadingStyle(style));
  } catch {
    return false;
  }
  return true;
}

export function applyLoadingStyle(root, style) {
  const value = normalizeLoadingStyle(style);
  if (root?.dataset) root.dataset.loadingStyle = value;
  return value;
}

export async function readLoadingStyle(storageArea) {
  try {
    const saved = await storageArea?.get?.([LOADING_STYLE_STORAGE_KEY]) || {};
    return { style: normalizeLoadingStyle(saved[LOADING_STYLE_STORAGE_KEY]), loaded: true };
  } catch {
    return { style: DEFAULT_LOADING_STYLE, loaded: false };
  }
}

export async function saveLoadingStyle(storageArea, style) {
  const value = normalizeLoadingStyle(style);
  await storageArea?.set?.({ [LOADING_STYLE_STORAGE_KEY]: value });
  return value;
}

export function startupStepRows(view, translate = (text) => text) {
  const steps = Array.isArray(view?.steps) ? view.steps : [];
  const ready = Boolean(view?.ready);
  const settled = ready || view?.phase === 'setup-needed' || view?.phase === 'error' || Boolean(view?.errored);
  let activeSeen = false;
  return steps.map((step) => {
    let state = 'pending';
    if (ready || DONE_STATUSES.has(step.status)) state = 'done';
    else if (FAILED_STATUSES.has(step.status)) state = 'failed';
    else if (!settled && !activeSeen && (step.status === 'active' || step.status === 'pending')) {
      state = 'active';
      activeSeen = true;
    }
    return { key: step.key, label: translate(step.label || step.key || ''), state };
  });
}

export function renderStartupRail(list, view, translate) {
  if (!list) return [];
  const rows = startupStepRows(view, translate);
  const doc = list.ownerDocument;
  const items = [...list.children];
  rows.forEach((row, index) => {
    let item = items[index];
    if (!item || item.dataset.key !== row.key) {
      item = doc.createElement('li');
      item.className = 'startup-rail-step';
      item.dataset.key = row.key;
      const mark = doc.createElement('span');
      mark.className = 'startup-rail-mark';
      const name = doc.createElement('span');
      name.className = 'startup-rail-label';
      item.append(mark, name);
      if (items[index]) items[index].replaceWith(item);
      else list.append(item);
    }
    item.dataset.state = row.state;
    const name = item.querySelector('.startup-rail-label');
    if (name.textContent !== row.label) name.textContent = row.label;
  });
  for (const extra of [...list.children].slice(rows.length)) extra.remove();
  return rows;
}

export function createStartupWing(doc) {
  const wing = doc.createElement('span');
  wing.className = 'startup-wing';
  wing.setAttribute('aria-hidden', 'true');
  for (let index = TRAIL_LAYERS; index >= 1; index -= 1) {
    const trail = doc.createElement('span');
    trail.className = 'startup-wing-trail';
    trail.style.setProperty('--trail', String(index));
    wing.append(trail);
  }
  const mark = doc.createElement('span');
  mark.className = 'startup-wing-mark';
  wing.append(mark);
  return wing;
}

export function createLoadingStyleControl({ grid, root, storageArea, storage = globalThis.localStorage } = {}) {
  let current = applyLoadingStyle(root, readLoadingStyleHint(storage));
  const render = () => {
    for (const button of grid?.querySelectorAll?.('[data-loading-style-choice]') || []) {
      const selected = button.dataset.loadingStyleChoice === current;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-checked', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
  };
  const set = async (style, { persist = true } = {}) => {
    current = applyLoadingStyle(root, style);
    writeLoadingStyleHint(current, storage);
    render();
    if (persist) {
      try { await saveLoadingStyle(storageArea, current); } catch { return current; }
    }
    return current;
  };
  grid?.addEventListener?.('click', (event) => {
    const button = event.target?.closest?.('[data-loading-style-choice]');
    if (button) void set(button.dataset.loadingStyleChoice);
  });
  grid?.addEventListener?.('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const index = LOADING_STYLES.indexOf(current);
    const next = LOADING_STYLES[(index + (forward ? 1 : LOADING_STYLES.length - 1)) % LOADING_STYLES.length];
    void set(next).then(() => grid.querySelector(`[data-loading-style-choice="${next}"]`)?.focus?.());
  });
  render();
  return {
    get style() { return current; },
    render,
    set,
    async load() {
      const saved = await readLoadingStyle(storageArea);
      if (saved.loaded) await set(saved.style, { persist: false });
      return current;
    },
    adopt(changes) {
      const change = changes?.[LOADING_STYLE_STORAGE_KEY];
      if (change) void set(change.newValue, { persist: false });
    },
  };
}
