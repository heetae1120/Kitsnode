import { costs, order, won } from './order-example';

const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/';

export function OrderProfit() {
  return (
    <section id="technology" className="scene business" aria-labelledby="techTitle">
      <div className="frame profit">
        <h2 className="orderHeadline" id="techTitle">
          높은 <em>ROAS</em>가
          <br />
          이익을 보장하지는 않습니다.
        </h2>
        <figure className="coins" aria-label="상품 한 개당 판매가와 비용 예시">
          <div className="unit-stage" aria-hidden="true">
            <div className="ground" />
            <div className="still">
              <img src={media + 'plate2.webp'} alt="" />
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
              <strong>−{won(order.initial)}</strong>
            </div>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
