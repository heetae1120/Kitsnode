export function profileDeleteMessage(result: unknown): string | null {
 const reason = result && typeof result === 'object' && 'reason' in result ? result.reason : null;
 switch (reason) {
  case 'group_unresolved':
   return '이전 입찰가 변경 결과가 미확정이라 설정 삭제가 보류됐습니다. 광고가 꺼져 있어도 이전 요청의 최종 결과 확인이 필요합니다.';
  case 'group_running':
   return '자동입찰이 실행 중이라 설정을 삭제할 수 없습니다. 입찰을 중지하고 현재 상태를 확인해 주세요.';
  case 'profile_changed':
  case 'version_conflict':
   return '설정이 변경됐습니다. 목록을 새로고침한 뒤 삭제할 설정을 확인해 주세요.';
  case 'control_unavailable':
   return '현재 입찰 상태를 확인하지 못해 설정 삭제를 보류했습니다.';
  case 'schedule_disarm_unconfirmed':
   return '이 설정의 예약 취소를 확인하지 못해 삭제를 보류했습니다.';
  default:
   return null;
 }
}
