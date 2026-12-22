import { createModelPicker, createRouteList } from './agent-model-picker.mjs';
import { HELPER_TASKS, helperOfKey, mixNameValid, routeWithProvider } from './agent-model-routes.mjs';
import {
  AGENT_SETTING_FIELDS,
  AGENT_SETTING_GROUPS,
  agentNumberValid,
  agentSettingChanges,
  agentSettingChoices,
  agentSettingHasHint,
  agentSettingLabel,
  agentSettingLock,
  agentSettingSections,
  agentSettingShown,
  agentSettingValid,
  agentSettingValues,
} from './agent-profile-editor.mjs';
import { readyProviders } from './agent-profile-source.mjs';
import { shownModelName } from './model-friendly-name.mjs';
import { pixelUiIcon, setPixelIconButton } from './pixel-icon-button.mjs';
import { mountSelectCards } from './select-cards.mjs';

const APPROVAL_ICONS = Object.freeze({ manual: 'circle-question', smart: 'sparkles', off: 'zap' });
const WIDE_KINDS = Object.freeze(['cards', 'lines', 'note']);
const REMOVE_WINDOW_MS = 6_000;
const REASON_NOTES = Object.freeze({
  'no-plugin': 'agent_profile.note_no_plugin',
  'plugin-old': 'agent_profile.note_plugin_old',
  'not-served': 'agent_profile.note_not_served',
});
const LISTS = Object.freeze({
  plugins: Object.freeze({ read: 'plugins', write: 'setPlugin' }),
  apps: Object.freeze({ read: 'apps', write: 'setApp' }),
});

export function agentSourceNote(source, reason = '') {
  if (source?.kind === 'companion') return 'agent_profile.note_api_key';
  if (source) return '';
  return REASON_NOTES[reason] || (reason ? 'agent_profile.settings_unavailable' : '');
}

const COMPANY_NAMES = Object.freeze({
  deepinfra: 'DeepInfra', edge: 'Microsoft Edge', elevenlabs: 'ElevenLabs', gemini: 'Gemini', groq: 'Groq', kittentts: 'KittenTTS',
  minimax: 'MiniMax', mistral: 'Mistral', neutts: 'NeuTTS', nous: 'Nous', openai: 'OpenAI', piper: 'Piper', xai: 'xAI',
});
const OPTION_NAMES = Object.freeze({
  'stt.provider': COMPANY_NAMES,
  'tts.provider': COMPANY_NAMES,
  'terminal.backend': Object.freeze({ daytona: 'Daytona', docker: 'Docker', modal: 'Modal', ssh: 'SSH', vercel_sandbox: 'Vercel Sandbox' }),
  'voice.voice_chat_mode': Object.freeze({ 'elevenlabs-live': 'ElevenLabs Live', 'gemini-live': 'Gemini Live', 'gpt-live': 'GPT Live', 'grok-live': 'Grok Live' }),
  'tts.neutts.device': Object.freeze({ cpu: 'CPU', cuda: 'NVIDIA GPU', mps: 'Apple GPU' }),
});
const PLAIN_WORD_KEYS = Object.freeze([...Object.keys(OPTION_NAMES), 'context.engine', 'display.personality', 'memory.provider']);

function plainWords(value) {
  if (!/^[a-z][a-z0-9_-]*$/.test(value)) return value;
  const words = value.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const OPTION_TEXTS = Object.freeze({
  'context.engine': Object.freeze({ compressor: 'agent_profile.context_compressor' }),
  'stt.provider': Object.freeze({ local: 'agent_profile.option_this_computer' }),
  'terminal.backend': Object.freeze({ local: 'agent_profile.option_this_computer' }),
  'voice.voice_chat_mode': Object.freeze({ chained: 'agent_profile.voice_chained' }),
  'agent.service_tier': Object.freeze({ normal: 'ui.off', fast: 'ui.always', auto: 'agent_profile.speed_auto', cold: 'agent_profile.speed_cold' }),
  'agent.tool_use_enforcement': Object.freeze({ true: 'ui.always', false: 'agent_profile.option_never' }),
  'updates.non_interactive_local_changes': Object.freeze({ stash: 'agent_profile.local_stash', discard: 'agent_profile.local_discard' }),
  'stt.gemini.mode': Object.freeze({ verbatim: 'agent_profile.transcript_verbatim', smart: 'agent_profile.transcript_smart' }),
  'voice.gemini_live.turn_detection': Object.freeze({ patient: 'agent_profile.turn_patient', balanced: 'agent_profile.turn_balanced', snappy: 'agent_profile.turn_snappy' }),
});

export function agentSettingName(key, t) {
  const helper = helperOfKey(key);
  const label = t(`agent_profile.setting.${agentSettingLabel(key)}`);
  return helper ? `${t(`agent_profile.helper.${helper.task}`)}: ${label}` : label;
}

export function agentSettingOptionLabel(key, value, t, providers = []) {
  const own = OPTION_TEXTS[key]?.[value];
  if (own) return t(own);
  const name = OPTION_NAMES[key]?.[value];
  if (name) return name;
  if (helperOfKey(key)?.leaf === 'provider' && value === 'auto') return t('agent_profile.helper_main');
  if (value === '') {
    if (key === 'display.personality') return t('agent_profile.option_none');
    return t(key.startsWith('delegation.') ? 'agent_profile.inherited' : 'agent_profile.option_default');
  }
  if (key === 'code_execution.mode') return ['strict', 'project'].includes(value) ? t(`agent_profile.mode_${value}`) : value;
  if (key.endsWith('reasoning_effort') && value === 'none') return t('ui.off');
  if (key.endsWith('reasoning_effort')) return AGENT_SETTING_FIELDS[key].options.includes(value) ? t(`settings.models.effort.${value}`) : value;
  if (key === 'agent.image_input_mode') return ['native', 'text'].includes(value) ? t(`agent_profile.image_${value}`) : value === 'auto' ? t('agent_profile.option_auto') : value;
  if (key === 'delegation.provider' || helperOfKey(key)?.leaf === 'provider') return providers.find((entry) => entry.slug === value)?.name || value;
  if (value === 'auto') return t('agent_profile.option_auto');
  return PLAIN_WORD_KEYS.includes(key) ? plainWords(value) : value;
}

function freshSession(name = '') {
  return {
    name,
    source: null,
    opening: null,
    reason: '',
    locks: new Set(),
    config: {},
    values: {},
    draft: {},
    providers: [],
    lists: { plugins: null, apps: null },
    toggles: { plugins: new Map(), apps: new Map() },
  };
}

export function createAgentProfileSections({
  doc = globalThis.document, t, locale = () => 'en', mountSelect = () => {}, openSource, onChange = () => {}, onSource = () => {},
} = {}) {
  let session = freshSession();

  const make = (tag, className = '', text = '') => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const hint = (text) => make('p', 'hint agent-profile-section-hint', text);
  const textButton = (text, className = 'agent-profile-secondary') => {
    const button = make('button', className, text);
    button.type = 'button';
    return button;
  };

  async function source(current = session) {
    if (current.source) return current.source;
    current.opening ||= openSource(current.name).then((opened) => {
      current.source = opened;
      current.reason = '';
      return opened;
    }, (error) => {
      current.reason = error?.reason || 'unavailable';
      throw error;
    }).finally(() => {
      current.opening = null;
      if (session === current) onSource(current.source, current.reason);
    });
    return current.opening;
  }

  function section(id, title, detail) {
    const root = make('details', 'agent-profile-section');
    root.dataset.section = id;
    const head = make('summary', 'agent-profile-section-head');
    const copy = make('span', 'agent-profile-section-copy');
    copy.append(make('strong', '', title));
    if (detail) copy.append(make('small', '', detail));
    const arrow = pixelUiIcon(doc, 'chevron-down');
    arrow.classList.add('agent-profile-section-arrow');
    head.append(copy, arrow);
    const body = make('div', 'agent-profile-section-body');
    root.append(head, body);
    return { root, body };
  }

  function loadOnOpen({ root, body }, load) {
    const current = session;
    let state = 'idle';
    const run = async () => {
      if (state !== 'idle' || !root.open || session !== current) return;
      state = 'loading';
      const status = hint(t('agent_profile.settings_loading'));
      status.setAttribute('role', 'status');
      body.replaceChildren(status);
      try {
        const opened = await source(current);
        await load(opened, body, current);
        if (session === current) state = 'ready';
      } catch {
        if (session !== current) return;
        state = 'idle';
        const retry = textButton(t('ui.retry'));
        retry.addEventListener('click', () => { void run(); });
        body.replaceChildren(hint(t(agentSourceNote(null, current.reason || 'unavailable'))), retry);
      }
    };
    root.addEventListener('toggle', () => { void run(); });
  }

  const settingValue = (current, key) => (Object.hasOwn(current.draft, key) ? current.draft[key] : current.values[key]);

  function updateSetting(current, key, value) {
    current.draft[key] = value;
    onChange('settings');
  }

  function fillChoices(select, current, key) {
    const value = settingValue(current, key) ?? '';
    const values = { ...current.values, ...current.draft };
    select.replaceChildren(...agentSettingChoices(key, current.config, value, { providers: current.providers, values }).map((choice) => {
      const option = make('option', '', agentSettingOptionLabel(key, choice, t, current.providers));
      option.value = choice;
      return option;
    }));
    select.value = value;
  }

  function modelControl(current, key, id) {
    const select = make('select');
    select.id = id;
    select.setAttribute('aria-label', agentSettingName(key, t));
    const picker = createModelPicker({ select, t, mountSelect: (node) => { if (node.isConnected) mountSelect(node); }, onChange: (next) => {
      updateSetting(current, key, next);
      syncSummary(select);
    } });
    select.fillModels = () => {
      const values = { ...current.values, ...current.draft };
      const provider = values[key.replace(/model$/, 'provider')];
      picker.fill({
        models: agentSettingChoices(key, current.config, '', { providers: current.providers, values }).filter(Boolean),
        value: values[key] || '',
        emptyLabel: agentSettingOptionLabel(key, '', t),
        custom: Boolean(provider) && provider !== 'auto',
      });
    };
    select.fillModels();
    select.customModel = picker.input;
    return select;
  }

  function syncSummary(node) {
    node.closest?.('.agent-profile-helper')?.dispatchEvent(new doc.defaultView.Event('helper-change'));
  }

  function control(current, key, id) {
    const field = AGENT_SETTING_FIELDS[key];
    const value = settingValue(current, key);
    if (field.kind === 'model') return modelControl(current, key, id);
    if (field.kind === 'toggle') {
      const input = make('input', 'agent-profile-switch');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.checked = value === true;
      input.addEventListener('change', () => updateSetting(current, key, input.checked));
      input.id = id;
      return input;
    }
    if (field.kind === 'select' || field.kind === 'cards') {
      const select = make('select');
      select.id = id;
      select.setAttribute('aria-label', agentSettingName(key, t));
      fillChoices(select, current, key);
      select.addEventListener('change', () => {
        updateSetting(current, key, select.value);
        const model = key.replace(/provider$/, 'model');
        if (model !== key && AGENT_SETTING_FIELDS[model]?.kind === 'model') updateSetting(current, model, '');
        syncDependents(current, select.closest('.agent-profile-section'), key);
        syncSummary(select);
      });
      return select;
    }
    const long = field.kind === 'note' || field.kind === 'lines';
    const input = make(long ? 'textarea' : 'input');
    input.id = id;
    if (long) input.rows = field.kind === 'lines' ? 4 : 3;
    else input.type = field.kind === 'number' ? 'number' : 'text';
    if (field.kind === 'number') {
      input.min = String(field.step || (field.min ?? 1));
      input.step = String(field.step || 1);
      if (field.max) input.max = String(field.max);
      input.inputMode = field.step ? 'decimal' : 'numeric';
      input.placeholder = t('agent_profile.option_default');
    }
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = Array.isArray(value) ? value.join('\n') : String(value ?? '');
    input.addEventListener('input', () => {
      const typed = field.kind === 'number' && input.validity?.badInput ? 'invalid' : input.value;
      input.setAttribute('aria-invalid', String(!agentNumberValid(key, typed)));
      updateSetting(current, key, typed);
    });
    return input;
  }

  function approvalCards(select) {
    const cards = make('div', 'agent-profile-cards');
    mountSelectCards({
      select,
      container: cards,
      cardClass: 'agent-profile-choice',
      preview: (value) => {
        const art = make('span', 'agent-profile-choice-icon');
        art.setAttribute('aria-hidden', 'true');
        art.append(pixelUiIcon(doc, APPROVAL_ICONS[value] || 'settings-cog'));
        return art;
      },
      label: (option) => (APPROVAL_ICONS[option.value] ? t(`agent_profile.approvals_${option.value}`) : option.value),
    });
    for (const card of cards.querySelectorAll('[data-select-card]')) {
      const value = card.dataset.selectCard;
      if (APPROVAL_ICONS[value]) card.querySelector('.agent-profile-choice-name').after(make('small', '', t(`agent_profile.approvals_${value}_hint`)));
      card.disabled = select.disabled;
    }
    const area = make('div', 'agent-profile-cards-area');
    area.append(cards);
    return area;
  }

  function settingRow(current, key, locked) {
    const field = AGENT_SETTING_FIELDS[key];
    const id = `agentSetting_${key.replace(/[^a-z0-9]/gi, '_')}`;
    const row = make('div', WIDE_KINDS.includes(field.kind) ? 'agent-profile-row agent-profile-row-wide' : 'agent-profile-row');
    row.dataset.settingKey = key;
    row.hidden = !agentSettingShown(key, { ...current.values, ...current.draft });
    const input = control(current, key, id);
    input.disabled = locked;
    const copy = make('label', 'agent-profile-row-copy');
    copy.htmlFor = id;
    const label = agentSettingLabel(key);
    copy.append(make('strong', '', t(`agent_profile.setting.${label}`)));
    if (agentSettingHasHint(key)) copy.append(make('small', '', t(`agent_profile.setting_hint.${label}`)));
    row.append(copy, input);
    if (input.customModel) row.append(input.customModel);
    if (field.kind === 'cards') row.append(approvalCards(input));
    return row;
  }

  function mountSelects(root) {
    for (const select of root.querySelectorAll('select')) if (!select.hidden) mountSelect(select);
  }

  function syncDependents(current, root, key) {
    if (!root) return;
    const values = { ...current.values, ...current.draft };
    for (const row of root.querySelectorAll('[data-setting-key]')) row.hidden = !agentSettingShown(row.dataset.settingKey, values);
    if (key.endsWith('.provider')) root.querySelector(`[data-setting-key="${key.replace(/provider$/, 'model')}"] select`)?.fillModels?.();
  }

  async function loadProviders(opened, current) {
    if (current.providers.length) return;
    const payload = await opened.modelOptions(current.name).catch(() => null);
    current.providers = (Array.isArray(payload?.providers) ? payload.providers : [])
      .map((entry) => ({
        slug: String(entry?.slug || '').trim(),
        name: String(entry?.name || entry?.slug || '').trim(),
        models: (Array.isArray(entry?.models) ? entry.models : []).map((model) => String(model || '').trim()).filter(Boolean),
      }))
      .filter((entry) => entry.slug && entry.models.length);
  }

  async function loadGroup(group, opened, body, current) {
    const [{ config }] = await Promise.all([
      opened.readSettings(current.name, agentSettingSections(group.id)),
      group.id === 'subagents' || group.tab === 'model' ? loadProviders(opened, current) : null,
    ]);
    if (session !== current) return;
    Object.assign(current.config, config);
    for (const lock of config.locks || []) current.locks.add(lock);
    const known = (key) => Object.hasOwn(config, key.split('.')[0]);
    const values = agentSettingValues(config);
    for (const key of [...group.keys, ...group.more]) if (known(key)) current.values[key] = values[key];
    if (MODEL_GROUPS[group.id]) {
      const readable = group.keys.some(known);
      body.replaceChildren(...(readable ? MODEL_GROUPS[group.id](current, opened.readOnly) : [hint(t('agent_profile.not_in_this_hermes'))]));
      mountSelects(body);
      return;
    }
    const rows = (keys) => keys.filter(known).map((key) => settingRow(current, key, opened.readOnly));
    const main = rows(group.keys);
    const more = rows(group.more);
    body.replaceChildren();
    body.append(...main);
    if (more.length) {
      const extra = foldRow('agent-profile-extra', t('agent_profile.more_settings'));
      extra.append(...more);
      body.append(extra);
    }
    if (!main.length && !more.length) body.append(hint(t('agent_profile.not_in_this_hermes')));
    if (group.id === 'browser' && opened.can.logins) void appendLogins(opened, body, current);
    mountSelects(body);
  }

  function foldRow(className, name, detail = null) {
    const root = make('details', `agent-profile-more agent-profile-fold ${className}`);
    const head = make('summary');
    const copy = make('span', 'agent-profile-fold-copy');
    const arrow = pixelUiIcon(doc, 'chevron-down');
    arrow.classList.add('agent-profile-section-arrow');
    copy.append(make('span', '', name), ...(detail ? [detail] : []));
    head.append(copy, arrow);
    root.append(head);
    return root;
  }

  const lockNote = () => hint(t('agent_profile.own_route'));

  function routeList(current, options) {
    return createRouteList({ doc, t, mountSelect: (node) => { if (node.isConnected) mountSelect(node); }, providers: current.providers, ...options });
  }

  function fallbackGroup(current, readOnly) {
    const key = 'fallback_providers';
    const locked = current.locks.has(key);
    const list = routeList(current, {
      id: 'agentFallback',
      value: settingValue(current, key),
      disabled: readOnly || locked,
      addLabel: t('agent_profile.fallback_add'),
      emptyText: t('agent_profile.fallback_empty'),
      onChange: (next) => updateSetting(current, key, next),
    });
    return locked ? [lockNote(), list] : [list];
  }

  function helpersGroup(current, readOnly) {
    return HELPER_TASKS.map((task) => {
      const keys = ['provider', 'model', 'reasoning_effort'].map((leaf) => `auxiliary.${task}.${leaf}`);
      const locked = current.locks.has(agentSettingLock(keys[0]));
      const route = make('small');
      const root = foldRow('agent-profile-helper', t(`agent_profile.helper.${task}`), route);
      const describe = () => {
        const [provider, model] = keys.map((key) => settingValue(current, key));
        route.textContent = [agentSettingOptionLabel(keys[0], provider, t, current.providers), provider === 'auto' ? '' : shownModelName(model)].filter(Boolean).join(' · ');
      };
      root.dataset.helper = task;
      root.append(...(locked ? [lockNote()] : []), ...keys.map((key) => settingRow(current, key, readOnly || locked)));
      root.addEventListener('helper-change', describe);
      describe();
      return root;
    });
  }

  function mixesGroup(current, readOnly) {
    const key = 'moa.presets';
    const locked = readOnly || current.locks.has(key);
    const root = make('div', 'agent-profile-mixes');
    const mixes = () => settingValue(current, key);
    const change = (name, patch) => updateSetting(current, key, { ...mixes(), [name]: { ...mixes()[name], ...patch } });
    const field = (label, node) => {
      const wrap = make('div', 'agent-profile-field');
      wrap.append(make('span', 'agent-profile-label', label), node);
      return wrap;
    };

    function mixRow(name, open) {
      const mix = mixes()[name];
      const id = `agentMix_${name.replace(/[^a-z0-9]/gi, '_')}`;
      const part = foldRow('agent-profile-mix', name);
      part.dataset.mix = name;
      part.open = open;
      part.append(field(t('agent_profile.mix_references'), routeList(current, {
        id: `${id}_references`,
        value: mix.reference_models,
        ordered: false,
        disabled: locked,
        addLabel: t('agent_profile.mix_add_model'),
        emptyText: t('agent_profile.mix_no_models'),
        onChange: (next) => change(name, { reference_models: next }),
      })));
      const provider = make('select');
      const model = make('select');
      provider.id = `${id}_provider`;
      model.id = `${id}_model`;
      provider.setAttribute('aria-label', `${t('agent_profile.mix_aggregator')}: ${t('ui.provider')}`);
      model.setAttribute('aria-label', `${t('agent_profile.mix_aggregator')}: ${t('ui.model.68c2cc7f')}`);
      const slugs = [...new Set([...current.providers.map((entry) => entry.slug), mix.aggregator.provider].filter(Boolean))];
      provider.replaceChildren(...['', ...slugs].map((slug) => {
        const option = make('option', '', slug ? current.providers.find((entry) => entry.slug === slug)?.name || slug : t('agent_profile.pick_provider'));
        option.value = slug;
        return option;
      }));
      provider.value = mix.aggregator.provider;
      const picker = createModelPicker({
        select: model, t, mountSelect: (node) => { if (node.isConnected) mountSelect(node); },
        onChange: (next) => change(name, { aggregator: { ...mixes()[name].aggregator, model: next } }),
      });
      const models = () => {
        const { provider: slug, model: value } = mixes()[name].aggregator;
        picker.fill({ models: current.providers.find((entry) => entry.slug === slug)?.models || [], value, emptyLabel: t('agent_profile.pick_model') });
      };
      provider.addEventListener('change', () => {
        change(name, { aggregator: routeWithProvider(mixes()[name].aggregator, provider.value) });
        models();
      });
      provider.disabled = locked;
      model.disabled = locked;
      models();
      const fields = make('div', 'agent-profile-route-fields');
      fields.append(provider, model, picker.input);
      part.append(field(t('agent_profile.mix_aggregator'), fields));
      if (!locked && Object.keys(mixes()).length > 1) {
        const remove = textButton(t('agent_profile.schedule_remove', { name }), 'agent-profile-secondary agent-profile-mix-remove');
        remove.addEventListener('click', () => {
          const rest = Object.fromEntries(Object.entries(mixes()).filter(([entry]) => entry !== name));
          updateSetting(current, key, rest);
          if (settingValue(current, 'moa.default_preset') === name) updateSetting(current, 'moa.default_preset', Object.keys(rest)[0]);
          paint();
          root.querySelector('.agent-profile-mix > summary')?.focus();
        });
        part.append(remove);
      }
      return part;
    }

    function addMix() {
      const form = make('div', 'agent-profile-mix-new');
      const name = make('input');
      name.type = 'text';
      name.id = 'agentMixName';
      name.maxLength = 40;
      name.autocomplete = 'off';
      name.spellcheck = false;
      name.placeholder = t('agent_profile.mix_name');
      name.setAttribute('aria-label', t('agent_profile.mix_name'));
      const add = textButton(t('agent_profile.mix_new'));
      const run = () => {
        const chosen = name.value.trim();
        const ok = mixNameValid(chosen, Object.keys(mixes()));
        name.setAttribute('aria-invalid', String(!ok));
        if (!ok) {
          name.focus();
          return;
        }
        updateSetting(current, key, { ...mixes(), [chosen]: { enabled: true, reference_models: [], aggregator: { provider: '', model: '' } } });
        paint(chosen);
        root.querySelector(`[data-mix="${chosen}"] .agent-profile-route-add`)?.focus();
      };
      add.addEventListener('click', run);
      name.addEventListener('input', () => name.setAttribute('aria-invalid', 'false'));
      name.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        run();
      });
      form.append(name, add);
      return form;
    }

    function paint(open = '') {
      const names = Object.keys(mixes());
      const standard = settingRow(current, 'moa.default_preset', locked);
      root.replaceChildren(
        ...(current.locks.has(key) ? [lockNote()] : []), standard, ...names.map((name) => mixRow(name, name === open)), ...(locked ? [] : [addMix()]),
      );
      if (root.isConnected) mountSelects(root);
    }

    paint();
    return [root];
  }

  const MODEL_GROUPS = Object.freeze({ fallback: fallbackGroup, helpers: helpersGroup, mixes: mixesGroup });

  async function appendLogins(opened, body, current) {
    const names = await opened.logins(current.name).catch(() => null);
    if (!names || session !== current) return;
    const row = make('div', 'agent-profile-row agent-profile-row-wide');
    const copy = make('div', 'agent-profile-row-copy');
    copy.append(make('strong', '', t('agent_profile.logins')), make('small', '', t('agent_profile.logins_hint')));
    row.append(copy, nameList(names, t('agent_profile.logins_empty')));
    body.append(row);
  }

  function nameList(names, empty) {
    if (!names.length) return hint(empty);
    const list = make('ul', 'agent-profile-names');
    list.append(...names.map((name) => make('li', '', name)));
    return list;
  }

  const formatNextRun = (value) => {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  };

  function scheduleRow(opened, job, current, refresh, status) {
    const row = make('div', 'agent-profile-row agent-profile-schedule');
    row.dataset.schedule = job.id;
    const copy = make('div', 'agent-profile-row-copy');
    const next = formatNextRun(job.nextRunAt);
    const state = job.done ? t('agent_profile.schedule_done')
      : job.paused ? t('agent_profile.schedule_paused')
        : next ? t('agent_profile.schedule_next', { time: next }) : '';
    copy.append(make('strong', '', job.name), make('small', '', [job.schedule, state].filter(Boolean).join(' · ')));
    const actions = make('div', 'agent-profile-actions');
    const act = async (action) => {
      for (const button of actions.children) button.disabled = true;
      status.textContent = t('agent_profile.working');
      const done = await opened.schedule(current.name, job.id, action).catch(() => false);
      if (session !== current) return;
      status.textContent = done ? (action === 'run' ? t('agent_profile.schedule_started', { name: job.name }) : '') : t('agent_profile.manage_failed');
      if (done && action !== 'run') await refresh().catch(() => { status.textContent = t('agent_profile.settings_unavailable'); });
      else for (const button of actions.children) button.disabled = false;
    };
    if (!job.done) {
      const pause = textButton(t(job.paused ? 'agent_profile.schedule_resume' : 'agent_profile.schedule_pause'));
      pause.addEventListener('click', () => { void act(job.paused ? 'resume' : 'pause'); });
      const run = textButton(t('agent_profile.schedule_run'));
      run.addEventListener('click', () => { void act('run'); });
      actions.append(pause, run);
    }
    const remove = make('button', 'agent-profile-icon-button pixel-icon-button');
    remove.type = 'button';
    setPixelIconButton(remove, { icon: 'trash', label: t('agent_profile.schedule_remove', { name: job.name }) });
    let armedUntil = 0;
    remove.addEventListener('click', () => {
      if (Date.now() < armedUntil) {
        void act('remove');
        return;
      }
      armedUntil = Date.now() + REMOVE_WINDOW_MS;
      status.textContent = t('agent_profile.schedule_remove_confirm', { name: job.name });
    });
    actions.append(remove);
    row.append(copy, actions);
    return row;
  }

  function scheduleForm(opened, current, refresh) {
    const holder = make('div', 'agent-profile-schedule-new');
    const start = textButton(t('agent_profile.schedule_new'));
    holder.append(start);
    start.addEventListener('click', () => {
      const form = make('form', 'agent-profile-schedule-form');
      const field = (id, label, node, placeholder = '') => {
        const wrap = make('label', 'agent-profile-field');
        node.id = id;
        if (placeholder) node.placeholder = placeholder;
        wrap.append(make('span', 'agent-profile-label', label), node);
        form.append(wrap);
        return node;
      };
      const line = () => {
        const input = make('input');
        input.type = 'text';
        input.autocomplete = 'off';
        return input;
      };
      const title = field('agentScheduleName', t('ui.name'), line());
      const when = field('agentScheduleWhen', t('agent_profile.schedule_when'), line(), t('agent_profile.schedule_when_example'));
      const prompt = field('agentSchedulePrompt', t('agent_profile.schedule_prompt'), make('textarea'));
      prompt.rows = 3;
      const problem = make('p', 'agent-profile-warning');
      problem.setAttribute('role', 'status');
      const actions = make('div', 'agent-profile-actions');
      const cancel = textButton(t('ui.cancel'));
      const add = textButton(t('ui.add'), 'agent-profile-primary');
      add.type = 'submit';
      actions.append(cancel, add);
      form.append(problem, actions);
      cancel.addEventListener('click', () => {
        holder.replaceChildren(start);
        start.focus();
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!title.value.trim() || !when.value.trim() || !prompt.value.trim()) {
          problem.textContent = t('agent_profile.schedule_incomplete');
          return;
        }
        add.disabled = true;
        problem.textContent = '';
        const done = await opened.addSchedule(current.name, { title: title.value, when: when.value, prompt: prompt.value }).catch(() => false);
        if (session !== current) return;
        if (done) {
          await refresh().catch(() => { problem.textContent = t('agent_profile.settings_unavailable'); });
          return;
        }
        add.disabled = false;
        problem.textContent = t('agent_profile.schedule_refused');
      });
      holder.replaceChildren(form);
      title.focus();
    });
    return holder;
  }

  async function loadSchedules(opened, body, current) {
    const paint = async () => {
      const jobs = await opened.schedules(current.name);
      if (session !== current) return;
      const status = make('p', 'hint agent-profile-section-hint');
      status.setAttribute('role', 'status');
      const rows = jobs.map((job) => scheduleRow(opened, job, current, paint, status));
      body.replaceChildren(...(rows.length ? rows : [hint(t('agent_profile.schedules_empty'))]), status);
      if (opened.can.addSchedule) body.append(scheduleForm(opened, current, paint));
    };
    await paint();
  }

  async function loadMessaging(opened, body, current) {
    const names = await opened.messaging(current.name);
    if (session !== current) return;
    body.replaceChildren(nameList(names, t('agent_profile.messaging_empty')), hint(t('agent_profile.messaging_hint')));
  }

  async function loadProviderNames(opened, body, current) {
    const names = readyProviders(await opened.modelOptions(current.name));
    if (session !== current) return;
    body.replaceChildren(nameList(names, t('agent_profile.providers_empty')), hint(t('agent_profile.providers_hint')));
  }

  async function loadList(kind, opened, body, current) {
    const rows = await opened[LISTS[kind].read](current.name);
    if (session !== current) return;
    current.lists[kind] = rows;
    const toggles = current.toggles[kind];
    const nodes = rows.map((entry, index) => {
      const row = make('div', 'agent-profile-row');
      const copy = make('label', 'agent-profile-row-copy');
      const input = make('input', 'agent-profile-switch');
      input.type = 'checkbox';
      input.id = `agentProfile_${kind}_${index}`;
      input.setAttribute('role', 'switch');
      input.checked = toggles.has(entry.id) ? toggles.get(entry.id) : entry.enabled;
      input.addEventListener('change', () => {
        if (input.checked === entry.enabled) toggles.delete(entry.id);
        else toggles.set(entry.id, input.checked);
        onChange(kind);
      });
      copy.htmlFor = input.id;
      copy.append(make('strong', '', entry.name));
      if (entry.detail) copy.append(make('small', '', entry.detail));
      row.append(copy, input);
      return row;
    });
    body.replaceChildren(...(nodes.length ? nodes : [hint(t(`agent_profile.${kind}_empty`))]), ...(nodes.length ? [hint(t('agent_profile.new_chats_hint'))] : []));
  }

  const renderSettings = (host) => renderGroups(host, 'settings');
  const renderModels = (host) => renderGroups(host, 'model');

  async function renderGroups(host, tab) {
    if (!host) return;
    const current = session;
    if (!current.source) {
      const status = hint(t('agent_profile.settings_loading'));
      status.setAttribute('role', 'status');
      host.replaceChildren(status);
    }
    let opened;
    try {
      opened = await source(current);
    } catch {
      if (session !== current) return;
      const retry = textButton(t('ui.retry'));
      retry.addEventListener('click', () => { void renderGroups(host, tab); });
      host.replaceChildren(retry);
      return;
    }
    if (session !== current || host.dataset.agent === current.name) return;
    host.dataset.agent = current.name;
    host.replaceChildren();
    const add = (id, load) => {
      const parts = section(id, t(`agent_profile.group_${id}`), t(`agent_profile.group_hint_${id}`));
      loadOnOpen(parts, load);
      host.append(parts.root);
    };
    for (const group of AGENT_SETTING_GROUPS.filter((entry) => (entry.tab || 'settings') === tab)) {
      add(group.id, (from, body) => loadGroup(group, from, body, current));
      if (group.id === 'safety' && opened.can.schedules) add('schedules', (from, body) => loadSchedules(from, body, current));
    }
    if (tab !== 'settings') return;
    if (opened.can.messaging) add('messaging', (from, body) => loadMessaging(from, body, current));
    if (opened.can.providers) add('providers', (from, body) => loadProviderNames(from, body, current));
  }

  async function renderExtras(host) {
    if (!host || host.dataset.agent === session.name) return;
    const current = session;
    const opened = await source(current).catch(() => null);
    if (!opened || session !== current || host.dataset.agent === current.name) return;
    host.dataset.agent = current.name;
    host.replaceChildren();
    for (const kind of Object.keys(LISTS)) {
      if (!opened.can[kind]) continue;
      const parts = section(kind, t(`agent_profile.group_${kind}`), '');
      loadOnOpen(parts, (from, body) => loadList(kind, from, body, current));
      host.append(parts.root);
    }
  }

  function invalidSettings() {
    return Object.keys(session.draft).filter((key) => !agentSettingValid(key, session.draft[key]));
  }

  async function save() {
    const current = session;
    const problems = [];
    const changes = agentSettingChanges(current.values, { ...current.values, ...current.draft });
    const pending = Object.keys(LISTS).some((kind) => current.toggles[kind].size);
    if (!changes.length && !pending) return { problems };
    const opened = await source(current);
    if (changes.length) {
      const saved = await opened.saveSettings(current.name, changes);
      for (const { key, value } of changes) {
        if (saved.failed.includes(key)) problems.push(agentSettingName(key, t));
        else {
          current.values[key] = value;
          delete current.draft[key];
        }
      }
    }
    for (const [kind, { write }] of Object.entries(LISTS)) {
      for (const [id, on] of [...current.toggles[kind]]) {
        const entry = current.lists[kind]?.find((row) => row.id === id);
        if (await opened[write](current.name, id, on).catch(() => false)) {
          current.toggles[kind].delete(id);
          if (entry) entry.enabled = on;
        } else problems.push(entry?.name || id);
      }
    }
    return { problems };
  }

  function reset(name, hosts = []) {
    session = freshSession(name);
    for (const host of hosts) {
      if (!host) continue;
      delete host.dataset.agent;
      host.replaceChildren();
    }
  }

  return Object.freeze({ reset, source: () => source(), renderSettings, renderModels, renderExtras, invalidSettings, save });
}
