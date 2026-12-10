import {verifyNaverAgreements} from './naver-agreement.mjs';

// Candidate for one-screen signup. Configuration must come from server-side
// deployment settings, never from the browser. Age evidence is accepted only
// as a separately identified, mandatory Naver agreement returned by the API;
// merely enabling Naver's age restriction does not prove it appears here.
export function signupEvidenceCodes({enabled, terms, privacyNotice, collection, age}={}) {
  if (enabled !== true) return null;
  const entries = [terms, privacyNotice, collection, age];
  if (entries.some(x => typeof x !== 'string' || x.trim() !== x || !/^[A-Za-z0-9_-]{1,128}$/.test(x))) return null;
  if (new Set(entries).size !== entries.length) return null;
  return entries;
}

export async function verifyNaverSignupEvidence({config, providerToken, expectedSubject, expectedClientId, fetchImpl=fetch}={}) {
  const requiredTermCodes = signupEvidenceCodes(config);
  if (!requiredTermCodes) return {ok:false,code:'configuration_unavailable'};
  const result = await verifyNaverAgreements({providerToken,expectedSubject,expectedClientId,requiredTermCodes,fetchImpl});
  if (!result.ok) return result;
  return {ok:true,agreements:result.agreements};
}
