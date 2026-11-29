import t from "./_data/t.js";
import poradyLangs from "./_data/poradyLangs.js";

// «Poradna» list page, one per language that has articles (see _data/poradyLangs.js)
const lists = Object.fromEntries(poradyLangs().map((x) => [x.lang, x.url]));

export default {
  eleventyComputed: {
    lang: (d) => d.pl?.lang,
    alt: (d) => d.pl?.alt,
    hreflang: () => lists,
    pageTitle: (d) => (t[d.pl?.lang] ? `${t[d.pl.lang].tipsH} ${t[d.pl.lang].inCity} – Váš Instalatér` : ""),
    pageDesc: (d) => t[d.pl?.lang]?.tipsLead || ""
  }
};
