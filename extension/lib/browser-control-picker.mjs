import { createPickerPlan } from './browser-control-picker-plan.mjs';
import { selectIdentity, sameSelectIdentity } from './browser-control-select-identity.mjs';
import { classifyBrowserControlAction, yoloProtectedTarget, pickerFieldReason } from './browser-control-safety.mjs';

// Only fixed codes may leave the executor, never page data or debugger errors.
const reasons = new Set(`native ax ref identity descriptor document scope permission transport world resolve probe
  generation cdp-describe cdp-ax cdp-world cdp-resolve cdp-call cdp-frame
  root toggle menu search box search-focus search-query search-blocked search-style search-size search-outside search-covered search-covered-page search-covered-list search-covered-menu search-covered-picker search-covered-calendar search-covered-fixed search-covered-other search-no-hit toggle-visibility association
  layout id label metadata policy policy-field policy-caption policy-choice policy-combined selection-extra catalog-size catalog-blank catalog-duplicate catalog-missing
  catalog-disabled catalog-hidden state-drift option-count option-limit option-index option-text option-row option-no-index option-missing option-duplicate option-layout option-state option-disabled
  option-visibility option-changed binding`.split(/\s+/));
for (const part of ['root','button','menu','search','box','select']) {
  for (const attribute of 'data-id type id name aria-label aria-description autocomplete placeholder role aria-labelledby aria-describedby aria-controls aria-owns reference label title'.split(' ')) {
    for (const reason of ['sensitive','action','price','local','other']) reasons.add(`policy-field-${part}-${attribute}-${reason}`);
  }
}
const stages = new Set(['preflight', 'recheck', 'dispatch', 'search', 'match', 'choose', 'verify']);

export class PickerError extends Error {
  constructor(reason, stage) {
    super('Unverified multi-select picker');
    this.reason = reasons.has(reason) ? reason : 'probe';
    this.stage = stage;
  }
}

export function pickerDiagnostic(stage, failure) {
  const reason = failure instanceof PickerError ? failure.reason : failure;
  if (stage === 'dispatch' && failure instanceof PickerError && stages.has(failure.stage)) stage = failure.stage;
  return `[picker:${stages.has(stage) ? stage : 'dispatch'}:${reasons.has(reason) ? reason : 'transport'}]`;
}

function requirePicker(ok, reason = 'state-drift') {
  if (!ok) throw new PickerError(reason);
}

// Serialized only in the main frame's isolated world. Never resolve a selector
// supplied by a caller. Keep the backing select strictly read-only.
function pickerNode(index) {
  const root = this.parentElement;
  return [root, root.querySelector(':scope > button.dropdown-toggle'),
    root.querySelector(':scope > .dropdown-menu'), root.querySelector('.bs-searchbox input'),
    root.querySelector(':scope > .dropdown-menu > [role="listbox"]')].at(index);
}

function observe(select, root, button, menu, search, box, candidate, url, query, label, expected, operation) {
  const one = (parent, selector, node) => {
    const all = parent.querySelectorAll(selector);
    return all.length === 1 && all[0] === node;
  };
  const blocked = '[hidden],[inert],[aria-hidden="true" i],[aria-disabled="true" i],.disabled,.hidden,[contenteditable]';
  function visibilityIssue(node, clip) {
    if (node.closest(blocked)) return 'blocked';
    for (let el = node; el; el = el.parentElement) {
      const css = window.getComputedStyle(el);
      if (css.visibility !== 'visible' || css.display === 'none' || css.opacity === '0' || css.contentVisibility === 'hidden') return 'style';
    }
    const rect = node.getBoundingClientRect();
    const x = (rect.left + rect.right) / 2, y = (rect.top + rect.bottom) / 2;
    if (!(rect.right > rect.left && rect.bottom > rect.top)) return 'size';
    if (!(x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) return 'outside';
    if (clip && !(x >= clip.left && x < clip.right && y >= clip.top && y < clip.bottom)) return 'outside';
    const hit = document.elementFromPoint(x, y);
    if (!hit) return 'no-hit';
    if (node.contains(hit)) return null;
    // No page content, attributes or coordinates leave this probe. Every cover still stops input.
    if (node === search && select.id === 'MainContent_ddlUlica' && select.name === 'ctl00$MainContent$ddlUlica'
        && url === 'https://registarcena.rgz.gov.rs/RCN/IzdavanjePodatakaProfKorak1') {
      if (hit === document.body || hit === document.documentElement) return 'covered-page';
      if (box.contains(hit)) return 'covered-list';
      if (root.contains(hit)) return 'covered-menu';
      if (hit.closest('.datepicker,.ui-datepicker')) return 'covered-calendar';
      if (hit.closest('.bootstrap-select')) return 'covered-picker';
      for (let el = hit; el; el = el.parentElement) {
        if (['fixed','sticky'].includes(window.getComputedStyle(el).position)) return 'covered-fixed';
      }
      return 'covered-other';
    }
    return 'covered';
  }
  const visible = (node, clip) => visibilityIssue(node, clip) === null;
  if (location.href !== url || window !== window.top) return 'document';
  if (!select.isConnected || !select.multiple || select.closest(blocked)) return 'native';
  if (button.hasAttribute('data-id') && (!select.id || button.dataset.id !== select.id)) return 'association';
  const closed = !root.matches('.open,.show');
  if (closed && (!/^https:\/\/registarcena\.rgz\.gov\.rs\/RCN\/IzdavanjePodatakaProfKorak1(?:\/[0-9]+\/[0-9]+)?$/.test(url)
    || !select.id || button.dataset.id !== select.id || !button.matches('[data-toggle="dropdown"]')
    || button.matches('[onclick],[formaction],[formtarget],[popovertarget],[aria-expanded="true"]')
    || box.matches('[aria-expanded="true"]') || menu.matches('.show') || query || label
    || !['read','open'].includes(operation))) return 'root';
  if (select.parentElement !== root || !root.matches('.bootstrap-select') || !one(root, 'select', select)) return 'root';
  // Bootstrap 3.2 + bootstrap-select 1.12 expose expansion on the list itself.
  const legacyOpen = !button.hasAttribute('aria-expanded') && root.matches('.btn-group.open')
    && button.matches('[data-toggle="dropdown"][role="button"][data-id]')
    && menu.matches('.open[role="combobox"]') && box.matches('ul.dropdown-menu.inner[aria-expanded="true"]');
  if (!one(root, 'button.dropdown-toggle', button) || button.parentElement !== root
    || button.type !== 'button' || button.matches(':disabled')
    || (!closed && !legacyOpen && button.getAttribute('aria-expanded') !== 'true')) return 'toggle';
  if (!one(root, ':scope > .dropdown-menu', menu) || !one(root, 'input', search) || !one(root, '[role="listbox"]:not(select)', box)
    || search.parentElement?.parentElement !== menu || !search.parentElement.matches('.bs-searchbox')
    || box.parentElement !== menu || !box.matches('ul.inner,div.inner') || menu.querySelector('textarea,select,[contenteditable]')) return 'menu';
  if (!closed && search !== document.activeElement) return 'search-focus';
  if (search.value !== query) return 'search-query';
  if (search.readOnly || search.matches(':disabled')
    || !['text', 'search'].includes(search.type) || !['', 'off'].includes(search.autocomplete)
    || ![null, 'combobox', 'textbox', 'searchbox'].includes(search.getAttribute('role'))
    || search.getAttribute('aria-label') !== 'Search') return 'search';
  if (!visible(button)) return 'toggle-visibility';
  const issue = visibilityIssue(search);
  if (!closed && issue) return `search-${issue}`;
  if (!select.options.length || select.options.length > 10000) return 'catalog-size';
  for (const node of [search, button]) {
    for (const key of ['aria-controls', 'aria-owns']) {
      if (node.hasAttribute(key) && (!box.id || node.getAttribute(key) !== box.id)) return 'association';
    }
  }
  const lists = menu.querySelectorAll('ul.inner');
  const list = lists[0];
  if (lists.length !== 1 || (list !== box && list.parentElement !== box)) return 'layout';
  const fields = [button.getAttribute('data-id'), search.type];
  const tags = ['button-data-id', 'search-type'];
  for (const [part,node] of Object.entries({root, button, menu, search, box, select})) {
    if (node.id && (!/^[\w:.-]{1,128}$/.test(node.id) || !one(document, `[id="${node.id}"]`, node))) return 'id';
    for (const key of ['id', 'name', 'aria-label', 'aria-description', 'autocomplete', 'placeholder', 'role', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns']) {
      fields.push(node.getAttribute(key)); tags.push(`${part}-${key}`);
    }
    for (const id of [node.getAttribute('aria-labelledby'), node.getAttribute('aria-describedby')].join(' ').split(/\s+/).filter(Boolean)) {
      if (!/^[\w:.-]{1,128}$/.test(id) || document.querySelectorAll(`[id="${id}"]`).length !== 1) return 'label';
      fields.push(document.getElementById(id).textContent); tags.push(`${part}-reference`);
    }
    for (const item of node.labels || []) { fields.push(item.textContent); tags.push(`${part}-label`); }
    if (node !== button) { fields.push(node.getAttribute('title')); tags.push(`${part}-title`); }
  }
  const caption = [button.textContent, button.getAttribute('title')];
  const options = Array.from(select.options, option => ({
    label: option.label, selected: option.selected,
    disabled: option.matches(':disabled') || Boolean(option.closest('[aria-disabled="true" i],.disabled,optgroup:disabled')),
    hidden: Boolean(option.closest('option:is([hidden],.hidden,[data-hidden="true"],[aria-hidden="true"]),optgroup:is([hidden],.hidden,[aria-hidden="true"])'))
      || option.style.display === 'none' || option.style.visibility === 'hidden',
  }));
  const state = { fields, caption, options, closed, tags };
  // The debugger can reorder keys on both legs of the round trip.
  const serialize = value => JSON.stringify(value, ['closed', 'fields', 'caption', 'options', 'label', 'selected',
    'disabled', 'hidden', 'hit', 'visible', 'verified']);
  if (operation === 'open') {
    if (!closed || serialize(state) !== serialize(expected)) return null;
    button.click();
    return true;
  }
  if (operation === 'search') {
    if (serialize(state) !== serialize(expected)) return null;
    search.value = label;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (!label) return state;
  // Legacy bootstrap-select keeps filtered rows in the DOM. Require full index parity.
  const large = list.childElementCount > 512;
  if (large && (list.childElementCount !== options.length || !root.matches('.btn-group.open')
      || !list.matches('ul.dropdown-menu.inner') || select.id !== 'MainContent_ddlUlica'
      || select.name !== 'ctl00$MainContent$ddlUlica' || query !== label
      || !/^https:\/\/registarcena\.rgz\.gov\.rs\/RCN\/IzdavanjePodatakaProfKorak1(?:\/[0-9]+\/[0-9]+)?$/.test(url))) return 'option-limit';
  let position = 0, candidates = 0;
  const hits = [];
  for (const row of list.children) {
    const a = row.querySelector(':scope > a[role="option"]');
    const text = a?.querySelector(':scope > span.text');
    if (!text || !one(row, '[role="option"]', a) || !one(a, 'span.text', text) || text.childElementCount) return 'option-layout';
    if (large) {
      if (!row.matches('li')) return 'option-row';
      if (!row.hasAttribute('data-original-index')) return 'option-no-index';
      if (row.getAttribute('data-original-index') !== String(position)) return 'option-index';
      const native = select.options[position];
      const expectedLabel = options[position++].label;
      // The option.label getter folds HTML whitespace. Never normalize a click target.
      if (text.textContent !== expectedLabel && (expectedLabel === label || native.hasAttribute('label')
          || text.textContent !== native.textContent
          || text.textContent.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '') !== expectedLabel)) return 'option-text';
      if (!(row.classList.contains('hidden') && getComputedStyle(row).display === 'none')
          && ++candidates > 512) return 'option-limit';
    }
    if (text.textContent !== label) continue;
    if (!row.matches('li') || a.matches('[href],[download],[target],[onclick],[aria-label],[aria-labelledby],[aria-describedby],[title],[disabled]') || a.textContent.trim() !== label
      || a.querySelector('button,input,a,select,textarea,[onclick],[role]')) return 'option-layout';
    const selected = a.getAttribute('aria-selected');
    const marked = row.classList.contains('selected') || a.classList.contains('selected');
    if (![null, 'true', 'false'].includes(selected) || (selected === 'false' && marked)
      || (marked || selected === 'true') !== options.find(o => o.label === label)?.selected) return 'option-state';
    hits.push(a);
    state.hit = { label: text.textContent, visible: visible(text, box.getBoundingClientRect()),
      verified: a === candidate, disabled: Boolean(a.closest(blocked)) };
  }
  if (hits.length !== 1) return hits.length ? 'option-duplicate' : 'option-missing';
  if (state.hit.disabled) return 'option-disabled';
  if (!state.hit.visible) return 'option-visibility';
  if (operation === 'candidate') return hits[0];
  if (!state.hit.verified) return 'option-changed';
  if (operation === 'choose') {
    if (serialize(state) !== serialize(expected)) return null;
    hits[0].click();
    return true;
  }
  return state;
}

// Resolve actual DOM identities, not page-controlled ids or identical markup.
// The same handles are checked synchronously again inside each mutation.
export async function inspectPicker(session, scope, live, descriptor, query = '', label = '') {
  const { sendOnce: send } = session;
  const frame = (await send('Page.getFrameTree')).frameTree.frame;
  const url = frame.url + (frame.urlFragment || '');
  requirePicker(!scope.frameId && frame.id && frame.loaderId && /^https?:\/\//.test(frame.url), 'scope');
  requirePicker(live.role === 'listbox' && live.name.trim(), 'ax');
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: frame.id, worldName: 'hermes-picker' });
  requirePicker(Number.isInteger(executionContextId), 'world');
  const { object } = await send('DOM.resolveNode', { backendNodeId: live.backendDOMNodeId, executionContextId, objectGroup: session.objectGroup });
  requirePicker(object?.objectId, 'resolve');
  const call = async (functionDeclaration, args, returnByValue) => {
    const response = await send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration, arguments: args, returnByValue, silent: true });
    requirePicker(!response.exceptionDetails && response.result, 'probe');
    if (typeof response.result.value === 'string') throw new PickerError(response.result.value);
    return response.result;
  };
  const nodes = [], ids = [];
  for (let i = 0; i < 5; i++) {
    const { objectId } = await call(pickerNode.toString(), [{ value: i }], false);
    requirePicker(objectId, ['root', 'toggle', 'menu', 'search', 'box'].at(i));
    const id = (await send('DOM.describeNode', { objectId })).node.backendNodeId;
    requirePicker(Number.isSafeInteger(id) && id > 0 && !ids.includes(id), 'identity');
    ids.push(id);
    nodes.push({ objectId });
  }
  const probe = `function(expectedDescriptor, ...args) {
    if ((${descriptor.toString()}).call(this)?.picker !== expectedDescriptor) return 'descriptor';
    return (${observe.toString()})(this, ...args);
  }`;
  let candidate = { value: null };
  const args = (next, expected, operation) => [{ value: live.descriptor }, ...nodes, candidate,
    ...[url, query, next, expected, operation].map(value => ({ value }))];
  if (label) {
    const { objectId } = await call(probe, args(label, null, 'candidate'), false);
    requirePicker(objectId);
    candidate = { objectId };
  }
  const invoke = async (next, expected, operation) => (await call(probe, args(next, expected, operation), true)).value;
  const raw = await invoke(label, null, 'read');
  requirePicker(raw && JSON.stringify([raw.fields, raw.caption]).length <= 8192, 'metadata');
  const state = {
    scopeId: JSON.stringify([scope.controllerId, scope.leaseOwnerId, scope.leaseId, scope.leaseGeneration, scope.tabId,
      scope.frameId, scope.documentGeneration, frame.id, frame.loaderId, url]),
    targetId: JSON.stringify([live.backendDOMNodeId, ids, raw.fields]), complete: true, options: raw.options,
  };
  if (raw.closed) requirePicker(['Улица', 'Подврста непокретности'].includes(live.name), 'scope');
  live.picker = { tags: raw.tags, closed: raw.closed, state, caption: raw.caption, url, hit: raw.hit ?? null };
  return async (operation, next) => requirePicker(await invoke(next, raw, operation) === true);
}

export function pickerIdentity(live, values) {
  const { state, caption, url } = live.picker;
  const [, , fields] = JSON.parse(state.targetId);
  if (live.picker.closed) {
    for (const [items, code] of [[fields, 'policy-field'], [caption, 'policy-caption'], [values, 'policy-choice']]) {
      const index = items.findIndex((name, i) => {
        // ASP.NET naming-container delimiters, not currency. Keep raw identity and approval.
        if (items === fields && live.picker.tags?.[i] === 'select-name'
            && /^https:\/\/registarcena\.rgz\.gov\.rs\/RCN\/IzdavanjePodatakaProfKorak1(?:\/[0-9]+\/[0-9]+)?$/.test(url)) {
          const part = live.name === 'Улица' ? 'ddlUlica'
            : live.name === 'Подврста непокретности' ? 'ddlPodvrstaNepokretnosti' : null;
          if (part && fields[live.picker.tags.indexOf('select-id')] === 'MainContent_' + part
              && name === 'ctl00$MainContent$' + part) name = name.replaceAll('$', '_');
        }
        return name && yoloProtectedTarget({ name });
      });
      if (index >= 0) throw new PickerError(items === fields ? `policy-field-${live.picker.tags?.[index]}-${pickerFieldReason(items[index])}` : code);
    }
  }
  requirePicker(classifyBrowserControlAction({ action: 'browser_select', arguments: { values }, currentUrl: url,
    target: { name: [...fields, ...caption].join(' ') } }).reason === 'multi-select', 'policy-combined');
  requirePicker(state.options.every(o => !o.selected || values.includes(o.label)), 'selection-extra');
  try { return createPickerPlan(state, values); } catch {
    // Diagnostics only. Never repair or retry a rejected plan.
    const labels = new Map(state.options.map(o => [o.label, o]));
    requirePicker(state.options.every(o => o.label?.trim()), 'catalog-blank');
    requirePicker(labels.size === state.options.length, 'catalog-duplicate');
    for (const label of values) {
      requirePicker(labels.has(label), 'catalog-missing');
      requirePicker(!labels.get(label).disabled, 'catalog-disabled');
      requirePicker(!labels.get(label).hidden, 'catalog-hidden');
    }
    throw new PickerError('binding');
  }
}

export async function runPicker(expected, labels, inspect) {
  let step = expected.pickerPlan;
  requirePicker(expected.pickerPermitted() && step && (step.done || JSON.stringify(step.binding.values) === JSON.stringify(labels)));
  let query = '';
  let caption = expected.picker.caption;
  const access = () => {
    requirePicker(expected.pickerPermitted() === true, 'permission');
    return { approvedBinding: expected.pickerPlan.binding, permitted: true };
  };
  const read = async (label, changed = false) => {
    const { live, mutate } = await inspect(query, label);
    requirePicker(live.picker && sameSelectIdentity(expected, selectIdentity(live, labels)));
    pickerIdentity(live, labels);
    if (!changed) requirePicker(JSON.stringify(live.picker.caption) === JSON.stringify(caption));
    caption = live.picker.caption;
    return { state: live.picker.state, hit: live.picker.hit, mutate };
  };
  let stage;
  try {
    if (!step.done && expected.picker.closed) {
      stage = 'dispatch';
      const { live, mutate } = await inspect('', '');
      requirePicker(sameSelectIdentity(expected, selectIdentity(live, labels)) &&
        JSON.stringify(live.picker) === JSON.stringify(expected.picker) && access().approvedBinding === step.binding);
      await mutate('open', '');
      await new Promise(resolve => setTimeout(resolve, 150));
      // Wait only for the fixed RGZ street overlay to clear. Never reopen or replay input.
      const deadline = performance.now() + 2200;
      let settling = false, clear = 0;
      for (let probe = 0; ; probe++) {
        requirePicker(access().approvedBinding === step.binding);
        try {
          const opened = await read('');
          requirePicker(JSON.stringify(opened.state) === JSON.stringify(expected.picker.state));
          if (!settling || ++clear === 2) break;
        } catch (error) {
          if (!(error instanceof PickerError) || error.reason !== 'search-covered-fixed') throw error;
          settling = true;
          clear = 0;
        }
        if (probe >= 10 || performance.now() >= deadline) throw new PickerError('search-covered-fixed');
        await new Promise(resolve => setTimeout(resolve, 170));
      }
    }
    while (!step.done) {
      stage = 'search';
      const next = step.next;
      const before = await read('');
      requirePicker(JSON.stringify(before.state) === JSON.stringify(expected.picker.state) && access().approvedBinding === step.binding);
      await before.mutate('search', next);
      query = next;
      stage = 'match';
      const hit = await read(next);
      const grant = access();
      let verify;
      try { verify = step.match(hit.state, [hit.hit], grant); } catch { throw new PickerError('state-drift'); }
      stage = 'choose';
      await hit.mutate('choose', next);
      stage = 'verify';
      const after = await read(next, true);
      const current = access();
      try { step = verify(after.state, current); } catch { throw new PickerError('state-drift'); }
      expected = { ...expected, picker: { ...expected.picker, state: after.state } };
    }
  } catch (error) {
    throw new PickerError(error instanceof PickerError ? error.reason : 'transport', stage);
  }
  return { status: 'selected' };
}