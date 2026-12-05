// Checks of the built website (_site) and of the data the pages are made from.
// Run: npm test (builds the site first). No server needed for this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import t from "../src/_data/t.js";
import { loadArticles } from "../lib/porady.js";

const SITE = "_site";
const ORIGIN = JSON.parse(readFileSync("src/_data/site.json", "utf8")).url;
const sluzby = JSON.parse(readFileSync("src/_data/sluzby.json", "utf8"));
const LANGS = Object.keys(t); // cz, ua, en

// ---------- helpers ----------
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
// "/sluzby/x/" -> "_site/sluzby/x/index.html"; null when nothing is there
function fileFor(urlPath) {
  const p = decodeURI(urlPath.split(/[?#]/)[0]);
  const candidates = p.endsWith("/") ? [join(SITE, p, "index.html")] : [join(SITE, p), join(SITE, p, "index.html")];
  return candidates.find((f) => existsSync(f) && statSync(f).isFile()) || null;
}
const urlOf = (file) => "/" + relative(SITE, file).replace(/\\/g, "/").replace(/(^|\/)index\.html$/, "$1");
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i")) || [])[1];
const tags = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, "gi")) || [];
const metaContent = (html, key, val) => attr(tags(html, "meta").find((m) => attr(m, key) === val) || "", "content");
const stripScripts = (html) => html.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<style\b[\s\S]*?<\/style>/gi, "");
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const langOfUrl = (u) => (u.startsWith("/uk/") ? "ua" : u.startsWith("/en/") ? "en" : "cz");

assert.ok(existsSync(join(SITE, "index.html")), "No built site in _site — run `npm run build` first");

const pages = walk(SITE)
  .filter((f) => f.endsWith(".html") && !f.startsWith(join(SITE, "app")))
  .map((file) => {
    const html = readFileSync(file, "utf8");
    return { file, url: urlOf(file), html, noindex: /<meta name="robots" content="noindex/.test(html) };
  });
const byUrl = new Map(pages.map((p) => [p.url, p]));
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

// ---------- data the pages are built from ----------
test("services: every service is complete in all three languages", () => {
  const slugs = new Set();
  for (const s of sluzby) {
    assert.match(s.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, `bad slug "${s.slug}"`);
    assert.ok(!slugs.has(s.slug), `duplicate slug ${s.slug}`);
    slugs.add(s.slug);
    for (const l of LANGS) {
      for (const f of ["nazev", "popis", "text"]) {
        assert.ok(String(s[`${f}_${l}`] || "").trim(), `${s.slug}: empty ${f}_${l}`);
      }
      assert.ok(Array.isArray(s[`body_${l}`]) && s[`body_${l}`].length > 0, `${s.slug}: empty body_${l}`);
    }
  }
});

test("interface texts: all languages have the same keys", () => {
  const keys = (o) => Object.keys(o).sort();
  for (const l of LANGS) {
    assert.deepEqual(keys(t[l]), keys(t.cz), `t.${l} keys differ from t.cz`);
    for (const k of keys(t.cz)) {
      assert.equal(typeof t[l][k], typeof t.cz[k], `t.${l}.${k} has a different type`);
      if (Array.isArray(t.cz[k])) assert.equal(t[l][k].length, t.cz[k].length, `t.${l}.${k} has a different length`);
    }
  }
});

test("data files are valid JSON", () => {
  for (const f of readdirSync("src/_data").filter((n) => n.endsWith(".json"))) {
    assert.doesNotThrow(() => JSON.parse(readFileSync(join("src/_data", f), "utf8")), `src/_data/${f}`);
  }
});

test("scripts of the site and the app have no syntax errors", () => {
  for (const f of ["src/assets/main.js", "src/app/app.js", "src/app/norms.js", "src/app/calc.js", "src/app/sw.js"]) {
    execFileSync(process.execPath, ["--check", f]);
  }
  JSON.parse(readFileSync("src/app/manifest.webmanifest", "utf8"));
});

// ---------- built pages ----------
test("every expected page was built", () => {
  const expected = ["/", "/uk/", "/en/", "/ochrana-osobnich-udaju/", "/reklamacni-rad/", "/poradna/"];
  for (const s of sluzby) for (const l of LANGS) expected.push(`${t[l].servicesPath}${s.slug}/`);
  for (const a of loadArticles()) for (const l of a.langs) expected.push(a.alt[l]);
  for (const u of expected) assert.ok(byUrl.has(u), `missing page ${u}`);
  for (const f of ["404.html", "uk/404.html", "en/404.html", "sitemap.xml", "robots.txt", "_headers", "app/index.html"]) {
    assert.ok(existsSync(join(SITE, f)), `missing ${f}`);
  }
});

test("every page has language, title, description and no template leftovers", () => {
  for (const p of pages) {
    const l = langOfUrl(p.url);
    assert.equal(attr(tags(p.html, "html")[0], "lang"), t[l].htmlLang, `${p.url}: wrong <html lang>`);
    const title = (p.html.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
    assert.ok(title.trim().length > 5, `${p.url}: empty <title>`);
    assert.ok((metaContent(p.html, "name", "description") || "").trim().length > 20, `${p.url}: empty meta description`);
    const visible = stripScripts(p.html);
    for (const bad of ["undefined", "[object Object]", "NaN", "{{", "}}", "{%", "%}", "[DOPLNIT]"]) {
      assert.ok(!visible.includes(bad), `${p.url}: contains "${bad}"`);
    }
  }
});

test("each page uses unique ids and every image has alt text", () => {
  for (const p of pages) {
    const seen = new Set();
    for (const [, id] of p.html.matchAll(/\sid="([^"]+)"/g)) {
      assert.ok(!seen.has(id), `${p.url}: id "${id}" used twice`);
      seen.add(id);
    }
    for (const img of tags(p.html, "img")) assert.notEqual(attr(img, "alt"), undefined, `${p.url}: <img> without alt: ${img}`);
  }
});

test("canonical and language alternates point to real pages", () => {
  for (const p of pages.filter((x) => !x.noindex)) {
    const links = tags(p.html, "link");
    const canonical = links.filter((x) => attr(x, "rel") === "canonical").map((x) => attr(x, "href"));
    assert.deepEqual(canonical, [ORIGIN + p.url], `${p.url}: canonical`);
    const alts = links.filter((x) => attr(x, "rel") === "alternate" && attr(x, "hreflang"));
    const codes = alts.map((x) => attr(x, "hreflang"));
    assert.ok(codes.includes("x-default"), `${p.url}: no x-default`);
    assert.ok(codes.includes(t[langOfUrl(p.url)].hreflang), `${p.url}: no hreflang for its own language`);
    assert.equal(new Set(codes).size, codes.length, `${p.url}: duplicate hreflang`);
    for (const a of alts) {
      const href = attr(a, "href");
      assert.ok(href.startsWith(ORIGIN + "/"), `${p.url}: hreflang to another site ${href}`);
      const target = byUrl.get(href.slice(ORIGIN.length));
      assert.ok(target && !target.noindex, `${p.url}: hreflang ${attr(a, "hreflang")} -> missing page ${href}`);
    }
  }
});

test("pages that must not be in Google say noindex, the rest do not", () => {
  const mustHide = ["/404.html", "/uk/404.html", "/en/404.html"];
  for (const u of mustHide) assert.ok(byUrl.get(u)?.noindex, `${u} should be noindex`);
  for (const u of ["/", "/uk/", "/en/", "/sluzby/havarie-vody/"]) assert.ok(!byUrl.get(u).noindex, `${u} must be indexable`);
  assert.match(readFileSync(join(SITE, "app/index.html"), "utf8"), /noindex/, "/app/ should be noindex");
});

test("structured data (JSON-LD) is valid JSON with a business record", () => {
  for (const p of pages) {
    const blocks = [...p.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (const b of blocks) assert.doesNotThrow(() => JSON.parse(b), `${p.url}: broken JSON-LD`);
    if (!p.noindex) {
      const types = blocks.flatMap((b) => [].concat(JSON.parse(b))).flatMap((o) => [o["@type"], ...(o["@graph"] || []).map((g) => g["@type"])]).flat();
      assert.ok(types.some((x) => /Plumber|LocalBusiness/.test(String(x))), `${p.url}: no business in JSON-LD`);
    }
  }
});

test("internal links and files exist, including #anchors", () => {
  const broken = [];
  for (const p of pages) {
    const own = ids(p.html);
    const refs = [...p.html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => decode(m[1]));
    for (const ref of refs) {
      if (/^(https?:|mailto:|tel:|viber:|whatsapp:|data:|javascript:|\/\/)/.test(ref)) {
        if (ref.startsWith(ORIGIN + "/")) {
          if (!fileFor(ref.slice(ORIGIN.length))) broken.push(`${p.url} -> ${ref}`);
        }
        continue;
      }
      if (ref.startsWith("#")) {
        if (ref.length > 1 && !own.has(decodeURIComponent(ref.slice(1)))) broken.push(`${p.url} -> ${ref} (no such id)`);
        continue;
      }
      const abs = new URL(ref, ORIGIN + p.url);
      if (abs.origin !== ORIGIN) continue;
      const file = fileFor(abs.pathname);
      if (!file) { broken.push(`${p.url} -> ${ref}`); continue; }
      if (abs.hash.length > 1 && file.endsWith(".html")) {
        const targetIds = ids(readFileSync(file, "utf8"));
        if (!targetIds.has(decodeURIComponent(abs.hash.slice(1)))) broken.push(`${p.url} -> ${ref} (no such id)`);
      }
    }
  }
  assert.deepEqual(broken, [], "broken links:\n" + broken.join("\n"));
});

test("stylesheets reference existing fonts and images", () => {
  const css = readFileSync(join(SITE, "assets/style.css"), "utf8") + readFileSync(join(SITE, "app/app.css"), "utf8");
  for (const [, u] of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    if (u.startsWith("data:") || u.startsWith("#")) continue;
    assert.ok(fileFor(new URL(u, ORIGIN + "/assets/").pathname), `CSS refers to missing ${u}`);
  }
});

test("sitemap lists exactly the indexable pages", () => {
  const xml = readFileSync(join(SITE, "sitemap.xml"), "utf8");
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\s*<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(locs).size, locs.length, "sitemap has duplicates");
  for (const loc of locs) {
    assert.ok(loc.startsWith(ORIGIN + "/"), `sitemap: foreign URL ${loc}`);
    const page = byUrl.get(loc.slice(ORIGIN.length));
    assert.ok(page, `sitemap: ${loc} has no page`);
    assert.ok(!page.noindex, `sitemap: ${loc} is noindex`);
  }
  const indexable = pages.filter((p) => !p.noindex && !p.url.endsWith("404.html")).map((p) => ORIGIN + p.url).sort();
  assert.deepEqual([...locs].sort(), indexable, "sitemap and indexable pages differ");
});

test("robots.txt points to the sitemap and hides the app and the API", () => {
  const robots = readFileSync(join(SITE, "robots.txt"), "utf8");
  assert.match(robots, new RegExp(`Sitemap: ${ORIGIN}/sitemap.xml`));
  assert.match(robots, /Disallow: \/app\//);
  assert.match(robots, /Disallow: \/api\//);
});

test("the app's offline files all exist", () => {
  const sw = readFileSync(join(SITE, "app/sw.js"), "utf8");
  const files = JSON.parse(sw.match(/var FILES = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));
  for (const f of files) assert.ok(fileFor(f), `sw.js caches missing ${f}`);
  const manifest = JSON.parse(readFileSync(join(SITE, "app/manifest.webmanifest"), "utf8"));
  for (const icon of manifest.icons) assert.ok(fileFor(new URL(icon.src, ORIGIN + "/app/").pathname), `manifest icon ${icon.src}`);
});
