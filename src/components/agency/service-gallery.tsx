const gallery = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';

const projects = [
  ['제품 사례', 'product-packaging', '보조배터리 패키지', '원가와 포장비, 배송비를 반영해 보조배터리 판매가를 정했습니다.', 1920, 860],
  ['브랜딩 사례', 'brand-making', '팝업 공간', '팝업에서 자주 받은 질문과 답을 상세페이지에 담았습니다.', 2000, 1250],
  ['광고 사례', 'brand-people', '제품을 체험하는 고객', '상품 하나를 팔 때 남는 이익에 맞춰 광고 입찰가를 정했습니다.', 2000, 1250],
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
          aria-label={title + ' 보기'}
          data-case-detail={description}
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
          <strong className="caseText">{title}</strong>
          <i aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
