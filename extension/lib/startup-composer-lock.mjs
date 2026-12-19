export function startupComposerLocked(view) {
  return Boolean(view?.visible);
}

export function applyStartupComposerLock({ composer = null, input = null, controls = [] } = {}, locked = true) {
  const on = Boolean(locked);
  composer?.classList?.toggle('startup-blocked', on);
  if (on) composer?.setAttribute?.('aria-busy', 'true');
  else composer?.removeAttribute?.('aria-busy');
  if (input) input.disabled = on;
  if (on) for (const control of controls) if (control) control.disabled = true;
  return on;
}
