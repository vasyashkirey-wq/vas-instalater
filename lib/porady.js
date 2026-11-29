// «Poradna» (tips) articles from src/_data/porady.json, shared by the data files and templates.
// An article gets a page only in the languages where it has a title and a text,
// so a Ukrainian or English visitor never lands on an untranslated article.
import { readFileSync } from "node:fs";
import t from "../src/_data/t.js";

const filled = (v) => typeof v === "string" && v.trim() !== "";

export function loadArticles() {
  let list = [];
  try { list = JSON.parse(readFileSync("src/_data/porady.json", "utf8")); } catch { /* no articles yet */ }
  return (Array.isArray(list) ? list : [])
    .filter((a) => filled(a?.slug) && filled(a?.nazev_cz) && filled(a?.text_cz))
    .map((a) => {
      const langs = Object.keys(t).filter((l) => filled(a[`nazev_${l}`]) && filled(a[`text_${l}`]));
      const alt = Object.fromEntries(langs.map((l) => [l, `${t[l].tipsPath}${a.slug}/`]));
      return { ...a, langs, alt };
    })
    .sort((x, y) => String(y.datum || "").localeCompare(String(x.datum || "")));
}
