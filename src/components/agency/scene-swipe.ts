type Range = { start: number; end: number };

// Only remap actual scene stops. A reader partway through an oversized
// section should keep their position when the mobile browser chrome changes.
export function resizedSceneStop(before: Range[], after: Range[], y: number) {
  for (const [index, range] of before.entries()) {
    if (Math.abs(range.start - y) <= 2) return after[index].start;
    if (Math.abs(range.end - y) <= 2) return after[index].end;
  }
  return y;
}

export function bindSceneSwipe(
  root: HTMLElement,
  signal: AbortSignal,
  canSwipe: (event: TouchEvent) => boolean,
  step: (direction: number) => void,
) {
  const passive = { passive: true, signal };
  const active = { passive: false, signal };
  let start: Touch | undefined;
  let vertical = false;
  function cancel() {
    start = undefined;
    vertical = false;
  }

  root.addEventListener(
    'touchstart',
    (event) => {
      cancel();
      if (event.touches.length === 1 && !event.defaultPrevented && canSwipe(event)) start = event.touches[0];
    },
    passive,
  );

  root.addEventListener(
    'touchmove',
    (event) => {
      if (!start) return;
      const finger = event.touches[0];
      if (
        event.touches.length !== 1 ||
        finger.identifier !== start.identifier ||
        event.defaultPrevented ||
        !event.cancelable ||
        !canSwipe(event)
      )
        return cancel();

      // Decide the axis once, leaving taps, system navigation and pinch zoom native.
      if (!vertical) {
        const dx = Math.abs(finger.clientX - start.clientX);
        const dy = Math.abs(finger.clientY - start.clientY);
        if (Math.max(dx, dy) < 5) return;
        if (dy <= dx * 1.2) return cancel();
        vertical = true;
      }
      event.preventDefault();
    },
    active,
  );

  root.addEventListener(
    'touchend',
    (event) => {
      const origin = start;
      const claimed = vertical;
      cancel();
      if (!origin || !claimed || event.touches.length || event.defaultPrevented || !canSwipe(event)) return;
      const finger = event.changedTouches[0];
      if (!finger || finger.identifier !== origin.identifier) return;
      // A swipe that started on a timeline or gallery button must not also activate it.
      if (event.cancelable) event.preventDefault();
      const dy = origin.clientY - finger.clientY;
      const dx = origin.clientX - finger.clientX;
      if (Math.abs(dy) >= 32 && Math.abs(dy) > Math.abs(dx) * 1.2) step(Math.sign(dy));
    },
    active,
  );
  root.addEventListener('touchcancel', cancel, passive);
}
