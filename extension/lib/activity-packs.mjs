import { ACTIVITY_PACK_SPRITES } from './activity-sprites.mjs';

export const ACTIVITY_PACK_STORAGE_KEY = 'hermesBrowserActivityPack';
export const ACTIVITY_STYLE_STORAGE_KEY = 'hermesBrowserActivityStyle';
export const ACTIVITY_PACKS = Object.freeze(['cobalt-matrix', 'signal-minimal', 'pixel-pulse']);
export const DEFAULT_ACTIVITY_PACK = 'cobalt-matrix';
export const ACTIVITY_STYLES = Object.freeze(['packs', 'kaomoji']);
export const DEFAULT_ACTIVITY_STYLE = 'packs';
const LEGACY_FACES_PACK = 'faces';

export const ACTIVITY_KINDS = Object.freeze([
  'thinking', 'brainstorming', 'searching', 'browsing', 'writing', 'coding',
  'building', 'analyzing', 'comparing', 'compacting', 'merging', 'calling',
  'delegating', 'generating', 'retrying', 'asking', 'failed', 'loading',
]);

export const ACTIVITY_SHOWCASE = Object.freeze(['thinking', 'searching', 'writing', 'coding', 'browsing']);
export const SESSION_LOADER_CYCLE = Object.freeze(['loading', 'thinking', 'searching', 'writing', 'coding']);
export const SESSION_LOADER_STEP_MS = 1350;

export function normalizeActivityPack(value) {
  return ACTIVITY_PACKS.includes(value) ? value : DEFAULT_ACTIVITY_PACK;
}

export function normalizeActivityStyle(value) {
  return ACTIVITY_STYLES.includes(value) ? value : DEFAULT_ACTIVITY_STYLE;
}

export function resolveActivityDisplay({ style, pack } = {}) {
  if (ACTIVITY_STYLES.includes(style)) return { style, pack: normalizeActivityPack(pack) };
  if (pack === LEGACY_FACES_PACK) return { style: 'kaomoji', pack: DEFAULT_ACTIVITY_PACK };
  return { style: DEFAULT_ACTIVITY_STYLE, pack: normalizeActivityPack(pack) };
}

export function normalizeActivityKind(value) {
  return ACTIVITY_KINDS.includes(value) ? value : 'thinking';
}

export function packHasSprites(pack) {
  return Boolean(ACTIVITY_PACK_SPRITES[pack]);
}

export function activitySpriteFrames(pack, kind) {
  const sprites = ACTIVITY_PACK_SPRITES[normalizeActivityPack(pack)];
  if (!sprites) return [];
  return sprites[normalizeActivityKind(kind)] || sprites.thinking;
}

export function activityKindLabelKey(kind) {
  return `activity.kind.${normalizeActivityKind(kind)}`;
}

const ASK = /\b(ask\w*|clarif\w*|approv\w*|confirm\w*|question\w*|prompt\s+user|needs?\s+input)\b/i;
const FAIL = /\b(fail\w*|error\w*|crash\w*|abort\w*|timed?\s*out)\b/i;
const RETRY = /\b(retr\w*|backoff|re-?run\w*|re-?attempt\w*)\b/i;
const DELEGATE = /\b(delegat\w*|subagent\w*|spawn\w*|handoff|hand\s*off|dispatch\w*|worker\w*)\b/i;
const COMPACT = /\b(compact\w*|summari[sz]\w*|compress\w*|condens\w*|prun\w*|truncat\w*)\b/i;
const MERGE = /\b(merg\w*|rebas\w*|combin\w*|stitch\w*|join\w*|blend\w*)\b/i;
const COMPARE = /\b(compar\w*|diff\w*|benchmark\w*|versus|rank\w*)\b/i;
const BRAINSTORM = /\b(brainstorm\w*|ideat\w*|plan\w*|propos\w*|strateg\w*|design\w*)\b/i;
const GENERATE = /\b(generat\w*|render\w*|synthesi[sz]\w*|image\w*|media|audio|video|chart\w*|diagram\w*)\b/i;
const BUILD = /\b(build\w*|compil\w*|bundl\w*|packag\w*|deploy\w*|cargo|webpack|vite|make|docker)\b/i;
const ANALYZE = /\b(analy[sz]\w*|inspect\w*|audit\w*|profil\w*|diagnos\w*|debug\w*|lint\w*|review\w*|pars\w*|scan\w*)\b/i;
const SEARCH = /\b(search\w*|fetch\w*|web|read\w*|grep\w*|glob\w*|find\w*|lookup|explor\w*|list\w*|ls|bookmark\w*|history|extract\w*|quer\w*|memory|view|get)\b/i;
const BROWSE = /\b(brows\w*|navigat\w*|click\w*|scroll\w*|screenshot\w*|page|tab\w*|url|visit\w*|crawl\w*|scrap\w*|dom|browser)\b/i;
const WRITE = /\b(writ\w*|edit\w*|patch\w*|creat\w*|sav\w*|append\w*|draft\w*|compos\w*|updat\w*|replac\w*|fill\w*|renam\w*|note\w*|markdown|doc\w*)\b/i;
const CODE = /\b(term\w*|bash|sh|shell|exec\w*|run\w*|cod\w*|python|node|npm|git|test\w*|eval\w*|script\w*|command\w*|cmd|powershell|sql|process\w*)\b/i;
const LOAD = /\b(load\w*|connect\w*|sync\w*|boot\w*|init\w*|resum\w*|hydrat\w*|warm\w*)\b/i;
const CALL = /\b(call\w*|mcp|rpc|api|webhook|tool|plugin|invok\w*|http|request\w*)\b/i;

function matchKind(text, isTool) {
  if (ASK.test(text)) return 'asking';
  if (!isTool && FAIL.test(text)) return 'failed';
  if (RETRY.test(text)) return 'retrying';
  if (DELEGATE.test(text)) return 'delegating';
  if (COMPACT.test(text)) return 'compacting';
  if (MERGE.test(text)) return 'merging';
  if (COMPARE.test(text)) return 'comparing';
  if (!isTool && BRAINSTORM.test(text)) return 'brainstorming';
  if (BUILD.test(text)) return 'building';
  if (GENERATE.test(text)) return 'generating';
  if (ANALYZE.test(text)) return 'analyzing';
  if (SEARCH.test(text)) return 'searching';
  if (BROWSE.test(text)) return 'browsing';
  if (WRITE.test(text)) return 'writing';
  if (CODE.test(text)) return 'coding';
  if (LOAD.test(text)) return 'loading';
  if (CALL.test(text)) return 'calling';
  return null;
}

const words = (value) => String(value || '').replace(/[_\-/.:]+/g, ' ').trim();

export function classifyToolActivity(name = '', preview = '') {
  const toolName = words(name);
  return matchKind(toolName, true)
    || matchKind(`${toolName} ${words(String(preview || '').slice(0, 140))}`, true)
    || 'calling';
}

export function classifyStatusActivity(status = '') {
  const text = words(status);
  if (!text) return 'thinking';
  return matchKind(text, false) || 'thinking';
}

export function toolCallActivityKind(call = {}, state = 'running') {
  if (state === 'failed') return 'failed';
  return classifyToolActivity(call.rawName || call.tool_name || call.name || '', call.preview || '');
}

export async function readActivityDisplay(storageArea) {
  let saved = {};
  try {
    saved = await storageArea?.get?.([ACTIVITY_STYLE_STORAGE_KEY, ACTIVITY_PACK_STORAGE_KEY]) || {};
  } catch {
    return { style: DEFAULT_ACTIVITY_STYLE, pack: DEFAULT_ACTIVITY_PACK };
  }
  const storedStyle = saved[ACTIVITY_STYLE_STORAGE_KEY];
  const storedPack = saved[ACTIVITY_PACK_STORAGE_KEY];
  const display = resolveActivityDisplay({ style: storedStyle, pack: storedPack });
  const migrate = storedPack === LEGACY_FACES_PACK
    || (storedStyle !== undefined && storedStyle !== display.style)
    || (storedStyle === undefined && storedPack !== undefined);
  if (migrate) {
    try {
      await storageArea?.set?.({ [ACTIVITY_STYLE_STORAGE_KEY]: display.style, [ACTIVITY_PACK_STORAGE_KEY]: display.pack });
    } catch {
      return display;
    }
  }
  return display;
}

export async function saveActivityDisplay(storageArea, display = {}) {
  const next = resolveActivityDisplay(display);
  await storageArea?.set?.({ [ACTIVITY_STYLE_STORAGE_KEY]: next.style, [ACTIVITY_PACK_STORAGE_KEY]: next.pack });
  return next;
}
