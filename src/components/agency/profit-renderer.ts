import { WebGLRenderer } from 'three';
import { makeProfitScene } from './profit-objects';

// A single transparent canvas moves between the example order and the role diagram.
export function createProfitRenderer(targets: HTMLElement[], spend: HTMLInputElement) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.pointerEvents = 'none';
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
  if (!context) return;
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0, 0);
  const models = [makeProfitScene(false), makeProfitScene(true)];
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  let active = -1;
  let frame = 0;
  let last = 0;
  let t = 0;
  let amount = spend.valueAsNumber;
  let x = 0, y = 0, dx = 0, dy = 0;
  let failed = false;
  let disposed = false;

  function fit() {
    if (active < 0) return;
    const { clientWidth: w, clientHeight: h } = targets[active];
    if (!w || !h) return;
    const scale = Math.min(devicePixelRatio, 2, 1024 / w, 1360 / h);
    renderer.setSize(Math.round(w * scale), Math.round(h * scale), false);
  }

  function pointer(e: PointerEvent) {
    if (!fine.matches || e.pointerType !== 'mouse') return;
    dx = 2 * e.clientX / innerWidth - 1;
    dy = 2 * e.clientY / innerHeight - 1;
  }

  function tick(now: number) {
    if (disposed || active < 0) return;
    frame = requestAnimationFrame(tick);
    if (now - last < 31) return;
    const dt = Math.min(70, now - last) / 1000;
    last = now;
    t += dt;
    const ease = 1 - Math.exp(-7 * dt);
    x += (dx - x) * ease;
    y += (dy - y) * ease;
    amount += (spend.valueAsNumber - amount) * (1 - Math.exp(-16 * dt));
    const { scene, camera, forms } = models[active];
    for (const form of forms) form.pose(t, x, y, amount);
    try {
      renderer.render(scene, camera);
    } catch {
      failed = true;
    }
    if (failed || renderer.getContext().isContextLost()) {
      dispose();
      return;
    }
    const target = targets[active];
    if (!canvas.parentNode) {
      target.append(canvas);
      target.classList.add('live');
    }
  }

  function show(index: number) {
    if (disposed || active === index) return;
    cancelAnimationFrame(frame);
    canvas.remove();
    targets[active]?.classList.remove('live');
    active = index;
    if (active < 0) return;
    amount = spend.valueAsNumber;
    fit();
    frame = requestAnimationFrame(tick);
  }

  const size = new ResizeObserver(fit);
  targets.forEach(el => size.observe(el));
  renderer.debug.onShaderError = () => { failed = true; };
  canvas.addEventListener('webglcontextlost', dispose);
  window.addEventListener('pointermove', pointer, { passive: true });

  function dispose() {
    if (disposed) return;
    show(-1);
    disposed = true;
    size.disconnect();
    window.removeEventListener('pointermove', pointer);
    canvas.removeEventListener('webglcontextlost', dispose);
    for (const model of models) model.forms.forEach(form => form.dispose());
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }

  return { show, dispose };
}
