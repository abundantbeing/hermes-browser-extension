export const CHAT_ONLY_MODE = 'chat-only';

export function chatOnlyToggleState({ requestedMode = '', effectiveMode = '' } = {}) {
  const chosen = requestedMode === CHAT_ONLY_MODE;
  const on = chosen || effectiveMode === CHAT_ONLY_MODE;
  return { on, chosen, forced: on && !chosen };
}

export function renderChatOnlyToggle({ toggle, plus, scopeButton, contextChip, contextPreview, state, plusTitle = '', onTitle = '' } = {}) {
  const on = Boolean(state?.on);
  if (toggle) {
    toggle.setAttribute('aria-checked', String(on));
    toggle.classList.toggle('is-on', on);
  }
  if (scopeButton) scopeButton.hidden = on;
  if (on && contextChip) {
    contextChip.hidden = true;
    contextChip.setAttribute('aria-expanded', 'false');
  }
  if (on && contextPreview) contextPreview.hidden = true;
  if (plus) {
    plus.classList.toggle('chat-only-on', on);
    if (plusTitle) plus.title = on && onTitle ? `${plusTitle} · ${onTitle}` : plusTitle;
    if (on && toggle?.dataset?.stateNote) plus.setAttribute('aria-describedby', toggle.dataset.stateNote);
    else plus.removeAttribute('aria-describedby');
  }
  return on;
}
