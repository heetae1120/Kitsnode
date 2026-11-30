// D1/SQLite compare-and-swap storage for the temporary credential service.
// Apply the table in the dedicated private runtime DB before wiring this adapter.
export const temporaryCredentialSchema = `CREATE TABLE IF NOT EXISTS kitsnode_member_reset_challenges (
 key_hash TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0),
 state_json TEXT NOT NULL
)`;
export function createD1TemporaryCredentialStore(db) {
 if(typeof db?.prepare!=='function')throw Error('temporary_store_unavailable');
 return {
  async transact(key, transition){
   if(!/^[0-9a-f]{64}$/.test(key)||typeof transition!=='function')throw Error('invalid_transition');
   for(let attempt=0;attempt<12;attempt++){
    const row=await db.prepare('SELECT revision,state_json FROM kitsnode_member_reset_challenges WHERE key_hash=?').bind(key).first();
    const before=row?JSON.parse(row.state_json):undefined;
    const [after,value]=transition(before);
    if(after===before)return value;
    if(!after)throw Error('temporary_store_transition_invalid');
    const data=JSON.stringify(after);
    const result=row
     ?await db.prepare('UPDATE kitsnode_member_reset_challenges SET revision=revision+1,state_json=? WHERE key_hash=? AND revision=?').bind(data,key,row.revision).run()
     :await db.prepare('INSERT OR IGNORE INTO kitsnode_member_reset_challenges(key_hash,revision,state_json) VALUES(?,1,?)').bind(key,data).run();
    if(result?.meta?.changes===1)return value;
   }
   throw Error('temporary_store_contention');
  }
 };
}
