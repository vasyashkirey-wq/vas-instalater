// Languages that have at least one article: only these get a «Poradna» list page,
// a menu item and a home-page block.
import t from "./t.js";
import { loadArticles } from "../../lib/porady.js";

export default function () {
  const articles = loadArticles();
  const langs = Object.keys(t).filter((l) => articles.some((a) => a.langs.includes(l)));
  // On the list page the language switch points to the other lists when they exist, else to that home page
  const alt = Object.fromEntries(Object.keys(t).map((l) => [l, langs.includes(l) ? t[l].tipsPath : t[l].url]));
  return langs.map((lang) => ({ lang, url: t[lang].tipsPath, alt }));
}
