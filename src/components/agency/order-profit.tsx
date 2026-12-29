'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { breakEven, comparison, costs, interpolateSpend, order, orderExample, won } from './order-example';

const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/';

function useOrderStory() {
  const section = useRef<HTMLElement>(null);
  const [spend, setSpend] = useState<number>(order.initial);

  useEffect(() => {
    const host = section.current;
    if (!host || !window.IntersectionObserver) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let index = 0;
    let timer = 0;
    let frame = 0;

    function hold() {
      const current = comparison[index];
      const next = (index + 1) % comparison.length;
      const target = comparison[next].spend;
      const duration = 750 + Math.abs(target - current.spend) / 10;
      timer = window.setTimeout(() => {
        const start = performance.now();
        function move(now: number) {
          const progress = (now - start) / duration;
          setSpend(interpolateSpend(current.spend, target, progress));
          if (progress < 1) frame = requestAnimationFrame(move);
          else {
            index = next;
            hold();
          }
        }
        frame = requestAnimationFrame(move);
      }, current.hold);
    }
    function stop() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    }
    function sync() {
      stop();
      if (!visible || reduced.matches) {
        index = 0;
        setSpend(order.initial);
        return;
      }
      if (!document.hidden) {
        setSpend(comparison[index].spend);
        hold();
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.35;
      sync();
    }, { threshold: 0.35 });
    observer.observe(host);
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      observer.disconnect();
      reduced.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  return { section, spend };
}

export function OrderProfit() {
  const { section, spend } = useOrderStory();
  const { roas, margin, tone, outcome } = orderExample(spend);
  const vars = {
    '--level': spend / order.maximum,
    '--threshold': (100 * breakEven) / order.maximum + '%',
    '--travel': (spend - order.initial) / 1150 + 'px',
  } as CSSProperties;
  return (
    <section
      ref={section}
      id="technology"
      className="scene business"
      aria-labelledby="techTitle"
      data-tone={tone}
      style={vars}
    >
      <div className="frame profit">
        <div className="story">
          <p className="eyebrow">상품 한 개 기준<span>계산 예시</span></p>
          <h2 className="orderHeadline" id="techTitle">
            <span><b>5만 원</b>에 팔아도</span>
            <span>손해가 날 수 있어요.</span>
          </h2>
          <p className="intro">
            <span>원가와 판매비를 빼면 <strong>{won(breakEven)}</strong>이 남아요.</span>{' '}
            <span>여기서 광고비도 빼야 해요.</span>
          </p>
        </div>
        <figure className="coins" aria-label="한 건당 판매가와 비용 내역" aria-live="off">
          <div className="unit-stage" aria-hidden="true">
            <div className="ground" />
            <div className="still">
              <img src={media + 'plate2.webp'} alt="" className="cost" />
              <img src={media + 'plate4.webp'} alt="" className="gain" />
              <img src={media + 'plate1.webp'} alt="" />
              <img src={media + 'plate0.webp'} alt="" />
            </div>
          </div>
          <figcaption>
            <div className="note sale">
              <span>판매가</span>
              <strong>{won(order.price)}</strong>
            </div>
            <div className="note goods">
              <span>원가·판매비</span>
              <strong>−{won(costs)}</strong>
            </div>
            <div className="note spend">
              <span>광고비</span>
              <strong>−{won(spend)}</strong>
            </div>
          </figcaption>
        </figure>
        <div className="calculator">
          <div className="control" aria-live="off">
            <dl className="reportFigures">
              <div>
                <dt>쓴 광고비</dt>
                <dd>{won(spend)}</dd>
              </div>
              <div>
                <dt>하나 팔면</dt>
                <dd>{won(Math.abs(margin))} <span>{outcome}</span></dd>
              </div>
            </dl>
            <meter
              id="unit-spend"
              className="sr-only"
              min={0}
              max={order.maximum}
              value={spend}
              aria-label="한 개당 광고비"
              aria-valuetext={won(spend)}
            />
            <div className="spendTrack" aria-hidden="true"><i /></div>
            <div className="scale">
              <span>0원</span>
              <span>{won(breakEven)}이면 본전</span>
              <span>{won(order.maximum)}</span>
            </div>
            <div className="salesRatio">
              <span>광고비 대비 매출 (ROAS)</span>
              <strong>{roas.toLocaleString('ko-KR')}%</strong>
            </div>
          </div>
          <p className="fine">원가 {won(order.cost)} · 판매비 {won(order.fees)} 기준 · 고정비와 세금 제외</p>
        </div>
      </div>
    </section>
  );
}
