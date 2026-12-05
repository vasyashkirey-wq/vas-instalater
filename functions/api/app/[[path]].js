// Cloudflare Pages Function: the app's whole API under /api/app/...
// Bindings (Cloudflare → Settings → Bindings): D1 "DB", R2 "PHOTOS".
// Secret OWNER_SETUP_CODE: needed once, to create the owner account (the first user).
// Push keys are generated automatically (shared/push.js); VAPID_PUBLIC / VAPID_PRIVATE may override them.
import { pushAll, vapidKeys } from "../../../shared/push.js";
import { renderPublicAct, renderProtocol } from "../../../shared/public-act.js";
import { pragueNow, todayFree } from "../../../shared/booking.js";
import { clientIp, used, add, allow } from "../../../shared/ratelimit.js";
import Anthropic from "@anthropic-ai/sdk";

const DAY = 86400000;
const SESSION_DAYS = 60;

// ---------- helpers ----------
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const fail = (status, error) => json({ error }, status);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const token = (n = 24) => hex(crypto.getRandomValues(new Uint8Array(n)));
const digits = (s) => String(s || "").replace(/\D/g, "");
const last9 = (s) => digits(s).slice(-9);
const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max));
const int = (v) => (v == null || v === "" ? null : Math.round(Number(v)) || 0);

// Compares two strings in constant time (for the owner setup code)
function sameText(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function hashPassword(password, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function getCookie(request, name) {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|; )" + name + "=([^;]+)"));
  return m ? m[1] : null;
}

async function currentUser(env, request) {
  const t = getCookie(request, "vi_s");
  if (!t) return null;
  return env.DB.prepare(
    `SELECT u.id, u.name, u.phone, u.email, u.role, u.color FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`
  ).bind(t).first();
}

async function startSession(env, userId) {
  const t = token();
  await env.DB.prepare("INSERT INTO sessions(token, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
    .bind(t, userId, `+${SESSION_DAYS} days`).run();
  return cookie("vi_s", t, SESSION_DAYS * 86400);
}

async function getSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  const s = {};
  results.forEach((r) => (s[r.key] = r.value));
  return s;
}

const canSeeMoney = (u) => u.role === "owner" || u.role === "partner";

// Recompute totals from estimate lines
function totals(items) {
  let work = 0, mat = 0;
  for (const it of items) {
    const sum = Math.round((Number(it.price) || 0) * (Number(it.qty) || 0));
    if (it.kind === "mat") mat += sum; else work += sum;
  }
  return { work, mat };
}

function cleanItems(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).map((it) => ({
    kind: it.kind === "mat" ? "mat" : "work",
    name: str(it.name, 120) || "—",
    name_cz: str(it.name_cz, 120) || null,
    unit: str(it.unit, 20) || "шт",
    price: Math.max(0, Math.round(Number(it.price) || 0)),
    qty: Math.max(0, Number(it.qty) || 0),
    stock_id: it.stock_id ? int(it.stock_id) : null
  }));
}

async function body(request) {
  try { return await request.json(); } catch { return {}; }
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  routes.push({ method, re, keys, handler, ...opts });
};

// --- auth ---
route("GET", "auth/state", async ({ env, request }) => {
  const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first()).n;
  const user = await currentUser(env, request);
  return json({ hasUsers: count > 0, loggedIn: !!user, ownerCodeSet: !!env.OWNER_SETUP_CODE });
}, { public: true });

route("GET", "auth/invite/:token", async ({ env, params }) => {
  const inv = await env.DB.prepare("SELECT role, name, phone FROM invites WHERE token = ? AND used_by IS NULL").bind(params.token).first();
  return inv ? json(inv) : fail(404, "Запрошення не знайдено або вже використане");
}, { public: true });

route("POST", "auth/register", async ({ env, request }) => {
  // At most 10 attempts per hour from one address (protects the owner code and invite links)
  if (!(await allow(env.DB, `register:ip:${clientIp(request)}`, 10, 3600))) return fail(429, "Забагато спроб. Спробуйте за годину.");
  const b = await body(request);
  const name = str(b.name, 80), phone = str(b.phone, 40), email = str(b.email, 120)?.toLowerCase() || null;
  const password = String(b.password || "");
  if (!name || last9(phone).length < 9) return fail(400, "Вкажіть імʼя і телефон");
  if (password.length < 6) return fail(400, "Пароль має бути щонайменше 6 символів");

  const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first()).n;
  let role = "owner", invite = null;
  if (count === 0) {
    // The owner sees money and invites the team, so the first account needs the code set in Cloudflare
    const code = String(env.OWNER_SETUP_CODE || "");
    if (!code) return fail(403, "Реєстрацію власника ще не ввімкнено: задайте секрет OWNER_SETUP_CODE у Cloudflare (Workers & Pages → vas-instalater → Settings → Variables and Secrets)");
    if (!sameText(String(b.setup_code || "").trim(), code.trim())) return fail(403, "Неправильний код власника");
  }
  if (count > 0) {
    invite = b.invite ? await env.DB.prepare("SELECT * FROM invites WHERE token = ? AND used_by IS NULL").bind(String(b.invite)).first() : null;
    if (!invite) return fail(403, "Реєстрація лише за запрошенням власника");
    role = invite.role;
  }
  const login = last9(phone);
  if (await env.DB.prepare("SELECT 1 FROM users WHERE login = ?").bind(login).first()) return fail(409, "Цей телефон уже зареєстрований — увійдіть");

  const colors = ["#C2410C", "#1D5FA8", "#2F7D4F", "#7C3AED", "#B45309"];
  const { hash, salt } = await hashPassword(password);
  const user = await env.DB.prepare(
    "INSERT INTO users(name, phone, email, login, pass_hash, salt, role, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id"
  ).bind(name, phone, email, login, hash, salt, role, colors[count % colors.length]).first();

  if (invite) await env.DB.prepare("UPDATE invites SET used_by = ? WHERE token = ?").bind(user.id, invite.token).run();
  if (role === "owner") {
    const firm = str(b.firm, 120) || "Váš Instalatér";
    const pairs = [["firm", firm], ["ico", str(b.ico, 20) || ""], ["phone", phone], ["email", email || ""]];
    for (const [k, v] of pairs) await env.DB.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)").bind(k, v).run();
  }
  return json({ ok: true }, 200, { "set-cookie": await startSession(env, user.id) });
}, { public: true });

route("POST", "auth/login", async ({ env, request }) => {
  const b = await body(request);
  const id = String(b.login || "").trim().toLowerCase();
  // Password guessing: after 5 wrong passwords for one login, or 20 from one address, wait 15 minutes
  const WIN = 15 * 60, kLogin = `login:user:${id.includes("@") ? id : last9(id)}`, kIp = `login:ip:${clientIp(request)}`;
  if ((await used(env.DB, kLogin, WIN)) >= 5 || (await used(env.DB, kIp, WIN)) >= 20) {
    return fail(429, "Забагато невдалих спроб. Спробуйте через 15 хвилин.");
  }
  const wrong = async () => { await add(env.DB, kLogin, WIN); await add(env.DB, kIp, WIN); return fail(401, "Невірний телефон або пароль"); };
  const user = id.includes("@")
    ? await env.DB.prepare("SELECT * FROM users WHERE lower(email) = ?").bind(id).first()
    : await env.DB.prepare("SELECT * FROM users WHERE login = ?").bind(last9(id)).first();
  if (!user) return wrong();
  const { hash } = await hashPassword(String(b.password || ""), user.salt);
  if (hash !== user.pass_hash) return wrong();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
  return json({ ok: true }, 200, { "set-cookie": await startSession(env, user.id) });
}, { public: true });

route("POST", "auth/logout", async ({ env, request }) => {
  const t = getCookie(request, "vi_s");
  if (t) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(t).run();
  return json({ ok: true }, 200, { "set-cookie": cookie("vi_s", "", 0) });
}, { public: true });

route("POST", "auth/password", async ({ env, request, user }) => {
  const b = await body(request);
  if (String(b.password || "").length < 6) return fail(400, "Пароль має бути щонайменше 6 символів");
  const { hash, salt } = await hashPassword(String(b.password));
  await env.DB.prepare("UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?").bind(hash, salt, user.id).run();
  return json({ ok: true });
});

// --- me / dashboard ---
route("GET", "me", async ({ env, user }) => {
  const settings = await getSettings(env);
  const { results: team } = await env.DB.prepare("SELECT id, name, role, color FROM users ORDER BY id").all();
  const { logo, ...lite } = settings;
  return json({ user, team, settings: canSeeMoney(user) ? lite : { firm: settings.firm, tech_cert: settings.tech_cert }, vapid: (await vapidKeys(env).catch(() => null))?.pub || null });
});

function jobVisibility(user, alias = "j") {
  return user.role === "master" ? ` AND (${alias}.worker_id = ${user.id} OR ${alias}.status = 'new')` : "";
}

const JOB_LIST = `SELECT j.id, j.status, j.title, j.address, j.start_at, j.worker_id, j.urgent, j.source,
  j.work_total + j.mat_total AS total, c.id AS client_id, c.name AS client_name, c.phone AS client_phone,
  (SELECT COUNT(*) FROM photos p WHERE p.job_id = j.id AND p.kind = 'client') AS client_photos
  FROM jobs j LEFT JOIN clients c ON c.id = j.client_id WHERE 1=1`;

route("GET", "dashboard", async ({ env, user, url }) => {
  const day = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const vis = jobVisibility(user);
  const today = (await env.DB.prepare(`${JOB_LIST} AND substr(j.start_at, 1, 10) = ? AND j.status != 'cancel'${vis} ORDER BY j.start_at`).bind(day).all()).results;
  const fresh = (await env.DB.prepare(`${JOB_LIST} AND j.status = 'new' ORDER BY j.id DESC LIMIT 20`).all()).results;
  const low = (await env.DB.prepare("SELECT id, name, qty, min_qty, unit FROM stock WHERE qty <= min_qty ORDER BY name LIMIT 10").all()).results;
  const due = (await env.DB.prepare("SELECT COUNT(*) AS n FROM equipment WHERE next_service IS NOT NULL AND next_service <= date('now', '+30 days') AND (reminded_at IS NULL OR reminded_at < date('now', '-60 days'))").first()).n;
  const tf = await env.DB.prepare("SELECT value FROM settings WHERE key = 'today_free'").first();
  return json({ today, fresh, low, due, today_free: todayFree({ today_free: tf && tf.value }) });
});

// «Dnes ještě přijedeme» on the website: anyone in the team can switch it for today; it turns off by itself at midnight
route("POST", "today-free", async ({ env, request }) => {
  const b = await body(request);
  const v = b.on ? pragueNow().date : "";
  await env.DB.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('today_free', ?)").bind(v).run();
  return json({ today_free: !!b.on });
});

// --- jobs ---
route("GET", "jobs", async ({ env, user, url }) => {
  const from = url.searchParams.get("from"), to = url.searchParams.get("to"), status = url.searchParams.get("status");
  let q = JOB_LIST + jobVisibility(user);
  const args = [];
  if (status) { q += " AND j.status = ?"; args.push(status); }
  if (from) { q += " AND j.start_at >= ?"; args.push(from); }
  if (to) { q += " AND j.start_at < ?"; args.push(to); }
  q += status === "new" ? " ORDER BY j.id DESC" : " ORDER BY j.start_at";
  return json((await env.DB.prepare(q + " LIMIT 300").bind(...args).all()).results);
});

// --- protocols / time / costs (JSON in jobs) ---
const PROTO_KEYS = ["kind", "date", "system", "material", "parts", "medium", "p_work", "p_test", "t_water", "t_air", "steps", "result", "note", "tech", "tech_cert", "sign_tech", "sign_client", "client_name", "leak"];
function cleanProtocols(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((p) => {
    const o = {};
    for (const k of PROTO_KEYS) {
      if (!(k in (p || {}))) continue;
      if (k === "steps") o.steps = (Array.isArray(p.steps) ? p.steps : []).slice(0, 6).map((s) => ({ name: str(s && s.name, 60), p_start: num(s && s.p_start), p_end: num(s && s.p_end), min: num(s && s.min), max_drop: num(s && s.max_drop) }));
      else if (k.startsWith("sign_")) o[k] = typeof p[k] === "string" && /^data:image\/(png|jpeg);base64,/.test(p[k]) && p[k].length < 120000 ? p[k] : "";
      else o[k] = str(p[k], k === "note" ? 600 : 120);
    }
    o.id = str(p && p.id, 24) || Math.random().toString(36).slice(2, 10);
    return o;
  });
}
function num(v) { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; }
function cleanTime(list) {
  return (Array.isArray(list) ? list : []).slice(0, 200).map((x) => ({ start: str(x && x.start, 25), end: str(x && x.end, 25) || null, who: int(x && x.who) || null })).filter((x) => x.start);
}
function cleanCosts(list) {
  return (Array.isArray(list) ? list : []).slice(0, 200).map((x) => ({ kind: ["fuel", "parking", "mat", "tool", "other"].includes(x && x.kind) ? x.kind : "other", name: str(x && x.name, 80), amount: Math.max(0, Math.round(num(x && x.amount) || 0)), date: str(x && x.date, 10) })).filter((x) => x.amount > 0);
}

async function loadJob(env, user, id) {
  const job = await env.DB.prepare(`SELECT j.* FROM jobs j WHERE j.id = ?${jobVisibility(user)}`).bind(id).first();
  if (!job) return null;
  job.items = JSON.parse(job.items || "[]");
  for (const k of ["protocols", "time_log", "costs"]) job[k] = JSON.parse(job[k] || "[]");
  job.client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  job.photos = (await env.DB.prepare("SELECT id, kind FROM photos WHERE job_id = ? ORDER BY id").bind(id).all()).results;
  return job;
}

route("GET", "jobs/:id", async ({ env, user, params }) => {
  const job = await loadJob(env, user, params.id);
  return job ? json(job) : fail(404, "Заявку не знайдено");
});

async function ensureClient(env, b) {
  if (b.client_id) return int(b.client_id);
  const name = str(b.client_name, 120);
  if (!name) return null;
  const phone = str(b.client_phone, 40);
  if (phone && last9(phone).length === 9) {
    const ex = await env.DB.prepare("SELECT id FROM clients WHERE substr(phone_digits, -9) = ?").bind(last9(phone)).first();
    if (ex) return ex.id;
  }
  const c = await env.DB.prepare("INSERT INTO clients(name, phone, phone_digits, email, address) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(name, phone, digits(phone), str(b.client_email, 120), str(b.address, 200)).first();
  return c.id;
}

route("POST", "jobs", async ({ env, user, request }) => {
  const b = await body(request);
  const clientId = await ensureClient(env, b);
  const status = b.start_at ? "planned" : "new";
  const job = await env.DB.prepare(
    `INSERT INTO jobs(client_id, source, status, title, description, address, start_at, worker_id, urgent, voice_note)
     VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(clientId, status, str(b.title, 120) || "Виклик", str(b.description, 2000), str(b.address, 200),
    str(b.start_at, 16), int(b.worker_id) || (user.role === "master" ? user.id : null), b.urgent ? 1 : 0, str(b.voice_note, 2000)).first();
  return json({ id: job.id });
});

route("PATCH", "jobs/:id", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const b = await body(request);
  const set = [], args = [];
  const put = (col, val) => { set.push(`${col} = ?`); args.push(val); };
  if ("title" in b) put("title", str(b.title, 120));
  if ("description" in b) put("description", str(b.description, 2000));
  if ("address" in b) put("address", str(b.address, 200));
  if ("note" in b) put("note", str(b.note, 1000));
  if ("voice_note" in b) put("voice_note", str(b.voice_note, 2000));
  if ("urgent" in b) put("urgent", b.urgent ? 1 : 0);
  if ("worker_id" in b) put("worker_id", int(b.worker_id));
  if ("start_at" in b) {
    put("start_at", str(b.start_at, 16));
    if (b.start_at && job.status === "new") put("status", "planned");
  }
  if ("status" in b && ["new", "planned", "done", "paid", "cancel"].includes(b.status)) put("status", b.status);
  if ("items" in b) {
    const items = cleanItems(b.items);
    const t = totals(items);
    put("items", JSON.stringify(items)); put("work_total", t.work); put("mat_total", t.mat);
  }
  if ("client_id" in b) put("client_id", int(b.client_id));
  if ("protocols" in b) put("protocols", JSON.stringify(cleanProtocols(b.protocols)));
  if ("time_log" in b) put("time_log", JSON.stringify(cleanTime(b.time_log)));
  if ("costs" in b) put("costs", JSON.stringify(cleanCosts(b.costs)));
  if (!set.length) return json({ ok: true });
  try {
    await env.DB.prepare(`UPDATE jobs SET ${set.join(", ")} WHERE id = ?`).bind(...args, job.id).run();
  } catch (e) {
    if (/no such column/i.test(String(e && e.message))) return fail(500, "Оновіть базу: виконайте migrations/0003_protocols_time.sql (README, крок 2)");
    throw e;
  }

  // Tell the colleague when a job was handed to them
  if ("worker_id" in b && int(b.worker_id) && int(b.worker_id) !== user.id) {
    try { await pushAll(env, [int(b.worker_id)]); } catch {}
  }
  return json({ ok: true });
});

route("DELETE", "jobs/:id", async ({ env, user, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const { results } = await env.DB.prepare("SELECT r2_key FROM photos WHERE job_id = ?").bind(params.id).all();
  if (env.PHOTOS) for (const p of results) await env.PHOTOS.delete(p.r2_key);
  await env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(params.id).run();
  return json({ ok: true });
});

// Finish: number the invoice, make a public link for the client, take materials off the stock
route("POST", "jobs/:id/finish", async ({ env, user, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  let invoice = job.invoice_no;
  if (!invoice) {
    const seq = Number((await env.DB.prepare("SELECT value FROM settings WHERE key = 'invoice_seq'").first())?.value || 0) + 1;
    await env.DB.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('invoice_seq', ?)").bind(String(seq)).run();
    invoice = `${new Date().getFullYear()}${String(seq).padStart(4, "0")}`;
    for (const it of job.items) {
      if (it.kind === "mat" && it.stock_id) {
        await env.DB.prepare("UPDATE stock SET qty = MAX(0, qty - ?) WHERE id = ?").bind(it.qty, it.stock_id).run();
      }
    }
  }
  const pub = job.public_token || token(16);
  await env.DB.prepare(
    `UPDATE jobs SET status = CASE WHEN status = 'paid' THEN 'paid' ELSE 'done' END, done_at = COALESCE(done_at, datetime('now')),
     invoice_no = ?, public_token = ? WHERE id = ?`
  ).bind(invoice, pub, job.id).run();
  return json({ ok: true, invoice_no: invoice, public_token: pub });
});

// Link for the client to see the estimate (rozpočet)
route("POST", "jobs/:id/share", async ({ env, user, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const pub = job.public_token || token(16);
  if (!job.public_token) await env.DB.prepare("UPDATE jobs SET public_token = ? WHERE id = ?").bind(pub, job.id).run();
  return json({ public_token: pub });
});

route("POST", "jobs/:id/paid", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const b = await body(request);
  if (b.undo) {
    await env.DB.prepare("UPDATE jobs SET status = 'done', paid_method = NULL, paid_at = NULL WHERE id = ?").bind(job.id).run();
  } else {
    const m = ["qr", "cash", "card", "transfer"].includes(b.method) ? b.method : "cash";
    await env.DB.prepare("UPDATE jobs SET status = 'paid', paid_method = ?, paid_at = datetime('now') WHERE id = ?").bind(m, job.id).run();
  }
  return json({ ok: true });
});

// --- photos ---
route("POST", "jobs/:id/photos", async ({ env, user, request, params }) => {
  if (!env.PHOTOS) return fail(501, "Сховище фото (R2) не підключене");
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const form = await request.formData();
  const kind = ["before", "after", "sign", "client"].includes(form.get("kind")) ? form.get("kind") : "after";
  const file = form.get("file");
  if (!file || typeof file !== "object" || !file.size) return fail(400, "Немає файлу");
  if (file.size > 10 * 1024 * 1024) return fail(413, "Фото завелике");
  if (kind === "sign") {
    const old = (await env.DB.prepare("SELECT id, r2_key FROM photos WHERE job_id = ? AND kind = 'sign'").bind(job.id).all()).results;
    for (const p of old) { await env.PHOTOS.delete(p.r2_key); await env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(p.id).run(); }
  }
  const key = `jobs/${job.id}/${kind}-${token(8)}`;
  await env.PHOTOS.put(key, file.stream(), { httpMetadata: { contentType: file.type || "image/jpeg" } });
  const p = await env.DB.prepare("INSERT INTO photos(job_id, kind, r2_key, content_type) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(job.id, kind, key, file.type || "image/jpeg").first();
  return json({ id: p.id, kind });
});

async function streamPhoto(env, p) {
  const obj = env.PHOTOS && (await env.PHOTOS.get(p.r2_key));
  if (!obj) return fail(404, "Фото не знайдено");
  return new Response(obj.body, { headers: { "content-type": p.content_type || "image/jpeg", "cache-control": "private, max-age=86400" } });
}

route("GET", "photos/:id", async ({ env, user, params }) => {
  const p = await env.DB.prepare(`SELECT p.* FROM photos p JOIN jobs j ON j.id = p.job_id WHERE p.id = ?${jobVisibility(user)}`).bind(params.id).first();
  return p ? streamPhoto(env, p) : fail(404, "Фото не знайдено");
});

route("DELETE", "photos/:id", async ({ env, user, params }) => {
  const p = await env.DB.prepare(`SELECT p.* FROM photos p JOIN jobs j ON j.id = p.job_id WHERE p.id = ?${jobVisibility(user)}`).bind(params.id).first();
  if (!p) return fail(404, "Фото не знайдено");
  if (env.PHOTOS) await env.PHOTOS.delete(p.r2_key);
  await env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(p.id).run();
  return json({ ok: true });
});

// --- public act / invoice for the client (link from SMS) ---
route("GET", "public/akt/:token", async ({ env, params, url }) => {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ?").bind(params.token).first();
  if (!job) return new Response("Dokument nenalezen", { status: 404 });
  job.items = JSON.parse(job.items || "[]");
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  const photos = (await env.DB.prepare("SELECT id, kind FROM photos WHERE job_id = ? AND kind IN ('before','after','sign') ORDER BY id").bind(job.id).all()).results;
  const settings = await getSettings(env);
  return new Response(renderPublicAct({ job, client, photos, settings, base: url.origin }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

route("GET", "public/rozpocet/:token", async ({ env, params, url }) => {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ?").bind(params.token).first();
  if (!job) return new Response("Dokument nenalezen", { status: 404 });
  job.items = JSON.parse(job.items || "[]");
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  const settings = await getSettings(env);
  return new Response(renderPublicAct({ job, client, photos: [], settings, base: url.origin, kind: "rozpocet" }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

route("GET", "public/protokol/:token/:pid", async ({ env, params, url }) => {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ?").bind(params.token).first();
  if (!job) return new Response("Dokument nenalezen", { status: 404 });
  const p = JSON.parse(job.protocols || "[]").find((x) => x.id === params.pid);
  if (!p) return new Response("Protokol nenalezen", { status: 404 });
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  const settings = await getSettings(env);
  return new Response(renderProtocol({ job, client, p, settings }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

route("GET", "public/photo/:token/:id", async ({ env, params }) => {
  const p = await env.DB.prepare(
    "SELECT p.* FROM photos p JOIN jobs j ON j.id = p.job_id WHERE j.public_token = ? AND p.id = ? AND p.kind IN ('before','after','sign')"
  ).bind(params.token, params.id).first();
  return p ? streamPhoto(env, p) : fail(404, "Foto nenalezeno");
}, { public: true });

// --- clients ---
route("GET", "clients", async ({ env, url }) => {
  const q = (url.searchParams.get("q") || "").trim();
  const like = `%${q}%`;
  const { results } = await env.DB.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM jobs j WHERE j.client_id = c.id AND j.status != 'cancel') AS jobs_count,
       (SELECT MAX(COALESCE(j.start_at, j.created_at)) FROM jobs j WHERE j.client_id = c.id) AS last_job
     FROM clients c WHERE ? = '' OR c.name LIKE ? OR c.phone LIKE ? OR c.address LIKE ?
     ORDER BY last_job DESC NULLS LAST, c.id DESC LIMIT 200`
  ).bind(q, like, like, like).all();
  return json(results);
});

route("GET", "clients/:id", async ({ env, user, params }) => {
  const c = await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(params.id).first();
  if (!c) return fail(404, "Клієнта не знайдено");
  c.jobs = (await env.DB.prepare(`SELECT j.id, j.title, j.status, j.start_at, j.created_at, j.work_total + j.mat_total AS total FROM jobs j WHERE j.client_id = ?${jobVisibility(user)} ORDER BY COALESCE(j.start_at, j.created_at) DESC`).bind(c.id).all()).results;
  c.equipment = (await env.DB.prepare("SELECT * FROM equipment WHERE client_id = ? ORDER BY id").bind(c.id).all()).results;
  return json(c);
});

route("POST", "clients", async ({ env, request }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть імʼя");
  const c = await env.DB.prepare("INSERT INTO clients(name, phone, phone_digits, email, address, note) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(str(b.name, 120), str(b.phone, 40), digits(b.phone), str(b.email, 120), str(b.address, 200), str(b.note, 1000)).first();
  return json({ id: c.id });
});

route("PATCH", "clients/:id", async ({ env, request, params }) => {
  const b = await body(request);
  const cols = { name: 120, phone: 40, email: 120, address: 200, note: 1000, lang: 4 };
  const set = [], args = [];
  for (const [k, max] of Object.entries(cols)) if (k in b) { set.push(`${k} = ?`); args.push(str(b[k], max)); }
  if ("phone" in b) { set.push("phone_digits = ?"); args.push(digits(b.phone)); }
  if (set.length) await env.DB.prepare(`UPDATE clients SET ${set.join(", ")} WHERE id = ?`).bind(...args, params.id).run();
  return json({ ok: true });
});

// --- equipment & service reminders ---
function addMonths(dateStr, m) {
  const d = new Date((dateStr || new Date().toISOString().slice(0, 10)) + "T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
}

route("POST", "clients/:id/equipment", async ({ env, request, params }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть, що встановлено");
  const every = int(b.service_every_months);
  const installed = str(b.installed_at, 10) || new Date().toISOString().slice(0, 10);
  const e = await env.DB.prepare(
    "INSERT INTO equipment(client_id, name, installed_at, warranty_until, service_every_months, next_service) VALUES (?, ?, ?, ?, ?, ?) RETURNING id"
  ).bind(params.id, str(b.name, 120), installed, str(b.warranty_until, 10), every, every ? addMonths(installed, every) : null).first();
  return json({ id: e.id });
});

route("DELETE", "equipment/:id", async ({ env, params }) => {
  await env.DB.prepare("DELETE FROM equipment WHERE id = ?").bind(params.id).run();
  return json({ ok: true });
});

route("GET", "reminders", async ({ env }) => {
  const { results } = await env.DB.prepare(
    `SELECT e.*, c.name AS client_name, c.phone AS client_phone, c.lang AS client_lang FROM equipment e JOIN clients c ON c.id = e.client_id
     WHERE e.next_service IS NOT NULL AND e.next_service <= date('now', '+30 days') ORDER BY e.next_service`
  ).all();
  return json(results);
});

// Reminder sent → next one in N months
route("POST", "equipment/:id/reminded", async ({ env, params }) => {
  const e = await env.DB.prepare("SELECT * FROM equipment WHERE id = ?").bind(params.id).first();
  if (!e) return fail(404, "Не знайдено");
  const next = e.service_every_months ? addMonths(e.next_service, e.service_every_months) : null;
  await env.DB.prepare("UPDATE equipment SET reminded_at = date('now'), next_service = ? WHERE id = ?").bind(next, e.id).run();
  return json({ ok: true, next_service: next });
});

// --- catalog (price list for estimates) ---
route("GET", "catalog", async ({ env }) => json((await env.DB.prepare("SELECT * FROM catalog ORDER BY kind DESC, category, name").all()).results));
route("POST", "catalog", async ({ env, request }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть назву");
  const r = await env.DB.prepare("INSERT INTO catalog(kind, category, name, name_cz, unit, price) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(b.kind === "mat" ? "mat" : "work", str(b.category, 40), str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20) || "шт", Math.max(0, int(b.price) || 0)).first();
  return json({ id: r.id });
});
// supplier price list import: matches by Czech name (or name), updates price, adds the rest
route("POST", "catalog/import", async ({ env, user, request }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const b = await body(request);
  const kind = b.kind === "work" ? "work" : "mat";
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 3000);
  const all = (await env.DB.prepare("SELECT id, name, name_cz FROM catalog WHERE kind = ?").bind(kind).all()).results;
  // names from suppliers differ ("PPR trubka PN 20 20x3,4 mm" vs "Trubka PPR PN20 20×3,4"): match by words + all sizes
  const toks = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(pn|dn)\s+(\d)/g, "$1$2").replace(/(\d)\s*[x×*]\s*(\d)/g, "$1x$2").replace(/(\d),(\d)/g, "$1.$2").replace(/°/g, "")
    .split(/[^a-z0-9.\u0400-\u04ff]+/).filter((w) => w && !["mm", "ks", "m", "bm"].includes(w));
  const known = all.map((c) => ({ id: c.id, T: toks(c.name_cz || c.name) }));
  const used = new Set();
  const match = (name) => {
    const C = new Set(toks(name));
    let best = null, bs = 0;
    for (const k of known) {
      if (used.has(k.id) || k.T.length < 2) continue;
      if (!k.T.filter((w) => /\d/.test(w)).every((w) => C.has(w))) continue;
      const hit = k.T.filter((w) => C.has(w)).length / k.T.length;
      if (hit >= 0.75 && hit > bs) { best = k; bs = hit; }
    }
    return best && best.id;
  };
  let updated = 0, added = 0;
  const stmts = [];
  for (const it of items) {
    const name = str(it.name, 120), price = Math.max(0, Math.round(num(it.price) || 0));
    if (!name) continue;
    const id = match(name);
    if (id) { used.add(id); stmts.push(env.DB.prepare("UPDATE catalog SET price = ? WHERE id = ?").bind(price, id)); updated++; }
    else if (b.add !== false) {
      stmts.push(env.DB.prepare("INSERT INTO catalog(kind, category, name, name_cz, unit, price) VALUES (?, ?, ?, ?, ?, ?)").bind(kind, str(b.category, 40) || "Постачальник", name, str(it.name_cz, 120) || name, str(it.unit, 20) || "шт", price));
      known.push({ id: -1 - added, T: toks(name) }); used.add(-1 - added); added++;
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return json({ updated, added });
});

route("PATCH", "catalog/:id", async ({ env, request, params }) => {
  const b = await body(request);
  await env.DB.prepare("UPDATE catalog SET name = COALESCE(?, name), name_cz = ?, unit = COALESCE(?, unit), price = COALESCE(?, price), category = COALESCE(?, category) WHERE id = ?")
    .bind(str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20), int(b.price), str(b.category, 40), params.id).run();
  return json({ ok: true });
});
route("DELETE", "catalog/:id", async ({ env, params }) => {
  await env.DB.prepare("DELETE FROM catalog WHERE id = ?").bind(params.id).run();
  return json({ ok: true });
});

// --- stock ---
route("GET", "stock", async ({ env }) => json((await env.DB.prepare("SELECT * FROM stock ORDER BY name").all()).results));
route("POST", "stock", async ({ env, request }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть назву");
  const r = await env.DB.prepare("INSERT INTO stock(name, name_cz, unit, qty, min_qty, place, price) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20) || "шт", Number(b.qty) || 0, Number(b.min_qty) || 0, b.place === "store" ? "store" : "car", Math.max(0, int(b.price) || 0)).first();
  return json({ id: r.id });
});
route("PATCH", "stock/:id", async ({ env, request, params }) => {
  const b = await body(request);
  if ("delta" in b) {
    await env.DB.prepare("UPDATE stock SET qty = MAX(0, qty + ?) WHERE id = ?").bind(Number(b.delta) || 0, params.id).run();
  } else {
    await env.DB.prepare(
      "UPDATE stock SET name = COALESCE(?, name), name_cz = COALESCE(?, name_cz), unit = COALESCE(?, unit), qty = COALESCE(?, qty), min_qty = COALESCE(?, min_qty), place = COALESCE(?, place), price = COALESCE(?, price) WHERE id = ?"
    ).bind(str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20), b.qty == null ? null : Number(b.qty), b.min_qty == null ? null : Number(b.min_qty),
      b.place ? (b.place === "store" ? "store" : "car") : null, int(b.price), params.id).run();
  }
  return json(await env.DB.prepare("SELECT * FROM stock WHERE id = ?").bind(params.id).first());
});
route("DELETE", "stock/:id", async ({ env, params }) => {
  await env.DB.prepare("DELETE FROM stock WHERE id = ?").bind(params.id).run();
  return json({ ok: true });
});

// --- monthly report (owner / partner) ---
route("GET", "report", async ({ env, user, url }) => {
  if (!canSeeMoney(user)) return fail(403, "Звіт бачить лише власник");
  const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : new Date().toISOString().slice(0, 7);
  const rows = (await env.DB.prepare(
    `SELECT * , COALESCE(substr(start_at,1,10), substr(done_at,1,10)) AS day
     FROM jobs WHERE status IN ('done','paid') AND COALESCE(substr(start_at,1,7), substr(done_at,1,7)) = ? ORDER BY day`
  ).bind(month).all()).results;
  let minutes = 0, costs = 0;
  const costBy = {};
  for (const r of rows) {
    for (const x of JSON.parse(r.time_log || "[]")) if (x.start && x.end) minutes += Math.max(0, (Date.parse(x.end) - Date.parse(x.start)) / 60000);
    for (const c of JSON.parse(r.costs || "[]")) { costs += c.amount || 0; costBy[c.kind] = (costBy[c.kind] || 0) + (c.amount || 0); }
  }
  let income = 0, mat = 0, unpaid = 0;
  const weeks = [0, 0, 0, 0, 0], byWork = {};
  for (const r of rows) {
    const total = r.work_total + r.mat_total;
    income += total; mat += r.mat_total;
    if (!r.paid_at) unpaid += total;
    const d = Number(String(r.day).slice(8, 10)) || 1;
    weeks[Math.min(4, Math.floor((d - 1) / 7))] += total;
    for (const it of JSON.parse(r.items || "[]")) {
      if (it.kind !== "work") continue;
      byWork[it.name] = (byWork[it.name] || 0) + Math.round(it.price * it.qty);
    }
  }
  const top = Object.entries(byWork).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, sum]) => ({ name, sum }));
  const hours = Math.round(minutes / 6) / 10, net = income - mat - costs;
  return json({ month, income, mat, costs, costBy, hours, perHour: hours ? Math.round(net / hours) : null, net, unpaid, jobs: rows.length, weeks, top,
    rows: rows.map((r) => ({ id: r.id, title: r.title, work_total: r.work_total, mat_total: r.mat_total, worker_id: r.worker_id, day: r.day, paid_at: r.paid_at, invoice_no: r.invoice_no })) });
});

// --- notes (handbook) ---
route("GET", "notes", async ({ env }) => json((await env.DB.prepare("SELECT * FROM notes ORDER BY id DESC").all()).results));
route("POST", "notes", async ({ env, request }) => {
  const b = await body(request);
  if (!str(b.text)) return fail(400, "Порожня нотатка");
  const r = await env.DB.prepare("INSERT INTO notes(text) VALUES (?) RETURNING id").bind(str(b.text, 4000)).first();
  return json({ id: r.id });
});
route("DELETE", "notes/:id", async ({ env, params }) => {
  await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(params.id).run();
  return json({ ok: true });
});

// --- team ---
route("GET", "team", async ({ env, user }) => {
  const users = (await env.DB.prepare("SELECT id, name, phone, role, color FROM users ORDER BY id").all()).results;
  const invites = user.role === "owner" ? (await env.DB.prepare("SELECT token, role, name, phone, created_at FROM invites WHERE used_by IS NULL ORDER BY created_at DESC").all()).results : [];
  return json({ users, invites });
});
route("POST", "team/invite", async ({ env, user, request }) => {
  if (user.role !== "owner") return fail(403, "Запрошувати може лише власник");
  const b = await body(request);
  const t = token(12);
  await env.DB.prepare("INSERT INTO invites(token, role, name, phone, created_by) VALUES (?, ?, ?, ?, ?)")
    .bind(t, b.role === "partner" ? "partner" : "master", str(b.name, 80), str(b.phone, 40), user.id).run();
  return json({ token: t });
});
route("DELETE", "team/invite/:token", async ({ env, user, params }) => {
  if (user.role !== "owner") return fail(403, "Немає доступу");
  await env.DB.prepare("DELETE FROM invites WHERE token = ? AND used_by IS NULL").bind(params.token).run();
  return json({ ok: true });
});
route("PATCH", "team/:id", async ({ env, user, request, params }) => {
  if (user.role !== "owner") return fail(403, "Немає доступу");
  const b = await body(request);
  if (Number(params.id) === user.id && b.role && b.role !== "owner") return fail(400, "Власник не може зняти роль сам собі");
  await env.DB.prepare("UPDATE users SET role = COALESCE(?, role), color = COALESCE(?, color) WHERE id = ?")
    .bind(["partner", "master", "owner"].includes(b.role) ? b.role : null, /^#[0-9a-fA-F]{6}$/.test(b.color || "") ? b.color : null, params.id).run();
  return json({ ok: true });
});
route("DELETE", "team/:id", async ({ env, user, params }) => {
  if (user.role !== "owner" || Number(params.id) === user.id) return fail(403, "Немає доступу");
  await env.DB.prepare("UPDATE jobs SET worker_id = NULL WHERE worker_id = ?").bind(params.id).run();
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(params.id).run();
  return json({ ok: true });
});

// --- settings (firm data for invoices, QR payment, review link) ---
const SETTING_KEYS = ["firm", "owner_name", "ico", "address", "phone", "email", "iban", "account", "review_link", "dph", "warranty", "sms_lang", "logo", "brand", "tech_cert",
  "booking_on", "booking_days", "booking_windows", "booking_ahead", "booking_capacity", "booking_lead"];
// --- backup (owner): all business data as one JSON file. Passwords, sessions, invite links
// and server keys are left out; photo files stay in R2 (only their list is included).
route("GET", "backup", async ({ env, user }) => {
  if (user.role !== "owner") return fail(403, "Резервну копію може завантажити лише власник");
  const tables = {
    users: "SELECT id, name, phone, email, role, color, created_at FROM users",
    clients: "SELECT * FROM clients", jobs: "SELECT * FROM jobs", photos: "SELECT * FROM photos",
    catalog: "SELECT * FROM catalog", stock: "SELECT * FROM stock", equipment: "SELECT * FROM equipment",
    notes: "SELECT * FROM notes", settings: "SELECT * FROM settings"
  };
  const data = { app: "Váš Instalatér", exported_at: new Date().toISOString(), tables: {} };
  for (const [name, sql] of Object.entries(tables)) data.tables[name] = (await env.DB.prepare(sql).all()).results;
  const day = data.exported_at.slice(0, 10);
  return new Response(JSON.stringify(data, null, 1), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="vas-instalater-zaloha-${day}.json"`,
      "cache-control": "no-store"
    }
  });
});

route("GET", "settings", async ({ env, user }) => (canSeeMoney(user) ? json(await getSettings(env)) : fail(403, "Немає доступу")));
route("PATCH", "settings", async ({ env, user, request }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const b = await body(request);
  for (const k of SETTING_KEYS) if (k in b) {
    let v = k === "logo" ? "" : str(b[k], 300) || "";
    if (k === "iban") v = v.replace(/\s/g, "").toUpperCase();
    if (k === "logo") v = typeof b.logo === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo) && b.logo.length < 250000 ? b.logo : "";
    if (k === "brand") v = /^#[0-9a-fA-F]{6}$/.test(v) ? v : "";
    await env.DB.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)").bind(k, v).run();
  }
  return json(await getSettings(env));
});

// --- push ---
route("POST", "push/subscribe", async ({ env, user, request }) => {
  const b = await body(request);
  if (!b.endpoint || !/^https:\/\//.test(b.endpoint)) return fail(400, "Немає адреси підписки");
  await env.DB.prepare("INSERT OR REPLACE INTO push_subs(endpoint, user_id) VALUES (?, ?)").bind(String(b.endpoint), user.id).run();
  return json({ ok: true });
});
route("POST", "push/unsubscribe", async ({ env, request }) => {
  const b = await body(request);
  await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(String(b.endpoint || "")).run();
  return json({ ok: true });
});
route("POST", "push/test", async ({ env, user }) => json({ sent: await pushAll(env, [user.id]) }));

// What the service worker shows after a wake-up push
route("GET", "notify-latest", async ({ env, user }) => {
  const j = await env.DB.prepare(
    `SELECT j.id, j.title, j.address, j.worker_id, j.status, c.name AS client_name, (SELECT COUNT(*) FROM photos p WHERE p.job_id = j.id AND p.kind='client') AS photos
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.status = 'new' OR (j.worker_id = ? AND j.status = 'planned') ORDER BY (j.status = 'new') DESC, j.id DESC LIMIT 1`
  ).bind(user.id).first();
  if (!j) return json({ title: "Váš Instalatér", body: "Є оновлення", url: "/app/" });
  const isNew = j.status === "new";
  return json({
    title: isNew ? "Нова заявка з сайту" : "Вам передали виклик",
    body: [j.address, j.title, j.photos ? `${j.photos} фото` : ""].filter(Boolean).join(" · "),
    url: `/app/#/job/${j.id}`,
    tag: `job-${j.id}`
  });
});

// --- model lookup: Claude + web search finds the data sheet of a boiler / water heater / manifold ---
const SPEC_SCHEMA = {
  kotel: `{"name": string, "type": "plynový kondenzační" | "elektrokotel" | "tepelné čerpadlo" | "tuhá paliva" | "jiný", "power_min_kw": number|null, "power_max_kw": number|null, "dhw_power_kw": number|null, "max_flow_temp_c": number|null, "expansion_vessel_l": number|null, "pump_head_m": number|null, "builtin_tank_l": number|null, "connections": string|null, "price_czk": number|null, "notes": string|null, "sources": [{"title": string, "url": string}]}`,
  bojler: `{"name": string, "type": "elektrický" | "nepřímotopný" | "kombinovaný" | "plynový" | "jiný", "volume_l": number|null, "element_kw": number|null, "coil_kw": number|null, "coil_area_m2": number|null, "max_pressure_bar": number|null, "connections": string|null, "price_czk": number|null, "notes": string|null, "sources": [{"title": string, "url": string}]}`,
  radiator: `{"name": string, "type": string|null, "height_mm": number|null, "length_mm": number|null, "output_w_75_65_20": number|null, "exponent_n": number|null, "connection": string|null, "water_volume_l": number|null, "price_czk": number|null, "notes": string|null, "sources": [{"title": string, "url": string}]}`,
  cerpadlo: `{"name": string, "max_head_m": number|null, "max_flow_m3h": number|null, "power_w": number|null, "connections": string|null, "price_czk": number|null, "notes": string|null, "sources": [{"title": string, "url": string}]}`,
  tc: `{"name": string, "type": "vzduch-voda monoblok" | "vzduch-voda split" | "země-voda" | "voda-voda" | "jiný", "power_a7w35_kw": number|null, "power_a2w35_kw": number|null, "power_a7w55_kw": number|null, "cop_a7w35": number|null, "scop_35": number|null, "max_flow_temp_c": number|null, "min_flow_lh": number|null, "min_water_volume_l": number|null, "backup_heater_kw": number|null, "refrigerant": string|null, "noise_db": number|null, "price_czk": number|null, "notes": string|null, "sources": [{"title": string, "url": string}]}`,
  kolektor: `{"name": string, "use": "voda" | "ÚT" | "podlahové", "outlets": number|null, "inlet": string|null, "outlet": string|null, "flowmeters": boolean|null, "flowmeter_range_lmin": string|null, "max_temp_c": number|null, "max_pressure_bar": number|null, "price_czk": number|null, "notes": string|null, "sources": [{"title": string, "url": string}]}`
};
const SPEC_WHAT = { kotel: "kotle (zdroje tepla)", bojler: "zásobníku teplé vody (bojleru)", kolektor: "rozdělovače / kolektoru", radiator: "otopného tělesa (výkon dle EN 442 při 75/65/20 °C)", cerpadlo: "oběhového čerpadla nebo čerpadlové skupiny", tc: "tepelného čerpadla (výkon při A-7/W35, A2/W35 a A-7/W55 podle EN 14511)" };

route("POST", "lookup", async ({ env, request, user }) => {
  const b = await body(request);
  const kind = SPEC_SCHEMA[b.kind] ? b.kind : null;
  const q = str(b.query, 120);
  if (!kind || !q) return fail(400, "Вкажіть модель");
  const key = kind + ":" + q.toLowerCase().replace(/\s+/g, " ");
  if (!b.fresh) {
    const hit = await env.DB.prepare("SELECT data FROM specs WHERE key = ? AND created_at > datetime('now', '-90 days')").bind(key).first().catch(() => null);
    if (hit) return json({ ...JSON.parse(hit.data), cached: true });
  }
  if (!env.ANTHROPIC_API_KEY) return fail(501, "Пошук в інтернеті ще не підключений: потрібен ключ Anthropic (секрет ANTHROPIC_API_KEY у Cloudflare, див. README). Поки що впишіть дані вручну.");
  // Each search costs money: a stuck phone or a mistake can't run up the bill
  if (!(await allow(env.DB, `lookup:user:${user.id}`, 30, 3600))) return fail(429, "Забагато пошуків за годину. Спробуйте пізніше або впишіть дані вручну.");

  const prompt = `Najdi technické parametry ${SPEC_WHAT[kind]}: "${q}".
Hledej na webu, přednostně v technických listech a návodech výrobce, případně u českých prodejců.
Odpověz POUZE jedním JSON objektem podle tohoto schématu (bez dalšího textu):
${SPEC_SCHEMA[kind]}
Pravidla: čísla v uvedených jednotkách (kW, l, °C, bar, m), desetinná tečka. Co nenajdeš, dej null — nic neodhaduj.
"name" = přesný název modelu. Pokud existuje více variant, vyber tu, která nejlépe odpovídá zadání, a varianty zmiň v "notes" (česky, krátce).
"sources" = 1–4 stránky, ze kterých jsi čísla vzal.`;

  // ANTHROPIC_BASE_URL is only for the automatic tests (a local stand-in for the API)
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, timeout: 150_000 });
  const messages = [{ role: "user", content: prompt }];
  let resp = null, container = null;
  try {
    // A long search can pause (pause_turn): every paused part is sent back unchanged and the search continues
    for (let i = 0; i < 4; i++) {
      resp = await client.beta.messages.create({
        model: env.ANTHROPIC_MODEL || "claude-opus-5-5",
        // Thinking counts toward max_tokens, so leave room for it besides the JSON answer
        max_tokens: 16000,
        output_config: { effort: "medium" },
        // Dynamic filtering: only the relevant parts of the found pages are read, fewer tokens to pay for
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 5 }],
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages,
        ...(container ? { container } : {})
      });
      if (resp.container?.id) container = resp.container.id;
      if (resp.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: resp.content });
    }
  } catch (e) {
    console.log("lookup failed", e && e.status, e && e.message);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return fail(502, "Ключ Anthropic не підходить (ANTHROPIC_API_KEY): перевірте його в Cloudflare.");
    if (e instanceof Anthropic.RateLimitError) return fail(502, "Сервіс пошуку зараз перевантажений. Спробуйте за хвилину.");
    if (e instanceof Anthropic.BadRequestError) return fail(502, "Пошук відхилено: " + e.message + " (якщо йдеться про кредит — поповніть баланс на platform.claude.com → Billing).");
    if (e instanceof Anthropic.APIError) return fail(502, "Помилка пошуку: " + (e.message || e.status));
    throw e;
  }
  if (resp.stop_reason === "refusal") return fail(502, "Пошук не вдався для цієї моделі. Впишіть дані вручну.");
  let text = "";
  const cites = [];
  for (const c of resp.content || []) {
    if (c.type !== "text") continue;
    text += c.text;
    for (const x of c.citations || []) if (x.url) cites.push({ title: x.title || x.url, url: x.url });
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return fail(502, "Не вдалося знайти дані про цю модель");
  let data;
  try { data = JSON.parse(m[0]); } catch { return fail(502, "Не вдалося прочитати знайдені дані"); }
  const seen = new Set();
  data.sources = [...(Array.isArray(data.sources) ? data.sources : []), ...cites]
    .filter((x) => x && /^https?:\/\//.test(x.url || "") && !seen.has(x.url) && seen.add(x.url)).slice(0, 6);
  await env.DB.prepare("INSERT OR REPLACE INTO specs(key, kind, data, created_at) VALUES (?, ?, ?, datetime('now'))").bind(key, kind, JSON.stringify(data)).run().catch(() => {});
  return json(data);
});

// ---------- entry ----------
export async function onRequest(context) {
  const { request, env, params } = context;
  if (!env.DB) return fail(501, "База даних (D1) не підключена — див. README");
  const path = (params.path || []).join("/");
  const url = new URL(request.url);

  // Basic CSRF guard: writes must come from our own pages
  if (request.method !== "GET") {
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) return fail(403, "Чужий запит");
  }

  for (const r of routes) {
    if (r.method !== request.method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    const p = {};
    r.keys.forEach((k, i) => (p[k] = decodeURIComponent(m[i + 1])));
    let user = null;
    if (!r.public) {
      user = await currentUser(env, request);
      if (!user) return fail(401, "Потрібно увійти");
    }
    try {
      return await r.handler({ env, request, params: p, url, user, waitUntil: context.waitUntil });
    } catch (e) {
      console.log("API error", path, e && e.stack);
      return fail(500, "Помилка сервера: " + (e && e.message));
    }
  }
  return fail(404, "Невідомий запит");
}
