import { makeOutsideInert } from './modal-layer.mjs';
import { keepFocusInDialog } from './panel-style.mjs';

let dialogCount = 0;

export function createSessionDeleteDialog({ container, t = (key) => key, deleteSession = null } = {}) {
  const doc = container.ownerDocument;
  let current = null;

  function element(tag, className, text = '') {
    const node = doc.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function close(deleted = false) {
    if (!current) return;
    const { node, restore, onClose } = current;
    current = null;
    restore();
    node.remove();
    onClose?.(deleted);
  }

  async function confirm(state, session) {
    if (state.busy) return;
    state.busy = true;
    state.error.hidden = true;
    state.confirm.setAttribute('aria-disabled', 'true');
    state.cancel.setAttribute('aria-disabled', 'true');
    state.confirm.textContent = t('history.delete_busy');
    let result;
    try {
      result = await deleteSession(session);
    } catch {
      result = null;
    }
    if (current !== state) return;
    if (result?.ok) {
      close(true);
      return;
    }
    state.busy = false;
    state.confirm.removeAttribute('aria-disabled');
    state.cancel.removeAttribute('aria-disabled');
    state.confirm.textContent = t('history.delete');
    state.error.textContent = result?.message || t('history.change_failed');
    state.error.hidden = false;
    state.confirm.focus();
  }

  function open(session, { title = '', onClose = null } = {}) {
    current?.restore();
    current?.node.remove();
    dialogCount += 1;
    const node = element('div', 'history-confirm');
    const card = element('div', 'history-confirm-card');
    const heading = element('h2', 'history-confirm-title', t('history.delete_title'));
    const body = element('p', 'history-confirm-body', t('history.delete_body', { title }));
    const error = element('p', 'history-confirm-error');
    const actions = element('div', 'history-confirm-actions');
    const cancel = element('button', 'history-confirm-cancel', t('history.cancel'));
    const accept = element('button', 'history-confirm-delete', t('history.delete'));
    cancel.type = 'button';
    accept.type = 'button';
    error.hidden = true;
    error.setAttribute('role', 'alert');
    heading.id = `historyDeleteTitle${dialogCount}`;
    body.id = `historyDeleteBody${dialogCount}`;
    card.setAttribute('role', 'alertdialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', heading.id);
    card.setAttribute('aria-describedby', body.id);
    actions.append(cancel, accept);
    card.append(heading, body, error, actions);
    node.append(card);
    const state = { node, onClose, cancel, confirm: accept, error, busy: false, restore: () => {} };
    cancel.addEventListener('click', () => { if (!state.busy) close(); });
    accept.addEventListener('click', () => { void confirm(state, session); });
    node.addEventListener('pointerdown', (event) => { if (event.target === node && !state.busy) close(); });
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!state.busy) close();
        return;
      }
      if (event.key === 'Tab') {
        keepFocusInDialog(event, card);
        event.stopPropagation();
      }
    });
    container.append(node);
    state.restore = makeOutsideInert(node);
    current = state;
    cancel.focus();
  }

  return { open, close: () => { if (current) current.onClose = null; close(); }, get isOpen() { return Boolean(current); } };
}
