// Pages of the «Poradna» (tips) section: one per article per available language.
import { loadArticles } from "../../lib/porady.js";

export default function () {
  const pages = [];
  for (const a of loadArticles()) for (const lang of a.langs) pages.push({ lang, a, url: a.alt[lang] });
  return pages;
}
