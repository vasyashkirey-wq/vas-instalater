// Client-facing page (Czech): handover protocol + invoice + QR payment.
// Opened from the link the plumber sends by SMS / WhatsApp; the client can print or save it as PDF.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const kc = (n) => Math.round(Number(n) || 0).toLocaleString("cs-CZ") + " Kč";
const czDate = (iso) => {
  if (!iso) return "";
  const d = new Date(String(iso).replace(" ", "T").slice(0, 19) + (String(iso).length <= 10 ? "T12:00:00" : ""));
  return isNaN(d) ? "" : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
};
// "2026-12-05 13:20:00" (UTC from the database) → "5. 12. 2026 v 14:20" in Prague time
const czDateTime = (iso) => {
  const d = new Date(String(iso || "").replace(" ", "T") + (/Z$/.test(iso) ? "" : "Z"));
  if (isNaN(d)) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}. ${p.month}. ${p.year} v ${p.hour}:${p.minute}`;
};
const plusDays = (iso, n) => { const d = new Date(String(iso || new Date().toISOString()).slice(0, 10) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString(); };
// SPAYD MSG must stay simple ASCII
const ascii = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .,-]/g, "").slice(0, 60);

const brandOf = (s) => (/^#[0-9a-fA-F]{6}$/.test(s.brand || "") ? s.brand : "#C2410C");
const logoOf = (s) => (/^data:image\/(png|jpeg|webp);base64,/.test(s.logo || "") ? `<img class="logo" src="${s.logo}" alt="${esc(s.firm || "Logo")}">` : "");
// IČO and DIČ under the client's name when the client is a firm (empty for a private person)
const clientIds = (c) => (c && (c.ico || c.dic) ? `<div>${[c.ico ? `IČO: ${esc(c.ico)}` : "", c.dic ? `DIČ: ${esc(c.dic)}` : ""].filter(Boolean).join(" · ")}</div>` : "");
// The address under Odběratel: a firm — its registered seat (the place of the work goes under Zakázka); a person — where we worked
const billAddr = (job, c) => (c && c.ico ? c.address || job.address : job.address || c?.address) || "";
const workPlace = (job, c) => (c && c.ico && c.address && job.address && job.address !== c.address ? `<div class="muted">Místo plnění: ${esc(job.address)}</div>` : "");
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

export function renderPublicAct({ job, client, photos, settings: s, base, kind, credits = [], showcase = [] }) {
  const isRozpocet = kind === "rozpocet";
  const total = (job.work_total || 0) + (job.mat_total || 0);
  const issued = job.done_at || job.created_at;
  // Due date is fixed from the invoice date (it used to move with every opening of the page)
  const dueDays = Number.isFinite(Number(s.due_days)) ? Number(s.due_days) : 14;
  const due = plusDays(issued, dueDays);
  const paid = !isRozpocet && job.status === "paid";
  // Deductions on the invoice: dobropisy, a paid záloha; then what is left to pay (or to return)
  const credited = credits.reduce((t, c) => t + c.amount, 0), refunded = credits.reduce((t, c) => t + (c.refund_amount || 0), 0);
  const deposit = job.deposit_paid_at ? job.deposit || 0 : 0;
  const final = paid ? (job.paid_amount ?? total) : 0;
  const owed = total - credited - deposit - final + refunded;
  const toPay = Math.max(0, owed);
  const deductions = !isRozpocet && (credited || deposit);
  const qr = !paid && !isRozpocet && toPay > 0 && s.iban ? spayd({ iban: s.iban, amount: toPay, vs: job.invoice_no, msg: `Faktura ${job.invoice_no || job.id}` }) : "";
  const pic = (p) => `${base}/api/app/public/photo/${job.public_token}/${p.id}`;
  const before = photos.filter((p) => p.kind === "before"), after = photos.filter((p) => p.kind === "after");
  const sign = photos.find((p) => p.kind === "sign");
  const methods = { qr: "QR platba", cash: "hotově", card: "kartou", transfer: "převodem" };

  const rowsOf = (items) => items.filter((i) => i.qty > 0).map((i) => `
    <tr><td>${esc(i.name_cz || i.name)}</td><td class="r">${esc(String(i.qty).replace(".", ","))} ${esc(unitCz(i.unit))}</td><td class="r">${kc(i.price)}</td><td class="r">${kc(i.price * i.qty)}</td></tr>`).join("");
  const rows = rowsOf(job.items);
  // An offer in 2–3 variants: the client picks one and confirms it; once confirmed, the page shows the chosen one
  const vars = isRozpocet ? (job.variants || []) : [];
  const chosen = isRozpocet && job.quote_variant && job.quote_accepted_at && job.quote_accepted_total === total ? job.quote_variant : "";
  const choose = vars.length >= 2 && !chosen && ["new", "planned"].includes(job.status);
  const head = `<thead><tr><th>Položka</th><th class="r">Množství</th><th class="r">Cena/j.</th><th class="r">Celkem</th></tr></thead>`;
  const variantsHtml = choose ? `<section class="card"><h2>Nabídka ve variantách</h2>
  <p class="muted" style="margin-top:0">Připravili jsme pro vás ${vars.length === 2 ? "dvě možnosti" : "tři možnosti"}. Vyberte si tu, která vám vyhovuje, a potvrďte ji níže.</p>
  ${vars.map((v, i) => { const t = v.work_total + v.mat_total; return `<div class="var">
    <label class="vh"><input type="radio" name="variant" form="acc" value="${esc(v.id)}" data-total="${t}" data-label="${esc(`${"ABC"[i]} – ${v.name}, ${kc(t)}`)}"><span class="vb"><b>${"ABC"[i]} · ${esc(v.name)}</b>${v.note ? `<span class="muted">${esc(v.note)}</span>` : ""}</span><b class="vt">${kc(t)}</b></label>
    <details><summary>Co obsahuje (${v.items.filter((x) => x.qty > 0).length} položek)</summary><table>${head}<tbody>${rowsOf(v.items)}</tbody></table>
    <div class="muted" style="margin-top:6px">Práce ${kc(v.work_total)} · materiál ${kc(v.mat_total)}${s.dph === "1" ? " · ceny bez DPH" : ""}</div></details></div>`; }).join("")}
  <p class="muted" style="margin:10px 0 0">${s.dph === "1" ? "" : "Nejsem plátce DPH."}</p>
</section>` : "";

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
form.acc{display:flex;flex-direction:column;gap:12px}
form.acc label{display:flex;flex-direction:column;gap:6px;font-weight:700}
form.acc input[type=text]{min-height:48px;border:1px solid #CDD1CB;border-radius:12px;padding:0 14px;font:600 16px Manrope,sans-serif}
form.acc .chk{flex-direction:row;align-items:flex-start;gap:10px;font-weight:600}
form.acc .chk input{width:22px;height:22px;margin:1px 0 0;flex:none}
.pad{position:relative;height:170px;border:1.5px dashed #B9BFB8;border-radius:12px;background:#FCFCFA}
.pad canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair}
.pad span{position:absolute;left:14px;bottom:10px;color:#8A9199;font-size:13px;pointer-events:none}
.pad button{position:absolute;right:8px;top:8px;border:1px solid #CDD1CB;background:#fff;border-radius:8px;padding:6px 10px;font:600 13px Manrope,sans-serif;cursor:pointer}
.err{color:#B42318;font-weight:700;margin:0}
.ok-line{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.var{border:1.5px solid #E2E4E0;border-radius:14px;padding:14px;margin-top:10px}
.var:has(input:checked){border-color:${brandOf(s)};background:#FFF8F3}
.vh{display:flex;gap:12px;align-items:flex-start;cursor:pointer}
.vh input{width:22px;height:22px;margin:3px 0 0;flex:none;accent-color:${brandOf(s)}}
.vb{display:flex;flex-direction:column;gap:2px;min-width:0}
.vt{margin-left:auto;font-size:20px;white-space:nowrap}
details{margin-top:10px}summary{cursor:pointer;font-weight:700;color:#3F4852}
.ded td{font-size:14px}.ded a{color:inherit}
.btn.ghost{background:#fff;color:#15202B;border:1.5px solid #CDD1CB}
.stars-in{display:flex;gap:4px;flex-direction:row-reverse;justify-content:flex-end}
.stars-in input{position:absolute;opacity:0;width:1px;height:1px}
.stars-in label{font-size:36px;line-height:1;color:#D5D8D2;cursor:pointer;padding:2px}
.stars-in input:checked~label,.stars-in label:hover,.stars-in label:hover~label{color:#E8A317}
.stars-in input:focus-visible+label{outline:2px solid #15202B;border-radius:6px}
.stars-out{color:#E8A317;font-size:22px;letter-spacing:2px}.stars-out span{color:#D5D8D2}
form.acc textarea{min-height:96px;border:1px solid #CDD1CB;border-radius:12px;padding:10px 14px;font:500 16px Manrope,sans-serif;resize:vertical}
@media print{#web,#hodnoceni{display:none}}
details table{margin-top:6px}
@media print{form.acc{display:none}}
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
  <div><h2>Odběratel</h2><b>${esc(client?.name || "")}</b>${clientIds(client)}<div>${esc(billAddr(job, client))}</div><div class="muted">${esc(client?.phone || "")}</div></div>
  <div><h2>Zakázka</h2><b>${esc(job.title || "")}</b>${workPlace(job, client)}<div class="muted">${job.start_at ? (isRozpocet ? "Termín: " : "Provedeno: ") + czDate(job.start_at) : ""}</div></div>
</section>

${choose ? variantsHtml : `<section class="card">
  <h2>${isRozpocet ? "Práce a materiál" + (chosen ? ` – varianta „${esc(chosen)}“` : "") : "Provedené práce a materiál"}</h2>
  <table>${head}<tbody>${rows}</tbody></table>
  <div class="total"><span>${isRozpocet || deductions ? "Celkem" : "Celkem k úhradě"}${s.dph === "1" ? " (bez DPH)" : ""}</span><b>${kc(total)}</b></div>
  ${deductions ? `<table class="ded"><tbody>${credits.map((c) => `<tr><td>Dobropis č. <a href="${base}/api/app/public/dobropis/${esc(job.public_token)}/${c.id}">${esc(c.no)}</a> ze dne ${czDate(c.created_at)}<div class="muted">${esc(c.reason)}</div></td><td class="r">−${kc(c.amount)}</td></tr>`).join("")}${deposit ? `<tr><td>Uhrazeno zálohou č. <a href="${base}/api/app/public/zaloha/${esc(job.public_token)}">${esc(job.deposit_no || "")}</a> dne ${czDate(job.deposit_paid_at)}</td><td class="r">−${kc(deposit)}</td></tr>` : ""}</tbody></table>
  <div class="total"><span>${owed < 0 ? "Přeplatek k vrácení" : paid ? "Zbývalo uhradit" : "Zbývá uhradit"}</span><b>${kc(Math.abs(owed < 0 ? owed : paid ? final : owed))}</b></div>` : ""}
  ${refunded ? `<p class="muted" style="margin:6px 0 0">Vráceno: ${kc(refunded)}.</p>` : ""}
  <p class="muted" style="margin:6px 0 0">${s.dph === "1" ? "" : "Nejsem plátce DPH."}</p>
</section>`}

${qr ? `<section class="card pay"><div id="qr" data-spayd="${esc(qr)}" role="img" aria-label="QR platba"></div>
  <div><h2>QR platba</h2><div>Naskenujte kód v aplikaci své banky.</div>
  <div class="muted">Účet: ${esc(s.account || s.iban)}<br>Variabilní symbol: ${esc(String(job.invoice_no || "").replace(/\D/g, ""))}<br>Částka: ${kc(toPay)}</div></div></section>` : ""}

${before.length || after.length ? `<section class="card"><h2>Fotodokumentace</h2>${gallery(before, "Před")}${gallery(after, "Po")}</section>` : ""}

${isRozpocet ? (choose ? acceptVariants(job, client) : acceptBlock(job, client, total)) : ""}

${isRozpocet ? "" : `<section class="card">
  <h2>Předávací protokol</h2>
  <p style="margin-top:0">Zákazník převzal provedené práce bez výhrad.${job.note ? " " + esc(job.note) : s.warranty ? ` Záruka na práci ${esc(s.warranty)} měsíců.` : ""}</p>
  ${sign ? `<div class="sign"><img src="${pic(sign)}" alt="Podpis zákazníka"><div class="muted">Podpis zákazníka</div></div>` : ""}
</section>`}

${!isRozpocet && ["done", "paid"].includes(job.status) ? webBlocks({ job, client, showcase, hasPhotos: after.length > 0 }) : ""}

<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button>
${s.review_link && !isRozpocet ? `<a class="btn" style="background:#15202B" href="${esc(s.review_link)}">Ohodnotit nás na Googlu ★</a>` : ""}</div>
</main>
${isRozpocet && (choose || canAccept(job, total)) ? ACCEPT_SCRIPT : ""}
${!isRozpocet && ["done", "paid"].includes(job.status) ? WEB_SCRIPT : ""}
${choose ? `<script>window.addEventListener('beforeprint',function(){document.querySelectorAll('details').forEach(function(d){d.open=true;});});</script>` : ""}
${qr ? `<script src="/app/vendor/qrcode.js"></script><script>
(function(){var el=document.getElementById('qr');var q=qrcode(0,'M');q.addData(el.dataset.spayd);q.make();el.innerHTML=q.createSvgTag({cellSize:4,margin:2,scalable:true});})();
</script>` : ""}
</body></html>`;
}

// ---- Souhlas s rozpočtem: the client confirms online (name, consent, signature) ----
const canAccept = (job, total) => ["new", "planned"].includes(job.status) && total > 0 && !(job.quote_accepted_at && job.quote_accepted_total === total);
function acceptBlock(job, client, total) {
  const same = job.quote_accepted_at && job.quote_accepted_total === total;
  if (same) {
    return `<section class="card" id="souhlas"><h2>Souhlas s rozpočtem</h2>
  <div class="ok-line"><span class="paid">✓ Potvrzeno${job.quote_variant ? ` – varianta „${esc(job.quote_variant)}“` : ""}</span><span>${czDateTime(job.quote_accepted_at)} — ${esc(job.quote_accepted_name || "")}</span></div>
  ${job.quote_signature ? `<div class="sign" style="margin-top:10px"><img src="${job.quote_signature}" alt="Podpis zákazníka"><div class="muted">Podpis zákazníka</div></div>` : ""}
  <p class="muted" style="margin:10px 0 0">Děkujeme, ozveme se vám a domluvíme termín.</p></section>`;
  }
  if (!canAccept(job, total)) return "";
  return `<section class="card" id="souhlas"><h2>Souhlas s rozpočtem</h2>
  ${job.quote_accepted_at ? `<p class="muted" style="margin-top:0">Rozpočet byl po vašem potvrzení změněn (původně ${kc(job.quote_accepted_total)}). Potvrďte prosím novou částku.</p>` : `<p class="muted" style="margin-top:0">Pokud s rozpočtem souhlasíte, potvrďte ho prosím zde. Ušetříte si telefonát a my můžeme rovnou objednat materiál.</p>`}
  <form class="acc" id="acc" data-total="${total}" novalidate>
    <label>Jméno a příjmení<input type="text" name="name" value="${esc(client?.name || "")}" autocomplete="name" required></label>
    <div><div style="font-weight:700;margin-bottom:6px">Podpis</div><div class="pad"><canvas aria-label="Pole pro podpis"></canvas><span>Podepište se prstem nebo myší</span><button type="button" id="clr">Smazat</button></div></div>
    <label class="chk"><input type="checkbox" name="agree"> <span>Souhlasím s rozpočtem na <b>${kc(total)}</b> a objednávám uvedené práce.</span></label>
    <p class="err" role="alert"></p>
    <button class="btn" type="submit">Potvrdit objednávku</button>
  </form></section>`;
}
// the same form for an offer in variants: the choice is one of the radios above (form="acc")
function acceptVariants(job, client) {
  return `<section class="card" id="souhlas"><h2>Výběr varianty a souhlas</h2>
  ${job.quote_accepted_at ? `<p class="muted" style="margin-top:0">Nabídka byla po vašem potvrzení změněna. Vyberte a potvrďte prosím znovu.</p>` : `<p class="muted" style="margin-top:0">Vyberte variantu nahoře, napište své jméno a podepište se. Ušetříte si telefonát a my můžeme rovnou objednat materiál.</p>`}
  <form class="acc" id="acc" data-total="0" novalidate>
    <div class="muted">Vybraná varianta: <b id="vsum" style="color:#15202B">zatím žádná</b></div>
    <label>Jméno a příjmení<input type="text" name="name" value="${esc(client?.name || "")}" autocomplete="name" required></label>
    <div><div style="font-weight:700;margin-bottom:6px">Podpis</div><div class="pad"><canvas aria-label="Pole pro podpis"></canvas><span>Podepište se prstem nebo myší</span><button type="button" id="clr">Smazat</button></div></div>
    <label class="chk"><input type="checkbox" name="agree"> <span>Souhlasím s vybranou variantou a objednávám uvedené práce.</span></label>
    <p class="err" role="alert"></p>
    <button class="btn" type="submit">Potvrdit objednávku</button>
  </form></section>`;
}
const ACCEPT_SCRIPT = `<script>
(function(){
  var f=document.getElementById('acc');if(!f)return;
  var c=f.querySelector('canvas'),x=c.getContext('2d'),err=f.querySelector('.err'),dirty=false,down=false;
  function size(){var r=c.getBoundingClientRect(),d=window.devicePixelRatio||1;c.width=r.width*d;c.height=r.height*d;x.setTransform(d,0,0,d,0,0);x.lineWidth=2.4;x.lineCap='round';x.lineJoin='round';x.strokeStyle='#1D3A5C';dirty=false;}
  size();window.addEventListener('resize',function(){if(!dirty)size();});
  function pos(e){var r=c.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top];}
  c.addEventListener('pointerdown',function(e){down=true;c.setPointerCapture(e.pointerId);var p=pos(e);x.beginPath();x.moveTo(p[0],p[1]);});
  c.addEventListener('pointermove',function(e){if(!down)return;var p=pos(e);x.lineTo(p[0],p[1]);x.stroke();dirty=true;f.querySelector('.pad span').style.display='none';});
  c.addEventListener('pointerup',function(){down=false;});
  document.getElementById('clr').onclick=function(){x.clearRect(0,0,c.width,c.height);dirty=false;f.querySelector('.pad span').style.display='';};
  var vs=[].slice.call(document.querySelectorAll('input[name=variant]'));
  vs.forEach(function(r){r.addEventListener('change',function(){document.getElementById('vsum').textContent=r.dataset.label;if(err.textContent==='Vyberte prosím jednu z variant.')err.textContent='';});});
  function picked(){for(var i=0;i<vs.length;i++)if(vs[i].checked)return vs[i];return null;}
  f.onsubmit=function(e){
    e.preventDefault();err.textContent='';
    var v=picked();
    if(vs.length&&!v){err.textContent='Vyberte prosím jednu z variant.';return;}
    if(!f.elements['name'].value.trim()){err.textContent='Napište prosím své jméno.';return;}
    if(!dirty){err.textContent='Podepište se prosím prstem nebo myší do rámečku.';return;}
    if(!f.elements['agree'].checked){err.textContent='Potvrďte prosím souhlas s rozpočtem.';return;}
    var w=420,h=Math.round(w*c.height/c.width),t=document.createElement('canvas');t.width=w;t.height=h;t.getContext('2d').drawImage(c,0,0,w,h);
    var b=f.querySelector('button[type=submit]');b.disabled=true;b.textContent='Odesílám…';
    fetch(location.pathname.replace(/\\/$/,'')+'/accept',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:f.elements['name'].value.trim(),agree:true,total:v?Number(v.dataset.total):Number(f.dataset.total),variant:v?v.value:undefined,signature:t.toDataURL('image/png')})})
      .then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||'Chyba '+r.status);});})
      .then(function(){location.reload();})
      .catch(function(e2){err.textContent=e2.message||'Nepodařilo se odeslat. Zkuste to prosím znovu.';b.disabled=false;b.textContent='Potvrdit objednávku';});
  };
})();
</script>`;

// ---- Na web: the client's own consent to show the before/after photos, and a review ----
// The owner of the business decides afterwards what goes on the website; the client can withdraw here at any time.
const signature = (name) => { const p = String(name || "").trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0].toUpperCase()}.` : p[0] || ""; };
function webBlocks({ job, client, showcase, hasPhotos }) {
  const work = showcase.find((x) => x.kind === "work"), review = showcase.find((x) => x.kind === "review");
  let out = "";
  if (hasPhotos) {
    out += work && work.consent_at
      ? `<section class="card" id="web"><h2>Fotky naší práce na webu</h2>
  <div class="ok-line"><span class="paid">✓ Souhlas udělen</span><span>${czDateTime(work.consent_at)}</span></div>
  <p class="muted">Fotografie před a po této práci můžeme ukázat na webu jako ukázku pro další zákazníky — bez adresy, jména a dalších údajů o vás. Souhlas můžete kdykoli odvolat a fotky z webu odstraníme.</p>
  <div class="actions"><button type="button" class="btn ghost" data-consent="work" data-on="0">Odvolat souhlas</button></div></section>`
      : `<section class="card" id="web"><h2>Můžeme ukázat fotky na webu?</h2>
  <p style="margin-top:0">Rádi bychom fotografie před a po této práci ukázali na našem webu jako ukázku pro další zákazníky. Bez adresy, jména a dalších údajů o vás. Souhlas je dobrovolný a můžete ho kdykoli odvolat na této stránce.</p>
  <div class="actions"><button type="button" class="btn" data-consent="work" data-on="1">Souhlasím se zveřejněním fotek</button></div><p class="err" role="alert"></p></section>`;
  }
  if (review) {
    const n = Math.min(5, Math.max(1, review.stars || 5));
    out += `<section class="card" id="hodnoceni"><h2>Vaše hodnocení</h2>
  <div class="stars-out" role="img" aria-label="${n} z 5">${"★".repeat(n)}<span>${"★".repeat(5 - n)}</span></div>
  ${review.text ? `<p style="white-space:pre-line">${esc(review.text)}</p><div class="muted">— ${esc(review.name || "")}</div>` : ""}
  <p class="muted">${review.consent_at ? (review.status === "published" ? "Recenze je zveřejněná na našem webu." : "Se zveřejněním na webu souhlasíte; zobrazí se po kontrole.") + " Souhlas můžete kdykoli odvolat." : "Děkujeme! Hodnocení je jen pro nás, na web ho nedáváme."}</p>
  ${review.text ? `<div class="actions">${review.consent_at ? `<button type="button" class="btn ghost" data-consent="review" data-on="0">Odvolat souhlas se zveřejněním</button>` : `<button type="button" class="btn ghost" data-consent="review" data-on="1">Souhlasím se zveřejněním na webu</button>`}</div>` : ""}<p class="err" role="alert"></p></section>`;
  } else {
    out += `<section class="card" id="hodnoceni"><h2>Jak jsme to zvládli?</h2>
  <form class="acc" id="rev" novalidate>
    <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:700;margin-bottom:4px">Hodnocení</legend><div class="stars-in">${[5, 4, 3, 2, 1].map((i) => `<input type="radio" name="stars" id="st${i}" value="${i}"><label for="st${i}" title="${i} z 5">★</label>`).join("")}</div></fieldset>
    <label>Vaše zkušenost (nepovinné)<textarea name="text" maxlength="1000" placeholder="Co jsme dělali a jak jste byli spokojeni?"></textarea></label>
    <label>Jméno pod recenzí<input type="text" name="name" maxlength="40" value="${esc(signature(client && client.name))}" autocomplete="off"></label>
    <label class="chk"><input type="checkbox" name="publish"> <span>Souhlasím se zveřejněním recenze (hodnocení, text a jméno výše) na webu ${esc(job.site || "vasinstalater.online")}. Souhlas mohu kdykoli odvolat na této stránce.</span></label>
    <p class="err" role="alert"></p>
    <button class="btn" type="submit">Odeslat hodnocení</button>
  </form></section>`;
  }
  return out;
}
const WEB_SCRIPT = `<script>
(function(){
  var base=location.pathname.replace(/\\/$/,'');
  function post(path,data,errEl,btn){
    if(btn){btn.disabled=true;}
    return fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})
      .then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||'Chyba '+r.status);});})
      .then(function(){location.reload();})
      .catch(function(e){if(errEl)errEl.textContent=e.message||'Nepodařilo se odeslat. Zkuste to prosím znovu.';if(btn)btn.disabled=false;});
  }
  document.querySelectorAll('[data-consent]').forEach(function(b){
    b.addEventListener('click',function(){post('/consent',{kind:b.dataset.consent,on:b.dataset.on==='1'},b.closest('section').querySelector('.err'),b);});
  });
  var f=document.getElementById('rev');
  if(f)f.onsubmit=function(e){
    e.preventDefault();
    var err=f.querySelector('.err'),st=f.querySelector('input[name=stars]:checked');
    err.textContent='';
    if(!st){err.textContent='Vyberte prosím počet hvězdiček.';return;}
    post('/review',{stars:Number(st.value),text:f.elements['text'].value.trim(),name:f.elements['name'].value.trim(),publish:f.elements['publish'].checked},err,f.querySelector('button[type=submit]'));
  };
})();
</script>`;

// ---- Protokol o tlakové zkoušce (voda: ČSN EN 806-4, topení: ČSN EN 14336) ----
const n1 = (v) => (v == null || v === "" ? "—" : String(v).replace(".", ","));
export function renderProtocol({ job, client, p, settings: s }) {
  if (p.kind === "balance") return renderBalance({ job, client, p, settings: s });
  if (p.kind === "zatop") return renderZatop({ job, client, p, settings: s });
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
  <div><h2>Objednatel</h2><b>${esc(p.client_name || client?.name || "")}</b>${clientIds(client)}<div>${esc(job.address || client?.address || "")}</div></div>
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

// ---- Protokol o hydraulickém vyvážení otopné soustavy: preset of every radiator valve, set on site ----
const signBlock = (h, img, name, sub) => `<div class="sign"><h2>${h}</h2>${img ? `<img src="${img}" alt="Podpis">` : "<div style='height:60px;border-bottom:1px solid #15202B'></div>"}<div>${esc(name)}</div>${sub ? `<div class="muted">${esc(sub)}</div>` : ""}</div>`;
function renderBalance({ job, client, p, settings: s }) {
  const title = "Protokol o hydraulickém vyvážení otopné soustavy";
  const rows = p.rows || [], loops = p.loops || [];
  const same = (a, b) => String(a ?? "").replace(",", ".").trim() === String(b ?? "").replace(",", ".").trim();
  const diff = rows.concat(loops).some((r) => r.set && r.calc && !same(r.set, r.calc));
  // the radiators' table when there are radiators (or nothing yet); the floor loops' table when there are loops
  const showRad = rows.length > 0 || !loops.length;
  const loopBody = loops.map((r, i) => `<tr><td class="r">${i + 1}</td><td>${esc(r.room)}<small class="nar">${r.len != null ? `${n1(r.len)}\u00a0m · ` : ""}Δp\u00a0${n1(r.dp)}\u00a0kPa${r.kv != null ? ` · kv\u00a0${n1(r.kv)}` : ""}</small></td><td class="r wide">${n1(r.len)}</td><td class="r wide">${n1(r.dp)}</td><td class="r wide">${r.kv == null ? "otevřen" : n1(r.kv)}</td><td class="r">${esc(r.calc || "—")}</td><td class="r"><b>${esc(r.set || "—")}</b>${r.set && r.calc && !same(r.set, r.calc) ? " *" : ""}</td></tr>`).join("");
  const sumQ = rows.reduce((a, r) => a + (Number(r.q) || 0), 0);
  const body = rows.map((r, i) => `<tr><td class="r">${i + 1}</td><td>${esc(r.room)}${r.dp != null || r.kv != null ? `<small class="nar">Δp\u00a0${n1(r.dp)}\u00a0kPa · kv\u00a0${n1(r.kv)}</small>` : ""}</td><td class="r">${r.q == null ? "—" : Math.round(r.q).toLocaleString("cs-CZ")}</td><td class="r wide">${n1(r.dp)}</td><td class="r wide">${n1(r.kv)}</td><td class="r">${esc(r.calc || "—")}</td><td class="r"><b>${esc(r.set || "—")}</b>${r.set && r.calc && !same(r.set, r.calc) ? " *" : ""}</td></tr>`).join("");
  const ok = p.result === "ok";
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} — ${esc(s.firm || "Váš Instalatér")}</title>
<style>
${BASE_CSS(brandOf(s))}
.res{display:inline-block;border-radius:999px;padding:6px 14px;font-weight:800;font-size:16px}
.res.ok{background:#E3F1E8;color:#1F5C38;border:1px solid #2F7D4F}
.res.wait{background:#FFF7ED;color:#9A3412;border:1px solid #FDBA74}
dl{display:grid;grid-template-columns:fit-content(45%) minmax(0,1fr);gap:4px 16px;margin:0}
dt{color:#5B6470}dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.tw{overflow-x:auto}
tfoot td{font-weight:800;border-top:2px solid #15202B;border-bottom:0}
.nar{display:none;color:#5B6470;font-size:12px;font-weight:400}
/* On a phone: Δp and kv move under the room, so «Vypočteno» and «Nastaveno» stay in view */
@media (max-width:560px){.wide{display:none}.nar{display:block}.bt td,.bt th{padding-left:4px;padding-right:4px}.bt th.r{white-space:normal}}
@media print{td,th{font-size:12px;padding:5px 4px}.wide{display:table-cell}.nar{display:none}}
</style></head>
<body><main>
<section class="card head">${firmBlock(s)}
  <div style="text-align:right"><div style="font-weight:800;font-size:18px">${title}</div><div class="muted">dle ČSN EN 14336 a ČSN 06 0310</div><div class="muted">Datum: ${czDate(p.date)}</div></div>
</section>
<section class="card grid">
  <div><h2>Objednatel</h2><b>${esc(p.client_name || client?.name || "")}</b>${clientIds(client)}<div>${esc(job.address || client?.address || "")}</div></div>
  <div><h2>Otopná soustava</h2><dl>
    <dt>Soustava</dt><dd>${esc(p.system || "otopná soustava")}</dd>
    ${p.source ? `<dt>Zdroj tepla</dt><dd>${esc(p.source)}</dd>` : ""}
    <dt>Teplotní spád</dt><dd>${n1(p.t_flow)} / ${n1(p.t_return)} °C</dd>
    <dt>Plnicí tlak</dt><dd>${n1(p.p_fill)} bar</dd></dl></div>
</section>
<section class="card"><h2>Nastavení</h2><dl>
  ${showRad ? `<dt>Termostatické ventily</dt><dd>${esc(p.valve || "—")}</dd>
  <dt>Tlaková diference na nejvzdálenějším ventilu</dt><dd>${n1(p.dp_valve)} kPa</dd>` : ""}
  <dt>Oběhové čerpadlo</dt><dd>${esc(p.pump || "—")}</dd></dl>
  ${showRad ? `<p class="muted" style="margin:10px 0 0">Přednastavení ventilů je určeno výpočtem z průtoků otopných těles a tlakových ztrát jednotlivých okruhů (kv při xp = 2 K podle technických listů výrobce): nejvzdálenější těleso má největší otevření, bližší menší, aby všechna tělesa dostala svůj průtok.</p>` : ""}
  ${loops.length ? `<p class="muted" style="margin:10px 0 0">Průtoky okruhů podlahového vytápění jsou určeny výpočtem podle ČSN EN 1264-3 z tepelného toku okruhu do místnosti a dolů a z ochlazení vody; okruh s největší tlakovou ztrátou je zcela otevřen, ostatní jsou přiškrceny na průtokoměrech rozdělovače na vypočtený průtok (kv pro ventily s přednastavením).</p>` : ""}
</section>
${showRad ? `<section class="card"><h2>Přednastavení termostatických ventilů</h2><div class="tw"><table class="bt"><thead><tr><th class="r">č.</th><th>Místnost / těleso</th><th class="r">Průtok [l/h]</th><th class="r wide">Δp ventilu [kPa]</th><th class="r wide">kv [m³/h]</th><th class="r">Vypočteno</th><th class="r">Nastaveno</th></tr></thead>
  <tbody>${body}</tbody>${rows.length ? `<tfoot><tr><td></td><td>Celkem</td><td class="r">${Math.round(sumQ).toLocaleString("cs-CZ")}</td><td class="wide"></td><td class="wide"></td><td></td><td></td></tr></tfoot>` : ""}</table></div>
${loops.length ? `</section>` : ""}` : ""}
${loops.length ? `<section class="card"><h2>Podlahové vytápění – průtoky okruhů na rozdělovači</h2><div class="tw"><table class="bt"><thead><tr><th class="r">č.</th><th>Okruh / místnost</th><th class="r wide">Délka [m]</th><th class="r wide">Δp okruhu [kPa]</th><th class="r wide">kv [m³/h]</th><th class="r">Vypočteno [l/min]</th><th class="r">Nastaveno [l/min]</th></tr></thead>
  <tbody>${loopBody}</tbody></table></div>` : ""}
  ${diff ? `<p class="muted" style="margin:10px 0 0">* Nastaveno jinak než podle výpočtu (upřesněno na místě).</p>` : ""}
  <p style="margin:14px 0 0">${p.vent === "1" ? `Soustava napuštěna a odvzdušněna, ${[showRad && rows.length ? "ventily přednastaveny podle tabulky" : "", loops.length ? "průtoky okruhů podlahového vytápění nastaveny na průtokoměrech rozdělovače" : ""].filter(Boolean).join(", ") || "ventily přednastaveny podle tabulky"}, oběhové čerpadlo nastaveno, funkce ověřena.` : "Kontrola po napuštění a odvzdušnění zatím nebyla potvrzena."}${p.note ? " " + esc(p.note) : ""}</p>
  <p style="margin:10px 0 0"><span class="res ${ok ? "ok" : "wait"}">${ok ? "Hydraulické vyvážení PROVEDENO" : "Rozpracováno"}</span></p>
</section>
<section class="card grid">
  ${signBlock("Vyvážení provedl", p.sign_tech, p.tech || s.owner_name || "", p.tech_cert || s.tech_cert || "")}
  ${signBlock("Za objednatele", p.sign_client, p.client_name || client?.name || "", "")}
</section>
<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button></div>
</main></body></html>`;
}

// ---- Protokol o funkčním zátopu podlahového vytápění (ČSN EN 1264-4): the supply temperature day by day ----
const ymdPlus = (d, n) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  if (!m) return "";
  const x = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
  return x.toISOString().slice(0, 10);
};
const dayDiff = (a, b) => {
  const pa = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(a || "")), pb = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(b || ""));
  return pa && pb ? Math.round((Date.UTC(+pb[1], +pb[2] - 1, +pb[3]) - Date.UTC(+pa[1], +pa[2] - 1, +pa[3])) / 864e5) : null;
};
function renderZatop({ job, client, p, settings: s }) {
  const title = "Protokol o funkčním zátopu podlahového vytápění";
  const days = p.days || [], ok = p.result === "ok", age = dayDiff(p.screed_date, p.start_date);
  const body = days.map((d, i) => {
    const dt = ymdPlus(p.start_date, i);
    const note = esc(d.note || "");
    return `<tr><td class="r">${i + 1}</td><td><span class="dt">${dt ? czDate(dt) : "—"}</span>${note ? `<span class="nar">${note}</span>` : ""}</td><td class="r">${n1(d.plan)}</td><td class="r">${n1(d.real)}</td><td class="wide">${note}</td></tr>`;
  }).join("");
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} — ${esc(s.firm || "Váš Instalatér")}</title>
<style>
${BASE_CSS(brandOf(s))}
.res{display:inline-block;border-radius:999px;padding:6px 14px;font-weight:800;font-size:16px}
.res.ok{background:#E3F1E8;color:#1F5C38;border:1px solid #2F7D4F}
.res.wait{background:#FFF7ED;color:#9A3412;border:1px solid #FDBA74}
dl{display:grid;grid-template-columns:fit-content(45%) minmax(0,1fr);gap:4px 16px;margin:0}
dt{color:#5B6470}dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.tw{overflow-x:auto}
.dt{white-space:nowrap}
.nar{display:none;color:#5B6470;font-size:12px;font-weight:400}
/* On a phone the note moves under the date, so the planned and measured temperatures stay in view */
@media (max-width:560px){.wide{display:none}.nar{display:block}.zt td,.zt th{padding-left:4px;padding-right:4px}.zt th.r{white-space:normal}}
@media print{td,th{font-size:12px;padding:5px 4px}.wide{display:table-cell}.nar{display:none}}
</style></head>
<body><main>
<section class="card head">${firmBlock(s)}
  <div style="text-align:right"><div style="font-weight:800;font-size:18px">${title}</div><div class="muted">dle ČSN EN 1264-4</div><div class="muted">Datum: ${czDate(p.date)}</div></div>
</section>
<section class="card grid">
  <div><h2>Objednatel</h2><b>${esc(p.client_name || client?.name || "")}</b>${clientIds(client)}<div>${esc(job.address || client?.address || "")}</div></div>
  <div><h2>Podlahové vytápění</h2><dl>
    <dt>Soustava</dt><dd>${esc(p.system || "podlahové vytápění")}</dd>
    ${p.source ? `<dt>Zdroj tepla</dt><dd>${esc(p.source)}</dd>` : ""}
    <dt>Potěr</dt><dd>${esc(p.screed || "—")}</dd>
    ${p.screed_date ? `<dt>Potěr položen</dt><dd>${czDate(p.screed_date)}</dd>` : ""}
    ${p.start_date ? `<dt>Zahájení zátopu</dt><dd>${czDate(p.start_date)}${age != null ? ` (${age} dní po položení potěru)` : ""}</dd>` : ""}
    ${p.p_pour != null && p.p_pour !== "" ? `<dt>Tlak v potrubí při lití potěru</dt><dd>${n1(p.p_pour)} bar</dd>` : ""}
    <dt>Nejvyšší teplota přívodu</dt><dd>${n1(p.t_max)} °C</dd></dl></div>
</section>
<section class="card"><h2>Průběh zátopu – teplota přívodní vody</h2><div class="tw"><table class="zt"><thead><tr><th class="r">Den</th><th>Datum</th><th class="r">Plán [°C]</th><th class="r">Skutečnost [°C]</th><th class="wide">Poznámka</th></tr></thead>
  <tbody>${body}</tbody></table></div>
  <p class="muted" style="margin:10px 0 0">Postup: 3 dny teplota přívodu 25 °C, poté zvyšování o 5 °C denně na nejvyšší návrhovou teplotu přívodu, která se udržuje 4 dny (ČSN EN 1264-4, technické podklady výrobce). Funkční zátop ověřuje funkci podlahového vytápění, není to vysoušecí ohřev: připravenost potěru k pokládce nášlapné vrstvy (zbytkovou vlhkost) posoudí pokládající firma.</p>
  <p style="margin:14px 0 0">${p.vent === "1" ? "Zátop proveden podle tabulky, soustava bez netěsností, všechny okruhy funkční, tlak v soustavě v pořádku." : "Zátop dosud nebyl dokončen."}${p.note ? " " + esc(p.note) : ""}</p>
  <p style="margin:10px 0 0"><span class="res ${ok ? "ok" : "wait"}">${ok ? "Funkční zátop PROVEDEN" : "Rozpracováno"}</span></p>
</section>
<section class="card grid">
  ${signBlock("Zátop provedl", p.sign_tech, p.tech || s.owner_name || "", p.tech_cert || s.tech_cert || "")}
  ${signBlock("Za objednatele", p.sign_client, p.client_name || client?.name || "", "")}
</section>
<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button></div>
</main></body></html>`;
}

// Shared with the calculation report (shared/calc-report.js) and the záloha and dobropis pages (shared/money-docs.js)
export { esc, kc, czDate, czDateTime, plusDays, brandOf, firmBlock, clientIds, billAddr, workPlace, BASE_CSS };
