export const PET_STORE_KEY = 'hermesPets';
export const PET_LEGACY_KEY = 'hermesBotPetAvatars';
const LOCK_NAME = 'hermes-pets';

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isPicture = (value) => typeof value === 'string' && value.startsWith('data:image/');

export function petAgentKey(gateway, profile) {
  const source = String(gateway || '').trim();
  const name = String(profile || '').trim();
  return source && name ? JSON.stringify([source, name]) : '';
}

export function petEntry(value) {
  if (!isRecord(value)) return null;
  const slug = String(value.slug || '').trim();
  if (!slug) return null;
  return {
    slug,
    displayName: String(value.displayName || slug),
    icon: isPicture(value.icon) ? value.icon : '',
    sheetUrl: String(value.sheetUrl || value.spritesheetUrl || ''),
    version: Number(value.version) || 0,
    generated: value.generated === true,
    confirmed: value.confirmed === true,
    local: value.local === true,
    over: String(value.over || ''),
    savedAt: Number(value.savedAt || value.cachedAt) || 0,
  };
}

export function readPetEntries(value) {
  const agents = new Map();
  for (const [key, raw] of Object.entries(isRecord(value?.agents) ? value.agents : {})) {
    const entry = petEntry(raw);
    if (entry) agents.set(key, entry);
  }
  return agents;
}

export function movedPetEntries(legacy, gateways, existing = new Map()) {
  const moved = new Map();
  for (const [profile, raw] of Object.entries(isRecord(legacy) ? legacy : {})) {
    const entry = petEntry(raw);
    if (!entry) continue;
    for (const gateway of gateways) {
      const key = petAgentKey(gateway, profile);
      if (key && !existing.has(key)) moved.set(key, { ...entry, confirmed: false });
    }
  }
  return moved;
}

function createLock(locks) {
  let chain = Promise.resolve();
  return (task) => {
    if (typeof locks?.request === 'function') return locks.request(LOCK_NAME, task);
    const run = chain.then(task, task);
    chain = run.catch(() => undefined);
    return run;
  };
}

export function createPetStore({ storage, locks = globalThis.navigator?.locks, now = () => Date.now(), onChange = () => undefined } = {}) {
  const locked = createLock(locks);
  let agents = new Map();

  async function read(keys) {
    return (await storage?.get?.(keys)) || {};
  }

  async function write(next) {
    await storage?.set?.({ [PET_STORE_KEY]: { version: 1, agents: Object.fromEntries(next) } });
    agents = next;
  }

  async function load({ gateways = [] } = {}) {
    return locked(async () => {
      const stored = await read([PET_STORE_KEY, PET_LEGACY_KEY]);
      const current = readPetEntries(stored[PET_STORE_KEY]);
      agents = current;
      const known = [...new Set(gateways.map((gateway) => String(gateway || '').trim()).filter(Boolean))];
      if (stored[PET_LEGACY_KEY] === undefined || !known.length) return agents;
      const moved = movedPetEntries(stored[PET_LEGACY_KEY], known, current);
      if (moved.size) await write(new Map([...current, ...moved]));
      await storage.remove?.(PET_LEGACY_KEY);
      return agents;
    });
  }

  async function change(key, update) {
    if (!key) return null;
    const result = await locked(async () => {
      const next = readPetEntries((await read([PET_STORE_KEY]))[PET_STORE_KEY]);
      const entry = petEntry(update(next.get(key) || null));
      if (entry) next.set(key, { ...entry, savedAt: entry.savedAt || now() });
      else next.delete(key);
      await write(next);
      return next.get(key) || null;
    });
    onChange(key);
    return result;
  }

  function adopt(value) {
    const before = agents;
    agents = readPetEntries(value);
    for (const key of new Set([...before.keys(), ...agents.keys()])) {
      if (JSON.stringify(before.get(key)) !== JSON.stringify(agents.get(key))) onChange(key);
    }
  }

  return {
    load,
    adopt,
    get: (key) => agents.get(key) || null,
    entries: () => [...agents],
    save: (key, entry) => change(key, () => ({ ...entry, savedAt: now() })),
    patch: (key, fields) => change(key, (current) => (current ? { ...current, ...fields } : null)),
    remove: (key) => change(key, () => null),
    async move(from, to) {
      const entry = agents.get(from);
      if (!entry || !to || from === to) return;
      await change(to, () => entry);
      await change(from, () => null);
    },
  };
}
