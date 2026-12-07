// Cloudflare Pages Function: POST /api/lead
// Every website request:
//   1. is saved to the app database (D1 binding "DB") with its photos (R2 binding "PHOTOS"),
//   2. wakes the phones that have the app installed (Web Push, if VAPID keys are set),
//   3. is sent to Telegram (TG_BOT_TOKEN + TG_CHAT_ID), as before.
// Anything not configured is simply skipped. The request counts as received
// if it was saved to the database or delivered to Telegram.
import { pushAll } from "../../shared/push.js";
import { audit } from "../../shared/audit.js";
import { slotStillFree } from "../../shared/booking.js";
import { clientIp, allow } from "../../shared/ratelimit.js";
import { classifyLead, LEAD_CZ } from "../../shared/lead-source.js";

const FIELDS = [
  ["jmeno", "👤 Jméno"],
  ["telefon", "📞 Telefon"],
  ["problem", "🔧 Problém"],
  ["adresa", "📍 Adresa"],
  ["popis", "📝 Popis"],
  ["termin_text", "🗓 Termín"],
  ["stranka", "🌐 Stránka"]
];

const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

// Cloudflare Turnstile (anti-spam check in the form). Checked only when the TURNSTILE_SECRET secret is set.
async function turnstileOk(env, token, ip) {
  if (!token) return false;
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const j = await r.json();
    return !!j.success;
  } catch (e) {
    console.log("turnstile check failed", e && e.message);
    return false;
  }
}

const clean = (v, max) => String(v ?? "").replace(/[<>&]/g, "").trim().slice(0, max);
const rand = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

function langOf(page) {
  if (String(page).startsWith("/uk/")) return "ua";
  if (String(page).startsWith("/en/")) return "en";
  return "cz";
}

// The ad parameters of the visit (utm_*, the name of a click id) and the site the visitor came from → one channel
function leadOf(form, host) {
  const f = {};
  for (const k of ["source", "medium", "campaign", "content", "term", "click", "ref"]) f[k] = clean(form.get(`src_${k}`), 200);
  return classifyLead(f, host);
}

async function saveToDb(env, form, photos, slot, lead) {
  const name = clean(form.get("jmeno"), 120) || "Klient z webu";
  const phone = clean(form.get("telefon"), 40);
  const digits = phone.replace(/\D/g, "");
  const address = clean(form.get("adresa"), 200);
  const page = clean(form.get("stranka"), 200);
  const problem = clean(form.get("problem"), 200);
  const popis = clean(form.get("popis"), 1500);

  // Same phone number = same client (last 9 digits, so +420 or not does not matter)
  const key = digits.slice(-9);
  let client = await env.DB.prepare("SELECT id FROM clients WHERE substr(phone_digits, -9) = ? LIMIT 1").bind(key).first();
  if (!client) {
    client = await env.DB.prepare(
      "INSERT INTO clients(name, phone, phone_digits, address, lang) VALUES (?, ?, ?, ?, ?) RETURNING id"
    ).bind(name, phone, digits, address, langOf(page)).first();
  } else if (address) {
    await env.DB.prepare("UPDATE clients SET address = COALESCE(NULLIF(address,''), ?) WHERE id = ?").bind(address, client.id).run();
  }

  const urgent = /havári|únik|аварі|протік|leak|emergency/i.test(problem + " " + popis) ? 1 : 0;
  const job = await env.DB.prepare(
    `INSERT INTO jobs(client_id, source, status, title, description, address, urgent, page, start_at, preferred, lead_src, lead_info)
     VALUES (?, 'web', 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(client.id, problem || popis.slice(0, 80) || "Poptávka z webu", popis, address, urgent, page, slot.start, slot.text,
    lead.src, lead.info ? JSON.stringify(lead.info) : null).first();

  let saved = 0;
  if (env.PHOTOS) {
    for (const file of photos) {
      const k = `jobs/${job.id}/client-${rand()}`;
      await env.PHOTOS.put(k, file.stream(), { httpMetadata: { contentType: file.type || "image/jpeg" } });
      await env.DB.prepare("INSERT INTO photos(job_id, kind, r2_key, content_type) VALUES (?, 'client', ?, ?)")
        .bind(job.id, k, file.type || "image/jpeg").run();
      saved++;
    }
  }
  await audit(env.DB, { name: "Сайт" }, "job.create", "job", job.id,
    `Нова заявка з сайту №${job.id} «${problem || popis.slice(0, 80) || "Poptávka z webu"}» від ${name}` + (slot.start ? `, час ${slot.start.slice(8, 10)}.${slot.start.slice(5, 7)}. ${slot.start.slice(11, 16)}` : "") + (saved ? `, фото: ${saved}` : ""));
  return { jobId: job.id, photos: saved };
}

async function sendTelegram(env, form, photoCount, slot, lead) {
  const lines = [`<b>${clean(form.get("subject"), 120) || "Nová poptávka"}</b>`];
  for (const [key, label] of FIELDS) {
    const v = clean(form.get(key), key === "popis" ? 1500 : 200);
    if (v) lines.push(`${label}: ${v}`);
  }
  if (lead && lead.src !== "web") lines.push(`📣 Zdroj: ${LEAD_CZ[lead.src]}${lead.info && lead.info.campaign ? ` · kampaň ${lead.info.campaign}` : lead.info && lead.info.ref ? ` · ${lead.info.ref}` : ""}`);
  if (photoCount) lines.push(`📷 Fotky: ${photoCount} (v aplikaci)`);
  if (slot && slot.taken) lines.push(`⚠️ Termín nezapsán: ${slot.text}`);
  const res = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TG_CHAT_ID, text: lines.join("\n"), parse_mode: "HTML", disable_web_page_preview: true })
  });
  return res.ok;
}

export async function onRequestPost({ request, env, waitUntil }) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const hasTg = !!(env.TG_BOT_TOKEN && env.TG_CHAT_ID);
  if (!env.DB && !hasTg) return json({ success: false, reason: "not-configured" }, 501);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ success: false, reason: "bad-request" }, 400);
  }

  // Honeypot: bots tick the hidden checkbox. Pretend success, send nothing.
  if (form.get("botcheck")) return json({ success: true });

  const phone = clean(form.get("telefon"), 40);
  if (!/\d{6,}/.test(phone.replace(/\D/g, ""))) return json({ success: false, reason: "phone" }, 400);

  const ip = clientIp(request);
  if (env.TURNSTILE_SECRET && !(await turnstileOk(env, String(form.get("cf-turnstile-response") || ""), ip))) {
    return json({ success: false, reason: "captcha" }, 403);
  }
  // At most 5 requests per hour from one address: real customers never need more
  if (env.DB) {
    try {
      if (!(await allow(env.DB, `lead:ip:${ip}`, 5, 3600))) return json({ success: false, reason: "rate" }, 429);
    } catch (e) { console.log("rate limit failed", e && e.message); }
  }

  const photos = form.getAll("fotky")
    .filter((f) => f && typeof f === "object" && f.size > 0 && f.size <= MAX_PHOTO_BYTES && /^image\//.test(f.type || "image/"))
    .slice(0, MAX_PHOTOS);

  let dbOk = false, tgOk = false, photoCount = 0;

  // Preferred window picked on the website: it goes into the calendar only if it is still free
  // (the request is "new" — the time is confirmed by phone). A window taken meanwhile is kept as a note.
  const termin = clean(form.get("termin"), 16);
  const terminText = clean(form.get("termin_text"), 80);
  const slot = { start: null, text: terminText || null, taken: false };
  if (termin && env.DB) {
    try {
      // So nobody can fill the calendar: one upcoming booked time per phone number, two bookings a day per address
      const digits9 = phone.replace(/\D/g, "").slice(-9);
      const already = await env.DB.prepare(
        `SELECT 1 FROM jobs j JOIN clients c ON c.id = j.client_id
         WHERE substr(c.phone_digits, -9) = ? AND j.source = 'web' AND j.status IN ('new', 'planned') AND j.deleted_at IS NULL AND j.start_at >= ? LIMIT 1`
      ).bind(digits9, new Date().toISOString().slice(0, 10)).first();
      if (already) { slot.taken = true; slot.text = `${terminText || termin} — klient už má jiný termín z webu`; }
      else if (!(await allow(env.DB, `book:ip:${ip}`, 2, 86400))) { slot.taken = true; slot.text = `${terminText || termin} — limit rezervací, domluvit telefonem`; }
      else if (await slotStillFree(env.DB, termin)) slot.start = termin;
      else { slot.taken = true; slot.text = `${terminText || termin} — obsazeno, domluvit jiný`; }
    } catch (e) { console.log("slot check failed", e && e.message); }
  }

  const lead = leadOf(form, new URL(request.url).hostname);
  if (env.DB) {
    try {
      const r = await saveToDb(env, form, photos, slot, lead);
      dbOk = true;
      photoCount = r.photos;
      waitUntil(pushAll(env));
    } catch (e) {
      console.log("DB save failed", e && e.message);
    }
  }

  if (hasTg) {
    try { tgOk = await sendTelegram(env, form, photoCount, slot, lead); } catch { tgOk = false; }
  }

  return dbOk || tgOk ? json({ success: true, slot: slot.taken ? "taken" : slot.start ? "booked" : null }) : json({ success: false, reason: "not-saved" }, 502);
}
