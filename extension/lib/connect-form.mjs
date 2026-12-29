import { accountSignInLabelKey } from './hermes-account.mjs';
import { CONNECT_PLACES, CONNECT_STEPS, connectAddressProblem } from './connect-route.mjs';

export const KEY_COMMAND = 'hermes config get API_SERVER_KEY --raw';
export const WEB_COMMAND = 'hermes webapp';

const ADDRESS_PROBLEM_KEYS = Object.freeze({
  required: 'connect.address_required',
  invalid: 'connect.address_invalid',
  'https-required': 'connect.address_https',
});

export function connectView({ place = CONNECT_PLACES.LOCAL, step = '', address = '', found = null, busy = false, problem = '' } = {}) {
  const view = { statusKey: '', statusValues: {}, buttonKey: 'ui.connect.to.hermes', command: '', showKey: false, showAddress: place === CONNECT_PLACES.REMOTE, failed: false };
  if (busy) return { ...view, statusKey: problem === 'signing-in' ? 'account.status_waiting' : 'connect.searching', showKey: step === CONNECT_STEPS.KEY };
  if (place === CONNECT_PLACES.CLOUD) return { ...view, statusKey: problem === 'cloud-opened' ? 'connect.cloud_opened' : 'connect.cloud_hint' };
  if (step === CONNECT_STEPS.SIGN_IN) return { ...view, statusKey: 'connect.found_sign_in', buttonKey: accountSignInLabelKey(found?.providers || []) };
  if (step === CONNECT_STEPS.WEB) {
    return problem === 'web-signed-out'
      ? { ...view, statusKey: 'connect.web_command', command: WEB_COMMAND, failed: true }
      : { ...view, statusKey: 'connect.found_web' };
  }
  if (step === CONNECT_STEPS.KEY) {
    return { ...view, statusKey: problem === 'key-wrong' ? 'connect.key_wrong' : 'connect.key_needed', command: KEY_COMMAND, showKey: true, failed: problem === 'key-wrong' };
  }
  if (step === CONNECT_STEPS.CONNECT) return { ...view, statusKey: 'connect.found' };
  if (step === CONNECT_STEPS.ADDRESS) {
    const key = ADDRESS_PROBLEM_KEYS[problem || connectAddressProblem(address)];
    return problem ? { ...view, statusKey: key, failed: true } : { ...view, statusKey: 'connect.address_hint' };
  }
  if (step === CONNECT_STEPS.NOT_FOUND) {
    return place === CONNECT_PLACES.REMOTE
      ? { ...view, statusKey: 'connect.not_found_remote', statusValues: { address: String(address).trim() }, failed: true }
      : { ...view, statusKey: 'connect.not_found_local', command: WEB_COMMAND, failed: true };
  }
  return view;
}

export function createConnectForm({ panel, translate, onPlace, onPress, onAddress, copyText }) {
  const find = (selector) => panel.querySelector(selector);
  const places = [...panel.querySelectorAll('[data-connect-place]')];
  const parts = {
    addressField: find('#connectAddressField'),
    address: find('#connectAddressInput'),
    keyField: find('#connectKeyField'),
    key: find('#connectKeyInput'),
    commandRow: find('#connectCommand'),
    command: find('#connectCommandText'),
    copy: find('#connectCommandCopy'),
    button: find('#connectButton'),
    status: find('#connectFormStatus'),
  };

  for (const [index, button] of places.entries()) {
    button.addEventListener('click', () => onPlace(button.dataset.connectPlace));
    button.addEventListener('keydown', (event) => {
      const forward = ['ArrowRight', 'ArrowDown'].includes(event.key);
      if (!forward && !['ArrowLeft', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      const next = places[(index + (forward ? 1 : -1) + places.length) % places.length];
      onPlace(next.dataset.connectPlace);
      next.focus();
    });
  }
  parts.address.addEventListener('input', () => onAddress(parts.address.value));
  for (const input of [parts.address, parts.key]) {
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      onPress();
    });
  }
  parts.button.addEventListener('click', () => onPress());
  parts.copy.addEventListener('click', async () => {
    const copied = await copyText(parts.command.textContent);
    if (copied) parts.copy.textContent = translate('connect.copied');
  });

  function render(state) {
    const view = connectView(state);
    for (const button of places) {
      const selected = button.dataset.connectPlace === state.place;
      button.setAttribute('aria-checked', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    parts.addressField.hidden = !view.showAddress;
    parts.keyField.hidden = !view.showKey;
    parts.commandRow.hidden = !view.command;
    if (parts.command.textContent !== view.command) {
      parts.command.textContent = view.command;
      parts.copy.textContent = translate('connect.copy');
    }
    parts.button.disabled = Boolean(state.busy);
    parts.button.textContent = translate(view.buttonKey);
    parts.status.textContent = state.detail || (view.statusKey ? translate(view.statusKey, { button: translate('ui.connect.to.hermes'), ...view.statusValues }) : '');
    parts.status.classList.toggle('is-failed', Boolean(state.detail) || view.failed);
    return view;
  }

  return {
    render,
    get address() { return parts.address.value; },
    set address(value) { parts.address.value = value; },
    get key() { return parts.key.value.trim(); },
    clearKey() { parts.key.value = ''; },
    focus(target) { (target === 'key' ? parts.key : target === 'address' ? parts.address : parts.button).focus({ preventScroll: true }); },
  };
}
