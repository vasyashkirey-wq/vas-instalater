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
