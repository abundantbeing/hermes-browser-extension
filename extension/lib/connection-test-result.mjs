export const TEST_CONNECTION_LABEL_KEYS = Object.freeze({
  idle: 'ui.test.984816fd',
  testing: 'settings.test.button.testing',
});

const STARTUP_IDLE_LABEL_KEY = 'ui.test.connection.f7dafbab';

export function testConnectionButtonLabelKey(state, { startup = false } = {}) {
  if (state === 'testing') return TEST_CONNECTION_LABEL_KEYS.testing;
  return startup ? STARTUP_IDLE_LABEL_KEY : TEST_CONNECTION_LABEL_KEYS.idle;
}

// The note a finished test leaves. A failure names the actual reason when the test
// knows it (a refused write, a rejected Save) before falling back to the general
// connection troubleshooting, the probed address, or a plain "not connected".
export function testConnectionResultNote(ok, { detail = '', troubleshooting = '', probeDetail = '', fallback = '' } = {}) {
  if (ok) return { kind: 'saved', key: 'settings.test.connected', params: {} };
  return {
    kind: 'warn',
    key: 'settings.test.failed',
    params: { detail: detail || troubleshooting || probeDetail || fallback },
  };
}

// Counts Settings form edits so a test can tell whether the form changed after it
// started: its result then belongs to an address the form no longer shows.
export function apiKeyProbeVerdict(status) {
  return status === 401 || status === 403 ? 'rejected' : 'accepted';
}

export function createSettingsEditClock() {
  let revision = 0;
  return {
    edited() {
      revision += 1;
    },
    start() {
      const startedAt = revision;
      return () => startedAt === revision;
    },
  };
}
