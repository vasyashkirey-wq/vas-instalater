import t from "./_data/t.js";
import poradyLangs from "./_data/poradyLangs.js";

// One page per article per language (see _data/poradyPages.js)
const pick = (a, key, lang) => (a && a[`${key}_${lang}`]) || "";
const withList = new Set(poradyLangs().map((x) => x.lang));

export default {
  eleventyComputed: {
    lang: (d) => d.pp?.lang,
    art: (d) => d.pp?.a,
    hreflang: (d) => d.pp?.a?.alt,
    // Language switch: other translations of the article, else that language's tips list or home page
    alt: (d) => Object.fromEntries(Object.keys(t).map((l) => [l, (d.pp?.a?.alt || {})[l] || (withList.has(l) ? t[l].tipsPath : t[l].url)])),
    pageTitle: (d) => `${pick(d.pp?.a, "nazev", d.pp?.lang)} – Váš Instalatér`,
    pageDesc: (d) => pick(d.pp?.a, "perex", d.pp?.lang)
  }
};
