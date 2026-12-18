import assert from 'node:assert/strict';
import test from 'node:test';
import { bindSceneSwipe, resizedSceneStop } from '../src/components/agency/scene-swipe';
import { wheelTarget } from '../src/components/agency/scene-wheel';

const finger = (clientY: number, clientX = 120, identifier = 1) => ({ clientX, clientY, identifier });
type Finger = ReturnType<typeof finger>;

function setup() {
  const root = new EventTarget();
  const abort = new AbortController();
  const steps: number[] = [];
  let blocked = false;
  bindSceneSwipe(
    root as HTMLElement,
    abort.signal,
    () => !blocked,
    (step) => steps.push(step),
  );
  function send(type: string, contacts: Finger[], changed = contacts, cancelable = true) {
    const event = Object.assign(new Event(type, { cancelable }), {
      touches: contacts,
      changedTouches: changed,
    });
    root.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return {
    steps,
    send,
    start: () => send('touchstart', [finger(400)]),
    move: (y: number, x?: number) => send('touchmove', [finger(y, x)]),
    end: (y: number, x?: number) => send('touchend', [], [finger(y, x)]),
    block: (value: boolean) => {
      blocked = value;
    },
    dispose: () => abort.abort(),
  };
}

test('one finger can swipe through five scenes and back with a single step per release', () => {
  const ranges = [0, 667, 1334, 2001, 2668].map((start) => ({ start, end: start }));
  const swipe = setup();
  let y = 0;
  for (const direction of [1, -1]) {
    for (let i = 1; i <= 5; i++) {
      assert.equal(swipe.start(), false);
      for (let dy = 10; dy < 380; dy += 10) {
        assert.equal(swipe.move(400 - direction * dy), true);
        assert.equal(swipe.steps.length, 0);
      }
      assert.equal(swipe.end(400 - direction * 380), true);
      assert.equal(swipe.end(400 - direction * 380), false);
      assert.deepEqual(swipe.steps, [direction]);
      y = wheelTarget(ranges, y, swipe.steps.pop()!, 510);
      assert.equal(y, 667 * (direction > 0 ? Math.min(i, 4) : Math.max(4 - i, 0)));
    }
  }
});

test('taps, tiny movements, a horizontal start and a drag returning to the origin do not change scenes', () => {
  const swipe = setup();
  swipe.start();
  assert.equal(swipe.move(398), false);
  assert.equal(swipe.end(398), false);
  swipe.start();
  assert.equal(swipe.move(377), true);
  swipe.end(377);
  swipe.start();
  assert.equal(swipe.move(389, 165), false);
  assert.equal(swipe.move(180, 166), false);
  swipe.end(165, 166);
  swipe.start();
  swipe.move(210);
  swipe.end(399);
  assert.deepEqual(swipe.steps, []);
});

test('pinches, finger changes, gestures already claimed by the browser and cancelled touches are ignored', () => {
  const swipe = setup();
  swipe.start();
  swipe.move(330);
  assert.equal(swipe.send('touchstart', [finger(330), finger(260, 150, 2)]), false);
  assert.equal(swipe.move(205), false);
  swipe.end(105);
  swipe.start();
  assert.equal(swipe.send('touchmove', [finger(190, 120, 2)]), false);
  swipe.end(110);
  swipe.start();
  assert.equal(swipe.send('touchmove', [finger(310)], [], false), false);
  swipe.end(50);
  swipe.start();
  swipe.move(250);
  swipe.send('touchcancel', []);
  swipe.end(215);
  assert.deepEqual(swipe.steps, []);
  swipe.start();
  swipe.move(310);
  swipe.end(310);
  assert.deepEqual(swipe.steps, [1]);
});

test('blocked starts and mid-gesture changes leave zoom, controls and dialogs to the browser', () => {
  const swipe = setup();
  swipe.block(true);
  swipe.start();
  swipe.block(false);
  assert.equal(swipe.move(251), false);
  swipe.end(250);
  swipe.start();
  swipe.move(301);
  swipe.block(true);
  assert.equal(swipe.end(240), false);
  swipe.block(false);
  swipe.dispose();
  swipe.start();
  assert.equal(swipe.move(300), false);
  assert.equal(swipe.end(255), false);
  assert.deepEqual(swipe.steps, []);
});

test('browser bar and orientation changes preserve the active scene and respect oversized content', () => {
  const before = [
    { start: 0, end: 0 },
    { start: 740.5, end: 770.5 },
    { start: 1510, end: 1510 },
  ];
  const after = [
    { start: 0, end: 0 },
    { start: 820, end: 820 },
    { start: 1640, end: 1640 },
  ];
  assert.equal(resizedSceneStop(before, after, 741), 820);
  assert.equal(resizedSceneStop(before, after, 770), 820);
  assert.equal(resizedSceneStop(before, after, 1510), 1640);
  assert.equal(resizedSceneStop(before, after, 760), 760);
  assert.equal(resizedSceneStop(before, after, 1190), 1190);
});
