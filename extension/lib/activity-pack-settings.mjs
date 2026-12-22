import {
  ACTIVITY_PACKS,
  ACTIVITY_PACK_STORAGE_KEY,
  ACTIVITY_SHOWCASE,
  normalizeActivityPack,
  readActivityPack,
  saveActivityPack,
} from './activity-packs.mjs';
import { applyActivityPackToRoot, createActivityIcon, refreshActivityIcons } from './activity-icon.mjs';
import { CLASSIC_THINKING_FACES } from './thinking-faces.mjs';

const FACE_STEP_MS = 1200;

export function activityPackLabelKey(pack) {
  return `activity.pack.${normalizeActivityPack(pack)}`;
}

export function activityPackHintKey(pack) {
  return `activity.pack.${normalizeActivityPack(pack)}_hint`;
}

export function createActivityPackPicker({ doc = globalThis.document, container, storage, t = (key) => key, onChange = () => {} } = {}) {
  const root = doc.documentElement;
  const view = doc.defaultView || globalThis;
  let pack = normalizeActivityPack(root?.dataset?.activityPack);
  let built = false;
  let faceStep = 0;
  let faceTimer = 0;

  function cardFor(id) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'activity-pack-choice';
    button.setAttribute('role', 'radio');
    button.dataset.activityPackChoice = id;
    const preview = doc.createElement('span');
    preview.className = 'activity-pack-preview';
    preview.setAttribute('aria-hidden', 'true');
    if (id === 'faces') {
      const face = doc.createElement('span');
      face.className = 'activity-pack-face';
      face.textContent = CLASSIC_THINKING_FACES[0];
      preview.append(face);
    } else {
      for (const kind of ACTIVITY_SHOWCASE) {
        preview.append(createActivityIcon(doc, { kind, pack: id, size: 22, fixedPack: true }));
      }
    }
    const name = doc.createElement('strong');
    const hint = doc.createElement('small');
    button.append(preview, name, hint);
    return button;
  }

  function renderText() {
    if (!container) return;
    for (const button of container.querySelectorAll('[data-activity-pack-choice]')) {
      const id = button.dataset.activityPackChoice;
      button.querySelector('strong').textContent = t(activityPackLabelKey(id));
      button.querySelector('small').textContent = t(activityPackHintKey(id));
    }
  }

  function renderState() {
    if (!container) return;
    for (const button of container.querySelectorAll('[data-activity-pack-choice]')) {
      const on = button.dataset.activityPackChoice === pack;
      button.setAttribute('aria-checked', String(on));
      button.classList.toggle('selected', on);
      button.tabIndex = on ? 0 : -1;
    }
  }

  function tickFaces() {
    if (doc.hidden || !container?.isConnected || container.closest('[hidden]')) return;
    faceStep += 1;
    for (const face of container.querySelectorAll('.activity-pack-face')) {
      face.textContent = CLASSIC_THINKING_FACES[faceStep % CLASSIC_THINKING_FACES.length];
    }
  }

  function build() {
    if (built || !container) return;
    built = true;
    container.replaceChildren(...ACTIVITY_PACKS.map(cardFor));
    container.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-activity-pack-choice]');
      if (button) void choose(button.dataset.activityPackChoice);
    });
    container.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
      const buttons = [...container.querySelectorAll('[data-activity-pack-choice]')];
      const index = buttons.indexOf(doc.activeElement);
      if (index < 0) return;
      event.preventDefault();
      const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      const next = buttons[(index + step + buttons.length) % buttons.length];
      next.focus();
      void choose(next.dataset.activityPackChoice);
    });
    renderText();
    if (!view.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      faceTimer = view.setInterval(tickFaces, FACE_STEP_MS);
    }
  }

  function apply(next) {
    pack = applyActivityPackToRoot(root, next);
    refreshActivityIcons(doc, pack);
    renderState();
    return pack;
  }

  async function choose(next) {
    const resolved = normalizeActivityPack(next);
    const changed = resolved !== pack;
    apply(resolved);
    if (changed) onChange(resolved);
    try {
      await saveActivityPack(storage, resolved);
    } catch {
      return pack;
    }
    return pack;
  }

  return {
    async init() {
      build();
      return apply(await readActivityPack(storage));
    },
    storageChanged(changes, area) {
      if (area !== 'local' || !changes?.[ACTIVITY_PACK_STORAGE_KEY]) return false;
      apply(changes[ACTIVITY_PACK_STORAGE_KEY].newValue);
      return true;
    },
    choose,
    renderText,
    stop() {
      if (faceTimer) view.clearInterval(faceTimer);
      faceTimer = 0;
    },
    get pack() { return pack; },
  };
}
