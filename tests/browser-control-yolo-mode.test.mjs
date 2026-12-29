import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BROWSER_CONTROL_RISKS,
  YOLO_MODE_ALLOWED_APPROVALS,
  applyYoloMode,
  classifyBrowserControlAction,
  yoloModeCandidate,
  yoloPressStillOrdinary,
} from '../extension/lib/browser-control-safety.mjs';

const ORDINARY = Object.freeze([
  { action: 'browser_click', target: { role: 'button', name: 'Search' }, reason: 'page-changing-action' },
  { action: 'browser_type', arguments: { text: 'ordinary words' }, target: { role: 'textbox', name: 'Search' }, reason: 'page-changing-action' },
  { action: 'browser_type', arguments: { text: 'ordinary words' }, target: { role: 'textbox' }, reason: 'unlabelled-target' },
  { action: 'browser_fill', arguments: { value: 'Copenhagen' }, target: { role: 'textbox', name: 'City' }, reason: 'page-changing-action' },
  { action: 'browser_fill', arguments: { value: 'Copenhagen' }, target: { role: 'textbox' }, reason: 'unlabelled-target' },
  { action: 'browser_select', arguments: { value: 'blue' }, target: { role: 'combobox', name: 'Colour' }, reason: 'page-changing-action' },
  { action: 'browser_select', arguments: { value: 'blue' }, target: { role: 'combobox' }, reason: 'unlabelled-target' },
  { action: 'browser_navigate', arguments: { url: 'https://example.test/next' }, reason: 'page-changing-action' },
  { action: 'browser_tab_create', arguments: { url: 'https://example.test/new' }, reason: 'page-changing-action' },
  { action: 'browser_tab_group', arguments: { tab_ids: [7, 8] }, reason: 'page-changing-action' },
  { action: 'browser_tab_ungroup', arguments: { tab_ids: [7, 8] }, reason: 'page-changing-action' },
  { action: 'browser_drag', target: { role: 'slider', name: 'Volume' }, reason: 'drag-action' },
]);

const PROTECTED_APPROVALS = Object.freeze([
  { action: 'browser_click', arguments: { x: 20, y: 30 }, reason: 'coordinate-click' },
  { action: 'browser_click', target: { role: 'button' }, reason: 'unlabelled-target' },
  { action: 'browser_click', target: { role: 'button', name: 'Submit order' }, reason: 'consequential-action' },
  { action: 'browser_click', target: { role: 'button', name: 'Delete account' }, reason: 'consequential-action' },
  { action: 'browser_press', arguments: { key: 'Enter' }, focused: { role: 'textbox', name: 'Search' }, reason: 'submission-key' },
  { action: 'browser_press', arguments: { key: 'v', modifiers: ['Control'] }, focused: { role: 'textbox', name: 'Notes' }, reason: 'clipboard-paste' },
  { action: 'browser_press', arguments: { key: 'a' }, reason: 'unknown-focus' },
  { action: 'browser_press', arguments: { key: ' ' }, reason: 'activation-key' },
  { action: 'browser_press', arguments: { key: 'a' }, focused: { role: 'generic', name: 'Canvas' }, reason: 'opaque-focus' },
  { action: 'browser_press', arguments: { key: 'a' }, focused: { role: 'textbox', name: 'Card', inFrame: true }, reason: 'framed-focus' },
  { action: 'browser_press', arguments: { key: ' ' }, focused: { role: 'button', name: 'Next' }, reason: 'page-changing-action' },
  { action: 'browser_press', arguments: { key: ' ' }, focused: { role: 'button' }, reason: 'unlabelled-target' },
  { action: 'browser_tab_activate', arguments: { tab_id: 7 }, reason: 'tab-activate' },
  { action: 'browser_tab_close', arguments: { tab_id: 7 }, reason: 'tab-close' },
  { action: 'browser_dialog', arguments: { message: 'Leave this page?' }, reason: 'dialog-action' },
  { action: 'browser_dialog', arguments: { message: 'Delete this file permanently?' }, reason: 'dialog-consequence' },
  { action: 'browser_console', reason: 'console-metadata' },
  { action: 'browser_network_requests', reason: 'network-metadata' },
  { action: 'browser_response_body', arguments: { request_id: 'r1' }, reason: 'response-body' },
  { action: 'browser_pdf', reason: 'pdf-generation' },
  { action: 'browser_upload', arguments: { artifact_id: 'a1' }, reason: 'file-upload' },
  { action: 'browser_evaluate', arguments: { code: '1+1' }, developerMode: true, reason: 'evaluate-code' },
  { action: 'browser_cdp', arguments: { method: 'Page.reload' }, developerMode: true, reason: 'cdp-command' },
  {
    action: 'browser_navigate',
    arguments: { url: 'https://other.test/' },
    currentUrl: 'https://example.test/form',
    hasUnsavedContent: true,
    reason: 'cross-origin-unsaved-content',
  },
]);

const BLOCKED = Object.freeze([
  { action: 'browser_type', arguments: { text: 'hunter2' }, target: { role: 'textbox', name: 'Password', inputType: 'password' }, reason: 'sensitive-credential-field' },
  { action: 'browser_type', arguments: { text: '4111' }, target: { role: 'textbox', name: 'Card number' }, reason: 'sensitive-payment-field' },
  { action: 'browser_fill', arguments: { value: '123456' }, target: { role: 'textbox', name: 'Verification code' }, reason: 'sensitive-mfa-field' },
  { action: 'browser_type', arguments: { text: 'x' }, target: { role: 'textbox', name: 'Notes', sensitive: true }, reason: 'sensitive-field' },
  { action: 'browser_type', arguments: { text: 'sk-abcdefghijklmnopqrstuvwxyz123456' }, target: { role: 'textbox', name: 'Notes' }, reason: 'secret-text' },
  { action: 'browser_navigate', arguments: { url: 'chrome://settings/' }, reason: 'restricted_url' },
  { action: 'browser_click', target: { role: 'button', name: 'Search' }, currentUrl: 'chrome://settings/', reason: 'restricted_current_page' },
  { action: 'browser_evaluate', arguments: { code: '1+1' }, reason: 'developer-mode-required' },
  { action: 'browser_teleport', reason: 'unsupported-action' },
]);

function classify(fixture) {
  const input = { ...fixture };
  delete input.reason;
  return classifyBrowserControlAction(input);
}

test('YOLO distinguishes Serbian payment forms from English words starting with plati', () => {
  for (const name of ['Platinum', 'Plating']) {
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), true, name);
  }
  for (const name of [
    'Platiti', 'Platim', 'Platimo', 'Platiš', 'Platis',
    'Platiću', 'Platicu', 'Platićemo', 'Platicemo', 'Platićete', 'Platićeš', 'Platiće',
  ]) {
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), false, name);
  }
});

test('YOLO keeps approval for common Serbian consequential labels in either script', () => {
  const verbs = [
    'Plati', 'Kupi', 'Pošalji', 'Obriši', 'Potvrdi', 'Naruči', 'Posalji', 'Obrisi', 'Naruci',
    'Izbriši', 'Izbrisi', 'Poruči', 'Poruci', 'Otkaži', 'Otkazi', 'Prijavi', 'Podeli', 'Podijeli', 'Uplati',
    'Prihvati', 'Rezerviši', 'Rezervisi', 'Ukloni', 'Odjavi',
    'Прихвати', 'Резервиши', 'Уклони', 'Одјави',
    'Плати', 'Купи', 'Пошаљи', 'Обриши', 'Потврди', 'Наручи', 'Избриши', 'Поручи', 'Откажи',
    'Пријави', 'Подели', 'Подијели', 'Уплати',
  ];
  const labels = verbs.flatMap(verb => [verb, verb + (verb.endsWith('и') ? 'те' : 'te')]);
  for (const name of labels) {
    for (const fixture of [
      { action: 'browser_click', target: { role: 'button', name } },
      { action: 'browser_type', target: { role: 'textbox', name }, arguments: { text: 'blue' } },
      { action: 'browser_fill', target: { role: 'textbox', name }, arguments: { value: 'blue' } },
      { action: 'browser_select', target: { role: 'combobox', name }, arguments: { value: 'blue' } },
    ]) {
      assert.equal(yolo(fixture, true).risk, BROWSER_CONTROL_RISKS.APPROVAL, `${fixture.action}: ${name}`);
    }
    assert.equal(yoloPressStillOrdinary({ role: 'button', name }), false, name);
  }
});

test('YOLO keeps approval for decomposed Serbian diacritics', () => {
  const name = 'Pošaljite poruku'.normalize('NFD');
  const target = { role: 'button', name };
  assert.equal(yolo({ action: 'browser_click', target }, true).risk, BROWSER_CONTROL_RISKS.APPROVAL);
  assert.equal(yoloPressStillOrdinary(target), false);
});

test('YOLO distinguishes ordinary Serbian selection from an ambiguous Cyrillic click', () => {
  for (const name of ['Изаберите подврсту непокретности', 'Izaberite podvrstu nepokretnosti']) {
    const select = { action: 'browser_select', target: { role: 'combobox', name }, arguments: { value: 'blue' } };
    assert.equal(yolo(select, true).risk, BROWSER_CONTROL_RISKS.SAFE);
    const target = { role: 'button', name };
    const click = { action: 'browser_click', target };
    const live = { target: { ...target, name: 'Plati' } };
    assert.equal(applyYoloMode(classify(click), { ...click, live, enabled: true }).risk, BROWSER_CONTROL_RISKS.APPROVAL);
  }
  const button = { role: 'button', name: 'Изаберите подврсту непокретности' };
  assert.equal(yolo({ action: 'browser_click', target: button }, true).risk, BROWSER_CONTROL_RISKS.APPROVAL);
});

function yolo(fixture, enabled) {
  return applyYoloMode(classify(fixture), {
    action: fixture.action,
    target: fixture.target,
    live: { target: fixture.target },
    enabled,
  });
}

test('YOLO mode skips the approval card for every ordinary page action on the allow-list', () => {
  for (const fixture of ORDINARY) {
    const before = classify(fixture);
    assert.deepEqual(before, { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: fixture.reason }, `${fixture.action} ${fixture.reason}`);
    assert.deepEqual(yolo(fixture, true), { risk: BROWSER_CONTROL_RISKS.SAFE, reason: 'yolo-mode' }, `${fixture.action} ${fixture.reason}`);
  }
});

test('YOLO mode off, or anything but a literal true, leaves every approval in place', () => {
  for (const enabled of [false, undefined, null, 'true', 1, {}, []]) {
    for (const fixture of ORDINARY) {
      assert.deepEqual(yolo(fixture, enabled), classify(fixture), `${fixture.action} with ${JSON.stringify(enabled)}`);
    }
  }
});

test('YOLO mode still asks for every protected approval', () => {
  for (const fixture of PROTECTED_APPROVALS) {
    const before = classify(fixture);
    assert.deepEqual(before.risk, BROWSER_CONTROL_RISKS.APPROVAL, `${fixture.action} ${fixture.reason}`);
    assert.equal(before.reason, fixture.reason, `${fixture.action} ${fixture.reason}`);
    assert.deepEqual(yolo(fixture, true), before, `${fixture.action} ${fixture.reason}`);
  }
});

test('YOLO mode never lifts a block', () => {
  for (const fixture of BLOCKED) {
    const before = classify(fixture);
    assert.equal(before.risk, BROWSER_CONTROL_RISKS.BLOCKED, `${fixture.action} ${fixture.reason}`);
    assert.equal(before.reason, fixture.reason, `${fixture.action} ${fixture.reason}`);
    assert.deepEqual(yolo(fixture, true), before, `${fixture.action} ${fixture.reason}`);
  }
});

test('YOLO mode keeps asking when the target looks sensitive or consequential even if the classifier only saw an ordinary step', () => {
  const sensitiveTargets = [
    { role: 'textbox', autocomplete: 'cc-number' },
    { role: 'textbox', autocomplete: 'one-time-code' },
    { role: 'textbox', autocomplete: 'new-password' },
    { role: 'textbox', name: 'Send a message' },
    { role: 'combobox', name: 'Payment plan', sensitive: true },
  ];
  for (const target of sensitiveTargets) {
    const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'unlabelled-target' };
    assert.deepEqual(applyYoloMode(policy, { action: 'browser_type', target, live: { target }, enabled: true }), policy, JSON.stringify(target));
  }
  const drag = classifyBrowserControlAction({ action: 'browser_drag', target: { role: 'button', name: 'Delete' } });
  assert.deepEqual(applyYoloMode(drag, {
    action: 'browser_drag',
    target: { role: 'button', name: 'Delete' },
    live: { target: { role: 'button', name: 'Delete' } },
    enabled: true,
  }), drag);
  const dropOnTrash = classifyBrowserControlAction({ action: 'browser_drag', target: { role: 'listitem', name: 'Report' } });
  assert.deepEqual(applyYoloMode(dropOnTrash, {
    action: 'browser_drag',
    target: { role: 'listitem', name: 'Report' },
    destination: { role: 'button', name: 'Remove' },
    live: { target: { role: 'listitem', name: 'Report' }, destination: { role: 'button', name: 'Remove' } },
    enabled: true,
  }), dropOnTrash);
});

test('YOLO mode allow-list names only ordinary actions and reasons', () => {
  assert.deepEqual(Object.fromEntries([...YOLO_MODE_ALLOWED_APPROVALS].map(([action, reasons]) => [action, [...reasons].sort()])), {
    browser_click: ['page-changing-action'],
    browser_type: ['page-changing-action', 'unlabelled-target'],
    browser_fill: ['page-changing-action', 'unlabelled-target'],
    browser_select: ['page-changing-action', 'unlabelled-target'],
    browser_navigate: ['page-changing-action'],
    browser_tab_create: ['page-changing-action'],
    browser_tab_group: ['page-changing-action'],
    browser_tab_ungroup: ['page-changing-action'],
    browser_drag: ['drag-action'],
  });
  for (const action of ['constructor', '__proto__', 'toString', 'browser_press', 'browser_tab_activate']) {
    const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' };
    assert.deepEqual(applyYoloMode(policy, { action, enabled: true }), policy, action);
  }
});

test('YOLO mode judges the control as it is now, and keeps asking when it cannot read it', () => {
  const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' };
  const stored = { role: 'button', name: 'Next' };
  const skip = { risk: BROWSER_CONTROL_RISKS.SAFE, reason: 'yolo-mode' };
  assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target: stored, live: { target: stored }, enabled: true }), skip);
  assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target: stored, enabled: true }), policy, 'no live read');
  assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target: stored, live: { target: null }, enabled: true }), policy);
  assert.deepEqual(applyYoloMode(policy, {
    action: 'browser_click', target: stored, live: { target: { role: 'button', name: 'Submit order' } }, enabled: true,
  }), policy, 'a Next button that became Submit');
  assert.deepEqual(applyYoloMode(policy, {
    action: 'browser_click', target: stored, live: { target: { role: 'button', name: '' } }, enabled: true,
  }), policy, 'a button that lost its name');
  assert.deepEqual(applyYoloMode(policy, {
    action: 'browser_type', target: { role: 'textbox', name: 'Notes' }, live: { target: { role: 'textbox', name: 'Notes', inputType: 'password' } }, enabled: true,
  }), policy, 'a field that turned into a password field');
  const drag = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'drag-action' };
  const item = { role: 'listitem', name: 'Draft notes' };
  const folder = { role: 'listitem', name: 'Projects' };
  assert.deepEqual(applyYoloMode(drag, { action: 'browser_drag', target: item, destination: folder, live: { target: item }, enabled: true }), drag);
  assert.deepEqual(applyYoloMode(drag, {
    action: 'browser_drag', target: item, destination: folder, live: { target: item, destination: folder }, enabled: true,
  }), { risk: BROWSER_CONTROL_RISKS.SAFE, reason: 'yolo-mode' });
  const navigate = classifyBrowserControlAction({ action: 'browser_navigate', arguments: { url: 'https://example.test/' } });
  assert.deepEqual(applyYoloMode(navigate, { action: 'browser_navigate', enabled: true }), skip, 'nothing to read for a navigation');
});

test('only an allow-listed approval is worth a live read', () => {
  assert.equal(yoloModeCandidate({ risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' }, 'browser_click'), true);
  assert.equal(yoloModeCandidate({ risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'consequential-action' }, 'browser_click'), false);
  assert.equal(yoloModeCandidate({ risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'coordinate-click' }, 'browser_click'), false);
  assert.equal(yoloModeCandidate({ risk: BROWSER_CONTROL_RISKS.BLOCKED, reason: 'page-changing-action' }, 'browser_click'), false);
  assert.equal(yoloModeCandidate({ risk: BROWSER_CONTROL_RISKS.SAFE }, 'browser_snapshot'), false);
  assert.equal(yoloModeCandidate({ risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' }, 'constructor'), false);
});

test('YOLO mode keeps asking for checkout, account and public buttons the approval word list does not name', () => {
  const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' };
  for (const name of [
    'Confirm', 'Place order', 'Confirm purchase', 'Purchase', 'Order now', 'Book now', 'Reserve table', 'Donate',
    'Sign out', 'Log out', 'Sign up', 'Cancel subscription', 'Unsubscribe', 'Accept all', 'I agree', 'Authorize app',
    'Grant access', 'Allow', 'Share', 'Archive', 'Leave group', 'Block user', 'Complete', 'Finish', 'Proceed',
    'Enroll', 'Redeem', 'Renew', 'Upgrade plan', 'Deactivate', 'Follow', 'Like', 'Vote', 'Discard draft', 'Empty trash',
    'Erase', 'Withdraw', 'Place bid', 'Bid now', 'Join Premium', 'Unlock chapter', 'Tip creator', 'Pledge', 'Sponsor',
    'Rent movie', 'Hire now', 'Top up', 'Top-up balance', 'Continue - $49.99', '€12,00', 'Total 1,200 USD', 'Pay 120 TRY', 'EUR 5', '1.200,50 DKK', 'Lanjutkan - Rp. 50.000', '199,- kr.', '25.– CHF',
  ]) {
    const target = { role: 'button', name };
    assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }), policy, name);
    const ordinary = { role: 'button', name: 'Search' };
    const drag = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'drag-action' };
    assert.deepEqual(applyYoloMode(drag, {
      action: 'browser_drag', target: ordinary, destination: target, live: { target: ordinary, destination: target }, enabled: true,
    }), drag, `drop on ${name}`);
  }
  for (const name of ['Search', 'Next', 'Previous page', 'Open menu', 'Show more', 'Filters', 'Settings', 'Close', 'Try again', 'Try another option', 'Kr. history', 'RP points']) {
    const target = { role: 'button', name };
    assert.equal(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }).reason, 'yolo-mode', name);
  }
});

test('YOLO mode keeps asking for buy, pay and delete buttons in the languages Hermes ships, and for clicks it cannot read in English letters', () => {
  const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' };
  const drag = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'drag-action' };
  const ordinary = { role: 'listitem', name: 'Notes' };
  for (const name of [
    'Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Bezahlen', 'Löschen', 'Abmelden', 'Kündigen',
    'Commander', 'Payer', 'Supprimer', 'Envoyer', 'Réserver', 'Se déconnecter',
    'Comprar', 'Pagar', 'Eliminar', 'Enviar', 'Cerrar sesión', 'Realizar pedido',
    'Acquista ora', 'Paga', 'Elimina', 'Prenota', 'Finalizar compra', 'Excluir', 'Sair',
    'Bestellen', 'Betalen', 'Verwijderen', 'Uitloggen', 'Køb nu', 'Betal', 'Slet', 'Log ud',
    'Kup teraz', 'Zapłać', 'Usuń', 'Wyloguj', 'Satın al', 'Öde', 'Sipariş ver', 'Sil',
    'Bieten', 'Gebot abgeben', 'Beitreten', 'Freischalten', 'Trinkgeld geben', 'Mieten', 'Aufladen',
    'Enchérir', 'Rejoindre', 'Débloquer', 'Louer', 'Recharger', 'Pujar', 'Unirse', 'Desbloquear', 'Alquilar', 'Recargar',
    'Sblocca', 'Noleggia', 'Ricarica', 'Dar lance', 'Alugar', 'Recarregar', 'Bieden', 'Ontgrendelen', 'Huren', 'Opwaarderen',
    'Byd', 'Lås op', 'Lej', 'Licytuj', 'Dołącz', 'Odblokuj', 'Wynajmij', 'Doładuj', 'Teklif ver', 'Kilidi aç', 'Kirala',
    'Gabung', 'Sewa', 'Isi ulang', 'Đấu giá', 'Mở khóa', 'Nạp tiền', 'Thuê',
    'Beli sekarang', 'Bayar', 'Hapus', 'Keluar', 'Mua ngay', 'Thanh toán', 'Đặt hàng', 'Xóa',
    '199 kr', '49 zł', 'Rp 50.000', '120 ₺', '99.000 ₫',
    'Оплатить', 'Купить', 'Оплатити', '購入する', '支付', '결제', 'ادفع', 'ชำระเงิน', 'भुगतान करें',
  ]) {
    const target = { role: 'button', name };
    assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }), policy, name);
    assert.deepEqual(applyYoloMode(drag, {
      action: 'browser_drag', target: ordinary, destination: target, live: { target: ordinary, destination: target }, enabled: true,
    }), drag, `drop on ${name}`);
  }
  for (const name of ['Weiter', 'Suche', 'Suivant', 'Página siguiente', 'Volgende', 'Dalej', 'Cari', 'Tìm kiếm', 'Next page']) {
    const target = { role: 'button', name };
    assert.equal(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }).reason, 'yolo-mode', name);
  }
  const field = { role: 'textbox', name: 'Поиск' };
  assert.equal(applyYoloMode(policy, { action: 'browser_type', target: field, live: { target: field }, enabled: true }).reason, 'yolo-mode', 'typing is not a press');
});

test('YOLO mode keeps asking for reply, comment, sign in and cart buttons', () => {
  const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' };
  const drag = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'drag-action' };
  const ordinary = { role: 'listitem', name: 'Notes' };
  for (const name of [
    'Reply', 'Reply to thread', 'Replies', 'Comment', 'Add a comment', 'Comments', 'Sign in', 'Sign-in', 'Signin',
    'Sign in with Google', 'Log in', 'Log-in', 'Login', 'Add to cart', 'Add to basket', 'View cart',
  ]) {
    const target = { role: 'button', name };
    assert.deepEqual(classifyBrowserControlAction({ action: 'browser_click', target }), policy, `${name} is an ordinary click`);
    assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }), policy, name);
    assert.deepEqual(applyYoloMode(drag, {
      action: 'browser_drag', target: ordinary, destination: target, live: { target: ordinary, destination: target }, enabled: true,
    }), drag, `drop on ${name}`);
  }
  for (const name of ['Cartoon', 'Search', 'Next']) {
    const target = { role: 'button', name };
    assert.equal(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }).reason, 'yolo-mode', name);
  }
});

test('YOLO mode keeps asking for a click or drag on a control named only with emoji, symbols or digits', () => {
  const policy = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'page-changing-action' };
  const drag = { risk: BROWSER_CONTROL_RISKS.APPROVAL, reason: 'drag-action' };
  const ordinary = { role: 'listitem', name: 'Notes' };
  for (const name of ['🗑', '🛒', '✔', '→', '❤️', '🗑️', '➕', '»', '...', '123', '🛒 3']) {
    const target = { role: 'button', name };
    assert.deepEqual(classifyBrowserControlAction({ action: 'browser_click', target }), policy, `${name} is a named ordinary click`);
    assert.deepEqual(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }), policy, name);
    assert.deepEqual(applyYoloMode(drag, {
      action: 'browser_drag', target: ordinary, destination: target, live: { target: ordinary, destination: target }, enabled: true,
    }), drag, `drop on ${name}`);
    assert.equal(yoloPressStillOrdinary(target), false, `press on ${name}`);
  }
  for (const name of ['Page 2', 'Next →', 'Search', 'Weiter', 'Café']) {
    const target = { role: 'button', name };
    assert.equal(applyYoloMode(policy, { action: 'browser_click', target, live: { target }, enabled: true }).reason, 'yolo-mode', name);
    assert.equal(yoloPressStillOrdinary(target), true, `press on ${name}`);
  }
});
