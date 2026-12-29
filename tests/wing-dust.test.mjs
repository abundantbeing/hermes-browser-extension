import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import {
  WING_DOWNSTROKES,
  WING_DUST_MS,
  WING_FLAP_KEYS,
  WING_FLAP_MS,
  WING_SHOULDER,
  createWingFlap,
  dustAt,
  fallbackTopEdge,
  flapPoseAt,
  planWingDust,
  posePoint,
  poseTransform,
  wingTopEdge,
} from '../extension/lib/wing-dust.mjs';

const layout = readFileSync(new URL('../extension/lib/panel-layout.css', import.meta.url), 'utf8');

function unpose(point, pose, origin) {
  const a = (-pose.rotate * Math.PI) / 180;
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return { x: origin.x + x, y: origin.y + y / pose.scaleY };
}

function wingAlpha(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let x = 0; x < width; x += 1) {
    const top = Math.round(height * 0.8 - (x / width) * height * 0.7);
    for (let y = top; y < height; y += 1) data[(y * width + x) * 4 + 3] = 255;
  }
  return data;
}

test('the flap only turns and folds the wing about its shoulder, so it never drifts', () => {
  const origin = { x: WING_SHOULDER.x * 52, y: WING_SHOULDER.y * 23 };
  for (let ms = 0; ms <= WING_FLAP_MS; ms += 15) {
    const pose = flapPoseAt(ms);
    assert.match(poseTransform(pose), /^rotate\(-?\d+\.\d+deg\) scaleY\(\d+\.\d+\)$/);
    const shoulder = posePoint(origin.x, origin.y, pose, origin);
    assert.ok(Math.abs(shoulder.x - origin.x) < 1e-9 && Math.abs(shoulder.y - origin.y) < 1e-9, `shoulder holds at ${ms}ms`);
    assert.ok(Math.abs(pose.rotate) <= 10 && pose.scaleY > 0.6 && pose.scaleY < 1.1, `small flap at ${ms}ms`);
  }
  assert.deepEqual(flapPoseAt(0), { rotate: 0, scaleY: 1 });
  assert.deepEqual(flapPoseAt(WING_FLAP_MS), { rotate: 0, scaleY: 1 });
  const tipUp = flapPoseAt(WING_DOWNSTROKES[0].from * WING_FLAP_MS);
  const tipDown = flapPoseAt(WING_DOWNSTROKES[0].to * WING_FLAP_MS);
  assert.ok(tipUp.rotate < 0 && tipDown.rotate > 0, 'the tip goes up, then down');
  const upstroke = WING_FLAP_KEYS[1].at - WING_FLAP_KEYS[0].at;
  for (const stroke of WING_DOWNSTROKES) assert.ok(stroke.to - stroke.from < upstroke, 'the downstroke snaps quicker than the upstroke');
  assert.doesNotMatch(layout, /translate\([^)]*\)[^}]*rotate\([^)]*\)[^}]*scaleY/);
});

test('the top edge is read from the wing picture, column by column', () => {
  const edge = wingTopEdge(wingAlpha(40, 20), 40, 20);
  assert.equal(edge.length, 40);
  assert.equal(edge[0], 16);
  assert.ok(edge[39] < edge[0]);
  const blank = wingTopEdge(new Uint8ClampedArray(10 * 5 * 4), 10, 5);
  assert.ok([...blank].every((y) => y === -1));
  const guess = fallbackTopEdge(52, 23);
  assert.ok(guess[51] < guess[0] && [...guess].every((y) => y >= 0 && y < 23));
});

test('dust leaves from the top edge of the wing as it was at that moment, then rises and never blows left', () => {
  const width = 52;
  const height = 23;
  const edge = wingTopEdge(wingAlpha(width, height), width, height);
  const origin = { x: WING_SHOULDER.x * width, y: WING_SHOULDER.y * height };
  const dust = planWingDust(edge, { width, height, seed: 11 });
  assert.equal(dust.length, 90);
  assert.deepEqual(planWingDust(edge, { width, height, seed: 11 }), dust);
  let onDownstroke = 0;
  for (const particle of dust) {
    const rest = unpose(particle, flapPoseAt(particle.born), origin);
    const column = Math.round(rest.x - 0.5);
    assert.ok(Math.abs(rest.y - edge[column]) < 1e-6, 'spawned on the top edge');
    assert.ok(column >= width * 0.15, 'from the outer wing, not the shoulder');
    if (WING_DOWNSTROKES.some((s) => particle.born >= s.from * WING_FLAP_MS && particle.born <= s.to * WING_FLAP_MS)) onDownstroke += 1;
    let seen = 0;
    for (let ms = particle.born; ms < particle.born + particle.life; ms += 20) {
      const at = dustAt(particle, ms);
      if (!at) continue;
      seen += 1;
      assert.ok(at.x >= particle.x, 'no leftward drift');
      assert.ok(at.y <= particle.y + particle.flutter + 1e-9, 'rises off the wing');
    }
    assert.ok(particle.born + particle.life <= WING_DUST_MS, 'gone before the run ends');
    assert.ok(seen > 0 || particle.threshold > 0.8);
  }
  assert.ok(onDownstroke > dust.length / 2, 'most dust bursts off on the downstrokes');
  const late = dust.map((particle) => dustAt(particle, particle.born + particle.life * 0.6)).filter(Boolean);
  const early = dust.map((particle) => dustAt(particle, particle.born + particle.life * 0.15)).filter(Boolean);
  assert.ok(late.length < early.length, 'dust drops out dot by dot as it fades');
});

test('a click plays the flap on the mark and leaves it at rest, with no slide', async () => {
  const dom = new JSDOM('<button class="agent-menu-button"><span class="brand-mini-mark"></span><span class="brand-mini-trail"></span></button>', { pretendToBeVisual: true });
  const { window } = dom;
  const queue = [];
  let now = 0;
  window.requestAnimationFrame = (fn) => { queue.push(fn); return queue.length; };
  window.cancelAnimationFrame = () => {};
  Object.defineProperty(window.performance, 'now', { value: () => now, configurable: true });
  const button = window.document.querySelector('button');
  const mark = button.querySelector('.brand-mini-mark');
  const flap = createWingFlap({ button, mark, layer: button.querySelector('.brand-mini-trail'), seed: 3 });
  await flap.play();
  assert.ok(button.classList.contains('is-flapping'));
  const seen = [];
  for (now = 0; now <= WING_DUST_MS + 40; now += 30) {
    for (const fn of queue.splice(0)) fn(now);
    seen.push(mark.style.transform);
  }
  assert.ok(seen.some((value) => /rotate\(-/.test(value)) && seen.some((value) => /rotate\(\d/.test(value)));
  assert.ok(seen.every((value) => !/translate/.test(value)));
  assert.equal(mark.style.transform, '');
  assert.equal(button.classList.contains('is-flapping'), false);
  assert.equal(flap.running, false);
});
