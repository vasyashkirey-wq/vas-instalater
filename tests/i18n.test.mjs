// The app in Czech. Every worker picks Ukrainian or Czech (on the login screen or in Ще → Налаштування);
// the account remembers it. The code keeps one language (Ukrainian); in Czech /app/i18n.js translates
// the screen from the dictionary /app/lang-cs.js piece by piece. These tests keep the dictionary complete:
// a new Ukrainian text in the code without its Czech fails here.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as acorn from "acorn";
import * as walk from "acorn-walk";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (f) => readFileSync(ROOT + f, "utf8");
const CYR = /[А-Яа-яІіЇїЄєҐґ]/;

// i18n.js + lang-cs.js as the browser runs them (without a screen)
function engine(lang) {
  const store = { "vi-lang": lang };
  const ctx = { localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, Promise, Map };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("src/app/i18n.js"), ctx);
  let dict = null;
  const load = ctx.VI_I18N.load;
  ctx.VI_I18N.load = (d) => { dict = d; load(d); };
  vm.runInContext(read("src/app/lang-cs.js"), ctx);
  return { I: ctx.VI_I18N, dict };
}

// Ukrainian pieces of the code: string literals split at HTML markup, plus attribute values
const MARK = /<[^>]*>?|"[^"<>]*>|\s*[\w-]+="|"|^\s*>/;
function fragments() {
  const out = new Map();
  const put = (s, file) => {
    s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    for (const p of s.split(MARK)) { const k = p.trim(); if (k && CYR.test(k) && !out.has(k)) out.set(k, file); }
  };
  const addText = (t, file) => {
    const attrRe = /(?:placeholder|title|aria-label|alt|value|label)="([^"]*)"/g; let m;
    while ((m = attrRe.exec(t))) if (CYR.test(m[1])) put(m[1], file);
    for (const p of t.replace(/<[^>]*>/g, "\u0000").split("\u0000")) if (CYR.test(p)) put(p, file);
  };
  for (const f of ["src/app/app.js", "src/app/calc.js", "src/app/plan.js", "src/app/norms.js", "src/app/tech.js", "functions/api/app/[[path]].js", "shared/audit.js"]) {
    const ast = acorn.parse(read(f), { ecmaVersion: 2022, sourceType: /functions|shared/.test(f) ? "module" : "script" });
    walk.full(ast, (n) => {
      if (n.type === "Literal" && typeof n.value === "string" && CYR.test(n.value)) addText(n.value, f);
      if (n.type === "TemplateElement" && CYR.test(n.value.cooked || "")) addText(n.value.cooked, f);
    });
  }
  addText(read("src/app/index.html").replace(/<script[\s\S]*?<\/script>/g, ""), "src/app/index.html");
  return out;
}

test("the Czech dictionary covers every Ukrainian text of the app", () => {
  const { I, dict } = engine("cs");
  assert.ok(dict && Object.keys(dict).length > 2500, "the dictionary is loaded");
  const left = [];
  for (const [k, file] of fragments()) {
    if (dict[k] === null) continue;                     // deliberately Ukrainian (e.g. a message for a Ukrainian client)
    const cz = I.t(k);
    if (CYR.test(cz)) left.push(`${file}: «${k}» → «${cz}»`);
  }
  assert.deepEqual(left.slice(0, 30), [], `${left.length} pieces without Czech — add them to src/app/lang-cs.js`);
});

test("the Czech dictionary: no Cyrillic, no markup and the same numbers in every translation", () => {
  const { dict } = engine("cs");
  const bad = [];
  const nums = (s) => (s.match(/\d+(?:[.,]\d+)?/g) || []).sort().join(" ");
  for (const [k, v] of Object.entries(dict)) {
    if (v === null) continue;
    if (CYR.test(v)) bad.push(`cyrillic: ${k} → ${v}`);
    if (/<[a-z/]/i.test(v)) bad.push(`markup: ${k} → ${v}`);
    if (nums(k) !== nums(v) && !/поверх|пов\./.test(k)) bad.push(`numbers: ${k} → ${v}`);
  }
  assert.deepEqual(bad, []);
});

test("i18n engine: a sentence from pieces, whole words only, Czech plural, Ukrainian untouched", () => {
  const { I } = engine("cs");
  assert.equal(I.lang, "cs");
  assert.equal(I.t("Заявки"), "Zakázky");
  assert.equal(I.t("  Заявки "), "  Zakázky ", "spaces around stay");
  assert.equal(I.t("Dobrý den"), "Dobrý den", "Czech text is left alone");
  // glued from parts and numbers: the parts are found, the numbers stay
  assert.equal(I.t("Наш розрахунок більший на 8 %, ніж за TechCON"), "Náš výpočet je vyšší o 8 % než podle TechCON");
  // the best split, not the greedy one («л/с ·» must not swallow the start of «· лише холодна»)
  assert.equal(I.t("0.1 л/с · лише холодна"), "0.1 l/s · jen studená");
  assert.equal(I.t("2-й поверх"), "2. NP");
  // a piece never matches inside a longer word
  assert.equal(I.t("ігри"), "ігри");
  // … but a Latin code glued to a number (W55, DN100) ends a piece, and «×» after a number is no letter
  assert.equal(I.t("тепловий насос при W55"), "tepelné čerpadlo při W55");
  assert.equal(I.t("Потрібна потужність ТН при −12 °C надворі, W55"), "Potřebný výkon TČ při −12 °C venku, W55");
  assert.doesNotMatch(I.t("Без дозволу на скид, але вивозити ≈ кожні 30 днів (12× на рік при 100 л на людину). Доклади про вивіз зберігати."), /[А-Яа-яІіЇїЄєҐґ]/);
  assert.equal(I.plural(1, "zakázka", "zakázky", "zakázek"), "zakázka");
  assert.equal(I.plural(3, "zakázka", "zakázky", "zakázek"), "zakázky");
  assert.equal(I.plural(5, "zakázka", "zakázky", "zakázek"), "zakázek");
  assert.equal(I.plural(21, "zakázka", "zakázky", "zakázek"), "zakázek", "Czech: 21 zakázek");
  assert.equal(I.locale, "cs-CZ");

  const ua = engine("uk").I;
  assert.equal(ua.lang, "uk");
  assert.equal(ua.t("Заявки"), "Заявки", "in Ukrainian nothing is translated");
  assert.equal(ua.plural(21, "заявка", "заявки", "заявок"), "заявка");
  assert.equal(ua.plural(12, "заявка", "заявки", "заявок"), "заявок");
});

test("messages to clients are never translated on the screen", () => {
  const app = read("src/app/app.js");
  assert.equal((app.match(/class="bubble"(?! translate="no")/g) || []).length, 0, "every message bubble has translate=\"no\"");
  assert.match(read("src/app/index.html"), /<script src="\/app\/i18n\.js"><\/script>\s*<script src="\/app\/vendor\/qrcode\.js"><\/script>\s*<script src="\/app\/app\.js">/, "i18n.js comes before the app");
  assert.match(read("src/app/sw.js"), /'\/app\/i18n\.js', '\/app\/lang-cs\.js'/, "both work offline");
});

// ---------- the account's language and the screen in a real browser ----------
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const skip = !chromium && !process.env.CI ? "Playwright is not installed" : false;
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const OWNER = { name: "Petro Test", phone: "+420 777 222 333", password: "heslo-cestina" };
let srv, cookie, browser;

before(async () => {
  srv = await startServer();
  const r = await fetch(`${srv.base}/api/app/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...OWNER, setup_code: OWNER_CODE, firm: "Váš Instalatér" })
  });
  assert.equal(r.status, 200, await r.text());
  cookie = r.headers.get("set-cookie").match(/vi_s=[^;]*/)[0];
  if (!skip) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); });

const api = async (method, path, body) => {
  const r = await fetch(`${srv.base}/api/app/${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
};

test("API: the account keeps its language (uk by default, cs, nothing else)", async () => {
  assert.equal((await api("GET", "me")).data.user.lang, "uk");
  assert.equal((await api("PATCH", "me", { lang: "en" })).status, 400);
  assert.deepEqual((await api("PATCH", "me", { lang: "cs" })).data, { ok: true, lang: "cs" });
  assert.equal((await api("GET", "me")).data.user.lang, "cs");
  assert.equal((await api("PATCH", "me", { lang: "uk" })).status, 200);
  assert.equal((await api("GET", "me")).data.user.lang, "uk");
  const anon = await fetch(`${srv.base}/api/app/me`, { method: "PATCH", headers: { "content-type": "application/json" }, body: '{"lang":"cs"}' });
  assert.equal(anon.status, 401);
});

// Cyrillic left on the screen (outside messages to clients, typed text and the language switch)
const leftovers = (page) => page.evaluate(() => {
  const CYR = /[А-Яа-яІіЇїЄєҐґ]/, out = [];
  const skipped = (el) => { for (let p = el; p && p.nodeType === 1; p = p.parentElement) if (p.getAttribute("translate") === "no" || /^(TEXTAREA|SCRIPT|STYLE)$/.test(p.tagName)) return true; return false; };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (CYR.test(n.data) && !skipped(n.parentElement)) out.push(n.data.trim());
  document.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach((el) => {
    if (skipped(el)) return;
    for (const a of ["placeholder", "title", "aria-label", "alt"]) { const v = el.getAttribute(a); if (v && CYR.test(v)) out.push(`${a}="${v}"`); }
  });
  return out;
});

test("app in Czech on a phone: chosen on the login screen, every screen Czech, back to Ukrainian in the settings", { skip }, async () => {
  const ctx = await browser.newContext({ ...PHONE, locale: "cs-CZ", timezoneId: "Europe/Prague" });
  await ctx.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.fulfill({ status: 204, body: "" }));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const settle = async () => { await page.waitForLoadState("load"); await page.waitForTimeout(400); };

  // the login screen: Ukrainian first, the switch offers Czech
  await page.goto(srv.base + "/app/");
  await page.waitForURL(/#\/login$/);
  await page.locator("button", { hasText: "Увійти" }).waitFor();
  await page.click('[data-act="lang"][data-v="cs"]');
  await page.locator("button", { hasText: "Přihlásit se" }).waitFor();
  assert.equal(await page.getAttribute("html", "lang"), "cs");
  assert.deepEqual(await leftovers(page), []);
  assert.equal(await page.getAttribute('input[name="login"]', "autocomplete"), "username");

  // logging in gives the choice to the account
  await page.fill('input[name="login"]', OWNER.phone);
  await page.fill('input[name="password"]', OWNER.password);
  await page.click("form button");
  await page.waitForURL(/#\/$/);
  await page.locator("#tabbar a", { hasText: "Zakázky" }).first().waitFor();
  assert.match(await page.locator("#tabbar").innerText(), /Domů[\s\S]*Zakázky/);
  for (let i = 0; i < 20 && (await api("GET", "me")).data.user.lang !== "cs"; i++) await page.waitForTimeout(200);
  assert.equal((await api("GET", "me")).data.user.lang, "cs", "the account remembers Czech");

  // a job and a client to look at
  const client = (await api("POST", "clients", { name: "Jan Novák", phone: "+420 602 111 222", address: "Praha 4, Na Pankráci 12" })).data;
  const job = (await api("POST", "jobs", { title: "Kape kohoutek", client_id: client.id, address: "Praha 4, Na Pankráci 12" })).data;
  for (const hash of ["#/", "#/zayavky", `#/job/${job.id}`, `#/job/${job.id}/estimate`, `#/klient/${client.id}`, "#/more", "#/kasa", "#/zhurnal", "#/komanda", "#/settings"]) {
    await page.goto(`${srv.base}/app/${hash}`);
    await settle();
    assert.deepEqual(await leftovers(page), [], `${hash}: Ukrainian text left`);
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(extra <= 0, `${hash}: the Czech text makes the page ${extra}px wider than the screen`);
  }
  // the calculator: an example flat, the heat loss and the plan
  await page.goto(`${srv.base}/app/#/vypocet`);
  await page.locator('[data-act="mode"][data-v="heat"]').click();
  await page.locator('[data-act="hExample"]').click();
  await settle();
  assert.match(await page.locator("#app").innerText(), /Tepelné ztráty|tepelné ztráty/);
  assert.deepEqual(await leftovers(page), [], "calculator: Ukrainian text left");
  // names the program makes up itself (the example's rooms) are Czech even inside the input fields
  const names = await page.evaluate(() => [...document.querySelectorAll("#app input")].map((i) => i.value).filter((v) => /[А-Яа-яІіЇїЄє]/.test(v)));
  assert.deepEqual(names, []);
  assert.ok((await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("vi-calc-v1") || "{}")))).includes("Ložnice"), "the example bedroom is «Ložnice»");
  await page.locator('[data-act="mode"][data-v="plan"]').click();
  await settle();
  assert.deepEqual(await leftovers(page), [], "plan: Ukrainian text left");

  // the browser's own little windows are Czech too
  const dialog = new Promise((ok) => page.once("dialog", (d) => { ok(d.message()); d.dismiss(); }));
  await page.evaluate(() => window.confirm("Видалити розрахунок «Byt Novák»?"));
  assert.equal(await dialog, "Smazat výpočet «Byt Novák»?");

  // back to Ukrainian in Ще → Налаштування
  await page.goto(`${srv.base}/app/#/settings`);
  await page.locator('[data-act="lang"][data-v="uk"]').click();
  await page.locator("#tabbar", { hasText: "Заявки" }).waitFor();
  assert.equal(await page.getAttribute("html", "lang"), "uk");
  assert.equal((await api("GET", "me")).data.user.lang, "uk");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("a new phone takes the language of the account after logging in", { skip }, async () => {
  assert.equal((await api("PATCH", "me", { lang: "cs" })).status, 200);
  const ctx = await browser.newContext({ ...PHONE, locale: "uk-UA" });
  await ctx.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.fulfill({ status: 204, body: "" }));
  await ctx.addCookies([{ name: "vi_s", value: cookie.slice(5), url: srv.base }]);
  const page = await ctx.newPage();
  await page.goto(`${srv.base}/app/#/zayavky`);
  await page.locator("#tabbar", { hasText: "Zakázky" }).waitFor({ timeout: 15000 });
  assert.equal(await page.getAttribute("html", "lang"), "cs");
  assert.equal(await page.evaluate(() => localStorage.getItem("vi-lang")), "cs");
  await ctx.close();
  assert.equal((await api("PATCH", "me", { lang: "uk" })).status, 200);
});
