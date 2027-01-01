import { isRestrictedUrl, redactSensitiveText } from './browser-context-protocol.mjs';
import { isCopyShortcut, isEditingKey, isNavigationKey, isPasteShortcut, isSpaceActivation, isSubmissionKey, resolveKeyPress } from './browser-control-keys.mjs';

export const BROWSER_CONTROL_RISKS = Object.freeze({
  SAFE: 'safe',
  APPROVAL: 'approval-required',
  BLOCKED: 'blocked',
});

const SAFE_ACTIONS = new Set([
  'browser_snapshot',
  'browser_scroll',
  'browser_scroll_to',
  'browser_hover',
  'browser_back',
  'browser_navigate',
  'browser_click',
  'browser_type',
  'browser_fill',
  'browser_select',
  'browser_screenshot',
  'browser_tab_create',
  'browser_tab_group',
  'browser_tab_ungroup',
  'browser_tabs',
]);

// Actions in SAFE_ACTIONS that change the page or tab set. They stay in
// SAFE_ACTIONS so they are not refused as unsupported, then ask for approval
// after the blocked-target and restricted-URL rules have already run.
const PAGE_CHANGING_ACTIONS = new Set([
  'browser_click',
  'browser_type',
  'browser_fill',
  'browser_select',
  'browser_navigate',
  'browser_tab_create',
  'browser_tab_group',
  'browser_tab_ungroup',
]);

const NAMED_TARGET_ACTIONS = new Set([
  'browser_click',
  'browser_type',
  'browser_fill',
  'browser_select',
]);

// What a focused control does with Space: roles and input types that act on it. Text
// fields take the space as a character; the bare page scrolls. A focusable element with no role of its own
// (a div with a tabindex, the host of a shadow root) is not inert: a page can make it act on a key, or hold a
// field that Hermes cannot see into.
const SPACE_INERT_ROLES = new Set(['', 'textbox', 'searchbox', 'document', 'body', 'text']);
const OPAQUE_FOCUS_ROLES = new Set(['generic', 'none', 'presentation']);
const SPACE_ACTIVATING_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'color']);

// A focused element that gives no role but does have a name is something the page made (a labelled div), not the bare page.
function opaqueFocus(focused = {}) {
  const role = compact(focused?.role).toLowerCase();
  return OPAQUE_FOCUS_ROLES.has(role) || (role === '' && Boolean(compact(focused?.name)));
}

function spaceActivatesFocus(focused = {}) {
  const role = compact(focused?.role).toLowerCase();
  if (SPACE_ACTIVATING_INPUT_TYPES.has(compact(focused?.inputType).toLowerCase())) return true;
  return opaqueFocus(focused) || !SPACE_INERT_ROLES.has(role);
}

// Autocomplete tokens that name a card, a one-time code or a password; the field's label need not say so.
const SENSITIVE_AUTOCOMPLETE_RE = /\b(?:cc-[a-z-]+|one-time-code|current-password|new-password)\b/i;

// Why a key must not be typed into the focused field, or '' when it may: the same fields browser_type refuses.
function focusedFieldRefusal(focused = {}) {
  if (compact(focused?.inputType).toLowerCase() === 'password') return 'sensitive-credential-field';
  const descriptor = targetDescriptor(focused);
  if (PAYMENT_RE.test(descriptor) || /\bcc-[a-z-]+\b/i.test(descriptor)) return 'sensitive-payment-field';
  if (MFA_RE.test(descriptor) || /\bone-time-code\b/i.test(descriptor)) return 'sensitive-mfa-field';
  if (CREDENTIAL_RE.test(descriptor) || SENSITIVE_AUTOCOMPLETE_RE.test(descriptor)) return 'sensitive-credential-field';
  return '';
}

const APPROVAL_LABEL_RE = /\b(?:submit|send|post|publish|delete|remove|revoke|reset|buy|pay|checkout|transfer|subscribe|invite|approve|merge|deploy|download|upload|overwrite)\b/i;
const PAYMENT_RE = /\b(?:credit.?card|card.?number|cvv|cvc|expiry|payment|billing|bank|banking|crypto|wallet|checkout)\b/i;
const CREDENTIAL_RE = /\b(?:password|passwd|passcode|api.?(?:key|token)|access.?token|auth.?token|session.?token|private.?key|seed.?phrase|recovery.?phrase|secret)\b/i;
const MFA_RE = /\b(?:one.?time|otp|mfa|2fa|verification.?code|security.?code)\b/i;
const SECRET_TEXT_RE = /(?:\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|secret)\s*[:=]\s*\S+|\b(?:sk|pk|ghp|xox[baprs])[-_][A-Za-z0-9_-]{12,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/i;
const DIALOG_CONSEQUENTIAL_RE = /\b(?:delete|remove|reset|overwrite|submit|send|post|publish|approve|confirm|pay|checkout|buy|purchase|transfer|subscribe|sign.?out|log.?out|discard|close)\b/i;

/** Phase 8 privileged actions that are never safe by default. */
export const BROWSER_CONTROL_PRIVILEGED_ACTIONS = Object.freeze([
  'browser_console',
  'browser_network_requests',
  'browser_response_body',
  'browser_pdf',
  'browser_upload',
  'browser_evaluate',
  'browser_cdp',
  'browser_dialog',
]);

function compact(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

// What a person reads, for matching: soft hyphens, zero-width characters and other invisible code points
// removed, and compatibility forms such as fullwidth letters folded to the plain ones.
function readableLabel(value) {
  return String(value || '').normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '');
}

// An invisible character can split a word or stand in for a space, so a label is matched as written, with
// invisibles removed, and with a zero-width space read as a space. Nothing that matched before stops matching.
function targetDescriptor(target = {}) {
  const written = [
    target.role,
    target.name,
    target.label,
    target.inputType,
    target.type,
    target.autocomplete,
    target.placeholder,
  ].map(compact).filter(Boolean).join(' ');
  return [...new Set([written, readableLabel(written), readableLabel(written.replace(/\u200B/g, ' '))])].join(' ');
}

// The name a person could use to recognise the control. Role and input type
// alone do not name it, so a button whose accessible name is empty is unlabelled.
function accessibleName(target = {}) {
  return compact(target?.name) || compact(target?.label) || compact(target?.placeholder);
}

function pageChangingDecision(action, target = {}) {
  if (NAMED_TARGET_ACTIONS.has(action) && !accessibleName(target)) {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'unlabelled-target');
  }
  return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'page-changing-action');
}

function decision(risk, reason = '', message = '') {
  return Object.freeze({ risk, reason, ...(message ? { message } : {}) });
}

export function validateBrowserControlUrl(value = '', { allowLocalFiles = false } = {}) {
  const raw = compact(value);
  if (!raw || isRestrictedUrl(raw, { allowLocalDocuments: allowLocalFiles })) return { ok: false, error: 'restricted_url' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'restricted_url' };
  }
  if (parsed.protocol === 'file:') {
    if (!allowLocalFiles) return { ok: false, error: 'restricted_url' };
    return { ok: true, url: parsed.href, origin: 'file://' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    return { ok: false, error: 'restricted_url' };
  }
  return { ok: true, url: parsed.href, origin: parsed.origin };
}

function selectionRefusal(text, target = { name: text }) {
  if (SECRET_TEXT_RE.test(text) || /\b(?:\d[ -]?){12,18}\d\b/.test(text)
    || redactSensitiveText(text) !== text) return 'secret-text';
  // Keep raw checks intact. Also expose word boundaries in DOM identifiers like otp_codes and paymentMethod.
  const name = text.replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').replace(/_+/g, '-');
  const refusal = focusedFieldRefusal(target) || (name !== text && focusedFieldRefusal({ name }));
  if (refusal) return refusal;
  return /\b(?:(?:two|2|multi)[\s-]*factor|(?:verification|security)[\s-]*codes)\b/i.test(name)
    ? 'sensitive-mfa-field' : '';
}

export function classifyBrowserControlAction({
  action = '',
  arguments: args = {},
  target = {},
  currentUrl = '',
  hasUnsavedContent = false,
  developerMode = false,
  allowLocalDocuments = false,
  // What has keyboard focus ({ role, name, inputType }); undefined when it could not be read.
  focused,
} = {}) {
  const normalizedAction = compact(action);
  if (normalizedAction === 'browser_drag') {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'drag-action');
  }
  // Switching the tab the person is looking at is their call, so Hermes asks first.
  if (normalizedAction === 'browser_tab_activate') {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'tab-activate');
  }
  if (normalizedAction === 'browser_tab_close') {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'tab-close');
  }
  if (normalizedAction !== 'browser_navigate' && currentUrl && isRestrictedUrl(currentUrl, { allowLocalDocuments })) {
    return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'restricted_current_page');
  }

  // Phase 8 privileged actions: never safe by default. Reads pause for an
  // approval; evaluate, response bodies, and raw CDP additionally require
  // developer mode and/or a pre-approved artifact/request binding.
  if (normalizedAction === 'browser_console') {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'console-metadata');
  }
  if (normalizedAction === 'browser_network_requests') {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'network-metadata');
  }
  if (normalizedAction === 'browser_response_body') {
    if (!compact(args?.request_id)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'request-id-required');
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'response-body');
  }
  if (normalizedAction === 'browser_pdf') {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'pdf-generation');
  }
  if (normalizedAction === 'browser_upload') {
    if (!compact(args?.artifact_id)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'artifact-id-required');
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'file-upload');
  }
  if (normalizedAction === 'browser_evaluate') {
    if (developerMode !== true) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'developer-mode-required');
    if (!compact(args?.code ?? args?.expression)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'code-required');
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'evaluate-code');
  }
  if (normalizedAction === 'browser_cdp') {
    if (developerMode !== true) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'developer-mode-required');
    if (!compact(args?.method)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'method-required');
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'cdp-command');
  }
  if (normalizedAction === 'browser_dialog') {
    const message = compact(args?.message ?? args?.text ?? args?.prompt);
    if (DIALOG_CONSEQUENTIAL_RE.test(message)) {
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'dialog-consequence');
    }
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'dialog-action');
  }
  if (!SAFE_ACTIONS.has(normalizedAction) && normalizedAction !== 'browser_press') {
    return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'unsupported-action');
  }

  const descriptor = targetDescriptor(target);
  if (normalizedAction === 'browser_type' || normalizedAction === 'browser_fill') {
    if (target?.sensitive === true) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-field');
    if (PAYMENT_RE.test(descriptor)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-payment-field');
    if (MFA_RE.test(descriptor)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-mfa-field');
    if (CREDENTIAL_RE.test(descriptor)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-credential-field');
    const textToCheck = String(args?.text ?? args?.value ?? '');
    if (SECRET_TEXT_RE.test(textToCheck)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'secret-text');
  }

  if (normalizedAction === 'browser_select') {
    if (target?.sensitive === true) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-field');
    if (PAYMENT_RE.test(descriptor)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-payment-field');
    if (CREDENTIAL_RE.test(descriptor)) return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'sensitive-credential-field');
    if (args && Object.hasOwn(args, 'values')) {
      const { values } = args;
      if (['value', 'option', 'index', 'label'].some((key) => Object.hasOwn(args, key))
        || !Array.isArray(values) || values.length < 2 || values.length > 20
        || new Set(values).size !== values.length) {
        return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'invalid-select-values');
      }
      const refusal = selectionRefusal(descriptor, target);
      if (refusal) return decision(BROWSER_CONTROL_RISKS.BLOCKED, refusal);
      for (const label of values) {
        if (typeof label !== 'string' || label.length > 128 || !label.trim()) {
          return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'invalid-select-values');
        }
        if (selectionRefusal(label)) {
          return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'secret-text');
        }
      }
      // Not on the YOLO allowlist: approve the selection as one change.
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'multi-select');
    }
  }

  if (normalizedAction === 'browser_click' && Number.isFinite(Number(args?.x)) && Number.isFinite(Number(args?.y))) {
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'coordinate-click');
  }

  if (normalizedAction === 'browser_navigate') {
    const destination = validateBrowserControlUrl(args?.url);
    if (!destination.ok) return decision(BROWSER_CONTROL_RISKS.BLOCKED, destination.error);
    if (hasUnsavedContent) {
      const current = validateBrowserControlUrl(currentUrl);
      if (current.ok && current.origin !== destination.origin) {
        return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'cross-origin-unsaved-content');
      }
    }
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'page-changing-action');
  }

  if (normalizedAction === 'browser_tab_create') {
    const destination = validateBrowserControlUrl(args?.url);
    if (!destination.ok) return decision(BROWSER_CONTROL_RISKS.BLOCKED, destination.error);
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'page-changing-action');
  }

  if (normalizedAction === 'browser_press') {
    // The key is read once, the way the adapter dispatches it. A request the adapter
    // cannot read is one it cannot send, so it is refused here too.
    let resolved;
    try {
      resolved = resolveKeyPress(args);
    } catch (error) {
      // The message names the key that could not be understood, so the model can correct it.
      return decision(BROWSER_CONTROL_RISKS.BLOCKED, 'invalid-key', compact(error?.message) || 'That key could not be understood.');
    }
    const focusKnown = Boolean(focused) && typeof focused === 'object';
    // What types into or deletes from a sensitive field is refused like browser_type is: a password, card,
    // one-time-code or credential field takes no key from Hermes, whether it was reached by a click, autofocus or Tab.
    if (focusKnown && (isEditingKey(resolved) || isPasteShortcut(resolved))) {
      const refusal = focusedFieldRefusal(focused);
      if (refusal) return decision(BROWSER_CONTROL_RISKS.BLOCKED, refusal);
    }
    if (isSubmissionKey(resolved)) return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'submission-key');
    if (isPasteShortcut(resolved)) return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'clipboard-paste');
    // A key goes to whatever has focus. When that is an embedded frame, which the page can fill with a
    // payment or sign-in form, anything that types or acts asks first; Hermes cannot judge the frame from here.
    if (focused?.inFrame === true && !isNavigationKey(resolved)) {
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'framed-focus');
    }
    // When the page could not say what has focus, a key that types or deletes (or Space, which may press it)
    // goes out only with the person's approval: the sensitive-field rules above could not be applied.
    if (!focusKnown && (isEditingKey(resolved) || isSpaceActivation(resolved))) {
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, isSpaceActivation(resolved) ? 'activation-key' : 'unknown-focus');
    }
    const opaque = focusKnown && opaqueFocus(focused);
    // Space presses the focused button or toggles the focused control: judge it as that click.
    if (isSpaceActivation(resolved) && focusKnown && spaceActivatesFocus(focused)) {
      if (!accessibleName(focused)) {
        return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'unlabelled-target');
      }
      if (APPROVAL_LABEL_RE.test(targetDescriptor(focused))) {
        return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'consequential-action');
      }
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'page-changing-action');
    }
    // An element with no role of its own gives no way to tell what a key does there, so a key that types or
    // acts asks first.
    if (opaque && (isEditingKey(resolved) || isSpaceActivation(resolved))) {
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'opaque-focus');
    }
    if (isCopyShortcut(resolved)) return decision(BROWSER_CONTROL_RISKS.SAFE, 'clipboard-copy');
    return decision(BROWSER_CONTROL_RISKS.SAFE);
  }
  if (normalizedAction === 'browser_click') {
    if (!accessibleName(target)) {
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'unlabelled-target');
    }
    if (APPROVAL_LABEL_RE.test(descriptor)) {
      return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'consequential-action');
    }
    return decision(BROWSER_CONTROL_RISKS.APPROVAL, 'page-changing-action');
  }
  if (PAGE_CHANGING_ACTIONS.has(normalizedAction)) {
    return pageChangingDecision(normalizedAction, target);
  }
  return decision(BROWSER_CONTROL_RISKS.SAFE);
}

export const YOLO_MODE_ALLOWED_APPROVALS = new Map([
  ['browser_click', Object.freeze(['page-changing-action'])],
  ['browser_type', Object.freeze(['page-changing-action', 'unlabelled-target'])],
  ['browser_fill', Object.freeze(['page-changing-action', 'unlabelled-target'])],
  ['browser_select', Object.freeze(['page-changing-action', 'unlabelled-target'])],
  ['browser_navigate', Object.freeze(['page-changing-action'])],
  ['browser_tab_create', Object.freeze(['page-changing-action'])],
  ['browser_tab_group', Object.freeze(['page-changing-action'])],
  ['browser_tab_ungroup', Object.freeze(['page-changing-action'])],
  ['browser_drag', Object.freeze(['drag-action'])],
]);

const YOLO_CONSEQUENTIAL_RE = /\b(?:confirm|purchase|order|book|reserve|donate|sign.?out|log.?out|sign.?up|register|cancel|unsubscribe|accept|agree|authori[sz]e|grant|allow|share|archive|leave|block|report|complete|finish|finali[sz]e|proceed|enrol+|claim|redeem|renew|upgrade|downgrade|activate|deactivate|follow|unfollow|like|vote|repl(?:y|ies)|comments?|sign.?in|log.?in|carts?|baskets?|rsvp|discard|empty|erase|wipe|trash|destroy|terminate|withdraw|deposit|bid|bids|join|unlock|tip|pledge|sponsor|rent|hire|top.?up|uninstall|purge|shut ?down|disable|turn off|sell|refund|sign|log.?off|disconnect|unlink|unpublish|upvote|downvote|repost|retweet|add friend|connect|free trial|suspend|ban|kick|reject|decline|yes)\b/i;
// Words harmless on their own (close, clear, stop, drop, format) count only with what they act on.
const YOLO_ACTS_ON_RE = /\b(?:close (?:a |an |all |my |your |our |the |this |these |existing )?accounts?|end (?:a |an |all |my |your |our |the |this |these |existing )?(?:subscription|membership|plan)s?|drop (?:a |an |all |my |your |our |the |this |these |existing )?(?:database|table|collection|indexe?)s?|format (?:a |an |all |my |your |our |the |this |these |existing )?(?:disk|drive|card)s?|stop (?:a |an |all |my |your |our |the |this |these |existing )?(?:(?:instance|server|service)s?|sharing)|clear (?:data|history|everything)|clear \w+ (?:data|history|everything)|clear \w+ \w+ (?:data|history|everything)|make public|make \w+ public|make \w+ \w+ public)\b/i;
const YOLO_CURRENCY_CODES = 'usd|eur|gbp|jpy|dkk|sek|nok|chf|cad|aud|pln|try|idr|vnd|brl|inr|rub|uah|krw|cny|thb|kr\\.?|zł|rp';
const YOLO_PRICE_RE = new RegExp(
  `[$€£¥₹₩₽¢₺₫₴฿]|\\p{N}[\\p{N}.,'\\s]*[-–—.,:]*\\s*(?:${YOLO_CURRENCY_CODES})(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])(?:${YOLO_CURRENCY_CODES})[.:]?\\s*\\p{N}`,
  'iu',
);
// Words that are also everyday ones (a part, "at", a list, an inbox, places, posts): these count only as
// the whole label.
const YOLO_BARE_WORD_RE = /^[^\p{L}\p{N}]*(?:at|del|dele|deel|stem|daftar|masuk|posten|plaatsen|poster|posta|posting|voter|importer|chuyển|đăng|mời)[^\p{L}\p{N}]*$/iu;
const YOLO_LOCAL_CONSEQUENTIAL_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[
  'kauf\\p{L}*', 'bestell\\p{L}*', 'bezahl\\p{L}*', 'zahlung\\p{L}*', 'lösch\\p{L}*', 'absend\\p{L}*', 'bestätig\\p{L}*',
  'plati(?!(?:num|ng)(?![\\p{L}\\p{N}]))\\p{L}*',
  '(?:kupi|po[šs]alji|obri[šs]i|potvrdi|naru[čc]i)\\p{L}*',
  '(?:izbri[šs]i|poru[čc]i|otka[žz]i|prijavi|podijeli|podeli|uplati)\\p{L}*',
  '(?:prihvati|rezervi[šs]i|ukloni|odjavi|прихвати|резервиши|уклони|одјави)\\p{L}*',
  '(?:плати|купи|пошаљи|обриши|потврди|наручи|избриши|поручи|откажи|пријави|подели|подијели|уплати)\\p{L}*',
  'buchen', 'abmeld\\p{L}*', 'abonnier\\p{L}*', 'kündig\\p{L}*', 'entfern\\p{L}*', 'veröffentlich\\p{L}*',
  'achet\\p{L}*', 'commander', 'commande', 'payer', 'paiement', 'supprim\\p{L}*', 'envoy\\p{L}*', 'valider',
  'réserv\\p{L}*', 'déconnect\\p{L}*', 'abonn\\p{L}*', 'publier',
  'compr\\p{L}*', 'pagar', 'pague', 'pago', 'pedido', 'elimin\\p{L}*', 'borrar', 'enviar', 'confirmar', 'reserv\\p{L}*',
  'cerrar sesión', 'suscrib\\p{L}*', 'publicar',
  'acquist\\p{L}*', 'paga', 'pagamento', 'ordina', 'invia', 'conferm\\p{L}*', 'prenot\\p{L}*', 'esci', 'abbonati', 'pubblica',
  'finalizar', 'exclu\\p{L}*', 'sair', 'assinar',
  'koop', 'kopen', 'bestel', 'betaal', 'betalen', 'verwijder\\p{L}*', 'verzend\\p{L}*', 'verstuur', 'bevestig\\p{L}*', 'boek',
  'boeken', 'afmeld\\p{L}*', 'uitlog\\p{L}*', 'abonneer', 'publiceer',
  'køb', 'bestil', 'betal', 'slet', 'bekræft', 'log ud', 'udgiv',
  'kup', 'kupuję', 'zamów', 'zamawiam', 'zapłać', 'płacę', 'usuń', 'wyślij', 'potwierdź', 'zarezerwuj', 'wyloguj', 'subskrybuj', 'opublikuj',
  'satın al', 'öde', 'ödeme', 'sipariş\\p{L}*', 'sil', 'gönder', 'onayla', 'rezervasyon', 'çıkış yap', 'abone ol', 'yayınla',
  'biet\\p{L}*', 'gebot\\p{L}*', 'beitreten', 'freischalt\\p{L}*', 'trinkgeld', 'miet\\p{L}*', 'aufladen',
  'enchér\\p{L}*', 'rejoindre', 'débloqu\\p{L}*', 'pourboire', 'louer', 'recharg\\p{L}*',
  'puj\\p{L}*', 'unirse', 'desbloque\\p{L}*', 'propina', 'alquil\\p{L}*', 'recarg\\p{L}*',
  'unisciti', 'sblocca', 'mancia', 'noleggi\\p{L}*', 'ricaric\\p{L}*',
  'dar lance', 'lance', 'gorjeta', 'alug\\p{L}*', 'recarreg\\p{L}*',
  'bieden', 'bod', 'lid worden', 'ontgrendel\\p{L}*', 'fooi', 'huren', 'opwaarder\\p{L}*',
  'byd', 'bud', 'bliv medlem', 'lås op', 'drikkepenge', 'lej', 'lej\\p{L}*',
  'licytuj', 'dołącz', 'odblokuj', 'napiwek', 'wynajmij', 'doładuj',
  'teklif ver', 'katıl', 'kilidi aç', 'bahşiş', 'kirala', 'bakiye yükle',
  'tawar', 'gabung', 'buka kunci', 'sewa', 'isi ulang',
  'đấu giá', 'tham gia', 'mở khóa', 'mở khoá', 'tiền boa', 'thuê', 'nạp tiền',
  'beli', 'bayar', 'pesan', 'hapus', 'kirim', 'konfirmasi', 'keluar', 'langganan', 'terbitkan',
  'mua', 'thanh toán', 'đặt hàng', 'đặt chỗ', 'đặt phòng', 'xóa', 'xoá', 'gửi', 'xác nhận', 'đăng xuất', 'đăng ký',
  // The rest of the words guides/security.md lists, plus remove, cancel, discard and reset, per language.
  // The lookaheads keep everyday "load more" and "keep reading" buttons free of a card.
  'indsend', 'sende', 'fjern\\p{L}*', 'annull\\p{L}*', 'kass[eé]r', 'nulstil', 'bekræfte', 'accept[eé]r\\p{L}*',
  'godkend\\p{L}*', 'tillad\\p{L}*', 'del (?:med|dette|på)', 'dele med', 'følg', 'stem på', 'svar', 'komment[eé]r', 'log ind',
  'tilmeld\\p{L}*', 'kurv', 'don[eé]r', 'deltag', 'arkiv[eé]r',
  'einreichen', 'senden', 'schicken', 'abbrech\\p{L}*', 'storn\\p{L}*', 'verwerfen', 'zurücksetzen', 'akzeptier\\p{L}*',
  'annehmen', 'genehmig\\p{L}*', 'erlauben', 'zulassen', 'teilen', '(?<!(?:alle|\\d) )folgen', 'abstimmen', 'antwort\\p{L}*',
  'kommentier\\p{L}*', 'kommentar', 'anmeld\\p{L}*', 'einloggen', 'ausloggen', 'registrier\\p{L}*', 'warenkorb',
  'spende\\p{L}*', 'abbestell\\p{L}*', 'hochladen', 'herunterladen', 'archivieren',
  'quitar', 'cancelar', 'anular', 'descartar', 'restablecer', 'reiniciar', 'aceptar', 'aprobar', 'permitir',
  'compartir', 'seguir(?!\\s+(?:leyendo|lendo|viendo|vendo|comprando))', 'votar', 'responder', 'comentar', 'iniciar sesión',
  'acceder', 'registrarse', 'carrito', 'cesta', 'donar', 'darse de baja', 'subir(?!\\s+arriba)',
  'cargar(?!\\s+m[aá]s)', 'descargar', 'archivar',
  'soumettre', 'effacer', 'retirer', 'annuler', 'abandonner', "ignorer(?!\\s+(?:l['’]annonce|la publicité))",
  'réinitialiser', 'confirmer', 'approuver', 'autoriser', 'permettre', 'partager', 'suivre(?!\\s+(?:mon|ma|mes|le|la|les|votre) (?:colis|livraison))', 'voter (?:pour|contre|maintenant|ici)',
  'répondre', 'commenter', 'se connecter', 'connexion', "s['’]inscrire", 'panier', 'faire un don', 'désabonn\\p{L}*',
  'importer (?:un|une|des|les|le|la|mes|vos|ces)', 'téléverser', 'télécharger', 'archiver',
  'ajukan', 'mengirim', 'menghapus', 'batal\\p{L}*', 'buang', 'atur ulang', 'mengatur ulang', 'terima(?!\\s+kasih)',
  'menerima', 'setujui', 'menyetujui', 'izinkan', 'mengizinkan', 'bagikan', 'membagikan', 'ikuti', 'balas',
  'membalas', 'komentar', 'masuk (?:ke|akun|sekarang)', 'daftar (?:sekarang|akun|gratis|sebagai)', 'keranjang', 'donasi',
  'berhenti berlangganan', 'unggah', 'mengunggah', 'unduh', 'arsipkan', 'mengonfirmasi', 'beri suara',
  'rimuovi', 'cancella', 'scarta', 'ripristina', 'reimposta', 'accetta', 'approva\\p{L}*', 'consenti',
  'condividi', 'segui', 'vota', 'rispondi', 'commenta', 'accedi', 'registrati', 'iscriviti', 'carrello', 'dona',
  'disdici', 'carica(?!\\s+(?:altr\\p{L}*|ancora|di più))', 'scarica', 'archivia',
  'indienen', 'versturen', 'sturen', 'annuleren', 'verwerpen', 'opnieuw instellen', 'accepteer',
  'goedkeuren', 'toestaan', 'delen', 'deel (?:met|dit|deze)', 'volgen', 'stemmen', 'antwoord\\p{L}*', 'reageren', 'opmerking',
  'inloggen', 'aanmelden', 'registreren', 'winkelwagen', 'doneren', 'uitschrijven', 'uploaden', 'downloaden',
  'publiceren', 'archiveren',
  'anuluj', 'odrzuć', 'zresetuj', 'skasuj', 'akceptuj', 'zaakceptuj', 'zatwierdź', 'zezwól', 'udostępnij',
  'obserwuj', 'zagłosuj', 'odpowiedz', 'komentarz', 'skomentuj', 'zaloguj', 'zarejestruj', 'koszyka', 'wpłać',
  'wypisz', 'prześlij', 'pobierz', 'archiwizuj',
  'apagar', 'deletar', 'remover', 'redefinir', 'aceitar', 'aprovar', 'compartilhar', 'partilhar', 'entrar',
  'iniciar sessão', 'cadastrar', 'inscrever\\p{L}*', 'carrinho', 'doar', 'carregar(?!\\s+mais)', 'baixar',
  'arquivar',
  'kaldır', 'İptal', 'iptal', 'vazgeç', 'sıfırla', 'kabul et', 'İzin ver', 'izin ver', 'paylaş', 'takip et',
  'oy ver', 'yanıtla', 'cevapla', 'yorum', 'giriş yap', 'oturum aç', 'oturumu kapat', 'kaydol', 'sepet\\p{L}*',
  'bağış', 'abonelikten çık', '(?<!daha fazla )yükle', 'İndir', 'indir', 'arşivle',
  'gỡ', 'loại bỏ', 'hủy', 'huỷ', 'bỏ(?!\\s+qua)', 'đặt lại', 'chấp nhận', 'đồng ý', 'phê duyệt', 'cho phép',
  'chia sẻ', 'theo dõi', 'bình chọn', 'trả lời', 'bình luận', 'đăng nhập', 'thêm vào giỏ', 'quyên góp',
  'tải lên', 'tải xuống', 'lưu trữ',
  'ophæv\\p{L}*', 'membatalkan', 'annuleer',
  // The other verbs on the English list above, per language: tests/browser-control-yolo-languages.test.mjs
  // lists them verb by verb. da, de, es, fr:
  'slå op', 'opslå', 'offentliggør', 'publicer', 'tilbagekald\\p{L}*', 'overfør', 'til kassen', 'gå til betaling',
  'inviter', 'invitér', 'flet', 'sammenflet', 'udrul', 'implementer', 'hent(?!\\s+(?:flere|mere))', 'overskriv',
  'jetzt posten', 'jetzt zahlen', 'zur kasse', 'widerrufen', 'entziehen', 'überweisen', 'übertragen', 'transferieren',
  'einladen', 'zusammenführen', 'mergen', 'bereitstellen', 'ausrollen', 'überschreiben',
  'mandar', 'postear', 'revocar', 'transferir', 'invitar', 'fusionar', 'combinar', 'implementar',
  'desplegar(?!\\s+(?:menú|todo))', 'sobrescribir', 'reemplazar',
  'enlever', 'révoqu\\p{L}*', 'passer à la caisse', 'transférer', 'virer', 'virement', 'invitez', 'fusionner',
  'déployer', 'écraser', 'remplacer',
  // id, it, nl, pl:
  'publikasikan', 'cabut', 'berlangganan', '(?<!-)undang(?!-)', 'mengundang', 'gabungkan', 'sebarkan', 'timpa',
  'revoca', 'alla cassa', 'trasferisci', 'bonifico', 'invita', 'unisci', 'distribuisci', 'sovrascrivi',
  'bericht plaatsen', 'alles wissen', 'intrekken', 'resetten', 'afrekenen', 'naar de kassa', 'overmaken',
  'overboeken', 'overdragen', 'uitnodigen', 'samenvoegen', 'uitrollen', 'implementeren', 'overschrijven',
  'publikuj', 'unieważnij', 'odwołaj', 'cofnij (?:dostęp|uprawnienia|zgodę)', 'resetuj', 'do kasy', 'przelej',
  'przekaż', 'wykonaj przelew', 'zasubskrybuj', 'zaproś', 'scal', 'połącz(?!\\s+się)', 'wdróż', 'wgraj', 'nadpisz', 'zastąp',
  // pt-BR, tr, vi:
  'submeter', 'postar', 'revogar', 'convidar', 'mesclar', 'unir', 'implantar', 'sobrescrever', 'substituir',
  'yayımla', 'geri çek', 'ödemeye geç', 'havale', 'aktar', 'davet et', 'birleştir', 'dağıt', 'yayına al', 'üzerine yaz',
  'nộp', 'đăng bài', 'đăng tin', 'xuất bản', 'thu hồi', 'chuyển khoản', 'chuyển tiền', 'mời (?:bạn bè|thành viên)', 'hợp nhất', 'gộp',
  'triển khai', 'tải về', 'ghi đè',
].join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const YOLO_NON_LATIN_LETTER_RE = /(?=\p{L})\P{Script=Latin}/u;
const YOLO_LATIN_LETTER_RE = /\p{Script=Latin}/u;

function yoloProtectedTarget(node) {
  if (!node || typeof node !== 'object') return false;
  // visibleText is what the live read found on screen, when the accessible name says something else.
  const descriptor = `${targetDescriptor(node)} ${targetDescriptor({ name: node.visibleText })}`;
  return node.sensitive === true
    || Boolean(focusedFieldRefusal(node))
    // The name, and the on-screen text where the live read provides it (#275).
    || [accessibleName(node), String(node.visibleText || '')].some((label) => YOLO_BARE_WORD_RE.test(label))
    || APPROVAL_LABEL_RE.test(descriptor)
    || YOLO_CONSEQUENTIAL_RE.test(descriptor)
    || YOLO_ACTS_ON_RE.test(descriptor)
    || YOLO_PRICE_RE.test(descriptor)
    || YOLO_LOCAL_CONSEQUENTIAL_RE.test(descriptor.normalize('NFC'));
}

// The words on screen, when they and not the control's name are why YOLO mode holds it back: the card
// should name what the person sees. A long text starts at its last consequential words, where buttons sit.
export function yoloShownWords(node) {
  const text = compact(node?.visibleText);
  if (!text || yoloProtectedTarget({ ...node, visibleText: '' }) || !yoloProtectedTarget(node)) return '';
  if (text.length <= 80) return text;
  const words = text.split(' ');
  const at = words.findLastIndex((_word, start) => yoloProtectedTarget({ name: words.slice(start, start + 3).join(' ') }));
  return `\u2026 ${words.slice(Math.max(0, at)).join(' ')}`;
}

function yoloUnreadablePress(node) {
  if (!node) return false;
  const name = accessibleName(node);
  // On-screen text in another script is as unreadable as such a name; a lone symbol like × is not.
  return YOLO_NON_LATIN_LETTER_RE.test(name) || !YOLO_LATIN_LETTER_RE.test(name)
    || YOLO_NON_LATIN_LETTER_RE.test(compact(node.visibleText));
}

export function yoloPressStillOrdinary(node) {
  if (!node || typeof node !== 'object' || !accessibleName(node)) return false;
  return !yoloProtectedTarget(node) && !yoloUnreadablePress(node);
}

export function yoloModeCandidate(policy, action = '') {
  if (policy?.risk !== BROWSER_CONTROL_RISKS.APPROVAL) return false;
  return Boolean(YOLO_MODE_ALLOWED_APPROVALS.get(compact(action))?.includes(policy.reason));
}

function liveCounterpart(stored, live) {
  if (!stored || typeof stored !== 'object') return { ok: true, node: null };
  if (!live || typeof live !== 'object') return { ok: false, node: null };
  return { ok: true, node: live };
}

export function applyYoloMode(policy, {
  action = '', args = {}, target = null, destination = null, live = null, enabled = false,
} = {}) {
  if (enabled !== true || !yoloModeCandidate(policy, action)) return policy;
  const liveTarget = liveCounterpart(target, live?.target);
  const liveDestination = liveCounterpart(destination, live?.destination);
  if (!liveTarget.ok || !liveDestination.ok) return policy;
  if ([target, destination, liveTarget.node, liveDestination.node].some(yoloProtectedTarget)) return policy;
  // Picking an option can be the consequential step, whatever the dropdown is called. Read the option as
  // asked for and as the page shows it; a value like delete_selected reads as two words.
  if (compact(action) === 'browser_select' && [args.value ?? args.option, liveTarget.node?.choice]
    .some((text) => yoloProtectedTarget({ name: String(text ?? '').replace(/_/g, ' ') }))) return policy;
  if (compact(action) === 'browser_click' && liveTarget.node && !accessibleName(liveTarget.node)) return policy;
  if (['browser_click', 'browser_drag'].includes(compact(action))
    && [target, destination, liveTarget.node, liveDestination.node].some(yoloUnreadablePress)) return policy;
  return decision(BROWSER_CONTROL_RISKS.SAFE, 'yolo-mode');
}

// Identity of what the person is approving. Each field is bounded the same
// way when a request is stored and when it is consumed, so a long label can
// never make a legitimate approval miss its own key.
const APPROVAL_FIELD_LIMITS = Object.freeze({
  binding: 200,
  targetRole: 80,
  targetName: 200,
  destination: 280,
  valueHash: 64,
});

function approvalField(value, name) {
  return compact(value).slice(0, APPROVAL_FIELD_LIMITS[name]);
}

function approvalFrame(value = {}) {
  if (value?.frameId == null || value.frameId === '') return 0;
  const frameId = Number(value.frameId);
  return Number.isInteger(frameId) && frameId >= 0 ? frameId : null;
}

function approvalKey(value = {}) {
  return [
    compact(value.approvalId),
    compact(value.approvalNonce),
    compact(value.commandId),
    compact(value.controllerId),
    compact(value.leaseId),
    Number(value.leaseGeneration) || 0,
    Number(value.tabId),
    approvalFrame(value),
    Number(value.documentGeneration),
    compact(value.action),
    compact(value.state),
    approvalField(value.binding, 'binding'),
    approvalField(value.targetRole, 'targetRole'),
    approvalField(value.targetName, 'targetName'),
    approvalField(value.destination, 'destination'),
    approvalField(value.valueHash, 'valueHash'),
  ].join('\u0000');
}

export function createBrowserControlApprovalStore({
  now = Date.now,
  ttlMs = 30_000,
  maxEntries = 64,
} = {}) {
  const entries = new Map();
  const requests = new Map();
  const consumedNonces = new Set();
  const boundedTtl = Math.max(1, Number(ttlMs) || 1);
  const boundedEntries = Math.max(1, Number(maxEntries) || 1);

  function normalize(value = {}) {
    const approvalId = compact(value.approvalId);
    const approvalNonce = compact(value.approvalNonce);
    const commandId = compact(value.commandId);
    const controllerId = compact(value.controllerId);
    const leaseId = compact(value.leaseId);
    const leaseGeneration = Number(value.leaseGeneration);
    const action = compact(value.action);
    const state = compact(value.state);
    const binding = approvalField(value.binding, 'binding');
    const targetRole = approvalField(value.targetRole, 'targetRole');
    const targetName = approvalField(value.targetName, 'targetName');
    const destination = approvalField(value.destination, 'destination');
    const valueHash = approvalField(value.valueHash, 'valueHash');
    const tabId = Number(value.tabId);
    const frameId = approvalFrame(value);
    const documentGeneration = Number(value.documentGeneration);
    if (!approvalId || !commandId || !action || !Number.isInteger(tabId) || tabId <= 0
      || frameId == null || !Number.isInteger(documentGeneration) || documentGeneration < 1) return null;
    return {
      approvalId,
      approvalNonce,
      commandId,
      controllerId,
      leaseId,
      leaseGeneration: Number.isInteger(leaseGeneration) && leaseGeneration >= 1 ? leaseGeneration : 0,
      action,
      tabId,
      frameId,
      documentGeneration,
      state,
      ...(binding ? { binding } : {}),
      ...(targetRole ? { targetRole } : {}),
      ...(targetName ? { targetName } : {}),
      ...(destination ? { destination } : {}),
      ...(valueHash ? { valueHash } : {}),
      key: approvalKey({
        approvalId, approvalNonce, commandId, controllerId, leaseId,
        leaseGeneration, action, tabId, frameId, documentGeneration, state, binding,
        targetRole, targetName, destination, valueHash,
      }),
    };
  }

  function grant(value = {}) {
    const normalized = normalize(value);
    if (!normalized) return { ok: false, error: 'invalid_approval' };
    if (normalized.approvalNonce && consumedNonces.has(normalized.approvalNonce)) {
      return { ok: false, error: 'approval_replayed' };
    }
    const request = requests.get(normalized.approvalId);
    if (request && request.key !== normalized.key) return { ok: false, error: 'approval_mismatch' };
    entries.delete(normalized.approvalId);
    entries.set(normalized.approvalId, {
      ...normalized,
      expiresAt: Number(now()) + boundedTtl,
    });
    while (entries.size > boundedEntries) entries.delete(entries.keys().next().value);
    if (request) request.resolve({ ok: true, approvalId: normalized.approvalId });
    return { ok: true, approvalId: normalized.approvalId, expiresAt: entries.get(normalized.approvalId).expiresAt };
  }

  function consume(value = {}) {
    const approvalId = compact(value.approvalId);
    const entry = entries.get(approvalId);
    if (!entry) return { ok: false, error: 'approval_missing' };
    if (Number(now()) >= entry.expiresAt) {
      entries.delete(approvalId);
      return { ok: false, error: 'approval_expired' };
    }
    if (entry.key !== approvalKey(value)) return { ok: false, error: 'approval_mismatch' };
    entries.delete(approvalId);
    requests.delete(approvalId);
    if (entry.approvalNonce) {
      consumedNonces.add(entry.approvalNonce);
      while (consumedNonces.size > boundedEntries) consumedNonces.delete(consumedNonces.values().next().value);
    }
    return {
      ok: true,
      approvalId,
      ...(entry.binding ? { binding: entry.binding } : {}),
    };
  }

  function request(value = {}) {
    const normalized = normalize(value);
    if (!normalized) return Promise.resolve({ ok: false, error: 'invalid_approval' });
    if (normalized.approvalNonce && consumedNonces.has(normalized.approvalNonce)) {
      return Promise.resolve({ ok: false, error: 'approval_replayed' });
    }
    const existing = requests.get(normalized.approvalId);
    if (existing) {
      return existing.key === normalized.key
        ? existing.promise
        : Promise.resolve({ ok: false, error: 'approval_mismatch' });
    }
    let resolve;
    const promise = new Promise((settle) => { resolve = settle; });
    const reasonKey = compact(value.reasonKey).slice(0, 200);
    const reasonParams = value.reasonParams && typeof value.reasonParams === 'object' && !Array.isArray(value.reasonParams)
      ? value.reasonParams
      : null;
    const stepNumber = Number(value.stepNumber);
    const stepTotal = Number(value.stepTotal);
    requests.set(normalized.approvalId, {
      ...normalized,
      reason: compact(value.reason).slice(0, 300),
      ...(compact(value.detail) ? { detail: compact(value.detail).slice(0, 1_000) } : {}),
      ...(reasonKey ? { reasonKey, ...(reasonParams ? { reasonParams } : {}) } : {}),
      ...(Number.isInteger(stepNumber) && stepNumber > 0 && Number.isInteger(stepTotal) && stepTotal > 0
        ? { stepNumber, stepTotal } : {}),
      createdAt: Number(now()),
      promise,
      resolve,
    });
    while (requests.size > boundedEntries) {
      const oldestId = requests.keys().next().value;
      const oldest = requests.get(oldestId);
      requests.delete(oldestId);
      oldest?.resolve({ ok: false, error: 'approval_cancelled' });
    }
    return promise;
  }

  function pending() {
    return [...requests.values()].map(({
      approvalId, approvalNonce, commandId, controllerId, leaseId, leaseGeneration,
      tabId, frameId, documentGeneration, action, state, reason, reasonKey, reasonParams,
      stepNumber, stepTotal, binding, detail,
      targetRole, targetName, destination, valueHash,
    }) => ({
      approvalId,
      ...(approvalNonce ? { approvalNonce } : {}),
      commandId,
      ...(controllerId ? { controllerId } : {}),
      ...(leaseId ? { leaseId } : {}),
      ...(leaseGeneration ? { leaseGeneration } : {}),
      tabId,
      frameId,
      documentGeneration,
      action,
      ...(state ? { state } : {}),
      reason,
      ...(reasonKey ? { reasonKey } : {}),
      ...(reasonParams ? { reasonParams } : {}),
      ...(stepNumber ? { stepNumber } : {}),
      ...(stepTotal ? { stepTotal } : {}),
      ...(binding ? { binding } : {}),
      ...(targetRole ? { targetRole } : {}),
      ...(targetName ? { targetName } : {}),
      ...(destination ? { destination } : {}),
      ...(valueHash ? { valueHash } : {}),
      ...(detail ? { detail } : {}),
    }));
  }

  function cancelRequest(approvalId, error = 'approval_cancelled') {
    const id = compact(approvalId);
    const requestEntry = requests.get(id);
    if (!requestEntry) return false;
    requests.delete(id);
    entries.delete(id);
    requestEntry.resolve({ ok: false, error });
    return true;
  }

  function revoke(approvalId) {
    const id = compact(approvalId);
    const revoked = entries.delete(id);
    return cancelRequest(id) || revoked;
  }

  function count() {
    return requests.size || entries.size;
  }

  function clear() {
    const cleared = new Set([...entries.keys(), ...requests.keys()]).size;
    entries.clear();
    for (const requestEntry of requests.values()) requestEntry.resolve({ ok: false, error: 'approval_cancelled' });
    requests.clear();
    return cleared;
  }

  return { grant, consume, request, pending, cancelRequest, revoke, count, clear };
}
