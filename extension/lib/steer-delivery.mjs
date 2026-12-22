export const STEER_PHASE = Object.freeze({
  NONE: '',
  QUEUED: 'queued',
  BATCH_ENDED: 'batch-ended',
  DELIVERED: 'delivered',
});

const FINISHED_TOOL = /^(completed|finished|done|success|error|failed)$/i;
const STARTED_TOOL = /^(started|running|begin|pending)$/i;

export function nextSteerPhase(phase = STEER_PHASE.NONE, event = {}) {
  if (phase !== STEER_PHASE.QUEUED && phase !== STEER_PHASE.BATCH_ENDED) return phase;
  const finishedTool = event.kind === 'tool' && FINISHED_TOOL.test(String(event.status || ''));
  if (finishedTool) return STEER_PHASE.BATCH_ENDED;
  if (phase !== STEER_PHASE.BATCH_ENDED) return phase;
  if (event.kind === 'text' || event.kind === 'reasoning') return STEER_PHASE.DELIVERED;
  if (event.kind === 'tool' && STARTED_TOOL.test(String(event.status || ''))) return STEER_PHASE.DELIVERED;
  return phase;
}
