import { continueInSessionCopy } from './legacy-session-fork.mjs';

export function latestReply(messages = []) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.role === 'user') return null;
    if (row?.role === 'assistant' && String(row.content || '').trim()) return row;
  }
  return null;
}

export function canBranchFromReply({
  record = null, messages = [], sessionId = '', forkAdvertised = false,
  busy = false, room = false, botChat = false, restSession = true,
} = {}) {
  if (!record || record.role !== 'assistant' || !String(record.content || '').trim()) return false;
  if (!forkAdvertised || busy || room || botChat || !restSession) return false;
  if (!String(sessionId || '').trim()) return false;
  return latestReply(messages) === record;
}

export async function branchChatFromReply({ sessionId, fetchJson, openCopy, makeCopyId, encodeId } = {}) {
  return continueInSessionCopy({
    sessionId,
    fetchJson,
    openCopy,
    makeCopyId,
    encodeId,
    resend: async () => true,
  });
}
