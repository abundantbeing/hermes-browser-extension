import { redactSensitiveText } from './browser-context-protocol.mjs';

// Serialized into an isolated world. No page-provided selectors, functions or arguments.
function readPopup() {
  if (this !== document.activeElement) return null;
  const menu = this.parentElement?.matches('.bs-searchbox') && this.parentElement.parentElement;
  if (!menu || !menu.matches('.dropdown-menu') || !menu.parentElement?.matches('.bootstrap-select:is(.open,.show)')
    || menu.querySelectorAll('.bs-searchbox').length !== 1 || menu.querySelectorAll('input').length !== 1) return null;
  const boxes = menu.querySelectorAll('[role="listbox"]');
  const box = boxes[0];
  if (boxes.length !== 1 || box.parentElement !== menu || !box.matches('ul.inner, div.inner')) return null;
  const lists = menu.querySelectorAll('ul.inner');
  const list = lists[0];
  if (lists.length !== 1 || (list !== box && list.parentElement !== box)) return null;
  if (!this.matches('input:not(:disabled)') || !['search', 'text'].includes(this.type)
    || this.readOnly || this.closest('[contenteditable]') || menu.querySelector('[contenteditable], textarea, select')
    || !['', 'off'].includes(this.autocomplete)) return null;
  // Mirror sensitive ref descriptors inside the isolated world; never return control metadata.
  const sensitive = /password|passwd|passcode|one.?time|otp|verification.?code|security.?code|two.?factor|2fa|credit.?card|card.?number|cvv|cvc|expiry|payment|billing|token|api.?key|secret|private.?key|seed.?phrase|recovery.?phrase|wallet|cc-/i;
  const native = menu.parentElement.querySelectorAll(':scope > select');
  if (native.length > 1) return null;
  function uniqueId(id) {
    return /^[a-zA-Z0-9_:.-]{1,128}$/.test(id) && document.querySelectorAll(`[id="${id}"]`).length === 1;
  }
  if (box.id && !uniqueId(box.id)) return null;
  for (const control of [this, box, ...native]) {
    const labelledBy = control.getAttribute('aria-labelledby');
    if (labelledBy && (!uniqueId(labelledBy) || sensitive.test(document.getElementById(labelledBy).textContent))) return null;
    for (const key of ['autocomplete', 'id', 'name', 'aria-label', 'placeholder', 'title']) {
      if (sensitive.test(control.getAttribute(key) || '')) return null;
    }
    for (const label of control.labels || []) if (sensitive.test(label.textContent)) return null;
  }
  for (const key of ['aria-controls', 'aria-owns']) {
    if (this.hasAttribute(key) && (!box.id || this.getAttribute(key) !== box.id)) return null;
  }
  function visible(el, clip = null) {
    if (el.closest('[hidden], [inert], [aria-hidden="true"], .hidden')) return false;
    for (let node = el; node; node = node.parentElement) {
      const css = window.getComputedStyle(node);
      if (css.display === 'none' || css.visibility !== 'visible' || css.opacity === '0'
        || css.contentVisibility === 'hidden') return false;
    }
    const rect = el.getBoundingClientRect();
    const x = (rect.left + rect.right) / 2;
    const y = (rect.top + rect.bottom) / 2;
    if (!(rect.right > rect.left && rect.bottom > rect.top && x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) return false;
    if (clip && !(x >= clip.left && x < clip.right && y >= clip.top && y < clip.bottom)) return false;
    return el.contains(document.elementFromPoint(x, y));
  }
  if (!visible(this)) return null;
  const clip = box.getBoundingClientRect();
  const activeId = this.getAttribute('aria-activedescendant') || box.getAttribute('aria-activedescendant');
  if (box.getAttribute('aria-activedescendant') && box.getAttribute('aria-activedescendant') !== activeId) return null;
  if (activeId && !uniqueId(activeId)) return null;
  let matched = false;
  const options = [];
  if (list.childElementCount > 512) return null;
  for (const row of list.children) {
    const option = row.querySelector(':scope > a[role="option"]');
    const label = option?.querySelector(':scope > span.text');
    if (!label || !visible(label, clip)) continue;
    if (row.querySelectorAll('[role="option"]').length !== 1 || option.querySelectorAll('span.text').length !== 1) return null;
    if (options.length >= 8 || label.childElementCount || label.childNodes.length !== 1) return null;
    const name = label.textContent.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 96 || sensitive.test(name)) return null;
    if (options.some(item => item.name === name)) return null;
    const flag = key => row.classList.contains(key) || option.classList.contains(key);
    const selected = option.getAttribute('aria-selected');
    if (![null, 'true', 'false'].includes(selected) || (selected === 'false' && flag('selected'))) return null;
    const active = activeId ? option.id === activeId : flag('active');
    if (flag('active') && !active) return null;
    matched ||= active;
    options.push({ name, active, selected: flag('selected') || selected === 'true' });
  }
  if (activeId && !matched) return null;
  return options.filter(o => o.active).length > 1 ? null : options;
}

export async function focusedPopupText(send, snapshot) {
  const focused = snapshot.nodes.filter(n => n.focused);
  const search = focused[0];
  if (focused.length !== 1 || search.frameId || search.axName !== 'Search'
    || !['textbox', 'searchbox'].includes(search.role) || search.inputType || search.disabled
    || (search.autocomplete && !['off', 'none', 'list', 'both'].includes(search.autocomplete))) return '';
  const frame = (await send('Page.getFrameTree'))?.frameTree?.frame;
  if (!frame?.id || frame.url + (frame.urlFragment || '') !== snapshot.url) return '';
  const { executionContextId } = await send('Page.createIsolatedWorld', {
    frameId: frame.id, worldName: 'hermes-picker-snapshot',
  });
  if (!Number.isInteger(executionContextId)) return '';
  const { object } = await send('DOM.resolveNode', { backendNodeId: search.backendDOMNodeId, executionContextId });
  if (!object?.objectId) return '';
  try {
    const result = await send('Runtime.callFunctionOn', {
      objectId: object.objectId, functionDeclaration: readPopup.toString(), returnByValue: true, silent: true,
    });
    const options = result?.result?.value;
    if (result?.exceptionDetails || !Array.isArray(options) || !options.length) return '';
    return ['Focused Search popup (visible options):', ...options.map(({ name, active, selected }) =>
      `${JSON.stringify(redactSensitiveText(name))} active=${active} selected=${selected}`)].join('\n');
  } finally {
    await send('Runtime.releaseObject', { objectId: object.objectId });
  }
}
