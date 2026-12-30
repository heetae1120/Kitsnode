const gallery = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';

const services = [
  ['제품', 'product-packaging', '보조배터리 패키지', 1920, 860],
  ['브랜딩', 'brand-making', '팝업 공간', 2000, 1250],
  ['컨설팅', 'brand-people', '제품을 체험하는 고객', 2000, 1250],
] as const;

export function ServiceGallery() {
  return (
    <div className="services" role="group" aria-label="키츠노드의 서비스">
      {services.map(([title, file, alt, width, height]) => (
        <figure className="glass" key={file}>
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
          <figcaption>{title}</figcaption>
        </figure>
      ))}
    </div>
  );
}
