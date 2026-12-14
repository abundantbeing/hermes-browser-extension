export const TEST_CONNECTION_LABEL_KEYS = Object.freeze({
  idle: 'ui.test.984816fd',
  testing: 'settings.test.button.testing',
});

const STARTUP_IDLE_LABEL_KEY = 'ui.test.connection.f7dafbab';

export function testConnectionButtonLabelKey(state, { startup = false } = {}) {
  if (state === 'testing') return TEST_CONNECTION_LABEL_KEYS.testing;
  return startup ? STARTUP_IDLE_LABEL_KEY : TEST_CONNECTION_LABEL_KEYS.idle;
}

export function testConnectionResultTip(ok, { detail = '', troubleshooting = '', probeDetail = '', fallback = '' } = {}) {
  if (ok) return { key: 'settings.test.connected', params: {} };
  return { key: 'settings.test.failed', params: { detail: detail || troubleshooting || probeDetail || fallback } };
}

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

export function startupDockTip(button, fallback = '') {
  const result = button?.id === 'startupTestConnectionButton' ? button.dataset?.testConnectionResult : '';
  return result || fallback;
}
