export const CLASSIC_THINKING_FACES = Object.freeze([
  '(o_o)', '(¬_¬)', '(•_•)', '(°_°)', '(¬‿¬)', '(◔_◔)', '(⊙_⊙)', '(^_^)',
]);

export function classicThinkingFace(step = 0) {
  return CLASSIC_THINKING_FACES[Math.abs(Math.floor(Number(step) || 0)) % CLASSIC_THINKING_FACES.length];
}
