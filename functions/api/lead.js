// Cloudflare Pages Function: POST /api/lead
// Every website request:
//   1. is saved to the app database (D1 binding "DB") with its photos (R2 binding "PHOTOS"),
//   2. wakes the phones that have the app installed (Web Push, if VAPID keys are set),
//   3. is sent to Telegram (TG_BOT_TOKEN + TG_CHAT_ID), as before.
// Anything not configured is simply skipped. The request counts as received
// if it was saved to the database or delivered to Telegram.
import { pushAll } from "../../shared/push.js";

const FIELDS = [
  ["jmeno", "👤 Jméno"],
  ["telefon", "📞 Telefon"],
  ["problem", "🔧 Problém"],
  ["adresa", "📍 Adresa"],
  ["popis", "📝 Popis"],
  ["stranka", "🌐 Stránka"]
];

const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

const clean = (v, max) => String(v ?? "").replace(/[<>&]/g, "").trim().slice(0, max);
const rand = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

function langOf(page) {
  if (String(page).startsWith("/uk/")) return "ua";
  if (String(page).startsWith("/en/")) return "en";
  return "cz";
}

async function saveToDb(env, form, photos) {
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
    `INSERT INTO jobs(client_id, source, status, title, description, address, urgent, page)
     VALUES (?, 'web', 'new', ?, ?, ?, ?, ?) RETURNING id`
  ).bind(client.id, problem || popis.slice(0, 80) || "Poptávka z webu", popis, address, urgent, page).first();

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
  return { jobId: job.id, photos: saved };
}

async function sendTelegram(env, form, photoCount) {
  const lines = [`<b>${clean(form.get("subject"), 120) || "Nová poptávka"}</b>`];
  for (const [key, label] of FIELDS) {
    const v = clean(form.get(key), key === "popis" ? 1500 : 200);
    if (v) lines.push(`${label}: ${v}`);
  }
  if (photoCount) lines.push(`📷 Fotky: ${photoCount} (v aplikaci)`);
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

  const photos = form.getAll("fotky")
    .filter((f) => f && typeof f === "object" && f.size > 0 && f.size <= MAX_PHOTO_BYTES && /^image\//.test(f.type || "image/"))
    .slice(0, MAX_PHOTOS);

  let dbOk = false, tgOk = false, photoCount = 0;

  if (env.DB) {
    try {
      const r = await saveToDb(env, form, photos);
      dbOk = true;
      photoCount = r.photos;
      waitUntil(pushAll(env));
    } catch (e) {
      console.log("DB save failed", e && e.message);
    }
  }

  if (hasTg) {
    try { tgOk = await sendTelegram(env, form, photoCount); } catch { tgOk = false; }
  }

  return dbOk || tgOk ? json({ success: true }) : json({ success: false, reason: "not-saved" }, 502);
}
