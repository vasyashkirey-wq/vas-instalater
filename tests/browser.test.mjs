// The website and the staff app in a real browser (Chromium via Playwright),
// on a phone screen and on a computer screen, against the local Worker.
// What a person does: sends the website form with a booked time, logs in to the app,
// creates a job, finds it in the lists. Any JavaScript error fails the test.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
// On GitHub the browser is always installed; on a computer without Playwright these tests are skipped
const skip = !chromium && !process.env.CI ? "Playwright is not installed (npm i --no-save playwright && npx playwright install chromium)" : false;

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1366, height: 900 } };
const OWNER = { name: "Vasyl Test", phone: "+420 777 123 456", password: "heslo-prohlizec" };

let srv, browser, ownerCookie, current;

before(async () => {
  if (skip) return;
  srv = await startServer();
  const r = await fetch(`${srv.base}/api/app/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...OWNER, setup_code: OWNER_CODE, firm: "Váš Instalatér" })
  });
  assert.equal(r.status, 200, await r.text());
  ownerCookie = r.headers.get("set-cookie").match(/vi_s=[^;]*/)[0];
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); });

// When a test fails, keep a picture of the screen (GitHub keeps the test-results folder for a week)
async function screenshotOnFailure(t, fn) {
  try { await fn(); } catch (e) {
    if (current) {
      mkdirSync("test-results", { recursive: true });
      await current.screenshot({ path: `test-results/${t.name.replace(/[^a-z0-9]+/gi, "-")}.png`, fullPage: true }).catch(() => {});
    }
    throw e;
  }
}

// A page that records every JavaScript error and never talks to the outside internet
async function open(ctxOpts) {
  const ctx = await browser.newContext({ locale: "cs-CZ", timezoneId: "Europe/Prague", ...ctxOpts });
  const errors = [];
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    return u.hostname === "127.0.0.1" ? route.continue() : route.fulfill({ status: 204, body: "" });
  });
  const page = await ctx.newPage();
  current = page;
  // Failed requests are listed with their address (the browser's own console line has none)
  const failed = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  return { ctx, page, errors, failed };
}
const noHorizontalScroll = async (page, what) => {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(extra <= 0, `${what}: page is ${extra}px wider than the screen`);
};
const appApi = (path) => fetch(`${srv.base}/api/app/${path}`, { headers: { cookie: ownerCookie } }).then((r) => r.json());
const appSend = async (method, path, body) => {
  const r = await fetch(`${srv.base}/api/app/${path}`, { method, headers: { cookie: ownerCookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json();
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(data)}`);
  return data;
};
const logIn = (ctx) => ctx.addCookies([{ name: "vi_s", value: ownerCookie.slice(5), url: srv.base }]);
const pragueToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date());
const ownerId = async () => (await appApi("team")).users.find((u) => u.role === "owner").id;

test("website on a phone: pages render without errors and fit the screen", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(PHONE);
  for (const path of ["/", "/uk/", "/en/", "/sluzby/havarie-vody/", "/uk/posluhy/koupelna-na-klic/", "/poradna/", "/neexistuje/"]) {
    await page.goto(srv.base + path, { waitUntil: "load" });
    await noHorizontalScroll(page, path);
    assert.ok((await page.locator("h1").first().textContent()).trim(), `${path}: no heading`);
  }
  await page.goto(srv.base + "/");
  await page.locator('a[hreflang="uk"], a[href="/uk/"]').first().click();
  await page.waitForURL(/\/uk\/$/);
  assert.equal(await page.getAttribute("html", "lang"), "uk");
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, ["404 /neexistuje/"], "only the page that really does not exist");
  await ctx.close();
}));

test("website on a computer: wide pages fit the screen", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(DESK);
  for (const path of ["/", "/en/", "/sluzby/koupelna-na-klic/", "/uk/porady/", "/reklamacni-rad/"]) {
    await page.goto(srv.base + path, { waitUntil: "load" });
    await noHorizontalScroll(page, path);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("website form: a visitor books a time and the job appears in the app", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(PHONE);
  await page.goto(srv.base + "/uk/");
  const form = page.locator("form.js-form:has(input[name=jmeno])");
  await form.locator("[data-term]").waitFor({ state: "visible" });
  await form.locator('input[name="jmeno"]').fill("Тарас Тестовий");
  await form.locator('input[name="telefon"]').fill("+420 739 000 111");
  await form.locator('input[name="adresa"]').fill("Ječná 10, Praha 2");
  await form.locator('textarea[name="popis"]').fill("Капає змішувач на кухні");
  await form.locator(".term-days .slot").last().click();
  await form.locator(".term-wins .slot:not([disabled])").first().click();
  const termin = await form.locator('input[name="termin"]').inputValue();
  assert.match(termin, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  await form.locator('button[type="submit"]').click();
  const status = form.locator(".form-status.ok");
  await status.waitFor({ timeout: 15000 });
  assert.equal(await status.textContent(), await form.getAttribute("data-booked"));
  const job = (await appApi("jobs?status=new")).find((j) => j.client_phone === "+420 739 000 111");
  assert.ok(job, "the request is in the app");
  assert.equal(job.start_at, termin);
  assert.equal(job.client_name, "Тарас Тестовий");
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("app on a phone: log in, create a job, find it in the lists", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(PHONE);
  await page.goto(srv.base + "/app/");
  await page.waitForURL(/#\/login$/);
  await page.fill('input[name="login"]', "777 123 456");
  await page.fill('input[name="password"]', "spatne-heslo");
  await page.click('form button');
  await page.locator("#e").filter({ hasText: /\S/ }).waitFor();
  await page.fill('input[name="password"]', OWNER.password);
  await page.click('form button');
  await page.waitForURL(/#\/$/);
  const tabbar = page.locator("#tabbar");
  await tabbar.waitFor({ state: "visible" });
  assert.equal(await page.locator(".sb-brand").isVisible(), false, "no sidebar on a phone");
  const box = await tabbar.boundingBox();
  assert.ok(box.y > 700, "tab bar sits at the bottom");

  await page.goto(srv.base + "/app/#/job/new");
  await page.fill('input[name="client_name"]', "Marie Svobodová");
  await page.fill('input[name="client_phone"]', "+420 604 555 666");
  await page.fill('input[name="address"]', "Korunní 20, Praha 2");
  await page.fill('input[name="title"]', "Výměna sifonu");
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  await page.fill('input[name="date"]', today);
  await page.fill('input[name="time"]', "14:30");
  await page.click('#f button.primary');
  await page.waitForURL(/#\/job\/\d+$/);
  await page.getByText("Marie Svobodová").first().waitFor();
  const id = Number(page.url().match(/job\/(\d+)$/)[1]);
  const saved = await appApi(`jobs/${id}`);
  assert.equal(saved.status, "planned");
  assert.equal(saved.start_at, `${today}T14:30`);
  await noHorizontalScroll(page, "job page");

  for (const [hash, text] of [["#/", "Výměna sifonu"], ["#/zayavky", "Výměna sifonu"], ["#/klienty", "Marie Svobodová"], ["#/sklad", null], ["#/more", null], ["#/settings", null]]) {
    await page.goto(srv.base + "/app/" + hash);
    await page.waitForLoadState("networkidle");
    if (text) await page.getByText(text).first().waitFor({ timeout: 5000 });
    await noHorizontalScroll(page, hash);
  }
  assert.deepEqual(errors, []);
  // Before login the app asks who is logged in (401), then the wrong password (401); nothing else
  assert.deepEqual(failed, ["401 /api/app/me", "401 /api/app/auth/login"]);
  await ctx.close();
}));

test("app on a computer: sidebar, week board and client table", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(DESK);
  await logIn(ctx);
  await page.goto(srv.base + "/app/#/");
  await page.locator(".sb-brand").waitFor({ state: "visible" });
  const bar = await page.locator("#tabbar").boundingBox();
  assert.ok(bar.x === 0 && bar.height > 800 && bar.width < 300, "menu is a sidebar on the left");
  assert.equal(await page.locator("#tabbar a.t-more").isVisible(), false, "no «more» tab on a computer");
  await page.locator(".dash").waitFor({ state: "visible" });

  await page.goto(srv.base + "/app/#/zayavky");
  await page.locator(".wk").waitFor({ state: "visible" });
  assert.ok((await page.locator(".wk-col").count()) >= 5, "week board has day columns");
  await noHorizontalScroll(page, "week board");

  await page.goto(srv.base + "/app/#/klienty");
  const row = page.locator("table.tbl tr[data-h]").first();
  await row.waitFor({ state: "visible" });
  await row.click();
  await page.waitForURL(/#\/klient\/\d+$/);

  await page.locator('#tabbar a.sb-new').click();
  await page.waitForURL(/#\/job\/new$/);
  await page.locator('input[name="client_name"]').waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("week board on a computer: drag a job to another day; clashes and days off are marked", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(DESK);
  await logIn(ctx);
  await page.goto(srv.base + "/app/#/zayavky");
  await page.locator(".wk").waitFor({ state: "visible" });
  const days = await page.locator(".wk-col").evaluateAll((els) => els.map((e) => e.dataset.d));
  const [dayA, dayB] = [days[1], days[3]];
  const me = await ownerId();
  const j1 = await appSend("POST", "jobs", { client_name: "Ranní Klient", title: "Ranní", start_at: `${dayA}T09:00`, worker_id: me });
  const j2 = await appSend("POST", "jobs", { client_name: "Druhý Klient", title: "Druhý", start_at: `${dayA}T10:00`, worker_id: me });
  assert.equal(j2.warnings.length, 1, "the server warns about the clash too");
  await appSend("POST", "absences", { date_from: dayB, note: "Lékař" });
  await page.reload();
  const colA = page.locator(`.wk-col[data-d="${dayA}"]`), colB = page.locator(`.wk-col[data-d="${dayB}"]`);
  await colA.locator(".wk-job.clash").first().waitFor();
  assert.equal(await colA.locator(".wk-job.clash").count(), 2, "both jobs of the clash are marked");
  assert.match(await colB.locator(".wk-off").textContent(), /вихідний/);
  assert.ok(await page.locator(".wk-hint").isVisible(), "the board explains dragging");

  await page.locator(`[data-drag="${j2.id}"]`).dragTo(colB);
  const warn = page.locator("#dlg .warn-list");
  await warn.waitFor();
  assert.match(await warn.textContent(), /цього дня не працює \(Lékař\)/);
  await page.locator("#dlg [data-close]").click();
  assert.equal((await appApi(`jobs/${j2.id}`)).start_at, `${dayB}T10:00`, "same time, new day");
  await colB.locator(`[data-drag="${j2.id}"]`).waitFor();
  assert.equal(await colA.locator(".wk-job.clash").count(), 0, "no clash left on the first day");

  // A new request without a time, dragged from the top onto a day: 8:00 that day
  const fresh = await appSend("POST", "jobs", { client_name: "Bez Termínu", title: "Kdykoli" });
  await page.reload();
  await page.locator(`.wk-col[data-d="${days[4]}"]`).waitFor();
  await page.locator(`.card[data-drag="${fresh.id}"]`).dragTo(page.locator(`.wk-col[data-d="${days[4]}"]`));
  await page.locator(`.wk-col[data-d="${days[4]}"] [data-drag="${fresh.id}"]`).waitFor();
  assert.equal((await appApi(`jobs/${fresh.id}`)).start_at, `${days[4]}T08:00`);
  assert.ok(j1.id);
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("app on a phone: «Їду» asks when, offers the message to the client, then «На місці»", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  const { id } = await appSend("POST", "jobs", { client_name: "Petra Malá", client_phone: "+420 605 111 333", title: "Kotel", address: "Slezská 3, Praha 2", start_at: `${pragueToday()}T21:00`, worker_id: await ownerId() });
  await page.goto(`${srv.base}/app/#/job/${id}`);
  await page.locator('[data-act="pGo"]').click();
  await page.locator('#dlg [data-act="etaPick"][data-m="15"]').click();
  const eta = await page.locator('#dlg input[name="eta"]').inputValue();
  assert.match(eta, /^\d\d:\d\d$/);
  await page.locator('#dlg button[type="submit"]').click();
  const bubble = page.locator("#dlg .bubble");
  await bubble.waitFor();
  assert.ok((await bubble.textContent()).includes(eta), "the message says when we will be there");
  assert.match(await page.locator('#dlg a[href^="sms:"]').getAttribute("href"), /^sms:\+420605111333\?body=/);
  await page.locator("#dlg [data-close]").click();
  let j = await appApi(`jobs/${id}`);
  assert.ok(j.onway_at);
  assert.equal(j.eta, eta);

  await page.locator('[data-act="pArrive"]').click();
  // after «Їду» a «Скасувати «Їду»» button (pReset) is already there — wait for the on-site one
  await page.locator('[data-act="pReset"]', { hasText: "Скасувати позначку" }).waitFor();
  j = await appApi(`jobs/${id}`);
  assert.ok(j.arrived_at);
  assert.equal(j.time_log.length, 1, "the work timer is running");
  await noHorizontalScroll(page, "job on site");
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("a client confirms the estimate on a phone: name, signature with a finger, consent", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { id } = await appSend("POST", "jobs", { client_name: "Jana Podpisová", client_phone: "+420 606 222 444", title: "Nový kohout" });
  await appSend("PATCH", `jobs/${id}`, { items: [{ kind: "work", name: "Montáž", unit: "шт", price: 900, qty: 1 }, { kind: "mat", name: "Kohout", unit: "шт", price: 450, qty: 2 }] });
  const { public_token } = await appSend("POST", `jobs/${id}/share`);
  const { ctx, page, errors, failed } = await open(PHONE);
  await page.goto(`${srv.base}/api/app/public/rozpocet/${public_token}`);
  const form = page.locator("form#acc");
  await form.waitFor();
  assert.equal(await form.locator('input[name="name"]').inputValue(), "Jana Podpisová", "the name is filled in");
  await form.locator('button[type="submit"]').click();
  assert.match(await form.locator(".err").textContent(), /Podepište se/);

  const box = await form.locator("canvas").boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 20 + i * 18, box.y + box.height / 2 + (i % 2 ? -14 : 14));
  await page.mouse.up();
  await form.locator('button[type="submit"]').click();
  assert.match(await form.locator(".err").textContent(), /souhlas/);
  await form.locator('input[name="agree"]').check();
  await Promise.all([page.waitForLoadState("load"), form.locator('button[type="submit"]').click()]);
  await page.getByText("✓ Potvrzeno").waitFor();
  assert.ok(await page.locator('img[alt="Podpis zákazníka"]').isVisible());
  await noHorizontalScroll(page, "confirmed estimate");
  const j = await appApi(`jobs/${id}`);
  assert.equal(j.quote_accepted_name, "Jana Podpisová");
  assert.equal(j.quote_accepted_total, 1800);
  assert.match(j.quote_signature, /^data:image\/png;base64,/);
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();

  // The owner sees it on the home screen
  const owner = await open(DESK);
  await logIn(owner.ctx);
  await owner.page.goto(srv.base + "/app/#/");
  const banner = owner.page.locator(`a.banner.ok[href="#/job/${id}"]`);
  await banner.waitFor();
  assert.match(await banner.textContent(), /Клієнт підтвердив кошторис/);
  assert.deepEqual(owner.errors, []);
  await owner.ctx.close();
}));

test("app: money, log, trash, service and team screens on a phone and on a computer", { skip }, (t) => screenshotOnFailure(t, async () => {
  const screens = [["#/zvit", "Гроші"], ["#/kasa", "Каса"], ["#/borhy", "Борги"], ["#/vytraty", "Витрати фірми"], ["#/zarplata", "Зарплата"],
    ["#/zhurnal", "Журнал змін"], ["#/koshyk", "Кошик"], ["#/servis", "Сервіс і відгуки"], ["#/komanda", "Команда"]];
  for (const [name, opts] of [["phone", PHONE], ["computer", DESK]]) {
    const { ctx, page, errors, failed } = await open(opts);
    await logIn(ctx);
    for (const [hash, title] of screens) {
      await page.goto(srv.base + "/app/" + hash);
      await page.locator("#app h1", { hasText: title }).first().waitFor({ timeout: 8000 });
      await page.waitForLoadState("networkidle");
      await noHorizontalScroll(page, `${hash} on a ${name}`);
    }
    // The change log lists what happened in the tests above
    await page.goto(srv.base + "/app/#/zhurnal");
    await page.getByText(/Створив заявку №\d+ «Kotel»/).first().waitFor();

    // A company expense added through the dialog shows up in the list and in the month's sum
    if (name === "computer") {
      await page.goto(srv.base + "/app/#/vytraty");
      await page.locator('[data-act="add"]').first().click();
      await page.locator('#dlg select[name="category"]').selectOption("fuel");
      await page.fill('#dlg input[name="amount"]', "1350");
      await page.fill('#dlg input[name="note"]', "Shell, plná nádrž");
      await page.locator('#dlg button[type="submit"]').click();
      await page.getByText("Shell, plná nádrž").waitFor();
      const ex = await appApi(`expenses?month=${pragueToday().slice(0, 7)}`);
      assert.equal(ex.total, 1350);
    }
    assert.deepEqual(errors, [], name);
    assert.deepEqual(failed, [], name);
    await ctx.close();
  }
}));

test("calculator opened straight from a link while the big calc.js is still loading (slow mobile network)", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  // the login check answers at once, calc.js (≈ 0,5 MB) arrives two seconds later
  await page.route("**/app/calc.js", async (route) => { await new Promise((r) => setTimeout(r, 2000)); await route.continue(); });
  await page.goto(srv.base + "/app/#/vypocet");
  await page.locator("#cproj").waitFor();
  assert.equal(await page.locator(".empty", { hasText: "VI_CALC" }).count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("calculator: a job's calculation is saved for the team, annual heating cost, the Czech document by link", { skip }, (t) => screenshotOnFailure(t, async () => {
  const cl = await appSend("POST", "clients", { name: "Eva Malá", phone: "+420 604 555 666", address: "Polní 3, Praha" });
  const job = await appSend("POST", "jobs", { client_id: cl.id, title: "Výměna kotle", address: "Polní 3, Praha" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);

  // The calculation numbers themselves (the same code the screens use)
  await page.goto(srv.base + "/app/#/vypocet");
  await page.locator("#cproj").waitFor();
  const unit = await page.evaluate(() => {
    const T = window.VI_CALC_TEST;
    return { lmtd: T.lmtd(75, 65, 20), same: T.lmtd(50, 50, 20), cold: T.lmtd(30, 25, 30), room: T.roomCz("Ванна") + "|" + T.roomCz("Кухня 2") + "|" + T.roomCz("Комора") };
  });
  assert.ok(Math.abs(unit.lmtd - 49.83) < 0.01, `EN 442 ΔTln at 75/65/20 is 49.83 K, got ${unit.lmtd}`);
  assert.equal(unit.same, 30);
  assert.equal(unit.cold, 0);
  assert.equal(unit.room, "Koupelna|Kuchyně 2|Spíž");

  // From the job: a new calculation linked to it
  await page.goto(srv.base + `/app/#/job/${job.id}`);
  await page.locator(`a[href="#/vypocet?job=${job.id}&new=1"]`).click();
  await page.locator("#cproj", { hasText: "Eva Malá" }).waitFor();

  // Annual cost: 9 kW in Praha, a well-insulated house (season from 12 °C), night setback:
  // 24 × 0.85 × 0.9 × 9 kW × 216 d × (20 − 4) / (20 + 12) = 17 846 kWh
  await page.locator('.chips [data-act="mode"][data-v="cost"]').click();
  await page.fill('[data-bind="cost.loss"]', "9");
  await page.locator('[data-bind="cost.loss"]').blur();
  await page.getByText("17 846 кВт·год").waitFor();
  await page.getByText(/3 973 кВт·год/).waitFor();
  await page.getByText(/окупиться за/).first().waitFor();
  const cost = await page.evaluate(() => { const r = window.VI_CALC_TEST.calcCost(); return { D: r.D, qh: Math.round(r.qh), gas: r.rows.find((x) => x.k === "gas_old"), hp: r.rows.find((x) => x.k === "hp") }; });
  assert.equal(cost.D, 3456);
  assert.equal(cost.qh, 17846);
  // old gas boiler: energy × 2.10 Kč/kWh + 3 000 Kč a year (the firm's typical prices with DPH)
  assert.equal(cost.gas.eta, 0.8);
  assert.equal(cost.gas.kwh, 2.1);
  assert.equal(cost.gas.fix, 3000);
  assert.ok(Math.abs(cost.gas.cost - (cost.gas.energy * 2.1 + 3000)) < 1);
  assert.ok(cost.hp.cost < cost.gas.cost, "a heat pump costs less a year than an old gas boiler");
  assert.ok(cost.hp.payback > 0 && cost.hp.payback < 30);
  await noHorizontalScroll(page, "annual cost on a phone");

  // Saved for the team a few seconds later, linked to the job and its client
  let calcs = [];
  for (let i = 0; i < 40 && !calcs.length; i++) { await page.waitForTimeout(250); calcs = await appApi(`calcs?job=${job.id}`); }
  assert.equal(calcs.length, 1, "the calculation was saved in the database");
  assert.equal(calcs[0].client_id, cl.id);
  await page.locator("#cpStat", { hasText: "Збережено" }).waitFor();
  assert.equal((await appApi(`calcs/${calcs[0].id}`)).data.cost.loss, 9);

  // The Czech document: built, shared by link, opened by the client
  await page.locator('[data-act="projDoc"]').last().click();
  await page.locator("#dlg form").waitFor();
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Документ TZ-\d+ готовий/).waitFor();
  const link = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  assert.match(link, /\/api\/app\/public\/vypocet\/[0-9a-f]{32}$/);
  const doc = await ctx.newPage();
  await doc.goto(link);
  await doc.getByText("Technická zpráva – výpočet").first().waitFor();
  await doc.getByText(/Roční náklady na vytápění/).first().waitFor();
  await doc.getByText(/ČKAIT/).waitFor();
  assert.ok((await doc.locator("body").innerText()).includes("17 846"), "the document has the same numbers");
  await noHorizontalScroll(doc, "the Czech document on a phone");
  await doc.close();
  await page.locator('#dlg [data-close]').last().click();

  // The job shows its calculation with the document number
  await page.goto(srv.base + `/app/#/job/${job.id}`);
  await page.locator(`a[href="#/vypocet?calc=${calcs[0].id}"]`, { hasText: `TZ-${calcs[0].id}` }).waitFor();

  // Estimate in two minutes: the boiler template adds work by norm-hours
  await page.goto(srv.base + `/app/#/job/${job.id}/estimate`);
  await page.locator('[data-act="normTpl"]').click();
  await page.locator('#dlg [data-act="tplPick"][data-k="bojler"]').click();
  await page.locator("#tplF #tplPrev", { hasText: "нормо-год" }).waitFor();
  await page.locator('#tplF button[type="submit"]').click();
  await page.getByText(/нормо-год/).first().waitFor();
  await page.locator('[data-act="save"]').first().click();
  await page.getByText("Кошторис збережено").waitFor();
  const items = (await appApi(`jobs/${job.id}`)).items;
  assert.ok(items.some((i) => i.kind === "work" && i.norm_h > 0), "work items carry their norm-hours");
  assert.ok(items.some((i) => i.kind === "mat"), "and the material for the boiler");
  await noHorizontalScroll(page, "estimate on a phone");

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("plan from sizes on a phone: template, a room drawn with a finger, a window by a tap, the photo of a paper plan, drawings in the Czech document", { skip }, (t) => screenshotOnFailure(t, async () => {
  const job = await appSend("POST", "jobs", { title: "Byt 2+kk", address: "Lipová 7, Praha" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  await page.locator('.chips [data-act="mode"][data-v="plan"]').click();

  // 1 · Тип: a flat from the 2+kk template
  await page.locator('[data-act="pKind"][data-v="flat"]').click();
  await page.locator('[data-act="pTpl"]').nth(1).click();
  await page.locator(".psteps li.on", { hasText: "Кімнати" }).waitFor();
  assert.equal(await page.locator("#planCv svg [data-room]").count(), 5);
  await noHorizontalScroll(page, "plan: rooms");

  // 2 · Кімнати: a tap selects a room; a finger drawn over an empty place makes a new one
  await page.locator("#planCv svg [data-room]").first().tap();
  await page.locator('[data-act="pGeo"]').waitFor();
  const svg = page.locator("#planCv svg");
  await svg.scrollIntoViewIfNeeded();
  const box = await svg.boundingBox();
  const k = (await svg.getAttribute("data-k")).split(",").map(Number), ratio = box.width / (await svg.evaluate((s) => s.viewBox.baseVal.width));
  const at = (x, y) => [box.x + (k[1] + x * k[0]) * ratio, box.y + (k[2] + y * k[0]) * ratio];
  // the 2+kk is 8,4 × 6,2 m; below it there are 2 m of free space for drawing: a 3 × 1,6 m room at y 6,3 → 7,9 m
  const [x0, y0] = at(0, 6.3), [x1, y1] = at(3, 7.9);
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 }); await page.mouse.move(x1, y1, { steps: 4 }); await page.mouse.up();
  await page.locator("#dlg form").waitFor();
  await page.fill('#dlg [name="name"]', "Komora");
  await page.locator('#dlg [name="nh"]').check();
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator("#planCv svg [data-room]").nth(5).waitFor();
  const komora = await page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")).heat.rooms.find((r) => r.name === "Komora"));
  assert.ok(komora && komora.nh && Math.abs(komora.g[0].w - 3) < 0.11 && Math.abs(komora.g[0].l - 1.6) < 0.11, `drawn room: ${JSON.stringify(komora && komora.g)}`);

  // 3 · Вікна й двері: a tap on the bedroom's right wall adds a window
  await page.locator('[data-act="pStep"][data-v="open"]').first().click();
  const s3 = page.locator("#planCv svg");
  await s3.scrollIntoViewIfNeeded();
  const b3 = await s3.boundingBox(), k3 = (await s3.getAttribute("data-k")).split(",").map(Number), r3 = b3.width / (await s3.evaluate((s) => s.viewBox.baseVal.width));
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")).heat.rooms.find((r) => r.name === "Спальня").op.length);
  await page.mouse.click(b3.x + (k3[1] + 8.38 * k3[0]) * r3, b3.y + (k3[2] + 2.5 * k3[0]) * r3);
  await page.getByText(/Вікно 1,2 × 1,5 м/).waitFor();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")).heat.rooms.find((r) => r.name === "Спальня"));
  assert.equal(after.op.length, before + 1);
  assert.equal(after.op[after.op.length - 1].k, "0r");

  // the photo of a paper plan under the drawing: 4 corners → straightened, kept for the team
  await page.locator('[data-act="pStep"][data-v="rooms"]').first().click();
  const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 300; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 400, 300); g.lineWidth = 6; g.strokeRect(50, 40, 300, 220); return c.toDataURL("image/png").split(",")[1]; });
  await page.locator('[data-act="pPhoto"]').click();
  await page.locator("#dlg input[type=file]").setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const ph = page.locator("#phx:not([hidden])");
  await ph.waitFor();
  for (const [fx, fy] of [[50, 40], [350, 40], [350, 260], [50, 260]]) { const b = await ph.boundingBox(); await page.mouse.click(b.x + fx / 400 * b.width, b.y + fy / 300 * b.height); }
  await page.fill('#dlg [name="pw"]', "8,4");
  await page.fill('#dlg [name="pl"]', "6,2");
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator("#planCv svg image").waitFor();

  // 5 · Перевірка: checks, the heat map, the drawings; «Застосувати» fills the other calculations
  await page.locator('[data-act="pStep"][data-v="check"]').first().click();
  await page.locator(".pscale").waitFor();
  await page.getByText("Найслабше місце").waitFor();
  for (const d of ["water", "sewer", "axo"]) { await page.locator(`[data-act="pDraw"][data-v="${d}"]`).click(); await page.locator(".plan-cv svg").last().waitFor(); }
  await noHorizontalScroll(page, "plan: check");
  await page.locator('[data-act="pApply"]').click();
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")));
  assert.ok(st.water.lines.length >= 5, "water: a line for every fixture");
  assert.ok(st.sewer.conn > 0.5 && st.sewer.conn < 6, `sewer branch length from the plan: ${st.sewer.conn}`);

  // saved for the team: the calculation and the photo (R2)
  let calcs = [];
  for (let i = 0; i < 40 && !calcs.length; i++) { await page.waitForTimeout(250); calcs = await appApi(`calcs?job=${job.id}`); }
  assert.equal(calcs.length, 1);
  let under = null;
  for (let i = 0; i < 40 && !(under && under.srv); i++) { await page.waitForTimeout(250); under = ((await appApi(`calcs/${calcs[0].id}`)).data.plan.under || {})[0]; }
  assert.ok(under && under.srv, "the photo reached the team storage");
  const img = await fetch(`${srv.base}/api/app/calcs/${calcs[0].id}/underlay/${under.key}`, { headers: { cookie: ownerCookie } });
  assert.equal(img.status, 200);
  assert.match(img.headers.get("content-type"), /^image\//);
  assert.equal((await fetch(`${srv.base}/api/app/calcs/${calcs[0].id}/underlay/${under.key}`)).status, 401, "not for strangers");
  assert.equal((await fetch(`${srv.base}/api/app/calcs/${calcs[0].id}/underlay/NOT-A-KEY`, { headers: { cookie: ownerCookie } })).status, 404);

  // the Czech document: floor plans with heating and with water + sewer, the axonometry
  await page.locator('[data-act="projDoc"]').last().click();
  await page.locator("#dlg form").waitFor();
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Документ TZ-\d+ готовий/).waitFor();
  const link = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  const doc = await ctx.newPage();
  await doc.goto(link);
  const heads = await doc.locator(".scheme h2").allInnerTexts();
  assert.deepEqual(heads.map((h) => h.toLowerCase()), ["půdorys bytu – vytápění", "půdorys bytu – vodovod a kanalizace", "axonometrie – vodovod a kanalizace (schéma, bez měřítka)"]);
  assert.ok((await doc.locator("body").innerText()).includes("z půdorysu"), "the loss table says the areas come from the plan");
  await noHorizontalScroll(doc, "the document with drawings on a phone");
  await doc.close();

  assert.deepEqual(errors, []);
  assert.deepEqual(failed.filter((f) => !/underlay\/NOT-A-KEY/.test(f)), []);
  await ctx.close();
}));

test("heating on the plan: a heater per room by a tap, devices from the palette dragged by a finger, manifolds per storey feed the calculations", { skip }, (t) => screenshotOnFailure(t, async () => {
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  await page.goto(srv.base + "/app/#/vypocet");
  await page.locator('.chips [data-act="mode"][data-v="plan"]').click();
  await page.locator('[data-act="pKind"][data-v="house"]').click();
  await page.locator('[data-act="pTpl"]').nth(1).click();
  await page.locator(".psteps li.on", { hasText: "Кімнати" }).waitFor();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")));
  const geo = async () => {
    const svg = page.locator("#planCv svg");
    await svg.scrollIntoViewIfNeeded();
    const box = await svg.boundingBox(), k = (await svg.getAttribute("data-k")).split(",").map(Number), ratio = box.width / (await svg.evaluate((s) => s.viewBox.baseVal.width));
    return (x, y) => [box.x + (k[1] + x * k[0]) * ratio, box.y + (k[2] + y * k[0]) * ratio];
  };

  // 4 · Опалення: a tap on the living room → floor heating
  await page.locator('[data-act="pStep"][data-v="heat"]').first().click();
  await page.locator(".psteps li.on", { hasText: "Опалення" }).waitFor();
  const living = (await state()).heat.rooms.find((r) => /вітальня/.test(r.name));
  let at = await geo();
  await page.touchscreen.tap(...at(living.g[0].x + 0.6, living.g[0].y + 0.6));
  await page.locator("#dlg[open] form.hdlg").waitFor();
  await page.locator("#dlg .hopt", { hasText: "Тепла підлога" }).click();
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator('[data-act="pHeatRoom"]', { hasText: "Тепла підлога" }).waitFor();
  assert.equal((await state()).heat.rooms.find((r) => r.id === living.id).floor, "only");

  // devices: placed automatically — a heating manifold on each storey, the floor manifold, the expansion vessel by the boiler
  await page.locator('[data-act="pHTool"][data-v="eq"]').click();
  await page.locator('[data-act="pAutoEq"]').click();
  let eq = (await state()).plan.eq;
  assert.deepEqual(eq.filter((e) => e.k === "mfh").map((e) => e.l).sort(), [0, 1]);
  assert.ok(eq.some((e) => e.k === "mff") && eq.some((e) => e.k === "exp"), JSON.stringify(eq));
  await noHorizontalScroll(page, "plan: heating");
  // the manifold of the ground floor dragged 1 m to the left; a tap opens it with its pipes
  const mf = eq.find((e) => e.k === "mfh" && e.l === 0);
  at = await geo();
  const [ax, ay] = at(mf.x, mf.y), [bx, by] = at(mf.x - 1, mf.y);
  await page.mouse.move(ax, ay); await page.mouse.down(); await page.mouse.move((ax + bx) / 2, ay, { steps: 4 }); await page.mouse.move(bx, by, { steps: 4 }); await page.mouse.up();
  await page.getByText(/Колектор опалення — /).first().waitFor();
  const moved = (await state()).plan.eq.find((e) => e.id === mf.id);
  assert.ok(Math.abs(moved.x - (mf.x - 1)) < 0.06 && moved.y === mf.y, `dragged to ${moved.x}`);
  at = await geo();
  await page.touchscreen.tap(...at(moved.x, moved.y));
  await page.locator("#dlg[open]", { hasText: "Від джерела тепла" }).waitFor();
  await page.locator("#dlg [data-close]").click();
  // a buffer tank from the palette, then removed again
  await page.locator('[data-act="pEqK"][data-v="buf"]').click();
  const tech = (await state()).heat.rooms.find((r) => /Технічна/.test(r.name));
  at = await geo();
  await page.mouse.click(...at(tech.g[0].x + 0.4, tech.g[0].y + tech.g[0].l - 0.4));
  await page.getByText(/Буферна ємність — Технічна/).first().waitFor();
  const buf = (await state()).plan.eq.find((e) => e.k === "buf");
  await page.locator(`[data-act="pEqDlg"][data-id="${buf.id}"]`).click();
  await page.locator(`#dlg [data-act="pEqDel"][data-id="${buf.id}"]`).click();
  assert.ok(!(await state()).plan.eq.some((e) => e.k === "buf"));

  // 5 · Вода й стоки: a water manifold in the bathroom of the ground floor
  await page.locator('[data-act="pStep"][data-v="fx"]').first().click();
  await page.locator('[data-act="pTool"][data-v="eq"]').click();
  await page.locator('[data-act="pWEqK"][data-v="mfw"]').click();
  const bath = (await state()).heat.rooms.find((r) => /Ванна/.test(r.name) && (r.level || 0) === 0);
  at = await geo();
  await page.mouse.click(...at(bath.g[0].x + 0.4, bath.g[0].y + 0.4));
  await page.locator('[data-act="pEqDlg"]', { hasText: "Колектор води" }).waitFor();
  await noHorizontalScroll(page, "plan: water");

  // 6 · Перевірка: «Застосувати» — every storey has its manifold with the feed measured from the boiler
  await page.locator('[data-act="pStep"][data-v="check"]').first().click();
  await page.locator('[data-act="pApply"]').click();
  const st = await state();
  assert.equal(st.heat.input, "manifold");
  assert.equal(st.heat.mfPer, true);
  assert.deepEqual(Object.keys(st.heat.mfFeed).sort(), ["0", "1"]);
  assert.ok(st.heat.mfFeed["0"] > 1 && st.heat.mfFeed["1"] >= (st.plan.h || 2.9) + 1, `the upper storey's feed has the riser: ${JSON.stringify(st.heat.mfFeed)}`);
  assert.ok(st.heat.rooms.filter((r) => r.mfl != null).every((r) => r.mfl === String(r.level || 0)), "radiators of a storey hang on its manifold");
  assert.equal(st.water.input, "manifold");
  assert.ok(st.water.mfFeed["0"] > 0, "the water manifold's feed is measured");
  assert.ok(st.floor.feed > 0, "the floor manifold's feed is measured");
  await page.locator('.chips [data-act="mode"][data-v="heat"]').click();
  await page.getByText(/Розширювальний бак опалення \d+ л/).first().waitFor();

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("plan accuracy on a phone: wall thickness, U from layers, mansard, hot water at every tap, pipe sizes and section tables in the document", { skip }, (t) => screenshotOnFailure(t, async () => {
  const job = await appSend("POST", "jobs", { title: "Bungalov", address: "Polní 3, Beroun" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  await page.locator('.chips [data-act="mode"][data-v="plan"]').click();
  await page.locator('[data-act="pTpl"]').first().click();
  await page.locator(".psteps li.on", { hasText: "Кімнати" }).waitFor();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")));

  // 1 · Тип: outer sizes by default (40 cm walls); the wall composed from layers → its U
  await page.locator('[data-act="pStep"][data-v="type"]').first().click();
  assert.equal(await page.locator('input[data-bind="plan.wt"]').inputValue(), "40");
  await page.locator('[data-act="pLay"][data-v="wall"]').click();
  await page.locator("#dlg .lay-u", { hasText: "U =" }).waitFor();
  await page.selectOption('#dlg [name="lm1"]', "p44eko");
  await page.fill('#dlg [name="ld1"]', "44");
  await page.locator("#dlg .lay-u", { hasText: "0,21" }).waitFor();
  await noHorizontalScroll(page, "U from layers");
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator('[data-act="pLay"][data-v="wall"]', { hasText: "U 0,21" }).waitFor();
  let st = await state();
  assert.ok(Math.abs(st.plan.U.wall - 1 / (0.13 + 0.015 / 0.99 + 0.44 / 0.096 + 0.015 / 0.99 + 0.04)) < 0.001, `U wall ${st.plan.U.wall}`);
  assert.equal(st.plan.lay.wall.length, 3);

  // 2 · a mansard room: the top wall under a slope
  await page.locator('[data-act="pStep"][data-v="rooms"]').first().click();
  await page.locator("#planCv svg [data-room]").first().tap();
  await page.locator('[data-act="pGeo"]').click();
  await page.locator("#dlg summary", { hasText: "Мансарда" }).click();
  await page.locator('#dlg [name="sl_0t"]').check();
  await page.fill('#dlg [name="slk"]', "1,1");
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator("#dlg[open]").waitFor({ state: "detached" }).catch(() => {});
  st = await state();
  const mans = st.heat.rooms.find((r) => r.sl);
  assert.deepEqual(mans && mans.sl, { k: 1.1, a: 45, s: ["0t"] });

  // 5 · Перевірка → «Застосувати»: pipe sizes are written on the routes
  await page.locator('[data-act="pStep"][data-v="check"]').first().click();
  await page.locator('[data-act="pApply"]').click();
  await page.locator('[data-act="pDraw"][data-v="water"]').click();
  assert.match(await page.locator(".plan-cv svg").last().innerHTML(), />\d+×\d[,\d]*( \/ \d+×\d[,\d]*)?</);

  // water: the longest wait for hot water → every tap and the circulation tool
  await page.locator('.chips [data-act="mode"][data-v="water"]').click();
  await page.getByText("Гаряча вода до приладу").waitFor();
  await page.locator('[data-act="toolsTab"][data-v="circ"]').click();
  await page.getByText("Скільки чекати гарячу на кожному приладі").waitFor();
  assert.ok(await page.locator(".card .li b", { hasText: /≈ \d+ с/ }).count() >= 3, "a wait for every hot tap");
  await noHorizontalScroll(page, "hot water wait");

  // the Czech document: section tables, compositions, the wait for hot water, outer sizes (once the calculation is saved for the team)
  let calcs = [];
  for (let i = 0; i < 40 && !calcs.length; i++) { await page.waitForTimeout(250); calcs = await appApi(`calcs?job=${job.id}`); }
  assert.equal(calcs.length, 1);
  await page.locator('[data-act="projDoc"]').last().click();
  await page.locator("#dlg form").waitFor();
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Документ TZ-\d+ готовий/).waitFor();
  const link = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  const doc = await ctx.newPage();
  await doc.goto(link);
  const body = await doc.locator("body").innerText();
  for (const s of ["Dimenzování otopné soustavy po úsecích", "Dimenzování vodovodu po úsecích", "Skladba: Obvodová stěna", "Porotherm 44 EKO+ Profi", "Doba dodávky teplé vody", "vnější (ČSN 73 0540-4", "šikmým stropem", "Podlaha na zemině (ČSN EN 12831, ČSN EN ISO 13370)"]) assert.ok(body.includes(s), `the document has «${s}»`);
  assert.match(body, /fg1 = 1,45 · fg2 = 0,\d+ \(θm,e = [\d,]+ °C\) · Gw = 1,0 · Uequiv = 0,\d+ W\/\(m²·K\) pro B′ = [\d,]+ m \(plocha \d+ m², obvod [\d,]+ m\)/, "the floor on the ground by ČSN EN ISO 13370");
  await noHorizontalScroll(doc, "the document with section tables on a phone");
  await doc.close();

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("insulation on a phone: variants for walls, ceiling and floor with kW, Kč a year and payback, one taken into the plan; insulation under floor heating by ČSN EN 1264-4; both in the Czech document", { skip }, (t) => screenshotOnFailure(t, async () => {
  const job = await appSend("POST", "jobs", { title: "Starý dům", address: "Lipová 8, Kladno" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  await page.locator('.chips [data-act="mode"][data-v="plan"]').click();
  await page.locator('[data-act="pTpl"]').first().click();
  await page.locator(".psteps li.on", { hasText: "Кімнати" }).waitFor();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")));
  const check = () => page.locator('[data-act="pStep"][data-v="check"]').first().click();
  const sp = "[\\s\\u00a0\\u202f]";

  // a new house: walls, ceiling and floor are already at the recommended level — nothing to offer
  await check();
  await page.getByText("Стіни, стеля й підлога вже на рекомендованому рівні ČSN 73 0540-2").waitFor();
  assert.equal(await page.locator(".ins-row").count(), 0);

  // an old house: three thicknesses for the facade, the ceiling under the attic and the floor on the ground, and all at once
  await page.locator('[data-act="pStep"][data-v="type"]').first().click();
  await page.selectOption('select[data-bind="heat.build"]', "old");
  await check();
  await page.locator(".ins-row").first().waitFor();
  assert.equal(await page.locator(".ins-card").count(), 3);
  assert.equal(await page.locator(".ins-row").count(), 9);
  const wall = page.locator(".ins-card", { hasText: "Фасад" });
  // U1 = 1 / (1/1,2 + 0,14/0,039) = 0,23 W/(m²·K)
  await wall.locator(".ins-row", { hasText: "+ 14 см" }).getByText("→ U 0,23").waitFor();
  const kw = await wall.locator(".ins-t").allInnerTexts().then((a) => a.map((s) => Number(s.match(/−([\d,]+) кВт/)[1].replace(",", "."))));
  assert.ok(kw[0] > 0 && kw[0] < kw[1] && kw[1] < kw[2], `more insulation saves more: ${kw}`);
  assert.match(await wall.innerText(), new RegExp(`−[\\d,]+ кВт \\(−\\d+ %\\) · ≈ [\\d${sp.slice(1, -1)}]+ Kč на рік`));
  await page.getByText("Усе разом (середні варіанти)").waitFor();
  await noHorizontalScroll(page, "insulation variants");

  // the price with work per m² from the insulating firm → the investment and the payback (108 m² × 1 800 Kč)
  await wall.locator('input[data-bind="plan.ins.wall_14"]').fill("1800");
  await wall.locator('input[data-bind="plan.ins.wall_14"]').blur();
  await page.locator(".ins-card", { hasText: "Фасад" }).getByText(new RegExp(`Вкладення 194${sp}000 Kč · окупність ≈ \\d+ (рік|роки|років)`)).waitFor();
  assert.equal((await state()).plan.ins.wall_14, 1800);

  // «Взяти»: the plan counts the heating of the insulated house from now on
  await page.locator('[data-act="pInsUse"][data-v="wall"][data-d="14"]').click();
  await page.getByText("Зовнішня стіна: U 1,2 → 0,23").waitFor();
  assert.ok(Math.abs((await state()).plan.U.wall - 1 / (1 / 1.2 + 0.14 / 0.039)) < 0.001);
  await page.locator(".ins-card", { hasText: "Фасад" }).getByText("Уже на рекомендованому рівні").waitFor();

  // floor heating everywhere: the system board alone (R 0,75) is not enough on the ground (1,25) → EPS 150 S 20 mm in the material
  await page.locator('[data-act="pVar"]').click();
  await page.locator('[data-act="pPick"][data-v="ff"]').click();
  await page.locator('.chips [data-act="mode"][data-v="floor"]').click();
  const fh = page.locator("section", { hasText: "Утеплення під трубами (ČSN EN 1264-4)" }).last();
  await fh.getByText("Під підлогою: Ґрунт").waitFor();
  await fh.getByText("Потрібно R ≥ 1,25 м²K/Вт: плита 0,75 + EPS 20 мм 0,57 = 1,32").waitFor();
  await page.getByText("Додаткове утеплення під теплу підлогу: EPS 150 S, 20 мм").first().waitFor();
  // one room over a passage: −12 °C in Prague → R ≥ 2,0 → 50 mm more
  await fh.locator(".fh-below summary").click();
  await fh.locator(".fh-grid select").first().selectOption("out");
  await page.locator("section", { hasText: "Утеплення під трубами" }).last().getByText("Під підлогою: Зовнішнє повітря").waitFor();
  await page.locator("section", { hasText: "Утеплення під трубами" }).last().getByText("Потрібно R ≥ 2 м²K/Вт: плита 0,75 + EPS 50 мм 1,43 = 2,18").waitFor();
  await noHorizontalScroll(page, "insulation under floor heating");
  // 100 mm of EPS already under the board (a newer floor): nothing to add anywhere
  await page.fill('input[data-bind="floor.insMm"]', "100");
  await page.locator('input[data-bind="floor.insMm"]').blur();
  await page.locator("section", { hasText: "Утеплення під трубами" }).last().getByText("плита 0,75 + утеплювач під плитою 2,86 = 3,61").first().waitFor();
  assert.equal(await page.getByText("Додаткове утеплення під теплу підлогу").count(), 0);
  const st = await state();
  assert.equal(st.heat.rooms.filter((r) => r.fbl === "out").length, 1);

  // the Czech document: the insulation under the pipes in the floor heating, the insulation variants with the norms
  let calcs = [];
  for (let i = 0; i < 40 && !calcs.length; i++) { await page.waitForTimeout(250); calcs = await appApi(`calcs?job=${job.id}`); }
  assert.equal(calcs.length, 1);
  await page.locator('[data-act="projDoc"]').last().click();
  await page.locator("#dlg form").waitFor();
  // every part, the material list too: room names in it must be Czech as well
  for (const c of await page.locator('#dlg input[name="part"]').all()) await c.check();
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Документ TZ-\d+ готовий/).waitFor();
  const link = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  const doc = await ctx.newPage();
  await doc.goto(link);
  const body = await doc.locator("body").innerText();
  for (const s of ["Tepelná izolace pod otopnými trubkami (ČSN EN 1264-4, tab. 1)", "Stávající izolace pod deskou", "venkovní vzduch", "zemina", "ČSN EN 1264-4 Zabudované vodní velkoplošné otopné a chladicí soustavy",
    "Varianty po konstrukcích", "Fasáda, 108 m²", "již na doporučené úrovni", "Strop pod půdou, 132 m²", "+ 12 cm EPS 150 S pod novou mazaninu (λ 0,035)",
    "U = 1 / (1/U0 + d/λ) podle ČSN EN ISO 6946", "ČSN 73 0540-2 Tepelná ochrana budov", "Systémová deska — Obývací pokoj s kuchyní"]) assert.ok(body.includes(s), `the document has «${s}»`);
  assert.match(body, /\+ 24 cm foukaná celulóza \(λ 0,040\)\t0,8 → 0,14\t[\d,]+ kW \(\d+ %\)/);
  assert.doesNotMatch(body, /[А-Яа-яІіЇїЄєҐґ]/, "the document is Czech only");
  await noHorizontalScroll(doc, "the document with insulation on a phone");
  await doc.close();

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("heat pump, gas, rainwater and waste water on a phone: bivalence chart, D57d, subsidies, gas pipes, tank, soakaway, the Czech document, the estimate", { skip }, (t) => screenshotOnFailure(t, async () => {
  const job = await appSend("POST", "jobs", { title: "Rodinný dům", address: "Lesní 7, Říčany" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("vi-calc-v1")));
  const setVal = async (sel, v) => { await page.fill(sel, v); await page.locator(sel).blur(); };
  await page.locator('.chips [data-act="mode"][data-v="tools"]').click();

  // 1 · the heat pump: bivalence chart with a tooltip and a table, D57d, the subsidy into the annual cost
  await page.locator('[data-act="ttab"][data-v="tc"]').click();
  await setVal('input[data-bind="tools.tc.loss"]', "8");
  await page.locator(".biv svg").waitFor();
  assert.ok(await page.locator(".biv svg text", { hasText: "бівалентна точка" }).count(), "the bivalence point is marked");
  const box = await page.locator(".biv svg").boundingBox();
  await page.locator(".biv svg").tap({ position: { x: box.width * 0.3, y: box.height * 0.5 } });
  await page.locator(".biv-tip", { hasText: "потреба" }).waitFor();
  await page.locator("details summary", { hasText: "Таблицею" }).click();
  await page.locator("details table.tbl tbody tr").first().waitFor();
  await page.getByText("Тариф D57d — чи пройде").waitFor();
  await page.selectOption('select[data-bind="tools.tc.amps"]', "32");
  await page.locator(".li", { hasText: "від автомата 22,1 кВт" }).waitFor();
  await page.locator('[data-act="tcSub"]').click();
  await page.getByText("враховано дотацію 150 000 Kč").waitFor();
  let st = await state();
  assert.equal(st.cost.sub.hp, 150000);
  await noHorizontalScroll(page, "heat pump");

  // 2 · gas: a condensing boiler and a cooker → pipes per section, the room checks
  await page.locator('[data-act="ttab"][data-v="gas"]').click();
  await page.locator('[data-act="gasApp"]').last().click();
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator('[data-act="gasApp"]').last().click();
  await page.selectOption('#dlg [name="kind"]', "hob");
  assert.equal(await page.inputValue('#dlg [name="kw"]'), "8");
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator(".dark-card", { hasText: "Найгірша гілка" }).waitFor();
  await page.locator(".li .chip", { hasText: "DN" }).first().waitFor();
  st = await state();
  assert.deepEqual(st.tools.gas.apps.map((a) => [a.kind, a.type, a.g]), [["cond", "C", "k3"], ["hob", "A", "k1"]]);
  await noHorizontalScroll(page, "gas");

  // 3 · rainwater: a roof → the tank; the overflow into the ground
  await page.locator('[data-act="ttab"][data-v="rain"]').click();
  await setVal('input[data-bind="tools.rain.surf.0.a"]', "150");
  await page.locator(".dark-card", { hasText: "Бак на дощову воду" }).waitFor();
  await page.locator(".dark-card", { hasText: "Площа дна пристрою" }).waitFor();
  await page.locator(".dark-card", { hasText: "Спорожниться за" }).waitFor();
  await noHorizontalScroll(page, "rainwater");

  // 4 · waste water: a cesspool chosen
  await page.locator('[data-act="ttab"][data-v="cov"]').click();
  await page.locator('input[type=radio][value="cess"]').check();
  await page.locator('input[type=radio][value="cess"]:checked').waitFor();
  st = await state();
  assert.equal(st.tools.cov.kind, "cess");
  await noHorizontalScroll(page, "waste water");

  // 5 · the Czech document with the four new sections
  let calcs = [];
  for (let i = 0; i < 40 && !calcs.length; i++) { await page.waitForTimeout(250); calcs = await appApi(`calcs?job=${job.id}`); }
  assert.equal(calcs.length, 1);
  await page.locator('[data-act="projDoc"]').last().click();
  await page.locator("#dlg form").waitFor();
  for (const v of ["tc", "gas", "rain", "cov"]) assert.equal(await page.locator(`#dlg input[name="part"][value="${v}"]`).isChecked(), true, `part ${v}`);
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Документ TZ-\d+ готовий/).waitFor();
  const link = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  const doc = await ctx.newPage();
  await doc.goto(link);
  const body = await doc.locator("body").textContent();   // headings are upper-case on screen
  for (const s of ["Tepelné čerpadlo – bivalence a připojení", "Bod bivalence", "Distribuční sazba D57d", "Plynovod a odvod spalin", "Dimenzování plynovodu po úsecích", "TPG 704 01",
    "Hospodaření se srážkovými vodami", "Akumulační nádrž", "ČSN 75 9010", "Odpadní vody bez napojení na kanalizaci", "Žumpa (ČSN 75 6081)", "tepelné čerpadlo, plynovod"]) assert.ok(body.includes(s), `the document has «${s}»`);
  await noHorizontalScroll(doc, "the document with the new sections on a phone");
  await doc.close();
  await page.locator("#dlg [data-close]").first().click();

  // 6 · «Додати в кошторис» from a tool adds that tool's material (not the boiler's)
  await page.locator('[data-act="ttab"][data-v="gas"]').click();
  await page.locator('[data-act="toEstimate"]').click();
  await page.waitForURL(/#\/job\/\d+\/estimate/);
  const items = (await appApi(`jobs/${job.id}`)).items.map((x) => x.name);
  assert.ok(items.some((n) => /Труба сталева для газу DN/.test(n)), items.join(" | "));
  assert.ok(items.includes("Кульовий кран для газу (перед приладом)"));
  assert.ok(!items.some((n) => /Бойлер/.test(n)), "no boiler from another tab");

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("documents on a phone: the balancing protocol from the calculation signed on site, the plan as DXF, an offer in variants chosen by the client", { skip }, (t) => screenshotOnFailure(t, async () => {
  const client = await appSend("POST", "clients", { name: "Eva Volná", phone: "+420 608 111 333", address: "Polní 3, Brno" });
  const job = await appSend("POST", "jobs", { client_id: client.id, title: "Nové topení", address: "Polní 3, Brno" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  const sign = async (pg, sel) => {
    const c = pg.locator(sel + " canvas");
    await c.scrollIntoViewIfNeeded();
    const b = await c.boundingBox();
    await pg.mouse.move(b.x + 20, b.y + b.height / 2); await pg.mouse.down();
    for (let i = 1; i <= 10; i++) await pg.mouse.move(b.x + 20 + i * 18, b.y + b.height / 2 + (i % 2 ? -14 : 14));
    await pg.mouse.up();
  };

  // 1 · the calculation of a job: radiators on sections → valve presets → «Протокол вирівнювання»
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  await page.locator('.chips [data-act="mode"][data-v="heat"]').click();
  await page.locator('[data-act="hExample"]').click();
  await page.locator('[data-act="hinput"][data-v="sections"]').click();
  const balSec = page.locator("section.section", { hasText: "Налаштування клапанів радіаторів" });
  await balSec.waitFor();
  const presets = await balSec.locator(".li b").allTextContents();
  assert.equal(presets.length, 5);
  await page.locator('[data-act="balProto"]').click();
  await page.waitForURL(/#\/job\/\d+\/protokol\/\w+$/);
  const pf = page.locator("#pf");
  await pf.locator(".bal-row").first().waitFor();
  assert.equal(await pf.locator(".bal-row").count(), 5);
  assert.equal(await pf.locator('[name="r0c"]').inputValue(), presets[0], "the preset from the calculation");
  assert.equal(await pf.locator('[name="r0n"]').inputValue(), "Obývací pokoj", "the room in Czech");
  assert.equal(await pf.locator('[name="valve"]').inputValue(), "Danfoss RA-N 15");
  assert.match(await pf.locator('[name="pump"]').inputValue(), /^Δp-c, \d+,\d m, Q ≈ \d+,\d\d m³\/h$/);
  await noHorizontalScroll(page, "balancing protocol");

  // on site: one valve set otherwise, a radiator added and removed again, both signatures, «done»
  await pf.locator('[name="r1s"]').fill("6");
  await pf.locator('[name="source"]').fill("Kondenzační kotel 24 kW");
  await page.locator('[data-act="rAdd"]').click();
  assert.equal(await pf.locator(".bal-row").count(), 6);
  assert.equal(await pf.locator('[name="r1s"]').inputValue(), "6", "what was typed stays after adding a row");
  assert.equal(await pf.locator("label.bal-off").count(), 1, "only the valve set otherwise is highlighted");
  await page.locator('[data-act="rDel"][data-i="5"]').click();
  assert.equal(await pf.locator(".bal-row").count(), 5);
  await sign(page, "#sgT");
  await sign(page, "#sgC");
  await pf.locator('[name="vent"]').check();
  await page.locator('[data-act="save"]').click();
  await page.getByText("Збережено — вирівнювання готове").waitFor();
  let j = await appApi(`jobs/${job.id}`);
  const bp = j.protocols.find((x) => x.kind === "balance");
  assert.equal(bp.result, "ok");
  assert.equal(bp.rows.length, 5);
  assert.equal(bp.rows[1].set, "6");
  assert.equal(bp.source, "Kondenzační kotel 24 kW");
  assert.match(bp.sign_tech, /^data:image\/png;base64,/);
  assert.match(bp.sign_client, /^data:image\/png;base64,/);
  assert.ok(bp.calc_id, "linked to the calculation");

  // to the client: the Czech page with the table, the mark of the changed valve and both signatures
  await page.locator('[data-act="share"]').click();
  const plink = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  const doc = await ctx.newPage();
  await doc.goto(plink);
  await doc.getByText("Protokol o hydraulickém vyvážení otopné soustavy").first().waitFor();
  assert.equal(await doc.locator("tbody tr").count(), 5);
  await doc.getByText("Hydraulické vyvážení PROVEDENO").waitFor();
  await doc.getByText("Nastaveno jinak než podle výpočtu", { exact: false }).waitFor();
  assert.equal(await doc.locator('img[alt="Podpis"]').count(), 2);
  await noHorizontalScroll(doc, "balancing protocol for the client");
  await doc.close();
  await page.goto(srv.base + `/app/#/job/${job.id}`);
  await page.locator(`a.li[href="#/job/${job.id}/protokol/${bp.id}"]`, { hasText: "Вирівнювання радіаторів" }).waitFor();

  // 2 · the plan from sizes → «Креслення DXF» downloads a drawing with layers
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  await page.locator('.chips [data-act="mode"][data-v="plan"]').click();
  await page.locator('[data-act="pKind"][data-v="flat"]').click();
  await page.locator('[data-act="pTpl"]').nth(1).click();
  await page.locator(".psteps li.on", { hasText: "Кімнати" }).waitFor();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="projDxf"]').click()]);
  assert.match(dl.suggestedFilename(), /^[A-Za-z0-9-]+\.dxf$/);
  const dxf = readFileSync(await dl.path(), "latin1");
  assert.match(dxf, /^0\r\nSECTION\r\n2\r\nHEADER\r\n9\r\n\$ACADVER\r\n1\r\nAC1009\r\n/);
  for (const l of ["A-STENA-OBVOD", "A-OTVORY", "A-KOTY", "RAZITKO"]) assert.ok(dxf.includes(`\r\n${l}\r\n`), l);
  assert.ok(dxf.includes("P\\U+016Fdorys bytu"), "sheet title in Czech");
  assert.ok(dxf.includes("Eva Voln\\U+00E1"), "the client in the title block");
  assert.match(dxf, /0\r\nEOF\r\n$/);

  // 3 · an offer in two variants: saved from the estimate, sent, chosen and signed by the client
  await appSend("PATCH", `jobs/${job.id}`, { items: [{ kind: "work", name: "Montáž kotle", unit: "шт", price: 12000, qty: 1 }, { kind: "mat", name: "Kotel 24 kW", unit: "шт", price: 45000, qty: 1 }] });
  await page.goto(srv.base + `/app/#/job/${job.id}/estimate`);
  await page.locator('[data-act="vAdd"]').click();
  await page.fill('#dlg [name="name"]', "Plynový kotel");
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText("Варіант збережено").waitFor();
  await page.locator('[data-act="inc"]').first().click();
  await page.locator('[data-act="vAdd"]', { hasText: "варіант B" }).click();
  await page.fill('#dlg [name="name"]', "Kotel a montáž ve 2 dnech");
  await page.fill('#dlg [name="note"]', "Dva montéři, hotovo za 2 dny");
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator('[data-act="vRow"]').nth(1).waitFor();
  assert.equal(await page.locator('[data-act="vRow"]').count(), 2);
  await noHorizontalScroll(page, "estimate with variants");
  await page.locator('[data-act="send"]', { hasText: "Варіанти клієнту" }).click();
  const olink = await page.locator("#dlg .bubble").innerText().then((s) => { assert.match(s, /ve dvou variantách/); return s.match(/https?:\/\/\S+/)[0]; });

  const cl = await open(PHONE);
  await cl.page.goto(olink);
  await cl.page.getByText("Nabídka ve variantách").waitFor();
  const form = cl.page.locator("form#acc");
  await form.locator('button[type="submit"]').click();
  assert.match(await form.locator(".err").textContent(), /Vyberte prosím jednu z variant/);
  await cl.page.locator('input[name="variant"]').nth(1).check();
  assert.match(await cl.page.locator("#vsum").textContent(), /B – Kotel a montáž ve 2 dnech, 69\s000\sKč/);
  assert.equal(await form.locator(".err").textContent(), "", "the hint goes away once a variant is chosen");
  await sign(cl.page, "form#acc .pad");
  await form.locator('input[name="agree"]').check();
  await noHorizontalScroll(cl.page, "offer in variants");
  await Promise.all([cl.page.waitForLoadState("load"), form.locator('button[type="submit"]').click()]);
  await cl.page.getByText("✓ Potvrzeno – varianta „Kotel a montáž ve 2 dnech“").waitFor();
  assert.deepEqual(cl.errors, []);
  await cl.ctx.close();

  j = await appApi(`jobs/${job.id}`);
  assert.equal(j.quote_variant, "Kotel a montáž ve 2 dnech");
  assert.equal(j.work_total + j.mat_total, 69000);
  await page.goto(srv.base + `/app/#/job/${job.id}`);
  await page.locator("section.card.ok b.h-ic", { hasText: "Клієнт обрав варіант «Kotel a montáž ve 2 dnech»" }).waitFor();
  await page.goto(srv.base + `/app/#/job/${job.id}/estimate`);
  await page.getByText("Клієнт обрав «Kotel a montáž ve 2 dnech»").waitFor();
  assert.ok(await page.locator('[data-act="vRow"]').nth(1).locator(".chip", { hasText: "у кошторисі" }).count());

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("reliability on a phone: the same house from another program room by room, the real consumption from the bills, the firm's coefficient, both in the Czech document", { skip }, (t) => screenshotOnFailure(t, async () => {
  const client = await appSend("POST", "clients", { name: "Jan Dvořák", phone: "+420 603 222 444", address: "Lesní 8, Kolín" });
  const job = await appSend("POST", "jobs", { client_id: client.id, title: "Nový kotel – kontrola výpočtu", address: "Lesní 8, Kolín" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);
  await page.goto(srv.base + `/app/#/vypocet?job=${job.id}&new=1`);
  await page.locator("#cproj").waitFor();
  await page.locator('.chips [data-act="mode"][data-v="heat"]').click();
  await page.locator('[data-act="hExample"]').click();

  // 1 · Звірка з іншим розрахунком: TechCON gave every room 5 % less than we have, the bedroom 30 % less
  const ref = page.locator("#hRef");
  await ref.locator("summary").click();
  await ref.locator('[data-bind="heat.ref.src"]').fill("TechCON");
  await ref.locator('[data-bind="heat.ref.src"]').blur();
  const ours = await page.evaluate(() => window.VI_CALC_TEST.heatRooms());
  assert.ok(ours.length >= 3, `example rooms: ${JSON.stringify(ours)}`);
  const theirs = ours.map((x, i) => Math.round(x.q / (i === 1 ? 1.3 : 1.05)));
  for (let i = 0; i < ours.length; i++) {
    const inp = page.locator(`#hRef [data-bind="heat.ref.rooms.${ours[i].id}"]`);
    await inp.fill(String(theirs[i]));
    await inp.blur();
  }
  await ref.getByText(new RegExp(`Кімнати з числами \\(${ours.length} з ${ours.length}\\)`)).waitFor();
  await ref.getByText(/понад ±20 %: 1/).waitFor();
  assert.equal(await ref.locator(".li .chip", { hasText: "+30 %" }).count(), 1, "the bedroom is marked red");
  assert.equal(await ref.locator(".li .chip", { hasText: "+5 %" }).count(), ours.length - 1);
  const dev = await page.evaluate(() => { const T = window.VI_CALC_TEST; return T.refCalc(T.calcHeat()).dev; });
  const sumO = ours.reduce((s, x) => s + x.q, 0), sumT = theirs.reduce((s, x) => s + x, 0);
  assert.ok(Math.abs(dev - (sumO - sumT) / sumT) < 0.002, `total deviation ${dev}`);
  await noHorizontalScroll(page, "comparison with another program");

  // 2 · Звірка з фактурами: the same house (its heat loss from the calculation), 1 650 m³ of gas a year
  // with hot water for 4 and a gas cooker, an old atmospheric boiler (η 0,80 heating, 0,75 hot water)
  await page.locator('.chips [data-act="mode"][data-v="cost"]').click();
  const bills = page.locator("#cBills");
  await bills.locator("summary").click();
  await bills.locator('[data-bind="cost.bills.amount"]').fill("1650");
  await bills.locator('[data-bind="cost.bills.amount"]').blur();
  await bills.locator('[data-bind="cost.bills.cook"]').check();
  await bills.getByText(/Будинок бере насправді/).waitFor();
  const r = await page.evaluate(() => { const c = window.VI_CALC_TEST.calcCost(); return { qh0: c.qh0, qtvAll: c.qtvAll, lossKw: c.lossKw, bill: c.bill, cal: c.cal, qh: c.qh }; });
  const heat = (1650 * 10.55 - 400 - r.qtvAll / 0.75) * 0.8;
  assert.ok(Math.abs(r.bill.heat - heat) < 1, `heat from the bills ${r.bill.heat} ≠ ${heat}`);
  assert.ok(Math.abs(r.bill.k - heat / r.qh0) < 1e-9);
  assert.ok(r.lossKw > 1 && Math.abs(r.bill.kw - r.bill.k * r.lossKw) < 1e-9, "the power the house really asks for");
  assert.equal(r.cal, null, "nothing changes the cost until it is switched on");
  await bills.getByText(new RegExp("× " + (Math.round(r.bill.k * 100) / 100).toFixed(2).replace(".", ","))).first().waitFor();
  await bills.locator('[data-bind="cost.bills.apply"]').check();
  await page.getByText(/Скориговано × \d,\d+ — за фактурами цього будинку/).waitFor();
  const applied = await page.evaluate(() => { const c = window.VI_CALC_TEST.calcCost(); return { qh: c.qh, qh0: c.qh0, k: c.cal && c.cal.k }; });
  assert.ok(Math.abs(applied.qh - applied.qh0 * r.bill.k) < 1e-6);
  await noHorizontalScroll(page, "bills on a phone");

  // Saved with its k, so the firm can learn from every house
  let saved = null;
  for (let i = 0; i < 40 && !(saved && saved.cost && saved.cost.bills && saved.cost.bills.apply); i++) {
    await page.waitForTimeout(250);
    const list = await appApi(`calcs?job=${job.id}`);
    if (list.length) saved = (await appApi(`calcs/${list[0].id}`)).data;
  }
  assert.ok(Math.abs(saved.cost.bills.k - Math.round(r.bill.k * 1000) / 1000) < 1e-9, `stored k ${saved && JSON.stringify(saved.cost.bills)}`);
  assert.equal(saved.heat.ref.src, "TechCON");

  // 3 · the firm's coefficient: a second house that took 20 % more than calculated → median of the two
  await appSend("POST", "calcs", { title: "Rodinný dům Kolín 2", data: { cost: { bills: { fuel: "gas_m3", amount: 2000, k: 1.2 } } } });
  const cal = await appApi("calcs/calibration");
  assert.equal(cal.n, 2);
  const kk = [Math.round(r.bill.k * 1000) / 1000, 1.2].sort((a, b) => a - b);
  assert.equal(cal.median, Math.round(((kk[0] + kk[1]) / 2) * 1000) / 1000);
  await page.locator('[data-act="calFirm"]').click();
  await page.locator("#dlg", { hasText: "Медіана з 2" }).waitFor();
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Коефіцієнт фірми × \d,\d+ застосовано/).waitFor();
  assert.equal(JSON.parse((await appApi("settings")).energy).calib, Math.min(2, Math.max(0.3, cal.median)));

  // in this house its own bills still win; without them the firm's coefficient is used and can be switched off
  await bills.locator('[data-bind="cost.bills.apply"]').uncheck();
  await page.getByText(/коефіцієнт фірми з фактур \(2 об’єкти\)/).waitFor();
  assert.equal(await page.evaluate(() => window.VI_CALC_TEST.calcCost().cal.src), "firm");
  await page.locator('[data-bind="cost.firmCal"]').uncheck();
  assert.equal(await page.evaluate(() => window.VI_CALC_TEST.calcCost().cal), null);
  await bills.locator('[data-bind="cost.bills.apply"]').check();
  await page.getByText(/Скориговано × \d,\d+ — за фактурами цього будинку/).waitFor();

  // 4 · the Czech document: «Porovnání s jiným výpočtem» and the real consumption in the annual cost
  await page.locator('[data-act="projDoc"]').last().click();
  await page.locator("#dlg form").waitFor();
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/Документ TZ-\d+ готовий/).waitFor();
  const link = await page.locator("#dlg .bubble").innerText().then((s) => s.match(/https?:\/\/\S+/)[0]);
  await page.locator('#dlg [data-close]').last().click();
  const doc = await ctx.newPage();
  await doc.goto(link);
  await doc.getByText("Porovnání s jiným výpočtem").first().waitFor();
  const text = await doc.locator("body").innerText();
  assert.match(text, /Celkem tento výpočet \/ TechCON/);
  assert.match(text, /Místnosti s odchylkou nad 20 % \(Ložnice\)/);
  assert.match(text, /Skutečná spotřeba \(vyúčtování\)/);
  assert.match(text, /1 650 m³\/rok – zemní plyn/);
  assert.match(text, /Skutečnost \/ výpočet/);
  assert.match(text, /podle skutečné spotřeby/);
  await noHorizontalScroll(doc, "the document with the comparison on a phone");
  await doc.close();

  // the firm's coefficient off again, so the other tests keep the plain calculation
  await page.locator('[data-act="calFirm"]').click();
  await page.locator("#dlg [data-calstop]").click();
  await page.getByText("Коефіцієнт фірми вимкнено").waitFor();
  assert.equal(JSON.parse((await appApi("settings")).energy).calib, 0);

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();
}));

test("záloha, dobropis and the website on a phone: QR advance, the rest to pay, the client's review and photos, published by the owner", { skip }, (t) => screenshotOnFailure(t, async () => {
  // A 16×12 JPEG, as the app's own camera upload would send it
  const JPEG = Buffer.from("/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgQEBMQExYWFhYWFhoYGhsbGxoaGhobGxsdHR0iIiIdHR0bGx0dICAiIiUmJSMjIiMmJigoKDAwLi44ODpFRVP/xABMAAEBAAAAAAAAAAAAAAAAAAAABQEBAQAAAAAAAAAAAAAAAAAABQYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAMABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCYAfTT/9k=", "base64");
  await appSend("PATCH", "settings", { iban: "CZ6508000000192000145399" });
  const { ctx, page, errors, failed } = await open(PHONE);
  await logIn(ctx);

  // A phone call: the source is picked in the new job form
  await page.goto(srv.base + "/app/#/job/new");
  await page.fill('input[name="client_name"]', "Marta Bojlerová");
  await page.fill('input[name="address"]', "Vinohradská 12, Praha 2");
  await page.fill('input[name="title"]', "Výměna bojleru");
  await page.locator('select[name="lead_src"]').selectOption("referral");
  await page.locator("#f button.primary").click();
  await page.waitForURL(/#\/job\/\d+$/);
  const id = Number(page.url().match(/job\/(\d+)/)[1]);
  assert.equal((await appApi(`jobs/${id}`)).lead_src, "referral");
  await page.getByText("Рекомендація").first().waitFor();
  await appSend("PATCH", `jobs/${id}`, { items: [{ kind: "work", name: "Montáž bojleru", unit: "шт", price: 6000, qty: 1 }, { kind: "mat", name: "Bojler 80 l", unit: "шт", price: 6000, qty: 1 }] });

  // Záloha: 50 % with one tap, the message to the client, the QR, paid in cash
  await page.reload();
  await page.locator('[data-act="depEdit"]').click();
  await page.locator('#dlg [data-act="depPct"]', { hasText: "50 %" }).click();
  assert.equal(await page.inputValue('#dlg input[name="amount"]'), "6000");
  await page.locator('#dlg button[type="submit"]').click();
  const bubble = page.locator("#dlg .bubble");
  await bubble.waitFor();
  assert.match(await bubble.textContent(), /zálohovou fakturu č\. ZF\d{7} na 6\s000\sKč.*\/api\/app\/public\/zaloha\//);
  await page.locator("#dlg [data-close]").last().click();
  await page.locator('[data-act="depQr"]').click();
  await page.locator("#dlg .qr svg").waitFor();
  await page.locator("#dlg [data-close]").click();
  await page.locator('[data-act="depPaid"]').click();
  await page.locator('#dlg select[name="method"]').selectOption("cash");
  await page.locator('#dlg button[type="submit"]').click();
  await page.getByText(/✓ Оплачено готівкою/).waitFor();
  await noHorizontalScroll(page, "job with a záloha");

  // Photos and the finished job; the pay screen asks only for the rest
  for (const kind of ["before", "after"]) {
    const fd = new FormData();
    fd.append("kind", kind);
    fd.append("file", new Blob([JPEG], { type: "image/jpeg" }), "foto.jpg");
    const r = await fetch(`${srv.base}/api/app/jobs/${id}/photos`, { method: "POST", headers: { cookie: ownerCookie }, body: fd });
    assert.equal(r.status, 200);
  }
  const { public_token: token } = await appSend("POST", `jobs/${id}/finish`);
  await page.goto(srv.base + `/app/#/job/${id}/pay`);
  await page.getByText(/Фактура 12\s000\sKč − záloha 6\s000\sKč/).waitFor();
  assert.match(await page.locator(".card").first().textContent(), /До сплати6\s000\sKč/);
  await page.locator(".qr svg").waitFor();

  // Dobropis from the job screen: the document link goes to the client
  await page.goto(srv.base + `/app/#/job/${id}`);
  await page.locator('[data-act="crAdd"]').click();
  await page.fill('#dlg input[name="amount"]', "1000");
  await page.fill('#dlg input[name="reason"]', "Sleva za zpoždění");
  await page.locator('#dlg button[type="submit"]').click();
  await page.locator("#dlg .bubble", { hasText: /dobropis\) č\. DB\d{7}/ }).waitFor();
  await page.locator("#dlg [data-close]").last().click();
  const j = await appApi(`jobs/${id}`);
  assert.equal(j.credits.length, 1);
  assert.equal(j.money.due, 5000, "12 000 − 6 000 záloha − 1 000 dobropis");
  await appSend("POST", `jobs/${id}/paid`, { method: "transfer" });

  // The client, on the invoice page: allows the photos, writes a review
  const client = await open(PHONE);
  await client.page.goto(`${srv.base}/api/app/public/akt/${token}`);
  await Promise.all([client.page.waitForLoadState("load"), client.page.locator('[data-consent="work"][data-on="1"]').click()]);
  await client.page.getByText("✓ Souhlas udělen").waitFor();
  await client.page.locator('label[for="st5"]').click();
  await client.page.fill('#rev textarea[name="text"]', "Bojler vyměnili za dopoledne, uklizeno.");
  await client.page.locator('#rev input[name="publish"]').check();
  await Promise.all([client.page.waitForLoadState("load"), client.page.locator('#rev button[type="submit"]').click()]);
  await client.page.getByText(/zobrazí se po kontrole/).waitFor();
  await noHorizontalScroll(client.page, "the invoice page with the review");
  assert.deepEqual(client.errors, []);
  await client.ctx.close();

  // The owner: a banner on the home screen, then «На сайті» → publish both
  await page.goto(srv.base + "/app/#/");
  await page.locator('a.banner[href="#/web"]').waitFor();
  await page.goto(srv.base + "/app/#/web");
  await page.locator("#app h1", { hasText: "На сайті" }).waitFor();
  for (let left = 2; left > 0; left--) {   // the newest first: the review, then the photos
    await page.locator('#app [data-act="pub"].dark').first().click();
    await page.locator("#dlg form").waitFor();
    if (await page.locator('#dlg input[name="title_cz"]').count()) {
      assert.equal(await page.inputValue('#dlg input[name="title_cz"]'), "Výměna bojleru", "the job's title is offered");
      await page.fill('#dlg input[name="title_cz"]', "Výměna bojleru 80 l");
      assert.equal(await page.locator("#dlg .pick-photos button.on").count(), 2, "the photos the server suggested are chosen");
    } else assert.match(await page.locator("#dlg .bubble").textContent(), /Bojler vyměnili/);
    await page.locator('#dlg button[type="submit"]').click();
    await page.waitForFunction((n) => document.querySelectorAll('#app [data-act="pub"].dark').length === n, left - 1);
  }
  await page.waitForFunction(() => document.querySelectorAll("#app .chip.done").length === 2 && !document.querySelector('#app [data-act="pub"].dark'));
  await noHorizontalScroll(page, "the website screen");
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  await ctx.close();

  // The website's home page shows both, without the address
  const site = await open(PHONE);
  await site.page.goto(srv.base + "/");
  await site.page.locator("#realizace").getByText("Výměna bojleru 80 l").waitFor();
  await site.page.locator("#recenze").getByText("Bojler vyměnili za dopoledne, uklizeno.").waitFor();
  assert.ok(!(await site.page.content()).includes("Vinohradská"), "no address on the website");
  const img = site.page.locator('#realizace img[src^="/api/app/public/web/foto/"]').first();
  await img.scrollIntoViewIfNeeded();
  await site.page.waitForFunction((el) => el.complete && el.naturalWidth === 16, await img.elementHandle(), { timeout: 8000 });   // lazy: loads when seen
  await noHorizontalScroll(site.page, "home page with works and reviews");
  assert.deepEqual(site.errors, []);
  assert.deepEqual(site.failed, []);
  await site.ctx.close();
}));
