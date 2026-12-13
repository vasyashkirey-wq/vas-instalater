// Creates and updates the app database (D1) by itself: the SQL files in /migrations
// run once each, in order, on the first request after a deploy. No D1 console needed.
import m0001 from "../migrations/0001_init.sql";
import m0002 from "../migrations/0002_specs.sql";
import m0003 from "../migrations/0003_protocols_time.sql";
import m0004 from "../migrations/0004_keys.sql";
import m0005 from "../migrations/0005_rate_limits.sql";
import m0006 from "../migrations/0006_control.sql";
import m0007 from "../migrations/0007_calcs.sql";
import m0008 from "../migrations/0008_variants.sql";
import m0009 from "../migrations/0009_lang.sql";
import m0010 from "../migrations/0010_growth.sql";
import m0011 from "../migrations/0011_client_ico.sql";

const MIGRATIONS = [
  ["0001_init", m0001],
  ["0002_specs", m0002],
  ["0003_protocols_time", m0003],
  ["0004_keys", m0004],
  ["0005_rate_limits", m0005],
  ["0006_control", m0006],
  ["0007_calcs", m0007],
  ["0008_variants", m0008],
  ["0009_lang", m0009],
  ["0010_growth", m0010],
  ["0011_client_ico", m0011]
];

// "-- comment" lines out, then one statement per ";"
const statements = (sql) =>
  sql.split("\n").map((line) => line.replace(/--.*$/, "")).join("\n")
    .split(";").map((s) => s.trim()).filter(Boolean);

async function migrate(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
  const done = new Set((await db.prepare("SELECT name FROM _migrations").all()).results.map((r) => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) continue;
    try {
      // One transaction: either the whole file and its record, or nothing
      await db.batch([...statements(sql).map((s) => db.prepare(s)), db.prepare("INSERT INTO _migrations(name) VALUES (?)").bind(name)]);
    } catch (e) {
      // Already applied by hand in the D1 console, or by a request running at the same moment
      if (/already exists|duplicate column|UNIQUE constraint failed: _migrations/i.test(String(e && e.message))) {
        await db.prepare("INSERT OR IGNORE INTO _migrations(name) VALUES (?)").bind(name).run();
      } else {
        throw e;
      }
    }
  }
}

let ready = null; // once per Worker instance
export function ensureSchema(db) {
  if (!ready) ready = migrate(db).catch((e) => { ready = null; throw e; });
  return ready;
}
