// The website and the staff app in a real browser (Chromium via Playwright),
// on a phone screen and on a computer screen, against the local Worker.
// What a person does: sends the website form with a booked time, logs in to the app,
// creates a job, finds it in the lists. Any JavaScript error fails the test.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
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
  await ctx.addCookies([{ name: "vi_s", value: ownerCookie.slice(5), url: srv.base }]);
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
