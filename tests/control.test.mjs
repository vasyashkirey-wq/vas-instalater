// Owner control, money and planning (migration 0006): change log, trash, on the way / on site,
// cash on hand, pay, days off and online booking, planning warnings, the client's online
// confirmation of an estimate, debtors, company expenses, accountant export, DPH, reviews.
// Runs the real Worker (wrangler dev) with an empty database; the tests build on each other.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv?.stop(); });

let ipNo = 0;
const newIp = () => `203.0.113.${++ipNo}`;
async function call(method, path, { body, cookie, ip = "198.51.100.7" } = {}) {
  const h = { "cf-connecting-ip": ip };
  if (cookie) h.cookie = cookie;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { payload = JSON.stringify(body); h["content-type"] = "application/json"; }
  const res = await fetch(srv.base + path, { method, body: payload, headers: h, redirect: "manual" });
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()); // keeps a CSV's BOM
  let data = null;
  try { data = JSON.parse(text); } catch { /* HTML or CSV */ }
  return { status: res.status, data, text, headers: res.headers, cookie: ((res.headers.get("set-cookie") || "").match(/vi_s=[^;]*/) || [])[0] };
}
const app = (method, path, opts) => call(method, "/api/app/" + path, opts);
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.data; };

// Dates in Prague time, as the app and the server count them
const pragueDay = (n = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date(Date.now() + n * 86400000));
const TODAY = pragueDay(0), MONTH = TODAY.slice(0, 7), YEAR = TODAY.slice(0, 4);
const PAST = "2025-03"; // a quiet month for the pay and expense sums
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const ITEMS = [{ kind: "work", name: "Výměna baterie", unit: "шт", price: 1000, qty: 1 }, { kind: "mat", name: "Baterie", unit: "шт", price: 500, qty: 1 }];

let owner, master, ownerId, masterId;
const newJob = (body, cookie = owner) => ok(app("POST", "jobs", { cookie, body: { client_name: "Klient", ...body } }));
const audit = async (q) => (await ok(app("GET", "audit?" + q, { cookie: owner }))).list;

test("setup: owner and a worker", async () => {
  let r = await app("POST", "auth/register", { ip: newIp(), body: { name: "Petro Zeikan", phone: "+420 777 100 200", password: "heslo-majitele", setup_code: OWNER_CODE, firm: "Test" } });
  owner = r.cookie;
  const inv = (await ok(app("POST", "team/invite", { cookie: owner, body: { name: "Ivan", role: "master" } }))).token;
  r = await app("POST", "auth/register", { ip: newIp(), body: { name: "Ivan Master", phone: "+420 777 300 400", password: "heslo-mistra", invite: inv } });
  master = r.cookie;
  assert.ok(owner && master);
  const users = (await ok(app("GET", "team", { cookie: owner }))).users;
  ownerId = users.find((u) => u.role === "owner").id;
  masterId = users.find((u) => u.role === "master").id;
  assert.equal(users.find((u) => u.id === masterId).field, 1, "a new person goes out on jobs by default");
  assert.equal(users.find((u) => u.id === masterId).pay_type, "none");
});

// ---------- change log ----------
test("change log: who created and changed a job, in words", async () => {
  const { id } = await newJob({ title: "Kapající baterie", address: "Ječná 1", start_at: `${TODAY}T08:00`, worker_id: masterId });
  await ok(app("PATCH", `jobs/${id}`, { cookie: owner, body: { start_at: `${TODAY}T09:30`, title: "Kapající baterie v kuchyni" } }));
  await ok(app("PATCH", `jobs/${id}`, { cookie: owner, body: { items: ITEMS } }));
  const log = await audit(`job=${id}`);
  const texts = log.map((a) => a.text).join("\n");
  assert.match(texts, /Створив заявку №\d+ «Kapající baterie» для Klient, на \d\d\.\d\d\. 08:00, їде Ivan Master/);
  assert.match(texts, /час: \d\d\.\d\d\. 08:00 → \d\d\.\d\d\. 09:30/);
  assert.match(texts, /назва: «Kapající baterie» → «Kapající baterie v kuchyni»/);
  assert.match(texts, /кошторис: 0 Kč → 1 500 Kč/);
  assert.ok(log.every((a) => a.user_name === "Petro Zeikan"));
  assert.ok(log[0].id > log[1].id, "newest first");
  // filters and access
  assert.ok((await audit("kind=jobs")).length >= 3);
  assert.equal((await audit("kind=stock")).length, 0);
  assert.equal((await app("GET", "audit", { cookie: master })).status, 403, "a worker cannot read the log");
});

test("change log: quick stock changes merge into one line, and +1 −1 leaves none", async () => {
  const { id } = await ok(app("POST", "stock", { cookie: master, body: { name: "Sifon", qty: 5 } }));
  for (const d of [1, 1, 1]) await ok(app("PATCH", `stock/${id}`, { cookie: master, body: { delta: d } }));
  let lines = (await audit("kind=stock")).filter((a) => a.text.startsWith("Склад «Sifon»"));
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /5 → 8 шт/);
  for (const d of [-1, -1, -1]) await ok(app("PATCH", `stock/${id}`, { cookie: master, body: { delta: d } }));
  lines = (await audit("kind=stock")).filter((a) => a.text.startsWith("Склад «Sifon»"));
  assert.equal(lines.length, 0, "back where it started: nothing to log");
});

test("change log: a request from the website is logged as «Сайт»", async () => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ jmeno: "Web Klient", telefon: "+420 731 909 808", popis: "Teče", stranka: "/" })) fd.append(k, v);
  await call("POST", "/api/lead", { body: fd, ip: newIp() });
  const line = (await audit("kind=jobs")).find((a) => a.text.includes("Web Klient"));
  assert.ok(line, "logged");
  assert.equal(line.user_name, "Сайт");
  assert.match(line.text, /^Нова заявка з сайту №\d+/);
});

// ---------- trash ----------
test("trash: a deleted job disappears everywhere for 30 days and can be restored", async () => {
  const { id } = await newJob({ client_name: "Košová", client_phone: "+420 602 000 111", title: "Do koše", start_at: `${TODAY}T18:00` });
  const clientId = (await ok(app("GET", `jobs/${id}`, { cookie: owner }))).client_id;
  assert.equal((await app("DELETE", `jobs/${id}`, { cookie: master })).status, 403, "a worker cannot delete");
  assert.equal((await app("DELETE", `jobs/${id}?forever=1`, { cookie: owner })).status, 400, "only from the trash");
  await ok(app("DELETE", `jobs/${id}`, { cookie: owner }));

  const day = await ok(app("GET", `jobs?from=${TODAY}&to=${pragueDay(1)}`, { cookie: owner }));
  assert.ok(!day.some((j) => j.id === id), "not in the calendar");
  assert.ok(!(await ok(app("GET", `clients/${clientId}`, { cookie: owner }))).jobs.some((j) => j.id === id), "not in the client's history");
  const trash = await ok(app("GET", "trash", { cookie: owner }));
  const t = trash.find((j) => j.id === id);
  assert.ok(t, "in the trash");
  assert.equal(t.deleted_by_name, "Petro Zeikan");
  assert.ok(t.purge_at > t.deleted_at);
  const full = await ok(app("GET", `jobs/${id}`, { cookie: owner }));
  assert.ok(full.deleted_at, "the owner can still open it");
  assert.equal((await app("PATCH", `jobs/${id}`, { cookie: owner, body: { title: "x" } })).status, 404, "but not change it");
  assert.equal((await app("GET", `jobs/${id}`, { cookie: master })).status, 404);
  assert.equal((await app("GET", "trash", { cookie: master })).status, 403);

  await ok(app("POST", `jobs/${id}/restore`, { cookie: owner }));
  assert.ok((await ok(app("GET", `jobs?from=${TODAY}&to=${pragueDay(1)}`, { cookie: owner }))).some((j) => j.id === id), "back in the calendar");
  await ok(app("DELETE", `jobs/${id}`, { cookie: owner }));
  await ok(app("DELETE", `jobs/${id}?forever=1`, { cookie: owner }));
  assert.equal((await app("GET", `jobs/${id}`, { cookie: owner })).status, 404, "gone for good");
  const texts = (await audit(`job=${id}`)).map((a) => a.text).join("\n");
  assert.match(texts, /Видалив №\d+ «Do koše» \(у кошику 30 днів\)/);
  assert.match(texts, /Відновив/);
  assert.match(texts, /Остаточно видалив/);
});

// ---------- planning ----------
test("planning: the same person twice within 2 hours, or on a day off, is a warning", async () => {
  const D = pragueDay(9);
  const a = await newJob({ title: "A", start_at: `${D}T10:00`, worker_id: masterId });
  assert.deepEqual(a.warnings, []);
  const b = await newJob({ title: "B", start_at: `${D}T11:30`, worker_id: masterId });
  assert.equal(b.warnings.length, 1);
  assert.match(b.warnings[0], /^Ivan: уже є виклик о 10:00 — A/);
  const c = await newJob({ title: "C", start_at: `${D}T14:00`, worker_id: masterId });
  assert.deepEqual(c.warnings, [], "2½ hours later is fine");
  const moved = await ok(app("PATCH", `jobs/${c.id}`, { cookie: owner, body: { start_at: `${D}T11:50` } }));
  assert.equal(moved.warnings.length, 2, "moving it next to both");
  const edge = await ok(app("PATCH", `jobs/${c.id}`, { cookie: owner, body: { start_at: `${D}T12:00` } }));
  assert.equal(edge.warnings.length, 1, "exactly 2 hours after A is fine");
  const other = await newJob({ title: "D", start_at: `${D}T10:30`, worker_id: ownerId });
  assert.deepEqual(other.warnings, [], "another person at the same time is fine");

  // A day off: warning when planning onto it, and a list of jobs to hand over when adding it
  const E = pragueDay(10);
  const e = await newJob({ title: "E", start_at: `${E}T09:00`, worker_id: masterId });
  const off = await ok(app("POST", "absences", { cookie: master, body: { date_from: E, date_to: pragueDay(11), note: "Dovolená" } }));
  assert.equal(off.warnings.length, 1);
  assert.match(off.warnings[0], /Ivan має виклик .* — E \(№\d+\): передайте його іншому/);
  const f = await newJob({ title: "F", start_at: `${pragueDay(11)}T09:00`, worker_id: masterId });
  assert.deepEqual(f.warnings, ["Ivan: цього дня не працює (Dovolená)"]);
  assert.ok(e.id);
});

test("days off: a worker manages only his own; everybody sees them", async () => {
  const list = await ok(app("GET", "absences", { cookie: master }));
  const mine = list.find((a) => a.user_id === masterId);
  assert.ok(mine && mine.name === "Ivan Master");
  const ownerOff = await ok(app("POST", "absences", { cookie: master, body: { user_id: ownerId, date_from: pragueDay(20), date_to: pragueDay(20) } }));
  const all = await ok(app("GET", "absences", { cookie: owner }));
  assert.equal(all.find((a) => a.id === ownerOff.id).user_id, masterId, "a worker cannot add days off for someone else");
  const theirs = await ok(app("POST", "absences", { cookie: owner, body: { user_id: ownerId, date_from: pragueDay(21) } }));
  assert.equal((await app("DELETE", `absences/${theirs.id}`, { cookie: master })).status, 403);
  await ok(app("DELETE", `absences/${theirs.id}`, { cookie: owner }));
  await ok(app("DELETE", `absences/${ownerOff.id}`, { cookie: master }));
  assert.equal((await app("POST", "absences", { cookie: owner, body: { date_from: pragueDay(5), date_to: pragueDay(4) } })).status, 400);
});

test("online booking: days off take people away; nobody left = no free windows that day", async () => {
  const slots = async () => (await call("GET", "/api/slots")).data;
  const free = (s, d) => s.days.find((x) => x.date === d)?.windows.filter((w) => w.free).length ?? 0;
  const D = (await slots()).days.map((d) => d.date).filter((d) => d > TODAY && d > pragueDay(1)).find(Boolean);
  assert.ok(D, "a bookable day");
  assert.ok(free(await slots(), D) > 0);
  const a1 = await ok(app("POST", "absences", { cookie: owner, body: { user_id: masterId, date_from: D } }));
  assert.ok(free(await slots(), D) > 0, "one of two people off: still one place per window");
  const a2 = await ok(app("POST", "absences", { cookie: owner, body: { user_id: ownerId, date_from: D } }));
  assert.equal(free(await slots(), D), 0, "both off");
  await ok(app("DELETE", `absences/${a1.id}`, { cookie: owner }));
  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { field: false } }));
  assert.equal(free(await slots(), D), 0, "the only person who goes out on jobs is off");
  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { field: true } }));
  assert.ok(free(await slots(), D) > 0);
  await ok(app("DELETE", `absences/${a2.id}`, { cookie: owner }));

  // A deleted job does not keep its window taken
  const before = free(await slots(), D);
  const { id } = await newJob({ title: "Okno", start_at: `${D}T08:00` });
  assert.equal(free(await slots(), D), before - 1);
  await ok(app("DELETE", `jobs/${id}`, { cookie: owner }));
  assert.equal(free(await slots(), D), before);
});

test("online booking for two people: two jobs per window, one fewer on a day off; a colleague without an account counts too", async () => {
  await ok(app("PATCH", "settings", { cookie: owner, body: { booking_capacity: "2" } }));
  const slots = async () => (await call("GET", "/api/slots")).data;
  const s0 = await slots();
  const D = s0.days.map((d) => d.date).filter((d) => d > pragueDay(1)).at(-1);
  const W = s0.days.find((d) => d.date === D).windows[0].start;
  const free = async () => (await slots()).days.find((d) => d.date === D).windows.find((w) => w.start === W).free;
  assert.equal(await free(), true);
  const j1 = await newJob({ title: "První", start_at: `${D}T${W}` });
  assert.equal(await free(), true, "one of two places taken");
  const off = await ok(app("POST", "absences", { cookie: owner, body: { user_id: masterId, date_from: D } }));
  assert.equal(await free(), false, "one of the two is off: the window is full");
  await ok(app("DELETE", `absences/${off.id}`, { cookie: owner }));

  // Only the owner is marked in the app; the colleague has no account yet: still two places
  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { field: false } }));
  assert.equal(await free(), true);
  const ownOff = await ok(app("POST", "absences", { cookie: owner, body: { date_from: D } }));
  assert.equal(await free(), false, "the owner is off: one place left, and it is taken");
  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { field: true } }));
  await ok(app("DELETE", `absences/${ownOff.id}`, { cookie: owner }));
  await ok(app("DELETE", `jobs/${j1.id}`, { cookie: owner }));
  await ok(app("PATCH", "settings", { cookie: owner, body: { booking_capacity: "1" } }));
});

// ---------- on the way / on site ----------
let jobToday;
test("on the way → on site: the owner sees who is where, the work timer starts and stops at finish", async () => {
  jobToday = (await newJob({ client_name: "Nováková", client_phone: "+420 603 111 222", title: "Bojler", address: "Vinohradská 5", start_at: `${TODAY}T23:00`, worker_id: masterId })).id;
  await ok(app("PATCH", `jobs/${jobToday}`, { cookie: owner, body: { items: ITEMS } }));
  assert.equal((await app("POST", `jobs/${jobToday}/progress`, { cookie: master, body: { step: "fly" } })).status, 400);

  let j = await ok(app("POST", `jobs/${jobToday}/progress`, { cookie: master, body: { step: "onway", eta: "22:45" } }));
  assert.ok(j.onway_at);
  assert.equal(j.eta, "22:45");
  let me = (await ok(app("GET", "dashboard", { cookie: owner }))).team_now.find((p) => p.id === masterId);
  assert.equal(me.state, "onway");
  assert.equal(me.job.id, jobToday);
  assert.equal(me.job.eta, "22:45");
  assert.equal((await ok(app("GET", "dashboard", { cookie: master }))).team_now, undefined, "a worker does not get the team panel");

  j = await ok(app("POST", `jobs/${jobToday}/progress`, { cookie: master, body: { step: "arrived" } }));
  assert.ok(j.arrived_at);
  assert.equal(j.time_log.length, 1);
  assert.equal(j.time_log[0].end, null, "timer is running");
  assert.equal(j.time_log[0].who, masterId);
  me = (await ok(app("GET", "dashboard", { cookie: owner }))).team_now.find((p) => p.id === masterId);
  assert.equal(me.state, "onsite");

  j = await ok(app("POST", `jobs/${jobToday}/progress`, { cookie: master, body: { step: "reset" } }));
  assert.equal(j.arrived_at, null);
  assert.equal(j.time_log.length, 0, "a mistaken «on site» takes back its timer");
  await ok(app("POST", `jobs/${jobToday}/progress`, { cookie: master, body: { step: "arrived" } }));
  await ok(app("POST", `jobs/${jobToday}/finish`, { cookie: master }));
  j = await ok(app("GET", `jobs/${jobToday}`, { cookie: owner }));
  assert.equal(j.status, "done");
  assert.ok(j.time_log[0].end, "finishing stops the timer");
  const texts = (await audit(`job=${jobToday}`)).map((a) => a.text).join("\n");
  assert.match(texts, /Їде на №\d+ «Bojler», буде о 22:45/);
  assert.match(texts, /На місці: №\d+ «Bojler», Vinohradská 5/);
  assert.match(texts, /Завершив №\d+ «Bojler»: рахунок \d+ на 1 500 Kč/);
});

// ---------- cash ----------
test("cash: a worker's cash stays on hand until the owner takes it", async () => {
  await ok(app("POST", `jobs/${jobToday}/paid`, { cookie: master, body: { method: "cash" } }));
  let d = await ok(app("GET", "dashboard", { cookie: master }));
  assert.equal(d.cash_mine, 1500);
  assert.equal(d.cash_mine_jobs, 1);
  const mine = await ok(app("GET", "cash", { cookie: master }));
  assert.equal(mine.total, 1500);
  assert.deepEqual(mine.history, [], "a worker does not see the owner's cash history");
  let all = await ok(app("GET", "cash", { cookie: owner }));
  assert.equal(all.total, 1500);
  assert.equal(all.people[0].user_id, masterId);
  assert.equal((await ok(app("GET", "dashboard", { cookie: owner }))).cash_total, 1500);
  const j = await ok(app("GET", `jobs/${jobToday}`, { cookie: owner }));
  assert.equal(j.paid_by_name, "Ivan Master");

  assert.equal((await app("POST", "cash/handover", { cookie: master, body: { user_id: masterId } })).status, 403);
  const h = await ok(app("POST", "cash/handover", { cookie: owner, body: { user_id: masterId } }));
  assert.deepEqual([h.amount, h.count], [1500, 1]);
  all = await ok(app("GET", "cash", { cookie: owner }));
  assert.equal(all.total, 0);
  assert.match(all.history[0].text, /Прийняв готівку від Ivan Master: 1 500 Kč \(№\d+\)/);
  assert.equal((await app("POST", "cash/handover", { cookie: owner, body: { user_id: masterId } })).status, 400, "nothing left");
  assert.equal((await app("POST", `jobs/${jobToday}/paid`, { cookie: master, body: { undo: true } })).status, 403, "handed cash: only the owner can undo");
  d = await ok(app("GET", "dashboard", { cookie: master }));
  assert.equal(d.cash_mine, 0);

  // Cash the owner takes himself is in the till at once
  const { id } = await newJob({ title: "Majitel hotově", start_at: `${TODAY}T07:00`, worker_id: ownerId });
  await ok(app("PATCH", `jobs/${id}`, { cookie: owner, body: { items: ITEMS } }));
  await ok(app("POST", `jobs/${id}/finish`, { cookie: owner }));
  await ok(app("POST", `jobs/${id}/paid`, { cookie: owner, body: { method: "cash" } }));
  assert.equal((await ok(app("GET", "cash", { cookie: owner }))).total, 0);
  await ok(app("POST", `jobs/${id}/paid`, { cookie: owner, body: { undo: true } }));
  const back = await ok(app("GET", `jobs/${id}`, { cookie: owner }));
  assert.equal(back.status, "done");
  assert.equal(back.cash_handed_at, null);
});

// ---------- pay ----------
test("pay: % of the work or per hour from the timer, payouts and what is still due", async () => {
  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { pay_type: "percent", pay_rate: 30 } }));
  const { id } = await newJob({ title: "Březen", start_at: `${PAST}-10T09:00`, worker_id: masterId });
  await ok(app("PATCH", `jobs/${id}`, { cookie: owner, body: { items: ITEMS, time_log: [{ start: `${PAST}-10T08:00:00.000Z`, end: `${PAST}-10T10:30:00.000Z`, who: masterId }] } }));
  await ok(app("POST", `jobs/${id}/finish`, { cookie: owner }));

  let p = (await ok(app("GET", `payroll?month=${PAST}`, { cookie: owner }))).people.find((x) => x.id === masterId);
  assert.deepEqual([p.jobs, p.work, p.income, p.hours, p.pay, p.unpaid], [1, 1000, 1500, 2.5, 300, 1500], "30 % of the work without material");
  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { pay_type: "hour", pay_rate: 250 } }));
  p = (await ok(app("GET", `payroll?month=${PAST}`, { cookie: owner }))).people.find((x) => x.id === masterId);
  assert.equal(p.pay, 625, "2.5 h × 250 Kč");

  assert.equal((await app("POST", "payouts", { cookie: master, body: { user_id: masterId, month: PAST, amount: 100 } })).status, 403);
  assert.equal((await app("POST", "payouts", { cookie: owner, body: { user_id: masterId, month: "březen", amount: 100 } })).status, 400);
  const po = await ok(app("POST", "payouts", { cookie: owner, body: { user_id: masterId, month: PAST, amount: 400, note: "záloha" } }));
  p = (await ok(app("GET", `payroll?month=${PAST}`, { cookie: owner }))).people.find((x) => x.id === masterId);
  assert.deepEqual([p.paid, p.due, p.payouts.length], [400, 225, 1]);
  const own = (await ok(app("GET", `payroll?month=${PAST}`, { cookie: master }))).people;
  assert.deepEqual(own.map((x) => x.id), [masterId], "a worker sees only his own pay");
  assert.match((await audit("kind=money")).find((a) => a.text.startsWith("Виплатив")).text, /Виплатив Ivan Master 400 Kč за березень 2025 \(záloha\)/);
  await ok(app("DELETE", `payouts/${po.id}`, { cookie: owner }));
  p = (await ok(app("GET", `payroll?month=${PAST}`, { cookie: owner }))).people.find((x) => x.id === masterId);
  assert.equal(p.paid, 0);

  await ok(app("PATCH", `team/${masterId}`, { cookie: owner, body: { pay_type: "percent", pay_rate: 250 } }));
  assert.equal((await ok(app("GET", "team", { cookie: owner }))).users.find((u) => u.id === masterId).pay_rate, 100, "a percentage is at most 100");
  assert.equal((await ok(app("GET", "team", { cookie: master }))).users[0].pay_rate, undefined, "a worker does not see rates");
  assert.match((await audit("kind=team")).map((a) => a.text).join("\n"), /Ivan Master: оплата: 30 % від робіт → 250 Kč за годину/);
});

// ---------- company expenses, report, DPH ----------
test("report: company expenses, wages and the DPH turnover counter", async () => {
  assert.equal((await app("POST", "expenses", { cookie: master, body: { category: "fuel", amount: 100 } })).status, 403);
  assert.equal((await app("POST", "expenses", { cookie: owner, body: { category: "fuel", amount: 0 } })).status, 400);
  const e1 = await ok(app("POST", "expenses", { cookie: owner, body: { category: "fuel", amount: 1200, day: `${PAST}-05`, note: "Shell" } }));
  await ok(app("POST", "expenses", { cookie: owner, body: { category: "insurance", amount: 800, day: `${PAST}-06` } }));
  const ex = await ok(app("GET", `expenses?month=${PAST}`, { cookie: owner }));
  assert.equal(ex.total, 2000);
  assert.deepEqual(ex.byCat, { fuel: 1200, insurance: 800 });
  const next = await ok(app("GET", "expenses?month=2025-04", { cookie: owner }));
  assert.deepEqual(next.prev.list.map((x) => x.category), ["insurance"], "regular payments of last month, to copy");

  const r = await ok(app("GET", `report?month=${PAST}`, { cookie: owner }));
  assert.equal(r.income, 1500);
  assert.equal(r.expenses, 2000);
  assert.equal(r.net, 1500 - 500 - 0 - 2000, "income − material − job costs − company expenses");
  assert.equal(r.wages, 100 * 1000 / 100, "100 % of the work (the rate set in the test above)");
  assert.equal(r.team.find((p) => p.id === masterId).income, 1500);
  await ok(app("DELETE", `expenses/${e1.id}`, { cookie: owner }));
  assert.equal((await ok(app("GET", `report?month=${PAST}`, { cookie: owner }))).expenses, 800);

  // DPH: invoices of this calendar year (by the day they were done)
  const now = await ok(app("GET", `report?month=${MONTH}`, { cookie: owner }));
  assert.equal(now.turnover.year, YEAR);
  assert.equal(now.turnover.sum, 3 * 1500, "three invoices finished this year (the March job was finished today too)");
  assert.equal(now.turnover.limit, 2000000);
  assert.equal(now.turnover.limit_now, 2536500);
  assert.equal(now.turnover.payer, false);
  await ok(app("PATCH", "settings", { cookie: owner, body: { dph: "1" } }));
  assert.equal((await ok(app("GET", `report?month=${MONTH}`, { cookie: owner }))).turnover.payer, true);
  await ok(app("PATCH", "settings", { cookie: owner, body: { dph: "0" } }));
});

test("accountant export: invoices and expenses as CSV for Excel", async () => {
  let r = await app("GET", `export?kind=invoices&period=${YEAR}`, { cookie: owner });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/csv/);
  assert.match(r.headers.get("content-disposition"), new RegExp(`filename="vas-instalater-faktury-${YEAR}\\.csv"`));
  assert.equal(r.text.charCodeAt(0), 0xfeff, "BOM so Excel reads UTF-8");
  const lines = r.text.trim().split("\r\n");
  assert.match(lines[0], /^"Číslo faktury";"Datum vystavení";"Datum splatnosti";"Datum úhrady";"Způsob úhrady";"Odběratel"/);
  assert.equal(lines.length, 1 + 3);
  assert.ok(lines.some((l) => l.includes('"hotově"') && l.includes('"zaplaceno"') && l.includes('"Nováková"')));

  r = await app("GET", `export?kind=expenses&period=${PAST}`, { cookie: owner });
  assert.match(r.text, /"Datum";"Kategorie";"Popis";"Částka Kč";"Typ";"Zadal"/);
  assert.match(r.text, /"Pojištění";"";"800";"firma"/);
  assert.equal((await app("GET", "export?kind=invoices&period=2026-13", { cookie: owner })).status, 400);
  assert.equal((await app("GET", `export?kind=invoices&period=${YEAR}`, { cookie: master })).status, 403);
});

// ---------- debtors ----------
test("debtors: due date from the setting, also printed on the invoice; reminders are counted", async () => {
  await ok(app("PATCH", "settings", { cookie: owner, body: { due_days: "30", iban: "CZ6508000000192000145399" } }));
  assert.equal((await ok(app("GET", "settings", { cookie: owner }))).due_days, "30");
  const d = await ok(app("GET", "debtors", { cookie: owner }));
  assert.equal(d.due_days, 30);
  const j = d.list.find((x) => x.title === "Majitel hotově");
  assert.ok(j, "finished and not paid");
  assert.equal(j.late_days, 0);
  const due = new Date(Date.parse(j.done_at.slice(0, 10) + "T12:00:00Z") + 30 * 86400000).toISOString().slice(0, 10);
  assert.equal(j.due, due);
  const page = await call("GET", `/api/app/public/akt/${j.public_token}`);
  const [y, m, dd] = due.split("-").map(Number);
  assert.ok(page.text.includes(`Splatnost: ${dd}. ${m}. ${y}`), "the invoice shows the same due date");

  assert.equal((await app("POST", `jobs/${j.id}/pay-reminded`, { cookie: master })).status, 403);
  assert.equal((await ok(app("POST", `jobs/${j.id}/pay-reminded`, { cookie: owner }))).pay_reminders, 1);
  assert.equal((await ok(app("POST", `jobs/${j.id}/pay-reminded`, { cookie: owner }))).pay_reminders, 2);
  assert.equal((await ok(app("GET", "debtors", { cookie: owner }))).list.find((x) => x.id === j.id).pay_reminders, 2);
  assert.equal((await app("GET", "debtors", { cookie: master })).status, 403);
  await ok(app("PATCH", "settings", { cookie: owner, body: { due_days: "999" } }));
  assert.equal((await ok(app("GET", "settings", { cookie: owner }))).due_days, "14", "a nonsense value falls back to 14");
});

// ---------- the client confirms the estimate ----------
test("the client confirms the estimate online with a name, consent and a signature", async () => {
  // A website request with a chosen time waits as «new» until someone confirms it
  const slots = (await call("GET", "/api/slots")).data;
  const termin = slots.days.flatMap((d) => d.windows.filter((w) => w.free).map((w) => `${d.date}T${w.start}`)).at(-1);
  const fd = new FormData();
  for (const [k, v] of Object.entries({ jmeno: "Online Klient", telefon: "+420 731 515 616", popis: "Nový bojler", termin, termin_text: "x" })) fd.append(k, v);
  await call("POST", "/api/lead", { body: fd, ip: newIp() });
  const job = (await ok(app("GET", "jobs?status=new", { cookie: owner }))).find((x) => x.client_phone === "+420 731 515 616");
  assert.equal(job.start_at, termin);
  const token = (await ok(app("POST", `jobs/${job.id}/share`, { cookie: owner }))).public_token;
  const accept = (body, ip = "198.51.100.40") => call("POST", `/api/app/public/rozpocet/${token}/accept`, { body, ip });

  assert.equal((await accept({ name: "Online Klient", agree: true, signature: SIG, total: 0 })).status, 409, "an empty estimate cannot be confirmed");
  assert.doesNotMatch((await call("GET", `/api/app/public/rozpocet/${token}`)).text, /Potvrdit objednávku/);
  await ok(app("PATCH", `jobs/${job.id}`, { cookie: owner, body: { items: ITEMS } }));
  assert.match((await call("GET", `/api/app/public/rozpocet/${token}`)).text, /Potvrdit objednávku/);

  const good = { name: "Online Klient", agree: true, signature: SIG, total: 1500 };
  assert.equal((await accept({ ...good, name: "" })).status, 400);
  assert.equal((await accept({ ...good, agree: false })).status, 400);
  assert.equal((await accept({ ...good, signature: "data:image/svg+xml;base64,PHN2Zz4=" })).status, 400);
  assert.equal((await accept({ ...good, total: 1400 })).status, 409, "the estimate changed in the meantime");
  assert.deepEqual((await accept(good)).data, { ok: true });
  assert.deepEqual((await accept(good)).data, { ok: true, already: true });

  let j = await ok(app("GET", `jobs/${job.id}`, { cookie: owner }));
  assert.equal(j.status, "planned", "confirmed with a time: planned");
  assert.equal(j.quote_accepted_name, "Online Klient");
  assert.equal(j.quote_accepted_total, 1500);
  assert.equal(j.quote_signature, SIG);
  const page = (await call("GET", `/api/app/public/rozpocet/${token}`)).text;
  assert.match(page, /✓ Potvrzeno/);
  assert.doesNotMatch(page, /Potvrdit objednávku/);
  assert.ok((await ok(app("GET", "dashboard", { cookie: owner }))).quotes.some((x) => x.id === job.id), "on the owner's home screen");
  assert.equal((await ok(app("GET", "notify-latest", { cookie: owner }))).title, "Клієнт підтвердив кошторис");
  const line = (await audit(`job=${job.id}`)).find((a) => a.text.startsWith("Клієнт підтвердив"));
  assert.equal(line.user_name, "Online Klient (клієнт)");

  // The estimate changes after the confirmation: the page asks again
  await ok(app("PATCH", `jobs/${job.id}`, { cookie: owner, body: { items: ITEMS.concat([{ kind: "work", name: "Doprava", unit: "шт", price: 300, qty: 1 }]) } }));
  assert.match((await call("GET", `/api/app/public/rozpocet/${token}`)).text, /Potvrdit objednávku/);
  assert.equal((await accept({ ...good, total: 1800 })).status, 200);
  j = await ok(app("GET", `jobs/${job.id}`, { cookie: owner }));
  assert.equal(j.quote_accepted_total, 1800);

  // A finished job cannot be confirmed any more
  await ok(app("POST", `jobs/${job.id}/finish`, { cookie: owner }));
  assert.equal((await accept({ ...good, total: 1800 }, "198.51.100.41")).status, 409);
  assert.equal((await call("POST", "/api/app/public/rozpocet/nonexistent/accept", { body: good, ip: "198.51.100.42" })).status, 404);
});

test("the estimate confirmation is limited to 10 tries an hour from one address", async () => {
  const ip = "198.51.100.77";
  for (let i = 0; i < 10; i++) assert.notEqual((await call("POST", "/api/app/public/rozpocet/nope/accept", { body: {}, ip })).status, 429);
  assert.equal((await call("POST", "/api/app/public/rozpocet/nope/accept", { body: {}, ip })).status, 429);
});

// ---------- reviews ----------
test("reviews: paid jobs wait for a review request until it is marked", async () => {
  const list = await ok(app("GET", "reviews", { cookie: owner }));
  const j = list.find((x) => x.id === jobToday);
  assert.ok(j, "the paid job is waiting");
  assert.equal(j.client_name, "Nováková");
  assert.ok((await ok(app("GET", "reviews", { cookie: master }))).some((x) => x.id === jobToday), "the worker sees his own");
  const before = (await ok(app("GET", "dashboard", { cookie: owner }))).reviews;
  await ok(app("POST", `jobs/${jobToday}/review-asked`, { cookie: master }));
  assert.ok(!(await ok(app("GET", "reviews", { cookie: owner }))).some((x) => x.id === jobToday));
  assert.equal((await ok(app("GET", "dashboard", { cookie: owner }))).reviews, before - 1);
  assert.ok((await ok(app("GET", `jobs/${jobToday}`, { cookie: owner }))).review_asked_at);
  assert.equal((await ok(app("GET", "me", { cookie: master }))).settings.review_link, "", "the worker gets the review link (empty here)");
});

// ---------- team, backup ----------
test("removing a worker: their jobs stay without a worker, the log keeps the name", async () => {
  const inv = (await ok(app("POST", "team/invite", { cookie: owner, body: { name: "Kratce", role: "master" } }))).token;
  const r = await app("POST", "auth/register", { ip: newIp(), body: { name: "Krátce Tady", phone: "+420 777 500 600", password: "heslo-kratce", invite: inv } });
  const tmpId = (await ok(app("GET", "team", { cookie: owner }))).users.find((u) => u.name === "Krátce Tady").id;
  const { id } = await newJob({ title: "Jeho práce", start_at: `${pragueDay(3)}T08:00`, worker_id: tmpId });
  await ok(app("POST", "absences", { cookie: r.cookie, body: { date_from: pragueDay(30) } }));
  await ok(app("DELETE", `team/${tmpId}`, { cookie: owner }));
  assert.equal((await ok(app("GET", `jobs/${id}`, { cookie: owner }))).worker_id, null);
  assert.ok(!(await ok(app("GET", "absences", { cookie: owner }))).some((a) => a.user_id === tmpId), "their days off go too");
  assert.match((await audit("kind=team"))[0].text, /Прибрав з команди: Krátce Tady/);
  assert.equal((await app("GET", "me", { cookie: r.cookie })).status, 401, "their session ends");
});

test("the backup has the new tables", async () => {
  const b = await ok(app("GET", "backup", { cookie: owner }));
  for (const t of ["expenses", "payouts", "absences", "audit_log"]) assert.ok(Array.isArray(b.tables?.[t] ?? b[t]), t);
  const users = b.tables?.users ?? b.users;
  assert.ok("pay_type" in users[0] && "field" in users[0]);
  assert.ok(!("password_hash" in users[0]));
});
