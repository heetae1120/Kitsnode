type Position = { y: number; h: number };
type Range = { start: number; end: number };

// Edge padding can make a section a little taller than the viewport. Center its
// actual content under the header before deciding it needs another wheel step.
export function sceneRange(
  section: Position,
  frame: Position,
  height: number,
  header: number,
  max: number,
  last: boolean,
): Range {
  const top = Math.min(section.y, max);
  const bottom = Math.min(max, Math.max(top, section.y + section.h - height));
  const within = (y: number) => Math.max(top, Math.min(bottom, y));
  const start = within(frame.y - header - 12);
  const end = last ? max : within(frame.y + frame.h + 12 - height);
  if (end > start + 1) return { start: top, end: bottom };
  const center = last ? max : (start + end) / 2;
  return { start: center, end: center };
}

// If zoom or a small window makes a scene too tall, reveal its remaining
// content before leaving. Use the actual scroll position after a touch or drag.
export function wheelTarget(scenes: Range[], y: number, direction: number, page: number) {
  const epsilon = 2;
  if (direction > 0) {
    for (const scene of scenes) {
      if (scene.start > y + epsilon) return scene.start;
      if (scene.end > y + epsilon) return Math.min(scene.end, y + page);
    }
  } else if (direction < 0) {
    for (let i = scenes.length - 1; i >= 0; i--) {
      const scene = scenes[i];
      if (scene.end < y - epsilon) return scene.end;
      if (scene.start < y - epsilon) return Math.max(scene.start, y - page);
    }
  }
  return y;
}

// WheelEvent fires many times for a single trackpad flick. Keep consuming the
// tail even after the animation ends. A new push may break out of a fading tail.
export function makeWheelGesture() {
  let previous = -Infinity;
  let lastDelta = 0;
  let sum = 0;
  let handled = false;
  let lastStep = -Infinity;
  return (now: number, pixels: number) => {
    const gap = now - previous;
    const reverse = pixels * lastDelta < 0 && Math.abs(pixels) >= 8;
    const freshPush =
      now - lastStep > 520 && Math.abs(pixels) >= 24 && Math.abs(pixels) > Math.abs(lastDelta) * 2.5;
    if (gap >= 180 || reverse || freshPush) {
      sum = 0;
      handled = false;
    }
    previous = now;
    lastDelta = pixels;
    if (handled) return 0;
    sum += pixels;
    if (Math.abs(sum) < 8) return 0;
    handled = true;
    lastStep = now;
    return Math.sign(sum);
  };
}
