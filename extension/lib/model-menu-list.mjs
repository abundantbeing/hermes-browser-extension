import { modelLogoElement } from './model-logos.mjs';

export const FAVORITE_MODELS_STORAGE_KEY = 'hermesBrowserFavoriteModels';
const FAVORITES_LIMIT = 64;
const CHECK = 'M10 18H8v-2h2v2Zm-2-2H6v-2h2v2Zm4-2v2h-2v-2h2Zm-6 0H4v-2h2v2Zm8 0h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2V8h2v2Zm2-2h-2V6h2v2Z';
const STAR_OUTLINE = 'M10 0h4v2h-4zM8 2h2v4H8zm6 0h2v4h-2zM0 6h8v2H0zm16 0h8v2h-8zM0 8h2v2H0zm22 0h2v2h-2zM2 10h2v2H2zm18 0h2v2h-2zM4 12h2v4H4zm14 0h2v4h-2zM2 16h2v6H2zm18 0h2v6h-2zM10 16h4v2h-4zm-2 2h2v2H8zm6 0h2v2h-2zM4 20h4v2H4zm12 0h4v2h-4z';
const STAR_FILLED = 'M10 0h4v2h-4zM8 2h8v4H8zM0 6h24v4H0zm2 4h20v2H2zm2 2h16v4H4zm-2 4h20v2H2zm0 2h8v2H2zm12 0h8v2h-8zm-12 2h6v2H2zm14 0h6v2h-6z';

export function normalizeFavoriteModels(value) {
  const seen = new Set();
  const list = [];
  for (const item of Array.isArray(value) ? value : []) {
    const id = typeof item === 'string' ? item.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    list.push(id);
    if (list.length >= FAVORITES_LIMIT) break;
  }
  return list;
}

export function toggleFavoriteModel(favorites, modelId) {
  const list = normalizeFavoriteModels(favorites);
  const id = String(modelId || '').trim();
  if (!id) return list;
  return list.includes(id) ? list.filter((item) => item !== id) : normalizeFavoriteModels([id, ...list]);
}

export async function loadFavoriteModels(storageArea) {
  try {
    const saved = await storageArea?.get?.(FAVORITE_MODELS_STORAGE_KEY);
    return normalizeFavoriteModels(saved?.[FAVORITE_MODELS_STORAGE_KEY]);
  } catch {
    return [];
  }
}

export async function saveFavoriteModels(storageArea, favorites) {
  const list = normalizeFavoriteModels(favorites);
  await storageArea?.set?.({ [FAVORITE_MODELS_STORAGE_KEY]: list });
  return list;
}

function providerName(model = {}) {
  return String(model.providerLabel || model.provider || model.owner || 'Models');
}

function providerKey(model = {}) {
  return String(model.provider || model.owner || model.providerLabel || 'models').toLowerCase();
}

export function modelSearchText(model = {}, displayName = '') {
  return [
    displayName,
    model.label,
    model.rawModelId,
    model.id,
    model.provider,
    model.providerLabel,
    model.reasoning ? 'thinks reasoning' : '',
    model.fast ? 'fast' : '',
  ].filter(Boolean).join(' ').toLowerCase();
}

export function modelMenuSections({ models = [], favorites = [], query = '', displayName = (model) => model.label || model.id } = {}) {
  const list = Array.isArray(models) ? models.filter((model) => model && model.id) : [];
  const favoriteIds = normalizeFavoriteModels(favorites);
  const favoriteSet = new Set(favoriteIds);
  const needle = String(query || '').trim().toLowerCase();
  if (needle) {
    const terms = needle.split(/\s+/).filter(Boolean);
    const matches = list.filter((model) => {
      const hay = modelSearchText(model, displayName(model));
      return terms.every((term) => hay.includes(term));
    });
    const ordered = [
      ...matches.filter((model) => favoriteSet.has(model.id)),
      ...matches.filter((model) => !favoriteSet.has(model.id)),
    ];
    return [{ kind: 'results', count: ordered.length, rows: ordered.map((model) => ({ model, showProvider: true })) }];
  }
  const byId = new Map(list.map((model) => [model.id, model]));
  const favoriteRows = favoriteIds.map((id) => byId.get(id)).filter(Boolean).map((model) => ({ model, showProvider: true }));
  const groups = new Map();
  for (const model of list) {
    const key = providerKey(model);
    if (!groups.has(key)) groups.set(key, { kind: 'provider', label: providerName(model), rows: [] });
    groups.get(key).rows.push({ model, showProvider: false });
  }
  return [
    ...(favoriteRows.length ? [{ kind: 'favorites', rows: favoriteRows }] : []),
    ...groups.values(),
  ];
}

function starIcon(doc, on) {
  const template = doc.createElement('template');
  template.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="${on ? 'star-filled' : 'star'}"><path d="${on ? STAR_FILLED : STAR_OUTLINE}"/></svg>`;
  return template.content.firstChild;
}

export function renderModelMenuSections({
  doc = globalThis.document,
  container,
  sections = [],
  selectedId = '',
  favorites = [],
  translate = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key),
  displayName = (model) => model.label || model.id,
  detail = () => '',
  contextText = () => '',
  isDisabled = () => false,
  isObserved = () => false,
  selectedExtras = null,
  emptyText = '',
} = {}) {
  if (!container) return [];
  const favoriteSet = new Set(normalizeFavoriteModels(favorites));
  container.replaceChildren();
  container.setAttribute('role', 'listbox');
  const picks = [];
  let index = 0;
  for (const section of sections) {
    if (!section.rows.length) continue;
    const heading = doc.createElement('div');
    heading.className = 'model-group-title model-menu-section';
    heading.dataset.section = section.kind;
    heading.setAttribute('role', 'presentation');
    heading.textContent = section.kind === 'favorites'
      ? translate('model_menu.favorites')
      : section.kind === 'results'
        ? translate(section.count === 1 ? 'model_menu.result' : 'model_menu.results', { count: section.count })
        : section.label;
    container.append(heading);
    for (const { model, showProvider } of section.rows) {
      const name = displayName(model);
      const provider = providerName(model);
      const selected = model.id === selectedId;
      const favorite = favoriteSet.has(model.id);
      const row = doc.createElement('div');
      row.className = 'model-row';
      row.dataset.modelId = model.id;
      if (selected) row.dataset.selected = 'true';
      const pick = doc.createElement('button');
      pick.type = 'button';
      pick.id = `modelMenuOption${index}`;
      index += 1;
      pick.className = `model-option model-row-pick${selected ? ' selected' : ''}${isObserved(model) ? ' observed' : ''}`;
      pick.dataset.modelId = model.id;
      pick.setAttribute('role', 'option');
      pick.setAttribute('aria-selected', String(selected));
      pick.title = [`${provider} · ${model.rawModelId || model.id}`, detail(model)].filter(Boolean).join('\n');
      if (isDisabled(model)) {
        pick.disabled = true;
        pick.setAttribute('aria-disabled', 'true');
      }
      const logo = doc.createElement('span');
      logo.className = 'model-row-logo';
      logo.append(modelLogoElement(doc, model, { size: 16 }));
      const copy = doc.createElement('span');
      copy.className = 'model-row-copy';
      const label = doc.createElement('span');
      label.className = 'model-option-name';
      label.textContent = name;
      copy.append(label);
      const sub = doc.createElement('span');
      sub.className = 'model-row-sub';
      sub.textContent = [showProvider ? provider : '', contextText(model)].filter(Boolean).join(' · ');
      if (sub.textContent) copy.append(sub);
      pick.append(logo, copy);
      if (model.reasoning === true && !selected) {
        const tag = doc.createElement('span');
        tag.className = 'model-row-tag';
        tag.textContent = translate('model_menu.thinks');
        pick.append(tag);
      }
      row.append(pick);
      if (selected && selectedExtras) {
        const extras = selectedExtras(model);
        if (extras) row.append(extras);
      }
      if (selected) {
        const template = doc.createElement('template');
        template.innerHTML = `<span class="model-row-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="check"><path d="${CHECK}"/></svg></span>`;
        row.append(template.content.firstChild);
      }
      const star = doc.createElement('button');
      star.type = 'button';
      star.className = `model-row-star pixel-icon-button${favorite ? ' on' : ''}`;
      star.dataset.favoriteModel = model.id;
      star.setAttribute('aria-pressed', String(favorite));
      const starLabel = translate(favorite ? 'model_menu.favorite_remove' : 'model_menu.favorite_add', { model: name });
      star.setAttribute('aria-label', starLabel);
      star.dataset.tip = starLabel;
      star.append(starIcon(doc, favorite));
      row.append(star);
      container.append(row);
      picks.push(pick);
    }
  }
  if (!picks.length && emptyText) {
    const empty = doc.createElement('div');
    empty.className = 'model-group-title model-menu-empty';
    empty.textContent = emptyText;
    container.append(empty);
  }
  return picks;
}

export function moveModelMenuCursor(picks = [], current = -1, key = '') {
  const enabled = picks.map((pick, position) => (pick.disabled ? -1 : position)).filter((position) => position >= 0);
  if (!enabled.length) return -1;
  if (key === 'Home') return enabled[0];
  if (key === 'End') return enabled.at(-1);
  const at = enabled.indexOf(current);
  if (key === 'ArrowDown') return at < 0 ? enabled[0] : enabled[Math.min(enabled.length - 1, at + 1)];
  if (key === 'ArrowUp') return at < 0 ? enabled.at(-1) : enabled[Math.max(0, at - 1)];
  return current;
}
