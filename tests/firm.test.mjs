// A firm as a client (migration 0011): IČO and DIČ on the client card, the search in ARES (the state register
// of businesses) by IČO, and both on the invoice and in the accountant export. A local stand-in for ARES answers
// here, so the whole path is tested without the real register: the request the server sends, the answer it
// turns into name / seat / DIČ, and clear messages when the IČO is wrong, unknown, or ARES does not answer.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";
import { icoNorm, icoValid, dicNorm, dicValid } from "../shared/firm-id.js";

// ---------- the checks, no server ----------
test("IČO: 8 digits with a mod-11 check digit; leading zeros may be left out", () => {
  assert.equal(icoValid("45274649"), true);
  assert.equal(icoValid("27082440"), true, "check digit 0 (remainder 1)");
  assert.equal(icoValid("00000019"), true);
  assert.equal(icoValid("45274648"), false, "one digit wrong");
  assert.equal(icoValid("4527464"), false, "7 digits");
  assert.equal(icoValid("4527464a"), false);
  assert.equal(icoNorm(" 6947 "), "00006947");
  assert.equal(icoValid(icoNorm("6947")), true);
  assert.equal(icoNorm("4527 4649"), "45274649");
  assert.equal(icoNorm("CZ45274649"), "CZ45274649", "not digits — left as it is and refused by icoValid");
  assert.equal(icoValid(icoNorm("")), false);
  assert.equal(dicNorm(" cz 45274649 "), "CZ45274649");
  assert.equal(dicValid("CZ45274649"), true);
  assert.equal(dicValid("SK2020317068"), true);
  assert.equal(dicValid("45274649"), false, "no country code");
  assert.equal(dicValid("CZ"), false);
});

// ---------- the stand-in ARES ----------
const ARES = {
  "45274649": {
    ico: "45274649", obchodniJmeno: "ČEZ, a. s.", dic: "CZ45274649", datumVzniku: "1992-05-06",
    sidlo: { kodStatu: "CZ", nazevObce: "Praha", nazevUlice: "Duhová", cisloDomovni: 1444, cisloOrientacni: 2, psc: 14000, textovaAdresa: "Duhová 1444/2, Michle, 14000 Praha 4" },
    seznamRegistraci: { stavZdrojeVr: "AKTIVNI", stavZdrojeDph: "AKTIVNI" }
  },
  // synthetic: no ready text address (built from the parts), not a VAT payer, closed
  "12345679": {
    ico: "12345679", obchodniJmeno: "Zaniklá Instalace s.r.o.", datumZaniku: "2020-03-31",
    sidlo: { nazevObce: "Brno", nazevUlice: "Dlouhá", cisloDomovni: 12, cisloOrientacni: 5, cisloOrientacniPismeno: "a", psc: 60200 },
    seznamRegistraci: { stavZdrojeDph: "NEEXISTUJICI" }
  }
};
const DOWN = "00000027", BROKEN = "00000035", UNKNOWN = "00000019";
const seen = [];
let mock, srv, owner;

before(async () => {
  mock = createServer((req, res) => {
    seen.push({ path: req.url, accept: req.headers.accept });
    const ico = (req.url.match(/\/ekonomicke-subjekty\/(\d+)$/) || [])[1];
    if (ico === DOWN) { req.socket.destroy(); return; }
    if (ico === BROKEN) { res.writeHead(500, { "content-type": "text/html" }); res.end("<h1>Internal error</h1>"); return; }
    const d = ARES[ico];
    res.writeHead(d ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(d || { kod: "NENALEZENO", popis: "Ekonomický subjekt nenalezen." }));
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  srv = await startServer({ vars: { ARES_BASE_URL: `http://127.0.0.1:${mock.address().port}/rest` } });
  const r = await fetch(`${srv.base}/api/app/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Petro", phone: "+420 777 333 444", password: "heslo-firmy", setup_code: OWNER_CODE })
  });
  owner = r.headers.get("set-cookie").match(/vi_s=[^;]*/)[0];
});
after(async () => { await srv?.stop(); mock?.close(); });

async function app(method, path, body, cookie = owner) {
  const h = { cookie };
  if (body !== undefined) h["content-type"] = "application/json";
  const r = await fetch(`${srv.base}/api/app/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await r.arrayBuffer());
  let data = null;
  try { data = JSON.parse(text); } catch { /* HTML or CSV */ }
  return { status: r.status, data, text };
}
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, `${r.status} ${r.text.slice(0, 300)}`); return r.data; };
const YEAR = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date()).slice(0, 4);

// ---------- ARES ----------
test("ARES: name, seat, DIČ and VAT status of a firm by its IČO", async () => {
  const d = await ok(app("GET", "ares?ico=4527%204649"));
  assert.deepEqual(d, { ico: "45274649", name: "ČEZ, a. s.", address: "Duhová 1444/2, Michle, 14000 Praha 4", dic: "CZ45274649", vat: true, closed: null });
  assert.equal(seen.at(-1).path, "/rest/ekonomicke-subjekty/45274649");
  assert.equal(seen.at(-1).accept, "application/json");
});

test("ARES: a seat without a ready address is built from its parts; a closed firm says so", async () => {
  const d = await ok(app("GET", "ares?ico=12345679"));
  assert.equal(d.address, "Dlouhá 12/5a, 602 00 Brno");
  assert.equal(d.dic, null);
  assert.equal(d.vat, false);
  assert.equal(d.closed, "2020-03-31");
});

test("ARES: a wrong IČO is refused before asking; unknown, broken and silent answers give clear messages", async () => {
  const before = seen.length;
  let r = await app("GET", "ares?ico=45274648");
  assert.equal(r.status, 400);
  assert.match(r.data.error, /контрольна/);
  assert.equal((await app("GET", "ares?ico=")).status, 400);
  assert.equal((await app("GET", "ares?ico=12a45678")).status, 400);
  assert.equal(seen.length, before, "nothing was sent to ARES");
  r = await app("GET", `ares?ico=${UNKNOWN}`);
  assert.equal(r.status, 404);
  assert.match(r.data.error, new RegExp(`IČO ${UNKNOWN} в ARES немає`));
  r = await app("GET", `ares?ico=${BROKEN}`);
  assert.equal(r.status, 502);
  assert.match(r.data.error, /ARES зараз не відповідає/);
  r = await app("GET", `ares?ico=${DOWN}`);
  assert.equal(r.status, 502);
  assert.match(r.data.error, /ARES зараз не відповідає/);
  assert.equal((await app("GET", "ares?ico=45274649", undefined, "vi_s=nobody")).status, 401, "only for people signed in to the app");
});

// ---------- the client card ----------
let firm, person;
test("client: IČO and DIČ are checked, cleaned, searchable and in the change log", async () => {
  let r = await app("POST", "clients", { name: "ČEZ, a. s.", ico: "4527 4648" });
  assert.equal(r.status, 400, "a typo in the IČO");
  r = await app("POST", "clients", { name: "ČEZ, a. s.", ico: "45274649", dic: "45274649" });
  assert.equal(r.status, 400, "DIČ without the country code");
  firm = (await ok(app("POST", "clients", { name: "ČEZ, a. s.", ico: " 45274649 ", dic: "cz 45274649", address: "Duhová 1444/2, Michle, 14000 Praha 4", phone: "+420 211 111 111" }))).id;
  let c = await ok(app("GET", `clients/${firm}`));
  assert.equal(c.ico, "45274649");
  assert.equal(c.dic, "CZ45274649");
  assert.deepEqual((await ok(app("GET", "clients?q=4527"))).map((x) => x.id), [firm], "found by its IČO");

  assert.equal((await app("PATCH", `clients/${firm}`, { dic: "123" })).status, 400);
  assert.equal((await app("PATCH", `clients/${firm}`, { name: "  " })).status, 400, "the name cannot be emptied");
  await ok(app("PATCH", `clients/${firm}`, { ico: "", dic: "" }));
  c = await ok(app("GET", `clients/${firm}`));
  assert.equal(c.ico, null);
  assert.equal(c.dic, null);
  await ok(app("PATCH", `clients/${firm}`, { ico: "45274649", dic: "CZ45274649" }));
  const log = (await ok(app("GET", "audit"))).list.map((a) => a.text).join("\n");
  assert.match(log, /Змінив дані клієнта ČEZ, a\. s\.: IČO, DIČ/);

  person = (await ok(app("POST", "clients", { name: "Jana Nováková", phone: "+420 602 111 222", address: "Lipová 3, Praha 2" }))).id;
  assert.equal((await ok(app("GET", `clients/${person}`))).ico, null);
});

// ---------- documents ----------
async function invoiced(clientId, address) {
  const job = (await ok(app("POST", "jobs", { client_id: clientId, title: "Výměna bojleru", address }))).id;
  await ok(app("PATCH", `jobs/${job}`, { items: [{ kind: "work", name: "Montáž", name_cz: "Montáž ohřívače", unit: "шт", price: 5000, qty: 1 }] }));
  const t = (await ok(app("POST", `jobs/${job}/finish`))).public_token;
  return new TextDecoder().decode(await (await fetch(`${srv.base}/api/app/public/akt/${t}`)).arrayBuffer());
}

test("invoice: a firm has its IČO, DIČ and seat under Odběratel, the work place under Zakázka", async () => {
  const page = await invoiced(firm, "Na Příkopě 5, Praha 1");
  assert.match(page, /<h2>Odběratel<\/h2><b>ČEZ, a\. s\.<\/b><div>IČO: 45274649 · DIČ: CZ45274649<\/div><div>Duhová 1444\/2, Michle, 14000 Praha 4<\/div>/);
  assert.match(page, /<h2>Zakázka<\/h2><b>Výměna bojleru<\/b><div class="muted">Místo plnění: Na Příkopě 5, Praha 1<\/div>/);
});

test("invoice: a private person as before — where we worked, no IČO line", async () => {
  const page = await invoiced(person, "Lipová 3, Praha 2, 2. patro");
  assert.match(page, /<h2>Odběratel<\/h2><b>Jana Nováková<\/b><div>Lipová 3, Praha 2, 2\. patro<\/div>/);
  assert.ok(!page.includes("IČO: ") && !page.includes("Místo plnění"));
});

test("accountant export: IČO and DIČ columns; a firm's address is its seat", async () => {
  const lines = (await app("GET", `export?kind=invoices&period=${YEAR}`)).text.trim().split("\r\n");
  assert.match(lines[0], /^"Číslo faktury";"Datum vystavení";"Datum splatnosti";"Datum úhrady";"Způsob úhrady";"Odběratel";"IČO";"DIČ";"Telefon";"E-mail";"Adresa";"Zakázka"/);
  assert.ok(lines.some((l) => l.includes('"ČEZ, a. s.";"45274649";"CZ45274649";"+420 211 111 111";"";"Duhová 1444/2, Michle, 14000 Praha 4";"Výměna bojleru"')));
  assert.ok(lines.some((l) => l.includes('"Jana Nováková";"";"";"+420 602 111 222";"";"Lipová 3, Praha 2, 2. patro"')));
});
