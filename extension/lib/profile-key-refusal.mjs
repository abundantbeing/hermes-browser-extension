export function profileKeyRefused({ status, profile } = {}) {
  const name = String(profile || '').trim();
  return Number(status) === 401 && Boolean(name) && name !== 'default';
}

export function profileKeyRefusalMessage(profile) {
  const name = String(profile || '').trim();
  return `Hermes refused this key for ${name}: it answers /p/${name}/ only with ${name}'s own API_SERVER_KEY. Put the key this browser uses in that profile's .env as API_SERVER_KEY, then restart the gateway.`;
}
