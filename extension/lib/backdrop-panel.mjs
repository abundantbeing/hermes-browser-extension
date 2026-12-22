import { BACKGROUND_ART, backgroundArtCssValue } from './background-art.mjs';
import {
  BACKDROP_STORAGE_KEY,
  backdropShowsDither,
  backdropShowsImage,
  writeBackdropOffHint,
  DITHER_STYLES,
  normalizeBackdropChoices,
  readBackdropChoices,
  resolveBackdrop,
  saveBackdropChoices,
  validateBackdropUpload,
} from './backdrop.mjs';
import { createDitherLayer } from './backdrop-dither.mjs';
import { arrowStep } from './arrow-step.mjs';

export const SHELL_DITHER_PIXEL = 3;
export const PREVIEW_DITHER_PIXEL = 2;

const UPLOAD_MESSAGES = Object.freeze({
  type: 'backdrop.upload_type_error',
  size: 'backdrop.upload_size_error',
  save: 'backdrop.upload_failed',
});

export function absoluteArtCssValue(entry, baseUrl) {
  if (!BACKGROUND_ART.includes(entry)) return '';
  try {
    return `url("${new URL(entry, baseUrl).href}")`;
  } catch {
    return backgroundArtCssValue(entry);
  }
}

export function backdropUploadErrorKey(reason) {
  return UPLOAD_MESSAGES[reason] || UPLOAD_MESSAGES.save;
}

export function applyBackdropToRoot(root, settings, { uploadUrl = '' } = {}) {
  if (!root?.dataset) return;
  root.dataset.backdrop = settings.enabled === false ? 'off' : 'on';
  root.dataset.backdropImage = backdropShowsImage(settings) ? 'on' : 'off';
  root.dataset.backdropDither = backdropShowsDither(settings) ? settings.style : 'off';
  if (settings.source === 'upload' && uploadUrl) {
    root.dataset.backdropSource = 'upload';
    root.style.setProperty('--backdrop-upload', `url("${uploadUrl}")`);
  } else {
    root.dataset.backdropSource = settings.source === 'builtin' ? 'builtin' : 'shuffle';
    root.style.removeProperty('--backdrop-upload');
  }
}

export function createBackdropController({
  doc = globalThis.document,
  storage,
  uploadStore,
  rotation,
  t = (key) => key,
  look = 'new',
  createUrl = (blob) => globalThis.URL?.createObjectURL?.(blob) || '',
  revokeUrl = (url) => globalThis.URL?.revokeObjectURL?.(url),
  createLayer = createDitherLayer,
  hintStorage = globalThis.localStorage,
} = {}) {
  const root = doc.documentElement;
  const byId = (id) => doc.getElementById(id);
  const els = {
    shellCanvas: byId('backdropDither'),
    setting: byId('backdropSetting'),
    masterGrid: byId('backdropMasterGrid'),
    previewArt: byId('backdropPreviewArt'),
    previewCanvas: byId('backdropPreviewDither'),
    imageToggle: byId('backdropImageToggle'),
    artGrid: byId('backdropArtGrid'),
    uploadCell: byId('backdropUploadCell'),
    uploadChoice: byId('backdropUploadChoice'),
    uploadThumb: byId('backdropUploadThumb'),
    uploadRemove: byId('backdropUploadRemove'),
    uploadButton: byId('backdropUploadButton'),
    uploadInput: byId('backdropUploadInput'),
    status: byId('backdropStatus'),
    ditherToggle: byId('backdropDitherToggle'),
    styleGrid: byId('backdropStyleGrid'),
    motionChoices: byId('backdropMotionChoices'),
    reducedNote: byId('backdropReducedMotionNote'),
  };
  const view = doc.defaultView || globalThis;
  const reduced = view.matchMedia?.('(prefers-reduced-motion: reduce)');
  let choices = {};
  let currentLook = look;
  let upload = null;
  let uploadUrl = '';
  let settings = resolveBackdrop({}, currentLook);
  let shellLayer = null;
  let previewLayer = null;
  const styleLayers = new Map();
  const motionLayers = new Map();
  let built = false;
  let ready = false;
  let statusKey = '';

  function resolve() {
    settings = resolveBackdrop(choices, currentLook, { hasUpload: Boolean(upload) });
    return settings;
  }

  function setUpload(record) {
    if (uploadUrl) revokeUrl(uploadUrl);
    upload = record || null;
    uploadUrl = upload ? createUrl(upload.blob) : '';
  }

  function previewArtValue() {
    if (settings.source === 'upload' && uploadUrl) return `url("${uploadUrl}")`;
    const entry = settings.source === 'builtin' ? settings.art : rotation?.current;
    return absoluteArtCssValue(entry || BACKGROUND_ART[0], doc.baseURI);
  }

  function apply() {
    resolve();
    applyBackdropToRoot(root, settings, { uploadUrl });
    writeBackdropOffHint(settings.enabled === false, hintStorage);
    if (settings.source === 'builtin') void rotation?.show?.(settings.art);
    const layerState = { style: settings.style, motion: settings.motion, enabled: backdropShowsDither(settings) };
    if (els.shellCanvas) {
      shellLayer ||= createLayer({ canvas: els.shellCanvas, root, pixel: SHELL_DITHER_PIXEL, ...layerState });
      shellLayer.update(layerState);
    }
    renderState();
    return settings;
  }

  function buildStyleGrid() {
    if (!els.styleGrid) return;
    for (const style of DITHER_STYLES) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'backdrop-style-choice';
      button.setAttribute('role', 'radio');
      button.dataset.backdropStyle = style;
      const canvas = doc.createElement('canvas');
      canvas.className = 'backdrop-style-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      const name = doc.createElement('strong');
      const hint = doc.createElement('small');
      button.append(canvas, name, hint);
      els.styleGrid.append(button);
      styleLayers.set(style, createLayer({ canvas, root, pixel: PREVIEW_DITHER_PIXEL, style, motion: settings.motion, enabled: true, watchVisibility: true }));
    }
  }

  function buildArtGrid() {
    if (!els.artGrid) return;
    const anchor = els.uploadCell || els.uploadButton || null;
    BACKGROUND_ART.forEach((entry, index) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'backdrop-art-choice';
      button.setAttribute('role', 'radio');
      button.dataset.backdropChoice = 'builtin';
      button.dataset.backdropArt = entry;
      button.dataset.backdropIndex = String(index + 1);
      const thumb = doc.createElement('span');
      thumb.className = 'backdrop-art-thumb backdrop-art-ink';
      thumb.style.setProperty('--backdrop-thumb', absoluteArtCssValue(entry, doc.baseURI));
      const number = doc.createElement('strong');
      number.textContent = String(index + 1).padStart(2, '0');
      number.setAttribute('aria-hidden', 'true');
      button.append(thumb, number);
      els.artGrid.insertBefore(button, anchor);
    });
  }

  function build() {
    if (built) return;
    built = true;
    buildArtGrid();
    buildStyleGrid();
    for (const button of els.motionChoices?.querySelectorAll('[data-backdrop-motion]') || []) {
      const canvas = button.querySelector('canvas');
      if (!canvas) continue;
      const moving = button.dataset.backdropMotion !== 'still';
      motionLayers.set(button.dataset.backdropMotion, createLayer({ canvas, root, pixel: PREVIEW_DITHER_PIXEL, style: settings.style, motion: moving, enabled: true, watchVisibility: true }));
    }
    if (els.previewCanvas) previewLayer = createLayer({ canvas: els.previewCanvas, root, pixel: PREVIEW_DITHER_PIXEL, style: settings.style, motion: settings.motion, enabled: settings.dither, watchVisibility: true });
    if (els.uploadInput) els.uploadInput.accept = 'image/png,image/jpeg,image/webp,image/gif';
    bind();
    renderText();
  }

  function renderText() {
    for (const button of els.artGrid?.querySelectorAll('[data-backdrop-art]') || []) {
      const label = t('backdrop.art_item', { n: button.dataset.backdropIndex });
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    for (const button of els.styleGrid?.querySelectorAll('[data-backdrop-style]') || []) {
      const style = button.dataset.backdropStyle;
      button.querySelector('strong').textContent = t(`backdrop.style_${style}`);
      button.querySelector('small').textContent = t(`backdrop.style_${style}_hint`);
    }
    if (els.status) els.status.textContent = statusKey ? t(statusKey) : '';
  }

  function setChecked(node, on) {
    if (!node) return;
    node.setAttribute('aria-checked', String(Boolean(on)));
    node.classList.toggle('selected', Boolean(on));
  }

  function renderState() {
    const reducedMotion = Boolean(reduced?.matches);
    for (const button of els.masterGrid?.querySelectorAll('[data-backdrop-enabled]') || []) {
      const on = (button.dataset.backdropEnabled === 'on') === (settings.enabled !== false);
      setChecked(button, on);
      button.tabIndex = on ? 0 : -1;
    }
    if (els.setting) els.setting.dataset.backdropOff = String(settings.enabled === false);
    setChecked(els.imageToggle, settings.image);
    setChecked(els.ditherToggle, settings.dither);
    for (const button of els.artGrid?.querySelectorAll('[data-backdrop-choice]') || []) {
      const source = button.dataset.backdropChoice;
      const on = source === settings.source && (source !== 'builtin' || button.dataset.backdropArt === settings.art);
      setChecked(button, on);
      button.disabled = !settings.image;
    }
    if (els.uploadButton) els.uploadButton.disabled = !settings.image;
    if (els.uploadCell) els.uploadCell.hidden = !upload;
    if (els.uploadThumb) {
      if (uploadUrl) els.uploadThumb.style.setProperty('--backdrop-thumb', `url("${uploadUrl}")`);
      else els.uploadThumb.style.removeProperty('--backdrop-thumb');
    }
    if (els.artGrid) els.artGrid.dataset.disabled = String(!settings.image);
    for (const button of els.styleGrid?.querySelectorAll('[data-backdrop-style]') || []) {
      setChecked(button, button.dataset.backdropStyle === settings.style);
      button.disabled = !settings.dither;
    }
    if (els.styleGrid) els.styleGrid.dataset.disabled = String(!settings.dither);
    for (const button of els.motionChoices?.querySelectorAll('[data-backdrop-motion]') || []) {
      const still = button.dataset.backdropMotion === 'still';
      setChecked(button, still ? (!settings.motion || reducedMotion) : (settings.motion && !reducedMotion));
      button.disabled = !settings.dither || reducedMotion;
    }
    if (els.reducedNote) els.reducedNote.hidden = !reducedMotion;
    for (const layer of styleLayers.values()) layer.update({ motion: settings.motion });
    for (const [kind, layer] of motionLayers) layer.update({ style: settings.style, motion: kind !== 'still' });
    previewLayer?.update({ style: settings.style, motion: settings.motion, enabled: Boolean(settings.dither) });
    if (els.previewArt) {
      els.previewArt.hidden = !settings.image;
      els.previewArt.dataset.source = settings.source === 'upload' && uploadUrl ? 'upload' : 'art';
      els.previewArt.style.setProperty('--backdrop-thumb', previewArtValue());
    }
  }

  function setStatus(key) {
    statusKey = key || '';
    if (els.status) els.status.textContent = statusKey ? t(statusKey) : '';
  }

  async function choose(patch) {
    const previousSource = settings.source;
    choices = normalizeBackdropChoices({ ...choices, ...patch });
    apply();
    if (patch.source === 'shuffle' && previousSource !== 'shuffle') {
      await rotation?.reshuffle?.();
      renderState();
    }
    try {
      choices = await saveBackdropChoices(storage, patch);
    } catch {
      return settings;
    }
    return settings;
  }

  async function takeUpload(file) {
    const check = validateBackdropUpload(file);
    if (!check.ok) {
      setStatus(backdropUploadErrorKey(check.reason));
      return false;
    }
    try {
      const record = await uploadStore.save(file);
      setUpload(record);
    } catch (error) {
      setStatus(backdropUploadErrorKey(error?.reason));
      return false;
    }
    setStatus('backdrop.upload_saved');
    await choose({ source: 'upload', image: true });
    return true;
  }

  async function removeUpload() {
    await uploadStore?.remove?.();
    setUpload(null);
    setStatus('backdrop.upload_removed');
    const patch = choices.source === 'upload' ? { source: 'shuffle' } : {};
    await choose(patch);
    return true;
  }

  function bind() {
    els.masterGrid?.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-backdrop-enabled]');
      if (button) void choose({ enabled: button.dataset.backdropEnabled === 'on' });
    });
    els.masterGrid?.addEventListener('keydown', (event) => {
      const step = arrowStep(event.key, doc);
      if (!step) return;
      const buttons = [...els.masterGrid.querySelectorAll('[data-backdrop-enabled]')];
      const index = buttons.indexOf(doc.activeElement);
      if (index < 0) return;
      event.preventDefault();
      const next = buttons[(index + step + buttons.length) % buttons.length];
      next.focus();
      void choose({ enabled: next.dataset.backdropEnabled === 'on' });
    });
    els.imageToggle?.addEventListener('click', () => void choose({ image: !settings.image }));
    els.ditherToggle?.addEventListener('click', () => void choose({ dither: !settings.dither }));
    els.artGrid?.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-backdrop-choice]');
      if (!button || button.disabled) return;
      const source = button.dataset.backdropChoice;
      if (source === 'builtin') void choose({ source, art: button.dataset.backdropArt });
      else void choose({ source });
    });
    els.uploadButton?.addEventListener('click', () => els.uploadInput?.click());
    els.uploadInput?.addEventListener('change', () => {
      const file = els.uploadInput.files?.[0];
      if (!file) return;
      void takeUpload(file).finally(() => { els.uploadInput.value = ''; });
    });
    els.uploadRemove?.addEventListener('click', () => void removeUpload());
    els.styleGrid?.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-backdrop-style]');
      if (button && !button.disabled) void choose({ style: button.dataset.backdropStyle });
    });
    els.motionChoices?.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-backdrop-motion]');
      if (button && !button.disabled) void choose({ motion: button.dataset.backdropMotion !== 'still' });
    });
    reduced?.addEventListener?.('change', () => renderState());
  }

  return {
    async init() {
      choices = await readBackdropChoices(storage);
      setUpload(await uploadStore?.load?.());
      build();
      ready = true;
      return apply();
    },
    setLook(next) {
      currentLook = next === 'classic' ? 'classic' : 'new';
      return ready ? apply() : resolve();
    },
    storageChanged(changes, area) {
      if (!ready || area !== 'local' || !changes?.[BACKDROP_STORAGE_KEY]) return false;
      choices = normalizeBackdropChoices(changes[BACKDROP_STORAGE_KEY].newValue);
      if (choices.source === 'upload' && !upload) {
        void Promise.resolve(uploadStore?.load?.()).then((record) => {
          setUpload(record);
          apply();
        });
      }
      apply();
      return true;
    },
    renderText,
    choose,
    takeUpload,
    removeUpload,
    get settings() { return { ...settings }; },
    get hasUpload() { return Boolean(upload); },
    get shellLayer() { return shellLayer; },
  };
}
