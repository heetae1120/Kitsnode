const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const tau = Math.PI * 2;

/** The ring of bids is an illustration. Its coordinates do not represent sales data. */
function makeOrbit(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const N = 64, S = 90;
  function size() {
    const px = Math.round(clamp(canvas.clientWidth * (window.devicePixelRatio || 1), 480, 1440));
    if (canvas.width !== px) canvas.width = canvas.height = px;
  }
  size();
  function draw(time: number, scroll: number) {
    const side = canvas.width;
    ctx!.setTransform(side / 1000, 0, 0, side / 1000, side / 2, side / 2);
    ctx!.clearRect(-500, -500, 1000, 1000);
    ctx!.rotate(-.52 + Math.sin(time * .38) * .14 + scroll * .46);
    const tilt = .74 + .39 * Math.sin(time * .65 + scroll * 2.6);
    const light = ctx!.createLinearGradient(-365, -245, 380, 230);
    light.addColorStop(0, '#639dff');
    light.addColorStop(.31, '#b8edff');
    light.addColorStop(.58, '#699ef5');
    light.addColorStop(.77, '#bedaff');
    light.addColorStop(1, '#ffc292');
    ctx!.globalCompositeOperation = 'lighter';
    for (let i = 0; i < N; i++) {
      const a = i * tau / N;
      ctx!.beginPath();
      for (let j = 0; j <= S; j++) {
        const t = tau * j / S;
        const w = 2 * t + a + time * .74 + scroll * 2.7;
        const radius = 320 + 111 * Math.cos(w) + 13 * Math.sin(3 * t - time * .46);
        const x = radius * Math.cos(t), y = radius * Math.sin(t), z = 135 * Math.sin(w);
        const depth = z * Math.cos(tilt) + y * Math.sin(tilt);
        const perspective = 1320 / (1460 - depth);
        ctx!.lineTo(x * perspective, (y * Math.cos(tilt) - z * Math.sin(tilt)) * perspective);
      }
      ctx!.closePath();
      const crest = Math.pow(.5 + .5 * Math.sin(a + time * .97), 6);
      ctx!.globalAlpha = .235 + .47 * crest;
      ctx!.lineWidth = 1.18 + crest * .82;
      ctx!.strokeStyle = light;
      ctx!.stroke();
    }
    if (!canvas.parentElement!.hasAttribute('data-painted')) canvas.parentElement!.setAttribute('data-painted', '');
  }
  return { size, draw };
}

/** Each 4 × 4 sheet contains sixteen views of the same ray-traced glass model.
 * Load only adjacent sheets, at a lower decode size on narrow screens. */
function makeSign(host: HTMLElement, source: (index: number) => string) {
  const canvas = host.querySelector('canvas')!;
  const ctx = canvas.getContext('2d');
  if (!ctx || !window.createImageBitmap) return;
  const small = host.clientWidth < 470;
  const width = small ? 432 : 688, height = small ? 540 : 860;
  canvas.width = width;
  canvas.height = height;
  const bitmaps = new Map<number, ImageBitmap>();
  const files = new Map<number, Blob>();
  const loading = new Set<number>();
  const unavailable = new Set<number>();
  const aborter = new AbortController();
  let last = -1;
  let current = 1;
  const load = async (sheet: number) => {
    if (sheet < 0 || sheet > 4 || loading.has(sheet) || bitmaps.has(sheet) || unavailable.has(sheet)) return;
    loading.add(sheet);
    try {
      let blob = files.get(sheet);
      if (!blob) {
        const res = await fetch(source(sheet), { signal: aborter.signal });
        if (!res.ok) throw new Error('Missing glass texture');
        blob = await res.blob();
        if (aborter.signal.aborted) return;
        files.set(sheet,blob);
      }
      const image = await createImageBitmap(blob, {resizeWidth: width*4, resizeHeight: height*4});
      if (aborter.signal.aborted || Math.abs(sheet - current) > 1) image.close();
      else bitmaps.set(sheet, image);
    } catch {
      // The high resolution poster is always present, even when the network is offline.
      unavailable.add(sheet);
    } finally {
      loading.delete(sheet);
    }
  };
  function paint(pose: number) {
    const frame = Math.round(clamp(pose, 0, 79)), sheet = Math.floor(frame / 16);
    if (current !== sheet) {
      current = sheet;
      for (const [key, bitmap] of bitmaps) {
        if (Math.abs(key - current) > 1) { bitmap.close(); bitmaps.delete(key); }
      }
    }
    if (last === frame) return;
    const img = bitmaps.get(sheet);
    if (!img) { void load(sheet); return; }
    if (frame % 16 > 7) void load(sheet + 1);
    if (frame % 16 < 8) void load(sheet - 1);
    ctx!.clearRect(0, 0, width, height);
    ctx!.drawImage(img, (frame%4)*width, (Math.floor(frame/4)%4)*height, width, height, 0, 0, width, height);
    if (last === -1) host.setAttribute('data-painted','');
    last = frame;
  }
  return { paint, dispose() {
    aborter.abort();
    bitmaps.forEach(img => img.close());
    bitmaps.clear();
    files.clear();
    host.removeAttribute('data-painted');
    ctx.clearRect(0, 0, width, height);
  }};
}

/** Project the tilted orbit into the same camera as the glass k. The padded
 * sphere sprite spans one scene unit (1 / 4.48 of the frame width). */
function orbitSatellite(ball: HTMLElement, elapsed: number) {
  const angle = .94 + elapsed * tau / 8;
  const side = Math.cos(angle), depth = Math.sin(angle);
  const perspective = 14 / (14 + 2.2 * depth);
  const x = 1.95 * side * perspective;
  const height = (.84 * side + 1.52 * depth) * perspective;
  ball.style.transform = `translate3d(${x * 100 - 50}%,${-height * 100 - 50}%,0) scale(${perspective})`;
  // Cross the glass plane at the two outermost points of the orbit.
  ball.style.zIndex = depth < 0 ? '2' : '0';
}

export function mountHomeMotion(root: HTMLElement, imageURL: (sheet: number) => string) {
  const select = (selector: string) => root.querySelector<HTMLElement>(selector)!;
  const hero = select('#home'), glass = select('.kn-glass-sign');
  const satellite = select('.kn-satellite');
  const record = select('#growth'), work = select('#what-we-do'), ad = select('#technology');
  const orbit = select('.kn-orbit');
  const sections = [...root.querySelectorAll<HTMLElement>('.kn-scene')];
  const details = [...root.querySelectorAll<HTMLElement>('.kn-photo, .kn-drawing')];
  const numbers = [...record.querySelectorAll<HTMLElement>('[data-count]')].map(el => ({
    el, total: Number(el.dataset.count), start: -1, seen: false,
  }));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lite = (navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData;
  let sign: ReturnType<typeof makeSign>, ring: ReturnType<typeof makeOrbit>;
  let active = false, elapsed = 0, time = 0, raf = 0, lastOrbit = -1;
  let satelliteTime = 0;
  let dirty = true, heroOn = false, adOn = false, exit = 0, adPosition = 0;
  let mouse = 0, mouseY = 0, px = 0, py = 0, pose = 20;
  function updatePosition(now: number) {
    const win = window.innerHeight;
    const rect = hero.getBoundingClientRect();
    const ads = ad.getBoundingClientRect();
    const photos = work.getBoundingClientRect();
    const remaining = Math.max(1, document.documentElement.scrollHeight - win);
    root.style.setProperty('--read',String(clamp(window.scrollY / remaining)));
    root.toggleAttribute('data-start', window.scrollY <= 7);
    heroOn = rect.bottom > 64 && rect.top < win;
    adOn = ads.bottom > 0 && ads.top < win;
    exit = clamp(-rect.top / Math.max(1,rect.height));
    adPosition = clamp((win - ads.top) / (win + ads.height));
    if (photos.top < win && photos.bottom > 0) {
      work.style.setProperty('--drift', ((win - photos.top) / (win + photos.height) * 7 - 3.5).toFixed(2)+'%');
    }
    const bounds = sections.map(section => section.getBoundingClientRect());
    sections.forEach((section,i) => {
      if (section.hasAttribute('data-seen')) return;
      if (bounds[i].top <= win * .79) section.setAttribute('data-seen','');
    });
    // Reveals follow the actual subject, including below-the-fold details on a phone.
    details.forEach(el => {
      if (!el.hasAttribute('data-in-view') && el.getBoundingClientRect().top <= win * .91) {
        el.setAttribute('data-in-view','');
      }
    });
    numbers.forEach(counter => {
      if (counter.seen) return;
      const box = counter.el.getBoundingClientRect();
      if (box.top > win * .91) return;
      counter.seen = true;
      if (active && box.bottom > 0) counter.start = now;
    });
    dirty = false;
  }
  function tick(now: number) {
    raf = 0;
    if (document.hidden) return;
    // Use the visible time for the eight-second orbit, even on slower displays.
    if (time && heroOn && active) satelliteTime += (now-time) / 1000;
    const dt = time ? clamp((now-time)/1000,0,.065) : .016;
    time = now;
    elapsed += dt;
    if (dirty) updatePosition(now);
    if (!active) return;
    if (heroOn) {
      const ease = 1-Math.exp(-dt*5.7);
      px += (mouse-px)*ease;
      py += (mouseY-py)*ease;
      const target = 30 + 20*Math.sin(elapsed*.83 - .52) + 12*px + 48*exit;
      pose += (clamp(target,0,79)-pose)*ease;
      sign?.paint(pose);
      orbitSatellite(satellite, satelliteTime);
      const bob = Math.sin(elapsed*1.56);
      glass.style.setProperty('--float',
        `translate3d(${px*1.2}%,${bob*1.4 + exit*3 + py*1.2}%,0) rotate(${px*3+3.8*Math.sin(elapsed*.82)+exit*11}deg)`);
      glass.style.setProperty('--shade',(bob*3+exit*12)+'px');
      glass.style.setProperty('--strength',String(.63+bob*.21));
    }
    // Use real time for figures so dropped frames never prolong an interim result.
    let counting = false;
    numbers.forEach(counter => {
      if (counter.start < 0) return;
      const t = clamp((now-counter.start)/1040);
      const value = String(Math.round(counter.total * (1-Math.pow(1-t,3))));
      if (counter.el.textContent !== value) counter.el.textContent = value;
      if (t >= 1) counter.start = -1;
      else counting = true;
    });
    if (adOn && now-lastOrbit > 1000/42) {
      ring?.draw(elapsed,adPosition);
      orbit.style.setProperty('--pearl',Math.sin(elapsed*1.76)*7+'px');
      lastOrbit = now;
    }
    if (heroOn || adOn || counting) requestTick();
  }
  function requestTick() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function scroll() { dirty = true; requestTick(); }
  function resize() { ring?.size(); scroll(); }
  function pointer(e: PointerEvent) {
    if (!active || !heroOn || e.pointerType !== 'mouse') return;
    mouse = e.clientX/window.innerWidth*2-1;
    mouseY = e.clientY/window.innerHeight*2-1;
  }
  function visibility() {
    if (raf) cancelAnimationFrame(raf);
    raf = time = 0;
    scroll();
  }
  function configure() {
    active = !reduced.matches && !lite;
    root.toggleAttribute('data-motion', active);
    sign?.dispose();
    sign = active ? makeSign(glass,imageURL) : undefined;
    if (!ring && active) ring = makeOrbit(orbit.querySelector('canvas')!);
    if (!active) {
      numbers.forEach(n => { n.start = -1; n.el.textContent = String(n.total); });
      orbit.removeAttribute('data-painted');
      const canvas = orbit.querySelector('canvas')!;
      canvas.getContext('2d')?.clearRect(-2000,-2000,4000,4000);
      glass.removeAttribute('style');
      satellite.removeAttribute('style');
    }
    scroll();
  }
  configure();
  window.addEventListener('scroll',scroll,{passive:true});
  window.addEventListener('resize',resize);
  window.addEventListener('pointermove',pointer,{passive:true});
  document.addEventListener('visibilitychange',visibility);
  reduced.addEventListener('change',configure);
  return () => {
    cancelAnimationFrame(raf);
    sign?.dispose();
    window.removeEventListener('scroll',scroll);
    window.removeEventListener('resize',resize);
    window.removeEventListener('pointermove',pointer);
    document.removeEventListener('visibilitychange',visibility);
    reduced.removeEventListener('change',configure);
    root.removeAttribute('data-motion');
    satellite.removeAttribute('style');
    glass.removeAttribute('style');
  };
}
