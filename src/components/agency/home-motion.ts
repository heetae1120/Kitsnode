import { makeWheelGesture, sceneRange, wheelTarget } from './scene-wheel';
import { bindSceneSwipe, resizedSceneStop } from './scene-swipe';

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const tau = Math.PI * 2;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ramp = (t: number, a = 0, b = 1) => {
  const u = clamp((t - a) / (b - a));
  return u * u * (3 - 2 * u);
};
const eased = (t: number) => (1 - Math.cos(Math.PI * clamp(t))) * 0.5;

/** Each 4 × 4 sheet contains sixteen views of the same ray-traced glass model.
 * Load only adjacent sheets, at a lower decode size on narrow screens. */
function makeSign(host: HTMLElement, source: (index: number) => string) {
  const canvas = host.querySelector('canvas')!;
  const ctx = canvas.getContext('2d');
  if (!ctx || !window.createImageBitmap) return;
  const small = (host.clientWidth < 408 && devicePixelRatio < 1.6) || host.clientWidth < 330;
  const width = small ? 480 : 688,
    height = small ? 600 : 860;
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
        files.set(sheet, blob);
      }
      const image = await createImageBitmap(blob, {
        resizeWidth: width * 4,
        resizeHeight: height * 4,
        resizeQuality: 'high',
      });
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
    const frame = Math.round(clamp(pose, 0, 79)),
      sheet = Math.floor(frame / 16);
    if (current !== sheet) {
      current = sheet;
      for (const [key, bitmap] of bitmaps) {
        if (Math.abs(key - current) > 1) {
          bitmap.close();
          bitmaps.delete(key);
        }
      }
    }
    if (last === frame) return;
    const img = bitmaps.get(sheet);
    if (!img) {
      void load(sheet);
      return;
    }
    if (frame % 16 > 7) void load(sheet + 1);
    if (frame % 16 < 8) void load(sheet - 1);
    ctx!.clearRect(0, 0, width, height);
    ctx!.drawImage(
      img,
      (frame % 4) * width,
      (Math.floor(frame / 4) % 4) * height,
      width,
      height,
      0,
      0,
      width,
      height,
    );
    if (last === -1) host.classList.add('painted');
    last = frame;
  }
  return {
    paint,
    dispose() {
      aborter.abort();
      bitmaps.forEach((img) => img.close());
      bitmaps.clear();
      files.clear();
      host.classList.remove('painted');
      ctx.clearRect(0, 0, width, height);
    },
  };
}

// The projection and camera match the original glass k.
function optic(angle: number) {
  const depth = Math.sin(angle),
    side = Math.cos(angle),
    mag = 14 / (14 + 2.2 * depth);
  return { x: 224 + 195 * side * mag, y: 280 - (84 * side + 152 * depth) * mag, d: 46 * mag, depth };
}

function fade(el: HTMLElement | SVGElement, amount: number) {
  const value = clamp(amount).toFixed(3);
  if (el.style.opacity !== value) el.style.opacity = value;
}

const serviceDetails = [
  [
    '프로덕트',
    '고객이 실제로 쓰는 기능부터 고릅니다. 제품 원가와 포장비, 배송비를 반영해 첫 판매 가격을 정합니다.',
  ],
  [
    '브랜딩',
    '팝업에서 고객이 직접 제품을 써 보는 모습을 관찰합니다. 반복해서 나온 질문을 패키지와 상세페이지에서 먼저 설명합니다.',
  ],
  [
    '퍼포먼스',
    '광고를 보고 구매한 고객이 어떤 검색어로 들어왔는지 확인합니다. 주문 한 건에 필요한 비용과 제품별 이익을 비교해 입찰 기준을 정합니다.',
  ],
] as const;

export function mountHomeMotion(root: HTMLElement, imageURL: (sheet: number) => string) {
  const select = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const all = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const passive = { signal, passive: true };
  const lite = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  const $glass = select('.letter'),
    $sculpt = select('.sculpt'),
    $shade = select('.floor'),
    $orb = select('.satellite');
  const $progress = select('#progress'),
    $panel = select('.nightPanel'),
    $mode = all('.viewMode button');
  const sections = all('.scene'),
    hours = all('.track button'),
    $graph = select('.growth');
  const $finish = select('.cta'),
    $waves = select('.waves'),
    $ops = select('.operations');
  const frames = all('.answers article'),
    cover = all('#light>div'),
    $pause = select('#pause'),
    header = select('.mast'),
    content = sections.map((section) => section.querySelector<HTMLElement>(':scope > .frame')!);
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  let calm = media.matches;
  let w = 0,
    h = 0,
    max = 0,
    headHeight = 0,
    ranges: ReturnType<typeof sceneRange>[] = [],
    box: ReturnType<typeof geometry>;
  let lastTime = 0,
    raf = 0,
    dirty = true,
    tx = 0,
    ty = 0,
    px = 0,
    py = 0;
  let orbitTime = 0,
    phaseClock = 0,
    pose = 20;
  let selected = 0,
    mode = 1,
    playing = !calm,
    atPhase = 1,
    seconds = 0,
    manual = false;
  let nightLight = 0,
    morningLight = 0,
    prevNight = 0,
    prevMorning = 0;
  let anchor: { started: number; duration: number; start: number; target: number; gesture: boolean } | null =
    null;
  let lastScrollY = window.scrollY;
  const modal = select<HTMLDialogElement>('dialog');
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
  let sign: ReturnType<typeof makeSign>;
  function resetSign() {
    sign?.dispose();
    sign = calm || lite ? undefined : makeSign($glass, imageURL);
  }
  resetSign();
  all('.waves i').forEach((el, i) => el.style.setProperty('--n', String(i + 1)));
  function geometry(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top + window.scrollY, w: r.width, h: r.height };
  }
  function measure() {
    dirty = false;
    const before = ranges;
    w = document.documentElement.clientWidth;
    h = window.innerHeight;
    max = Math.max(1, document.documentElement.scrollHeight - h);
    const sc = sections.map(geometry),
      cta = geometry($finish);
    box = geometry($sculpt);
    headHeight = header.offsetHeight;
    ranges = sc.map((section, i) =>
      sceneRange(section, geometry(content[i]), h, headHeight, max, i === sections.length - 1),
    );
    if (navigator.maxTouchPoints && before.length && !modal.open && !zoomed()) {
      // Keep the intended scene when a browser bar retracts or the phone rotates.
      const old = anchor?.target ?? lastScrollY;
      const next = resizedSceneStop(before, ranges, old);
      if (anchor) anchor.target = next;
      else if (old !== next && Math.abs(scrollY - next) > 1) jump(next);
    }
    $waves.style.setProperty('--cy', cta.y + cta.h * 0.5 - sc[4].y + 'px');
  }
  function playFrame() {
    if (!signal.aborted && !raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function resize() {
    dirty = true;
    playFrame();
  }
  window.addEventListener('resize', resize, passive);
  window.addEventListener('scroll', playFrame, passive);
  const resizeWatcher = window.ResizeObserver ? new ResizeObserver(resize) : undefined;
  for (const el of [...sections, ...content, header, $panel, $graph, $sculpt]) resizeWatcher?.observe(el);
  document.fonts.ready.then(resize);
  document.addEventListener(
    'visibilitychange',
    () => {
      lastTime = 0;
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        resize();
      }
    },
    { signal },
  );
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'mouse') {
        tx = (e.clientX / w) * 2 - 1;
        ty = (e.clientY / h) * 2 - 1;
      }
    },
    passive,
  );
  document.documentElement.addEventListener(
    'pointerleave',
    () => {
      tx = ty = 0;
    },
    { signal },
  );
  const lines = Array.from(root.querySelectorAll<SVGSVGElement>('.orbitTrack'));
  lines.forEach((el, n) => {
    const curve = Array.from({ length: 105 }, (_, i) => {
      const p = optic((i / 104 + n) * Math.PI);
      return (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2);
    }).join(' ');
    el.firstElementChild!.setAttribute('d', curve);
  });
  function drawHero(dt: number, t: number) {
    const f = 1 - Math.exp(-dt * 5.7);
    px += (tx - px) * f;
    py += (ty - py) * f;
    const target = 30 + 20 * Math.sin(orbitTime * 0.83 - 0.52) + 12 * px + 48 * t;
    pose += (clamp(target, 0, 79) - pose) * f;
    sign?.paint(pose);
    const bob = Math.sin(orbitTime * 1.56);
    $glass.style.transform = calm
      ? 'none'
      : 'translate3d(' +
        px * 1.2 +
        '%,' +
        (bob * 1.35 + t * 3 + py * 1.1) +
        '%,0) rotate(' +
        (px * 3 + 3.8 * Math.sin(orbitTime * 0.82) + t * 11) +
        'deg)';
    $shade.style.opacity = String(0.73 + bob * 0.19);
    $shade.style.transform = 'translateY(' + bob * 3 + 'px)';
    // Keep the glass accent in the sculpture's own coordinate system. No viewport overlay.
    const p = optic(0.94 + (orbitTime * tau) / 14),
      k = box.w / 448;
    $orb.style.transform =
      'translate3d(' +
      (p.x * k).toFixed(2) +
      'px,' +
      (p.y * k).toFixed(2) +
      'px,0) scale(' +
      ((p.d * k) / 100).toFixed(5) +
      ')';
    $orb.style.zIndex = p.depth > 0 ? '4' : '7';
    $orb.style.visibility = 'visible';
    const presence = 1 - ramp(t, 0.025, 0.32);
    fade($orb, presence * 0.91);
    for (const el of lines) fade(el, presence);
  }
  function pause(value: boolean) {
    playing = !value;
    $pause.classList.toggle('stopped', value);
    $pause.setAttribute('aria-label', value ? '시간대 자동 전환 재생' : '시간대 자동 전환 일시 정지');
    select('#decision').setAttribute('aria-live', value ? 'polite' : 'off');
  }
  function showMode(value: number) {
    mode = value;
    frames.forEach((el, i) => {
      el.hidden = mode * 3 + selected !== i;
    });
    $mode.forEach((el, i) => el.setAttribute('aria-pressed', String(i === mode)));
  }
  function showTime(n: number) {
    if (n !== selected) {
      prevNight = nightLight;
      prevMorning = morningLight;
      atPhase = 0;
      selected = n;
      $panel.dataset.time = String(n);
      hours.forEach((el, i) => el.setAttribute('aria-pressed', String(i === n)));
      showMode(mode);
    }
    seconds = 0;
  }

  function selectManually() {
    pause(true);
    manual = true;
    seconds = 0;
    playFrame();
  }
  hours.forEach((el, i) =>
    el.addEventListener(
      'click',
      () => {
        selectManually();
        showTime(i);
      },
      { signal },
    ),
  );
  $mode.forEach((el, i) =>
    el.addEventListener(
      'click',
      () => {
        selectManually();
        showMode(i);
      },
      { signal },
    ),
  );
  $pause.hidden = calm;
  $pause.addEventListener(
    'click',
    () => {
      pause(playing);
      seconds = 0;
      manual = true;
      playFrame();
    },
    { signal },
  );
  pause(calm);
  all('.services button').forEach((el, i) =>
    el.addEventListener(
      'click',
      () => {
        interrupt();
        const image = el.querySelector('img')!;
        const [title, detail] = serviceDetails[i];
        select('#modalName').textContent = title;
        select('#modalText').textContent = detail;
        const photo = modal.querySelector('img')!;
        photo.src = image.src;
        photo.alt = image.alt;
        modal.showModal();
      },
      { signal },
    ),
  );
  select('#close').addEventListener('click', () => modal.close(), { signal });
  modal.addEventListener(
    'click',
    (e) => {
      if (e.target !== modal) return;
      const rect = modal.getBoundingClientRect();
      if (e.clientY < rect.top || e.clientY > rect.bottom || e.clientX < rect.left || e.clientX > rect.right)
        modal.close();
    },
    { signal },
  );
  function interrupt() {
    anchor = null;
  }
  function jump(y: number) {
    window.scrollTo({ top: y, behavior: 'instant' });
  }
  function goTo(target: number, gesture: boolean) {
    anchor = null;
    const distance = Math.abs(scrollY - target);
    if (calm || distance < 2) {
      jump(target);
    } else {
      const duration = gesture ? 0.52 : clamp((distance / h) * 1.03, 0.65, 3.6);
      anchor = { started: performance.now(), duration, start: scrollY, target, gesture };
    }
    playFrame();
  }

  function nativeTarget(target: EventTarget | null) {
    return target instanceof Element && target.closest('input, textarea, select, [contenteditable], dialog');
  }
  function stepFrom(y: number, direction: number) {
    const page = Math.max(1, (h - headHeight) * 0.85);
    const target = wheelTarget(ranges, y, direction, page);
    if (target !== y) goTo(target, true);
  }
  const gesture = makeWheelGesture();
  root.addEventListener(
    'wheel',
    (event) => {
      if (
        !event.cancelable ||
        event.defaultPrevented ||
        modal.open ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX)
      )
        return;
      if (nativeTarget(event.target)) return;

      event.preventDefault();
      if (dirty) measure();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1;
      const step = gesture(event.timeStamp, event.deltaY * scale);
      if (!step) return;
      // Never queue scrolling behind an in-flight gesture. Reversals are immediate.
      if (anchor?.gesture && Math.sign(anchor.target - anchor.start) === step) return;
      stepFrom(scrollY, step);
    },
    { passive: false, signal },
  );
  bindSceneSwipe(
    root,
    signal,
    (event) => !modal.open && !zoomed() && !nativeTarget(event.target),
    (direction) => {
      if (dirty) measure();
      // A second deliberate swipe should start at the previous swipe's destination,
      // not the halfway scroll position during its animation.
      stepFrom(anchor?.gesture ? anchor.target : scrollY, direction);
    },
  );
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType !== 'touch' || !event.isPrimary || zoomed()) interrupt();
    },
    passive,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (['Escape', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ', 'Tab'].includes(e.key))
        interrupt();
    },
    { signal },
  );
  const anchors = new Map(sections.map((el, i) => ['#' + el.id, i]));
  all('a[href^="#"]').forEach((el) =>
    el.addEventListener(
      'click',
      (e) => {
        if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || e.defaultPrevented) return;
        const i = anchors.get(el.getAttribute('href') || '');
        if (i == null) return;
        e.preventDefault();
        if (dirty) measure();
        goTo(ranges[i].start, false);
      },
      { signal },
    ),
  );
  function move(now: number) {
    if (!anchor) return;
    // Keep the swipe duration independent of dropped animation frames.
    const r = clamp((now - anchor.started) / (anchor.duration * 1000));
    jump(mix(anchor.start, anchor.target, eased(r)));
    if (r >= 1) anchor = null;
  }
  function route(y: number) {
    for (let i = 0; i < ranges.length - 1; i++) {
      const from = ranges[i].end;
      const to = ranges[i + 1].start;
      if (y <= to) return i + clamp((y - from) / Math.max(1, to - from));
    }
    return ranges.length - 1;
  }
  const sectionsOfSky = cover.slice(1);
  function backdrop(r: number) {
    const [dawn, night, ice, dark, light, end] = sectionsOfSky;
    const t = (phaseClock % 30) / 30;
    let pm = ramp(t, 0, 1 / 3) * (1 - ramp(t, 1 / 3, 2 / 3)),
      am = ramp(t, 0.27, 0.4) * (1 - ramp(t, 2 / 3, 1));
    const into = ramp(r, 0.06, 0.98),
      real = ramp(r, 1.04, 1.95);
    const midnight = nightLight;
    am = mix(am * (1 - into), morningLight, real);
    pm *= 1 - into;
    fade(dawn, am);
    fade(night, pm);
    fade(ice, into * (1 - real));
    fade(dark, real * midnight);
    fade(light, ramp(r, 2.08, 2.91));
    fade(end, ramp(r, 3.02, 3.94));
    const frost = (real * midnight).toFixed(3);
    if ($ops.style.getPropertyValue('--caption-light') !== frost)
      $ops.style.setProperty('--caption-light', frost);
  }
  function cueTime(r: number, dt: number) {
    if (r < 1.54 && !manual) {
      if (selected !== 0) showTime(0);
      seconds = 0;
    }
    if (r > 1.878 && r < 2.14 && playing && !calm) {
      seconds += dt;
      if (seconds > 5.08) showTime((selected + 1) % 3);
    }
    atPhase = calm ? 1 : clamp(atPhase + dt / 1.04);
    const ease = eased(atPhase);
    nightLight = mix(prevNight, Number(selected === 1), ease);
    morningLight = mix(prevMorning, Number(selected === 2), ease);
  }
  const nav = all('.mast nav a');
  function tick(now: number) {
    raf = 0;
    if (signal.aborted || document.hidden) return;
    const dt = lastTime ? clamp((now - lastTime) / 1000, 0, 0.095) : 0.016;
    lastTime = now;
    if (dirty) measure();
    if (anchor) move(now);
    const actual = clamp(scrollY, 0, max),
      r = route(actual);
    lastScrollY = actual;
    if (!calm && r < 0.75) {
      orbitTime += dt * (1 - ramp(r, 0.02, 0.37));
      phaseClock += dt;
    }
    if (r < 0.85) drawHero(dt, r);
    else {
      fade($orb, 0);
      for (const el of lines) fade(el, 0);
    }
    cueTime(r, dt);
    backdrop(r);
    $progress.style.transform = 'scaleX(' + (actual / max).toFixed(5) + ')';
    // Draw once on entry, then leave the content still when scrolling back.
    if (r > 2.65) sections[3].classList.add('visible');
    if (r > 3.72) sections[4].classList.add('visible');
    nav.forEach((el, i) => {
      const on = i === 0 ? r > 3.55 : r > 2.59 && r < 3.55;
      if (on !== el.hasAttribute('aria-current')) {
        if (on) el.setAttribute('aria-current', 'location');
        else el.removeAttribute('aria-current');
      }
    });
    const moving = r < 0.75 || anchor || (r > 1.878 && r < 2.14 && playing) || atPhase < 1;
    if (moving && !calm) playFrame();
    else lastTime = 0;
  }

  media.addEventListener(
    'change',
    () => {
      calm = media.matches;
      if (calm) {
        interrupt();
        orbitTime = phaseClock = 0;
      }
      $pause.hidden = calm;
      resetSign();
      pause(calm);
      playFrame();
    },
    { signal },
  );
  resize();
  return () => {
    lifetime.abort();
    resizeWatcher?.disconnect();
    cancelAnimationFrame(raf);
    sign?.dispose();
    if (modal.open) modal.close();
  };
}
