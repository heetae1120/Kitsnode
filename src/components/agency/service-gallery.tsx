const gallery = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';

const projects = [
  ['제품', 'product-packaging', '보조배터리 패키지', '원가와 배송비까지 반영한 판매가', 1920, 860],
  ['브랜딩', 'brand-making', '팝업 공간', '고객의 질문을 담은 상세페이지', 2000, 1250],
  ['광고', 'brand-people', '제품을 체험하는 고객', '주문당 이익을 기준으로 정한 입찰가', 2000, 1250],
] as const;

export function ServiceGallery() {
  return (
    <div className="services" role="group" aria-label="운영 사례 보기">
      {projects.map(([title, file, alt, description, width, height]) => (
        <button
          className="glass"
          key={file}
          type="button"
          aria-haspopup="dialog"
          aria-label={title + ' 사례 보기'}
          aria-describedby={file + '-summary'}
        >
          <span className="photo">
            <img
              src={gallery + file + '.webp'}
              loading="lazy"
              decoding="async"
              alt={alt}
              width={width}
              height={height}
            />
          </span>
          <span className="caseText">
            <strong>{title} 사례</strong>
            <span id={file + '-summary'}>{description}</span>
          </span>
          <i aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
