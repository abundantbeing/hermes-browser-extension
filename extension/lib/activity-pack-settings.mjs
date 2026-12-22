import {
  ACTIVITY_PACKS,
  ACTIVITY_PACK_STORAGE_KEY,
  ACTIVITY_SHOWCASE,
  ACTIVITY_STYLES,
  ACTIVITY_STYLE_STORAGE_KEY,
  normalizeActivityPack,
  normalizeActivityStyle,
  readActivityDisplay,
  resolveActivityDisplay,
  saveActivityDisplay,
} from './activity-packs.mjs';
import { applyActivityDisplayToRoot, createActivityIcon, refreshActivityIcons } from './activity-icon.mjs';
import { CLASSIC_THINKING_FACES } from './thinking-faces.mjs';
import { THINKING_PHRASE_KEYS } from './thinking-phrases.mjs';
import { arrowStep } from './arrow-step.mjs';

const FACE_STEP_MS = 1200;

export function activityPackLabelKey(pack) {
  return `activity.pack.${normalizeActivityPack(pack)}`;
}

export function activityPackHintKey(pack) {
  return `activity.pack.${normalizeActivityPack(pack)}_hint`;
}

export function activityStyleLabelKey(style) {
  return `activity.style.${normalizeActivityStyle(style)}`;
}

export function activityStyleHintKey(style) {
  return `activity.style.${normalizeActivityStyle(style)}_hint`;
}

function showcaseIcons(doc, pack) {
  return ACTIVITY_SHOWCASE.map((kind) => createActivityIcon(doc, { kind, pack, size: 22, fixedPack: true })).filter(Boolean);
}

function choiceCard(doc, { attribute, id }) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'activity-pack-choice';
  button.setAttribute('role', 'radio');
  button.dataset[attribute] = id;
  const preview = doc.createElement('span');
  preview.className = 'activity-pack-preview';
  preview.setAttribute('aria-hidden', 'true');
  const name = doc.createElement('strong');
  const hint = doc.createElement('small');
  button.append(preview, name, hint);
  return button;
}

function radioKeys(container, selector, choose, read) {
  container.addEventListener('click', (event) => {
    const button = event.target.closest?.(selector);
    if (button) void choose(read(button));
  });
  container.addEventListener('keydown', (event) => {
    const step = arrowStep(event.key, container.ownerDocument);
    if (!step) return;
    const buttons = [...container.querySelectorAll(selector)];
    const index = buttons.indexOf(container.ownerDocument.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const next = buttons[(index + step + buttons.length) % buttons.length];
    next.focus();
    void choose(read(next));
  });
}

export function createActivityPackPicker({
  doc = globalThis.document, container, styleContainer = null, packSection = null, storage,
  t = (key) => key, onChange = () => {},
} = {}) {
  const root = doc.documentElement;
  const view = doc.defaultView || globalThis;
  let display = resolveActivityDisplay({ style: root?.dataset?.activityStyle, pack: root?.dataset?.activityPack });
  let built = false;
  let faceStep = 0;
  let faceTimer = 0;
  let faceObserver = null;

  function packCard(id) {
    const button = choiceCard(doc, { attribute: 'activityPackChoice', id });
    button.querySelector('.activity-pack-preview').append(...showcaseIcons(doc, id));
    return button;
  }

  function styleCard(id) {
    const button = choiceCard(doc, { attribute: 'activityStyleChoice', id });
    const preview = button.querySelector('.activity-pack-preview');
    const bubble = doc.createElement('span');
    bubble.className = 'activity-style-bubble';
    bubble.dataset.stylePreview = id;
    if (id === 'kaomoji') {
      const face = doc.createElement('span');
      face.className = 'activity-pack-face';
      face.textContent = CLASSIC_THINKING_FACES[0];
      bubble.append(face);
    } else {
      bubble.append(...showcaseIcons(doc, display.pack).slice(0, 1));
    }
    const phrase = doc.createElement('span');
    phrase.className = 'activity-style-phrase';
    bubble.append(phrase);
    preview.append(bubble);
    return button;
  }

  function renderText() {
    for (const button of container?.querySelectorAll('[data-activity-pack-choice]') || []) {
      const id = button.dataset.activityPackChoice;
      button.querySelector('strong').textContent = t(activityPackLabelKey(id));
      button.querySelector('small').textContent = t(activityPackHintKey(id));
    }
    for (const button of styleContainer?.querySelectorAll('[data-activity-style-choice]') || []) {
      const id = button.dataset.activityStyleChoice;
      button.querySelector('strong').textContent = t(activityStyleLabelKey(id));
      button.querySelector('small').textContent = t(activityStyleHintKey(id));
      button.querySelector('.activity-style-phrase').textContent = t(THINKING_PHRASE_KEYS[0]);
    }
  }

  function markRadios(scope, attribute, selected) {
    for (const button of scope?.querySelectorAll(`[data-${attribute}]`) || []) {
      const on = button.getAttribute(`data-${attribute}`) === selected;
      button.setAttribute('aria-checked', String(on));
      button.classList.toggle('selected', on);
      button.tabIndex = on ? 0 : -1;
    }
  }

  function renderState() {
    markRadios(container, 'activity-pack-choice', display.pack);
    markRadios(styleContainer, 'activity-style-choice', display.style);
    const packsPreview = styleContainer?.querySelector('[data-style-preview="packs"]');
    const lead = packsPreview?.querySelector(':scope > .activity-icon');
    if (lead && lead.dataset.pack !== display.pack) lead.replaceWith(...showcaseIcons(doc, display.pack).slice(0, 1));
    const section = packSection || container;
    if (section) section.hidden = false;
  }

  function startFaces() {
    if (faceTimer || view.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    faceTimer = view.setInterval(tickFaces, FACE_STEP_MS);
  }

  function stopFaces() {
    if (faceTimer) view.clearInterval(faceTimer);
    faceTimer = 0;
  }

  function tickFaces() {
    const host = styleContainer || container;
    if (!host?.isConnected || host.closest('[hidden]')) {
      if (faceObserver) stopFaces();
      return;
    }
    if (doc.hidden) return;
    faceStep += 1;
    for (const face of host.querySelectorAll('.activity-pack-face')) {
      face.textContent = CLASSIC_THINKING_FACES[faceStep % CLASSIC_THINKING_FACES.length];
    }
  }

  function build() {
    if (built) return;
    built = true;
    if (styleContainer) {
      styleContainer.replaceChildren(...ACTIVITY_STYLES.map(styleCard));
      radioKeys(styleContainer, '[data-activity-style-choice]', (id) => update({ style: id }), (button) => button.dataset.activityStyleChoice);
    }
    if (container) {
      container.replaceChildren(...ACTIVITY_PACKS.map(packCard));
      radioKeys(container, '[data-activity-pack-choice]', (id) => update({ pack: id }), (button) => button.dataset.activityPackChoice);
    }
    renderText();
    const host = styleContainer || container;
    if (host && typeof view.IntersectionObserver === 'function') {
      faceObserver = new view.IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) startFaces();
        else stopFaces();
      });
      faceObserver.observe(host);
    } else {
      startFaces();
    }
  }

  function apply(next) {
    display = applyActivityDisplayToRoot(root, next);
    refreshActivityIcons(doc, display.pack);
    renderState();
    return display;
  }

  async function update(partial = {}) {
    const next = resolveActivityDisplay({ ...display, ...partial });
    const changed = next.style !== display.style || next.pack !== display.pack;
    apply(next);
    if (changed) onChange(display);
    try {
      await saveActivityDisplay(storage, display);
    } catch {
      return display;
    }
    return display;
  }

  return {
    async init() {
      build();
      return apply(await readActivityDisplay(storage));
    },
    storageChanged(changes, area) {
      if (area !== 'local') return false;
      const style = changes?.[ACTIVITY_STYLE_STORAGE_KEY];
      const pack = changes?.[ACTIVITY_PACK_STORAGE_KEY];
      if (!style && !pack) return false;
      apply({
        style: style ? style.newValue : display.style,
        pack: pack ? pack.newValue : display.pack,
      });
      return true;
    },
    choose: (pack) => update({ pack }),
    chooseStyle: (style) => update({ style }),
    renderText,
    stop() {
      faceObserver?.disconnect();
      faceObserver = null;
      stopFaces();
    },
    get pack() { return display.pack; },
    get style() { return display.style; },
  };
}
