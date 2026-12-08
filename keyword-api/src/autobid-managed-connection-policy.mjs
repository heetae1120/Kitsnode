// Existing kitsnode advertisers are selected by the designated administrator.
// This records that program association; it does not claim an external consent
// document or a contract expiry date. Year 9999 is the storage representation
// of a connection without a program expiry. Real provider access is rechecked
// for each operation; session/review deadlines and disconnect stay independent.
export const managedConnectionStandingPolicy=Object.freeze({
 reference:'program-managed:existing-kitsnode-advertiser',
 termsVersion:'managed-read-v1',scope:'READ_ONLY',expiresAt:'9999-12-31T23:59:59.999Z'
});
export function createManagedConnectionStandingEvidence(){return {...managedConnectionStandingPolicy};}

export const managedAutobidStandingPolicy=Object.freeze({
 reference:'program-managed:existing-kitsnode-advertiser',
 termsVersion:'managed-autobid-standing-v1',scope:'AUTOBID_CONFIGURE_WRITE',expiresAt:'9999-12-31T23:59:59.999Z'
});
export function createManagedAutobidStandingEvidence(){return {...managedAutobidStandingPolicy};}
export function isManagedAutobidStandingEvidence(e){return !!e&&Object.keys(e).length===4&&Object.keys(managedAutobidStandingPolicy).every(k=>e[k]===managedAutobidStandingPolicy[k]);}
