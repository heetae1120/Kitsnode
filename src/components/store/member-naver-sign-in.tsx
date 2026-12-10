'use client';
import naverStyles from './naver-login.module.css';

/** Shared by the real sign-in flow and the isolated, inert editor preview. */
export function MemberNaverSignIn({ basePath, busy, signIn }: { basePath: string; busy: boolean; signIn: () => void }) {
  return <div><button data-auth-edit="naver-button" type="button" className={naverStyles.linkButton} disabled={busy} onClick={signIn}><img src={`${basePath}/naver-login/icon.png`} alt="" width="48" height="48" /><span>네이버로 시작하기</span></button><p>네이버 계정으로 시작할 수 있습니다.</p></div>;
}
