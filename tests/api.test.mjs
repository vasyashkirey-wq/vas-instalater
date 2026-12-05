// Tests of the server (/api/*) running in the real Worker runtime (wrangler dev)
// with an empty throw-away database. The tests run in order and build on each other:
// owner account -> jobs -> estimate and invoice -> team -> website form -> limits.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv?.stop(); });

// Each "address" has its own spam/guessing counters, so tests that check limits use their own
let ipNo = 0;
const newIp = () => `203.0.113.${++ipNo}`;

async function call(method, path, { body, cookie, headers = {}, ip = "198.51.100.1" } = {}) {
  const h = { "cf-connecting-ip": ip, ...headers };
  if (cookie) h.cookie = cookie;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { payload = JSON.stringify(body); h["content-type"] = "application/json"; }
  const res = await fetch(srv.base + path, { method, body: payload, headers: h, redirect: "manual" });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* HTML page */ }
  const setCookie = res.headers.get("set-cookie") || "";
  return { status: res.status, data, text, headers: res.headers, setCookie, cookie: (setCookie.match(/vi_s=[^;]*/) || [])[0] };
}
const app = (method, path, opts) => call(method, "/api/app/" + path, opts);
const lead = (fields, ip) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return call("POST", "/api/lead", { body: fd, ip });
};
// Day after tomorrow in Prague time, as "YYYY-MM-DD"
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const OWNER = { name: "Petr Test", phone: "+420 777 111 222", password: "heslo-majitele", firm: "Test s.r.o.", ico: "12345678" };
const MASTER_PHONE = "+420 777 333 444";
let owner, master, jobPlanned, jobNew, stockId, inviteToken, publicToken;

// ---------- accounts ----------
test("before the first account: the app asks for the owner", async () => {
  const r = await app("GET", "auth/state");
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { hasUsers: false, loggedIn: false, ownerCodeSet: true });
});

test("everything except login needs a session", async () => {
  for (const path of ["me", "jobs", "clients", "stock", "report", "team", "settings", "backup"]) {
    assert.equal((await app("GET", path)).status, 401, path);
  }
});

test("owner registration checks the input and the owner code", async () => {
  const ip = newIp();
  let r = await app("POST", "auth/register", { ip, body: { ...OWNER, setup_code: "wrong" } });
  assert.equal(r.status, 403);
  r = await app("POST", "auth/register", { ip, body: { ...OWNER, phone: "123", setup_code: OWNER_CODE } });
  assert.equal(r.status, 400);
  r = await app("POST", "auth/register", { ip, body: { ...OWNER, password: "12345", setup_code: OWNER_CODE } });
  assert.equal(r.status, 400);
  assert.equal((await app("GET", "auth/state")).data.hasUsers, false, "nothing was created");
});

test("owner registers with the code and gets a safe session cookie", async () => {
  const r = await app("POST", "auth/register", { ip: newIp(), body: { ...OWNER, setup_code: ` ${OWNER_CODE} ` } });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.cookie, "session cookie");
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(r.setCookie.includes(flag), flag);
  owner = r.cookie;
  const me = await app("GET", "me", { cookie: owner });
  assert.equal(me.data.user.role, "owner");
  assert.equal(me.data.user.name, OWNER.name);
  assert.equal(me.data.settings.firm, OWNER.firm);
  assert.equal(me.data.settings.ico, OWNER.ico);
  assert.deepEqual((await app("GET", "auth/state", { cookie: owner })).data, { hasUsers: true, loggedIn: true, ownerCodeSet: true });
});

test("after the owner, nobody can register without an invite", async () => {
  const ip = newIp();
  let r = await app("POST", "auth/register", { ip, body: { name: "Cizí", phone: "+420 777 999 000", password: "heslo123", setup_code: OWNER_CODE } });
  assert.equal(r.status, 403);
  r = await app("POST", "auth/register", { ip, body: { name: "Cizí", phone: "+420 777 999 000", password: "heslo123", invite: "neexistuje" } });
  assert.equal(r.status, 403);
});

test("writes from another website are refused", async () => {
  const r = await app("POST", "jobs", { cookie: owner, headers: { origin: "https://evil.example" }, body: { title: "x" } });
  assert.equal(r.status, 403);
});

test("login: wrong password is refused, phone in any format works", async () => {
  const ip = newIp();
  assert.equal((await app("POST", "auth/login", { ip, body: { login: OWNER.phone, password: "spatne" } })).status, 401);
  assert.equal((await app("POST", "auth/login", { ip, body: { login: "nikdo", password: "spatne" } })).status, 401);
  for (const login of ["777111222", "+420777111222", "00420 777 111 222"]) {
    const r = await app("POST", "auth/login", { ip, body: { login, password: OWNER.password } });
    assert.equal(r.status, 200, login);
    assert.ok(r.cookie);
  }
});

// ---------- jobs ----------
test("a job with a time is planned, without a time it waits as new", async () => {
  let r = await app("POST", "jobs", { cookie: owner, body: { client_name: "Jana Nováková", client_phone: "+420 602 000 111", address: "Vinohradská 1, Praha 2", title: "Kape baterie", start_at: `${day(2)}T10:00` } });
  assert.equal(r.status, 200, r.text);
  jobPlanned = r.data.id;
  r = await app("POST", "jobs", { cookie: owner, body: { client_name: "Jana N.", client_phone: "602 000 111", title: "Ucpaný odpad" } });
  jobNew = r.data.id;
  const a = (await app("GET", `jobs/${jobPlanned}`, { cookie: owner })).data;
  const b = (await app("GET", `jobs/${jobNew}`, { cookie: owner })).data;
  assert.equal(a.status, "planned");
  assert.equal(b.status, "new");
  assert.equal(a.client_id, b.client_id, "same phone = same client");
  assert.equal(a.client.name, "Jana Nováková");
});

test("job lists filter by status and by date", async () => {
  const fresh = (await app("GET", "jobs?status=new", { cookie: owner })).data;
  assert.deepEqual(fresh.map((j) => j.id), [jobNew]);
  const week = (await app("GET", `jobs?from=${day(0)}&to=${day(7)}`, { cookie: owner })).data;
  assert.deepEqual(week.map((j) => j.id), [jobPlanned]);
  assert.equal((await app("GET", `jobs?from=${day(3)}&to=${day(7)}`, { cookie: owner })).data.length, 0);
  assert.equal((await app("GET", "jobs/99999", { cookie: owner })).status, 404);
});

test("giving a new job a time plans it; unknown statuses are ignored", async () => {
  await app("PATCH", `jobs/${jobNew}`, { cookie: owner, body: { start_at: `${day(3)}T13:00`, status: "hacked" } });
  const j = (await app("GET", `jobs/${jobNew}`, { cookie: owner })).data;
  assert.equal(j.status, "planned");
  assert.equal(j.start_at, `${day(3)}T13:00`);
});

test("stock: add, take out (never below zero), list", async () => {
  let r = await app("POST", "stock", { cookie: owner, body: { name: "Kulový ventil 1/2\"", unit: "шт", qty: 5, min_qty: 2, price: 180 } });
  assert.equal(r.status, 200);
  stockId = r.data.id;
  r = await app("PATCH", `stock/${stockId}`, { cookie: owner, body: { delta: -2 } });
  assert.equal(r.data.qty, 3);
  r = await app("PATCH", `stock/${stockId}`, { cookie: owner, body: { delta: -50 } });
  assert.equal(r.data.qty, 0);
  r = await app("PATCH", `stock/${stockId}`, { cookie: owner, body: { qty: 6 } });
  assert.equal(r.data.qty, 6);
  assert.equal((await app("POST", "stock", { cookie: owner, body: { name: " " } })).status, 400);
  const low = (await app("GET", "dashboard", { cookie: owner })).data.low;
  assert.equal(low.length, 0, "6 is above the minimum of 2");
});

test("estimate totals are counted by the server, not trusted from the phone", async () => {
  const items = [
    { kind: "work", name: "Výměna baterie", price: 950, qty: 1 },
    { kind: "work", name: "Hodina práce", price: 690, qty: 1.5 },
    { kind: "mat", name: "Ventil", price: 180, qty: 2, stock_id: stockId },
    { kind: "mat", name: "Záporná cena", price: -500, qty: 1 }
  ];
  await app("PATCH", `jobs/${jobPlanned}`, { cookie: owner, body: { items, work_total: 1, mat_total: 1 } });
  const j = (await app("GET", `jobs/${jobPlanned}`, { cookie: owner })).data;
  assert.equal(j.work_total, 950 + 1035);
  assert.equal(j.mat_total, 360);
  assert.equal(j.items[3].price, 0, "negative price becomes 0");
});

test("finishing numbers the invoice once, takes material off the stock and makes a client link", async () => {
  let r = await app("POST", `jobs/${jobPlanned}/finish`, { cookie: owner });
  assert.equal(r.status, 200);
  assert.match(r.data.invoice_no, new RegExp(`^${new Date().getFullYear()}0001$`));
  publicToken = r.data.public_token;
  assert.match(publicToken, /^[0-9a-f]{32}$/);
  const again = await app("POST", `jobs/${jobPlanned}/finish`, { cookie: owner });
  assert.equal(again.data.invoice_no, r.data.invoice_no, "same number the second time");
  assert.equal(again.data.public_token, publicToken);
  const stock = (await app("GET", "stock", { cookie: owner })).data.find((s) => s.id === stockId);
  assert.equal(stock.qty, 4, "6 - 2 used, only once");
  assert.equal((await app("GET", `jobs/${jobPlanned}`, { cookie: owner })).data.status, "done");
});

test("the client's page opens without login, a wrong link does not", async () => {
  const r = await app("GET", `public/akt/${publicToken}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/html/);
  assert.match(r.text, /Výměna baterie/);
  assert.equal((await app("GET", "public/akt/0123456789abcdef0123456789abcdef")).status, 404);
});

test("payment and the monthly report", async () => {
  await app("POST", `jobs/${jobPlanned}/paid`, { cookie: owner, body: { method: "qr" } });
  const j = (await app("GET", `jobs/${jobPlanned}`, { cookie: owner })).data;
  assert.equal(j.status, "paid");
  assert.equal(j.paid_method, "qr");
  const month = day(2).slice(0, 7);
  const rep = (await app("GET", `report?month=${month}`, { cookie: owner })).data;
  assert.equal(rep.income, 1985 + 360);
  assert.equal(rep.unpaid, 0);
  assert.equal(rep.jobs, 1);
  assert.deepEqual(rep.top, [{ name: "Hodina práce", sum: 1035 }, { name: "Výměna baterie", sum: 950 }]);
});

test("clients: search by name, phone and address", async () => {
  for (const q of ["Nováková", "602 000", "Vinohradská"]) {
    const list = (await app("GET", `clients?q=${encodeURIComponent(q)}`, { cookie: owner })).data;
    assert.equal(list.length, 1, q);
    assert.equal(list[0].jobs_count, 2);
  }
  assert.equal((await app("GET", "clients?q=neexistuje", { cookie: owner })).data.length, 0);
  const c = (await app("GET", "clients?q=Nov", { cookie: owner })).data[0];
  const full = (await app("GET", `clients/${c.id}`, { cookie: owner })).data;
  assert.equal(full.jobs.length, 2);
});

// ---------- team and roles ----------
test("owner invites a worker; the link works once", async () => {
  const r = await app("POST", "team/invite", { cookie: owner, body: { role: "master", name: "Ivan", phone: MASTER_PHONE } });
  inviteToken = r.data.token;
  assert.equal((await app("GET", `auth/invite/${inviteToken}`)).data.role, "master");
  const ip = newIp();
  const reg = await app("POST", "auth/register", { ip, body: { name: "Ivan", phone: MASTER_PHONE, password: "heslo-mistra", invite: inviteToken } });
  assert.equal(reg.status, 200, reg.text);
  master = reg.cookie;
  assert.equal((await app("GET", "me", { cookie: master })).data.user.role, "master");
  const reuse = await app("POST", "auth/register", { ip, body: { name: "Druhý", phone: "+420 777 555 666", password: "heslo123", invite: inviteToken } });
  assert.equal(reuse.status, 403);
  assert.equal((await app("GET", `auth/invite/${inviteToken}`)).status, 404);
});

test("a worker does not see money, the team settings or other people's jobs", async () => {
  assert.equal((await app("GET", "report", { cookie: master })).status, 403);
  assert.equal((await app("GET", "settings", { cookie: master })).status, 403);
  assert.equal((await app("GET", "backup", { cookie: master })).status, 403);
  assert.equal((await app("POST", "team/invite", { cookie: master, body: { role: "partner" } })).status, 403);
  assert.equal((await app("DELETE", `jobs/${jobNew}`, { cookie: master })).status, 403);
  const me = (await app("GET", "me", { cookie: master })).data;
  assert.equal(me.settings.ico, undefined, "no firm data for workers");
  assert.equal((await app("GET", `jobs/${jobPlanned}`, { cookie: master })).status, 404, "owner's job is hidden");
  const mine = await app("POST", "jobs", { cookie: master, body: { client_name: "Pan Dvořák", title: "Protéká WC" } });
  const j = (await app("GET", `jobs/${mine.data.id}`, { cookie: master })).data;
  assert.equal(j.worker_id, me.user.id, "a worker's own job is assigned to them");
});

test("a worker cannot invite a partner or change roles", async () => {
  const team = (await app("GET", "team", { cookie: owner })).data.users;
  const masterId = team.find((u) => u.role === "master").id;
  assert.equal((await app("PATCH", `team/${masterId}`, { cookie: master, body: { role: "owner" } })).status, 403);
  assert.equal((await app("GET", "team", { cookie: master })).data.invites.length, 0);
});

test("the owner's backup has the business data but no passwords or sessions", async () => {
  const r = await app("GET", "backup", { cookie: owner });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition"), /attachment; filename="vas-instalater-zaloha-\d{4}-\d{2}-\d{2}\.json"/);
  assert.equal(r.data.tables.users.length, 2);
  assert.ok(r.data.tables.jobs.length >= 3);
  assert.ok(!/pass_hash|"salt"|vi_s=/.test(r.text));
  assert.equal(r.data.tables.sessions, undefined);
});

test("logout ends the session", async () => {
  const r = await app("POST", "auth/logout", { cookie: master });
  assert.match(r.setCookie, /vi_s=;.*Max-Age=0/);
  assert.equal((await app("GET", "me", { cookie: master })).status, 401);
});

// ---------- website form ----------
test("website form: bots and bad phone numbers are stopped", async () => {
  const before = (await app("GET", "jobs?status=new", { cookie: owner })).data.length;
  let r = await lead({ jmeno: "Bot", telefon: "777 123 456", botcheck: "on" }, newIp());
  assert.deepEqual(r.data, { success: true }, "bots think it worked");
  r = await lead({ jmeno: "Klient", telefon: "12345" }, newIp());
  assert.equal(r.status, 400);
  assert.equal(r.data.reason, "phone");
  assert.equal((await app("GET", "jobs?status=new", { cookie: owner })).data.length, before, "nothing saved");
  assert.equal((await call("GET", "/api/lead")).status, 405);
});

test("website form: a request lands in the app as a new job", async () => {
  const r = await lead({ jmeno: "Олена", telefon: "+420 731 222 333", problem: "Havárie vody", adresa: "Na Příkopě 5, Praha 1", popis: "Teče pod dřezem", stranka: "/uk/" }, newIp());
  assert.deepEqual(r.data, { success: true, slot: null });
  const fresh = (await app("GET", "jobs?status=new", { cookie: owner })).data;
  const j = fresh.find((x) => x.client_phone === "+420 731 222 333");
  assert.ok(j, "job is in the app");
  assert.equal(j.source, "web");
  assert.equal(j.urgent, 1, "a leak is marked urgent");
  const full = (await app("GET", `jobs/${j.id}`, { cookie: owner })).data;
  assert.equal(full.client.lang, "ua", "language from the page");
  assert.equal(full.address, "Na Příkopě 5, Praha 1");
});

test("website form: HTML is stripped from what people type", async () => {
  await lead({ jmeno: "<script>alert(1)</script>Karel", telefon: "+420 731 444 555", popis: "<img src=x onerror=alert(1)>" }, newIp());
  const j = (await app("GET", "jobs?status=new", { cookie: owner })).data.find((x) => x.client_phone === "+420 731 444 555");
  assert.ok(!/[<>]/.test(j.client_name));
  const full = (await app("GET", `jobs/${j.id}`, { cookie: owner })).data;
  assert.ok(!/[<>]/.test(full.description));
});

test("online booking: a free window is booked once, then shown as taken", async () => {
  const slots = (await call("GET", "/api/slots")).data;
  assert.equal(slots.booking, true);
  const free = slots.days.flatMap((d) => d.windows.filter((w) => w.free).map((w) => `${d.date}T${w.start}`));
  assert.ok(free.length > 0, "there are free windows in the next days");
  const termin = free.at(-1);
  let r = await lead({ jmeno: "Rezervace", telefon: "+420 608 111 000", termin, termin_text: "test" }, newIp());
  assert.equal(r.data.slot, "booked");
  const after = (await call("GET", "/api/slots")).data;
  const [d, time] = termin.split("T");
  assert.equal(after.days.find((x) => x.date === d).windows.find((w) => w.start === time).free, false, "window is taken now");
  r = await lead({ jmeno: "Druhý", telefon: "+420 608 222 000", termin, termin_text: "test" }, newIp());
  assert.equal(r.data.success, true);
  assert.equal(r.data.slot, "taken", "the same window cannot be booked twice");
});

test("«Dnes ještě přijedeme» can be switched on from the app", async () => {
  await app("POST", "today-free", { cookie: owner, body: { on: true } });
  assert.equal((await call("GET", "/api/slots")).data.today_free, true);
  await app("POST", "today-free", { cookie: owner, body: { on: false } });
  assert.equal((await call("GET", "/api/slots")).data.today_free, false);
});

// ---------- limits ----------
test("limit: at most 5 website requests an hour from one address", async () => {
  const ip = newIp();
  for (let i = 0; i < 5; i++) assert.equal((await lead({ telefon: `+420 720 000 00${i}` }, ip)).status, 200, `request ${i + 1}`);
  const r = await lead({ telefon: "+420 720 000 009" }, ip);
  assert.equal(r.status, 429);
  assert.equal((await lead({ telefon: "+420 720 000 010" }, newIp())).status, 200, "other people are not affected");
});

test("limit: 5 wrong passwords lock that login for 15 minutes", async () => {
  const ip = newIp();
  for (let i = 0; i < 5; i++) assert.equal((await app("POST", "auth/login", { ip, body: { login: MASTER_PHONE, password: "spatne" } })).status, 401);
  const r = await app("POST", "auth/login", { ip: newIp(), body: { login: MASTER_PHONE, password: "heslo-mistra" } });
  assert.equal(r.status, 429, "even the right password waits");
  assert.equal((await app("POST", "auth/login", { ip: newIp(), body: { login: OWNER.phone, password: OWNER.password } })).status, 200, "other logins still work");
});

test("limit: 10 registration attempts an hour from one address", async () => {
  const ip = newIp();
  for (let i = 0; i < 10; i++) assert.equal((await app("POST", "auth/register", { ip, body: { name: "X", phone: "+420 777 000 000", password: "heslo123", invite: "x" } })).status, 403);
  assert.equal((await app("POST", "auth/register", { ip, body: { name: "X", phone: "+420 777 000 000", password: "heslo123", invite: "x" } })).status, 429);
});

test("model search without an Anthropic key says how to connect it", async () => {
  const r = await app("POST", "lookup", { cookie: owner, body: { kind: "bojler", query: "Dražice OKCE 200" } });
  assert.equal(r.status, 501);
  assert.match(r.data.error, /ANTHROPIC_API_KEY/);
  assert.match(r.data.error, /вручну/);
  assert.equal((await app("POST", "lookup", { cookie: owner, body: { kind: "nic", query: "x" } })).status, 400);
});

// ---------- static site through the Worker ----------
test("pages come with security headers; the app is hidden from Google", async () => {
  const home = await call("GET", "/");
  assert.equal(home.status, 200);
  assert.equal(home.headers.get("x-content-type-options"), "nosniff");
  assert.equal(home.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(home.headers.get("permissions-policy"), /camera=\(\)/);
  const appPage = await call("GET", "/app/");
  assert.equal(appPage.headers.get("x-robots-tag"), "noindex");
  assert.match(appPage.headers.get("permissions-policy"), /camera=\(self\)/);
});

test("missing pages give 404 in the visitor's language; unknown API calls give JSON 404", async () => {
  for (const [path, lang] of [["/neexistuje/", "cs"], ["/uk/neexistuje/", "uk"], ["/en/missing/", "en"]]) {
    const r = await call("GET", path);
    assert.equal(r.status, 404, path);
    assert.match(r.text, new RegExp(`<html lang="${lang}"`), path);
  }
  const api = await call("GET", "/api/nic");
  assert.equal(api.status, 404);
  assert.equal(api.data.reason, "not-found");
  assert.equal((await app("GET", "nic", { cookie: owner })).status, 404);
});
