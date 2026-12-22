import Link from 'next/link';

export const AD_KEYWORD_LABEL='광고·키워드 분석';
export const AD_CHECK_HREF='/tools/?view=ad-check';
export const SURVEY_HREF='/tools/survey/';

export function PublicCategories({active,home=false}:{active?:string;home?:boolean}){
 return <nav className="public-categories" aria-label="도구 메뉴">
  {home
    ? <a href="#diagnosis">상품 진단</a>
    : <Link href="/tools/" aria-current={active==='profit'?'page':undefined}>상품 진단</Link>}
  <Link href={SURVEY_HREF} aria-current={active==='survey'?'page':undefined}>설문</Link>
 </nav>;
}

export function AdvertisingToolNavigation({active}:{active:'ad-check'|'keywords'}){
 return <nav className="advertising-tool-nav" aria-label={AD_KEYWORD_LABEL}>
  <Link href={AD_CHECK_HREF} aria-current={active==='ad-check'?'page':undefined}>광고 체크</Link>
  <Link href="/tools/keywords/" aria-current={active==='keywords'?'page':undefined}>검색어 찾기</Link>
 </nav>;
}
