const gallery = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';

const projects = [
  ['제품', 'product-packaging', '보조배터리 패키지'],
  ['브랜딩', 'brand-making', '팝업 공간'],
  ['광고', 'brand-people', '제품을 체험하는 고객'],
] as const;

export function ServiceGallery() {
  return (
    <div className="services" role="group" aria-label="운영 사례 보기">
      {projects.map(([title, file, alt]) => (
        <button key={file} type="button" aria-haspopup="dialog" aria-label={title + ' 사례 보기'}>
          <span className="photo">
            <img src={gallery + file + '.webp'} decoding="async" alt={alt} width={40} height={40} />
          </span>
          <span>
            {title}
            <span className="caseLabel"> 사례</span>
          </span>
          <i aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
