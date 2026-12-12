// The calculator as a professional tool (migration 0007): calculations saved in the database and
// linked to a job and a client, protection against two people overwriting each other, the Czech
// document «Technická zpráva – výpočet» opened by a link, norm-hours for the estimate and their
// check against the time measured on site, the firm's hour rate and energy prices.
// Runs the real Worker (wrangler dev) with an empty database; the tests build on each other.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv?.stop(); });

let ipNo = 0;
const newIp = () => `203.0.113.${++ipNo}`;
async function call(method, path, { body, cookie, ip = "198.51.100.9" } = {}) {
  const h = { "cf-connecting-ip": ip };
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h["content-type"] = "application/json";
  const res = await fetch(srv.base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: h, redirect: "manual" });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* HTML */ }
  return { status: res.status, data, text, headers: res.headers, cookie: ((res.headers.get("set-cookie") || "").match(/vi_s=[^;]*/) || [])[0] };
}
const app = (method, path, opts) => call(method, "/api/app/" + path, opts);
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.data; };

let owner, master, clientId, jobId, job2Id, calcId;
const DATA = { heat: { rooms: [{ id: "r1", name: "Obývák", area: 24, h: 2.6, t: 20 }], tf: 55, tr: 45, city: "Brno" }, cost: { loss: 8 } };
const REPORT = {
  title: "Technická zpráva – výpočet",
  subject: "Výpočet – vytápění",
  object: { name: "Jana Nováková", address: "Lipová 5, Brno" },
  scope: ["Tepelné ztráty místností a objektu"],
  basis: ["Výpočtová venkovní teplota θe = −12 °C (Brno)"],
  sections: [
    { h: "Tepelné ztráty objektu", p: ["Součet ztrát prostupem a větráním."], kv: [["Tepelné ztráty celkem", "8,0 kW"]],
      tables: [{ caption: "Po místnostech", head: ["Místnost", "Ztráta W"], rows: [["Obývák", "1 450"], ["<script>alert(1)</script>", "1"]], foot: ["Celkem", "1 451"], num: [false, true] }],
      warn: ["Odhad je orientační."] },
    { h: "Prázdný oddíl" }
  ],
  norms: ["ČSN EN 12831-1", "ČSN 38 3350"],
  images: [
    { svg: "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>').toString("base64"), caption: "Vytápění" },
    { svg: "javascript:alert(1)", caption: "zlé" },
    { svg: "data:text/html;base64,PHNjcmlwdD4=", caption: "zlé 2" }
  ]
};

test("setup: owner, a worker, a client with two jobs", async () => {
  let r = await app("POST", "auth/register", { ip: newIp(), body: { name: "Petro Zeikan", phone: "+420 777 100 200", password: "heslo-majitele", setup_code: OWNER_CODE, firm: "Váš Instalatér" } });
  owner = r.cookie;
  const inv = (await ok(app("POST", "team/invite", { cookie: owner, body: { name: "Ivan", role: "master" } }))).token;
  r = await app("POST", "auth/register", { ip: newIp(), body: { name: "Ivan Master", phone: "+420 777 300 400", password: "heslo-mistra", invite: inv } });
  master = r.cookie;
  clientId = (await ok(app("POST", "clients", { cookie: owner, body: { name: "Jana Nováková", phone: "+420 602 111 222", address: "Lipová 5, Brno" } }))).id;
  jobId = (await ok(app("POST", "jobs", { cookie: owner, body: { client_id: clientId, title: "Nové topení", address: "Lipová 5, Brno" } }))).id;
  job2Id = (await ok(app("POST", "jobs", { cookie: owner, body: { client_name: "Karel Dvořák", client_phone: "+420 603 999 888", title: "Bojler", address: "Husova 2" } }))).id;
  assert.ok(owner && master && clientId && jobId && job2Id);
});

test("calculations: saved with a job, the client comes from the job, listed by job, client and text", async () => {
  const draft = await ok(app("POST", "calcs", { cookie: owner, body: { title: "Bez vazby", data: { water: {} } } }));
  assert.equal(draft.job_id, null);
  assert.equal(draft.client_id, null);

  const k = await ok(app("POST", "calcs", { cookie: owner, body: { title: "Topení — Nováková", job_id: jobId, data: DATA } }));
  calcId = k.id;
  assert.equal(k.ver, 1);
  assert.equal(k.job_id, jobId);
  assert.equal(k.client_id, clientId, "the client is taken from the job");

  const byJob = await ok(app("GET", `calcs?job=${jobId}`, { cookie: owner }));
  assert.deepEqual(byJob.map((x) => x.id), [calcId]);
  assert.equal(byJob[0].client_name, "Jana Nováková");
  assert.equal(byJob[0].job_title, "Nové topení");
  assert.equal(byJob[0].updated_by_name, "Petro Zeikan");
  assert.equal(byJob[0].data, undefined, "the list does not carry the whole calculation");
  assert.deepEqual((await ok(app("GET", `calcs?client=${clientId}`, { cookie: owner }))).map((x) => x.id), [calcId]);
  assert.deepEqual((await ok(app("GET", "calcs?q=Lipová", { cookie: owner }))).map((x) => x.id), [calcId]);
  assert.equal((await ok(app("GET", "calcs", { cookie: owner }))).length, 2);

  const one = await ok(app("GET", `calcs/${calcId}`, { cookie: owner }));
  assert.deepEqual(one.data, DATA);
  assert.equal(one.report, false);

  assert.equal((await app("POST", "calcs", { cookie: owner, body: { title: "x", job_id: 99999, data: {} } })).status, 404);
  assert.equal((await app("POST", "calcs", { cookie: owner, body: { title: "x", data: { big: "x".repeat(310000) } } })).status, 400);
  assert.equal((await app("GET", "calcs/99999", { cookie: owner })).status, 404);
  assert.equal((await app("GET", "calcs", {})).status, 401, "only for the team");
});

test("calculations: two people saving at once — the second gets a conflict, nothing is overwritten", async () => {
  // the worker sees and changes the same calculation (the whole team works with it)
  const seen = await ok(app("GET", `calcs/${calcId}`, { cookie: master }));
  const r1 = await ok(app("PATCH", `calcs/${calcId}`, { cookie: master, body: { ver: seen.ver, data: { ...DATA, cost: { loss: 9 } } } }));
  assert.equal(r1.ver, 2);

  // the owner still has version 1 open
  const r2 = await app("PATCH", `calcs/${calcId}`, { cookie: owner, body: { ver: 1, data: { ...DATA, cost: { loss: 12 } } } });
  assert.equal(r2.status, 409);
  assert.equal(r2.data.conflict, true);
  assert.equal(r2.data.ver, 2);
  assert.equal(r2.data.updated_by_name, "Ivan Master");
  assert.match(r2.data.error, /Ivan Master/);
  assert.equal((await ok(app("GET", `calcs/${calcId}`, { cookie: owner }))).data.cost.loss, 9, "the worker's version stays");

  // «save mine anyway»
  const r3 = await ok(app("PATCH", `calcs/${calcId}`, { cookie: owner, body: { ver: 1, force: true, data: { ...DATA, cost: { loss: 12 } } } }));
  assert.equal(r3.ver, 3);
  assert.equal((await ok(app("GET", `calcs/${calcId}`, { cookie: owner }))).data.cost.loss, 12);

  // a title change alone, with the current version
  const r4 = await ok(app("PATCH", `calcs/${calcId}`, { cookie: owner, body: { ver: 3, title: "Topení a TV — Nováková" } }));
  assert.equal(r4.ver, 4);
});

test("calculations: moved to another job — its client follows, the log says so", async () => {
  const r = await ok(app("PATCH", `calcs/${calcId}`, { cookie: owner, body: { job_id: job2Id } }));
  assert.equal(r.job_id, job2Id);
  assert.notEqual(r.client_id, clientId, "the client of the other job");
  assert.ok(r.client_id);
  const log = (await ok(app("GET", "audit?kind=jobs", { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, new RegExp(`Зберіг розрахунок «Topení — Nováková» до заявки №${jobId}`));
  assert.match(log, new RegExp(`Привʼязав розрахунок .* до заявки №${job2Id}`));
  // back to the first job; without a job it keeps a client chosen directly
  await ok(app("PATCH", `calcs/${calcId}`, { cookie: owner, body: { job_id: jobId } }));
  const solo = await ok(app("POST", "calcs", { cookie: owner, body: { title: "Jen klient", client_id: clientId, data: {} } }));
  assert.equal(solo.client_id, clientId);
  assert.equal(solo.job_id, null);
  assert.equal((await ok(app("GET", `calcs?client=${clientId}`, { cookie: owner }))).length, 2);
});

test("document: checked and escaped, opened by a link, a new revision keeps the link", async () => {
  assert.equal((await app("POST", `calcs/${calcId}/report`, { cookie: owner, body: { report: { title: "x", sections: [{ h: "Prázdný" }] } } })).status, 400, "no section with data");
  assert.equal((await app("POST", `calcs/${calcId}/report`, { cookie: owner, body: { report: "text" } })).status, 400);

  const r = await ok(app("POST", `calcs/${calcId}/report`, { cookie: master, body: { report: REPORT } }));
  assert.equal(r.number, `TZ-${calcId}`);
  assert.equal(r.rev, 1);
  assert.match(r.public_token, /^[0-9a-f]{32}$/);
  assert.equal((await ok(app("GET", `calcs/${calcId}`, { cookie: owner }))).report, true);

  const page = await call("GET", `/api/app/public/vypocet/${r.public_token}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  assert.equal(page.headers.get("x-robots-tag"), "noindex");
  assert.equal(page.headers.get("cache-control"), "no-store");
  const html = page.text;
  assert.match(html, /<html lang="cs">/);
  assert.match(html, new RegExp(`Číslo dokumentu: TZ-${calcId}<`));
  assert.match(html, /Jana Nováková/);
  assert.match(html, /1\. Tepelné ztráty objektu/);
  assert.doesNotMatch(html, /Prázdný oddíl/, "a section without data is dropped");
  assert.match(html, /<tfoot>.*Celkem/s);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.equal((html.match(/<img src="data:image\/svg\+xml;base64,/g) || []).length, 1, "only the SVG picture stays");
  assert.doesNotMatch(html, /javascript:|data:text\/html/);
  assert.match(html, /ČSN 38 3350/);
  assert.match(html, /nenahrazuje projektovou dokumentaci zpracovanou autorizovanou osobou podle zákona č\. 360\/1992 Sb\. \(ČKAIT\)/);
  assert.match(html, /Petro Zeikan|Ivan Master|Zpracoval/);
  assert.match(html, /Revize 1/);

  const r2 = await ok(app("POST", `calcs/${calcId}/report`, { cookie: owner, body: { report: { ...REPORT, author: "Petro Zeikan", cert: "Osvědčení TIČR č. 123" } } }));
  assert.equal(r2.rev, 2);
  assert.equal(r2.number, `TZ-${calcId}/2`);
  assert.equal(r2.public_token, r.public_token, "the link the client already has keeps working");
  const html2 = (await call("GET", `/api/app/public/vypocet/${r.public_token}`)).text;
  assert.match(html2, new RegExp(`TZ-${calcId}/2`));
  assert.match(html2, /Osvědčení TIČR č\. 123/);
  assert.match(html2, /Revize 2/);

  assert.equal((await call("GET", "/api/app/public/vypocet/0123456789abcdef0123456789abcdef")).status, 404);
  const log = (await ok(app("GET", "audit?kind=jobs", { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, new RegExp(`Склав документ «Technická zpráva» TZ-${calcId}/2`));
});

test("calculations: a worker deletes only his own; a deleted one disappears with its link", async () => {
  const mine = await ok(app("POST", "calcs", { cookie: master, body: { title: "Můj", data: {} } }));
  assert.equal((await app("DELETE", `calcs/${calcId}`, { cookie: master })).status, 403);
  await ok(app("DELETE", `calcs/${mine.id}`, { cookie: master }));
  assert.equal((await app("GET", `calcs/${mine.id}`, { cookie: master })).status, 404);

  const token = (await ok(app("GET", `calcs?job=${jobId}`, { cookie: owner })))[0].public_token;
  const extra = await ok(app("POST", "calcs", { cookie: owner, body: { title: "Ke smazání", job_id: jobId, data: DATA } }));
  const t2 = (await ok(app("POST", `calcs/${extra.id}/report`, { cookie: owner, body: { report: REPORT } }))).public_token;
  await ok(app("DELETE", `calcs/${extra.id}`, { cookie: owner }));
  assert.equal((await call("GET", `/api/app/public/vypocet/${t2}`)).status, 404, "the client's link stops with the calculation");
  assert.equal((await call("GET", `/api/app/public/vypocet/${token}`)).status, 200, "other documents keep working");
  assert.deepEqual((await ok(app("GET", `calcs?job=${jobId}`, { cookie: owner }))).map((x) => x.id), [calcId]);
  assert.equal((await app("PATCH", `calcs/${extra.id}`, { cookie: owner, body: { title: "x" } })).status, 404);
});

test("settings: hour rate, norm coefficient, own norm-hours and energy prices; the worker gets them for prices", async () => {
  let s = await ok(app("PATCH", "settings", { cookie: owner, body: { hour_rate: "750", norm_k: "1,15", norms: { wc_wall: 3.5, bad: "x", "Bad Key": 2, vana: "2,5" }, energy: { gas_kwh: 2.35, el_fix: 4800 } } }));
  assert.equal(s.hour_rate, "750");
  assert.equal(s.norm_k, "1.15");
  assert.deepEqual(JSON.parse(s.norms), { wc_wall: 3.5, vana: 2.5 });
  assert.deepEqual(JSON.parse(s.energy), { gas_kwh: 2.35, el_fix: 4800 });

  s = await ok(app("PATCH", "settings", { cookie: owner, body: { hour_rate: "abc", norm_k: "5", norms: "not json" } }));
  assert.equal(s.hour_rate, "", "a wrong value means «typical»");
  assert.equal(s.norm_k, "");
  assert.equal(s.norms, "");
  await ok(app("PATCH", "settings", { cookie: owner, body: { hour_rate: "750", norm_k: "1.15", norms: { wc_wall: 3.5 } } }));

  const me = await ok(app("GET", "me", { cookie: master }));
  assert.equal(me.settings.hour_rate, "750");
  assert.equal(me.settings.norm_k, "1.15");
  assert.deepEqual(JSON.parse(me.settings.norms), { wc_wall: 3.5 });
  assert.deepEqual(JSON.parse(me.settings.energy), { gas_kwh: 2.35, el_fix: 4800 });
  assert.equal(me.settings.iban, undefined, "nothing else of the firm's money settings");
  assert.equal((await app("PATCH", "settings", { cookie: master, body: { hour_rate: "1" } })).status, 403);
  const log = (await ok(app("GET", "audit?kind=settings", { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, /ставка за годину/);
  assert.match(log, /нормо-години/);
});

test("estimate: work from norms keeps its norm-hours, material never carries them", async () => {
  await ok(app("PATCH", `jobs/${jobId}`, { cookie: owner, body: { items: [
    { kind: "work", name: "Montáž radiátoru", unit: "шт", price: 1610, qty: 2, norm_h: 2 },
    { kind: "work", name: "Ruční práce", unit: "год", price: 750, qty: 1 },
    { kind: "mat", name: "Radiátor 22-600×1000", unit: "шт", price: 3200, qty: 2, norm_h: 5 },
    { kind: "work", name: "Divná norma", unit: "шт", price: 1, qty: 1, norm_h: 9999 }
  ] } }));
  const items = (await ok(app("GET", `jobs/${jobId}`, { cookie: owner }))).items;
  assert.equal(items[0].norm_h, 2);
  assert.equal(items[1].norm_h, undefined);
  assert.equal(items[2].norm_h, undefined);
  assert.ok(!(items[3].norm_h > 200), "a norm over 200 hours is not kept");
});

test("norms against real time: planned norm-hours of done jobs vs the timer on site", async () => {
  assert.equal((await app("GET", "norms/calibration", { cookie: master })).status, 403);
  let c = await ok(app("GET", "norms/calibration", { cookie: owner }));
  assert.equal(c.count, 0);
  assert.equal(c.median, null);
  assert.equal(c.suggest, null);

  // planned 2 h × 2 = 4 h; measured 5 h on site → 1.25
  const start = new Date(Date.now() - 6 * 3600000), end = new Date(start.getTime() + 5 * 3600000);
  await ok(app("PATCH", `jobs/${jobId}`, { cookie: owner, body: { items: [{ kind: "work", name: "Montáž radiátoru", unit: "шт", price: 1610, qty: 2, norm_h: 2 }], time_log: [{ start: start.toISOString(), end: end.toISOString() }] } }));
  await ok(app("POST", `jobs/${jobId}/finish`, { cookie: owner }));
  // a job without norm-hours does not count
  await ok(app("PATCH", `jobs/${job2Id}`, { cookie: owner, body: { items: [{ kind: "work", name: "Výměna", unit: "шт", price: 900, qty: 1 }], time_log: [{ start: start.toISOString(), end: end.toISOString() }] } }));
  await ok(app("POST", `jobs/${job2Id}/finish`, { cookie: owner }));

  c = await ok(app("GET", "norms/calibration", { cookie: owner }));
  assert.equal(c.count, 1);
  assert.equal(c.jobs[0].id, jobId);
  assert.equal(c.jobs[0].planned, 4);
  assert.equal(c.jobs[0].actual, 5);
  assert.equal(c.jobs[0].ratio, 1.25);
  assert.equal(c.median, 1.25);
  assert.equal(c.suggest, 1.25);
  assert.equal(c.norm_k, 1.15);
});

test("the backup has the calculations; the change log links them", async () => {
  const b = await ok(app("GET", "backup", { cookie: owner }));
  assert.ok(b.tables.calcs.some((x) => x.id === calcId));
  const log = (await ok(app("GET", `audit?kind=jobs`, { cookie: owner }))).list;
  assert.ok(log.some((a) => a.entity === "calc" && a.entity_id === calcId));
});

// ---------- documents: drawings on A4, the balancing protocol, an offer in variants ----------
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("drawings: the document's drawings alone, one A4 landscape sheet each with a title block", async () => {
  const token = (await ok(app("GET", `calcs?job=${jobId}`, { cookie: owner })))[0].public_token;
  const rep = (await call("GET", `/api/app/public/vypocet/${token}`)).text;
  assert.match(rep, new RegExp(`href="/api/app/public/vypocet/${token}/vykresy">Jen výkresy \\(A4 na šířku\\)`));
  const r = await call("GET", `/api/app/public/vypocet/${token}/vykresy`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-robots-tag"), "noindex");
  const html = r.text;
  assert.match(html, /@page\{size:A4 landscape/);
  assert.equal((html.match(/<section class="sheet">/g) || []).length, 1, "only the valid SVG drawing");
  assert.match(html, new RegExp(`TZ-${calcId}/2/V1`));
  assert.match(html, /<th>Akce<\/th><td colspan="3">Jana Nováková, Lipová 5, Brno<\/td>/);
  assert.match(html, /<th>Výkres<\/th><td colspan="3"><b>Schéma – Vytápění<\/b>/);
  assert.match(html, /<th>Měřítko<\/th><td>bez měřítka<\/td>/, "a schematic has no scale");
  assert.match(html, /Osvědčení TIČR č\. 123/);
  assert.match(html, new RegExp(`href="/api/app/public/vypocet/${token}">Celá technická zpráva`));
  assert.doesNotMatch(html, /javascript:|data:text\/html/);
  assert.equal((await call("GET", "/api/app/public/vypocet/0123456789abcdef0123456789abcdef/vykresy")).status, 404);
});

test("balancing protocol: rows and settings kept, a Czech page for the client; an unfilled pressure stays empty, not 0", async () => {
  const rows = Array.from({ length: 70 }, (_, i) => ({ room: `Pokoj ${i + 1}`, q: 100 + i, dp: "12,5", kv: 0.3, calc: "4", set: "4" }));
  rows[0] = { room: "Obývák <b>", q: 186, dp: 12.4, kv: 0.53, calc: "5", set: "5" };
  rows[1] = { room: "Ložnice", q: "95", dp: "15,1", kv: 0.24, calc: "3", set: "3,5" };
  const bal = { id: "bal1", kind: "balance", date: "2026-12-06", system: "otopná soustava, dvoutrubková", source: "Kondenzační kotel <script>", valve: "Danfoss RA-N 15", dp_valve: 10,
    pump: "Δp-c, 2,1 m", t_flow: 55, t_return: 45, p_fill: "1,5", vent: "1", result: "ok", rows, tech: "Petro Zeikan", client_name: "Jana Nováková", sign_tech: SIG, sign_client: "javascript:alert(1)", extra: "x" };
  const water = { id: "w1", kind: "water", date: "2026-12-06", p_test: 11, steps: [{ name: "Zkouška těsnosti", p_start: 11, p_end: "", min: 30, max_drop: 0 }] };
  await ok(app("PATCH", `jobs/${jobId}`, { cookie: owner, body: { protocols: [bal, water] } }));
  const j = await ok(app("GET", `jobs/${jobId}`, { cookie: owner }));
  const p = j.protocols.find((x) => x.id === "bal1");
  assert.equal(p.rows.length, 60, "at most 60 radiators");
  assert.deepEqual(p.rows[1], { room: "Ložnice", q: 95, dp: 15.1, kv: 0.24, calc: "3", set: "3,5" });
  assert.equal(p.p_fill, "1,5");
  assert.equal(p.sign_tech, SIG);
  assert.equal(p.sign_client, "", "only a picture is kept as a signature");
  assert.equal(p.extra, undefined);
  assert.equal(j.protocols.find((x) => x.id === "w1").steps[0].p_end, null, "an empty end pressure is not 0 bar");

  const token = (await ok(app("POST", `jobs/${jobId}/share`, { cookie: owner }))).public_token;
  const html = (await call("GET", `/api/app/public/protokol/${token}/bal1`)).text;
  assert.match(html, /Protokol o hydraulickém vyvážení otopné soustavy/);
  assert.match(html, /dle ČSN EN 14336 a ČSN 06 0310/);
  assert.match(html, /Kondenzační kotel &lt;script&gt;/);
  assert.match(html, /Obývák &lt;b&gt;/);
  assert.match(html, /<dt>Teplotní spád<\/dt><dd>55 \/ 45 °C<\/dd>/);
  assert.match(html, /<dt>Oběhové čerpadlo<\/dt><dd>Δp-c, 2,1 m<\/dd>/);
  assert.match(html, /<td class="r wide">15,1<\/td>/);
  assert.match(html, /<small class="nar">Δp\u00a015,1\u00a0kPa · kv\u00a00,24<\/small>/, "on a phone Δp and kv go under the room, each value kept on one line");
  assert.match(html, /<b>3,5<\/b> \*/, "set otherwise than calculated is marked");
  assert.match(html, /Nastaveno jinak než podle výpočtu/);
  const sum = p.rows.reduce((a, r) => a + r.q, 0);
  assert.match(html, new RegExp(`<td>Celkem</td><td class="r">${sum.toLocaleString("cs-CZ").replace(/\s/g, "\\s")}</td>`));
  assert.match(html, /Hydraulické vyvážení PROVEDENO/);
  assert.match(html, /Soustava napuštěna a odvzdušněna/);
  assert.equal((html.match(/<img src="data:image\/png/g) || []).length, 1, "the technician's signature only");
  const w = (await call("GET", `/api/app/public/protokol/${token}/w1`)).text;
  assert.match(w, /<td class="r">11 bar<\/td><td class="r">— bar<\/td><td class="r">—<\/td>/);
  assert.doesNotMatch(w, /nevyhovuje/, "a test that is not finished does not fail");
  const log = (await ok(app("GET", `audit?job=${jobId}`, { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, /протоколи змінено/);
});

test("balancing protocol with floor heating (ČSN EN 1264-3): loop flows on the manifold, the index loop open; a floor-only system shows no radiator valves", async () => {
  const loops = Array.from({ length: 65 }, (_, i) => ({ room: `Okruh ${i + 1} – Pokoj`, len: 80, dp: 10, kv: 0.4, calc: "2", set: "2" }));
  loops[0] = { room: "Okruh 1 – Obývák <i>", len: "92,4", dp: "18,6", kv: null, calc: "2,9", set: "2,9", extra: 1 };
  loops[1] = { room: "Okruh 2 – Koupelna", len: 41.2, dp: 3.1, kv: "0,21", calc: "1,1", set: "1,4" };
  const floor = { id: "balf", kind: "balance", date: "2026-12-11", system: "podlahové vytápění", source: "Tepelné čerpadlo", pump: "podlaha Δp-c, 1,6 m",
    t_flow: 35, t_return: 30, p_fill: "1,2", vent: "1", result: "ok", rows: [], loops, tech: "Petro Zeikan", client_name: "Jana Nováková" };
  const both = { ...floor, id: "balb", system: "otopná soustava, dvoutrubková, s podlahovým vytápěním", valve: "Heimeier V-exact II", dp_valve: 10,
    rows: [{ room: "Ložnice", q: 640, dp: 6.2, kv: 0.18, calc: "3", set: "3" }], loops: loops.slice(0, 2) };
  const radOnly = { ...floor, id: "balr", rows: [{ room: "Ložnice", q: 640, dp: 6.2, kv: 0.18, calc: "3", set: "3" }], loops: "ne" };
  await ok(app("PATCH", `jobs/${jobId}`, { cookie: owner, body: { protocols: [floor, both, radOnly] } }));
  const j = await ok(app("GET", `jobs/${jobId}`, { cookie: owner }));
  const p = j.protocols.find((x) => x.id === "balf");
  assert.equal(p.loops.length, 60, "at most 60 loops");
  assert.deepEqual(p.loops[0], { room: "Okruh 1 – Obývák <i>", len: 92.4, dp: 18.6, kv: null, calc: "2,9", set: "2,9" }, "the index loop has no kv: it stays open");
  assert.deepEqual(p.loops[1], { room: "Okruh 2 – Koupelna", len: 41.2, dp: 3.1, kv: 0.21, calc: "1,1", set: "1,4" });
  assert.deepEqual(j.protocols.find((x) => x.id === "balr").loops, [], "not a list — no loops");

  const token = (await ok(app("POST", `jobs/${jobId}/share`, { cookie: owner }))).public_token;
  const html = (await call("GET", `/api/app/public/protokol/${token}/balf`)).text;
  assert.match(html, /Podlahové vytápění – průtoky okruhů na rozdělovači/);
  assert.match(html, /podle ČSN EN 1264-3/);
  assert.match(html, /Okruh 1 – Obývák &lt;i&gt;/);
  assert.match(html, /<td class="r wide">92,4<\/td><td class="r wide">18,6<\/td><td class="r wide">otevřen<\/td><td class="r">2,9<\/td>/, "the loop with the largest resistance is fully open");
  assert.match(html, /<small class="nar">41,2 m · Δp 3,1 kPa · kv 0,21<\/small>/, "on a phone length, Δp and kv go under the loop");
  assert.match(html, /<b>1,4<\/b> \*/, "set otherwise than calculated is marked");
  assert.match(html, /Nastaveno jinak než podle výpočtu/);
  assert.match(html, /průtoky okruhů podlahového vytápění nastaveny na průtokoměrech rozdělovače, oběhové čerpadlo nastaveno/);
  assert.doesNotMatch(html, /Termostatické ventily|Přednastavení termostatických ventilů|ventily přednastaveny/, "a floor-only system has no radiator valves");
  assert.equal((html.match(/<tr><td class="r">\d+<\/td><td>Okruh/g) || []).length, 60);

  const mixed = (await call("GET", `/api/app/public/protokol/${token}/balb`)).text;
  assert.match(mixed, /Přednastavení termostatických ventilů/);
  assert.match(mixed, /<dt>Termostatické ventily<\/dt><dd>Heimeier V-exact II<\/dd>/);
  assert.match(mixed, /Podlahové vytápění – průtoky okruhů na rozdělovači/);
  assert.match(mixed, /ventily přednastaveny podle tabulky, průtoky okruhů podlahového vytápění nastaveny na průtokoměrech rozdělovače/);
  assert.ok(mixed.indexOf("Přednastavení termostatických ventilů") < mixed.indexOf("Podlahové vytápění – průtoky"), "radiators first, then the floor");
  const rad = (await call("GET", `/api/app/public/protokol/${token}/balr`)).text;
  assert.doesNotMatch(rad, /Podlahové vytápění – průtoky|ČSN EN 1264-3/, "no loops — no floor table");
  assert.match(rad, /Přednastavení termostatických ventilů/);
});

test("offer in variants: the client compares, picks one and signs — it becomes the job's estimate", async () => {
  const start = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) + "T09:00";
  const id = (await ok(app("POST", "jobs", { cookie: owner, body: { client_id: clientId, title: "Nový zdroj tepla", address: "Lipová 5, Brno" } }))).id;
  const gas = [{ kind: "work", name: "Montáž kotle", unit: "шт", price: 12000, qty: 1 }, { kind: "mat", name: "Kotel 24 kW", unit: "шт", price: 45000, qty: 1 }];
  const hp = [{ kind: "work", name: "Montáž TČ", unit: "шт", price: 30000, qty: 1 }, { kind: "mat", name: "Tepelné čerpadlo 8 kW", unit: "шт", price: 180000, qty: 1 }];
  const hpPv = hp.concat([{ kind: "mat", name: "FVE 5 kWp", unit: "компл", price: 140000, qty: 1 }]);
  await ok(app("PATCH", `jobs/${id}`, { cookie: owner, body: { variants: [
    { id: "gas", name: "Plynový kondenzační kotel", note: "Nejnižší pořizovací cena", items: gas },
    { id: "empty", name: "Prázdná", items: [] },
    { id: "hp", name: "", note: "Dotace <b>NZÚ</b>", items: hp },
    { id: "pv", name: "TČ + fotovoltaika", items: hpPv },
    { id: "four", name: "Čtvrtá", items: gas }
  ] } }));
  let j = await ok(app("GET", `jobs/${id}`, { cookie: owner }));
  assert.deepEqual(j.variants.map((v) => [v.id, v.name, v.work_total + v.mat_total]), [["gas", "Plynový kondenzační kotel", 57000], ["hp", "Varianta B", 210000], ["pv", "TČ + fotovoltaika", 350000]], "empty ones dropped, at most 3");
  assert.equal(j.items.length, 0);

  const token = (await ok(app("POST", `jobs/${id}/share`, { cookie: owner }))).public_token;
  const accept = (body, ip = "198.51.100.60") => call("POST", `/api/app/public/rozpocet/${token}/accept`, { body, ip });
  let page = (await call("GET", `/api/app/public/rozpocet/${token}`)).text;
  assert.match(page, /Nabídka ve variantách/);
  assert.match(page, /tři možnosti/);
  assert.equal((page.match(/<input type="radio" name="variant" form="acc"/g) || []).length, 3);
  assert.match(page, /data-total="210000"/);
  assert.match(page, /Dotace &lt;b&gt;NZÚ&lt;\/b&gt;/);
  assert.match(page, /Potvrdit objednávku/);
  assert.match(page, /Co obsahuje \(3 položek\)/);

  const good = { name: "Jana Nováková", agree: true, signature: SIG, variant: "hp", total: 210000 };
  assert.equal((await accept({ ...good, variant: undefined })).status, 400, "a variant must be chosen");
  assert.equal((await accept({ ...good, variant: "empty" })).status, 400);
  assert.equal((await accept({ ...good, total: 57000 })).status, 409, "the total of another variant");
  assert.deepEqual((await accept(good)).data, { ok: true });
  assert.deepEqual((await accept(good)).data, { ok: true, already: true });

  j = await ok(app("GET", `jobs/${id}`, { cookie: owner }));
  assert.equal(j.quote_variant, "Varianta B");
  assert.equal(j.quote_accepted_total, 210000);
  assert.equal(j.work_total + j.mat_total, 210000);
  assert.deepEqual(j.items.map((i) => i.name), ["Montáž TČ", "Tepelné čerpadlo 8 kW"], "the chosen variant is the job's estimate");
  page = (await call("GET", `/api/app/public/rozpocet/${token}`)).text;
  assert.match(page, /✓ Potvrzeno – varianta „Varianta B“/);
  assert.match(page, /Práce a materiál – varianta „Varianta B“/);
  assert.doesNotMatch(page, /name="variant"/);
  assert.doesNotMatch(page, /Potvrdit objednávku/);
  const log = (await ok(app("GET", `audit?job=${id}`, { cookie: owner }))).list.map((a) => a.text).join("\n");
  assert.match(log, /Клієнт обрав варіант «Varianta B» і підтвердив кошторис/);
  assert.match(log, /варіанти пропозиції: Plynový kondenzační kotel 57 000 Kč, Varianta B 210 000 Kč, TČ \+ fotovoltaika 350 000 Kč/);

  // one variant only — an ordinary estimate again
  await ok(app("PATCH", `jobs/${id}`, { cookie: owner, body: { variants: [{ id: "gas", name: "Kotel", items: gas }] } }));
  page = (await call("GET", `/api/app/public/rozpocet/${token}`)).text;
  assert.doesNotMatch(page, /Nabídka ve variantách/);
  assert.match(page, /✓ Potvrzeno/);
  void start;
});

test("real consumption: the firm's coefficient is the median of «real ÷ calculated» over the houses with bills", async () => {
  // nothing typed yet in any calculation
  let c = await ok(app("GET", "calcs/calibration", { cookie: owner }));
  assert.equal(c.n, 0);
  assert.equal(c.median, null);

  const mk = async (title, bills, extra = {}) => (await ok(app("POST", "calcs", { cookie: owner, body: { title, job_id: extra.job, data: { cost: { bills } } } }))).id;
  await mk("Dům A", { fuel: "gas_m3", amount: 1650, k: 1.25 }, { job: jobId });
  await mk("Dům B", { fuel: "el", amount: 9000, k: 0.8 });
  await mk("Dům C", { fuel: "pel", amount: 4.5, k: 1.05 });
  await mk("Bez čísla", { fuel: "gas_m3", amount: "", k: null });   // bills opened, nothing to count
  await mk("Překlep", { fuel: "gas_m3", amount: 99999, k: 7 });     // outside 0,2–3 → not believed
  const gone = await mk("Smazaný", { fuel: "gas_m3", amount: 1500, k: 2.5 });
  await ok(app("DELETE", `calcs/${gone}`, { cookie: owner }));

  c = await ok(app("GET", "calcs/calibration", { cookie: master }));   // the whole team sees what the firm learnt
  assert.equal(c.n, 3);
  assert.deepEqual(c.list.map((x) => x.title).sort(), ["Dům A", "Dům B", "Dům C"]);
  assert.equal(c.median, 1.05);
  assert.equal(c.mean, Math.round(((1.25 + 0.8 + 1.05) / 3) * 1000) / 1000);
  const a = c.list.find((x) => x.title === "Dům A");
  assert.equal(a.fuel, "gas_m3");
  assert.equal(a.amount, 1650);
  assert.ok(a.client_name, "the client of the job is shown next to its number");
  assert.equal(c.list.find((x) => x.title === "Dům B").data, undefined, "only the numbers, not the whole calculation");

  // the owner stores it as the firm's coefficient (energy settings keep their prices)
  const s = await ok(app("PATCH", "settings", { cookie: owner, body: { energy: { gas_kwh: 2.35, el_fix: 4800, calib: c.median, calib_n: c.n } } }));
  assert.deepEqual(JSON.parse(s.energy), { gas_kwh: 2.35, el_fix: 4800, calib: 1.05, calib_n: 3 });
  assert.equal((await app("GET", "calcs/calibration")).status, 401, "not without logging in");
});
