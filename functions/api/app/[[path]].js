// Cloudflare Pages Function: the app's whole API under /api/app/...
// Bindings (Cloudflare → Settings → Bindings): D1 "DB", R2 "PHOTOS".
// Secret OWNER_SETUP_CODE: needed once, to create the owner account (the first user).
// Push keys are generated automatically (shared/push.js); VAPID_PUBLIC / VAPID_PRIVATE may override them.
import { pushAll, vapidKeys } from "../../../shared/push.js";
import { renderPublicAct, renderProtocol } from "../../../shared/public-act.js";
import { cleanReport, renderCalcReport, renderCalcDrawings, REPORT_MAX } from "../../../shared/calc-report.js";
import { pragueNow, todayFree } from "../../../shared/booking.js";
import { clientIp, used, add, allow } from "../../../shared/ratelimit.js";
import { audit, shortWhen, kc } from "../../../shared/audit.js";
import { LEAD_SOURCES } from "../../../shared/lead-source.js";
import { cleanJpeg } from "../../../shared/jpeg-clean.js";
import { invalidateShowcase, isPublicPhoto } from "../../../shared/showcase.js";
import { renderDeposit, renderCredit } from "../../../shared/money-docs.js";
import { icoNorm, icoValid, dicNorm, dicValid } from "../../../shared/firm-id.js";
import Anthropic from "@anthropic-ai/sdk";

const DAY = 86400000;
const SESSION_DAYS = 60;
const TRASH_DAYS = 30;     // видалена заявка стільки днів лежить у кошику
const JOB_MINUTES = 120;   // скільки зазвичай триває виклик: ближчі виклики одного майстра — накладка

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
    `SELECT u.id, u.name, u.phone, u.email, u.role, u.color, u.lang FROM sessions s JOIN users u ON u.id = s.user_id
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

// Where the client came from (the app's list; the website form fills it by itself)
const LEAD_UA = { web: "сайт (напряму)", google: "Google: пошук і Мапи", google_ads: "реклама Google", meta: "Facebook / Instagram", seznam: "Seznam / Firmy.cz",
  referral: "рекомендація", repeat: "постійний клієнт", offline: "авто, листівка, вивіска", other: "інше" };
const leadSrc = (v) => (LEAD_SOURCES.includes(v) ? v : null);

// Money on one job: the invoice, what dobropisy took off, what came in (paid záloha, the final payment) and what
// went back. owed > 0 — the client still owes it; owed < 0 — we owe the client a refund.
function balanceOf(j, credits = 0, refunded = 0) {
  const total = (j.work_total || 0) + (j.mat_total || 0);
  const deposit = j.deposit_paid_at ? j.deposit || 0 : 0;
  const final = j.status === "paid" ? (j.paid_amount ?? total) : 0;
  const owed = total - credits - deposit - final + refunded;
  return { total, credits, deposit, final, refunded, owed, due: Math.max(0, owed), refund: Math.max(0, -owed) };
}
// The same in SQL lists: sums of the job's dobropisy and refunds
const CREDIT_COLS = `(SELECT COALESCE(SUM(cn.amount), 0) FROM credit_notes cn WHERE cn.job_id = j.id) AS credited,
  (SELECT COALESCE(SUM(cn.refund_amount), 0) FROM credit_notes cn WHERE cn.job_id = j.id) AS refunded`;
async function creditSums(env, jobId) {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s, COALESCE(SUM(refund_amount), 0) AS r FROM credit_notes WHERE job_id = ?").bind(jobId).first();
  return { s: r ? r.s : 0, r: r ? r.r : 0 };
}
// Numbers of zálohy (ZF2026001) and dobropisy (DB2026001): each its own series, from 1 every year. One atomic step.
async function nextDocNo(env, key, prefix) {
  const year = pragueNow().date.slice(0, 4);
  const r = await env.DB.prepare("INSERT INTO settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING value")
    .bind(`${key}_${year}`).first();
  return `${prefix}${year}${String(r.value).padStart(3, "0")}`;
}
const PAY_METHODS = ["qr", "cash", "card", "transfer"];
const STATUS_UA = { new: "Нова", planned: "Заплановано", done: "Виконано", paid: "Оплачено", cancel: "Скасовано" };
const PAY_METHOD_UA = { qr: "QR", cash: "готівкою", card: "карткою", transfer: "переказом" };
const jobName = (j) => `№${j.id} «${j.title || "Виклик"}»`;
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "—";
const isMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s || "");
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const minutesOf = (s) => { const m = String(s || "").match(/T(\d{2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
// Prague calendar date of a moment ("2026-12-05T23:30:00Z" → "2026-12-06")
const pragueDay = (iso) => { const d = new Date(String(iso).replace(" ", "T") + (/Z|[+-]\d\d:?\d\d$/.test(iso) ? "" : "Z")); return isNaN(d) ? "" : pragueNow(d).date; };
async function teamNames(env) {
  const { results } = await env.DB.prepare("SELECT id, name FROM users").all();
  return new Map(results.map((u) => [u.id, u.name]));
}

// Warnings when a job is planned: the same person already has a job close to that time, or is off that day
async function planWarnings(env, jobId, workerId, startAt) {
  if (!workerId || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(startAt || "")) return [];
  const date = startAt.slice(0, 10), t = minutesOf(startAt);
  const w = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(workerId).first();
  const who = w ? firstName(w.name) : "Майстер";
  const out = [];
  const { results } = await env.DB.prepare(
    "SELECT id, title, start_at FROM jobs WHERE worker_id = ? AND id != ? AND deleted_at IS NULL AND status != 'cancel' AND substr(start_at, 1, 10) = ? ORDER BY start_at"
  ).bind(workerId, jobId || 0, date).all();
  for (const o of results) {
    const ot = minutesOf(o.start_at);
    if (ot != null && Math.abs(ot - t) < JOB_MINUTES) out.push(`${who}: уже є виклик о ${o.start_at.slice(11, 16)} — ${o.title || "Виклик"} (№${o.id})`);
  }
  const off = await env.DB.prepare("SELECT note FROM absences WHERE user_id = ? AND date_from <= ? AND date_to >= ?").bind(workerId, date, date).first();
  if (off) out.push(`${who}: цього дня не працює${off.note ? ` (${off.note})` : ""}`);
  return out;
}

// Deleted jobs stay in the trash for TRASH_DAYS days; after that they and their photos go for good
async function purgeTrash(env, onlyId) {
  const { results } = onlyId
    ? await env.DB.prepare("SELECT id FROM jobs WHERE id = ? AND deleted_at IS NOT NULL").bind(onlyId).all()
    : await env.DB.prepare("SELECT id FROM jobs WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', ?)").bind(`-${TRASH_DAYS} days`).all();
  for (const { id } of results) {
    const photos = (await env.DB.prepare("SELECT r2_key FROM photos WHERE job_id = ?").bind(id).all()).results;
    if (env.PHOTOS) for (const p of photos) await env.PHOTOS.delete(p.r2_key);
    await env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(id).run();
  }
  return results.length;
}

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
    stock_id: it.stock_id ? int(it.stock_id) : null,
    // норма часу на одиницю (год) — з шаблонів і розрахунку; за нею калібрується коефіцієнт
    norm_h: it.kind !== "mat" && Number(it.norm_h) > 0 ? Math.min(200, Math.round(Number(it.norm_h) * 1000) / 1000) : undefined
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

  if (invite) {
    await env.DB.prepare("UPDATE invites SET used_by = ? WHERE token = ?").bind(user.id, invite.token).run();
    await audit(env.DB, { id: user.id, name }, "team.join", "team", user.id, `Приєднався до команди за запрошенням (${{ partner: "партнер", master: "майстер" }[role] || role})`);
  }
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
  await audit(env.DB, user, "team.password", "team", user.id, "Змінив свій пароль");
  return json({ ok: true });
});

// --- me / dashboard ---
route("GET", "me", async ({ env, user }) => {
  const settings = await getSettings(env);
  const { results: team } = await env.DB.prepare("SELECT id, name, role, color FROM users ORDER BY id").all();
  const { logo, ...lite } = settings;
  return json({ user, team, settings: canSeeMoney(user) ? lite : { firm: settings.firm, tech_cert: settings.tech_cert, review_link: settings.review_link || "", owner_name: settings.owner_name || "",
    hour_rate: settings.hour_rate || "", norm_k: settings.norm_k || "", norms: settings.norms || "", energy: settings.energy || "" }, vapid: (await vapidKeys(env).catch(() => null))?.pub || null });
});

// the person's own language of the app (Ще → Налаштування → Мова програми)
route("PATCH", "me", async ({ env, user, request }) => {
  const b = await body(request);
  if (!["uk", "cs"].includes(b.lang)) return fail(400, "Невідома мова");
  await env.DB.prepare("UPDATE users SET lang = ? WHERE id = ?").bind(b.lang, user.id).run();
  return json({ ok: true, lang: b.lang });
});

function jobVisibility(user, alias = "j") {
  return user.role === "master" ? ` AND (${alias}.worker_id = ${user.id} OR ${alias}.status = 'new')` : "";
}

const JOB_LIST = `SELECT j.id, j.status, j.title, j.address, j.start_at, j.worker_id, j.urgent, j.source,
  j.onway_at, j.eta, j.arrived_at, j.quote_accepted_at,
  j.work_total + j.mat_total AS total, c.id AS client_id, c.name AS client_name, c.phone AS client_phone,
  (SELECT COUNT(*) FROM photos p WHERE p.job_id = j.id AND p.kind = 'client') AS client_photos
  FROM jobs j LEFT JOIN clients c ON c.id = j.client_id WHERE j.deleted_at IS NULL`;

// Finished, unpaid jobs: the invoice is due done_at + due_days (setting, 14 by default)
async function dueDays(env) {
  const v = Number((await env.DB.prepare("SELECT value FROM settings WHERE key = 'due_days'").first())?.value);
  return Number.isFinite(v) && v >= 0 && v <= 120 ? Math.round(v) : 14;
}
const addDaysIso = (day, n) => { const d = new Date(day.slice(0, 10) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Where everybody is today: on the way, on site, next job, free or off (for the owner's home screen)
async function teamNow(env, day) {
  const users = (await env.DB.prepare("SELECT id, name, color, field FROM users ORDER BY id").all()).results;
  const jobs = (await env.DB.prepare(
    `SELECT j.id, j.title, j.address, j.start_at, j.worker_id, j.status, j.onway_at, j.eta, j.arrived_at FROM jobs j
     WHERE j.deleted_at IS NULL AND j.status IN ('planned', 'done', 'paid') AND substr(j.start_at, 1, 10) = ? ORDER BY j.start_at`
  ).bind(day).all()).results;
  const off = (await env.DB.prepare("SELECT user_id, note FROM absences WHERE date_from <= ? AND date_to >= ?").bind(day, day).all()).results;
  const nowMin = pragueNow().minutes;
  return users.map((u) => {
    const mine = jobs.filter((j) => j.worker_id === u.id);
    const open = mine.filter((j) => j.status === "planned");
    const at = open.find((j) => j.arrived_at), way = open.find((j) => j.onway_at && !j.arrived_at);
    const next = open.find((j) => !j.arrived_at && !j.onway_at && (minutesOf(j.start_at) ?? 0) + 60 >= nowMin) || open.find((j) => !j.arrived_at && !j.onway_at);
    const a = off.find((x) => x.user_id === u.id);
    const pick = (j) => j && { id: j.id, title: j.title, address: j.address, start_at: j.start_at, eta: j.eta, onway_at: j.onway_at, arrived_at: j.arrived_at };
    const state = at ? "onsite" : way ? "onway" : a && !open.length ? "off" : next ? "next" : "free";
    return { id: u.id, name: u.name, color: u.color, field: u.field, state, job: pick(at || way || next), done: mine.length - open.length, left: open.length, off_note: a ? a.note || "" : null };
  }).filter((u) => u.field || u.job || u.done);
}

// Cash taken from clients (final payments and zálohy) that is not with the owner yet; userId = one person's
async function cashOnHand(env, userId) {
  const who = userId ? " AND paid_by = ?" : "", whoD = userId ? " AND deposit_paid_by = ?" : "";
  const a = await env.DB.prepare(`SELECT COALESCE(SUM(COALESCE(paid_amount, work_total + mat_total)), 0) AS s, COUNT(*) AS n FROM jobs WHERE deleted_at IS NULL AND status = 'paid' AND paid_method = 'cash' AND cash_handed_at IS NULL${who}`).bind(...(userId ? [userId] : [])).first();
  const d = await env.DB.prepare(`SELECT COALESCE(SUM(deposit), 0) AS s, COUNT(*) AS n FROM jobs WHERE deleted_at IS NULL AND deposit_paid_at IS NOT NULL AND deposit_method = 'cash' AND deposit_cash_handed_at IS NULL${whoD}`).bind(...(userId ? [userId] : [])).first();
  return { s: a.s + d.s, n: a.n + d.n };
}

route("GET", "dashboard", async ({ env, user, url }) => {
  const day = isDate(url.searchParams.get("date")) ? url.searchParams.get("date") : pragueNow().date;
  const vis = jobVisibility(user);
  const today = (await env.DB.prepare(`${JOB_LIST} AND substr(j.start_at, 1, 10) = ? AND j.status != 'cancel'${vis} ORDER BY j.start_at`).bind(day).all()).results;
  const fresh = (await env.DB.prepare(`${JOB_LIST} AND j.status = 'new' ORDER BY j.id DESC LIMIT 20`).all()).results;
  const low = (await env.DB.prepare("SELECT id, name, qty, min_qty, unit FROM stock WHERE qty <= min_qty ORDER BY name LIMIT 10").all()).results;
  const due = (await env.DB.prepare("SELECT COUNT(*) AS n FROM equipment WHERE next_service IS NOT NULL AND next_service <= date('now', '+30 days') AND (reminded_at IS NULL OR reminded_at < date('now', '-60 days'))").first()).n;
  const reviews = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs j WHERE j.deleted_at IS NULL AND j.status = 'paid' AND j.review_asked_at IS NULL AND j.paid_at >= datetime('now', '-30 days')${vis}`).first()).n;
  const tf = await env.DB.prepare("SELECT value FROM settings WHERE key = 'today_free'").first();
  const cashMine = await cashOnHand(env, user.id);
  const off = (await env.DB.prepare("SELECT a.user_id, u.name, a.note FROM absences a JOIN users u ON u.id = a.user_id WHERE a.date_from <= ? AND a.date_to >= ?").bind(day, day).all()).results;
  const out = { today, fresh, low, due, reviews, today_free: todayFree({ today_free: tf && tf.value }), cash_mine: cashMine.s, cash_mine_jobs: cashMine.n, off };
  if (canSeeMoney(user)) {
    out.team_now = await teamNow(env, day);
    out.cash_total = (await cashOnHand(env)).s;
    const dd = await dueDays(env), today0 = pragueNow().date;
    const unpaid = (await env.DB.prepare(`SELECT j.*, ${CREDIT_COLS} FROM jobs j WHERE j.deleted_at IS NULL AND j.status = 'done' AND j.work_total + j.mat_total > 0`).all()).results
      .map((j) => ({ done_at: j.done_at, total: balanceOf(j, j.credited, j.refunded).due })).filter((j) => j.total > 0);
    const late = unpaid.filter((j) => addDaysIso(j.done_at || today0, dd) < today0);
    out.debt = { count: unpaid.length, sum: unpaid.reduce((s, j) => s + j.total, 0), late: late.length, late_sum: late.reduce((s, j) => s + j.total, 0) };
    // For the website: what clients consented to and nobody has looked at yet
    out.showcase_new = (await env.DB.prepare("SELECT COUNT(*) AS n FROM showcase s JOIN jobs j ON j.id = s.job_id WHERE j.deleted_at IS NULL AND s.status = 'new' AND s.consent_at IS NOT NULL").first()).n;
    // Estimates the clients confirmed online in the last 2 days (the job is still to be done)
    out.quotes = (await env.DB.prepare(
      `SELECT j.id, j.title, j.start_at, j.quote_accepted_at, j.quote_accepted_total, c.name AS client_name FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
       WHERE j.deleted_at IS NULL AND j.quote_accepted_at >= datetime('now', '-2 days') AND j.status IN ('new', 'planned') ORDER BY j.quote_accepted_at DESC LIMIT 5`
    ).all()).results;
  }
  return json(out);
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
// kind: water / heat — pressure test; balance — hydraulic balancing of radiator valves (rows = one radiator each)
// and of the floor heating loops (loops = one outlet of a floor manifold each: its flow in l/min on the flow meter);
// zatop — the functional heating of a floor heating (days = the supply temperature planned and measured, day by day)
const PROTO_KEYS = ["kind", "date", "system", "material", "parts", "medium", "p_work", "p_test", "t_water", "t_air", "steps", "result", "note", "tech", "tech_cert", "sign_tech", "sign_client", "client_name", "leak",
  "source", "valve", "dp_valve", "pump", "t_flow", "t_return", "p_fill", "vent", "rows", "loops", "calc_id",
  "screed", "screed_date", "start_date", "p_pour", "t_max", "days"];
function cleanProtocols(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((p) => {
    const o = {};
    for (const k of PROTO_KEYS) {
      if (!(k in (p || {}))) continue;
      if (k === "rows") o.rows = (Array.isArray(p.rows) ? p.rows : []).slice(0, 60).map((r) => ({ room: str(r && r.room, 60), q: num(r && r.q), dp: num(r && r.dp), kv: num(r && r.kv), calc: str(r && r.calc, 8), set: str(r && r.set, 8) }));
      else if (k === "loops") o.loops = (Array.isArray(p.loops) ? p.loops : []).slice(0, 60).map((r) => ({ room: str(r && r.room, 80), len: num(r && r.len), dp: num(r && r.dp), kv: num(r && r.kv), calc: str(r && r.calc, 8), set: str(r && r.set, 8) }));
      else if (k === "days") o.days = (Array.isArray(p.days) ? p.days : []).slice(0, 40).map((d, i) => ({ day: i + 1, plan: num(d && d.plan), real: num(d && d.real), note: str(d && d.note, 60) }));
      else if (k === "steps") o.steps = (Array.isArray(p.steps) ? p.steps : []).slice(0, 6).map((s) => ({ name: str(s && s.name, 60), p_start: num(s && s.p_start), p_end: num(s && s.p_end), min: num(s && s.min), max_drop: num(s && s.max_drop) }));
      else if (k.startsWith("sign_")) o[k] = typeof p[k] === "string" && /^data:image\/(png|jpeg);base64,/.test(p[k]) && p[k].length < 120000 ? p[k] : "";
      else o[k] = str(p[k], k === "note" ? 600 : 120);
    }
    o.id = str(p && p.id, 24) || Math.random().toString(36).slice(2, 10);
    return o;
  });
}
// "" stays empty (null), not 0: an unfilled end pressure must not read as a drop to 0 bar
// An offer in 2–3 variants: each its own estimate; the client picks one on the public page
function cleanVariants(list) {
  return (Array.isArray(list) ? list : []).slice(0, 10).map((v) => ({ v: v || {}, items: cleanItems(v && v.items) })).filter((x) => x.items.length).slice(0, 3).map(({ v, items }, i) => {
    const t = totals(items);
    return { id: str(v.id, 12) || Math.random().toString(36).slice(2, 10), name: str(v.name, 60) || `Varianta ${"ABC"[i]}`, note: str(v.note, 400) || "", items, work_total: t.work, mat_total: t.mat };
  });
}
function num(v) { const t = String(v ?? "").trim(); if (!t) return null; const n = Number(t.replace(",", ".")); return Number.isFinite(n) ? n : null; }
function cleanTime(list) {
  return (Array.isArray(list) ? list : []).slice(0, 200).map((x) => ({ start: str(x && x.start, 25), end: str(x && x.end, 25) || null, who: int(x && x.who) || null })).filter((x) => x.start);
}
function cleanCosts(list) {
  return (Array.isArray(list) ? list : []).slice(0, 200).map((x) => ({ kind: ["fuel", "parking", "mat", "tool", "other"].includes(x && x.kind) ? x.kind : "other", name: str(x && x.name, 80), amount: Math.max(0, Math.round(num(x && x.amount) || 0)), date: str(x && x.date, 10) })).filter((x) => x.amount > 0);
}

// A deleted job (in the trash) is only shown to the owner / partner, read-only, so it can be restored
async function loadJob(env, user, id, { withDeleted = false } = {}) {
  const trash = withDeleted && canSeeMoney(user) ? "" : " AND j.deleted_at IS NULL";
  const job = await env.DB.prepare(`SELECT j.* FROM jobs j WHERE j.id = ?${trash}${jobVisibility(user)}`).bind(id).first();
  if (!job) return null;
  job.items = JSON.parse(job.items || "[]");
  for (const k of ["protocols", "time_log", "costs", "variants"]) job[k] = JSON.parse(job[k] || "[]");
  job.client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  job.photos = (await env.DB.prepare("SELECT id, kind, content_type FROM photos WHERE job_id = ? ORDER BY id").bind(id).all()).results;
  job.credits = (await env.DB.prepare("SELECT * FROM credit_notes WHERE job_id = ? ORDER BY id").bind(id).all()).results;
  job.showcase = (await env.DB.prepare("SELECT * FROM showcase WHERE job_id = ? ORDER BY kind").bind(id).all()).results;
  job.lead_info = job.lead_info ? JSON.parse(job.lead_info) : null;
  job.money = balanceOf(job, job.credits.reduce((t, c) => t + c.amount, 0), job.credits.reduce((t, c) => t + (c.refund_amount || 0), 0));
  return job;
}

route("GET", "jobs/:id", async ({ env, user, params }) => {
  const job = await loadJob(env, user, params.id, { withDeleted: true });
  if (!job) return fail(404, "Заявку не знайдено");
  if (job.deleted_by) job.deleted_by_name = (await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(job.deleted_by).first())?.name || null;
  if (job.paid_by) job.paid_by_name = (await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(job.paid_by).first())?.name || null;
  if (job.deposit_paid_by) job.deposit_paid_by_name = (await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(job.deposit_paid_by).first())?.name || null;
  return json(job);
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
  const workerId = int(b.worker_id) || (user.role === "master" ? user.id : null);
  const startAt = str(b.start_at, 16);
  const job = await env.DB.prepare(
    `INSERT INTO jobs(client_id, source, status, title, description, address, start_at, worker_id, urgent, voice_note, lead_src)
     VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, title`
  ).bind(clientId, status, str(b.title, 120) || "Виклик", str(b.description, 2000), str(b.address, 200),
    startAt, workerId, b.urgent ? 1 : 0, str(b.voice_note, 2000), leadSrc(b.lead_src)).first();
  const client = clientId ? await env.DB.prepare("SELECT name FROM clients WHERE id = ?").bind(clientId).first() : null;
  const names = await teamNames(env);
  await audit(env.DB, user, "job.create", "job", job.id, `Створив заявку ${jobName(job)}${client ? ` для ${client.name}` : ""}` +
    (startAt ? `, на ${shortWhen(startAt)}` : "") + (workerId ? `, їде ${names.get(workerId) || "—"}` : "") + (leadSrc(b.lead_src) ? `, звідки: ${LEAD_UA[b.lead_src]}` : ""));
  // Notify the colleague the job was given to
  if (workerId && workerId !== user.id) { try { await pushAll(env, [workerId]); } catch {} }
  return json({ id: job.id, warnings: await planWarnings(env, job.id, workerId, startAt) });
});

// What changed in a job, in words, for the change log
function jobChanges(before, after, names) {
  const out = [];
  const who = (id) => (id ? names.get(id) || `№${id}` : "—");
  const mins = (tl) => Math.round(tl.reduce((s, x) => s + (x.start && x.end ? Math.max(0, (Date.parse(x.end) - Date.parse(x.start)) / 60000) : 0), 0));
  const hm = (m) => `${Math.floor(m / 60)} год ${String(m % 60).padStart(2, "0")} хв`;
  if ("title" in after && (after.title || "") !== (before.title || "")) out.push(`назва: «${before.title || ""}» → «${after.title || ""}»`);
  if ("address" in after && (after.address || "") !== (before.address || "")) out.push(`адреса: ${before.address || "—"} → ${after.address || "—"}`);
  if ("description" in after && (after.description || "") !== (before.description || "")) out.push("змінено опис");
  if ("start_at" in after && (after.start_at || "") !== (before.start_at || "")) out.push(`час: ${before.start_at ? shortWhen(before.start_at) : "—"} → ${after.start_at ? shortWhen(after.start_at) : "—"}`);
  if ("worker_id" in after && (after.worker_id || null) !== (before.worker_id || null)) out.push(`майстер: ${who(before.worker_id)} → ${who(after.worker_id)}`);
  if ("status" in after && after.status !== before.status) out.push(`статус: ${STATUS_UA[before.status] || before.status} → ${STATUS_UA[after.status] || after.status}`);
  if ("urgent" in after && !!after.urgent !== !!before.urgent) out.push(after.urgent ? "позначено «терміново»" : "знято «терміново»");
  if ("client_id" in after && (after.client_id || null) !== (before.client_id || null)) out.push("змінено клієнта");
  if ("lead_src" in after && (after.lead_src || null) !== (before.lead_src || null)) out.push(`звідки клієнт: ${LEAD_UA[before.lead_src] || "—"} → ${LEAD_UA[after.lead_src] || "—"}`);
  if ("work_total" in after) {
    const a = before.work_total + before.mat_total, z = after.work_total + after.mat_total;
    if (a !== z) out.push(`кошторис: ${kc(a)} → ${kc(z)}`);
    else if (JSON.stringify(before.items) !== JSON.stringify(after.items)) out.push("кошторис змінено (сума та сама)");
  }
  if ("costs" in after) {
    const s = (l) => l.reduce((t, c) => t + (c.amount || 0), 0);
    if (s(before.costs) !== s(after.costs)) out.push(`витрати по заявці: ${kc(s(before.costs))} → ${kc(s(after.costs))}`);
  }
  if ("time_log" in after && mins(before.time_log) !== mins(after.time_log)) out.push(`час на обʼєкті: ${hm(mins(before.time_log))} → ${hm(mins(after.time_log))}`);
  if ("protocols" in after && JSON.stringify(before.protocols) !== JSON.stringify(after.protocols)) out.push("протоколи змінено");
  if ("variants" in after && JSON.stringify(before.variants) !== JSON.stringify(after.variants)) out.push(after.variants.length ? `варіанти пропозиції: ${after.variants.map((v) => `${v.name} ${kc(v.work_total + v.mat_total)}`).join(", ")}` : "варіанти пропозиції прибрано");
  return out;
}

route("PATCH", "jobs/:id", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const b = await body(request);
  const set = [], args = [], after = {};
  const put = (col, val) => { set.push(`${col} = ?`); args.push(val); after[col] = val; };
  if ("title" in b) put("title", str(b.title, 120));
  if ("description" in b) put("description", str(b.description, 2000));
  if ("address" in b) put("address", str(b.address, 200));
  if ("note" in b) put("note", str(b.note, 1000));
  if ("voice_note" in b) put("voice_note", str(b.voice_note, 2000));
  if ("urgent" in b) put("urgent", b.urgent ? 1 : 0);
  if ("worker_id" in b) put("worker_id", int(b.worker_id));
  const validStatus = ["new", "planned", "done", "paid", "cancel"].includes(b.status);
  if ("start_at" in b) {
    put("start_at", str(b.start_at, 16));
    if (b.start_at && job.status === "new" && !validStatus) put("status", "planned");
  }
  if (validStatus) put("status", b.status);
  if ("items" in b) {
    const items = cleanItems(b.items);
    const t = totals(items);
    put("items", JSON.stringify(items)); put("work_total", t.work); put("mat_total", t.mat);
    after.items = items; after.mat_total = t.mat;
  }
  if ("client_id" in b) put("client_id", int(b.client_id));
  if ("lead_src" in b) put("lead_src", leadSrc(b.lead_src));
  if ("protocols" in b) { const v = cleanProtocols(b.protocols); put("protocols", JSON.stringify(v)); after.protocols = v; }
  if ("variants" in b) { const v = cleanVariants(b.variants); put("variants", JSON.stringify(v)); after.variants = v; }
  if ("time_log" in b) { const v = cleanTime(b.time_log); put("time_log", JSON.stringify(v)); after.time_log = v; }
  if ("costs" in b) { const v = cleanCosts(b.costs); put("costs", JSON.stringify(v)); after.costs = v; }
  if (!set.length) return json({ ok: true, warnings: [] });
  try {
    await env.DB.prepare(`UPDATE jobs SET ${set.join(", ")} WHERE id = ?`).bind(...args, job.id).run();
  } catch (e) {
    if (/no such column/i.test(String(e && e.message))) return fail(500, "Оновіть базу: виконайте migrations/0003_protocols_time.sql (README, крок 2)");
    throw e;
  }

  const changes = jobChanges(job, after, await teamNames(env));
  if (changes.length) await audit(env.DB, user, "job.update", "job", job.id, `${jobName({ ...job, ...after })}: ${changes.join("; ")}`);

  // Tell the colleague when a job was handed to them
  if ("worker_id" in b && int(b.worker_id) && int(b.worker_id) !== user.id && int(b.worker_id) !== job.worker_id) {
    try { await pushAll(env, [int(b.worker_id)]); } catch {}
  }
  const planned = "start_at" in after || "worker_id" in after;
  const warnings = planned ? await planWarnings(env, job.id, "worker_id" in after ? after.worker_id : job.worker_id, "start_at" in after ? after.start_at : job.start_at) : [];
  return json({ ok: true, warnings });
});

// Delete = into the trash for 30 days (owner / partner). ?forever=1 empties it right away.
route("DELETE", "jobs/:id", async ({ env, user, params, url }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const job = await env.DB.prepare("SELECT id, title, deleted_at FROM jobs WHERE id = ?").bind(params.id).first();
  if (!job) return fail(404, "Заявку не знайдено");
  if (url.searchParams.get("forever") === "1") {
    if (!job.deleted_at) return fail(400, "Спершу перенесіть заявку в кошик");
    await purgeTrash(env, job.id);
    await audit(env.DB, user, "job.purge", "job", job.id, `Остаточно видалив ${jobName(job)} з кошика`);
    return json({ ok: true });
  }
  if (!job.deleted_at) {
    await env.DB.prepare("UPDATE jobs SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?").bind(user.id, job.id).run();
    await audit(env.DB, user, "job.delete", "job", job.id, `Видалив ${jobName(job)} (у кошику ${TRASH_DAYS} днів)`);
    invalidateShowcase();
  }
  await purgeTrash(env);
  return json({ ok: true });
});

route("POST", "jobs/:id/restore", async ({ env, user, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const job = await env.DB.prepare("SELECT id, title FROM jobs WHERE id = ? AND deleted_at IS NOT NULL").bind(params.id).first();
  if (!job) return fail(404, "У кошику такої заявки немає");
  await env.DB.prepare("UPDATE jobs SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(job.id).run();
  invalidateShowcase();
  await audit(env.DB, user, "job.restore", "job", job.id, `Відновив ${jobName(job)} з кошика`);
  return json({ ok: true });
});

route("GET", "trash", async ({ env, user }) => {
  if (!canSeeMoney(user)) return fail(403, "Кошик бачить лише власник");
  await purgeTrash(env);
  const { results } = await env.DB.prepare(
    `SELECT j.id, j.title, j.status, j.start_at, j.deleted_at, j.work_total + j.mat_total AS total, j.invoice_no,
       c.name AS client_name, u.name AS deleted_by_name, datetime(j.deleted_at, '+${TRASH_DAYS} days') AS purge_at
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id LEFT JOIN users u ON u.id = j.deleted_by
     WHERE j.deleted_at IS NOT NULL ORDER BY j.deleted_at DESC`
  ).all();
  return json(results);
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
  // A running work timer stops when the job is finished
  const now = new Date().toISOString();
  const open = job.time_log.some((x) => !x.end);
  const tl = open ? job.time_log.map((x) => (x.end ? x : { ...x, end: now })) : null;
  await env.DB.prepare(
    `UPDATE jobs SET status = CASE WHEN status = 'paid' THEN 'paid' ELSE 'done' END, done_at = COALESCE(done_at, datetime('now')),
     invoice_no = ?, public_token = ?${tl ? ", time_log = ?" : ""} WHERE id = ?`
  ).bind(...[invoice, pub, ...(tl ? [JSON.stringify(tl)] : []), job.id]).run();
  if (!job.invoice_no) await audit(env.DB, user, "job.finish", "job", job.id, `Завершив ${jobName(job)}: рахунок ${invoice} на ${kc(job.work_total + job.mat_total)}`);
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

// Paid. Cash stays "on hand" with whoever took it until the owner accepts it (Каса);
// cash taken by the owner is already with the owner.
route("POST", "jobs/:id/paid", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const b = await body(request);
  if (b.undo) {
    if (job.status !== "paid") return json({ ok: true });
    if (job.paid_method === "cash" && job.cash_handed_at && !canSeeMoney(user)) return fail(403, "Готівку вже здано власнику — скасувати оплату може лише він");
    const was = job.paid_amount ?? job.money.total;
    await env.DB.prepare("UPDATE jobs SET status = 'done', paid_method = NULL, paid_at = NULL, paid_by = NULL, paid_amount = NULL, cash_handed_at = NULL, cash_handed_to = NULL WHERE id = ?").bind(job.id).run();
    await audit(env.DB, user, "job.unpaid", "job", job.id, `Скасував позначку оплати ${jobName(job)} (${kc(was)} ${PAY_METHOD_UA[job.paid_method] || ""})`.replace(" )", ")"));
  } else {
    const m = PAY_METHODS.includes(b.method) ? b.method : "cash";
    const selfHeld = m === "cash" && user.role === "owner";
    // What the client pays now: the invoice minus a paid záloha and dobropisy (marked again: the same sum, another way)
    const amount = job.status === "paid" ? (job.paid_amount ?? job.money.total) : job.money.due;
    await env.DB.prepare(
      `UPDATE jobs SET status = 'paid', paid_method = ?, paid_at = datetime('now'), paid_by = ?, paid_amount = ?,
       cash_handed_at = ${selfHeld ? "datetime('now')" : "NULL"}, cash_handed_to = ? WHERE id = ?`
    ).bind(m, user.id, amount, selfHeld ? user.id : null, job.id).run();
    const less = job.money.deposit || job.money.credits ? ` (фактура ${kc(job.money.total)}${job.money.deposit ? `, мінус záloha ${kc(job.money.deposit)}` : ""}${job.money.credits ? `, мінус dobropis ${kc(job.money.credits)}` : ""})` : "";
    await audit(env.DB, user, "job.paid", "job", job.id, `Оплата ${jobName(job)}: ${kc(amount)} ${PAY_METHOD_UA[m]}${less}` + (m === "cash" && !selfHeld ? " — готівка в нього, поки не здасть" : ""));
  }
  return json({ ok: true });
});

// --- záloha: an advance payment before the work (material, a bigger job). One per job, its own numbering. ---
// Changing or cancelling is possible until it is paid; the final invoice deducts a paid záloha.
route("POST", "jobs/:id/deposit", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  if (job.deposit_paid_at) return fail(409, "Záloha вже оплачена — спершу скасуйте позначку оплати");
  if (["paid", "cancel"].includes(job.status)) return fail(409, job.status === "paid" ? "Заявка вже оплачена" : "Заявку скасовано");
  const b = await body(request);
  const amount = int(b.amount) || 0;
  if (amount <= 0) {
    if (!job.deposit) return json({ ok: true });
    await env.DB.prepare("UPDATE jobs SET deposit = 0, deposit_due = NULL WHERE id = ?").bind(job.id).run();
    await audit(env.DB, user, "job.deposit", "job", job.id, `Скасував zálohu ${job.deposit_no || ""} на ${kc(job.deposit)} (${jobName(job)})`.replace("  ", " "));
    return json({ ok: true, deposit: 0 });
  }
  if (amount > 10000000) return fail(400, "Завелика сума");
  if (job.money.total > 0 && amount > job.money.total) return fail(400, `Záloha більша за кошторис (${kc(job.money.total)})`);
  const due = isDate(b.due) ? b.due : addDaysIso(pragueNow().date, 7);
  const no = job.deposit_no || (await nextDocNo(env, "zal_seq", "ZF"));
  const pub = job.public_token || token(16);
  await env.DB.prepare("UPDATE jobs SET deposit = ?, deposit_no = ?, deposit_at = COALESCE(deposit_at, datetime('now')), deposit_due = ?, public_token = ? WHERE id = ?")
    .bind(amount, no, due, pub, job.id).run();
  await audit(env.DB, user, "job.deposit", "job", job.id, `${job.deposit ? "Змінив" : "Виставив"} zálohovou fakturu ${no} на ${kc(amount)}, оплатити до ${shortWhen(due)} (${jobName(job)})`);
  return json({ ok: true, deposit: amount, deposit_no: no, deposit_due: due, public_token: pub });
});

// Záloha paid (QR / cash / card / transfer); cash stays with whoever took it until the owner accepts it (Каса)
route("POST", "jobs/:id/deposit/paid", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  if (!(job.deposit > 0)) return fail(400, "Спершу виставте zálohu");
  const b = await body(request);
  if (b.undo) {
    if (!job.deposit_paid_at) return json({ ok: true });
    if (job.status === "paid") return fail(409, "Фактуру вже оплачено — спершу скасуйте її оплату");
    if (job.deposit_method === "cash" && job.deposit_cash_handed_at && !canSeeMoney(user)) return fail(403, "Готівку вже здано власнику — скасувати оплату може лише він");
    await env.DB.prepare("UPDATE jobs SET deposit_paid_at = NULL, deposit_method = NULL, deposit_paid_by = NULL, deposit_cash_handed_at = NULL, deposit_cash_handed_to = NULL WHERE id = ?").bind(job.id).run();
    await audit(env.DB, user, "job.deposit_unpaid", "job", job.id, `Скасував позначку оплати zálohy ${job.deposit_no} (${kc(job.deposit)}, ${jobName(job)})`);
    return json({ ok: true });
  }
  if (job.deposit_paid_at) return json({ ok: true });
  const m = PAY_METHODS.includes(b.method) ? b.method : "transfer";
  const selfHeld = m === "cash" && user.role === "owner";
  await env.DB.prepare(
    `UPDATE jobs SET deposit_paid_at = datetime('now'), deposit_method = ?, deposit_paid_by = ?,
     deposit_cash_handed_at = ${selfHeld ? "datetime('now')" : "NULL"}, deposit_cash_handed_to = ? WHERE id = ?`
  ).bind(m, user.id, selfHeld ? user.id : null, job.id).run();
  await audit(env.DB, user, "job.deposit_paid", "job", job.id, `Záloha ${job.deposit_no} оплачена: ${kc(job.deposit)} ${PAY_METHOD_UA[m]} (${jobName(job)})` + (m === "cash" && !selfHeld ? " — готівка в нього, поки не здасть" : ""));
  return json({ ok: true });
});

// --- dobropis (opravný doklad) to an issued invoice: lowers what the client owes; if he has paid, we return the money ---
route("POST", "jobs/:id/credits", async ({ env, user, request, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Dobropis може виставити лише власник або партнер");
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  if (!job.invoice_no) return fail(409, "Dobropis робиться до виданої фактури — спершу завершіть роботу");
  const b = await body(request);
  const amount = int(b.amount) || 0, reason = str(b.reason, 300);
  const left = job.money.total - job.money.credits;
  if (!(amount > 0)) return fail(400, "Вкажіть суму");
  if (amount > left) return fail(400, `Dobropis не може бути більшим за суму фактури (лишилось ${kc(left)})`);
  if (!reason || reason.length < 3) return fail(400, "Напишіть причину — вона буде в документі для клієнта");
  const no = await nextDocNo(env, "dob_seq", "DB");
  const r = await env.DB.prepare("INSERT INTO credit_notes(job_id, no, amount, reason, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(job.id, no, amount, reason, user.id).first();
  const pub = job.public_token || token(16);
  if (!job.public_token) await env.DB.prepare("UPDATE jobs SET public_token = ? WHERE id = ?").bind(pub, job.id).run();
  const refund = job.status === "paid" || job.deposit_paid_at ? balanceOf(job, job.money.credits + amount, job.money.refunded).refund : 0;
  await audit(env.DB, user, "job.credit", "job", job.id, `Dobropis ${no} до фактури ${job.invoice_no}: −${kc(amount)}, «${reason}» (${jobName(job)})` + (refund ? `; повернути клієнту ${kc(refund)}` : ""));
  return json({ id: r.id, no, public_token: pub, refund });
});

route("DELETE", "credits/:id", async ({ env, user, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const c = await env.DB.prepare("SELECT cn.*, j.title FROM credit_notes cn JOIN jobs j ON j.id = cn.job_id WHERE cn.id = ?").bind(params.id).first();
  if (!c) return fail(404, "Dobropis не знайдено");
  if (c.refund_at) return fail(409, "Гроші за цим dobropisem уже повернуто — спершу скасуйте повернення");
  await env.DB.prepare("DELETE FROM credit_notes WHERE id = ?").bind(c.id).run();
  await audit(env.DB, user, "job.credit_delete", "job", c.job_id, `Анулював dobropis ${c.no} на ${kc(c.amount)} (${jobName({ id: c.job_id, title: c.title })})`);
  return json({ ok: true });
});

// The money went back to the client (after a dobropis on a paid invoice). undo: the last refund was a mistake.
route("POST", "jobs/:id/refund", async ({ env, user, request, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const b = await body(request);
  if (b.undo) {
    const c = [...job.credits].reverse().find((x) => x.refund_at);
    if (!c) return json({ ok: true });
    await env.DB.prepare("UPDATE credit_notes SET refund_at = NULL, refund_amount = NULL, refund_method = NULL, refund_by = NULL WHERE id = ?").bind(c.id).run();
    await audit(env.DB, user, "job.refund_undo", "job", job.id, `Скасував позначку повернення ${kc(c.refund_amount)} клієнту (${jobName(job)})`);
    return json({ ok: true });
  }
  const owe = job.money.refund;
  if (!(owe > 0)) return fail(409, "Клієнту нічого повертати");
  const c = [...job.credits].reverse().find((x) => !x.refund_at);
  if (!c) return fail(409, "Клієнту нічого повертати");
  const m = PAY_METHODS.includes(b.method) && b.method !== "qr" ? b.method : "transfer";
  await env.DB.prepare("UPDATE credit_notes SET refund_at = datetime('now'), refund_amount = ?, refund_method = ?, refund_by = ? WHERE id = ?").bind(owe, m, user.id, c.id).run();
  await audit(env.DB, user, "job.refund", "job", job.id, `Повернув клієнту ${kc(owe)} ${PAY_METHOD_UA[m]} за dobropisem ${c.no} (${jobName(job)})`);
  return json({ ok: true, amount: owe });
});

// On the way (with the promised time) → on site (starts the work timer). "reset" undoes a mistake.
route("POST", "jobs/:id/progress", async ({ env, user, request, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  const b = await body(request);
  const now = new Date().toISOString();
  if (b.step === "onway") {
    const eta = /^\d{2}:\d{2}$/.test(b.eta || "") ? b.eta : null;
    await env.DB.prepare("UPDATE jobs SET onway_at = ?, eta = ?, arrived_at = NULL WHERE id = ?").bind(now, eta, job.id).run();
    await audit(env.DB, user, "job.onway", "job", job.id, `Їде на ${jobName(job)}${eta ? `, буде о ${eta}` : ""}`);
  } else if (b.step === "arrived") {
    const tl = job.time_log.some((x) => !x.end) ? job.time_log : job.time_log.concat([{ start: now, end: null, who: user.id }]);
    await env.DB.prepare("UPDATE jobs SET arrived_at = ?, onway_at = COALESCE(onway_at, ?), time_log = ? WHERE id = ?").bind(now, now, JSON.stringify(tl), job.id).run();
    await audit(env.DB, user, "job.arrived", "job", job.id, `На місці: ${jobName(job)}${job.address ? `, ${job.address}` : ""}`);
  } else if (b.step === "reset") {
    // A mistaken «На місці» also takes back the work timer it started (if it is still running)
    const tl = job.arrived_at ? job.time_log.filter((x) => !(x.start === job.arrived_at && !x.end)) : job.time_log;
    await env.DB.prepare("UPDATE jobs SET onway_at = NULL, eta = NULL, arrived_at = NULL, time_log = ? WHERE id = ?").bind(JSON.stringify(tl), job.id).run();
  } else return fail(400, "Невідомий крок");
  return json(await loadJob(env, user, job.id));
});

route("POST", "jobs/:id/pay-reminded", async ({ env, user, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  await env.DB.prepare("UPDATE jobs SET pay_reminded_at = datetime('now'), pay_reminders = pay_reminders + 1 WHERE id = ?").bind(job.id).run();
  await audit(env.DB, user, "job.pay_reminded", "job", job.id, `Нагадав клієнту про оплату ${jobName(job)} (${kc(job.work_total + job.mat_total)})`);
  return json({ ok: true, pay_reminders: job.pay_reminders + 1 });
});

route("POST", "jobs/:id/review-asked", async ({ env, user, params }) => {
  const job = await loadJob(env, user, params.id);
  if (!job) return fail(404, "Заявку не знайдено");
  await env.DB.prepare("UPDATE jobs SET review_asked_at = datetime('now') WHERE id = ?").bind(job.id).run();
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
  const p = await env.DB.prepare(`SELECT p.*, j.title FROM photos p JOIN jobs j ON j.id = p.job_id WHERE p.id = ? AND j.deleted_at IS NULL${jobVisibility(user)}`).bind(params.id).first();
  if (!p) return fail(404, "Фото не знайдено");
  if (env.PHOTOS) await env.PHOTOS.delete(p.r2_key);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(p.id),
    env.DB.prepare("UPDATE showcase SET photo_before = NULL WHERE photo_before = ?").bind(p.id),
    env.DB.prepare("UPDATE showcase SET photo_after = NULL WHERE photo_after = ?").bind(p.id)
  ]);
  invalidateShowcase();
  const KIND = { before: "фото «до»", after: "фото «після»", sign: "підпис клієнта", client: "фото від клієнта" };
  await audit(env.DB, user, "photo.delete", "job", p.job_id, `Видалив ${KIND[p.kind] || "фото"} із ${jobName({ id: p.job_id, title: p.title })}`);
  return json({ ok: true });
});

// --- public act / invoice for the client (link from SMS) ---
route("GET", "public/akt/:token", async ({ env, params, url }) => {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ? AND deleted_at IS NULL").bind(params.token).first();
  if (!job) return new Response("Dokument nenalezen", { status: 404 });
  job.items = JSON.parse(job.items || "[]");
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  const photos = (await env.DB.prepare("SELECT id, kind FROM photos WHERE job_id = ? AND kind IN ('before','after','sign') ORDER BY id").bind(job.id).all()).results;
  const settings = await getSettings(env);
  settings.due_days = String(await dueDays(env));
  const credits = (await env.DB.prepare("SELECT * FROM credit_notes WHERE job_id = ? ORDER BY id").bind(job.id).all()).results;
  const showcase = (await env.DB.prepare("SELECT kind, consent_at, status, stars, text, name FROM showcase WHERE job_id = ?").bind(job.id).all()).results;
  job.site = url.hostname;
  return new Response(renderPublicAct({ job, client, photos, settings, base: url.origin, credits, showcase }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

// The client on his own invoice page: consent to show the before/after photos on the website (or withdraw it)
const htmlDoc = (html) => new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
async function publicJob(env, tokenStr) {
  return env.DB.prepare("SELECT * FROM jobs WHERE public_token = ? AND deleted_at IS NULL").bind(tokenStr).first();
}
// "Na Příkopě 5, Praha 1" → "Praha 1": the website shows the district, never the address
async function districtOf(env, job) {
  const client = !job.address && job.client_id ? await env.DB.prepare("SELECT address FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  const m = String(job.address || client?.address || "").match(/Praha[\s-]*(\d{1,2})\b/i);
  return m ? `Praha ${m[1]}` : null;
}
async function tellOwners(env) {
  const ids = (await env.DB.prepare("SELECT id FROM users WHERE role IN ('owner', 'partner')").all()).results.map((r) => r.id);
  try { await pushAll(env, ids); } catch {}
}
route("POST", "public/akt/:token/consent", async ({ env, params, request }) => {
  if (!(await allow(env.DB, `web:ip:${clientIp(request)}`, 20, 3600))) return fail(429, "Příliš mnoho pokusů. Zkuste to prosím za hodinu.");
  const job = await publicJob(env, params.token);
  if (!job || !["done", "paid"].includes(job.status)) return fail(404, "Dokument nenalezen");
  const b = await body(request);
  const kind = b.kind === "review" ? "review" : "work";
  const on = !!b.on;
  const row = await env.DB.prepare("SELECT * FROM showcase WHERE job_id = ? AND kind = ?").bind(job.id, kind).first();
  if (kind === "work") {
    const has = await env.DB.prepare("SELECT 1 FROM photos WHERE job_id = ? AND kind = 'after' LIMIT 1").bind(job.id).first();
    if (on && !has) return fail(409, "K této zakázce zatím nejsou fotky.");
    if (row) await env.DB.prepare(`UPDATE showcase SET consent_at = ${on ? "COALESCE(consent_at, datetime('now'))" : "NULL"}, updated_at = datetime('now') WHERE id = ?`).bind(row.id).run();
    else if (on) {
      // Suggested for the owner: the first «before» and the last «after» photo, the district from the address
      const pick = async (k, order) => (await env.DB.prepare(`SELECT id FROM photos WHERE job_id = ? AND kind = ? AND content_type = 'image/jpeg' ORDER BY id ${order} LIMIT 1`).bind(job.id, k).first())?.id || null;
      await env.DB.prepare("INSERT INTO showcase(job_id, kind, consent_at, title_cz, area, photo_before, photo_after) VALUES (?, 'work', datetime('now'), ?, ?, ?, ?)")
        .bind(job.id, str(job.title, 120), await districtOf(env, job), await pick("before", "ASC"), await pick("after", "DESC")).run();
    }
  } else {
    if (!row || !row.text) return fail(409, "Nejdřív prosím napište hodnocení.");
    await env.DB.prepare(`UPDATE showcase SET consent_at = ${on ? "COALESCE(consent_at, datetime('now'))" : "NULL"}, updated_at = datetime('now') WHERE id = ?`).bind(row.id).run();
  }
  invalidateShowcase();
  const what = kind === "work" ? "показати фото роботи на сайті" : "опублікувати свій відгук на сайті";
  await audit(env.DB, { name: "Клієнт" }, on ? "web.consent" : "web.withdraw", "job", job.id, on ? `Клієнт дозволив ${what} (${jobName(job)})` : `Клієнт відкликав згоду ${what} (${jobName(job)}) — з сайту знято`);
  if (on) await tellOwners(env);
  return json({ ok: true });
}, { public: true });

// The client's review: stars, text and the name to sign it with; publish = consent to show it on the website
route("POST", "public/akt/:token/review", async ({ env, params, request }) => {
  if (!(await allow(env.DB, `web:ip:${clientIp(request)}`, 20, 3600))) return fail(429, "Příliš mnoho pokusů. Zkuste to prosím za hodinu.");
  const job = await publicJob(env, params.token);
  if (!job || !["done", "paid"].includes(job.status)) return fail(404, "Dokument nenalezen");
  const b = await body(request);
  const stars = int(b.stars);
  if (!(stars >= 1 && stars <= 5)) return fail(400, "Vyberte prosím počet hvězdiček.");
  const text = String(b.text ?? "").replace(/<[^>]*>?/g, "").replace(/[<>]/g, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1000);
  const name = String(b.name ?? "").replace(/[<>]/g, "").trim().slice(0, 40);
  const publish = !!b.publish && !!text;
  if (publish && name.length < 2) return fail(400, "Napište prosím jméno, které se zobrazí pod recenzí.");
  const row = await env.DB.prepare("SELECT * FROM showcase WHERE job_id = ? AND kind = 'review'").bind(job.id).first();
  if (row) return fail(409, "Hodnocení už jste poslali. Děkujeme!");
  const area = await districtOf(env, job);
  await env.DB.prepare(`INSERT INTO showcase(job_id, kind, stars, text, name, area, consent_at) VALUES (?, 'review', ?, ?, ?, ?, ${publish ? "datetime('now')" : "NULL"})`)
    .bind(job.id, stars, text || null, name || null, area || null).run();
  await audit(env.DB, { name: `${name || "Клієнт"} (клієнт)` }, "web.review", "job", job.id, `Клієнт оцінив роботу ${jobName(job)}: ${"★".repeat(stars)}${text ? `, «${text.slice(0, 120)}${text.length > 120 ? "…" : ""}»` : ""}${publish ? " — дозволив опублікувати на сайті" : ""}`);
  await tellOwners(env);
  return json({ ok: true });
}, { public: true });

// Záloha and dobropis pages for the client (Czech)
route("GET", "public/zaloha/:token", async ({ env, params }) => {
  const job = await publicJob(env, params.token);
  if (!job || !job.deposit_no || !(job.deposit > 0)) return new Response("Dokument nenalezen", { status: 404 });
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  return htmlDoc(renderDeposit({ job, client, settings: await getSettings(env) }));
}, { public: true });
route("GET", "public/dobropis/:token/:cid", async ({ env, params }) => {
  const job = await publicJob(env, params.token);
  if (!job) return new Response("Dokument nenalezen", { status: 404 });
  const credits = (await env.DB.prepare("SELECT * FROM credit_notes WHERE job_id = ? ORDER BY id").bind(job.id).all()).results;
  const credit = credits.find((c) => String(c.id) === params.cid);
  if (!credit) return new Response("Dokument nenalezen", { status: 404 });
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  return htmlDoc(renderCredit({ job, client, credit, credits, settings: await getSettings(env) }));
}, { public: true });

// A photo on the website: only while it is published with the client's consent; GPS and camera data removed
route("GET", "public/web/foto/:id", async ({ env, params }) => {
  const p = await isPublicPhoto(env.DB, int(params.id));
  const obj = p && env.PHOTOS ? await env.PHOTOS.get(p.r2_key) : null;
  const clean = obj ? cleanJpeg(new Uint8Array(await obj.arrayBuffer())) : null;
  if (!clean) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(clean, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff" } });
}, { public: true });

route("GET", "public/rozpocet/:token", async ({ env, params, url }) => {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ? AND deleted_at IS NULL").bind(params.token).first();
  if (!job) return new Response("Dokument nenalezen", { status: 404 });
  job.items = JSON.parse(job.items || "[]");
  job.variants = JSON.parse(job.variants || "[]");
  const client = job.client_id ? await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(job.client_id).first() : null;
  const settings = await getSettings(env);
  return new Response(renderPublicAct({ job, client, photos: [], settings, base: url.origin, kind: "rozpocet" }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

// The client confirms the estimate on the rozpočet page: name, consent and a signature
route("POST", "public/rozpocet/:token/accept", async ({ env, params, request }) => {
  if (!(await allow(env.DB, `quote:ip:${clientIp(request)}`, 10, 3600))) return fail(429, "Příliš mnoho pokusů. Zkuste to prosím za hodinu.");
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ? AND deleted_at IS NULL").bind(params.token).first();
  if (!job) return fail(404, "Rozpočet nenalezen");
  const b = await body(request);
  const name = str(b.name, 120);
  const sig = typeof b.signature === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.signature) && b.signature.length < 150000 ? b.signature : "";
  // An offer in variants: the chosen one becomes the job's estimate
  const vars = JSON.parse(job.variants || "[]");
  const multi = vars.length >= 2;
  const v = multi ? vars.find((x) => x.id === b.variant) : null;
  const items = v ? v.items : JSON.parse(job.items || "[]");
  const total = v ? v.work_total + v.mat_total : job.work_total + job.mat_total;
  if (!["new", "planned"].includes(job.status)) return fail(409, "Tato zakázka už byla dokončena nebo zrušena.");
  if (multi && !v) return fail(400, "Vyberte prosím jednu z variant.");
  if (!(total > 0) || items.length === 0) return fail(409, "Rozpočet je zatím prázdný.");
  if (!name || name.length < 2) return fail(400, "Napište prosím své jméno.");
  if (!b.agree) return fail(400, "Potvrďte prosím souhlas s rozpočtem.");
  if (!sig) return fail(400, "Podepište se prosím prstem nebo myší do rámečku.");
  if (Number(b.total) !== total) return fail(409, "Rozpočet se mezitím změnil. Obnovte prosím stránku.");
  const current = job.work_total + job.mat_total;
  if (job.quote_accepted_at && job.quote_accepted_total === current && current === total && (!v || job.quote_variant === v.name)) return json({ ok: true, already: true });
  const planned = job.status === "new" && job.start_at ? ", status = 'planned'" : "";
  if (v) {
    await env.DB.prepare(`UPDATE jobs SET items = ?, work_total = ?, mat_total = ?, quote_variant = ?, quote_accepted_at = datetime('now'), quote_accepted_name = ?, quote_accepted_total = ?, quote_signature = ?${planned} WHERE id = ?`)
      .bind(JSON.stringify(v.items), v.work_total, v.mat_total, v.name, name, total, sig, job.id).run();
  } else {
    await env.DB.prepare(`UPDATE jobs SET quote_variant = NULL, quote_accepted_at = datetime('now'), quote_accepted_name = ?, quote_accepted_total = ?, quote_signature = ?${planned} WHERE id = ?`)
      .bind(name, total, sig, job.id).run();
  }
  await audit(env.DB, { name: `${name} (клієнт)` }, "job.quote_accepted", "job", job.id, v
    ? `Клієнт обрав варіант «${v.name}» і підтвердив кошторис ${jobName(job)} на ${kc(total)}, підписав`
    : `Клієнт підтвердив кошторис ${jobName(job)} на ${kc(total)} і підписав`);
  // The owner, partners and the assigned worker get a push
  const ids = (await env.DB.prepare("SELECT id FROM users WHERE role IN ('owner', 'partner') OR id = ?").bind(job.worker_id || 0).all()).results.map((r) => r.id);
  try { await pushAll(env, ids); } catch {}
  return json({ ok: true });
}, { public: true });

route("GET", "public/protokol/:token/:pid", async ({ env, params, url }) => {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE public_token = ? AND deleted_at IS NULL").bind(params.token).first();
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
    "SELECT p.* FROM photos p JOIN jobs j ON j.id = p.job_id WHERE j.public_token = ? AND j.deleted_at IS NULL AND p.id = ? AND p.kind IN ('before','after','sign')"
  ).bind(params.token, params.id).first();
  return p ? streamPhoto(env, p) : fail(404, "Foto nenalezeno");
}, { public: true });

// --- service & reviews ---
// Paid jobs of the last 30 days where nobody has asked for a Google review yet
route("GET", "reviews", async ({ env, user }) => {
  const { results } = await env.DB.prepare(
    `SELECT j.id, j.title, j.paid_at, c.id AS client_id, c.name AS client_name, c.phone AS client_phone, c.lang AS client_lang
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.deleted_at IS NULL AND j.status = 'paid' AND j.review_asked_at IS NULL AND j.paid_at >= datetime('now', '-30 days')${jobVisibility(user)}
     ORDER BY j.paid_at DESC LIMIT 50`
  ).all();
  return json(results);
});

// --- the website: works and reviews from the app (the client consents on his invoice page, the owner decides) ---
route("GET", "showcase", async ({ env, user }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const list = (await env.DB.prepare(
    `SELECT s.*, j.title AS job_title, j.address AS job_address, j.done_at, c.name AS client_name FROM showcase s
     JOIN jobs j ON j.id = s.job_id LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.deleted_at IS NULL ORDER BY (s.status = 'new' AND s.consent_at IS NOT NULL) DESC, s.created_at DESC, s.id DESC LIMIT 200`
  ).all()).results;
  const photos = (await env.DB.prepare(
    "SELECT p.id, p.job_id, p.kind, p.content_type FROM photos p JOIN showcase s ON s.job_id = p.job_id AND s.kind = 'work' WHERE p.kind IN ('before', 'after') ORDER BY p.id"
  ).all()).results;
  for (const x of list) if (x.kind === "work") x.photos = photos.filter((p) => p.job_id === x.job_id);
  return json(list);
});

route("PATCH", "showcase/:id", async ({ env, user, request, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Публікувати на сайті може лише власник або партнер");
  const sc = await env.DB.prepare("SELECT s.*, j.title FROM showcase s JOIN jobs j ON j.id = s.job_id WHERE s.id = ? AND j.deleted_at IS NULL").bind(params.id).first();
  if (!sc) return fail(404, "Не знайдено");
  const b = await body(request);
  const set = [], args = [];
  const put = (col, val) => { set.push(`${col} = ?`); args.push(val); sc[col] = val; };
  if (sc.kind === "work") {
    for (const k of ["title_cz", "title_ua", "title_en"]) if (k in b) put(k, str(b[k], 120) || null);
    for (const k of ["photo_before", "photo_after"]) {
      if (!(k in b)) continue;
      const id = int(b[k]);
      if (id) {
        const ph = await env.DB.prepare("SELECT kind, content_type FROM photos WHERE id = ? AND job_id = ?").bind(id, sc.job_id).first();
        if (!ph || ph.kind !== (k === "photo_before" ? "before" : "after")) return fail(400, "Фото не з цієї заявки");
        if (ph.content_type !== "image/jpeg") return fail(400, "Це фото не у форматі JPEG — додайте його ще раз через програму");
      }
      put(k, id || null);
    }
  }
  if ("name" in b && sc.kind === "review") put("name", String(b.name ?? "").replace(/[<>]/g, "").trim().slice(0, 40) || null);
  if ("area" in b) put("area", str(b.area, 40) || null);
  let verb = "";
  if (["published", "hidden", "new"].includes(b.status) && b.status !== sc.status) {
    if (b.status === "published") {
      if (!sc.consent_at) return fail(409, "Клієнт не дав згоди на публікацію — без неї на сайт не можна");
      if (sc.kind === "work" && !sc.photo_after) return fail(400, "Виберіть фото «після»");
      if (sc.kind === "work" && !sc.title_cz) return fail(400, "Напишіть назву роботи чеською");
      if (sc.kind === "review" && !sc.text) return fail(400, "У відгуку немає тексту — на сайт іде лише відгук із текстом");
      set.push("published_at = datetime('now')", "published_by = ?"); args.push(user.id);
    }
    put("status", b.status);
    verb = b.status === "published" ? "Опублікував на сайті" : b.status === "hidden" ? "Не показує на сайті" : "";
  }
  if (!set.length) return json({ ok: true });
  set.push("updated_at = datetime('now')");
  await env.DB.prepare(`UPDATE showcase SET ${set.join(", ")} WHERE id = ?`).bind(...args, sc.id).run();
  invalidateShowcase();
  const what = sc.kind === "work" ? `фото роботи «${sc.title_cz || sc.title || ""}»` : `відгук (${"★".repeat(sc.stars || 0)}${sc.name ? `, ${sc.name}` : ""})`;
  await audit(env.DB, user, "web.update", "job", sc.job_id, verb ? `${verb} ${what} — ${jobName({ id: sc.job_id, title: sc.title })}` : `Змінив ${what} для сайту — ${jobName({ id: sc.job_id, title: sc.title })}`);
  return json({ ok: true });
});

// --- clients ---
route("GET", "clients", async ({ env, url }) => {
  const q = (url.searchParams.get("q") || "").trim();
  const like = `%${q}%`;
  const { results } = await env.DB.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM jobs j WHERE j.client_id = c.id AND j.status != 'cancel' AND j.deleted_at IS NULL) AS jobs_count,
       (SELECT MAX(COALESCE(j.start_at, j.created_at)) FROM jobs j WHERE j.client_id = c.id AND j.deleted_at IS NULL) AS last_job
     FROM clients c WHERE ? = '' OR c.name LIKE ? OR c.phone LIKE ? OR c.address LIKE ? OR c.ico LIKE ?
     ORDER BY last_job DESC NULLS LAST, c.id DESC LIMIT 200`
  ).bind(q, like, like, like, like).all();
  return json(results);
});

route("GET", "clients/:id", async ({ env, user, params }) => {
  const c = await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(params.id).first();
  if (!c) return fail(404, "Клієнта не знайдено");
  c.jobs = (await env.DB.prepare(`SELECT j.id, j.title, j.status, j.start_at, j.created_at, j.work_total + j.mat_total AS total FROM jobs j WHERE j.client_id = ? AND j.deleted_at IS NULL${jobVisibility(user)} ORDER BY COALESCE(j.start_at, j.created_at) DESC`).bind(c.id).all()).results;
  c.equipment = (await env.DB.prepare("SELECT * FROM equipment WHERE client_id = ? ORDER BY id").bind(c.id).all()).results;
  return json(c);
});

// --- a firm as a client: IČO and DIČ (checks in shared/firm-id.js) ---
// {ico, dic} with the clean values (null — cleared), only for the fields sent; {error} if one is wrong
function firmIds(b) {
  const out = {};
  if ("ico" in b) {
    const ico = icoNorm(b.ico);
    if (ico && !icoValid(ico)) return { error: "IČO має 8 цифр, і остання з них контрольна — перевірте, чи немає помилки" };
    out.ico = ico || null;
  }
  if ("dic" in b) {
    const dic = dicNorm(b.dic);
    if (dic && !dicValid(dic)) return { error: "DIČ пишеться як CZ і 8–10 цифр, наприклад CZ12345678" };
    out.dic = dic || null;
  }
  return out;
}

route("POST", "clients", async ({ env, user, request }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть імʼя");
  const ids = firmIds(b);
  if (ids.error) return fail(400, ids.error);
  const c = await env.DB.prepare("INSERT INTO clients(name, phone, phone_digits, email, address, note, ico, dic) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(str(b.name, 120), str(b.phone, 40), digits(b.phone), str(b.email, 120), str(b.address, 200), str(b.note, 1000), ids.ico || null, ids.dic || null).first();
  await audit(env.DB, user, "client.create", "client", c.id, `Додав клієнта ${str(b.name, 120)}`);
  return json({ id: c.id });
});

route("PATCH", "clients/:id", async ({ env, user, request, params }) => {
  const b = await body(request);
  const before = await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(params.id).first();
  if (!before) return fail(404, "Клієнта не знайдено");
  const cols = { name: 120, phone: 40, email: 120, address: 200, note: 1000, lang: 4 };
  const LABEL = { name: "імʼя", phone: "телефон", email: "e-mail", address: "адреса", note: "нотатка", lang: "мова SMS", ico: "IČO", dic: "DIČ" };
  const ids = firmIds(b);
  if (ids.error) return fail(400, ids.error);
  if ("name" in b && !str(b.name)) return fail(400, "Вкажіть імʼя");
  const set = [], args = [], changed = [];
  for (const [k, max] of Object.entries(cols)) if (k in b) {
    set.push(`${k} = ?`); args.push(str(b[k], max));
    if ((str(b[k], max) || "") !== (before[k] || "")) changed.push(LABEL[k]);
  }
  for (const k of ["ico", "dic"]) if (k in ids) {
    set.push(`${k} = ?`); args.push(ids[k]);
    if ((ids[k] || "") !== (before[k] || "")) changed.push(LABEL[k]);
  }
  if ("phone" in b) { set.push("phone_digits = ?"); args.push(digits(b.phone)); }
  if (set.length) await env.DB.prepare(`UPDATE clients SET ${set.join(", ")} WHERE id = ?`).bind(...args, params.id).run();
  if (changed.length) await audit(env.DB, user, "client.update", "client", before.id, `Змінив дані клієнта ${before.name}: ${changed.join(", ")}`);
  return json({ ok: true });
});

// A firm by its IČO in ARES, the state register of businesses (free, no key): name, seat, DIČ, whether it pays VAT.
// ARES_BASE_URL is only for the automatic tests (a local stand-in for ARES).
const ARES_URL = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest";
function aresAddress(d) {
  const s = d.sidlo || {};
  if (s.textovaAdresa) return s.textovaAdresa;
  const num = [s.cisloDomovni, s.cisloOrientacni ? String(s.cisloOrientacni) + (s.cisloOrientacniPismeno || "") : ""].filter(Boolean).join("/");
  const street = [s.nazevUlice || s.nazevCastiObce || "", num].filter(Boolean).join(" ");
  const town = [s.psc ? String(s.psc).replace(/^(\d{3})(\d{2})$/, "$1 $2") : "", s.nazevObce || ""].filter(Boolean).join(" ");
  const line = [street, town].filter(Boolean).join(", ");
  if (line) return line;
  const a = d.adresaDorucovaci || {};
  return [a.radekAdresy1, a.radekAdresy2, a.radekAdresy3].filter(Boolean).join(", ");
}
route("GET", "ares", async ({ env, user, url }) => {
  const ico = icoNorm(url.searchParams.get("ico"));
  if (!icoValid(ico)) return fail(400, "IČO має 8 цифр, і остання з них контрольна — перевірте, чи немає помилки");
  if (!(await allow(env.DB, `ares:user:${user.id}`, 60, 3600))) return fail(429, "Забагато пошуків за годину. Спробуйте пізніше або впишіть дані вручну.");
  let r;
  try {
    r = await fetch(`${env.ARES_BASE_URL || ARES_URL}/ekonomicke-subjekty/${ico}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  } catch (e) {
    console.log("ares failed", e && e.message);
    return fail(502, "ARES зараз не відповідає. Спробуйте за хвилину або впишіть дані вручну.");
  }
  if (r.status === 404) return fail(404, `Фірми з IČO ${ico} в ARES немає`);
  if (r.status === 400) return fail(400, "ARES не прийняв цей IČO — перевірте цифри");
  const d = r.ok ? await r.json().catch(() => null) : null;
  if (!d || !d.obchodniJmeno) {
    console.log("ares bad answer", r.status);
    return fail(502, "ARES зараз не відповідає. Спробуйте за хвилину або впишіть дані вручну.");
  }
  return json({
    ico: String(d.ico || ico),
    name: String(d.obchodniJmeno).slice(0, 120),
    address: aresAddress(d).slice(0, 200),
    dic: d.dic ? String(d.dic).toUpperCase() : null,
    vat: d.seznamRegistraci?.stavZdrojeDph === "AKTIVNI",
    closed: d.datumZaniku ? String(d.datumZaniku).slice(0, 10) : null
  });
});

// --- equipment & service reminders ---
function addMonths(dateStr, m) {
  const d = new Date((dateStr || new Date().toISOString().slice(0, 10)) + "T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
}

route("POST", "clients/:id/equipment", async ({ env, user, request, params }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть, що встановлено");
  const every = int(b.service_every_months);
  const installed = str(b.installed_at, 10) || new Date().toISOString().slice(0, 10);
  const e = await env.DB.prepare(
    "INSERT INTO equipment(client_id, name, installed_at, warranty_until, service_every_months, next_service) VALUES (?, ?, ?, ?, ?, ?) RETURNING id"
  ).bind(params.id, str(b.name, 120), installed, str(b.warranty_until, 10), every, every ? addMonths(installed, every) : null).first();
  const c = await env.DB.prepare("SELECT name FROM clients WHERE id = ?").bind(params.id).first();
  await audit(env.DB, user, "equipment.add", "client", Number(params.id), `Додав обладнання «${str(b.name, 120)}» клієнту ${c ? c.name : ""}`);
  return json({ id: e.id });
});

route("DELETE", "equipment/:id", async ({ env, user, params }) => {
  const e = await env.DB.prepare("SELECT e.name, e.client_id, c.name AS client_name FROM equipment e JOIN clients c ON c.id = e.client_id WHERE e.id = ?").bind(params.id).first();
  await env.DB.prepare("DELETE FROM equipment WHERE id = ?").bind(params.id).run();
  if (e) await audit(env.DB, user, "equipment.delete", "client", e.client_id, `Прибрав обладнання «${e.name}» у клієнта ${e.client_name}`);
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
route("POST", "catalog", async ({ env, user, request }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть назву");
  const r = await env.DB.prepare("INSERT INTO catalog(kind, category, name, name_cz, unit, price) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(b.kind === "mat" ? "mat" : "work", str(b.category, 40), str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20) || "шт", Math.max(0, int(b.price) || 0)).first();
  await audit(env.DB, user, "catalog.add", "catalog", r.id, `Прайс: додав «${str(b.name, 120)}»${int(b.price) ? ` — ${kc(int(b.price))}` : ""}`);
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
  await audit(env.DB, user, "catalog.import", "catalog", null, `Імпорт прайсу постачальника: оновлено цін ${updated}, додано ${added}`);
  return json({ updated, added });
});

route("PATCH", "catalog/:id", async ({ env, user, request, params }) => {
  const b = await body(request);
  const before = await env.DB.prepare("SELECT * FROM catalog WHERE id = ?").bind(params.id).first();
  if (!before) return fail(404, "Позицію не знайдено");
  await env.DB.prepare("UPDATE catalog SET name = COALESCE(?, name), name_cz = ?, unit = COALESCE(?, unit), price = COALESCE(?, price), category = COALESCE(?, category) WHERE id = ?")
    .bind(str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20), int(b.price), str(b.category, 40), params.id).run();
  const what = [];
  if (int(b.price) != null && int(b.price) !== before.price) what.push(`ціна ${kc(before.price)} → ${kc(int(b.price))}`);
  if (str(b.name, 120) && str(b.name, 120) !== before.name) what.push(`назва «${before.name}» → «${str(b.name, 120)}»`);
  if (what.length) await audit(env.DB, user, "catalog.update", "catalog", before.id, `Прайс «${str(b.name, 120) || before.name}»: ${what.join("; ")}`);
  return json({ ok: true });
});
route("DELETE", "catalog/:id", async ({ env, user, params }) => {
  const before = await env.DB.prepare("SELECT name FROM catalog WHERE id = ?").bind(params.id).first();
  await env.DB.prepare("DELETE FROM catalog WHERE id = ?").bind(params.id).run();
  if (before) await audit(env.DB, user, "catalog.delete", "catalog", Number(params.id), `Прайс: видалив «${before.name}»`);
  return json({ ok: true });
});

// --- stock ---
const qtyText = (n) => String(Math.round(Number(n) * 100) / 100).replace(".", ",");
// Taps on + / − follow each other: one log line per person and item within 3 minutes ("6 → 3 шт")
async function auditStock(env, user, item, from, to) {
  if (from === to) return;
  const last = await env.DB.prepare(
    "SELECT id, data FROM audit_log WHERE action = 'stock.qty' AND entity_id = ? AND user_id = ? AND at > datetime('now', '-3 minutes') ORDER BY id DESC LIMIT 1"
  ).bind(item.id, user.id).first();
  const start = last ? JSON.parse(last.data || "{}").from ?? from : from;
  const text = `Склад «${item.name}»: ${qtyText(start)} → ${qtyText(to)} ${item.unit}`;
  if (last && start === to) await env.DB.prepare("DELETE FROM audit_log WHERE id = ?").bind(last.id).run(); // +1 then −1: nothing changed
  else if (last) await env.DB.prepare("UPDATE audit_log SET text = ?, at = datetime('now') WHERE id = ?").bind(text, last.id).run();
  else await audit(env.DB, user, "stock.qty", "stock", item.id, text, { from: start });
}
route("GET", "stock", async ({ env }) => json((await env.DB.prepare("SELECT * FROM stock ORDER BY name").all()).results));
route("POST", "stock", async ({ env, user, request }) => {
  const b = await body(request);
  if (!str(b.name)) return fail(400, "Вкажіть назву");
  const r = await env.DB.prepare("INSERT INTO stock(name, name_cz, unit, qty, min_qty, place, price) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20) || "шт", Number(b.qty) || 0, Number(b.min_qty) || 0, b.place === "store" ? "store" : "car", Math.max(0, int(b.price) || 0)).first();
  await audit(env.DB, user, "stock.add", "stock", r.id, `Склад: додав «${str(b.name, 120)}», ${qtyText(Number(b.qty) || 0)} ${str(b.unit, 20) || "шт"}`);
  return json({ id: r.id });
});
route("PATCH", "stock/:id", async ({ env, user, request, params }) => {
  const b = await body(request);
  const before = await env.DB.prepare("SELECT * FROM stock WHERE id = ?").bind(params.id).first();
  if (!before) return fail(404, "Позицію не знайдено");
  if ("delta" in b) {
    await env.DB.prepare("UPDATE stock SET qty = MAX(0, qty + ?) WHERE id = ?").bind(Number(b.delta) || 0, params.id).run();
  } else {
    await env.DB.prepare(
      "UPDATE stock SET name = COALESCE(?, name), name_cz = COALESCE(?, name_cz), unit = COALESCE(?, unit), qty = COALESCE(?, qty), min_qty = COALESCE(?, min_qty), place = COALESCE(?, place), price = COALESCE(?, price) WHERE id = ?"
    ).bind(str(b.name, 120), str(b.name_cz, 120), str(b.unit, 20), b.qty == null ? null : Number(b.qty), b.min_qty == null ? null : Number(b.min_qty),
      b.place ? (b.place === "store" ? "store" : "car") : null, int(b.price), params.id).run();
  }
  const after = await env.DB.prepare("SELECT * FROM stock WHERE id = ?").bind(params.id).first();
  await auditStock(env, user, after, before.qty, after.qty);
  if (after.price !== before.price) await audit(env.DB, user, "stock.price", "stock", after.id, `Склад «${after.name}»: ціна ${kc(before.price)} → ${kc(after.price)}`);
  return json(after);
});
route("DELETE", "stock/:id", async ({ env, user, params }) => {
  const before = await env.DB.prepare("SELECT * FROM stock WHERE id = ?").bind(params.id).first();
  await env.DB.prepare("DELETE FROM stock WHERE id = ?").bind(params.id).run();
  if (before) await audit(env.DB, user, "stock.delete", "stock", before.id, `Склад: видалив «${before.name}» (було ${qtyText(before.qty)} ${before.unit})`);
  return json({ ok: true });
});

// --- money: report, team pay, cash, expenses, debtors, export (owner / partner; a worker sees only his own cash and pay) ---
const MONTH_JOBS = `SELECT *, COALESCE(substr(start_at, 1, 10), substr(done_at, 1, 10)) AS day FROM jobs
  WHERE deleted_at IS NULL AND status IN ('done', 'paid') AND COALESCE(substr(start_at, 1, 7), substr(done_at, 1, 7)) = ?`;
const EXPENSE_CAT = { fuel: "Пальне", car: "Авто: сервіс, шини, STK", tool: "Інструмент", material: "Матеріал на склад", phone: "Телефон, інтернет", insurance: "Страхування", social: "Соц. і мед. страхування", rent: "Оренда", ads: "Реклама", accounting: "Бухгалтер", other: "Інше" };
const JOB_COST_CAT = { fuel: "Бензин / дорога", parking: "Паркування", mat: "Матеріал (куплений)", tool: "Інструмент / оренда", other: "Інше" };
const DPH_LIMIT = 2000000, DPH_LIMIT_NOW = 2536500;
const MONTHS_UA = ["січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"];
const monthUa = (m) => `${MONTHS_UA[Number(String(m).slice(5, 7)) - 1] || ""} ${String(m).slice(0, 4)}`;
const monthOf = (url) => (isMonth(url.searchParams.get("month")) ? url.searchParams.get("month") : pragueNow().date.slice(0, 7));

// Pay for a month: hours come from the work timer of each person (by the day the work started),
// a percentage is taken from the work (without material) of the finished jobs assigned to the person.
async function payroll(env, month, onlyUser) {
  const users = (await env.DB.prepare("SELECT id, name, color, role, pay_type, pay_rate, field FROM users ORDER BY id").all()).results
    .filter((u) => !onlyUser || u.id === onlyUser);
  const jobs = (await env.DB.prepare(MONTH_JOBS).bind(month).all()).results;
  const timed = (await env.DB.prepare("SELECT id, worker_id, time_log FROM jobs WHERE deleted_at IS NULL AND time_log != '[]'").all()).results;
  const minutes = new Map();
  for (const j of timed) for (const x of JSON.parse(j.time_log || "[]")) {
    if (!x.start || !x.end || pragueDay(x.start).slice(0, 7) !== month) continue;
    const who = x.who || j.worker_id;
    if (who) minutes.set(who, (minutes.get(who) || 0) + Math.max(0, (Date.parse(x.end) - Date.parse(x.start)) / 60000));
  }
  const payouts = (await env.DB.prepare("SELECT id, user_id, amount, note, paid_at FROM payouts WHERE month = ? ORDER BY paid_at").bind(month).all()).results;
  return users.map((u) => {
    const mine = jobs.filter((j) => j.worker_id === u.id);
    const work = mine.reduce((s, j) => s + j.work_total, 0), income = mine.reduce((s, j) => s + j.work_total + j.mat_total, 0);
    const hours = Math.round((minutes.get(u.id) || 0) / 6) / 10;
    const pay = u.pay_type === "hour" ? Math.round(hours * u.pay_rate) : u.pay_type === "percent" ? Math.round(work * u.pay_rate / 100) : 0;
    const paidList = payouts.filter((p) => p.user_id === u.id), paid = paidList.reduce((s, p) => s + p.amount, 0);
    return { id: u.id, name: u.name, color: u.color, role: u.role, pay_type: u.pay_type, pay_rate: u.pay_rate, hours, jobs: mine.length, work, income,
      unpaid: mine.filter((j) => !j.paid_at).reduce((s, j) => s + j.work_total + j.mat_total, 0), pay, paid, due: Math.max(0, pay - paid), payouts: paidList };
  });
}

// The month's finished jobs with their dobropisy (for the report)
const MONTH_JOBS_CR = `SELECT j.*, COALESCE(substr(j.start_at, 1, 10), substr(j.done_at, 1, 10)) AS day, ${CREDIT_COLS} FROM jobs j
  WHERE j.deleted_at IS NULL AND j.status IN ('done', 'paid') AND COALESCE(substr(j.start_at, 1, 7), substr(j.done_at, 1, 7)) = ?`;
route("GET", "report", async ({ env, user, url }) => {
  if (!canSeeMoney(user)) return fail(403, "Звіт бачить лише власник");
  const month = monthOf(url);
  const rows = (await env.DB.prepare(MONTH_JOBS_CR + " ORDER BY day").bind(month).all()).results;
  let minutes = 0, costs = 0;
  const costBy = {};
  for (const r of rows) {
    for (const x of JSON.parse(r.time_log || "[]")) if (x.start && x.end) minutes += Math.max(0, (Date.parse(x.end) - Date.parse(x.start)) / 60000);
    for (const c of JSON.parse(r.costs || "[]")) { costs += c.amount || 0; costBy[c.kind] = (costBy[c.kind] || 0) + (c.amount || 0); }
  }
  let income = 0, mat = 0, unpaid = 0, credited = 0;
  const weeks = [0, 0, 0, 0, 0], byWork = {}, bySrc = {};
  for (const r of rows) {
    // A dobropis lowers the income of its job
    const total = r.work_total + r.mat_total - r.credited;
    income += total; mat += r.mat_total; credited += r.credited;
    if (r.status !== "paid") unpaid += balanceOf(r, r.credited, r.refunded).due;
    const k = r.lead_src || "";
    bySrc[k] = bySrc[k] || { src: r.lead_src || null, leads: 0, done: 0, income: 0 };
    bySrc[k].done++; bySrc[k].income += total;
    const d = Number(String(r.day).slice(8, 10)) || 1;
    weeks[Math.min(4, Math.floor((d - 1) / 7))] += total;
    for (const it of JSON.parse(r.items || "[]")) {
      if (it.kind !== "work") continue;
      byWork[it.name] = (byWork[it.name] || 0) + Math.round(it.price * it.qty);
    }
  }
  const exp = (await env.DB.prepare("SELECT category, SUM(amount) AS s FROM expenses WHERE substr(day, 1, 7) = ? GROUP BY category").bind(month).all()).results;
  const expenses = exp.reduce((s, e) => s + e.s, 0), expBy = Object.fromEntries(exp.map((e) => [e.category, e.s]));
  const team = (await payroll(env, month)).filter((p) => p.jobs || p.hours || p.pay || p.paid);
  const wages = team.reduce((s, p) => s + p.pay, 0);
  const top = Object.entries(byWork).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, sum]) => ({ name, sum }));
  const hours = Math.round(minutes / 6) / 10, net = income - mat - costs - expenses;
  // DPH: turnover of the calendar year counts by the day the work was done (invoice issued)
  const year = month.slice(0, 4);
  const turnover = (await env.DB.prepare(`SELECT COALESCE(SUM(j.work_total + j.mat_total), 0) - COALESCE(SUM((SELECT COALESCE(SUM(cn.amount), 0) FROM credit_notes cn WHERE cn.job_id = j.id)), 0) AS s
    FROM jobs j WHERE j.deleted_at IS NULL AND j.invoice_no IS NOT NULL AND j.status IN ('done', 'paid') AND substr(j.done_at, 1, 4) = ?`).bind(year).first()).s;
  const dph = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'dph'").first())?.value === "1";
  // Where the requests came from: new requests of the month by channel, and what the month's finished jobs earned
  for (const l of (await env.DB.prepare("SELECT lead_src, COUNT(*) AS n FROM jobs WHERE deleted_at IS NULL AND substr(created_at, 1, 7) = ? GROUP BY lead_src").bind(month).all()).results) {
    const k = l.lead_src || "";
    bySrc[k] = bySrc[k] || { src: l.lead_src || null, leads: 0, done: 0, income: 0 };
    bySrc[k].leads = l.n;
  }
  const sources = Object.values(bySrc).sort((a, b) => b.income - a.income || b.leads - a.leads);
  // Zálohy paid this month, and those paid on jobs that are not finished yet (money in advance)
  const dep = await env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN substr(deposit_paid_at, 1, 7) = ? THEN deposit ELSE 0 END), 0) AS month,
    COALESCE(SUM(CASE WHEN status NOT IN ('done', 'paid') THEN deposit ELSE 0 END), 0) AS open FROM jobs WHERE deleted_at IS NULL AND deposit_paid_at IS NOT NULL`).bind(month).first();
  return json({ month, income, mat, costs, costBy, expenses, expBy, wages, hours, perHour: hours ? Math.round(net / hours) : null, net, unpaid, jobs: rows.length, weeks, top, team,
    credited, sources, ads: expBy.ads || 0, deposits: { month: dep.month, open: dep.open },
    turnover: { year, sum: turnover, limit: DPH_LIMIT, limit_now: DPH_LIMIT_NOW, payer: dph },
    rows: rows.map((r) => ({ id: r.id, title: r.title, work_total: r.work_total, mat_total: r.mat_total, worker_id: r.worker_id, day: r.day, paid_at: r.paid_at, invoice_no: r.invoice_no })) });
});

route("GET", "payroll", async ({ env, user, url }) => {
  const month = monthOf(url);
  return json({ month, people: await payroll(env, month, canSeeMoney(user) ? null : user.id) });
});
route("POST", "payouts", async ({ env, user, request }) => {
  if (!canSeeMoney(user)) return fail(403, "Виплачувати може лише власник");
  const b = await body(request);
  const who = await env.DB.prepare("SELECT id, name FROM users WHERE id = ?").bind(int(b.user_id)).first();
  const amount = int(b.amount);
  if (!who) return fail(400, "Виберіть людину");
  if (!isMonth(b.month)) return fail(400, "Вкажіть місяць");
  if (!(amount > 0)) return fail(400, "Вкажіть суму");
  const r = await env.DB.prepare("INSERT INTO payouts(user_id, month, amount, note, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(who.id, b.month, amount, str(b.note, 200), user.id).first();
  await audit(env.DB, user, "payout.add", "payout", r.id, `Виплатив ${who.name} ${kc(amount)} за ${monthUa(b.month)}${str(b.note, 200) ? ` (${str(b.note, 200)})` : ""}`);
  return json({ id: r.id });
});
route("DELETE", "payouts/:id", async ({ env, user, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const p = await env.DB.prepare("SELECT p.*, u.name FROM payouts p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?").bind(params.id).first();
  if (!p) return fail(404, "Виплату не знайдено");
  await env.DB.prepare("DELETE FROM payouts WHERE id = ?").bind(p.id).run();
  await audit(env.DB, user, "payout.delete", "payout", p.id, `Скасував виплату ${p.name || ""} ${kc(p.amount)} за ${monthUa(p.month)}`);
  return json({ ok: true });
});

// Cash taken by people and not yet handed to the owner
route("GET", "cash", async ({ env, user }) => {
  const money = canSeeMoney(user);
  const finals = (await env.DB.prepare(
    `SELECT j.id, j.title, j.invoice_no, j.paid_at, j.paid_by, COALESCE(j.paid_amount, j.work_total + j.mat_total) AS amount, c.name AS client_name, u.name AS paid_by_name, u.color
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id LEFT JOIN users u ON u.id = j.paid_by
     WHERE j.deleted_at IS NULL AND j.status = 'paid' AND j.paid_method = 'cash' AND j.cash_handed_at IS NULL${money ? "" : " AND j.paid_by = ?"}`
  ).bind(...(money ? [] : [user.id])).all()).results;
  // Zálohy taken in cash
  const deposits = (await env.DB.prepare(
    `SELECT j.id, j.title, j.deposit_no, j.deposit_paid_at AS paid_at, j.deposit_paid_by AS paid_by, j.deposit AS amount, 1 AS deposit, c.name AS client_name, u.name AS paid_by_name, u.color
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id LEFT JOIN users u ON u.id = j.deposit_paid_by
     WHERE j.deleted_at IS NULL AND j.deposit_paid_at IS NOT NULL AND j.deposit_method = 'cash' AND j.deposit_cash_handed_at IS NULL${money ? "" : " AND j.deposit_paid_by = ?"}`
  ).bind(...(money ? [] : [user.id])).all()).results;
  const results = finals.concat(deposits).sort((a, b) => String(a.paid_at).localeCompare(String(b.paid_at)));
  const people = new Map();
  for (const j of results) {
    const k = j.paid_by || 0;
    if (!people.has(k)) people.set(k, { user_id: j.paid_by, name: j.paid_by_name || "Колишній працівник", color: j.color || "#9AA1A9", amount: 0, jobs: [] });
    const p = people.get(k); p.amount += j.amount; p.jobs.push(j);
  }
  const history = money ? (await env.DB.prepare("SELECT at, user_name, text FROM audit_log WHERE action = 'cash.handover' ORDER BY id DESC LIMIT 20").all()).results : [];
  return json({ people: [...people.values()], total: results.reduce((s, j) => s + j.amount, 0), history });
});
route("POST", "cash/handover", async ({ env, user, request }) => {
  if (!canSeeMoney(user)) return fail(403, "Приймати готівку може лише власник або партнер");
  const b = await body(request);
  const from = int(b.user_id);
  // job_ids / deposit_ids: only these; without both — everything the person has on hand
  const pick = (v) => (Array.isArray(v) ? v.map(int).filter(Boolean).slice(0, 500) : null);
  const ids = pick(b.job_ids), dids = pick(b.deposit_ids);
  const finals = (await env.DB.prepare(
    "SELECT id, COALESCE(paid_amount, work_total + mat_total) AS amount FROM jobs WHERE deleted_at IS NULL AND status = 'paid' AND paid_method = 'cash' AND cash_handed_at IS NULL AND paid_by IS ?"
  ).bind(from || null).all()).results;
  const deps = (await env.DB.prepare(
    "SELECT id, deposit AS amount FROM jobs WHERE deleted_at IS NULL AND deposit_paid_at IS NOT NULL AND deposit_method = 'cash' AND deposit_cash_handed_at IS NULL AND deposit_paid_by IS ?"
  ).bind(from || null).all()).results;
  const all = !ids && !dids;
  const take = all ? finals : finals.filter((j) => (ids || []).includes(j.id));
  const takeD = all ? deps : deps.filter((j) => (dids || []).includes(j.id));
  if (!take.length && !takeD.length) return fail(400, "Немає готівки, яку треба прийняти");
  await env.DB.batch(take.map((j) => env.DB.prepare("UPDATE jobs SET cash_handed_at = datetime('now'), cash_handed_to = ? WHERE id = ?").bind(user.id, j.id))
    .concat(takeD.map((j) => env.DB.prepare("UPDATE jobs SET deposit_cash_handed_at = datetime('now'), deposit_cash_handed_to = ? WHERE id = ?").bind(user.id, j.id))));
  const amount = take.concat(takeD).reduce((s, j) => s + j.amount, 0);
  const name = from ? (await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(from).first())?.name || "колишнього працівника" : "колишнього працівника";
  await audit(env.DB, user, "cash.handover", "cash", from || null, `Прийняв готівку від ${name}: ${kc(amount)} (${take.map((j) => `№${j.id}`).concat(takeD.map((j) => `záloha №${j.id}`)).join(", ")})`);
  return json({ ok: true, amount, count: take.length + takeD.length });
});

// Company expenses outside jobs
route("GET", "expenses", async ({ env, user, url }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const month = monthOf(url);
  const list = (await env.DB.prepare("SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id WHERE substr(e.day, 1, 7) = ? ORDER BY e.day DESC, e.id DESC").bind(month).all()).results;
  const byCat = {};
  for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + e.amount;
  // Last month's regular payments, to copy with one tap
  const [y, m] = month.split("-").map(Number), prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`;
  const prevList = (await env.DB.prepare("SELECT category, amount, note FROM expenses WHERE substr(day, 1, 7) = ? AND category IN ('insurance', 'social', 'rent', 'phone', 'accounting') ORDER BY id").bind(prev).all()).results;
  return json({ month, list, total: list.reduce((s, e) => s + e.amount, 0), byCat, categories: EXPENSE_CAT, prev: { month: prev, list: prevList } });
});
route("POST", "expenses", async ({ env, user, request }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const b = await body(request);
  const amount = int(b.amount), cat = EXPENSE_CAT[b.category] ? b.category : "other", day = isDate(b.day) ? b.day : pragueNow().date;
  if (!(amount > 0)) return fail(400, "Вкажіть суму");
  const r = await env.DB.prepare("INSERT INTO expenses(day, category, amount, note, user_id) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(day, cat, amount, str(b.note, 200), user.id).first();
  await audit(env.DB, user, "expense.add", "expense", r.id, `Витрата фірми: ${EXPENSE_CAT[cat]} ${kc(amount)}${str(b.note, 200) ? ` — ${str(b.note, 200)}` : ""} (${shortWhen(day)})`);
  return json({ id: r.id });
});
route("DELETE", "expenses/:id", async ({ env, user, params }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const e = await env.DB.prepare("SELECT * FROM expenses WHERE id = ?").bind(params.id).first();
  if (!e) return fail(404, "Витрату не знайдено");
  await env.DB.prepare("DELETE FROM expenses WHERE id = ?").bind(e.id).run();
  await audit(env.DB, user, "expense.delete", "expense", e.id, `Видалив витрату фірми: ${EXPENSE_CAT[e.category] || e.category} ${kc(e.amount)} (${shortWhen(e.day)})`);
  return json({ ok: true });
});

// Finished, not yet paid: who owes what and since when
route("GET", "debtors", async ({ env, user }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const dd = await dueDays(env), today = pragueNow().date;
  const { results } = await env.DB.prepare(
    `SELECT j.id, j.title, j.invoice_no, j.done_at, j.public_token, j.pay_reminders, j.pay_reminded_at, j.status, j.work_total, j.mat_total,
       j.deposit, j.deposit_paid_at, j.paid_amount, ${CREDIT_COLS},
       c.id AS client_id, c.name AS client_name, c.phone AS client_phone, c.email AS client_email, c.lang AS client_lang
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.deleted_at IS NULL AND j.status IN ('done', 'paid') AND j.work_total + j.mat_total > 0 ORDER BY j.done_at`
  ).all();
  // total = what is still to pay (the invoice minus a paid záloha and dobropisy)
  const list = [], refunds = [];
  for (const j of results) {
    const m = balanceOf(j, j.credited, j.refunded);
    const row = { id: j.id, title: j.title, invoice_no: j.invoice_no, done_at: j.done_at, public_token: j.public_token, pay_reminders: j.pay_reminders, pay_reminded_at: j.pay_reminded_at,
      client_id: j.client_id, client_name: j.client_name, client_phone: j.client_phone, client_email: j.client_email, client_lang: j.client_lang,
      invoice_total: m.total, credited: m.credits, deposit: m.deposit };
    if (j.status === "done" && m.due > 0) {
      const due = addDaysIso(j.done_at || today, dd);
      list.push({ ...row, total: m.due, due, late_days: due < today ? Math.round((Date.parse(today) - Date.parse(due)) / DAY) : 0 });
    }
    // After a dobropis: money to return to the client
    if (m.refund > 0) refunds.push({ ...row, refund: m.refund });
  }
  return json({ due_days: dd, list, total: list.reduce((s, j) => s + j.total, 0), late: list.filter((j) => j.late_days > 0).reduce((s, j) => s + j.total, 0), refunds });
});

// CSV for the accountant (Excel: semicolons, UTF-8 with BOM). period = YYYY or YYYY-MM.
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const csv = (rows) => "﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
const czDay = (s) => { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : ""; };
route("GET", "export", async ({ env, user, url }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const period = url.searchParams.get("period") || "";
  if (!/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(period)) return fail(400, "Вкажіть рік або місяць");
  const kind = url.searchParams.get("kind") === "expenses" ? "expenses" : "invoices";
  const len = period.length;
  let rows;
  if (kind === "invoices") {
    const dd = await dueDays(env);
    const METHOD = { qr: "QR platba", cash: "hotově", card: "kartou", transfer: "převodem" };
    const { results } = await env.DB.prepare(
      `SELECT j.*, ${CREDIT_COLS}, c.name AS client_name, c.ico AS client_ico, c.dic AS client_dic, c.phone AS client_phone, c.email AS client_email, c.address AS client_address FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
       WHERE j.deleted_at IS NULL AND j.invoice_no IS NOT NULL AND j.status IN ('done', 'paid') AND substr(j.done_at, 1, ?) = ? ORDER BY j.done_at, j.invoice_no`
    ).bind(len, period).all();
    // a firm — its seat, a person — where we worked (the same as on the invoice)
    const who = (j) => [j.client_name || "", j.client_ico || "", j.client_dic || "", j.client_phone || "", j.client_email || "", (j.client_ico ? j.client_address || j.address : j.address || j.client_address) || ""];
    // One row per document: invoices; paid zálohy (by the day they were paid); dobropisy (by the day they were issued)
    const docs = results.map((j) => ({ day: j.done_at, row: [j.invoice_no, czDay(j.done_at), czDay(addDaysIso(j.done_at, dd)), czDay(j.paid_at), METHOD[j.paid_method] || "", ...who(j),
      j.title || "", j.work_total, j.mat_total, j.work_total + j.mat_total, j.status === "paid" ? "zaplaceno" : "nezaplaceno",
      "faktura", j.deposit_paid_at ? j.deposit : "", j.credited || "", ""] }));
    const deps = (await env.DB.prepare(
      `SELECT j.*, c.name AS client_name, c.ico AS client_ico, c.dic AS client_dic, c.phone AS client_phone, c.email AS client_email, c.address AS client_address FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
       WHERE j.deleted_at IS NULL AND j.deposit_paid_at IS NOT NULL AND j.deposit > 0 AND substr(j.deposit_paid_at, 1, ?) = ?`
    ).bind(len, period).all()).results;
    for (const j of deps) docs.push({ day: j.deposit_paid_at, row: [j.deposit_no, czDay(j.deposit_at), czDay(j.deposit_due), czDay(j.deposit_paid_at), METHOD[j.deposit_method] || "", ...who(j),
      `Záloha: ${j.title || ""}`, "", "", j.deposit, "zaplaceno", "zálohová faktura", "", "", j.invoice_no || ""] });
    const crs = (await env.DB.prepare(
      `SELECT cn.*, j.invoice_no, j.title, j.address, c.name AS client_name, c.ico AS client_ico, c.dic AS client_dic, c.phone AS client_phone, c.email AS client_email, c.address AS client_address
       FROM credit_notes cn JOIN jobs j ON j.id = cn.job_id LEFT JOIN clients c ON c.id = j.client_id WHERE j.deleted_at IS NULL AND substr(cn.created_at, 1, ?) = ?`
    ).bind(len, period).all()).results;
    for (const c of crs) docs.push({ day: c.created_at, row: [c.no, czDay(c.created_at), "", czDay(c.refund_at), c.refund_method ? METHOD[c.refund_method] || "" : "", ...who(c),
      `Dobropis: ${c.reason}`, "", "", -c.amount, c.refund_at ? `vráceno ${c.refund_amount} Kč` : "", "dobropis", "", "", c.invoice_no || ""] });
    docs.sort((a, b) => String(a.day).localeCompare(String(b.day)));
    rows = [["Číslo faktury", "Datum vystavení", "Datum splatnosti", "Datum úhrady", "Způsob úhrady", "Odběratel", "IČO", "DIČ", "Telefon", "E-mail", "Adresa", "Zakázka", "Práce Kč", "Materiál Kč", "Celkem Kč", "Stav",
      "Typ dokladu", "Odečtena záloha Kč", "Dobropisy Kč", "K faktuře"]].concat(docs.map((d) => d.row));
  } else {
    const CAT_CZ = { fuel: "Pohonné hmoty", car: "Auto (servis, pneu, STK)", tool: "Nářadí", material: "Materiál na sklad", phone: "Telefon, internet", insurance: "Pojištění", social: "Sociální a zdravotní pojištění", rent: "Nájem", ads: "Reklama", accounting: "Účetní", other: "Ostatní" };
    const JOB_CZ = { fuel: "Pohonné hmoty", parking: "Parkování", mat: "Materiál (nákup)", tool: "Nářadí / půjčovné", other: "Ostatní" };
    const exp = (await env.DB.prepare("SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id WHERE substr(e.day, 1, ?) = ? ORDER BY e.day").bind(len, period).all()).results;
    const jobs = (await env.DB.prepare("SELECT id, title, costs, start_at, done_at FROM jobs WHERE deleted_at IS NULL AND costs != '[]'").all()).results;
    const list = exp.map((e) => [czDay(e.day), CAT_CZ[e.category] || e.category, e.note || "", e.amount, "firma", e.user_name || ""]);
    for (const j of jobs) for (const c of JSON.parse(j.costs || "[]")) {
      const day = c.date || (j.start_at || j.done_at || "").slice(0, 10);
      if (day.slice(0, len) === period) list.push([czDay(day), JOB_CZ[c.kind] || c.kind, [c.name, `zakázka č. ${j.id} ${j.title || ""}`.trim()].filter(Boolean).join(" — "), c.amount, `zakázka ${j.id}`, ""]);
    }
    list.sort((a, b) => a[0].split(".").reverse().map((x) => x.padStart(2, "0")).join("").localeCompare(b[0].split(".").reverse().map((x) => x.padStart(2, "0")).join("")));
    rows = [["Datum", "Kategorie", "Popis", "Částka Kč", "Typ", "Zadal"]].concat(list);
  }
  await audit(env.DB, user, "export", null, null, `Вивантажив для бухгалтера: ${kind === "invoices" ? "фактури" : "витрати"} за ${period}`);
  return new Response(csv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="vas-instalater-${kind === "invoices" ? "faktury" : "vydaje"}-${period}.csv"`,
      "cache-control": "no-store"
    }
  });
});

// Change log (owner / partner). Filters: ?kind=jobs|money|stock|team, ?user=ID, ?job=ID, ?before=ID (older page)
route("GET", "audit", async ({ env, user, url }) => {
  if (!canSeeMoney(user)) return fail(403, "Журнал бачить лише власник або партнер");
  const where = [], args = [];
  const KIND = {
    jobs: "entity IN ('job', 'client', 'calc')",
    money: "(action IN ('job.paid', 'job.unpaid', 'job.finish', 'job.pay_reminded', 'job.quote_accepted', 'export') OR entity IN ('cash', 'expense', 'payout'))",
    stock: "entity IN ('stock', 'catalog')",
    team: "entity IN ('team', 'settings')"
  };
  const k = url.searchParams.get("kind");
  if (KIND[k]) where.push(KIND[k]);
  if (int(url.searchParams.get("user"))) { where.push("user_id = ?"); args.push(int(url.searchParams.get("user"))); }
  if (int(url.searchParams.get("job"))) { where.push("entity = 'job' AND entity_id = ?"); args.push(int(url.searchParams.get("job"))); }
  if (int(url.searchParams.get("before"))) { where.push("id < ?"); args.push(int(url.searchParams.get("before"))); }
  const { results } = await env.DB.prepare(
    `SELECT id, at, user_id, user_name, action, entity, entity_id, text FROM audit_log${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT 101`
  ).bind(...args).all();
  return json({ list: results.slice(0, 100), more: results.length > 100 });
});

// Days off and holidays (whole days). Everyone sees them; a worker adds and removes only his own.
route("GET", "absences", async ({ env, url }) => {
  const from = isDate(url.searchParams.get("from")) ? url.searchParams.get("from") : addDaysIso(pragueNow().date, -31);
  const to = isDate(url.searchParams.get("to")) ? url.searchParams.get("to") : addDaysIso(pragueNow().date, 366);
  const { results } = await env.DB.prepare(
    "SELECT a.*, u.name, u.color FROM absences a JOIN users u ON u.id = a.user_id WHERE a.date_to >= ? AND a.date_from <= ? ORDER BY a.date_from"
  ).bind(from, to).all();
  return json(results);
});
route("POST", "absences", async ({ env, user, request }) => {
  const b = await body(request);
  const who = canSeeMoney(user) ? int(b.user_id) || user.id : user.id;
  const u = await env.DB.prepare("SELECT id, name FROM users WHERE id = ?").bind(who).first();
  if (!u) return fail(400, "Виберіть людину");
  const from = b.date_from, to = b.date_to || b.date_from;
  if (!isDate(from) || !isDate(to)) return fail(400, "Вкажіть дати");
  if (to < from) return fail(400, "Кінець раніше за початок");
  if (Date.parse(to) - Date.parse(from) > 366 * DAY) return fail(400, "Не довше року");
  const r = await env.DB.prepare("INSERT INTO absences(user_id, date_from, date_to, note) VALUES (?, ?, ?, ?) RETURNING id").bind(u.id, from, to, str(b.note, 80)).first();
  await audit(env.DB, user, "absence.add", "team", u.id, `${u.name}: не працює ${shortWhen(from)}${to !== from ? `–${shortWhen(to)}` : ""}${str(b.note, 80) ? ` (${str(b.note, 80)})` : ""}`);
  // Planned jobs of that person in those days
  const clash = (await env.DB.prepare(
    "SELECT id, title, start_at FROM jobs WHERE worker_id = ? AND deleted_at IS NULL AND status IN ('new', 'planned') AND substr(start_at, 1, 10) BETWEEN ? AND ? ORDER BY start_at"
  ).bind(u.id, from, to).all()).results;
  return json({ id: r.id, warnings: clash.map((j) => `${firstName(u.name)} має виклик ${shortWhen(j.start_at)} — ${j.title || "Виклик"} (№${j.id}): передайте його іншому`) });
});
route("DELETE", "absences/:id", async ({ env, user, params }) => {
  const a = await env.DB.prepare("SELECT a.*, u.name FROM absences a JOIN users u ON u.id = a.user_id WHERE a.id = ?").bind(params.id).first();
  if (!a) return fail(404, "Не знайдено");
  if (!canSeeMoney(user) && a.user_id !== user.id) return fail(403, "Можна прибрати лише свої вихідні");
  await env.DB.prepare("DELETE FROM absences WHERE id = ?").bind(a.id).run();
  await audit(env.DB, user, "absence.delete", "team", a.user_id, `${a.name}: скасовано вихідні ${shortWhen(a.date_from)}${a.date_to !== a.date_from ? `–${shortWhen(a.date_to)}` : ""}`);
  return json({ ok: true });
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
const ROLE_UA = { owner: "власник", partner: "партнер", master: "майстер" };
route("GET", "team", async ({ env, user }) => {
  const money = canSeeMoney(user);
  const users = (await env.DB.prepare(`SELECT id, name, phone, role, color, field${money ? ", pay_type, pay_rate" : ""} FROM users ORDER BY id`).all()).results;
  const invites = user.role === "owner" ? (await env.DB.prepare("SELECT token, role, name, phone, created_at FROM invites WHERE used_by IS NULL ORDER BY created_at DESC").all()).results : [];
  return json({ users, invites });
});
route("POST", "team/invite", async ({ env, user, request }) => {
  if (user.role !== "owner") return fail(403, "Запрошувати може лише власник");
  const b = await body(request);
  const t = token(12);
  const role = b.role === "partner" ? "partner" : "master";
  await env.DB.prepare("INSERT INTO invites(token, role, name, phone, created_by) VALUES (?, ?, ?, ?, ?)")
    .bind(t, role, str(b.name, 80), str(b.phone, 40), user.id).run();
  await audit(env.DB, user, "team.invite", "team", null, `Створив запрошення: ${str(b.name, 80) || "без імені"} (${ROLE_UA[role]})`);
  return json({ token: t });
});
route("DELETE", "team/invite/:token", async ({ env, user, params }) => {
  if (user.role !== "owner") return fail(403, "Немає доступу");
  const inv = await env.DB.prepare("SELECT name FROM invites WHERE token = ? AND used_by IS NULL").bind(params.token).first();
  await env.DB.prepare("DELETE FROM invites WHERE token = ? AND used_by IS NULL").bind(params.token).run();
  if (inv) await audit(env.DB, user, "team.invite_delete", "team", null, `Скасував запрошення: ${inv.name || "без імені"}`);
  return json({ ok: true });
});
route("PATCH", "team/:id", async ({ env, user, request, params }) => {
  if (user.role !== "owner") return fail(403, "Немає доступу");
  const b = await body(request);
  if (Number(params.id) === user.id && b.role && b.role !== "owner") return fail(400, "Власник не може зняти роль сам собі");
  const before = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(params.id).first();
  if (!before) return fail(404, "Не знайдено");
  const role = ["partner", "master", "owner"].includes(b.role) ? b.role : null;
  const payType = ["none", "hour", "percent"].includes(b.pay_type) ? b.pay_type : null;
  const rate = b.pay_rate == null || b.pay_rate === "" ? null : Math.max(0, Math.min(payType === "percent" || (!payType && before.pay_type === "percent") ? 100 : 100000, Number(String(b.pay_rate).replace(",", ".")) || 0));
  const field = "field" in b ? (b.field ? 1 : 0) : null;
  await env.DB.prepare("UPDATE users SET role = COALESCE(?, role), color = COALESCE(?, color), pay_type = COALESCE(?, pay_type), pay_rate = COALESCE(?, pay_rate), field = COALESCE(?, field) WHERE id = ?")
    .bind(role, /^#[0-9a-fA-F]{6}$/.test(b.color || "") ? b.color : null, payType, rate, field, params.id).run();
  const after = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(params.id).first();
  const PAY = (u) => (u.pay_type === "hour" ? `${kc(u.pay_rate)} за годину` : u.pay_type === "percent" ? `${String(u.pay_rate).replace(".", ",")} % від робіт` : "без ставки");
  const what = [];
  if (after.role !== before.role) what.push(`роль: ${ROLE_UA[before.role]} → ${ROLE_UA[after.role]}`);
  if (after.pay_type !== before.pay_type || after.pay_rate !== before.pay_rate) what.push(`оплата: ${PAY(before)} → ${PAY(after)}`);
  if (after.field !== before.field) what.push(after.field ? "їздить на виклики" : "не їздить на виклики");
  if (what.length) await audit(env.DB, user, "team.update", "team", after.id, `${after.name}: ${what.join("; ")}`);
  return json({ ok: true });
});
route("DELETE", "team/:id", async ({ env, user, params }) => {
  if (user.role !== "owner" || Number(params.id) === user.id) return fail(403, "Немає доступу");
  const u = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(params.id).first();
  if (!u) return fail(404, "Не знайдено");
  await env.DB.prepare("UPDATE jobs SET worker_id = NULL WHERE worker_id = ?").bind(params.id).run();
  // The used invite points at the person: without it the database would refuse to delete them
  await env.DB.prepare("DELETE FROM invites WHERE used_by = ?").bind(params.id).run();
  await env.DB.prepare("UPDATE invites SET created_by = NULL WHERE created_by = ?").bind(params.id).run();
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(params.id).run();
  await audit(env.DB, user, "team.remove", "team", Number(params.id), `Прибрав з команди: ${u.name}. Його виклики тепер «без майстра»`);
  return json({ ok: true });
});

// --- calculations («Розрахунок»): saved per object, linked to a job / client, the whole team sees them ---
const CALC_MAX = 300000;
const CALC_LIST = `SELECT k.id, k.title, k.job_id, k.client_id, k.ver, k.created_by, k.updated_at, k.report_at, k.public_token,
  c.name AS client_name, j.title AS job_title, j.address AS job_address, u.name AS updated_by_name
  FROM calcs k LEFT JOIN clients c ON c.id = k.client_id LEFT JOIN jobs j ON j.id = k.job_id LEFT JOIN users u ON u.id = k.updated_by
  WHERE k.deleted_at IS NULL`;
const calcName = (k) => `«${k.title || "Розрахунок"}»`;
function calcData(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "Немає даних розрахунку" };
  const s = JSON.stringify(v);
  return s.length > CALC_MAX ? { error: "Розрахунок завеликий для збереження" } : { json: s };
}
async function calcLinks(env, b) {
  const jobId = int(b.job_id) || null;
  let clientId = int(b.client_id) || null;
  if (jobId) {
    const j = await env.DB.prepare("SELECT client_id FROM jobs WHERE id = ? AND deleted_at IS NULL").bind(jobId).first();
    if (!j) return { error: "Заявку не знайдено" };
    if (!clientId) clientId = j.client_id || null;
  }
  if (clientId && !(await env.DB.prepare("SELECT id FROM clients WHERE id = ?").bind(clientId).first())) return { error: "Клієнта не знайдено" };
  return { jobId, clientId };
}
async function loadCalc(env, id) {
  return env.DB.prepare(CALC_LIST.replace("SELECT k.id", "SELECT k.data, k.report, k.id") + " AND k.id = ?").bind(id).first();
}

route("GET", "calcs", async ({ env, url }) => {
  let q = CALC_LIST;
  const args = [], job = int(url.searchParams.get("job")), client = int(url.searchParams.get("client")), text = str(url.searchParams.get("q"), 60);
  if (job) { q += " AND k.job_id = ?"; args.push(job); }
  if (client) { q += " AND (k.client_id = ? OR j.client_id = ?)"; args.push(client, client); }
  if (text) { q += " AND (k.title LIKE ? OR c.name LIKE ? OR j.address LIKE ?)"; args.push(`%${text}%`, `%${text}%`, `%${text}%`); }
  return json((await env.DB.prepare(q + " ORDER BY k.updated_at DESC, k.id DESC LIMIT 200").bind(...args).all()).results);
});

// the firm's coefficient «real consumption ÷ calculated» from every calculation with the bills filled in
route("GET", "calcs/calibration", async ({ env }) => {
  const rows = (await env.DB.prepare(CALC_LIST.replace("SELECT k.id", "SELECT k.data, k.id") + ` AND k.data LIKE '%"bills"%' ORDER BY k.updated_at DESC LIMIT 500`).all()).results;
  const list = [];
  for (const r of rows) {
    let b = null;
    try { b = JSON.parse(r.data || "{}").cost?.bills; } catch { b = null; }
    const k = Number(b?.k);
    if (!b || !Number.isFinite(k) || k < 0.2 || k > 3) continue;
    list.push({ id: r.id, title: r.title, client_name: r.client_name, job_address: r.job_address, k: Math.round(k * 1000) / 1000, fuel: str(b.fuel, 12), amount: Number(b.amount) || 0, updated_at: r.updated_at });
  }
  const ks = list.map((x) => x.k).sort((a, b) => a - b), n = ks.length;
  const median = n ? (n % 2 ? ks[(n - 1) / 2] : (ks[n / 2 - 1] + ks[n / 2]) / 2) : null;
  const mean = n ? ks.reduce((a, b) => a + b, 0) / n : null;
  return json({ list, n, median: median == null ? null : Math.round(median * 1000) / 1000, mean: mean == null ? null : Math.round(mean * 1000) / 1000 });
});

route("GET", "calcs/:id", async ({ env, params }) => {
  const k = await loadCalc(env, params.id);
  if (!k) return fail(404, "Розрахунок не знайдено");
  k.data = JSON.parse(k.data || "{}");
  k.report = !!k.report;
  return json(k);
});

route("POST", "calcs", async ({ env, user, request }) => {
  const b = await body(request);
  const d = calcData(b.data);
  if (d.error) return fail(400, d.error);
  const l = await calcLinks(env, b);
  if (l.error) return fail(404, l.error);
  const title = str(b.title, 120) || "Розрахунок";
  const k = await env.DB.prepare(
    "INSERT INTO calcs(title, job_id, client_id, data, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, ver, updated_at"
  ).bind(title, l.jobId, l.clientId, d.json, user.id, user.id).first();
  await audit(env.DB, user, "calc.create", "calc", k.id, `Зберіг розрахунок ${calcName({ title })}` + (l.jobId ? ` до заявки №${l.jobId}` : ""));
  return json({ id: k.id, ver: k.ver, updated_at: k.updated_at, job_id: l.jobId, client_id: l.clientId });
});

// ver = the version the app last loaded: if somebody saved in between, 409 and nothing is overwritten
route("PATCH", "calcs/:id", async ({ env, user, request, params }) => {
  const k = await env.DB.prepare("SELECT * FROM calcs WHERE id = ? AND deleted_at IS NULL").bind(params.id).first();
  if (!k) return fail(404, "Розрахунок не знайдено");
  const b = await body(request);
  const conflict = async () => {
    const now = await env.DB.prepare("SELECT k.ver, k.updated_at, u.name FROM calcs k LEFT JOIN users u ON u.id = k.updated_by WHERE k.id = ?").bind(k.id).first();
    return json({ error: `Цей розрахунок щойно зберіг ${now.name || "інший користувач"} (${shortWhen(now.updated_at)} UTC). Відкрийте свіжу версію або збережіть свою поверх.`,
      conflict: true, ver: now.ver, updated_by_name: now.name || null, updated_at: now.updated_at }, 409);
  };
  if (b.ver != null && !b.force && int(b.ver) !== k.ver) return conflict();
  const set = [], args = [];
  const put = (col, val) => { set.push(`${col} = ?`); args.push(val); };
  if ("title" in b) put("title", str(b.title, 120) || "Розрахунок");
  if ("data" in b) { const d = calcData(b.data); if (d.error) return fail(400, d.error); put("data", d.json); }
  let linked = null;
  if ("job_id" in b || "client_id" in b) {
    const l = await calcLinks(env, { job_id: "job_id" in b ? b.job_id : k.job_id, client_id: "client_id" in b ? b.client_id : (int(b.job_id) ? null : k.client_id) });
    if (l.error) return fail(404, l.error);
    put("job_id", l.jobId); put("client_id", l.clientId);
    if (l.jobId !== k.job_id) linked = l.jobId;
  }
  if (!set.length) return json({ ver: k.ver, updated_at: k.updated_at });
  const r = await env.DB.prepare(`UPDATE calcs SET ${set.join(", ")}, ver = ver + 1, updated_by = ?, updated_at = datetime('now') WHERE id = ? AND ver = ? RETURNING ver, updated_at, job_id, client_id`)
    .bind(...args, user.id, k.id, k.ver).first();
  if (!r) return conflict();
  if (linked) await audit(env.DB, user, "calc.update", "calc", k.id, `Привʼязав розрахунок ${calcName({ title: b.title || k.title })} до заявки №${linked}`);
  return json(r);
});

route("DELETE", "calcs/:id", async ({ env, user, params }) => {
  const k = await env.DB.prepare("SELECT * FROM calcs WHERE id = ? AND deleted_at IS NULL").bind(params.id).first();
  if (!k) return fail(404, "Розрахунок не знайдено");
  if (!canSeeMoney(user) && k.created_by !== user.id) return fail(403, "Видалити може той, хто створив розрахунок, або власник");
  await env.DB.prepare("UPDATE calcs SET deleted_at = datetime('now'), public_token = NULL WHERE id = ?").bind(k.id).run();
  await audit(env.DB, user, "calc.delete", "calc", k.id, `Видалив розрахунок ${calcName(k)}`);
  return json({ ok: true });
});

// Photo of a paper plan under the drawing («План будинку» → «План з фото»): one picture per storey, already
// straightened in the app. Key = the app's own random id, so the picture can be taken before the calc is saved.
const UNDER_KEY = /^[a-z0-9]{6,20}$/;
route("POST", "calcs/:id/underlay", async ({ env, request, params }) => {
  if (!env.PHOTOS) return fail(501, "Сховище фото (R2) не підключене");
  const k = await env.DB.prepare("SELECT id FROM calcs WHERE id = ? AND deleted_at IS NULL").bind(params.id).first();
  if (!k) return fail(404, "Розрахунок не знайдено");
  const form = await request.formData();
  const key = String(form.get("key") || ""), file = form.get("file");
  if (!UNDER_KEY.test(key)) return fail(400, "Неправильний ключ фото");
  if (!file || typeof file !== "object" || !file.size) return fail(400, "Немає файлу");
  if (file.size > 5 * 1024 * 1024) return fail(413, "Фото завелике");
  const type = /^image\/(jpeg|png|webp)$/.test(file.type) ? file.type : "image/jpeg";
  await env.PHOTOS.put(`calcs/${k.id}/under-${key}`, file.stream(), { httpMetadata: { contentType: type } });
  return json({ ok: true, key });
});
route("GET", "calcs/:id/underlay/:key", async ({ env, params }) => {
  if (!UNDER_KEY.test(params.key)) return fail(404, "Фото не знайдено");
  const k = await env.DB.prepare("SELECT id FROM calcs WHERE id = ? AND deleted_at IS NULL").bind(params.id).first();
  if (!k) return fail(404, "Розрахунок не знайдено");
  const obj = env.PHOTOS && (await env.PHOTOS.get(`calcs/${k.id}/under-${params.key}`));
  if (!obj) return fail(404, "Фото не знайдено");
  return new Response(obj.body, { headers: { "content-type": (obj.httpMetadata && obj.httpMetadata.contentType) || "image/jpeg", "cache-control": "private, max-age=86400" } });
});

// The Czech document for the client: a snapshot of the results, opened by a link
route("POST", "calcs/:id/report", async ({ env, user, request, params }) => {
  const k = await env.DB.prepare("SELECT * FROM calcs WHERE id = ? AND deleted_at IS NULL").bind(params.id).first();
  if (!k) return fail(404, "Розрахунок не знайдено");
  const b = await body(request);
  let rep;
  try { rep = cleanReport(b.report); } catch (e) { return fail(400, e.message); }
  rep.rev = ((k.report && JSON.parse(k.report).rev) || 0) + 1;
  const s = JSON.stringify(rep);
  if (s.length > REPORT_MAX) return fail(413, "Документ завеликий — приберіть частину креслень або список матеріалів");
  const t = k.public_token || token(16);
  const r = await env.DB.prepare("UPDATE calcs SET report = ?, report_at = datetime('now'), report_by = ?, public_token = ? WHERE id = ? RETURNING report_at")
    .bind(s, user.id, t, k.id).first();
  await audit(env.DB, user, "calc.report", "calc", k.id, `Склав документ «Technická zpráva» TZ-${k.id}${rep.rev > 1 ? "/" + rep.rev : ""} до розрахунку ${calcName(k)}`);
  return json({ public_token: t, report_at: r.report_at, rev: rep.rev, number: `TZ-${k.id}${rep.rev > 1 ? "/" + rep.rev : ""}` });
});

route("GET", "public/vypocet/:token", async ({ env, params }) => {
  const k = await env.DB.prepare("SELECT id, report, report_at FROM calcs WHERE public_token = ? AND deleted_at IS NULL AND report IS NOT NULL").bind(params.token).first();
  if (!k) return new Response("Dokument nenalezen", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(renderCalcReport({ calc: k, report: JSON.parse(k.report), settings: await getSettings(env), drawingsHref: `/api/app/public/vypocet/${params.token}/vykresy` }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

route("GET", "public/vypocet/:token/vykresy", async ({ env, params }) => {
  const k = await env.DB.prepare("SELECT id, report, report_at FROM calcs WHERE public_token = ? AND deleted_at IS NULL AND report IS NOT NULL").bind(params.token).first();
  if (!k) return new Response("Dokument nenalezen", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(renderCalcDrawings({ calc: k, report: JSON.parse(k.report), settings: await getSettings(env), back: `/api/app/public/vypocet/${params.token}` }), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" }
  });
}, { public: true });

// Norm-hours against real time: done jobs whose estimate came from norms (items with norm_h)
// and whose time was measured on site. The median of actual / planned is the suggested coefficient.
route("GET", "norms/calibration", async ({ env, user }) => {
  if (!canSeeMoney(user)) return fail(403, "Немає доступу");
  const { results } = await env.DB.prepare(
    "SELECT id, title, items, time_log, done_at FROM jobs WHERE deleted_at IS NULL AND status IN ('done', 'paid') AND done_at >= datetime('now', '-400 days') ORDER BY done_at DESC LIMIT 500"
  ).all();
  const jobs = [];
  for (const j of results) {
    const planned = JSON.parse(j.items || "[]").reduce((s, it) => s + (it.kind === "work" && Number(it.norm_h) > 0 ? Number(it.norm_h) * (Number(it.qty) || 0) : 0), 0);
    const actual = JSON.parse(j.time_log || "[]").reduce((s, x) => {
      const a = Date.parse(x.start), e = Date.parse(x.end);
      return s + (a && e && e > a && e - a < 16 * 3600000 ? (e - a) / 3600000 : 0);
    }, 0);
    if (planned >= 0.5 && actual >= 0.25) jobs.push({ id: j.id, title: j.title, day: String(j.done_at || "").slice(0, 10), planned: Math.round(planned * 100) / 100, actual: Math.round(actual * 100) / 100, ratio: Math.round(actual / planned * 100) / 100 });
  }
  const sorted = jobs.map((x) => x.ratio).sort((a, b) => a - b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null;
  const s = await getSettings(env);
  return json({ jobs: jobs.slice(0, 60), count: jobs.length, median: median == null ? null : Math.round(median * 100) / 100, suggest: median == null ? null : Math.min(2, Math.max(0.5, Math.round(median * 20) / 20)), norm_k: Number(s.norm_k) || 1 });
});

// --- settings (firm data for invoices, QR payment, review link) ---
const SETTING_KEYS = ["firm", "owner_name", "ico", "address", "phone", "email", "iban", "account", "review_link", "dph", "warranty", "sms_lang", "logo", "brand", "tech_cert",
  "booking_on", "booking_days", "booking_windows", "booking_ahead", "booking_capacity", "booking_lead", "due_days",
  "hour_rate", "norm_k", "norms", "energy"];
const SETTING_UA = { firm: "назва фірми", owner_name: "імʼя", ico: "IČO", address: "адреса", phone: "телефон", email: "e-mail", iban: "IBAN", account: "номер рахунку",
  review_link: "посилання на відгуки", dph: "платник DPH", warranty: "гарантія", sms_lang: "мова SMS", logo: "логотип", brand: "колір", tech_cert: "посвідчення",
  booking_on: "онлайн-запис", booking_days: "робочі дні", booking_windows: "часові вікна", booking_ahead: "днів наперед", booking_capacity: "заявок на вікно",
  booking_lead: "годин до початку", due_days: "термін оплати фактури",
  hour_rate: "ставка за годину", norm_k: "коефіцієнт норм", norms: "нормо-години", energy: "ціни енергії" };
// {"key": number} for the norm-hours table and the energy prices; anything else is dropped
function numMap(v, maxKeys, maxVal) {
  let o = v;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { o = null; } }
  if (!o || typeof o !== "object" || Array.isArray(o)) return "";
  const out = {};
  for (const [k, x] of Object.entries(o).slice(0, maxKeys)) {
    const n = Number(String(x).replace(",", "."));
    if (/^[a-z0-9_]{1,32}$/.test(k) && Number.isFinite(n) && n >= 0 && n <= maxVal) out[k] = Math.round(n * 1000) / 1000;
  }
  return Object.keys(out).length ? JSON.stringify(out) : "";
}
// --- backup (owner): all business data as one JSON file. Passwords, sessions, invite links
// and server keys are left out; photo files stay in R2 (only their list is included).
route("GET", "backup", async ({ env, user }) => {
  if (user.role !== "owner") return fail(403, "Резервну копію може завантажити лише власник");
  const tables = {
    users: "SELECT id, name, phone, email, role, color, pay_type, pay_rate, field, created_at FROM users",
    clients: "SELECT * FROM clients", jobs: "SELECT * FROM jobs", photos: "SELECT * FROM photos",
    catalog: "SELECT * FROM catalog", stock: "SELECT * FROM stock", equipment: "SELECT * FROM equipment",
    notes: "SELECT * FROM notes", settings: "SELECT * FROM settings",
    expenses: "SELECT * FROM expenses", payouts: "SELECT * FROM payouts", absences: "SELECT * FROM absences", audit_log: "SELECT * FROM audit_log", calcs: "SELECT * FROM calcs",
    credit_notes: "SELECT * FROM credit_notes", showcase: "SELECT * FROM showcase"
  };
  const data = { app: "Váš Instalatér", exported_at: new Date().toISOString(), tables: {} };
  for (const [name, sql] of Object.entries(tables)) data.tables[name] = (await env.DB.prepare(sql).all()).results;
  const day = data.exported_at.slice(0, 10);
  await audit(env.DB, user, "backup", "settings", null, "Завантажив резервну копію бази");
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
  const before = await getSettings(env), changed = [];
  for (const k of SETTING_KEYS) if (k in b) {
    let v = k === "logo" ? "" : str(b[k], 300) || "";
    if (k === "iban") v = v.replace(/\s/g, "").toUpperCase();
    if (k === "logo") v = typeof b.logo === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo) && b.logo.length < 250000 ? b.logo : "";
    if (k === "brand") v = /^#[0-9a-fA-F]{6}$/.test(v) ? v : "";
    if (k === "due_days") v = /^\d{1,3}$/.test(v) && Number(v) <= 120 ? String(Number(v)) : "14";
    if (k === "hour_rate") v = /^\d{1,5}$/.test(v) && Number(v) <= 20000 ? String(Number(v)) : "";
    if (k === "norm_k") { const n = Number(v.replace(",", ".")); v = Number.isFinite(n) && n >= 0.5 && n <= 2 ? String(Math.round(n * 100) / 100) : ""; }
    if (k === "norms") v = numMap(b.norms, 300, 500);
    if (k === "energy") v = numMap(b.energy, 60, 10000000);
    await env.DB.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)").bind(k, v).run();
    if ((before[k] ?? "") !== v) changed.push(SETTING_UA[k] || k);
  }
  if (changed.length) await audit(env.DB, user, "settings.update", "settings", null, `Змінив налаштування: ${changed.join(", ")}`);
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
  // A client has just confirmed an estimate
  const q = await env.DB.prepare(
    `SELECT j.id, j.title, j.quote_accepted_total, c.name AS client_name FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.deleted_at IS NULL AND j.quote_accepted_at >= datetime('now', '-10 minutes')${jobVisibility(user)} ORDER BY j.quote_accepted_at DESC LIMIT 1`
  ).first();
  const cs = user.lang === "cs";
  // A client has just written a review or allowed photos on the website (owner / partner decide what to publish)
  if (canSeeMoney(user)) {
    const w = await env.DB.prepare(
      `SELECT s.kind, s.stars, s.job_id, j.title, c.name AS client_name FROM showcase s JOIN jobs j ON j.id = s.job_id LEFT JOIN clients c ON c.id = j.client_id
       WHERE j.deleted_at IS NULL AND (s.created_at >= datetime('now', '-10 minutes') OR s.consent_at >= datetime('now', '-10 minutes')) ORDER BY s.id DESC LIMIT 1`
    ).first();
    if (w && !(q && q.id === w.job_id)) {
      const t = w.kind === "review" ? (cs ? `Nové hodnocení ${"★".repeat(w.stars || 0)}` : `Новий відгук ${"★".repeat(w.stars || 0)}`) : (cs ? "Klient povolil fotky na web" : "Клієнт дозволив фото на сайт");
      return json({ title: t, body: [w.client_name, w.title].filter(Boolean).join(" · "), url: "/app/#/web", tag: `web-${w.job_id}` });
    }
  }
  if (q) return json({ title: cs ? "Klient potvrdil rozpočet" : "Клієнт підтвердив кошторис", body: [q.client_name, q.title, kc(q.quote_accepted_total)].filter(Boolean).join(" · "), url: `/app/#/job/${q.id}`, tag: `quote-${q.id}` });
  const j = await env.DB.prepare(
    `SELECT j.id, j.title, j.address, j.worker_id, j.status, c.name AS client_name, (SELECT COUNT(*) FROM photos p WHERE p.job_id = j.id AND p.kind='client') AS photos
     FROM jobs j LEFT JOIN clients c ON c.id = j.client_id
     WHERE j.deleted_at IS NULL AND (j.status = 'new' OR (j.worker_id = ? AND j.status = 'planned')) ORDER BY (j.status = 'new') DESC, j.id DESC LIMIT 1`
  ).bind(user.id).first();
  if (!j) return json({ title: "Váš Instalatér", body: cs ? "Je tu novinka" : "Є оновлення", url: "/app/" });
  const isNew = j.status === "new";
  return json({
    title: isNew ? (cs ? "Nová poptávka z webu" : "Нова заявка з сайту") : (cs ? "Byl vám předán výjezd" : "Вам передали виклик"),
    body: [j.address, j.title, j.photos ? `${j.photos} ${cs ? "foto" : "фото"}` : ""].filter(Boolean).join(" · "),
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
