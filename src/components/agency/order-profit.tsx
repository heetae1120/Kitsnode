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
        <figure className="coins" aria-label="이익을 계산할 때 확인할 항목">
          <div className="unit-stage" aria-hidden="true">
            <div className="ground" />
            <div className="still">
              <img src={media + 'plate2.webp'} alt="" />
              <img src={media + 'plate1.webp'} alt="" />
              <img src={media + 'plate0.webp'} alt="" />
            </div>
          </div>
          <figcaption>
            <div className="note sale">판매가</div>
            <div className="note goods">원가</div>
            <div className="note spend">광고비</div>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
