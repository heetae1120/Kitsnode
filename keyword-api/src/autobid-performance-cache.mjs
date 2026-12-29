import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const MAX_BYTES = 1024 * 1024;

export function openPerformanceCache(filename) {
  if (!filename || !path.isAbsolute(filename)) return undefined;
  let db;
  try {
    const directory = path.dirname(filename);
    mkdirSync(directory, {recursive:true, mode:0o700});
    const parent = lstatSync(directory);
    const existing = lstatSync(filename, {throwIfNoEntry:false});
    if (!parent.isDirectory() || parent.isSymbolicLink() ||
        existing && (!existing.isFile() || existing.isSymbolicLink())) return undefined;
    db = new DatabaseSync(filename);
    db.exec(`CREATE TABLE IF NOT EXISTS performance_cache (
      cache_key TEXT PRIMARY KEY, expires INTEGER NOT NULL, payload TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS performance_cache_expiry ON performance_cache(expires);`);
    const read = db.prepare('SELECT payload FROM performance_cache WHERE cache_key=? AND expires>?');
    const write = db.prepare(`INSERT INTO performance_cache VALUES (?,?,?)
      ON CONFLICT(cache_key) DO UPDATE SET expires=excluded.expires,payload=excluded.payload
      WHERE excluded.expires >= performance_cache.expires`);
    const expire = db.prepare('DELETE FROM performance_cache WHERE expires<=?');
    const trim = db.prepare(`DELETE FROM performance_cache WHERE cache_key IN (
      SELECT cache_key FROM performance_cache ORDER BY expires DESC, cache_key LIMIT -1 OFFSET 2048
    )`);
    const key = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    return {
      read(parts, now) {
        try {
          const stored = read.get(key(parts), now);
          if (stored && Buffer.byteLength(stored.payload) <= MAX_BYTES) return JSON.parse(stored.payload);
        } catch {}
        return null;
      },
      save(parts, value, now, ttlMs) {
        try {
          const payload = JSON.stringify(value);
          if (Buffer.byteLength(payload) > MAX_BYTES) return;
          expire.run(now);
          write.run(key(parts), now + ttlMs, payload);
          trim.run();
        } catch {}
      },
      close() { db.close(); }
    };
  } catch {
    try { db?.close(); } catch {}
    return undefined;
  }
}
