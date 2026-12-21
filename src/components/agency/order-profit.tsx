'use client';

import { useState, type CSSProperties } from 'react';
import { CircleCheck } from 'lucide-react';
import { breakEven, costs, order, orderExample, won } from './order-example';

const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/';

export function OrderProfit() {
  const [spend, setSpend] = useState<number>(order.initial);
  const { roas, margin, result, tone, guidance } = orderExample(spend);
  const vars = {
    '--fraction': (spend - order.minimum) / (order.maximum - order.minimum),
    '--travel': (spend - order.initial) / 1150 + 'px',
  } as CSSProperties;
  return (
    <section
      id="technology"
      className="scene business"
      aria-labelledby="techTitle"
      data-tone={tone}
      style={vars}
    >
      <div className="frame profit">
        <div className="story">
          <p className="eyebrow">
            주문 한 건의 손익<span>계산 예시</span>
          </p>
          <h2 className="orderHeadline" id="techTitle">
            <span>
              광고 수익률 <b>{roas.toLocaleString('ko-KR')}%</b>
            </span>
            <span>
              {margin === 0 ? '남는 돈은' : '한 건에'} <em>{result}</em>
            </span>
          </h2>
          <p className="intro">
            광고비 {won(spend)}으로 5만 원을 팔았습니다. <br />
            원가와 판매 비용을 빼면 <strong>{won(breakEven)}까지</strong> 쓸 수 있습니다.
          </p>
        </div>
        <figure className="coins" aria-label="한 건당 판매가와 비용 내역">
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
              <span>원가·판매 비용</span>
              <strong>−{won(costs)}</strong>
            </div>
            <div className="note spend">
              <span>광고비</span>
              <strong>−{won(spend)}</strong>
            </div>
          </figcaption>
        </figure>
        <div className="calculator">
          <div className="control">
            <div className="barHead">
              <label htmlFor="unit-spend">주문당 광고비</label>
              <output htmlFor="unit-spend" aria-live="off">
                {won(spend)}
              </output>
            </div>
            <div className="range">
              <i aria-hidden="true" />
              <input
                type="range"
                id="unit-spend"
                min={order.minimum}
                max={order.maximum}
                step={order.step}
                value={spend}
                onChange={(event) => setSpend(event.currentTarget.valueAsNumber)}
                aria-valuetext={won(spend)}
                aria-describedby="unit-guidance"
              />
            </div>
            <div className="scale">
              <span>{won(order.minimum)}</span>
              <button type="button" onClick={() => setSpend(breakEven)}>
                손익분기점 {won(breakEven)}
              </button>
              <span>{won(order.maximum)}</span>
            </div>
            <div className="decision">
              <CircleCheck size={20} aria-hidden="true" />
              <span id="unit-guidance" aria-live="polite" aria-atomic="true">
                <span className="sr-only">
                  광고 수익률 {roas}%, 주문당 손익 {result}.{' '}
                </span>
                {guidance}
              </span>
            </div>
          </div>
          <p className="fine">
            계산 예시 · 원가 {won(order.cost)}, 판매 비용 {won(order.fees)} 기준으로 고정비와 세금은
            제외했습니다.
          </p>
        </div>
      </div>
    </section>
  );
}
