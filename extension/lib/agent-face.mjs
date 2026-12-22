import { pngSize } from './pet-identity.mjs';

export const CLASSIC_FACE_SHAPES = Object.freeze(['circle', 'blob', 'squircle', 'pill', 'triangle', 'hexagon', 'cloud', 'drop']);
export const FACE_BODIES = Object.freeze(['round', 'organic', 'boxy', 'capsule', 'nub', 'cloud', 'droplet', 'hexagon', 'sun', 'triangle']);
const BODY_TRAIT = Object.freeze({ round: 0.11, organic: 0.35, boxy: 0.54, capsule: 0.65, nub: 0.745, cloud: 0.825, droplet: 0.8875, hexagon: 0.9325, sun: 0.965, triangle: 0.99 });
const SEED_LIMIT = 80;
const DRAWN_FACE_PX = 160;

const knownBody = (body) => (FACE_BODIES.includes(body) ? body : '');

export function isDrawnFacePicture(picture) {
  const size = pngSize(picture);
  return size?.width === DRAWN_FACE_PX && size.height === DRAWN_FACE_PX;
}

export function faceSeed(name) {
  return String(name || '').replace(/[:\p{Cc}\s]+/gu, ' ').trim().slice(0, SEED_LIMIT).trim();
}

export function readFaceShape(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (CLASSIC_FACE_SHAPES.includes(text)) return { kind: 'classic', shape: text };
  if (text !== 'blobatar' && !text.startsWith('blobatar:')) return null;
  const [, seed = '', body = ''] = text.split(':');
  return { kind: 'blobatar', seed: faceSeed(seed), body: knownBody(body) };
}

export function faceShapeValue(choice) {
  if (choice?.kind === 'classic') return CLASSIC_FACE_SHAPES.includes(choice.shape) ? choice.shape : null;
  if (choice?.kind !== 'blobatar') return null;
  const seed = faceSeed(choice.seed);
  const body = knownBody(choice.body);
  if (body) return `blobatar:${seed}:${body}`;
  return seed ? `blobatar:${seed}` : 'blobatar';
}

export function chosenFaceShape(row, picture = '') {
  if (!row || row.imageKind === 'photo') return null;
  if (picture && (row.petSlug || !isDrawnFacePicture(picture))) return null;
  return readFaceShape(row.shape);
}

export function faceOptions(body = '', size = 40) {
  const kind = knownBody(body);
  return kind ? { size, traits: { shape: BODY_TRAIT[kind] } } : { size };
}

export function faceMeta(choice, { color = null } = {}) {
  if (choice?.kind === 'pet') return { pet: choice.petSlug || null, imageKind: 'photo', custom: true };
  if (choice?.kind === 'image') return { pet: null, imageKind: 'photo', custom: true };
  if (choice?.kind === 'classic') return { pet: null, imageKind: 'shape', shape: faceShapeValue(choice), color: color || null, custom: true };
  if (choice?.kind === 'blobatar') return { pet: null, imageKind: 'shape', shape: faceShapeValue(choice), color: null, custom: true };
  if (choice?.kind === 'clear') return { pet: null, imageKind: 'shape', shape: null, color: null, custom: null };
  return {};
}
