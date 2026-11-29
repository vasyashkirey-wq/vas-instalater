// Schema.org structured data (JSON-LD) for Google and other search engines.
// Everything is built from the CMS data, so it stays in sync with the visible page.

// "Po–So 7:00–20:00" -> [{ dayOfWeek: [...Monday…Saturday], opens: "07:00", closes: "20:00" }]
// Understands day ranges and single days, separated by commas or semicolons:
// "Po–Pá 7:00–18:00, So 8–12". Anything it can't read returns [] so no wrong hours
// are ever published.
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_KEYS = ["po", "ut", "st", "ct", "pa", "so", "ne"];
const dayIndex = (s) => DAY_KEYS.indexOf(s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase());
const hhmm = (h, m) => `${String(h).padStart(2, "0")}:${m || "00"}`;

export function openingHours(text) {
  const segments = String(text || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const re = /^(\p{L}{2})\.?(?:\s*[–—-]\s*(\p{L}{2})\.?)?\s+(\d{1,2})(?:[:.](\d{2}))?\s*[–—-]\s*(\d{1,2})(?:[:.](\d{2}))?$/u;
  const specs = [];
  for (const seg of segments) {
    const m = seg.match(re);
    if (!m) return [];
    const from = dayIndex(m[1]);
    const to = m[2] ? dayIndex(m[2]) : from;
    const [oh, ch] = [Number(m[3]), Number(m[5])];
    if (from < 0 || to < from || oh > 24 || ch > 24) return [];
    specs.push({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: DAYS.slice(from, to + 1),
      opens: hhmm(oh, m[4]),
      closes: ch === 24 ? "23:59" : hhmm(ch, m[6]) // schema.org writes "open until midnight" as 23:59
    });
  }
  return specs;
}

const isUrl = (v) => /^https?:\/\/\S+$/i.test(String(v || "").trim());

// The business itself: shown on every page.
export function business({ k, site, phones }) {
  const url = site.url;
  const languages = ["cs", "uk", "ru", ...(k.mluvim_anglicky ? ["en"] : [])];
  const hours = openingHours(k.hodiny_cz);
  const profiles = (Array.isArray(k.profily) ? k.profily : []).map((v) => String(v).trim()).filter(isUrl);
  return {
    "@context": "https://schema.org",
    "@type": "Plumber",
    "@id": `${url}/#firma`,
    name: "Váš Instalatér",
    url: `${url}/`,
    ...(phones[0] && { telephone: `+${phones[0].digits}` }),
    ...(k.email && { email: k.email }),
    image: `${url}/og-image.png`,
    logo: `${url}/assets/logo.svg`,
    address: { "@type": "PostalAddress", addressLocality: "Praha", addressCountry: "CZ" },
    areaServed: ["Praha", "Středočeský kraj"],
    ...(hours.length && { openingHoursSpecification: hours }),
    contactPoint: phones.map((p) => ({
      "@type": "ContactPoint",
      telephone: `+${p.digits}`,
      contactType: "customer service",
      ...(p.label && { name: p.label }),
      availableLanguage: languages
    })),
    ...(profiles.length && { sameAs: profiles })
  };
}

// One service page.
export function service({ svc, lang, site }) {
  const pick = (key) => svc[`${key}_${lang}`] || svc[`${key}_cz`] || "";
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: pick("nazev"),
    description: pick("popis"),
    areaServed: "Praha",
    provider: { "@id": `${site.url}/#firma` }
  };
}

// Breadcrumbs on a service page: Home -> Service.
export function breadcrumbs({ svc, lang, site, tx }) {
  const name = svc[`nazev_${lang}`] || svc.nazev_cz || "";
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: tx.homeCrumb, item: `${site.url}${tx.url}` },
      { "@type": "ListItem", position: 2, name, item: `${site.url}${tx.servicesPath}${svc.slug}/` }
    ]
  };
}

// FAQ on the home page of each language (the same questions on service pages
// are not marked up again, as Google asks to mark up only one instance).
export function faqPage({ faq, lang }) {
  const pick = (f, key) => String(f[`${key}_${lang}`] || f[`${key}_cz`] || "").trim();
  const items = (faq || [])
    .map((f) => ({ q: pick(f, "otazka"), a: pick(f, "odpoved") }))
    .filter((f) => f.q && f.a);
  if (!items.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a }
    }))
  };
}

// Safe to drop into <script type="application/ld+json">: "<" can't close the tag.
export const toJsonLd = (obj) => JSON.stringify(obj, null, 2).replace(/</g, "\\u003c");

// One «Poradna» article (BlogPosting), written by the owner, published by the business.
export function article({ art, lang, site, k, url }) {
  const pick = (key) => String(art[`${key}_${lang}`] || "").trim();
  const htmlLang = { cz: "cs", ua: "uk", en: "en" }[lang] || lang;
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: pick("nazev"),
    ...(pick("perex") && { description: pick("perex") }),
    ...(art.datum && { datePublished: String(art.datum).slice(0, 10) }),
    ...(art.upraveno && { dateModified: String(art.upraveno).slice(0, 10) }),
    inLanguage: htmlLang,
    mainEntityOfPage: `${site.url}${url}`,
    image: art.obrazek ? `${site.url}${art.obrazek}` : `${site.url}/og-image.png`,
    ...(k.jmeno_prijmeni && { author: { "@type": "Person", name: k.jmeno_prijmeni } }),
    publisher: { "@id": `${site.url}/#firma` }
  };
}

// Breadcrumbs on an article: Home -> Poradna -> Article.
export function tipsBreadcrumbs({ art, lang, site, tx }) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: tx.homeCrumb, item: `${site.url}${tx.url}` },
      { "@type": "ListItem", position: 2, name: tx.tipsCrumb, item: `${site.url}${tx.tipsPath}` },
      { "@type": "ListItem", position: 3, name: art[`nazev_${lang}`] || art.nazev_cz, item: `${site.url}${tx.tipsPath}${art.slug}/` }
    ]
  };
}
