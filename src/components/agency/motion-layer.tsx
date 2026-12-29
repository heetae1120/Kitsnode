'use client';

import { useEffect, useRef } from 'react';
import { mountHomeMotion } from './home-motion';

export function MotionLayer() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = marker.current?.closest<HTMLElement>('[data-kn-home]');
    if (!root) return;
    const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/';
    return mountHomeMotion(root, i => media + 'glass-' + i + '.webp?v=satin1');
  }, []);
  return <span hidden ref={marker} />;
}
