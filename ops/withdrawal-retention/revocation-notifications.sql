-- D1 candidate. No transport credentials, advertiser content, or automatic delivery.
CREATE TABLE kits_ads_revocation_notices(
 id TEXT PRIMARY KEY,
 case_id TEXT NOT NULL,
 stage TEXT NOT NULL CHECK(stage IN ('review_required','revocation_confirmed','cleanup_complete','cleanup_blocked')),
 channel TEXT NOT NULL CHECK(channel IN ('intranet','email')),
 observed_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','sending','sent','rejected','uncertain')),
 attempted_at INTEGER,
 UNIQUE(case_id,stage,channel),
 CHECK(channel<>'email' OR stage='revocation_confirmed')
);
CREATE INDEX kits_ads_revocation_pending ON kits_ads_revocation_notices(state,observed_at);
