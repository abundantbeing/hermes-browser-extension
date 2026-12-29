import { PET_PAGE, searchPets } from './pet-gallery.mjs';
import { paintPetPicture } from './pet-stage.mjs';

const SEARCH_MS = 80;
const ART_W = 48;
const ART_H = 52;
const CHECK_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true" data-icon="check"><path d="M10 18H8v-2h2v2Zm-2-2H6v-2h2v2Zm4-2v2h-2v-2h2Zm-6 0H4v-2h2v2Zm8 0h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2V8h2v2Zm2-2h-2V6h2v2Z"/></svg>';

export function createPetPicker({ root, search, grid, hint, retry, summary, pets, t, formatCount = String, scope = () => ({}), chosen = () => null, normalFace = () => undefined, onPick = () => undefined, onRemove = () => undefined } = {}) {
  const doc = grid.ownerDocument;
  const win = doc.defaultView;
  const tiles = new Map();
  let gallery = { state: 'idle', pets: [] };
  let limit = PET_PAGE;
  let picked = 0;
  let searchTimer = 0;
  let views = null;
  let end = null;
  let trouble = '';
  let total = 0;
  let none = null;

  const chosenSlug = () => chosen()?.slug || '';

  function observer() {
    if (views || typeof win.IntersectionObserver !== 'function') return views;
    views = new win.IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (entry.target === end) {
          limit += PET_PAGE;
          render();
          return;
        }
        views.unobserve(entry.target);
        void paintThumb(entry.target);
      }
    }, { root: null, rootMargin: '160px' });
    return views;
  }

  async function paintThumb(tile) {
    const pet = tile.hermesPet;
    const frame = tile.querySelector('.pet-tile-art');
    if (!pet || frame.dataset.state) return;
    frame.dataset.state = 'loading';
    const url = await pets.thumbs.get(pet, scope());
    if (!url) {
      frame.dataset.state = 'missing';
      return;
    }
    const picture = new win.Image();
    picture.src = url;
    await picture.decode?.().catch(() => undefined);
    const canvas = doc.createElement('canvas');
    if (!paintPetPicture(canvas, picture, ART_W, ART_H)) {
      frame.dataset.state = 'missing';
      return;
    }
    tile.hermesThumb = url;
    frame.replaceChildren(canvas);
    frame.dataset.state = 'ready';
  }

  function buildTile(name) {
    const tile = doc.createElement('button');
    tile.type = 'button';
    tile.className = 'pet-tile';
    tile.setAttribute('role', 'option');
    const art = doc.createElement('span');
    art.className = 'pet-tile-art';
    const label = doc.createElement('span');
    label.className = 'pet-tile-name';
    label.textContent = name;
    const check = doc.createElement('span');
    check.className = 'pet-tile-check';
    check.innerHTML = CHECK_ICON;
    tile.append(art, label, check);
    tile.title = name;
    return tile;
  }

  function petTile(pet) {
    let tile = tiles.get(pet.slug);
    if (!tile) {
      tile = buildTile(pet.displayName);
      tile.dataset.slug = pet.slug;
      tile.addEventListener('click', () => { void pick(tile.hermesPet); });
      tiles.set(pet.slug, tile);
    }
    tile.hermesPet = pet;
    return tile;
  }

  function noneTile() {
    if (!none) {
      none = buildTile('');
      none.dataset.slug = '';
      none.addEventListener('click', () => {
        if (!chosenSlug()) return;
        picked += 1;
        trouble = '';
        onRemove();
        sync();
      });
    }
    const name = t('bot_mode.pet_normal_face');
    none.querySelector('.pet-tile-name').textContent = name;
    none.title = name;
    normalFace(none.querySelector('.pet-tile-art'));
    return none;
  }

  async function pick(pet) {
    if (!pet || pet.slug === chosenSlug()) return;
    const mine = (picked += 1);
    trouble = '';
    const thumb = tiles.get(pet.slug)?.hermesThumb || '';
    const ready = pets.pictureOf(pet, scope()).catch(() => ({ picture: '', shared: false }));
    onPick({ pet, thumb, ready });
    sync();
    const { picture } = await ready;
    if (picture || mine !== picked) return;
    trouble = t('bot_mode.pet_unavailable', { name: pet.displayName });
    onRemove({ failed: true });
    sync();
  }

  function status() {
    if (trouble) return trouble;
    const count = t('bot_mode.pet_count', { count: formatCount(total) });
    if (gallery.state === 'idle') return '';
    if (gallery.state === 'loading') return gallery.pets.length ? `${count} · ${t('bot_mode.pet_loading_rest')}` : t('bot_mode.pet_loading_installed');
    if (gallery.state === 'saved') return t('bot_mode.pet_offline_saved');
    if (gallery.state === 'failed') return t(gallery.pets.length ? 'bot_mode.pet_offline_installed' : 'bot_mode.pet_gallery_failed');
    if (!total) return t(String(search?.value || '').trim() ? 'bot_mode.pet_no_match' : 'bot_mode.pet_gallery_empty');
    return count;
  }

  function sync() {
    const slug = chosenSlug();
    let stop = null;
    for (const tile of grid.querySelectorAll('.pet-tile')) {
      const on = (tile.dataset.slug || '') === slug;
      tile.setAttribute('aria-selected', String(on));
      tile.tabIndex = -1;
      if (on) stop = tile;
    }
    stop ||= grid.querySelector('.pet-tile');
    if (stop) stop.tabIndex = 0;
    if (summary) summary.textContent = chosen()?.displayName || t('bot_mode.pet_none');
    if (hint) hint.textContent = status();
  }

  function render() {
    const query = String(search?.value || '').trim();
    const found = searchPets(gallery.pets, query, chosenSlug());
    const shown = found.slice(0, limit);
    const nodes = shown.map(petTile);
    if (!query) nodes.unshift(noneTile());
    if (found.length > shown.length) {
      end ||= Object.assign(doc.createElement('span'), { className: 'pet-grid-end' });
      nodes.push(end);
    }
    const focused = doc.activeElement;
    grid.replaceChildren(...nodes);
    if (focused && focused !== doc.activeElement && grid.contains(focused)) focused.focus({ preventScroll: true });
    const watcher = observer();
    for (const pet of shown) {
      const tile = tiles.get(pet.slug);
      if (tile.querySelector('.pet-tile-art').dataset.state) continue;
      if (watcher) watcher.observe(tile);
      else void paintThumb(tile);
    }
    if (watcher && end?.isConnected) {
      watcher.unobserve(end);
      watcher.observe(end);
    }
    total = found.length;
    sync();
    if (retry) retry.hidden = !['saved', 'failed'].includes(gallery.state);
  }

  async function load({ force = false } = {}) {
    if (force) {
      pets.refresh();
      for (const tile of tiles.values()) {
        const art = tile.querySelector('.pet-tile-art');
        if (art.dataset.state === 'missing') delete art.dataset.state;
      }
    }
    if (!gallery.pets.length || force) gallery = { state: 'loading', pets: gallery.pets };
    render();
    await pets.gallery.load({ ...scope(), force, onUpdate: (next) => {
      gallery = next;
      render();
    } });
  }

  function close() {
    pets.gallery.stop();
    views?.disconnect();
    clearTimeout(searchTimer);
    for (const tile of tiles.values()) if (tile.querySelector('.pet-tile-art').dataset.state === 'loading') delete tile.querySelector('.pet-tile-art').dataset.state;
  }

  function reset() {
    close();
    picked += 1;
    trouble = '';
    limit = PET_PAGE;
    gallery = { state: 'idle', pets: [] };
    tiles.clear();
    grid.replaceChildren();
    if (search) search.value = '';
    if (hint) hint.textContent = '';
    if (retry) retry.hidden = true;
    pets.thumbs.clear();
    if (root) root.open = false;
  }

  function move(event) {
    const all = [...grid.querySelectorAll('.pet-tile')];
    const at = all.indexOf(doc.activeElement);
    if (at < 0) return;
    const columns = Math.max(1, all.filter((tile) => tile.offsetTop === all[0].offsetTop).length);
    const rtl = doc.documentElement.dir === 'rtl' ? -1 : 1;
    const step = { ArrowRight: rtl, ArrowLeft: -rtl, ArrowDown: columns, ArrowUp: -columns, Home: -at, End: all.length - 1 - at }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = all[Math.min(all.length - 1, Math.max(0, at + step))];
    all[at].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  }

  root?.addEventListener('toggle', () => {
    if (root.open) void load();
    else close();
  });
  search?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      limit = PET_PAGE;
      render();
    }, SEARCH_MS);
  });
  search?.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    grid.querySelector('.pet-tile')?.focus();
  });
  retry?.addEventListener('click', () => { void load({ force: true }); });
  grid.addEventListener('keydown', move);

  return { load, close, reset, sync, render };
}
