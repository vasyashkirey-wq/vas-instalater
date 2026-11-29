import { eleventyImageTransformPlugin } from "@11ty/eleventy-img";
import * as schema from "./lib/schema.js";

export default function (eleventyConfig) {
  // Static files copied as-is
  ["src/assets", "src/favicon.svg", "src/apple-touch-icon.png", "src/og-image.png", "src/robots.txt", "src/_headers"]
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
