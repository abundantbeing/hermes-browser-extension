import { WS_METHODS } from './gateway-ws.mjs';

function clean(value) {
  return String(value ?? '').trim();
}

function rowsOf(payload) {
  return [payload?.messages, payload?.history, payload?.data].find(Array.isArray) || null;
}

export async function readSessionTranscriptViaSocket(client, sessionId, { profile = '', timeoutMs = 20_000 } = {}) {
  const id = clean(sessionId);
  if (!id || client?.readyState !== 1 || typeof client.request !== 'function') throw new Error('dashboard-offline');
  const authority = client.readyPayload?.session_authority === true;
  const scope = !authority && profile ? { profile } : {};
  let live = id;
  let subscription = '';
  try {
    const snapshot = await client.request(WS_METHODS.sessionResume, { session_id: id, ...scope }, { timeoutMs });
    live = clean(snapshot?.session_id) || id;
    subscription = clean(snapshot?.subscription_id);
    const messages = rowsOf(snapshot) || rowsOf(await client.request(WS_METHODS.sessionHistory, { session_id: live, ...scope }, { timeoutMs }));
    if (!messages) throw new Error('no-messages');
    return { session: snapshot?.info || null, messages };
  } finally {
    if (subscription) await client.request(WS_METHODS.sessionDetach, { session_id: live, subscription_id: subscription }, { timeoutMs }).catch(() => undefined);
  }
}
