// Simple fixed-window counters in D1 (table rate_limits), used against spam and password guessing.
// key: e.g. "lead:ip:1.2.3.4"; window: seconds. Counters expire on their own.

const now = () => Math.floor(Date.now() / 1000);
const bucket = (key, windowSec) => `${key}:${Math.floor(now() / windowSec)}`;

// Visitor's IP address as Cloudflare sees it ("" when unknown, e.g. in local tests)
export const clientIp = (request) => request.headers.get("cf-connecting-ip") || "";

// How many times this key was counted in the current window
export async function used(db, key, windowSec) {
  const row = await db.prepare("SELECT n FROM rate_limits WHERE key = ? AND expires_at > ?").bind(bucket(key, windowSec), now()).first();
  return row ? row.n : 0;
}

// Count one more; returns the new total in the current window
export async function add(db, key, windowSec) {
  const k = bucket(key, windowSec);
  const expires = (Math.floor(now() / windowSec) + 1) * windowSec;
  const row = await db.prepare(
    "INSERT INTO rate_limits(key, n, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n"
  ).bind(k, expires).first();
  if (Math.random() < 0.05) await db.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(now()).run();
  return row ? row.n : 1;
}

// Count and say whether the limit is still respected (true = allowed)
export async function allow(db, key, limit, windowSec) {
  return (await add(db, key, windowSec)) <= limit;
}
