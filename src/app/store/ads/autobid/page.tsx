import Link from "next/link";
import { StoreBadge, StoreCard, StoreHeading } from "@/components/store/store-ui";
import { AutobidAdminConsoleCandidate } from "@/components/store/autobid-admin-console-candidate";
import { AutobidMemberConsent } from "@/components/store/autobid-member-consent";

export const metadata = { title: "자동입찰 | KITSNODE", robots: { index: false, follow: false } };

export default function AutobidPage() {
  if (process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED === "true") return <>
    <StoreHeading title="자동입찰" description="관리자 모의 시간표와 운영 상태를 확인합니다." />
    <AutobidAdminConsoleCandidate />
  </>;
  if (process.env.NEXT_PUBLIC_AUTOBID_LIVE_CONSENT_ENABLED === "true") return <>
    <StoreHeading title="자동입찰" description="상품별 자동입찰 조건과 동의 상태를 확인합니다." />
    <AutobidMemberConsent />
  </>;
  return <>
    <StoreHeading title="자동입찰" description="시간대별 자동입찰을 준비하고 있어요." />
    <StoreCard aria-labelledby="autobid-preparation-title">
      <StoreBadge tone="warning">준비 중</StoreBadge>
      <h2 id="autobid-preparation-title">자동입찰 기능을 준비하고 있어요</h2>
      <p>시간대별 목표 순위와 최대 입찰가를 설정하는 기능을 개발하고 있어요.</p>
      <p>현재는 설정을 저장하거나 자동으로 입찰가를 변경할 수 없습니다.</p>
      <Link className="store-text-link" href="/store/login/">내 계정으로 돌아가기</Link>
    </StoreCard>
  </>;
}
