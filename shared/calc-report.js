// «Technická zpráva – výpočet»: the calculator's results as a Czech document for the client and the designer.
// The app builds the content (sections, tables, schematic); the server checks every field here, stores the
// snapshot and renders it. Everything is escaped; the schematic is only ever an <img> of an SVG data URL,
// so nothing in it can run.
import { esc, czDate, czDateTime, brandOf, firmBlock, BASE_CSS } from "./public-act.js";

const text = (v, max) => (v == null ? "" : String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max));
const list = (v, n, max) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => text(x, max)).filter(Boolean);
const SVG_RE = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/;
// D1 keeps a row up to 2 MB: the calculation data (≤ 300 kB) + this snapshot with up to 8 drawings
export const REPORT_MAX = 1400000;

function cleanTable(t) {
  if (!t || typeof t !== "object") return null;
  const head = list(t.head, 12, 60);
  const rows = (Array.isArray(t.rows) ? t.rows : []).slice(0, 250)
    .map((r) => (Array.isArray(r) ? r : []).slice(0, 12).map((c) => text(c, 160)))
    .filter((r) => r.some(Boolean));
  if (!rows.length) return null;
  const foot = (Array.isArray(t.foot) ? t.foot : []).slice(0, 12).map((c) => text(c, 160));
  const num = (Array.isArray(t.num) ? t.num : []).slice(0, 12).map(Boolean);
  return { caption: text(t.caption, 160), head, rows, foot: foot.some(Boolean) ? foot : [], num };
}

function cleanSection(s) {
  if (!s || typeof s !== "object") return null;
  const out = {
    h: text(s.h, 120),
    p: list(s.p, 14, 900),
    kv: (Array.isArray(s.kv) ? s.kv : []).slice(0, 50)
      .map((x) => (Array.isArray(x) ? [text(x[0], 140), text(x[1], 240)] : null))
      .filter((x) => x && (x[0] || x[1])),
    tables: (Array.isArray(s.tables) ? s.tables : []).slice(0, 6).map(cleanTable).filter(Boolean),
    warn: list(s.warn, 12, 500)
  };
  return out.h && (out.p.length || out.kv.length || out.tables.length || out.warn.length) ? out : null;
}

// What the app sent → what is stored. Throws a readable (Ukrainian) error for the app.
export function cleanReport(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error("Документ порожній");
  // drawings: floor plans per storey, the axonometry, or the older schematic — each an SVG shown as <img>
  const images = (Array.isArray(r.images) ? r.images : []).slice(0, 8)
    .filter((x) => x && typeof x.svg === "string" && SVG_RE.test(x.svg) && x.svg.length < 400000)
    .map((x) => ({ svg: x.svg, caption: text(x.caption, 240), title: text(x.title, 160) }));
  const out = {
    title: text(r.title, 140) || "Technická zpráva – výpočet",
    subject: text(r.subject, 240),
    object: { name: text(r.object && r.object.name, 140), address: text(r.object && r.object.address, 240) },
    author: text(r.author, 120),
    cert: text(r.cert, 200),
    scope: list(r.scope, 20, 160),
    basis: list(r.basis, 24, 400),
    sections: (Array.isArray(r.sections) ? r.sections : []).slice(0, 20).map(cleanSection).filter(Boolean),
    norms: list(r.norms, 40, 240),
    images
  };
  if (!out.sections.length) throw new Error("У документі немає жодного розділу з даними");
  return out;
}

function table(t) {
  const al = (i) => (t.num[i] ? ' class="r"' : "");
  return `<div class="tw">${t.caption ? `<div class="cap">${esc(t.caption)}</div>` : ""}<table>
${t.head.length ? `<thead><tr>${t.head.map((h, i) => `<th${al(i)}>${esc(h)}</th>`).join("")}</tr></thead>` : ""}
<tbody>${t.rows.map((r) => `<tr>${r.map((c, i) => `<td${al(i)}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody>
${t.foot.length ? `<tfoot><tr>${t.foot.map((c, i) => `<td${al(i)}>${esc(c)}</td>`).join("")}</tr></tfoot>` : ""}
</table></div>`;
}

function section(s, i) {
  return `<section class="card sec"><h2>${i + 1}. ${esc(s.h)}</h2>
${s.p.map((p) => `<p>${esc(p)}</p>`).join("")}
${s.kv.length ? `<dl>${s.kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
${s.tables.map(table).join("")}
${s.warn.length ? `<div class="warn">${s.warn.map((w) => `<div>${esc(w)}</div>`).join("")}</div>` : ""}
</section>`;
}

export function renderCalcReport({ calc, report: r, settings: s, drawingsHref = "" }) {
  const brand = brandOf(s);
  const number = `TZ-${calc.id}${r.rev > 1 ? `/${r.rev}` : ""}`;
  const firm = s.firm || "Váš Instalatér";
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(r.title)} ${esc(number)} — ${esc(firm)}</title>
<style>
${BASE_CSS(brand)}
p{margin:0 0 10px}
dl{display:grid;grid-template-columns:minmax(150px,40%) 1fr;gap:5px 16px;margin:0 0 12px}
dt{color:#5B6470}dd{margin:0;font-weight:600;overflow-wrap:anywhere}
@media (max-width:560px){dl{grid-template-columns:1fr;gap:0}dt{margin-top:8px;font-size:14px}dt:first-child{margin-top:0}}
.tw{overflow-x:auto;margin:6px 0 12px}
.cap{font-weight:700;margin:0 0 4px}
tfoot td{font-weight:800;border-top:2px solid #15202B;border-bottom:0}
td,th{font-size:14px}
.warn{background:#FFF7ED;border:1px solid #FDBA74;border-radius:12px;padding:10px 14px;margin-top:8px}
.warn div+div{margin-top:4px}
.doc{text-align:right}
.doc b{display:block;font-size:19px;line-height:1.25;margin-bottom:4px}
ul{margin:0;padding-left:20px}li{margin:2px 0}
.scheme img{width:100%;height:auto;border:1px solid #EEF0EC;border-radius:10px;background:#fff}
.legal{font-size:13px;color:#3F4852}
@media print{.sec,.scheme{break-inside:avoid-page}.tw{overflow:visible}td,th{font-size:12px;padding:5px 4px}body{font-size:13px}}
</style></head>
<body><main>
<section class="card head">${firmBlock(s)}
  <div class="doc"><b>${esc(r.title)}</b><div class="muted">Číslo dokumentu: ${esc(number)}</div><div class="muted">Datum: ${czDate(calc.report_at)}</div></div>
</section>
<section class="card grid">
  <div><h2>Objednatel</h2><b>${esc(r.object.name || "—")}</b>${r.object.address ? `<div>${esc(r.object.address)}</div>` : ""}</div>
  <div><h2>Předmět</h2><div>${esc(r.subject || "Výpočet vnitřních instalací")}</div></div>
</section>
${r.scope.length || r.basis.length ? `<section class="card grid">
  ${r.scope.length ? `<div><h2>Rozsah výpočtu</h2><ul>${r.scope.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
  ${r.basis.length ? `<div><h2>Podklady a předpoklady</h2><ul>${r.basis.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
</section>` : ""}
${r.sections.map(section).join("\n")}
${r.images.map((x) => { const h = x.title || `Schéma${x.caption ? ` – ${x.caption}` : ""}`; return `<section class="card scheme"><h2>${esc(h)}</h2><img src="${x.svg}" alt="${esc(h)}"></section>`; }).join("\n")}
${r.norms.length ? `<section class="card"><h2>Použité normy a předpisy</h2><ul>${r.norms.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : ""}
<section class="card legal"><h2>Upozornění</h2>
  <p>Tento dokument je technický výpočet zpracovaný instalatérskou firmou jako podklad pro nabídku, montáž a pro projektanta. Výsledky vycházejí ze zjednodušených metod uvedených norem a z údajů zjištěných na místě nebo sdělených objednatelem.</p>
  <p>Dokument nenahrazuje projektovou dokumentaci zpracovanou autorizovanou osobou podle zákona č. 360/1992 Sb. (ČKAIT) ani průkaz energetické náročnosti budovy. Pro stavební řízení nebo žádost o dotaci je potřeba dokumentace od autorizovaného projektanta.</p>
  <p style="margin:0">Odhad spotřeby a nákladů je orientační: skutečné hodnoty závisí na počasí, provozu domácnosti a cenách energií.</p>
</section>
<section class="card grid">
  <div class="sign"><h2>Zpracoval</h2><div style="height:56px;border-bottom:1px solid #15202B;max-width:260px"></div><div><b>${esc(r.author || s.owner_name || "")}</b></div><div class="muted">${esc(r.cert || s.tech_cert || "")}</div><div class="muted">${esc(firm)}${s.ico ? ` · IČO ${esc(s.ico)}` : ""}</div></div>
  <div><h2>Vydáno</h2><div>${czDateTime(calc.report_at)}</div><div class="muted">Revize ${r.rev || 1}</div></div>
</section>
<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button>${r.images.length ? `<a class="btn" style="background:#15202B" href="${esc(drawingsHref)}">Jen výkresy (A4 na šířku)</a>` : ""}</div>
</main></body></html>`;
}

// The drawings alone, one per A4 landscape sheet with a title block (razítko) — for printing or a PDF for the designer
export function renderCalcDrawings({ calc, report: r, settings: s, back }) {
  const brand = brandOf(s);
  const number = `TZ-${calc.id}${r.rev > 1 ? `/${r.rev}` : ""}`;
  const firm = s.firm || "Váš Instalatér";
  const sheets = r.images.map((x, i) => {
    const h = x.title || `Schéma${x.caption ? ` – ${x.caption}` : ""}`;
    const plan = /^půdorys/i.test(h);   // floor plans carry a 2 m scale bar; schematics and the axonometry have no scale
    return `<section class="sheet"><div class="draw"><img src="${x.svg}" alt="${esc(h)}"></div>
<table class="stamp"><tr><th>Firma</th><td colspan="3"><b>${esc(firm)}</b>${s.ico ? ` · IČO ${esc(s.ico)}` : ""}</td></tr>
<tr><th>Akce</th><td colspan="3">${esc([r.object.name, r.object.address].filter(Boolean).join(", ") || "—")}</td></tr>
<tr><th>Výkres</th><td colspan="3"><b>${esc(h)}</b></td></tr>
<tr><th>Číslo</th><td>${esc(number)}/V${i + 1}</td><th>Datum</th><td>${czDate(calc.report_at)}</td></tr>
<tr><th>Měřítko</th><td>${plan ? "grafické (úsečka 2 m)" : "bez měřítka"}</td><th>Formát</th><td>A4</td></tr>
<tr><th>Zpracoval</th><td colspan="3">${esc(r.author || s.owner_name || "")}${r.cert ? ` · ${esc(r.cert)}` : ""}</td></tr></table></section>`;
  }).join("\n");
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Výkresy ${esc(number)} — ${esc(firm)}</title>
<style>
${BASE_CSS(brand)}
main{max-width:1100px}
.sheet{background:#fff;border:1px solid #E2E4E0;border-radius:16px;padding:16px;margin-bottom:14px;display:flex;flex-direction:column;gap:10px}
.draw img{width:100%;height:auto;display:block}
.stamp{width:auto;min-width:min(100%,460px);margin-left:auto;border:1.5px solid #15202B;border-collapse:collapse}
.stamp th,.stamp td{border:1px solid #15202B;padding:3px 7px;font-size:12px;line-height:1.3}
.stamp th{color:#5B6470;font-weight:700;white-space:nowrap;text-align:left}
@page{size:A4 landscape;margin:8mm}
@media print{main{max-width:none;padding:0}.sheet{border:0;border-radius:0;padding:0;margin:0;height:190mm;break-after:page;justify-content:space-between}.sheet:last-of-type{break-after:auto}
.draw{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}.draw img{max-height:150mm;width:auto;max-width:100%}.stamp th,.stamp td{font-size:9pt}}
</style></head>
<body><main>
${sheets || `<section class="card">Dokument nemá výkresy.</section>`}
<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button><a class="btn" style="background:#15202B" href="${esc(back)}">Celá technická zpráva</a></div>
</main></body></html>`;
}
