import assert from 'node:assert/strict';
import test from 'node:test';
import { makeWheelGesture, sceneRange, wheelTarget } from '../src/components/agency/scene-wheel';

const scenes = [0, 820, 1630.5, 2432, 3280].map((start) => ({ start, end: start }));

test('a notch at each stop visits all five scenes in both directions, without wrapping', () => {
  const step = makeWheelGesture();
  let y = 0;
  let now = 0;
  for (const delta of [100, -100]) {
    for (const expected of delta > 0 ? [820, 1630.5, 2432, 3280, 3280] : [2432, 1630.5, 820, 0, 0]) {
      y = wheelTarget(scenes, Math.round(y), step(now, delta), 640);
      assert.equal(y, expected);
      now += 600;
    }
  }
});

test('a trackpad flick and its long tail produce only one step, even after the transition ends', () => {
  const step = makeWheelGesture();
  const deltas = [1, 2, 6, 18, 57, 125, 100, 65, 36, 31, 18, 14, 11, 9, 6, 4, 3, 2, 1, 1, 1];
  const moves = deltas.map((delta, i) => step(i * 48, delta)).filter(Boolean);
  assert.deepEqual(moves, [1]);
  assert.equal(step(990, 48), 1);
  assert.equal(step(1050, -36), -1);
  assert.equal(step(1080, -17), 0);
  assert.equal(step(1600, -16), -1);
});

test('subpixel noise does not turn a page and a large wheel event cannot skip a scene', () => {
  const step = makeWheelGesture();
  assert.equal(step(1, 0.5), 0);
  assert.equal(step(18, -0.5), 0);
  assert.equal(step(200, -1), 0);
  assert.equal(wheelTarget(scenes, 0, step(550, 3200), 640), 820);
  assert.equal(wheelTarget(scenes, 400, -1, 640), 0);
  assert.equal(wheelTarget(scenes, 400, 1, 640), 820);
});

test('extra vertical padding does not create an extra wheel stop', () => {
  const range = sceneRange({ y: 800, h: 850 }, { y: 910, h: 680 }, 800, 76, 3400, false);
  assert.equal(range.start, range.end);
  assert.ok(range.start >= 800 && range.end <= 850);
  assert.ok(range.start + 76 <= 910 && range.end + 800 >= 1590);
  assert.deepEqual(sceneRange({ y: 3100, h: 800 }, { y: 3250, h: 400 }, 800, 76, 3100, true), {
    start: 3100,
    end: 3100,
  });
});

test('a genuinely tall section stays readable at high zoom, including on the way back up', () => {
  const tall = sceneRange({ y: 500, h: 1400 }, { y: 605, h: 1250 }, 500, 60, 2300, false);
  const ranges = [scenes[0], tall, { start: 1900, end: 1900 }];
  assert.deepEqual(tall, { start: 500, end: 1400 });
  assert.equal(wheelTarget(ranges, 500, 1, 360), 860);
  assert.equal(wheelTarget(ranges, 1220, 1, 360), 1400);
  assert.equal(wheelTarget(ranges, 1400, 1, 360), 1900);
  assert.equal(wheelTarget(ranges, 1900, -1, 360), 1400);
  assert.equal(wheelTarget(ranges, 1400, -1, 360), 1040);
  assert.equal(wheelTarget(ranges, 500, -1, 360), 0);
});

test('the final scene lands on the invitation first and reaches the FAQ and footer in both directions', () => {
  const header = 64;
  const height = 720;
  const start = 3280;
  const page = (height - header) * 0.85;
  for (const extra of [460, 1020]) {
    const final = sceneRange(
      { y: start, h: height + extra }, { y: start, h: 635 }, height, header, start + extra, true,
    );
    const all = [...scenes.slice(0, -1), final];
    assert.equal(wheelTarget(all, scenes[3].start, 1, page), start);
    const first = wheelTarget(all, start, 1, page);
    assert.equal(first, start + Math.min(extra, page));
    assert.equal(wheelTarget(all, first, 1, page), start + extra);
    assert.equal(wheelTarget(all, first, -1, page), start);
    assert.equal(wheelTarget(all, start, -1, page), scenes[3].start);
  }
});
