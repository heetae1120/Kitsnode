// LOCAL EXPERIMENT ONLY. This is not mounted or a production authorization
// provider. Subject MUST come from a trusted issuer-bound JWT verification,
// never from an HTTP body, URL, or unverified JWT. SQL is run under a role
// that has been independently verified to be non-superuser/non-BYPASSRLS.
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export async function withVerifiedRlsSubject({pool, subject, role, work}) {
  if (typeof pool?.connect !== 'function' || !uuid(subject) || typeof work !== 'function' || typeof role !== 'string' || !/^[a-z][a-z0-9_]{0,50}$/.test(role)) throw new TypeError('invalid_input');
  const db=await pool.connect();
  let broken=false;
  try {
    await db.query('BEGIN');
    // PostgreSQL cannot parameterize an identifier; restrict role to a
    // deployment-controlled identifier and never accept it from a request.
    await db.query(`SET LOCAL ROLE "${role}"`);
    const state=await db.query("SELECT current_user, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user");
    if(state.rows.length!==1 || state.rows[0].current_user!==role || state.rows[0].rolsuper!==false || state.rows[0].rolbypassrls!==false) throw Error('unsafe_database_role');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[subject]);
    const result=await work(db);
    await db.query('COMMIT');
    return result;
  } catch(error) {
    try { await db.query('ROLLBACK'); } catch { broken=true; }
    throw error;
  } finally {
    // Do not recycle a connection whose failed rollback may have retained the
    // prior request's authorization context.
    db.release(broken ? new Error('transaction_cleanup_failed') : undefined);
  }
}
