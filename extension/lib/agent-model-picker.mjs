import { readRouteList, routeWithProvider } from './agent-model-routes.mjs';
import { shownModelName } from './model-friendly-name.mjs';
import { setPixelIconButton, setPixelIconLabel } from './pixel-icon-button.mjs';

const CUSTOM = ':another-model';
const ACTION_LABELS = Object.freeze({
  'arrow-up': 'agent_profile.move_up',
  'arrow-down': 'agent_profile.move_down',
  trash: 'agent_profile.schedule_remove',
});

export function createModelPicker({ select, t, mountSelect = () => {}, onChange = () => {} }) {
  const doc = select.ownerDocument;
  const input = doc.createElement('input');
  const typed = doc.createElement('option');
  let empty = '';
  input.type = 'text';
  input.className = 'agent-profile-custom-model';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.hidden = true;
  input.placeholder = t('agent_profile.custom_model_hint');
  input.setAttribute('aria-label', t('agent_profile.custom_model_hint'));

  const option = (value, label) => {
    const node = doc.createElement('option');
    node.value = value;
    node.textContent = label;
    return node;
  };

  function fill({ models = [], value = '', emptyLabel = '', custom = true } = {}) {
    empty = emptyLabel;
    input.hidden = true;
    input.value = '';
    const ids = [...new Set([...models, value].filter(Boolean))];
    select.replaceChildren(option('', empty), ...ids.map((id) => option(id, shownModelName(id))), ...(custom ? [option(CUSTOM, t('agent_profile.custom_model'))] : []));
    select.value = value;
    mountSelect(select);
  }

  select.addEventListener('change', () => {
    typed.remove();
    const other = select.value === CUSTOM;
    input.hidden = !other;
    if (other) {
      select.value = '';
      input.value = '';
      input.focus();
    }
    onChange(select.value);
  });
  input.addEventListener('input', () => {
    const id = input.value.replace(/\s+/g, '');
    typed.remove();
    if (id && ![...select.options].some((entry) => entry.value === id)) {
      typed.value = id;
      typed.textContent = id;
      select.lastElementChild.before(typed);
    }
    select.value = id;
    select.brandedSelect?.sync();
    onChange(id);
  });
  return Object.freeze({ input, fill });
}

export function createRouteList({
  doc, t, id, value = [], providers = [], ordered = true, disabled = false, addLabel, emptyText, mountSelect = () => {}, onChange = () => {},
}) {
  const root = doc.createElement('div');
  const rows = readRouteList(value).value.map((route) => ({ ...route }));
  root.className = 'agent-profile-routes';
  const make = (tag, className = '', label = '') => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  };
  const nameOf = (index) => rows[index].model || String(index + 1);
  const relabel = () => {
    for (const [index, item] of [...root.querySelectorAll('.agent-profile-route')].entries()) {
      for (const button of item.querySelectorAll('[data-route-action]')) {
        setPixelIconLabel(button, t(ACTION_LABELS[button.dataset.routeAction], { name: nameOf(index) }));
      }
    }
  };
  const emit = () => {
    onChange(rows.map((route) => ({ ...route })));
    relabel();
  };

  function action(icon, index, run) {
    const button = make('button', 'agent-profile-icon-button pixel-icon-button');
    button.type = 'button';
    button.dataset.routeAction = icon;
    setPixelIconButton(button, { icon, label: t(ACTION_LABELS[icon], { name: nameOf(index) }) });
    button.addEventListener('click', run);
    return button;
  }

  function move(index, step) {
    const [route] = rows.splice(index, 1);
    rows.splice(index + step, 0, route);
    paint();
    emit();
    const actions = root.querySelectorAll('.agent-profile-route')[index + step];
    const same = actions.querySelector(`[data-route-action="${step < 0 ? 'arrow-up' : 'arrow-down'}"]`);
    (same.disabled ? actions.querySelector('button[data-route-action]:not(:disabled)') : same).focus();
  }

  function row(route, index) {
    const item = make('li', 'agent-profile-route');
    const provider = make('select');
    const model = make('select');
    provider.id = `${id}_${index}_provider`;
    model.id = `${id}_${index}_model`;
    provider.setAttribute('aria-label', `${t('ui.provider')} ${index + 1}`);
    model.setAttribute('aria-label', `${t('ui.model.68c2cc7f')} ${index + 1}`);
    const known = providers.map((entry) => [entry.slug, entry.name || entry.slug]);
    if (route.provider && !known.some(([slug]) => slug === route.provider)) known.push([route.provider, route.provider]);
    provider.replaceChildren(...[['', t('agent_profile.pick_provider')], ...known].map(([slug, label]) => {
      const option = make('option', '', label);
      option.value = slug;
      return option;
    }));
    provider.value = route.provider;
    const picker = createModelPicker({ select: model, t, mountSelect, onChange: (next) => { rows[index].model = next; emit(); } });
    const models = () => picker.fill({
      models: providers.find((entry) => entry.slug === rows[index].provider)?.models || [],
      value: rows[index].model,
      emptyLabel: t('agent_profile.pick_model'),
    });
    provider.addEventListener('change', () => {
      rows[index] = routeWithProvider(rows[index], provider.value);
      models();
      emit();
    });
    provider.disabled = disabled;
    model.disabled = disabled;
    const fields = make('div', 'agent-profile-route-fields');
    fields.append(provider, model, picker.input);
    item.append(fields);
    if (!disabled) {
      const actions = make('div', 'agent-profile-actions');
      if (ordered && rows.length > 1) {
        const up = action('arrow-up', index, () => move(index, -1));
        const down = action('arrow-down', index, () => move(index, 1));
        up.disabled = index === 0;
        down.disabled = index === rows.length - 1;
        actions.append(up, down);
      }
      actions.append(action('trash', index, () => {
        rows.splice(index, 1);
        paint();
        emit();
        root.querySelector('.agent-profile-route-add')?.focus();
      }));
      item.append(actions);
    }
    return { item, provider, models };
  }

  function paint() {
    const list = make(ordered ? 'ol' : 'ul', 'agent-profile-route-list');
    const parts = rows.map(row);
    list.append(...parts.map((part) => part.item));
    root.replaceChildren(rows.length ? list : make('p', 'hint agent-profile-section-hint', emptyText));
    for (const part of parts) {
      mountSelect(part.provider);
      part.models();
    }
    if (disabled) return;
    const add = make('button', 'agent-profile-secondary agent-profile-route-add', addLabel);
    add.type = 'button';
    add.addEventListener('click', () => {
      rows.push({ provider: '', model: '' });
      paint();
      const select = root.querySelector('.agent-profile-route:last-child select');
      (select.brandedSelect ? root.querySelector(`#${select.id}Button`) : select)?.focus();
    });
    root.append(add);
  }

  paint();
  return root;
}
