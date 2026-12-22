'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { SURVEY_HREF } from '@/components/public-categories';

// Static exports cannot see fragments. Keep the old in-page target as a no-JS fallback.
export function LegacySurveyRedirect() {
  const router = useRouter();
  useEffect(() => {
    function openSurvey() {
      if (window.location.hash !== '#survey') return;
      const query = new URLSearchParams(window.location.search);
      if (query.has('kits_preview') || query.has('kits_editor') || query.has('kits_live_editor')) return;
      router.replace(SURVEY_HREF);
    }
    openSurvey();
    window.addEventListener('hashchange', openSurvey);
    return () => window.removeEventListener('hashchange', openSurvey);
  }, [router]);
  return null;
}
