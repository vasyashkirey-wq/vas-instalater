// Web Push without payload ("tickle"): the phone wakes the app's service worker,
// which then asks /api/app/notify-latest what happened and shows the notification.
// Keys: env.VAPID_PUBLIC + env.VAPID_PRIVATE if set (tools/vapid-keys.mjs); otherwise the server
// generates a key pair once and keeps it in the database (table server_keys), so nothing has to be set up.

const b64u = {
  enc(buf) {
    let s = "";
    new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b)));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  dec(str) {
    const s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }
};

// { pub, priv } for Web Push, or null when there is no database to keep generated keys in
export async function vapidKeys(env) {
  if (env.VAPID_PUBLIC && env.VAPID_PRIVATE) return { pub: env.VAPID_PUBLIC, priv: env.VAPID_PRIVATE };
  if (!env.DB) return null;
  const read = async () => {
    const { results } = await env.DB.prepare("SELECT key, value FROM server_keys WHERE key IN ('vapid_public', 'vapid_private')").all();
    const m = Object.fromEntries(results.map((r) => [r.key, r.value]));
    return m.vapid_public && m.vapid_private ? { pub: m.vapid_public, priv: m.vapid_private } : null;
  };
  const have = await read();
  if (have) return have;
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const pub = b64u.enc(await crypto.subtle.exportKey("raw", kp.publicKey));
  const priv = (await crypto.subtle.exportKey("jwk", kp.privateKey)).d;
  // INSERT OR IGNORE: if two requests generate at once, the first pair wins and both read it back
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO server_keys(key, value) VALUES ('vapid_public', ?)").bind(pub),
    env.DB.prepare("INSERT OR IGNORE INTO server_keys(key, value) VALUES ('vapid_private', ?)").bind(priv)
  ]);
  return read();
}

async function vapidJwt(keys, audience) {
  const pub = b64u.dec(keys.pub);
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), d: keys.priv, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const enc = (o) => b64u.enc(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: "JWT", alg: "ES256" }) + "." +
    enc({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: keys.subject });
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return unsigned + "." + b64u.enc(sig);
}

// Sends a wake-up push to every saved phone (optionally only some users).
export async function pushAll(env, userIds) {
  if (!env.DB) return 0;
  const keys = await vapidKeys(env);
  if (!keys) return 0;
  keys.subject = env.VAPID_SUBJECT || "mailto:instalater.vas@seznam.cz";
  let q = "SELECT endpoint FROM push_subs";
  const args = [];
  if (userIds && userIds.length) {
    q += ` WHERE user_id IN (${userIds.map(() => "?").join(",")})`;
    args.push(...userIds);
  }
  const { results } = await env.DB.prepare(q).bind(...args).all();
  let sent = 0;
  await Promise.all(results.map(async ({ endpoint }) => {
    try {
      const jwt = await vapidJwt(keys, new URL(endpoint).origin);
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { TTL: "86400", Urgency: "high", Authorization: `vapid t=${jwt}, k=${keys.pub}`, "Content-Length": "0" }
      });
      if (r.status === 404 || r.status === 410) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run();
      else if (r.ok) sent++;
    } catch (e) { /* one bad phone must not stop the others */ }
  }));
  return sent;
}
