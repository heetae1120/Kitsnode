export function assertOutsideEditor() {
  if (typeof window === 'undefined') return;
  const query = new URLSearchParams(window.location.search);
  if (['kits_editor','kits_preview','kits_live_editor','kits_preview_session'].some(key => query.has(key))) {
    throw new Error('편집 미리보기에서는 상담을 접수하지 않습니다. 실제 페이지에서 신청해 주세요.');
  }
}

export function consultationEndpoint() {
  assertOutsideEditor();
  return process.env.NEXT_PUBLIC_CONSULTATION_API_URL ||
    'https://zomruirnjeiordrbybvo.supabase.co/functions/v1/kitsnode-consultations';
}
