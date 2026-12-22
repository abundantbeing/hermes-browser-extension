import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { renderChatOnlyToggle } from '../extension/lib/chat-only-toggle.mjs';

const root = new URL('../extension/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const html = read('sidepanel.html');
const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((match) => match[1]);
const form = html.slice(html.indexOf('<form id="composer"'), html.indexOf('</form>') + '</form>'.length);
const themes = [...new Set([...sheets.map(read).join('\n').matchAll(/data-hermes-theme="([\w-]+)"/g)].map((match) => match[1]))];

function splitList(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function parseRules(css, sheet) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectorText, body], index) => ({
    sheet,
    index,
    selectors: splitList(selectorText.replace(/\s+/g, ' ').trim()),
    decls: body.split(';').map((decl) => decl.trim()).filter(Boolean).map((decl) => {
      const at = decl.indexOf(':');
      const raw = decl.slice(at + 1).trim();
      return { prop: decl.slice(0, at).trim(), value: raw.replace(/\s*!important$/, ''), important: /!important$/.test(raw) };
    }),
  }));
}

const RULES = sheets.flatMap((href, order) => parseRules(read(href), order).map((rule) => ({ ...rule, order })));

function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

function specificity(selector) {
  let a = 0;
  let b = 0;
  let c = 0;
  let rest = '';
  for (let i = 0; i < selector.length; i += 1) {
    const fn = /^:(is|not|has|where)\(/.exec(selector.slice(i));
    if (fn) {
      const end = closing(selector, i + fn[0].length - 1);
      if (fn[1] !== 'where') {
        const inner = splitList(selector.slice(i + fn[0].length, end)).map(specificity);
        const best = inner.reduce((top, spec) => (compare(spec, top) > 0 ? spec : top), [0, 0, 0]);
        a += best[0];
        b += best[1];
        c += best[2];
      }
      i = end;
      continue;
    }
    rest += selector[i];
  }
  const attrs = rest.match(/\[[^\]]*\]/g) || [];
  const plain = rest.replace(/\[[^\]]*\]/g, ' ');
  a += (plain.match(/#[\w-]+/g) || []).length;
  b += attrs.length + (plain.match(/\.[\w-]+/g) || []).length + (plain.match(/(^|[^:]):[\w-]+(\([^)]*\))?/g) || []).length;
  c += (plain.match(/::[\w-]+/g) || []).length;
  c += (plain.replace(/::?[\w-]+(\([^)]*\))?|#[\w-]+|\.[\w-]+/g, ' ').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length;
  return [a, b, c];
}

function compare(x, y) {
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function matches(element, selector) {
  try {
    return element.matches(selector);
  } catch {
    return null;
  }
}

function pseudoOf(selector) {
  return /::(before|after)$/.exec(selector)?.[1] || '';
}

function lastCompound(selector) {
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (depth === 0 && /[\s>+~]/.test(ch)) cut = i + 1;
  }
  return selector.slice(cut);
}

function couldMatch(selector, target) {
  let depth = 0;
  let top = '';
  for (const ch of lastCompound(selector)) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (depth === 0) top += ch;
  }
  top = top.replace(/\[[^\]]*\]/g, '').replace(/::?[\w-]+/g, '');
  const tag = /^[a-zA-Z][\w-]*/.exec(top)?.[0];
  if (tag && tag.toLowerCase() !== target.tag) return false;
  if ((top.match(/#[\w-]+/g) || []).some((id) => id.slice(1) !== target.id)) return false;
  return (top.match(/\.[\w-]+/g) || []).every((cls) => target.classes.includes(cls.slice(1)));
}

const candidateCache = new Map();
function candidates(key, target, pseudo, props) {
  const cacheKey = `${key}:${pseudo}:${props.join(',')}`;
  if (!candidateCache.has(cacheKey)) {
    const list = [];
    for (const rule of RULES) {
      if (!rule.decls.some((decl) => props.includes(decl.prop))) continue;
      for (const selector of rule.selectors) {
        if (pseudoOf(selector) !== pseudo) continue;
        const base = pseudo ? selector.slice(0, -(pseudo.length + 2)) || '*' : selector;
        if (base.includes('::') || !couldMatch(base, target)) continue;
        list.push({ rule, selector, base, spec: specificity(selector) });
      }
    }
    candidateCache.set(cacheKey, list);
  }
  return candidateCache.get(cacheKey);
}

const TARGETS = {
  field: { tag: 'div', id: 'composerDropZone', classes: ['composer-input-wrap', 'busy-draft', 'can-steer', 'read-only-chat', 'dragging'] },
  prompt: { tag: 'textarea', id: 'promptInput', classes: [] },
};

function targetOf(element) {
  if (element.id === 'composerDropZone') return ['field', TARGETS.field];
  if (element.id === 'promptInput') return ['prompt', TARGETS.prompt];
  return [element.id, { tag: element.tagName.toLowerCase(), id: element.id, classes: [...element.classList] }];
}

function matchingDecls(element, props, pseudo = '') {
  const [key, target] = targetOf(element);
  const found = [];
  for (const { rule, selector, base, spec } of candidates(key, target, pseudo, props)) {
    if (!matches(element, base)) continue;
    for (const decl of rule.decls) {
      if (props.includes(decl.prop)) found.push({ ...decl, selector, spec, order: rule.order, index: rule.index });
    }
  }
  return found;
}

function winner(element, props, pseudo = '') {
  const found = matchingDecls(element, props, pseudo);
  found.sort((x, y) => Number(x.important) - Number(y.important) || compare(x.spec, y.spec) || x.order - y.order || x.index - y.index);
  return found.at(-1) || null;
}

function px(element, prop) {
  const decl = winner(element, [prop, prop.split('-')[0]]);
  if (!decl) return 0;
  if (decl.prop === prop) return Number.parseFloat(decl.value) || 0;
  const parts = decl.value.split(/\s+/);
  const side = { top: 0, right: 1, bottom: 2, left: 3 }[prop.split('-')[1]];
  const pick = [[0, 0, 0, 0], [0, 1, 0, 1], [0, 1, 2, 1], [0, 1, 2, 3]][parts.length - 1][side];
  return Number.parseFloat(parts[pick]) || 0;
}

const shared = new JSDOM(`<!doctype html><html><body><footer class="bottom-dock">${form}</footer></body></html>`);

function panel({ look = 'classic', theme = 'nous', mode = 'dark', wrap = '', composer = '', body = '', focus = false } = {}) {
  const { document } = shared.window;
  const page = document.documentElement;
  page.dataset.panelStyle = look;
  page.dataset.hermesTheme = theme;
  page.dataset.hermesMode = mode;
  document.body.className = body;
  const field = document.querySelector('.composer-input-wrap');
  const prompt = document.getElementById('promptInput');
  field.className = ['composer-input-wrap', ...wrap.split(' ').filter(Boolean)].join(' ');
  document.getElementById('composer').className = ['composer', ...composer.split(' ').filter(Boolean)].join(' ');
  prompt.disabled = !focus;
  if (focus) prompt.focus();
  else prompt.blur();
  return { document, field, prompt };
}

const LOOKS = ['classic', 'new'];
const STATES = [
  {},
  { focus: true },
  { wrap: 'busy-draft', body: 'turn-running', focus: true },
  { wrap: 'busy-draft can-steer', body: 'turn-running' },
  { wrap: 'read-only-chat' },
  { wrap: 'dragging' },
  { composer: 'startup-blocked' },
  { composer: 'status-stack-collapsed' },
];
const describe = (look, state) => `${look} ${JSON.stringify(state)}`;
const clear = (value) => /^(transparent|none|rgba\(0, ?0, ?0, ?0\))$/.test(String(value || '').trim());

test('the checks below cover both looks and every theme', () => {
  assert.ok(themes.length >= 10, `themes found: ${themes.join(', ')}`);
  assert.ok(themes.includes('nous'));
});

test('the focus state used below really focuses the prompt', () => {
  const { document, field, prompt } = panel({ focus: true });
  assert.equal(document.activeElement, prompt);
  assert.equal(field.matches(':has(#promptInput:focus)'), true);
});

test('no stylesheet gives the composer field a ::before or ::after layer, in either look or any state', () => {
  for (const look of LOOKS) {
    for (const state of STATES) {
      const { field } = panel({ look, ...state });
      for (const pseudo of ['before', 'after']) {
        const drawn = matchingDecls(field, ['content'], pseudo).filter((decl) => !/^none$/.test(decl.value));
        assert.deepEqual(drawn.map((decl) => decl.selector), [], `${describe(look, state)} ::${pseudo}`);
      }
    }
  }
});

test('every composer field selector in the stylesheets can be checked', () => {
  const { field } = panel();
  const unreadable = RULES.flatMap((rule) => rule.selectors)
    .filter((selector) => selector.includes('composer-input-wrap'))
    .map((selector) => (pseudoOf(selector) ? selector.slice(0, -(pseudoOf(selector).length + 2)) : selector))
    .filter((selector) => !selector.includes('::') && matches(field, selector) === null);
  assert.deepEqual(unreadable, []);
});

const TOOL_ROW = ['attachMenuButton', 'modelMenuButton', 'contextBarButton', 'liveVoiceButton', 'wakeButton', 'voiceButton', 'stopButton', 'queueButton', 'steerButton', 'inlineSendButton'];

test('the text ends above the tool row, so no draft ever scrolls under the controls', () => {
  for (const look of LOOKS) {
    for (const state of STATES) {
      const { field, prompt } = panel({ look, ...state });
      const label = describe(look, state);
      assert.ok(px(prompt, 'padding-bottom') <= 8, `${label} prompt bottom padding is ${px(prompt, 'padding-bottom')}px`);
      assert.equal(winner(field, ['display'])?.value, 'flex', `${label} field display`);
      assert.equal(winner(field, ['flex-wrap'])?.value, 'wrap', `${label} field wraps`);
      const basis = winner(prompt, ['flex'])?.value || '';
      assert.match(basis, /^0 0 calc\(100% \+ (\d+)px\)$/, `${label} the prompt fills its own line`);
      const inset = px(field, 'padding-left') + px(field, 'padding-right');
      assert.equal(Number(/\+ (\d+)px/.exec(basis)[1]), inset, `${label} the prompt spans the field's side padding`);
      assert.equal(-(px(prompt, 'margin-left') + px(prompt, 'margin-right')), inset, `${label} the prompt reaches both edges`);
      assert.ok(px(prompt, 'margin-bottom') >= 0, `${label} the prompt does not run into the tool row`);
    }
  }
});

test('the tool row is in the flow, so no two composer buttons can ever sit on each other', () => {
  for (const look of LOOKS) {
    for (const dir of ['ltr', 'rtl']) {
      for (const state of STATES) {
        const { document } = panel({ look, ...state });
        document.documentElement.setAttribute('dir', dir);
        const label = `${describe(look, state)} ${dir}`;
        const orders = TOOL_ROW.map((id) => {
          const control = document.getElementById(id);
          const position = winner(control, ['position'])?.value || 'static';
          assert.ok(!['absolute', 'fixed'].includes(position), `${label} #${id} is ${position} from ${winner(control, ['position'])?.selector}`);
          for (const side of ['left', 'right', 'top', 'bottom']) {
            const offset = winner(control, [side]);
            assert.ok(!offset || position === 'static' || /^(auto|0(px)?)$/.test(offset.value), `${label} #${id} is pushed ${side} by ${offset?.selector}`);
          }
          const flex = winner(control, ['flex'])?.value;
          if (id === 'modelMenuButton') {
            assert.equal(flex, '1 1 0', `${label} the model chip takes what room is left instead of pushing a button onto another line`);
            assert.equal(winner(control, ['max-width'])?.value, 'max-content', `${label} the model chip grows no wider than its name`);
            assert.equal(px(control, 'min-width'), 0, `${label} a long model name can shrink to an ellipsis`);
            assert.equal(winner(control, ['margin-inline-end'])?.value, 'auto', `${label} the model chip pushes the rest to the far end`);
          } else {
            assert.equal(flex, 'none', `${label} #${id} keeps its size`);
          }
          return Number(winner(control, ['order'])?.value);
        });
        orders.forEach((order, index) => assert.ok(Number.isInteger(order), `${label} #${TOOL_ROW[index]} has an order`));
        for (let index = 1; index < orders.length; index += 1) {
          assert.ok(orders[index] > orders[index - 1], `${label} #${TOOL_ROW[index]} comes after #${TOOL_ROW[index - 1]}`);
        }
        document.documentElement.removeAttribute('dir');
      }
    }
  }
});

test('the + button stays the anchor for its Chat only dot, now that it sits in the flow', () => {
  for (const look of LOOKS) {
    const { document } = panel({ look });
    const plus = document.getElementById('attachMenuButton');
    plus.classList.add('chat-only-on');
    const dot = winner(plus, ['position'], 'after');
    assert.equal(dot?.value, 'absolute', `${look} the dot is drawn on the + button`);
    assert.equal(winner(plus, ['position'])?.value, 'relative', `${look} the + button positions its dot`);
    plus.classList.remove('chat-only-on');
  }
});

test('the stop button is the same size as the mic and the other composer buttons, in both looks', () => {
  for (const look of LOOKS) {
    for (const state of STATES) {
      const { document } = panel({ look, ...state });
      const label = describe(look, state);
      const size = (id) => ['width', 'height', 'min-width', 'min-height'].map((prop) => px(document.getElementById(id), prop));
      const mic = size('voiceButton');
      assert.deepEqual(mic, [22, 22, 22, 22], `${label} mic size`);
      for (const id of ['stopButton', 'queueButton', 'steerButton', 'inlineSendButton', 'wakeButton', 'liveVoiceButton']) {
        assert.deepEqual(size(id), mic, `${label} #${id} matches the mic`);
      }
    }
  }
});

test('the prompt itself never paints a box or ring, so the field is one surface', () => {
  for (const look of LOOKS) {
    for (const state of STATES) {
      const { prompt } = panel({ look, ...state });
      const fill = winner(prompt, ['background', 'background-color']);
      assert.ok(clear(fill?.value), `${describe(look, state)} prompt background is ${fill?.value} from ${fill?.selector}`);
      const shadow = winner(prompt, ['box-shadow']);
      assert.ok(clear(shadow?.value), `${describe(look, state)} prompt ring is ${shadow?.value} from ${shadow?.selector}`);
      const border = winner(prompt, ['border']);
      assert.match(String(border?.value), /^0(px)?$/, `${describe(look, state)} prompt border is ${border?.value} from ${border?.selector}`);
    }
  }
});

test('in the new look the field draws nothing of its own: the rounded composer is the only surface', () => {
  for (const theme of themes) {
    for (const mode of ['dark', 'light']) {
      for (const state of STATES) {
        const { field } = panel({ look: 'new', theme, mode, ...state });
        const label = `${theme} ${mode} ${JSON.stringify(state)}`;
        const fill = winner(field, ['background', 'background-color']);
        assert.ok(!fill || clear(fill.value), `${label} field background is ${fill?.value} from ${fill?.selector}`);
        const shadow = winner(field, ['box-shadow']);
        assert.ok(!shadow || clear(shadow.value), `${label} field ring is ${shadow?.value} from ${shadow?.selector}`);
        const edge = winner(field, ['border-color']);
        assert.ok(!edge || clear(edge.value), `${label} field edge is ${edge?.value} from ${edge?.selector}`);
        }
    }
  }
});

test('in Classic the field is one input-coloured box with one border, and only that border lights up on focus', () => {
  for (const theme of themes) {
    for (const mode of ['dark', 'light']) {
      for (const state of STATES) {
        const { document, field } = panel({ look: 'classic', theme, mode, ...state });
        const composer = document.getElementById('composer');
        const label = `${theme} ${mode} ${JSON.stringify(state)}`;
        const fill = winner(field, ['background', 'background-color']);
        assert.equal(fill?.value, 'var(--hermes-input-bg, var(--hermes-paper))', `${label} field background from ${fill?.selector}`);
        const shadow = winner(field, ['box-shadow']);
        assert.ok(!shadow || clear(shadow.value), `${label} field ring from ${shadow?.selector}`);
        const ring = winner(composer, ['outline']);
        assert.equal(Boolean(ring && !/^0\b/.test(ring.value) && !/transparent/.test(ring.value)), Boolean(state.focus || state.wrap === 'dragging'), `${label} focus ring from ${ring?.selector}`);
        }
    }
  }
});

test('in Classic only one border frames the chat box: the field draws no side or bottom frame of its own', () => {
  for (const state of STATES) {
    const { document, field } = panel({ look: 'classic', ...state });
    const composer = document.getElementById('composer');
    const label = describe('classic', state);
    for (const side of ['left', 'right']) assert.equal(px(field, `border-${side}-width`), 0, `${label} field ${side} edge`);
    for (const side of ['left', 'right']) assert.equal(px(composer, `padding-${side}`), 9, `${label} composer ${side} padding the field reaches past`);
    assert.equal(winner(field, ['margin'])?.value, '-1px -9px', `${label} the field runs to the border and tucks its own edges under it`);
    assert.notEqual(winner(composer, ['border'])?.value, undefined, `${label} the composer keeps its border`);
  }
});

test('in Classic the handle line has the colour of the border it sits on, at rest, while typing and in every theme', () => {
  for (const theme of themes) {
    for (const mode of ['dark', 'light']) {
      for (const state of [{}, { focus: true }, { wrap: 'dragging' }, { composer: 'status-stack-collapsed' }]) {
        const { document } = panel({ look: 'classic', theme, mode, ...state });
        const composer = document.getElementById('composer');
        const handle = document.getElementById('statusStackToggle');
        const label = `${theme} ${mode} ${JSON.stringify(state)}`;
        const line = winner(handle, ['color'])?.value;
        assert.equal(line, winner(composer, ['border-top-color'])?.value, `${label} handle colour against the top border`);
        assert.equal(winner(handle, ['opacity'])?.value, '1', `${label} the handle is not faded`);
        const top = winner(composer, ['--composer-edge-top'])?.value;
        const edge = winner(composer, ['--composer-edge'])?.value;
        if (state.focus || state.wrap === 'dragging') {
          assert.equal(edge, 'var(--composer-focus-edge)', `${label} border takes the focus colour`);
          assert.equal(top, 'var(--composer-focus-edge)', `${label} the handle takes it too`);
        } else {
          assert.equal(edge, 'var(--hermes-line-strong)', label);
          assert.equal(top, theme === 'anti-nous' ? 'var(--hermes-trim)' : undefined, `${label} the theme's own top edge`);
        }
      }
    }
  }
});

test('no Chat only chip sits in the composer in either look; the switch lives in the + menu', () => {
  for (const look of LOOKS) {
    const { document } = panel({ look });
    const composer = document.getElementById('composer');
    const menu = document.getElementById('attachMenu');
    const toggle = document.getElementById('chatOnlyToggle');
    assert.ok(menu.contains(toggle), `${look}: the switch is in the + menu`);
    assert.equal(toggle.getAttribute('role'), 'switch');
    const scope = document.getElementById('contextScopeButton');
    const chip = document.getElementById('contextChip');
    const preview = document.getElementById('contextPreview');
    document.getElementById('contextChipLabel').textContent = 'Chat only';
    preview.textContent = 'Chat only mode is active. Hermes will not read or attach browser context for this turn.';
    chip.hidden = false;
    preview.hidden = false;
    chip.setAttribute('aria-expanded', 'true');
    renderChatOnlyToggle({ toggle, plus: document.getElementById('attachMenuButton'), scopeButton: scope, contextChip: chip, contextPreview: preview, state: { on: true } });
    const shown = [...composer.querySelectorAll('*')].filter((el) => !el.closest('[hidden]') && !menu.contains(el) && /chat only/i.test(el.textContent) && !el.querySelector('*'));
    assert.deepEqual(shown.map((el) => el.id || el.className), [], `${look}: nothing in the composer reads Chat only`);
    assert.equal(chip.getAttribute('aria-expanded'), 'false');
    assert.equal(toggle.getAttribute('aria-checked'), 'true');
  }
});

test('while dictating, the mic keeps the themed active fill and text pair in both looks and every theme', () => {
  for (const look of LOOKS) {
    for (const theme of themes) {
      for (const mode of ['dark', 'light']) {
        const { document } = panel({ look, theme, mode });
        document.documentElement.dataset.hermesEffectiveMode = mode;
        const mic = document.getElementById('voiceButton');
        mic.classList.add('recording', 'active');
        candidateCache.clear();
        const label = `${look} ${theme} ${mode}`;
        assert.equal(winner(mic, ['color'])?.value, 'var(--hermes-primary-fg, var(--hermes-paper))', `${label} glyph from ${winner(mic, ['color'])?.selector}`);
        assert.equal(winner(mic, ['background', 'background-color'])?.value, 'var(--hermes-primary-bg, var(--hermes-ink))', `${label} fill`);
        mic.classList.remove('recording', 'active');
      }
    }
  }
});

test('in light themes the dictation label reads in ink and its dot and bars lean toward ink', () => {
  for (const look of LOOKS) {
    for (const theme of themes) {
      for (const mode of ['dark', 'light']) {
        for (const state of ['recording', 'transcribing']) {
          const { document } = panel({ look, theme, mode });
          document.documentElement.dataset.hermesEffectiveMode = mode;
          const pill = document.getElementById('voiceActivity');
          pill.classList.add(state);
          candidateCache.clear();
          const label = `${look} ${theme} ${mode} ${state}`;
          const tint = winner(pill, ['color'])?.value;
          const words = winner(document.getElementById('voiceActivityLabel'), ['color'])?.value;
          const timer = winner(document.getElementById('voiceActivityTimer'), ['color'])?.value;
          if (mode === 'light') {
            assert.equal(tint, 'color-mix(in srgb, var(--hermes-accent) 40%, var(--hermes-ink))', label);
            assert.equal(words, 'var(--hermes-ink)', label);
            assert.equal(timer, 'var(--hermes-ink)', label);
          } else {
            assert.match(String(tint), /^var\(--(ok|hermes-accent)/, label);
            assert.equal(words, 'inherit', label);
          }
          pill.classList.remove(state);
        }
      }
    }
  }
});

test('the voice glow sits on the edge of the box you can see in each look', () => {
  for (const look of LOOKS) {
    const { document, field } = panel({ look });
    const canvas = document.createElement('canvas');
    canvas.className = 'voice-wingbeat';
    field.append(canvas);
    const shift = winner(canvas, ['transform'])?.value;
    if (look === 'new') {
      const composer = document.getElementById('composer');
      const edge = px(composer, 'padding-bottom') + Number.parseFloat(winner(composer, ['border'])?.value || '0');
      assert.equal(shift, `translateY(${edge}px)`, 'the glow drops by the rounded box padding and border, onto its bottom edge');
    } else {
      assert.ok(!shift || shift === 'none', `classic glow is not moved: ${shift}`);
    }
    canvas.remove();
  }
});
