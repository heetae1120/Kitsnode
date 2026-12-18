const gallery = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/about-gallery/';

export function ServiceGallery() {
  return (
    <div className="services">
      <button type="button" aria-haspopup="dialog">
        <span className="photo">
          <img src={gallery + 'product-packaging.webp'} decoding="async" alt="보조배터리 패키지" />
        </span>
        <span>
          <b lang="en">Product</b>
          <em>고객이 살 이유를 설계합니다.</em>
        </span>
        <i aria-hidden="true"></i>
      </button>
      <button type="button" aria-haspopup="dialog">
        <span className="photo">
          <img src={gallery + 'brand-making.webp'} decoding="async" alt="팝업 공간" />
        </span>
        <span>
          <b lang="en">Branding</b>
          <em>기억에 남는 경험을 만듭니다.</em>
        </span>
        <i aria-hidden="true"></i>
      </button>
      <button type="button" aria-haspopup="dialog">
        <span className="photo">
          <img src={gallery + 'brand-people.webp'} decoding="async" alt="제품을 체험하는 고객" />
        </span>
        <span>
          <b lang="en">Performance</b>
          <em>이익을 기준으로 광고합니다.</em>
        </span>
        <i aria-hidden="true"></i>
      </button>
    </div>
  );
}
