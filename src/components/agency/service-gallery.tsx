const services = [
  {
    id: 'product', name: '프로덕트',
    image: 'product-packaging.webp', alt: '소형 전자제품의 패키지와 인쇄물 디자인',
    detail: '고객이 자주 쓰는 기능을 중심으로 제품을 설계하고, 원가와 포장비를 따져 판매가를 정합니다.',
  },
  {
    id: 'popup', name: '팝업',
    image: 'brand-making.webp', alt: '붉은 집기와 사인으로 꾸민 팝업 공간',
    detail: '직접 써 보고 비교할 수 있게 매장을 꾸립니다. 현장에서 자주 받은 질문은 상세페이지에 담습니다.',
  },
  {
    id: 'branding', name: '브랜딩',
    image: 'brand-people.webp', alt: '오프라인 현장에서 제품을 살펴보는 고객들',
    detail: '고객이 우리 제품을 고른 이유를 한 문장으로 정리해 광고부터 포장까지 일관되게 전합니다.',
  },
] as const;

const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';

export function ServiceGallery() {
  return (
    <section id="what-we-do" className="kn-scene kn-projects" aria-labelledby="about-title">
      <div id="about" className="kn-frame">
        <p className="kn-overline" lang="en">Brand Experience</p>
        <h2 id="about-title">매장에서 듣고, 제품에 담습니다.</h2>
        <div className="kn-work">
          {services.map(({ id, name, image, alt, detail }) => (
            <article className="kn-service" id={id} key={id}>
              <div className="kn-photo"><img loading="lazy" src={media + image} alt={alt} /></div>
              <div><h3>{name}</h3><p>{detail}</p></div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
