export const SHORT_LABEL_MAX = 32;
export const TOLERANCE_PX = 1.5;

export const FINDING_KINDS = Object.freeze([
  'overlap',
  'clipped-label',
  'truncated-label',
  'label-spills',
  'wrapped-label',
  'clipped-placeholder',
  'cut-off',
  'outside-row',
  'outside-viewport',
  'page-scrolls-sideways',
  'sideways-scroll',
  'grid-wrap',
  'raw-markup',
  'icon-button-unlabelled',
]);

export const RAW_MARKUP = /\*\*\S|\S\*\*|<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|&(?:lt|gt|amp|quot|nbsp|#\d+);|```|\]\((?:https?:|\/)|^#{1,6}\s/im;

export function collectLayoutSnapshot() {
  const CONTROL = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="switch"]';
  const LAYER = 'dialog, [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], [popover]';
  const NO_TEXT_SCAN = 'pre, code, kbd, samp, textarea, script, style, noscript, svg, [contenteditable="true"], template';
  const SCROLL_OK = 'pre, code, table, .md-table-wrap, [role="tablist"], .code-block, .markdown-table, .attachment-float-track';
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const describe = (el) => {
    if (!el || el === document.body) return 'body';
    if (el.id) return `#${el.id}`;
    const classes = [...el.classList].filter((name) => !/^(is-|has-)/.test(name)).slice(0, 2);
    const own = `${el.tagName.toLowerCase()}${classes.map((name) => `.${name}`).join('')}`;
    let anchor = el.parentElement;
    while (anchor && !anchor.id) anchor = anchor.parentElement;
    return anchor ? `#${anchor.id} ${own}` : own;
  };
  const shown = (el) => {
    if (!el.isConnected) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const box = (rect) => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
  const intersect = (a, b) => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
  const empty = (r) => r.right - r.left <= 0.5 || r.bottom - r.top <= 0.5;
  const viewport = { left: 0, top: 0, right: vw, bottom: vh };
  const clipsX = (cs) => cs.overflowX !== 'visible';
  const clipsY = (cs) => cs.overflowY !== 'visible';
  const visibleRect = (el) => {
    let rect = box(el.getBoundingClientRect());
    let node = el.parentElement;
    while (node && node !== document.documentElement) {
      const cs = window.getComputedStyle(node);
      if (cs.position === 'fixed') {
        if (clipsX(cs) || clipsY(cs)) rect = intersect(rect, box(node.getBoundingClientRect()));
        break;
      }
      if (clipsX(cs) || clipsY(cs)) {
        const nb = box(node.getBoundingClientRect());
        rect = intersect(rect, {
          left: clipsX(cs) ? nb.left : -Infinity,
          right: clipsX(cs) ? nb.right : Infinity,
          top: clipsY(cs) ? nb.top : -Infinity,
          bottom: clipsY(cs) ? nb.bottom : Infinity,
        });
      }
      node = node.parentElement;
    }
    return intersect(rect, viewport);
  };
  const layerOf = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      if (node.matches(LAYER)) return node;
      const cs = window.getComputedStyle(node);
      if (cs.position === 'fixed' || cs.position === 'sticky') return node;
      if (cs.position === 'absolute' && cs.zIndex !== 'auto') return node;
      node = node.parentElement;
    }
    return document.body;
  };
  const horizontalClipAncestor = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const cs = window.getComputedStyle(node);
      if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') return node;
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return null;
      if (cs.position === 'fixed') return null;
      node = node.parentElement;
    }
    return null;
  };
  const scrollsSideways = (el) => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const cs = window.getComputedStyle(node);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && node.scrollWidth > node.clientWidth + 1) return true;
      node = node.parentElement;
    }
    return false;
  };
  const controlText = (el) => {
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
      else if (node.nodeType === Node.ELEMENT_NODE && !node.matches('svg, img, .sr-only, [aria-hidden="true"]') && shown(node)) text += controlText(node);
    }
    return text.replace(/\s+/g, ' ').trim();
  };

  const controls = [];
  const icons = [];
  const placeholders = [];
  for (const el of document.querySelectorAll(CONTROL)) {
    if (!shown(el)) continue;
    const vis = visibleRect(el);
    if (empty(vis)) continue;
    const full = box(el.getBoundingClientRect());
    const parent = el.parentElement;
    const parentStyle = parent ? window.getComputedStyle(parent) : null;
    const rowParent = parentStyle && /flex|grid/.test(parentStyle.display) && !/column/.test(parentStyle.flexDirection) ? box(parent.getBoundingClientRect()) : null;
    const clipper = horizontalClipAncestor(el);
    const cs = window.getComputedStyle(el);
    controls.push({
      el,
      target: describe(el),
      layer: layerOf(el),
      visible: vis,
      full,
      rowParent: rowParent && !scrollsSideways(el) && cs.position !== 'absolute' && cs.position !== 'fixed' ? { target: describe(parent), ...rowParent } : null,
      clip: clipper && !scrollsSideways(el) ? { target: describe(clipper), ...box(clipper.getBoundingClientRect()) } : null,
      inSidewaysScroller: scrollsSideways(el),
    });
    if (el.matches('button, [role="button"]') && !controlText(el) && el.querySelector('svg, img, [data-icon]')) {
      const srText = [...el.querySelectorAll('.sr-only')].map((node) => node.textContent.trim()).join(' ').trim();
      icons.push({
        target: describe(el),
        name: el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') ? 'labelledby' : '') || srText || el.getAttribute('title') || '',
        tip: el.getAttribute('title') || el.dataset.tip || (el.getAttribute('aria-describedby') || '').split(/\s+/).map((id) => document.getElementById(id)).filter((node) => node?.getAttribute('role') === 'tooltip').map((node) => node.textContent.trim()).join(' '),
      });
    }
    if ((el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') && el.placeholder && !el.value) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.font = cs.font || `${cs.fontSize} ${cs.fontFamily}`;
      const textWidth = ctx.measureText(el.placeholder).width;
      const available = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      placeholders.push({ target: describe(el), text: el.placeholder, textWidth, available });
    }
  }

  const overlaps = [];
  for (let i = 0; i < controls.length; i += 1) {
    for (let j = i + 1; j < controls.length; j += 1) {
      const a = controls[i];
      const b = controls[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const hit = intersect(a.visible, b.visible);
      if (empty(hit)) continue;
      overlaps.push({
        a: a.target,
        b: b.target,
        width: hit.right - hit.left,
        height: hit.bottom - hit.top,
        sameLayer: a.layer === b.layer,
      });
    }
  }

  const texts = [];
  const walker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_ELEMENT);
  for (let el = walker.nextNode(); el; el = walker.nextNode()) {
    if (el.matches(NO_TEXT_SCAN) || el.closest(NO_TEXT_SCAN)) continue;
    const own = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (!own.length) continue;
    if (!shown(el)) continue;
    if (el.closest('.sr-only')) continue;
    const vis = visibleRect(el);
    if (empty(vis)) continue;
    const cs = window.getComputedStyle(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5);
    if (!rects.length) continue;
    const tops = [];
    for (const rect of rects) {
      if (!tops.some((top) => Math.abs(top - rect.top) < rect.height * 0.5)) tops.push(rect.top);
    }
    const textBox = box(range.getBoundingClientRect());
    const blockish = cs.display !== 'inline';
    const owner = blockish ? el : (el.parentElement || el);
    const ownerBox = box(owner.getBoundingClientRect());
    const control = el.closest('button, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="switch"], summary, label, select, .chip, [class*="pill"], [class*="badge"]');
    const clipper = horizontalClipAncestor(el);
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    texts.push({
      target: describe(el),
      text: text.slice(0, 160),
      length: text.length,
      whiteSpace: cs.whiteSpace,
      textOverflow: cs.textOverflow,
      overflowX: cs.overflowX,
      blockish,
      scrollWidth: blockish ? el.scrollWidth : 0,
      clientWidth: blockish ? el.clientWidth : 0,
      lines: tops.length,
      inControl: Boolean(control),
      heading: el.matches('h1, h2, h3, h4, h5, h6, [role="heading"], legend'),
      descriptive: el.matches('small, p, [class*="hint"], [class*="desc"], [class*="detail"], [class*="note"], [class*="help"], [class*="meta"], [class*="sub"]'),
      textBox,
      ownerBox,
      clip: clipper && !scrollsSideways(el) ? { target: describe(clipper), ...box(clipper.getBoundingClientRect()) } : null,
      inSidewaysScroller: scrollsSideways(el),
      ownEllipsis: cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible',
    });
  }

  const markup = [];
  const textWalker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT);
  for (let node = textWalker.nextNode(); node; node = textWalker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest(NO_TEXT_SCAN)) continue;
    const value = node.textContent;
    if (!value.trim()) continue;
    if (!shown(parent)) continue;
    markup.push({ target: describe(parent), text: value.trim().slice(0, 200) });
  }

  const grids = [];
  const flowItems = (el) => {
    const items = [];
    for (const child of el.children) {
      const cs = window.getComputedStyle(child);
      if (cs.display === 'none' || /^(SCRIPT|TEMPLATE|STYLE)$/.test(child.tagName)) continue;
      if (cs.display === 'contents') { items.push(...flowItems(child)); continue; }
      if (cs.position === 'absolute' || cs.position === 'fixed') continue;
      items.push({ child, cs });
    }
    return items;
  };
  for (const el of document.querySelectorAll('body *')) {
    const cs = window.getComputedStyle(el);
    if (cs.display !== 'grid' && cs.display !== 'inline-grid') continue;
    if (cs.gridTemplateAreas && cs.gridTemplateAreas !== 'none') continue;
    if (/column|dense/.test(cs.gridAutoFlow)) continue;
    if (!shown(el) || empty(visibleRect(el))) continue;
    const columns = cs.gridTemplateColumns.split(/\s+(?![^[]*\])/).filter((token) => token && !token.startsWith('[') && token !== 'none').length;
    if (columns < 2) continue;
    const items = flowItems(el);
    if (items.length <= columns) continue;
    const placed = items.some(({ cs: itemStyle }) => [itemStyle.gridColumnStart, itemStyle.gridColumnEnd, itemStyle.gridRowStart, itemStyle.gridRowEnd].some((value) => value && value !== 'auto'));
    const STATE = /^(is-|has-)|^(selected|active|current|checked|disabled|open|pressed|on|off|focused|hover)$/;
    const kinds = new Set(items.map(({ child }) => `${child.tagName}.${[...child.classList].filter((name) => !STATE.test(name)).sort().join('.')}`));
    grids.push({ target: describe(el), columns, items: items.length, placed, mixed: kinds.size > 1, children: items.slice(0, 6).map(({ child }) => describe(child)) });
  }

  const scrollers = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = window.getComputedStyle(el);
    if (!/(auto|scroll)/.test(cs.overflowX)) continue;
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    if (!shown(el)) continue;
    scrollers.push({ target: describe(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, allowed: el.matches(SCROLL_OK) || Boolean(el.closest(SCROLL_OK)) });
  }

  return {
    viewport: { width: vw, height: vh },
    documentScrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    controls: controls.map(({ el: _el, layer: _layer, ...rest }) => rest),
    overlaps,
    texts,
    markup,
    scrollers,
    grids,
    icons,
    placeholders,
  };
}

export function normalizeUiText(text) {
  return String(text || '').replace(/\s+/g, ' ').replace(/[\s.…:]+$/u, '').trim().toLocaleLowerCase();
}

function isLongText(text, longTexts) {
  return longTexts.some((long) => text.includes(long.slice(0, 24)) || long.includes(text.replace(/…$/, '').slice(0, 24)));
}

export function judgeLayout(snapshot, { longTexts = [], uiStrings = null, tolerance = TOLERANCE_PX } = {}) {
  const findings = [];
  const isUi = (text) => (uiStrings ? uiStrings.has(normalizeUiText(text)) : true);
  const add = (kind, target, detail) => findings.push({ kind, target, detail });
  const width = snapshot.viewport.width;

  for (const pair of snapshot.overlaps || []) {
    if (!pair.sameLayer) continue;
    if (pair.width <= tolerance + 1 || pair.height <= tolerance + 1) continue;
    add('overlap', `${pair.a} × ${pair.b}`, `controls overlap by ${Math.round(pair.width)}×${Math.round(pair.height)}px`);
  }

  for (const item of snapshot.texts || []) {
    const long = isLongText(item.text, longTexts);
    const overflows = item.blockish && item.scrollWidth > item.clientWidth + tolerance;
    if (overflows && item.ownEllipsis) {
      if ((item.inControl || item.heading) && !long && isUi(item.text)) {
        add('truncated-label', item.target, `"${item.text}" is cut to "…" (${item.scrollWidth}px of text in ${item.clientWidth}px)`);
      }
    } else if (overflows && item.overflowX !== 'visible' && !item.inSidewaysScroller) {
      add('clipped-label', item.target, `"${item.text}" is cut off (${item.scrollWidth}px of text in ${item.clientWidth}px)`);
    }
    if (!item.ownEllipsis && item.lines === 1 && item.whiteSpace !== 'normal' && !item.inSidewaysScroller) {
      const spill = Math.max(item.textBox.right - item.ownerBox.right, item.ownerBox.left - item.textBox.left);
      if (spill > tolerance && item.overflowX === 'visible') {
        add('label-spills', item.target, `"${item.text}" runs ${Math.round(spill)}px past its box`);
      }
    }
    if (item.clip && !item.ownEllipsis && !long) {
      const cut = Math.max(item.textBox.right - item.clip.right, item.clip.left - item.textBox.left);
      if (cut > tolerance) add('clipped-label', item.target, `"${item.text}" is cut ${Math.round(cut)}px by ${item.clip.target}`);
    }
    if (item.inControl && !item.descriptive && item.lines > 1 && !long && item.length <= SHORT_LABEL_MAX) {
      add('wrapped-label', item.target, `"${item.text}" wraps onto ${item.lines} lines`);
    }
  }

  for (const item of snapshot.placeholders || []) {
    if (item.textWidth > item.available + tolerance) {
      add('clipped-placeholder', item.target, `placeholder "${item.text}" needs ${Math.round(item.textWidth)}px but has ${Math.round(item.available)}px`);
    }
  }

  for (const control of snapshot.controls || []) {
    if (control.inSidewaysScroller) continue;
    if (control.full.right > width + tolerance || control.full.left < -tolerance) {
      add('outside-viewport', control.target, `control reaches ${Math.round(control.full.left)}–${Math.round(control.full.right)}px in a ${width}px panel`);
      continue;
    }
    if (control.clip) {
      const cut = Math.max(control.full.right - control.clip.right, control.clip.left - control.full.left);
      if (cut > tolerance) {
        add('cut-off', control.target, `control is cut ${Math.round(cut)}px by ${control.clip.target}`);
        continue;
      }
    }
    if (control.rowParent) {
      const out = Math.max(control.full.right - control.rowParent.right, control.rowParent.left - control.full.left);
      if (out > tolerance) add('outside-row', control.target, `control sticks out of ${control.rowParent.target} by ${Math.round(out)}px`);
    }
  }

  if (snapshot.documentScrollWidth > width + tolerance) {
    add('page-scrolls-sideways', 'document', `page is ${snapshot.documentScrollWidth}px wide in a ${width}px panel`);
  }
  for (const scroller of snapshot.scrollers || []) {
    if (scroller.allowed) continue;
    add('sideways-scroll', scroller.target, `scrolls sideways (${scroller.scrollWidth}px of content in ${scroller.clientWidth}px)`);
  }

  for (const grid of snapshot.grids || []) {
    if (grid.placed || !grid.mixed) continue;
    add('grid-wrap', grid.target, `${grid.items} different children in ${grid.columns} grid columns, so ${grid.items - grid.columns} wrap onto a new row (${grid.children.join(', ')})`);
  }

  for (const item of snapshot.markup || []) {
    if (RAW_MARKUP.test(item.text)) add('raw-markup', item.target, `shows raw markup: "${item.text.slice(0, 80)}"`);
  }

  for (const icon of snapshot.icons || []) {
    const missing = [icon.name ? '' : 'a label', icon.tip ? '' : 'a tooltip'].filter(Boolean);
    if (missing.length) add('icon-button-unlabelled', icon.target, `icon-only button has no ${missing.join(' or ')}`);
  }

  const seen = new Set();
  return findings.filter((finding) => {
    const key = `${finding.kind}|${finding.target}|${finding.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
