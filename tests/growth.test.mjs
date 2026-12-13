// Where clients come from, the advance invoice (záloha) and the credit note (dobropis), and works and reviews
// published from the app on the website (migration 0010). The first tests need no server; the rest run the
// real Worker (wrangler dev) with an empty database and build on each other.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";
import { classifyLead } from "../shared/lead-source.js";
import { cleanJpeg, exifOrientation } from "../shared/jpeg-clean.js";

// ---------- a real 16×12 JPEG, with an EXIF block that holds an address and the orientation ----------
const TINY = Buffer.from("/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgQEBMQExYWFhYWFhoYGhsbGxoaGhobGxsdHR0iIiIdHR0bGx0dICAiIiUmJSMjIiMmJigoKDAwLi44ODpFRVP/xABMAAEBAAAAAAAAAAAAAAAAAAAABQEBAQAAAAAAAAAAAAAAAAAABQYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAMABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCYAfTT/9k=", "base64");
function exifApp1(orientation, text) {
  const t = Buffer.from(text + "\0", "latin1");
  const tiff = Buffer.alloc(38 + t.length);
  tiff.write("MM", 0, "latin1"); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4); tiff.writeUInt16BE(2, 8);
  tiff.writeUInt16BE(0x010e, 10); tiff.writeUInt16BE(2, 12); tiff.writeUInt32BE(t.length, 14); tiff.writeUInt32BE(38, 18); // ImageDescription
  tiff.writeUInt16BE(0x0112, 22); tiff.writeUInt16BE(3, 24); tiff.writeUInt32BE(1, 26); tiff.writeUInt16BE(orientation, 30); // Orientation
  t.copy(tiff, 38);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}
const SECRET = "GPS 50.0870N 14.4230E Na Prikope 5";
const PHOTO = Buffer.concat([TINY.subarray(0, 2), exifApp1(6, SECRET), TINY.subarray(2)]);
const app1Of = (b) => { for (let i = 2; i + 4 < b.length;) { const m = b[i + 1], len = b.readUInt16BE(i + 2); if (m === 0xe1) return b.subarray(i + 4, i + 2 + len); if (m === 0xda) break; i += 2 + len; } return null; };

test("lead source: ad click ids, utm tags and the site the visitor came from", () => {
  assert.equal(classifyLead({ click: "gclid" }).src, "google_ads");
  assert.equal(classifyLead({ source: "google", medium: "cpc", campaign: "bojlery" }).src, "google_ads");
  assert.deepEqual(classifyLead({ source: "google", medium: "cpc", campaign: "bojlery" }).info, { source: "google", medium: "cpc", campaign: "bojlery" });
  assert.equal(classifyLead({ source: "gbp", medium: "organic" }).src, "google", "a link from the Google business profile");
  assert.equal(classifyLead({ ref: "www.google.cz" }).src, "google");
  assert.equal(classifyLead({ click: "fbclid" }).src, "meta");
  assert.equal(classifyLead({ source: "instagram", medium: "paid_social" }).src, "meta");
  assert.equal(classifyLead({ ref: "l.facebook.com" }).src, "meta");
  assert.equal(classifyLead({ click: "sznclid" }).src, "seznam");
  assert.equal(classifyLead({ ref: "www.firmy.cz" }).src, "seznam");
  assert.equal(classifyLead({ ref: "www.mapy.cz" }).src, "seznam");
  assert.equal(classifyLead({ ref: "forum.example.cz" }).src, "other");
  assert.equal(classifyLead({ ref: "vasinstalater.online" }, "vasinstalater.online").src, "web", "our own pages do not count");
  assert.equal(classifyLead({}).src, "web");
  assert.equal(classifyLead({ click: "nonsense" }).src, "web", "unknown click ids are ignored");
  assert.ok(!/[<>]/.test(classifyLead({ source: "x", campaign: "<script>" }).info.campaign));
});

test("lead source: the QR code on a flyer, the car or a sign counts as offline", () => {
  const flyer = classifyLead({ source: "letak", medium: "print", campaign: "baterie-wc-koupelna", content: "a4" });
  assert.equal(flyer.src, "offline");
  assert.deepEqual(flyer.info, { source: "letak", medium: "print", campaign: "baterie-wc-koupelna", content: "a4" });
  assert.equal(classifyLead({ source: "Leták" }).src, "offline", "case and the Czech spelling do not matter");
  assert.equal(classifyLead({ source: "auto", medium: "qr" }).src, "offline");
  assert.equal(classifyLead({ source: "cedule" }).src, "offline");
  assert.equal(classifyLead({ source: "vizitka" }).src, "offline");
  assert.equal(classifyLead({ medium: "print" }).src, "offline");
  assert.equal(classifyLead({ source: "letak", medium: "print", ref: "l.facebook.com" }).src, "offline", "the print tags win over the referrer");
  assert.equal(classifyLead({ source: "letak", click: "gclid" }).src, "google_ads", "a Google ad click id still wins");
  assert.equal(classifyLead({ source: "autoservis" }).src, "other", "only whole words count");
  assert.equal(classifyLead({ source: "facebook", medium: "paid_social" }).src, "meta");
});

test("a photo for the website loses the address and camera data, keeps its orientation", () => {
  assert.ok(PHOTO.includes("Prikope"), "the test photo carries an address");
  assert.equal(exifOrientation(app1Of(PHOTO)), 6);
  const out = Buffer.from(cleanJpeg(PHOTO));
  assert.equal(out[0], 0xff); assert.equal(out[1], 0xd8);
  assert.ok(!out.includes("Prikope"), "EXIF text is gone");
  assert.ok(!out.includes("Lavc"), "comments are gone");
  assert.equal(exifOrientation(app1Of(out)), 6, "the orientation is kept");
  assert.ok(out.subarray(out.length - 2).equals(Buffer.from([0xff, 0xd9])), "the image data is complete");
  assert.ok(Buffer.from(cleanJpeg(TINY)).length < TINY.length, "no EXIF: only the comment goes");
  assert.equal(app1Of(Buffer.from(cleanJpeg(TINY))), null, "no orientation block when the photo is upright");
  assert.equal(cleanJpeg(Buffer.from("not a jpeg")), null);
  assert.equal(cleanJpeg(TINY.subarray(0, 40)), null, "a cut file is refused");
});

// ---------- with the server ----------
let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv?.stop(); });

let ipNo = 0;
const newIp = () => `203.0.113.${++ipNo}`;
async function call(method, path, { body, cookie, ip = "198.51.100.9" } = {}) {
  const h = { "cf-connecting-ip": ip };
  if (cookie) h.cookie = cookie;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { payload = JSON.stringify(body); h["content-type"] = "application/json"; }
  const res = await fetch(srv.base + path, { method, body: payload, headers: h, redirect: "manual" });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(buf);
  let data = null;
  try { data = JSON.parse(text); } catch { /* HTML, CSV or a photo */ }
  return { status: res.status, data, text, buf, headers: res.headers, cookie: ((res.headers.get("set-cookie") || "").match(/vi_s=[^;]*/) || [])[0] };
}
const app = (method, path, opts) => call(method, "/api/app/" + path, opts);
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, `${r.status} ${r.text.slice(0, 300)}`); return r.data; };
const pub = (path, body) => call("POST", "/api/app/public/" + path, { body, ip: newIp() });
const lead = (fields) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, v); return call("POST", "/api/lead", { body: fd, ip: newIp() }); };
const nb = (s) => s.replace(/[  ]/g, " ");
const YEAR = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date()).slice(0, 4);
const MONTH = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date()).slice(0, 7);

let owner, master, masterId, job, token, photos = {};

test("setup: owner with a bank account, and a worker", async () => {
  owner = (await call("POST", "/api/app/auth/register", { ip: newIp(), body: { name: "Petro Zeikan", phone: "+420 777 500 600", password: "heslo-majitele", setup_code: OWNER_CODE, firm: "Váš Instalatér" } })).cookie;
  await ok(app("PATCH", "settings", { cookie: owner, body: { iban: "CZ6508000000192000145399", account: "19-2000145399/0800" } }));
  const inv = (await ok(app("POST", "team/invite", { cookie: owner, body: { name: "Ivan", role: "master" } }))).token;
  master = (await call("POST", "/api/app/auth/register", { ip: newIp(), body: { name: "Ivan Master", phone: "+420 777 700 800", password: "heslo-mistra", invite: inv } })).cookie;
  masterId = (await ok(app("GET", "team", { cookie: owner }))).users.find((u) => u.role === "master").id;
  assert.ok(owner && master && masterId);
});

// ---------- where clients come from ----------
test("website form: the ad tags of the visit become the source of the request", async () => {
  await ok(lead({ jmeno: "Reklama", telefon: "+420 731 100 001", problem: "Bojler", stranka: "/", src_source: "google", src_medium: "cpc", src_campaign: "bojlery-praha", src_click: "gclid" }));
  await ok(lead({ jmeno: "Facebook", telefon: "+420 731 100 002", stranka: "/uk/", src_ref: "l.facebook.com" }));
  await ok(lead({ jmeno: "Přímo", telefon: "+420 731 100 003", stranka: "/", src_ref: "127.0.0.1" }));
  const fresh = (await ok(app("GET", "jobs?status=new", { cookie: owner })));
  const byPhone = async (p) => ok(app("GET", `jobs/${fresh.find((j) => j.client_phone === p).id}`, { cookie: owner }));
  const ad = await byPhone("+420 731 100 001");
  assert.equal(ad.lead_src, "google_ads");
  assert.deepEqual(ad.lead_info, { source: "google", medium: "cpc", campaign: "bojlery-praha", click: "gclid" }, "the click id's name only, never its value");
  assert.equal((await byPhone("+420 731 100 002")).lead_src, "meta");
  const direct = await byPhone("+420 731 100 003");
  assert.equal(direct.lead_src, "web", "coming from our own pages is a direct visit");
  assert.equal(direct.lead_info, null);
});

test("a job typed in the app: the source is picked from the list and can be changed later", async () => {
  const bad = await ok(app("POST", "jobs", { cookie: owner, body: { client_name: "Jana Nováková", client_phone: "+420 602 111 222", title: "Výměna baterie", lead_src: "nonsense" } }));
  assert.equal((await ok(app("GET", `jobs/${bad.id}`, { cookie: owner }))).lead_src, null, "unknown values are not stored");
  await ok(app("DELETE", `jobs/${bad.id}`, { cookie: owner }));
  const r = await ok(app("POST", "jobs", { cookie: owner, body: { client_name: "Jana Nováková", client_phone: "+420 602 111 222", title: "Výměna baterie v koupelně",
    address: "Na Příkopě 5, Praha 1", lead_src: "referral", worker_id: masterId, start_at: `${MONTH}-15T09:00` } }));
  job = r.id;
  const j = await ok(app("GET", `jobs/${job}`, { cookie: owner }));
  assert.equal(j.lead_src, "referral");
  await ok(app("PATCH", `jobs/${job}`, { cookie: owner, body: { lead_src: "google" } }));
  await ok(app("PATCH", `jobs/${job}`, { cookie: owner, body: { lead_src: "referral" } }));
  const log = (await ok(app("GET", `audit?job=${job}`, { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, /звідки: рекомендація/);
  assert.match(log, /звідки клієнт: рекомендація → Google: пошук і Мапи/);
  // the estimate: 10 000 work + 2 000 material; before / after photos (from a phone, with EXIF)
  await ok(app("PATCH", `jobs/${job}`, { cookie: owner, body: { items: [{ kind: "work", name: "Montáž", price: 10000, qty: 1 }, { kind: "mat", name: "Baterie", price: 2000, qty: 1 }] } }));
  for (const kind of ["before", "after"]) {
    const fd = new FormData();
    fd.append("kind", kind);
    fd.append("file", new Blob([PHOTO], { type: "image/jpeg" }), "foto.jpg");
    photos[kind] = (await ok(app("POST", `jobs/${job}/photos`, { cookie: owner, body: fd }))).id;
  }
});

// ---------- záloha ----------
test("záloha: issued with its own number, the client pays it by QR; not more than the estimate", async () => {
  assert.equal((await app("POST", `jobs/${job}/deposit`, { cookie: owner, body: { amount: 15000 } })).status, 400, "more than the estimate");
  const d = await ok(app("POST", `jobs/${job}/deposit`, { cookie: owner, body: { amount: 4000, due: `${YEAR}-12-30` } }));
  assert.equal(d.deposit_no, `ZF${YEAR}001`);
  token = d.public_token;
  const d2 = await ok(app("POST", `jobs/${job}/deposit`, { cookie: owner, body: { amount: 5000, due: `${YEAR}-12-30` } }));
  assert.equal(d2.deposit_no, `ZF${YEAR}001`, "changing the amount keeps the number");
  const page = await call("GET", `/api/app/public/zaloha/${token}`);
  assert.equal(page.status, 200);
  assert.match(page.text, new RegExp(`Zálohová faktura č. ZF${YEAR}001`));
  assert.match(page.text, new RegExp(`data-spayd="SPD\\*1.0\\*ACC:CZ6508000000192000145399\\*AM:5000.00\\*CC:CZK\\*X-VS:9${YEAR}001`), "QR with its own variable symbol");
  assert.match(page.text, /není daňovým dokladem/);
  assert.equal((await call("GET", "/api/app/public/zaloha/wrong-token")).status, 404);
});

test("záloha paid in cash by the worker: it is in his cash until the owner takes it", async () => {
  await ok(app("POST", `jobs/${job}/deposit/paid`, { cookie: master, body: { method: "cash" } }));
  assert.equal((await app("POST", `jobs/${job}/deposit`, { cookie: owner, body: { amount: 3000 } })).status, 409, "a paid záloha cannot be changed");
  const mine = await ok(app("GET", "cash", { cookie: master }));
  assert.equal(mine.total, 5000);
  assert.equal(mine.people[0].jobs[0].deposit, 1);
  assert.equal((await ok(app("GET", "dashboard", { cookie: master }))).cash_mine, 5000);
  await ok(app("POST", "cash/handover", { cookie: owner, body: { user_id: masterId } }));
  assert.equal((await ok(app("GET", "cash", { cookie: owner }))).total, 0);
  assert.equal((await app("POST", `jobs/${job}/deposit/paid`, { cookie: master, body: { undo: true } })).status, 403, "handed-over cash: only the owner can undo");
  const page = await call("GET", `/api/app/public/zaloha/${token}`);
  assert.match(page.text, /Zaplaceno hotově/);
  assert.ok(!page.text.includes("data-spayd"), "no QR once paid");
});

test("the final invoice deducts the paid záloha and asks only for the rest", async () => {
  await ok(app("POST", `jobs/${job}/finish`, { cookie: owner }));
  const page = nb((await call("GET", `/api/app/public/akt/${token}`)).text);
  assert.match(page, new RegExp(`Uhrazeno zálohou č. <a[^>]*>ZF${YEAR}001</a>`));
  assert.match(page, /Zbývá uhradit<\/span><b>7 000 Kč/);
  assert.match(page, /AM:7000\.00/, "the QR asks for the rest");
  const d = await ok(app("GET", "debtors", { cookie: owner }));
  const row = d.list.find((x) => x.id === job);
  assert.equal(row.total, 7000);
  assert.equal(row.deposit, 5000);
  await ok(app("POST", `jobs/${job}/paid`, { cookie: owner, body: { method: "transfer" } }));
  const j = await ok(app("GET", `jobs/${job}`, { cookie: owner }));
  assert.equal(j.paid_amount, 7000);
  assert.equal(j.money.owed, 0);
  assert.equal((await app("POST", `jobs/${job}/deposit/paid`, { cookie: owner, body: { undo: true } })).status, 409, "the invoice is paid: the záloha stays");
  const log = (await ok(app("GET", `audit?job=${job}`, { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(nb(log), /Оплата №\d+ «Výměna baterie v koupelně»: 7 000 Kč переказом \(фактура 12 000 Kč, мінус záloha 5 000 Kč\)/);
});

// ---------- dobropis ----------
test("dobropis on a paid invoice: the client gets money back, the documents agree", async () => {
  assert.equal((await app("POST", `jobs/${job}/credits`, { cookie: master, body: { amount: 1000, reason: "Sleva" } })).status, 403);
  assert.equal((await app("POST", `jobs/${job}/credits`, { cookie: owner, body: { amount: 20000, reason: "Sleva" } })).status, 400, "not more than the invoice");
  assert.equal((await app("POST", `jobs/${job}/credits`, { cookie: owner, body: { amount: 1000, reason: "" } })).status, 400, "a reason is required");
  const c = await ok(app("POST", `jobs/${job}/credits`, { cookie: owner, body: { amount: 2000, reason: "Sleva za zpoždění" } }));
  assert.equal(c.no, `DB${YEAR}001`);
  assert.equal(c.refund, 2000);
  const doc = nb((await call("GET", `/api/app/public/dobropis/${token}/${c.id}`)).text);
  assert.match(doc, new RegExp(`Opravný doklad – dobropis č. DB${YEAR}001`));
  assert.match(doc, /Sleva za zpoždění/);
  assert.match(doc, /Částka faktury po opravě<\/span><b>10 000 Kč/);
  const act = nb((await call("GET", `/api/app/public/akt/${token}`)).text);
  assert.match(act, new RegExp(`Dobropis č. <a[^>]*>DB${YEAR}001</a>`));
  assert.match(act, /Přeplatek k vrácení<\/span><b>2 000 Kč/);
  const d = await ok(app("GET", "debtors", { cookie: owner }));
  assert.equal(d.refunds.find((x) => x.id === job).refund, 2000);
  assert.ok(!d.list.some((x) => x.id === job));
  // money returned → nothing left to return; a refunded dobropis cannot be cancelled
  assert.equal((await ok(app("POST", `jobs/${job}/refund`, { cookie: owner, body: { method: "transfer" } }))).amount, 2000);
  assert.equal((await app("POST", `jobs/${job}/refund`, { cookie: owner, body: { method: "transfer" } })).status, 409);
  assert.deepEqual((await ok(app("GET", "debtors", { cookie: owner }))).refunds, []);
  assert.equal((await app("DELETE", `credits/${c.id}`, { cookie: owner })).status, 409);
  assert.match(nb((await call("GET", `/api/app/public/dobropis/${token}/${c.id}`)).text), /Vráceno 2 000 Kč převodem/);
});

test("report: income after dobropisy, requests and money by source, zálohy", async () => {
  const r = await ok(app("GET", `report?month=${MONTH}`, { cookie: owner }));
  assert.equal(r.income, 10000, "12 000 − dobropis 2 000");
  assert.equal(r.credited, 2000);
  assert.equal(r.deposits.month, 5000);
  const by = Object.fromEntries(r.sources.map((x) => [x.src, x]));
  assert.deepEqual(by.referral, { src: "referral", leads: 1, done: 1, income: 10000 });
  assert.equal(by.google_ads.leads, 1);
  assert.equal(by.meta.leads, 1);
  assert.equal(by.web.leads, 1);
  assert.equal(r.turnover.sum, 10000, "DPH turnover after the dobropis");
});

test("accountant export: the invoice, the záloha and the dobropis, each as a document", async () => {
  const t = (await call("GET", `/api/app/export?kind=invoices&period=${YEAR}`, { cookie: owner })).text;
  const lines = t.trim().split("\r\n");
  assert.match(lines[0], /"Typ dokladu";"Odečtena záloha Kč";"Dobropisy Kč";"K faktuře"$/);
  assert.ok(lines.some((l) => /"faktura";"5000";"2000";""$/.test(l)), "the invoice with its deductions");
  assert.ok(lines.some((l) => l.startsWith(`"ZF${YEAR}001"`) && l.includes('"5000";"zaplaceno";"zálohová faktura"')), "the paid záloha");
  assert.ok(lines.some((l) => l.startsWith(`"DB${YEAR}001"`) && l.includes('"-2000";"vráceno 2000 Kč";"dobropis"')), "the dobropis");
  const backup = await ok(app("GET", "backup", { cookie: owner }));
  assert.equal(backup.tables.credit_notes.length, 1);
  assert.ok(Array.isArray(backup.tables.showcase));
});

// ---------- on the website, with the client's consent ----------
test("photos: only the client can allow them, only after the job, and the owner decides", async () => {
  const open = await ok(app("POST", "jobs", { cookie: owner, body: { client_name: "Karel", title: "Nedokončeno" } }));
  const t2 = (await ok(app("POST", `jobs/${open.id}/share`, { cookie: owner }))).public_token;
  assert.equal((await pub(`akt/${t2}/consent`, { kind: "work", on: true })).status, 404, "an unfinished job has no invoice page");
  const before = await call("GET", "/");
  assert.match(before.text, /id="realizace" hidden/, "nothing published: the section stays hidden");

  await ok(pub(`akt/${token}/consent`, { kind: "work", on: true }));
  assert.equal((await ok(app("GET", "dashboard", { cookie: owner }))).showcase_new, 1);
  assert.equal((await app("GET", "showcase", { cookie: master })).status, 403);
  const list = await ok(app("GET", "showcase", { cookie: owner }));
  const w = list.find((x) => x.kind === "work");
  assert.ok(w.consent_at);
  assert.equal(w.status, "new");
  assert.equal(w.area, "Praha 1", "the district, never the address");
  assert.equal(w.photo_before, photos.before);
  assert.equal(w.photo_after, photos.after);
  assert.equal((await call("GET", `/api/app/public/web/foto/${photos.after}`)).status, 404, "not published yet");
  assert.equal((await app("PATCH", `showcase/${w.id}`, { cookie: owner, body: { photo_after: photos.before } })).status, 400, "a «before» photo is not an «after» one");
  await ok(app("PATCH", `showcase/${w.id}`, { cookie: owner, body: { status: "published", title_cz: "Výměna baterie v koupelně", title_ua: "Заміна змішувача у ванній" } }));
  assert.equal((await ok(app("GET", "dashboard", { cookie: owner }))).showcase_new, 0);
});

test("the published work is on the home page in every language, its photos without EXIF", async () => {
  const cz = await call("GET", "/");
  assert.equal(cz.status, 200);
  assert.ok(!/id="realizace" hidden/.test(cz.text), "the section is shown");
  assert.match(cz.text, /<a href="\/#realizace" data-sc-nav="realizace">/, "and the menu item");
  assert.match(cz.text, /<b>Výměna baterie v koupelně<\/b><span>Praha 1<\/span>/);
  assert.match(cz.text, new RegExp(`src="/api/app/public/web/foto/${photos.after}"`));
  assert.ok(!cz.text.includes("Příkopě"), "no address on the website");
  assert.equal(cz.headers.get("x-content-type-options"), "nosniff", "the security headers stay");
  assert.equal(cz.headers.get("etag"), null);
  assert.match((await call("GET", "/uk/")).text, /<b>Заміна змішувача у ванній<\/b>/);
  assert.match((await call("GET", "/en/")).text, /<b>Výměna baterie v koupelně<\/b>/, "no English title: the Czech one");
  const ph = await call("GET", `/api/app/public/web/foto/${photos.after}`);
  assert.equal(ph.status, 200);
  assert.equal(ph.headers.get("content-type"), "image/jpeg");
  assert.ok(!ph.buf.includes("Prikope"), "the address in the EXIF is gone");
  assert.equal(exifOrientation(app1Of(ph.buf)), 6);
  const sign = await call("GET", `/api/app/public/web/foto/999999`);
  assert.equal(sign.status, 404);
});

test("a review: the client writes it on his invoice page, the owner publishes it unedited", async () => {
  assert.equal((await pub(`akt/${token}/review`, { stars: 0, text: "x" })).status, 400);
  await ok(pub(`akt/${token}/review`, { stars: 5, text: "Rychle a čistě <b>super</b>\n\n\n\nDěkuji", name: "Jana N.", publish: true }));
  assert.equal((await pub(`akt/${token}/review`, { stars: 1, text: "znovu" })).status, 409, "one review per job");
  const r = (await ok(app("GET", "showcase", { cookie: owner }))).find((x) => x.kind === "review");
  assert.equal(r.text, "Rychle a čistě super\n\nDěkuji", "no HTML, no empty lines in a row");
  assert.equal(r.area, "Praha 1");
  assert.match((await call("GET", `/api/app/public/akt/${token}`)).text, /zobrazí se po kontrole/);
  await ok(app("PATCH", `showcase/${r.id}`, { cookie: owner, body: { status: "published" } }));
  const home = await call("GET", "/");
  assert.match(home.text, /Rychle a čistě super<br><br>Děkuji/);
  assert.match(home.text, /<small>Praha 1 · ověřená zakázka · \d+\. \S+ \d{4}<\/small>/);
  assert.match(home.text, /aria-label="5 z 5"/);
  assert.match(home.text, /<p class="sc-note" data-sc-note="">/, "how reviews are checked is explained (consumer law)");
  assert.match((await call("GET", `/api/app/public/akt/${token}`)).text, /Recenze je zveřejněná na našem webu/);
});

test("the client withdraws consent: the work leaves the website at once", async () => {
  await ok(pub(`akt/${token}/consent`, { kind: "work", on: false }));
  const home = await call("GET", "/");
  assert.ok(!home.text.includes("Výměna baterie v koupelně"));
  assert.equal((await call("GET", `/api/app/public/web/foto/${photos.after}`)).status, 404);
  assert.match(home.text, /Rychle a čistě super/, "the review has its own consent");
  await ok(pub(`akt/${token}/consent`, { kind: "review", on: false }));
  const empty = await call("GET", "/");
  assert.match(empty.text, /id="recenze" hidden/);
  assert.match(empty.text, /id="realizace" hidden/);
  const log = (await ok(app("GET", `audit?job=${job}`, { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, /Клієнт відкликав згоду показати фото роботи на сайті/);
});
