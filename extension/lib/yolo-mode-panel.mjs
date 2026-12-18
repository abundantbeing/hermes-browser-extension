import { holdFocusInside } from './dialog-focus.mjs';
import { readYoloMode, writeYoloMode, yoloModeChange, yoloModeSupported } from './yolo-mode.mjs';

export function createYoloModePanel({
  root = globalThis.document,
  storageSession,
  storageEvents,
  translate = (key) => key,
} = {}) {
  const byId = (id) => root?.getElementById?.(id) || null;
  const ui = {
    setting: byId('yoloModeSetting'),
    input: byId('yoloModeInput'),
    state: byId('yoloModeState'),
    status: byId('yoloModeStatus'),
    chip: byId('yoloModeChip'),
    dialog: byId('yoloModeDialog'),
    confirm: byId('yoloModeConfirm'),
    cancel: byId('yoloModeCancel'),
    close: byId('yoloModeClose'),
  };
  if (!ui.setting || !ui.input || !ui.dialog || !ui.confirm || !yoloModeSupported(storageSession)) {
    if (ui.setting) ui.setting.hidden = true;
    if (ui.chip) ui.chip.hidden = true;
    return null;
  }

  let on = false;
  let busy = false;
  let revision = 0;
  const focusHold = holdFocusInside(root, ui.dialog, () => ui.confirm);

  function render() {
    ui.setting.hidden = false;
    ui.setting.dataset.yolo = on ? 'on' : 'off';
    ui.input.checked = on;
    ui.input.disabled = busy;
    if (ui.state) {
      ui.state.textContent = translate(on ? 'yolo.state_on' : 'yolo.state_off');
      ui.state.dataset.state = on ? 'on' : 'off';
    }
    if (ui.chip) ui.chip.hidden = !on;
    root.documentElement?.toggleAttribute?.('data-yolo-mode', on);
  }

  async function set(next) {
    busy = true;
    render();
    const seen = revision;
    try {
      const written = await writeYoloMode(storageSession, next === true);
      if (seen === revision) {
        on = written;
        revision += 1;
      }
      if (ui.status) ui.status.textContent = '';
    } catch {
      const stored = await readYoloMode(storageSession);
      if (seen === revision) on = stored;
      if (ui.status) ui.status.textContent = translate('yolo.save_error');
    } finally {
      busy = false;
      render();
    }
  }

  function openConfirm() {
    ui.dialog.hidden = false;
    ui.dialog.setAttribute('aria-hidden', 'false');
    focusHold.start();
    ui.confirm.focus?.();
  }

  function closeConfirm() {
    if (ui.dialog.hidden) return;
    focusHold.stop();
    ui.dialog.hidden = true;
    ui.dialog.setAttribute('aria-hidden', 'true');
    ui.input.focus?.();
  }

  ui.input.addEventListener('change', () => {
    if (busy) return;
    if (ui.input.checked) {
      ui.input.checked = false;
      openConfirm();
      return;
    }
    void set(false);
  });
  ui.confirm.addEventListener('click', () => {
    closeConfirm();
    void set(true);
  });
  ui.cancel?.addEventListener('click', closeConfirm);
  ui.close?.addEventListener('click', closeConfirm);
  ui.dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault?.();
    event.stopPropagation?.();
    closeConfirm();
  });
  ui.chip?.addEventListener('click', () => { void set(false); });
  storageEvents?.addListener?.((changes, area) => {
    const next = yoloModeChange(changes, area);
    if (next === null) return;
    revision += 1;
    on = next;
    render();
  });

  async function refresh() {
    const seen = revision;
    const value = await readYoloMode(storageSession);
    if (seen !== revision) return;
    on = value;
    render();
  }

  render();
  void refresh();
  return { refresh, render, isOn: () => on, turnOff: () => set(false) };
}
