import { DEFAULT_SETTINGS, normalizeGatewayUrl } from './common.mjs';
import {
  CONNECTION_TRANSPORTS,
  isLoopbackGatewayUrl,
  legacyGatewayModeForConnection,
} from './connection-modes.mjs';
import { ACCOUNT_REASONS, probeAccountSupport } from './hermes-account.mjs';

export const CONNECT_PLACES = Object.freeze({
  LOCAL: 'local',
  REMOTE: 'remote',
  CLOUD: 'cloud',
});

export const CONNECT_STEPS = Object.freeze({
  SIGN_IN: 'sign-in',
  WEB: 'web',
  KEY: 'key',
  CONNECT: 'connect',
  NOT_FOUND: 'not-found',
  ADDRESS: 'address',
  CLOUD: 'cloud',
});

export const API_PORT = '8642';
export const WEB_PORT = '9120';
export const LOCAL_API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
export const LOCAL_WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

const PROBE_TIMEOUT_MS = 4_000;

function privateIpv4(hostname) {
  const parts = String(hostname).split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = parts;
  return first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
    || (first === 169 && second === 254)
    || (first === 100 && second >= 64 && second <= 127);
}

export function isPrivateHost(hostname = '') {
  const host = String(hostname).toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (privateIpv4(host)) return true;
  if (/^\[f[cd][0-9a-f]{2}:/.test(host) || /^\[fe[89ab][0-9a-f]:/.test(host)) return true;
  if (host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.internal') || host.endsWith('.ts.net')) return true;
  return !host.includes('.') && !host.startsWith('[');
}

function parseTyped(raw = '') {
  const text = String(raw || '').trim();
  if (!text) return null;
  const typedScheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1]?.toLowerCase() || '';
  if (typedScheme && !['http', 'https'].includes(typedScheme)) return null;
  try {
    const url = new URL(typedScheme ? text : `http://${text}`);
    if (!url.hostname || url.username || url.password) return null;
    const authority = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0];
    const typedPort = /:(\d+)$/.exec(authority)?.[1] || '';
    return { url, typedScheme, typedPort };
  } catch {
    return null;
  }
}

export function connectAddresses(raw = '') {
  const parsed = parseTyped(raw);
  if (!parsed) return [];
  const { url, typedScheme, typedPort } = parsed;
  const host = url.hostname;
  const path = url.pathname.replace(/\/+$/, '');
  const open = isPrivateHost(host) || isLoopbackGatewayUrl(url.origin);
  const at = (scheme, port) => `${scheme}://${host}${port ? `:${port}` : ''}${path}`;
  if (typedScheme === 'http' && !open) return [];
  if (typedPort) {
    if (typedScheme) return [at(typedScheme, typedPort)];
    return open ? [at('http', typedPort), at('https', typedPort)] : [at('https', typedPort)];
  }
  if (typedScheme === 'https') return [at('https', ''), at('https', WEB_PORT)];
  if (typedScheme === 'http') return [at('http', API_PORT), at('http', WEB_PORT), at('http', '')];
  if (!open) return [at('https', ''), at('https', WEB_PORT)];
  if (host.endsWith('.ts.net')) return [at('https', ''), at('https', WEB_PORT), at('http', API_PORT), at('http', WEB_PORT)];
  return [at('http', API_PORT), at('http', WEB_PORT), at('https', '')];
}

export function connectAddressProblem(raw = '') {
  if (!String(raw || '').trim()) return 'required';
  const parsed = parseTyped(raw);
  if (!parsed) return 'invalid';
  if (parsed.typedScheme === 'http' && !connectAddresses(raw).length) return 'https-required';
  return '';
}

function timeoutSignal() {
  return typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(PROBE_TIMEOUT_MS) : undefined;
}

export async function answersAsHermesApi(address, { fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  try {
    const response = await fetchImpl(`${String(address).replace(/\/+$/, '')}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: timeoutSignal(),
    });
    if (!response?.ok) return false;
    const payload = await response.json();
    return payload?.status === 'ok';
  } catch {
    return false;
  }
}

export async function findHermes(addresses = [], { fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  const answers = await Promise.all(addresses.map(async (address) => {
    const [api, account] = await Promise.all([
      answersAsHermesApi(address, { fetchImpl }),
      probeAccountSupport(address, { fetchImpl }),
    ]);
    return { address, api, account };
  }));
  const signIn = answers.find((answer) => answer.account.available);
  const api = answers.find((answer) => answer.api);
  const web = answers.find((answer) => answer.account.reason === ACCOUNT_REASONS.NOT_GATED && isLoopbackGatewayUrl(answer.address));
  return {
    signInUrl: signIn?.address || '',
    providers: signIn?.account.providers || [],
    apiUrl: api?.address || '',
    webUrl: web?.address || '',
  };
}

export function connectStep({ place = CONNECT_PLACES.LOCAL, address = '', found = null, hasKey = false } = {}) {
  if (place === CONNECT_PLACES.CLOUD) return CONNECT_STEPS.CLOUD;
  if (place === CONNECT_PLACES.REMOTE && connectAddressProblem(address)) return CONNECT_STEPS.ADDRESS;
  if (hasKey && found?.apiUrl) return CONNECT_STEPS.CONNECT;
  if (found?.signInUrl) return CONNECT_STEPS.SIGN_IN;
  if (place === CONNECT_PLACES.LOCAL && found?.webUrl) return CONNECT_STEPS.WEB;
  if (found?.apiUrl) return CONNECT_STEPS.KEY;
  return CONNECT_STEPS.NOT_FOUND;
}

export function connectionForStep({ place = CONNECT_PLACES.LOCAL, step = '', found = null, apiKey = '', current = '' } = {}) {
  const local = place === CONNECT_PLACES.LOCAL;
  const signIn = step === CONNECT_STEPS.SIGN_IN;
  const connectionMode = local ? 'local' : 'remote';
  const connectionTransport = local
    ? CONNECTION_TRANSPORTS.LOCAL_API
    : (signIn ? CONNECTION_TRANSPORTS.REMOTE_DASHBOARD : CONNECTION_TRANSPORTS.REMOTE_API);
  const key = signIn ? '' : String(apiKey || '').trim();
  const address = local
    ? (found?.apiUrl || (isLoopbackGatewayUrl(current) ? current : DEFAULT_SETTINGS.gatewayUrl))
    : (signIn ? found?.signInUrl : found?.apiUrl);
  return {
    connectionSchemaVersion: DEFAULT_SETTINGS.connectionSchemaVersion,
    connectionMode,
    connectionTransport,
    gatewayMode: legacyGatewayModeForConnection({ connectionMode, connectionTransport }),
    gatewayUrl: normalizeGatewayUrl(address || DEFAULT_SETTINGS.gatewayUrl),
    apiKey: key,
    tokenSource: key ? 'manual' : '',
    trustedDashboardOrigin: '',
    ...(local && signIn && found?.signInUrl ? { hermesWebAddress: found.signInUrl === LOCAL_WEB_ORIGIN ? '' : found.signInUrl } : {}),
  };
}

export function addressesForPlace(place, address = '', webAddress = '') {
  if (place === CONNECT_PLACES.CLOUD) return [];
  if (place === CONNECT_PLACES.REMOTE) return connectAddresses(address);
  const typed = connectAddresses(address).filter((candidate) => isLoopbackGatewayUrl(candidate));
  const web = isLoopbackGatewayUrl(webAddress) ? [webAddress] : [];
  const elsewhere = typed.length && !typed.includes(LOCAL_API_ORIGIN);
  if (elsewhere) return [...new Set([...typed, ...web.filter((candidate) => candidate !== LOCAL_WEB_ORIGIN)])];
  return [...new Set([LOCAL_API_ORIGIN, ...web, LOCAL_WEB_ORIGIN])];
}
