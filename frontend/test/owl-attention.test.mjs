import test from 'node:test';
import assert from 'node:assert/strict';
import { createAttention } from '../src/owl-attention.js';

const DT = 1 / 60;

/** Run `n` frames, collecting every frame's { yaw, pitch, roll }. */
function run(a, n, dt = DT, enabled = true) {
  const frames = [];
  for (let i = 0; i < n; i++) frames.push(a.tick(dt, enabled));
  return frames;
}

const peak = (frames, key) => Math.max(...frames.map((f) => Math.abs(f[key])));
const trough = (frames, key) => Math.min(...frames.map((f) => f[key]));

test('point() drives yaw/pitch toward the pointer', () => {
  const a = createAttention();
  a.point(1, 1);
  const last = run(a, 120).at(-1); // 2 s
  assert.ok(last.yaw > 0.5 && last.yaw <= 0.56, `yaw=${last.yaw}`);
  assert.ok(last.pitch > 0.4 && last.pitch <= 0.46, `pitch=${last.pitch}`);

  const b = createAttention();
  b.point(-1, -1);
  const back = run(b, 120).at(-1);
  assert.ok(back.yaw < -0.5, `yaw=${back.yaw}`);
  assert.ok(back.pitch < -0.4, `pitch=${back.pitch}`);
});

test('pointer input is clamped to [-1, 1]', () => {
  const a = createAttention();
  a.point(5, -5);
  const last = run(a, 120).at(-1);
  assert.ok(last.yaw > 0.5 && last.yaw <= 0.56, `yaw=${last.yaw}`);
  assert.ok(last.pitch >= -0.46 && last.pitch < -0.4, `pitch=${last.pitch}`);
});

test('the follow is smoothed and speed limited', () => {
  const a = createAttention();
  a.point(1, 0);
  const first = a.tick(DT);
  assert.ok(first.yaw > 0, `yaw=${first.yaw}`);
  assert.ok(first.yaw <= 3 * DT + 1e-9, `yaw=${first.yaw} exceeds the speed cap`);
});

test('stillness re-centers the head and triggers an autonomous tilt', () => {
  const a = createAttention();
  a.point(1, 0);
  const frames = run(a, 600); // 10 s
  assert.ok(Math.abs(frames.at(-1).yaw) < 0.05, `yaw=${frames.at(-1).yaw}`);
  assert.ok(peak(frames, 'roll') > 0.1, `roll=${peak(frames, 'roll')}`);
});

test('repeated identical point() calls still let the head re-center', () => {
  const a = createAttention();
  const frames = [];
  for (let i = 0; i < 600; i++) {
    a.point(1, 0);
    frames.push(a.tick(DT));
  }
  assert.ok(Math.abs(frames.at(-1).yaw) < 0.05, `yaw=${frames.at(-1).yaw}`);
});

test('tap() nods and tilts, and respects the cooldown', () => {
  const a = createAttention();
  assert.equal(a.tap(), true);
  const frames = run(a, 30);
  assert.ok(trough(frames, 'pitch') < -0.05, `pitch=${trough(frames, 'pitch')}`);
  assert.ok(peak(frames, 'roll') > 0.05, `roll=${peak(frames, 'roll')}`);
  assert.equal(a.tap(), false, 'second tap is blocked by the cooldown');
  run(a, 60);
  assert.equal(a.tap(), true, 'tap works again once the cooldown expires');
});

test('disabled relaxes the head back to zero', () => {
  const a = createAttention();
  a.point(1, 1);
  run(a, 60);
  const frames = run(a, 120, DT, false);
  assert.deepEqual(frames.at(-1), { yaw: 0, pitch: 0, roll: 0 });
});

test('a tap produces no motion while disabled', () => {
  const a = createAttention();
  a.point(1, 1);
  run(a, 60);
  assert.equal(a.tap(), true);
  const frames = run(a, 90, DT, false);
  assert.deepEqual(frames.at(-1), { yaw: 0, pitch: 0, roll: 0 });
});
