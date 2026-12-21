'use client';

import { useEffect } from 'react';

type Visuals = ReturnType<typeof import('./profit-renderer').createProfitRenderer>;

export function ProfitVisuals() {
  useEffect(() => {
    const stage = document.querySelector<HTMLElement>('.kn-home .unit-stage');
    const medal = document.querySelector<HTMLElement>('.kn-home .role-medal');
    const spend = document.querySelector<HTMLMeterElement>('.kn-home #unit-spend');
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!stage || !spend || saveData || !window.IntersectionObserver || !window.ResizeObserver) return;

    const targets = medal ? [stage, medal] : [stage];
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const ratios = [0, 0];
    let current = -1;
    let loading = false;
    let disposed = false;
    let visuals: Visuals | undefined;

    // Keep both WebP illustrations in place until one needs a live frame.
    const sync = () => {
      if (disposed) return;
      current = motion.matches || document.hidden || Math.max(...ratios) < 0.1
        ? -1
        : ratios[0] >= ratios[1] ? 0 : 1;
      if (visuals) {
        visuals.show(current);
        return;
      }
      if (loading || current < 0) return;
      loading = true;
      import('./profit-renderer').then(({ createProfitRenderer }) => {
        if (disposed) return;
        if (current < 0) {
          loading = false;
          return;
        }
        visuals = createProfitRenderer(targets, spend);
        visuals?.show(current);
      }).catch(() => {
        // A failed chunk or unavailable GPU must not interrupt the comparison.
        visuals?.dispose();
        visuals = undefined;
      });
    };

    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) ratios[entry.target === stage ? 0 : 1] = entry.intersectionRatio;
      sync();
    }, { threshold: [0, 0.1, 0.5, 0.9] });
    targets.forEach(el => observer.observe(el));
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      disposed = true;
      observer.disconnect();
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      visuals?.dispose();
    };
  }, []);
  return null;
}
