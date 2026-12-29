const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/';

export function OrderProfit() {
  return (
    <section id="technology" className="scene business" aria-labelledby="techTitle">
      <div className="frame profit">
        <h2 className="orderHeadline" id="techTitle">
          <abbr title="광고비 대비 매출">ROAS</abbr>만 믿다간
          <br />
          손해 볼 수 있어요.
        </h2>
        <div className="unit-stage" aria-hidden="true">
          <div className="ground" />
          <div className="still">
            <img src={media + 'plate2.webp'} alt="" />
            <img src={media + 'plate1.webp'} alt="" />
            <img src={media + 'plate0.webp'} alt="" />
          </div>
        </div>
      </div>
    </section>
  );
}
