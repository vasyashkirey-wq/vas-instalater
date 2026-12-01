// Client-facing page (Czech): handover protocol + invoice + QR payment.
// Opened from the link the plumber sends by SMS / WhatsApp; the client can print or save it as PDF.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const kc = (n) => Math.round(Number(n) || 0).toLocaleString("cs-CZ") + " Kč";
const czDate = (iso) => {
  if (!iso) return "";
  const d = new Date(String(iso).replace(" ", "T").slice(0, 19) + (String(iso).length <= 10 ? "T12:00:00" : ""));
  return isNaN(d) ? "" : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
};
// SPAYD MSG must stay simple ASCII
const ascii = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .,-]/g, "").slice(0, 60);

const brandOf = (s) => (/^#[0-9a-fA-F]{6}$/.test(s.brand || "") ? s.brand : "#C2410C");
const logoOf = (s) => (/^data:image\/(png|jpeg|webp);base64,/.test(s.logo || "") ? `<img class="logo" src="${s.logo}" alt="${esc(s.firm || "Logo")}">` : "");
const firmBlock = (s) => `<div class="firm">${logoOf(s)}<div><h1>${esc(s.firm || "Váš Instalatér")}</h1>
    <div class="muted">${esc(s.owner_name || "")}${s.ico ? ` · IČO ${esc(s.ico)}` : ""}</div>
    <div class="muted">${esc(s.address || "")}</div>
    <div class="muted">${esc(s.phone || "")}${s.email ? ` · ${esc(s.email)}` : ""}</div></div></div>`;
const BASE_CSS = (brand) => `@font-face{font-family:Manrope;src:url(/assets/fonts/manrope-latin-ext-wght-normal.woff2) format("woff2");font-weight:200 800}
*{box-sizing:border-box}
body{margin:0;background:#F3F4F1;color:#15202B;font:15px/1.5 Manrope,system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:20px}
.card{background:#fff;border:1px solid #E2E4E0;border-radius:16px;padding:20px;margin-bottom:14px}
.card.head{border-top:5px solid ${brand}}
h1{font-size:24px;margin:0 0 2px}
h2{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:${brand};margin:0 0 10px}
.head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.firm{display:flex;flex-direction:column;gap:10px;align-items:flex-start}
.logo{max-width:150px;max-height:70px;object-fit:contain;display:block}
.muted{color:#5B6470}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}
table{width:100%;border-collapse:collapse}
td,th{padding:9px 6px;border-bottom:1px solid #EEF0EC;text-align:left;vertical-align:top}
th{font-size:12px;color:#5B6470;font-weight:700}
.r{text-align:right;white-space:nowrap}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 20px;border-radius:12px;border:0;background:${brand};color:#fff;font:700 16px Manrope,sans-serif;text-decoration:none;cursor:pointer}
.actions{display:flex;gap:10px;flex-wrap:wrap}
.sign img{max-width:260px;max-height:110px;display:block;border-bottom:1px solid #15202B}
@media print{body{background:#fff}.card{border:0;padding:0 0 12px}.card.head{border-top:0}.actions{display:none}main{padding:0}}`;

const UNITS = { "шт": "ks", "м": "m", "м2": "m²", "м²": "m²", "год": "hod", "кг": "kg", "л": "l", "компл": "sada" };
const unitCz = (u) => UNITS[String(u || "").trim()] || u;

export function spayd({ iban, amount, vs, msg }) {
  if (!iban || !amount) return "";
  return `SPD*1.0*ACC:${iban}*AM:${Number(amount).toFixed(2)}*CC:CZK${vs ? `*X-VS:${String(vs).replace(/\D/g, "").slice(0, 10)}` : ""}${msg ? `*MSG:${ascii(msg)}` : ""}`;
}

export function renderPublicAct({ job, client, photos, settings: s, base, kind }) {
  const isRozpocet = kind === "rozpocet";
  const total = (job.work_total || 0) + (job.mat_total || 0);
  const issued = job.done_at || job.created_at;
  const due = new Date(Date.now() + 14 * 86400000).toISOString();
  const paid = !isRozpocet && job.status === "paid";
  const qr = !paid && !isRozpocet && total > 0 && s.iban ? spayd({ iban: s.iban, amount: total, vs: job.invoice_no, msg: `Faktura ${job.invoice_no || job.id}` }) : "";
  const pic = (p) => `${base}/api/app/public/photo/${job.public_token}/${p.id}`;
  const before = photos.filter((p) => p.kind === "before"), after = photos.filter((p) => p.kind === "after");
  const sign = photos.find((p) => p.kind === "sign");
  const methods = { qr: "QR platba", cash: "hotově", card: "kartou", transfer: "převodem" };

  const rows = job.items.filter((i) => i.qty > 0).map((i) => `
    <tr><td>${esc(i.name_cz || i.name)}</td><td class="r">${esc(String(i.qty).replace(".", ","))} ${esc(unitCz(i.unit))}</td><td class="r">${kc(i.price)}</td><td class="r">${kc(i.price * i.qty)}</td></tr>`).join("");

  const gallery = (list, label) => list.length ? `<figure><figcaption>${label}</figcaption><div class="ph">${list.map((p) => `<img src="${pic(p)}" alt="${label}">`).join("")}</div></figure>` : "";

  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${isRozpocet ? "Rozpočet č. " + esc(job.id) : "Faktura " + esc(job.invoice_no || job.id)} — ${esc(s.firm || "Váš Instalatér")}</title>
<style>
${BASE_CSS(brandOf(s))}
.total{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;font-size:16px}
.total b{font-size:28px}
.paid{display:inline-block;background:#E3F1E8;color:#1F5C38;border:1px solid #2F7D4F;border-radius:999px;padding:4px 12px;font-weight:700}
.pay{display:flex;gap:20px;align-items:center;flex-wrap:wrap}
#qr{width:180px;height:180px;flex:none}
#qr svg{width:100%;height:100%}
figure{margin:0 0 12px}
figcaption{font-weight:700;margin-bottom:6px}
.ph{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.ph img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;background:#eee}
</style></head>
<body><main>
<section class="card head">
  ${firmBlock(s)}
  ${isRozpocet ? `<div style="text-align:right"><div style="font-weight:800;font-size:18px">Rozpočet č. ${esc(job.id)}</div>
    <div class="muted">Vystaveno: ${czDate(new Date().toISOString())}</div><div class="muted">Platnost: 30 dní</div></div>` : `<div style="text-align:right"><div style="font-weight:800;font-size:18px">Faktura č. ${esc(job.invoice_no || job.id)}</div>
    <div class="muted">Vystaveno: ${czDate(issued)}</div>
    ${paid ? `<div style="margin-top:6px"><span class="paid">Zaplaceno ${esc(methods[job.paid_method] || "")}</span></div>` : `<div class="muted">Splatnost: ${czDate(due)}</div>`}</div>`}
</section>

<section class="card grid">
  <div><h2>Odběratel</h2><b>${esc(client?.name || "")}</b><div>${esc(job.address || client?.address || "")}</div><div class="muted">${esc(client?.phone || "")}</div></div>
  <div><h2>Zakázka</h2><b>${esc(job.title || "")}</b><div class="muted">${job.start_at ? (isRozpocet ? "Termín: " : "Provedeno: ") + czDate(job.start_at) : ""}</div></div>
</section>

<section class="card">
  <h2>${isRozpocet ? "Práce a materiál" : "Provedené práce a materiál"}</h2>
  <table><thead><tr><th>Položka</th><th class="r">Množství</th><th class="r">Cena/j.</th><th class="r">Celkem</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="total"><span>${isRozpocet ? "Celkem" : "Celkem k úhradě"}${s.dph === "1" ? " (bez DPH)" : ""}</span><b>${kc(total)}</b></div>
  <p class="muted" style="margin:6px 0 0">${s.dph === "1" ? "" : "Nejsem plátce DPH."}</p>
</section>

${qr ? `<section class="card pay"><div id="qr" data-spayd="${esc(qr)}" role="img" aria-label="QR platba"></div>
  <div><h2>QR platba</h2><div>Naskenujte kód v aplikaci své banky.</div>
  <div class="muted">Účet: ${esc(s.account || s.iban)}<br>Variabilní symbol: ${esc(String(job.invoice_no || "").replace(/\D/g, ""))}<br>Částka: ${kc(total)}</div></div></section>` : ""}

${before.length || after.length ? `<section class="card"><h2>Fotodokumentace</h2>${gallery(before, "Před")}${gallery(after, "Po")}</section>` : ""}

${isRozpocet ? "" : `<section class="card">
  <h2>Předávací protokol</h2>
  <p style="margin-top:0">Zákazník převzal provedené práce bez výhrad.${job.note ? " " + esc(job.note) : s.warranty ? ` Záruka na práci ${esc(s.warranty)} měsíců.` : ""}</p>
  ${sign ? `<div class="sign"><img src="${pic(sign)}" alt="Podpis zákazníka"><div class="muted">Podpis zákazníka</div></div>` : ""}
</section>`}

<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button>
${s.review_link && !isRozpocet ? `<a class="btn" style="background:#15202B" href="${esc(s.review_link)}">Ohodnotit nás na Googlu ★</a>` : ""}</div>
</main>
${qr ? `<script src="/app/vendor/qrcode.js"></script><script>
(function(){var el=document.getElementById('qr');var q=qrcode(0,'M');q.addData(el.dataset.spayd);q.make();el.innerHTML=q.createSvgTag({cellSize:4,margin:2,scalable:true});})();
</script>` : ""}
</body></html>`;
}

// ---- Protokol o tlakové zkoušce (voda: ČSN EN 806-4, topení: ČSN EN 14336) ----
const n1 = (v) => (v == null || v === "" ? "—" : String(v).replace(".", ","));
export function renderProtocol({ job, client, p, settings: s }) {
  const water = p.kind !== "heat";
  const title = water ? "Protokol o tlakové zkoušce vnitřního vodovodu" : "Protokol o tlakové zkoušce otopné soustavy";
  const norm = water ? "dle ČSN EN 806-4 a ČSN 75 5409" : "dle ČSN EN 14336";
  const ok = p.result === "ok";
  const steps = (p.steps || []).map((x) => {
    const drop = x.p_start != null && x.p_end != null ? Math.round((x.p_start - x.p_end) * 100) / 100 : null;
    const pass = drop == null ? "" : drop <= (x.max_drop ?? 0) + 1e-9 ? "vyhovuje" : "nevyhovuje";
    return `<tr><td>${esc(x.name)}</td><td class="r">${n1(x.min)} min</td><td class="r">${n1(x.p_start)} bar</td><td class="r">${n1(x.p_end)} bar</td><td class="r">${drop == null ? "—" : n1(drop) + " bar"}</td><td class="r">≤ ${n1(x.max_drop)} bar</td><td class="r"><b>${pass}</b></td></tr>`;
  }).join("");
  const brand = brandOf(s);
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} — ${esc(s.firm || "Váš Instalatér")}</title>
<style>
${BASE_CSS(brand)}
.res{display:inline-block;border-radius:999px;padding:6px 14px;font-weight:800;font-size:16px}
.res.ok{background:#E3F1E8;color:#1F5C38;border:1px solid #2F7D4F}
.res.bad{background:#FDF2F1;color:#9B1C1C;border:1px solid #F1C4BF}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0}
dt{color:#5B6470}dd{margin:0;font-weight:600}
.tw{overflow-x:auto}
</style></head>
<body><main>
<section class="card head">${firmBlock(s)}
  <div style="text-align:right"><div style="font-weight:800;font-size:18px">${title}</div><div class="muted">${norm}</div><div class="muted">Datum: ${czDate(p.date)}</div></div>
</section>
<section class="card grid">
  <div><h2>Objednatel</h2><b>${esc(p.client_name || client?.name || "")}</b><div>${esc(job.address || client?.address || "")}</div></div>
  <div><h2>Zkoušená část</h2><dl>
    <dt>Systém</dt><dd>${esc(p.system || (water ? "studená a teplá voda" : "otopná soustava"))}</dd>
    <dt>Materiál</dt><dd>${esc(p.material || "")}</dd>
    ${p.parts ? `<dt>Rozsah</dt><dd>${esc(p.parts)}</dd>` : ""}
    <dt>Médium</dt><dd>${esc(p.medium || "voda")}</dd></dl></div>
</section>
<section class="card"><h2>Podmínky zkoušky</h2><dl>
  <dt>Provozní tlak</dt><dd>${n1(p.p_work)} bar</dd>
  <dt>Zkušební tlak</dt><dd>${n1(p.p_test)} bar</dd>
  <dt>Teplota vody / okolí</dt><dd>${n1(p.t_water)} °C / ${n1(p.t_air)} °C</dd></dl>
  <p class="muted" style="margin:10px 0 0">Potrubí naplněno vodou a odvzdušněno, armatury a zařízení nevhodné pro zkušební tlak (pojistné ventily, expanzní nádoby) odpojeny. Tlak měřen v nejnižším místě. Před zkouškou vyrovnání teploty.</p>
</section>
<section class="card"><h2>Průběh zkoušky</h2><div class="tw"><table><thead><tr><th>Fáze</th><th class="r">Doba</th><th class="r">Tlak na začátku</th><th class="r">Tlak na konci</th><th class="r">Pokles</th><th class="r">Povoleno</th><th class="r">Výsledek</th></tr></thead><tbody>${steps}</tbody></table></div>
  <p style="margin:14px 0 0">Vizuální kontrola spojů: ${p.leak === "1" ? "zjištěny netěsnosti." : "bez viditelných netěsností."}${p.note ? " " + esc(p.note) : ""}</p>
  <p style="margin:10px 0 0"><span class="res ${ok ? "ok" : "bad"}">${ok ? "Zkouška VYHOVĚLA" : "Zkouška NEVYHOVĚLA"}</span></p>
</section>
<section class="card grid">
  <div class="sign"><h2>Zkoušku provedl</h2>${p.sign_tech ? `<img src="${p.sign_tech}" alt="Podpis">` : "<div style='height:60px;border-bottom:1px solid #15202B'></div>"}<div>${esc(p.tech || s.owner_name || "")}</div><div class="muted">${esc(p.tech_cert || s.tech_cert || "")}</div></div>
  <div class="sign"><h2>Za objednatele</h2>${p.sign_client ? `<img src="${p.sign_client}" alt="Podpis">` : "<div style='height:60px;border-bottom:1px solid #15202B'></div>"}<div>${esc(p.client_name || client?.name || "")}</div></div>
</section>
<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button></div>
</main></body></html>`;
}
