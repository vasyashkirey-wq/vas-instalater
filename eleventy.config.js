import { eleventyImageTransformPlugin } from "@11ty/eleventy-img";
import * as schema from "./lib/schema.js";
import markdownIt from "markdown-it";

export default function (eleventyConfig) {
  // Static files copied as-is
  ["src/assets", "src/app", "src/favicon.svg", "src/apple-touch-icon.png", "src/og-image.png", "src/robots.txt", "src/_headers"]
    .forEach((p) => eleventyConfig.addPassthroughCopy(p));

  // Photos uploaded through the CMS (src/uploads) are resized and converted
  // to WebP + JPEG automatically on every build. Logos are skipped (eleventy:ignore).
  eleventyConfig.addPlugin(eleventyImageTransformPlugin, {
    formats: ["webp", "jpeg"],
    widths: [400, 800, 1400],
    urlPath: "/img/",
    outputDir: "_site/img/",
    htmlOptions: {
      imgAttributes: { loading: "lazy", decoding: "async" }
    },
    sharpJpegOptions: { quality: 78, mozjpeg: true },
    sharpWebpOptions: { quality: 75 }
  });

  // Phone number -> international digits for tel: / wa.me / viber links.
  // "+420 777 123 456" -> "420777123456"; "00420 …" works too, and a bare
  // 9-digit Czech number ("777 123 456") gets the 420 prefix.
  const intlDigits = (v) => {
    let d = String(v || "").replace(/\D/g, "");
    if (d.startsWith("00")) d = d.slice(2);
    if (d.length === 9) d = "420" + d;
    return d;
  };
  eleventyConfig.addFilter("digits", intlDigits);

  // Main and optional second phone -> [{ num, digits, label, ev }].
  // Captions are shown only when both numbers are filled in.
  // ev is the Umami event prefix: "tel" for the main number, "tel2" for the second.
  eleventyConfig.addFilter("phones", (k, lang) => {
    const list = [["telefon", "telefon_popis", "tel"], ["telefon2", "telefon2_popis", "tel2"]]
      .map(([field, caption, ev]) => ({
        num: String(k?.[field] ?? "").trim(),
        label: String(k?.[`${caption}_${lang}`] || k?.[`${caption}_cz`] || "").trim(),
        ev
      }))
      .filter((p) => p.num);
    return list.map((p) => ({ ...p, digits: intlDigits(p.num), label: list.length > 1 ? p.label : "" }));
  });

  // Number for WhatsApp / Viber links: the main one, unless the CMS switch
  // "WhatsApp (Viber) на другому номері" is on and a second number is filled in.
  eleventyConfig.addFilter("messenger", (k, app) => {
    const second = String(k?.telefon2 ?? "").trim();
    return intlDigits(second && k?.[`telefon2_${app}`] ? second : k?.telefon);
  });

  // Structured data for search engines (see lib/schema.js)
  eleventyConfig.addFilter("jsonld", schema.toJsonLd);
  eleventyConfig.addFilter("schemaBusiness", (k, site, phones) => schema.business({ k, site, phones }));
  eleventyConfig.addFilter("schemaService", (svc, lang, site) => schema.service({ svc, lang, site }));
  eleventyConfig.addFilter("schemaBreadcrumbs", (svc, lang, site, tx) => schema.breadcrumbs({ svc, lang, site, tx }));
  eleventyConfig.addFilter("schemaFaq", (faq, lang) => schema.faqPage({ faq, lang }));
  eleventyConfig.addFilter("schemaArticle", (art, lang, site, k, url) => schema.article({ art, lang, site, k, url }));
  eleventyConfig.addFilter("schemaTipsBreadcrumbs", (art, lang, site, tx) => schema.tipsBreadcrumbs({ art, lang, site, tx }));

  // «Poradna» articles: the CMS rich-text editor saves Markdown; HTML is accepted too.
  // Headings start at <h2> because the article title is the page's <h1>.
  const md = markdownIt({ html: true, linkify: true, typographer: false });
  eleventyConfig.addFilter("md", (txt) => {
    const html = md.render(String(txt || ""));
    return html.replace(/<(\/?)h1(\s|>)/g, "<$1h2$2");
  });

  // Is there an item for this language in a list like poradyLangs?
  eleventyConfig.addFilter("langIn", (list, lang) => Array.isArray(list) && list.some((x) => x.lang === lang));

  // "2026-11-29" -> "29. listopadu 2026" / "29 листопада 2026 р." / "29 November 2026"
  eleventyConfig.addFilter("datum", (v, locale) => {
    const d = new Date(String(v || "").slice(0, 10) + "T12:00:00Z");
    return isNaN(d) ? "" : new Intl.DateTimeFormat(locale || "cs-CZ", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
  });

  // Articles available in a language, newest first (for the list page and the home page)
  eleventyConfig.addFilter("tipsFor", (pages, lang, limit, skipSlug) => (pages || [])
    .filter((p) => p.lang === lang && p.a.slug !== skipSlug).map((p) => p.a).slice(0, limit || undefined));

  // ["Praha 5", "", "Google"] -> "Praha 5 · Google"
  eleventyConfig.addFilter("parts", (list) => (list || []).filter((x) => x !== undefined && x !== null && String(x).trim() !== "").join(" · "));

  // "2026-11-29T10:00" -> "2026-11-29" (for <time datetime>)
  eleventyConfig.addFilter("isoDay", (v) => String(v || "").slice(0, 10));

  // Service by its slug (for the "related service" box on an article)
  eleventyConfig.addFilter("bySlug", (list, slug) => (list || []).find((x) => slug && x.slug === slug));

  // Price display: "590" -> "od 590 Kč"; empty -> "na dotaz"; free text shown as written
  eleventyConfig.addFilter("price", (val, od, t) => {
    const v = String(val ?? "").trim();
    if (!v) return t.onRequest;
    if (!/^\d[\d\s]*$/.test(v)) return v;
    const n = Number(v.replace(/\s/g, "")).toLocaleString("cs-CZ") + " " + t.currency;
    return od ? `${t.from} ${n}` : n;
  });

  // Field "x_cz" / "x_ua" / "x_en" picked by language, falling back to Czech
  eleventyConfig.addFilter("loc", (obj, key, lang) => obj?.[`${key}_${lang}`] || obj?.[`${key}_cz`] || "");

  // Text with blank lines -> list of paragraphs
  eleventyConfig.addFilter("paras", (txt) => String(txt || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean));

  return {
    dir: { input: "src", output: "_site", includes: "_includes", data: "_data" },
    templateFormats: ["njk"],
    htmlTemplateEngine: "njk"
  };
}
