import { BROWSER_CONTROL_RISKS, classifyBrowserControlAction } from './browser-control-safety.mjs';

// Public ref names and approval previews are shortened. Never compare those
// prefixes as identity or feed only a prefix to the sensitive-field policy.
export function selectIdentity(live, values) {
  if (!Number.isSafeInteger(live?.backendDOMNodeId) || live.backendDOMNodeId <= 0 || live.disabled
    || typeof live.role !== 'string' || !live.role.trim() || live.role.length > 80
    || typeof live.name !== 'string' || live.name.length > 4096
    || typeof live.descriptor !== 'string' || live.descriptor.length > 4096) return null;
  let parts;
  try { parts = JSON.parse(live.descriptor); } catch { return null; }
  if (!Array.isArray(parts) || parts.length < 9 || parts.some(part => part !== null && typeof part !== 'string')) return null;
  // Keep field boundaries for equality, but classify the original plain text.
  for (const target of [live, { name: parts.join(' ') }]) {
    const decision = classifyBrowserControlAction({ action: 'browser_select', arguments: { values }, target });
    if (decision.risk !== BROWSER_CONTROL_RISKS.APPROVAL || decision.reason !== 'multi-select') return null;
  }
  const { backendDOMNodeId, role, name, descriptor } = live;
  return Object.freeze({ backendDOMNodeId, role, name, descriptor });
}

export function sameSelectIdentity(expected, actual) {
  return Boolean(expected && actual && expected.backendDOMNodeId === actual.backendDOMNodeId
    && expected.role === actual.role && expected.name === actual.name && expected.descriptor === actual.descriptor);
}
