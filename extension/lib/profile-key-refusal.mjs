import { formatMessage } from './i18n.mjs';
import english from './locales/en.mjs';

export const PROFILE_KEY_REFUSAL_KEY = 'bot_mode.profile_key_refused';

export function profileKeyRefused({ status, profile } = {}) {
  const name = String(profile || '').trim();
  return Number(status) === 401 && Boolean(name) && name !== 'default';
}

export function profileKeyRefusalMessage(profile, translate) {
  const name = String(profile || '').trim();
  if (typeof translate === 'function') return translate(PROFILE_KEY_REFUSAL_KEY, { name });
  return formatMessage(english[PROFILE_KEY_REFUSAL_KEY], { name });
}
