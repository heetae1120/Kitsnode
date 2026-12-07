-- LOCAL DRAFT ONLY: do not apply to a hosted database without explicit approval.
-- Adds the public Starter diagnosis route (/tools/starter/) to page-view analytics.
-- '/tools/consultation/' stays allowed so rows recorded before that page was removed remain valid.

alter table public.kitsnode_analytics_views drop constraint kitsnode_analytics_views_page_check;
alter table public.kitsnode_analytics_views add constraint kitsnode_analytics_views_page_check check (page in (
  '/', '/tools/player/', '/tools/', '/tools/start/', '/tools/rankings/', '/tools/seo/',
  '/tools/traffic/', '/tools/bidding/', '/tools/negative-search/', '/tools/keywords/',
  '/tools/survey/', '/tools/about/', '/tools/market/', '/tools/consultation/', '/tools/starter/'
));

-- The legacy owner dashboard's page allowlist predates this route; keep it out of that report,
-- as was done for '/' and '/tools/player/'.
do $$
declare definition text; old_filter text := 'and page not in (''/'',''/tools/player/'')';
begin
  definition := pg_get_functiondef('public.kitsnode_analytics_legacy_report(integer)'::regprocedure);
  if strpos(definition, old_filter) = 0 then
    raise exception 'unexpected analytics legacy report definition';
  end if;
  definition := replace(definition, old_filter, 'and page not in (''/'',''/tools/player/'',''/tools/starter/'')');
  execute definition;
end $$;
