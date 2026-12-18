// Every company switch (even A → B → A) invalidates in-flight work.
export function createSelectionGuard() {
  let companyId='', revision=0;
  return Object.freeze({
    select(value) { companyId=value; revision++; },
    capture() { return Object.freeze({companyId,revision}); },
    current(snapshot) { return Boolean(snapshot && snapshot.companyId && snapshot.companyId===companyId && snapshot.revision===revision); }
  });
}
