/** Destructive fixture tests require a per-run marker created by our own
 * throwaway-cluster runner. A loopback DSN alone could be a real local DB. */
export async function assertIsolatedAutobidPool(pool) {
 try {
  const url=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);
  const marker=process.env.KITS_AUTOBID_ISOLATED_TEST_MARKER;
  if(url.hostname!=='127.0.0.1'||url.pathname!=='/postgres'||url.username!=='postgres'||url.password||!url.port
   ||typeof marker!=='string'||!/^[0-9a-f-]{36}$/.test(marker))throw Error('invalid_fixture');
  const result=await pool.query('SELECT value FROM kitsnode_autobid_test_guard.marker');
  if(result.rowCount!==1||result.rows[0].value!==marker)throw Error('invalid_fixture');
 }catch{await pool.end().catch(()=>{});throw Error('isolated_autobid_test_database_required');}
}
