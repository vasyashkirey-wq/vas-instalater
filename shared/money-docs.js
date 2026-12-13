// Client-facing pages (Czech) for the advance invoice (zálohová faktura) and the credit note (dobropis).
// Opened from the link the plumber sends; the client can pay by QR, print or save as PDF.
import { esc, kc, czDate, brandOf, firmBlock, clientIds, billAddr, workPlace, BASE_CSS, spayd } from "./public-act.js";

const page = (title, s, body, qr) => `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — ${esc(s.firm || "Váš Instalatér")}</title>
<style>
${BASE_CSS(brandOf(s))}
.total{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;font-size:16px}
.total b{font-size:28px}
.paid{display:inline-block;background:#E3F1E8;color:#1F5C38;border:1px solid #2F7D4F;border-radius:999px;padding:4px 12px;font-weight:700}
.void{display:inline-block;background:#F3F4F1;color:#5B6470;border:1px solid #B9BFB8;border-radius:999px;padding:4px 12px;font-weight:700}
.pay{display:flex;gap:20px;align-items:center;flex-wrap:wrap}
#qr{width:180px;height:180px;flex:none}
#qr svg{width:100%;height:100%}
.note{background:#FFF8F3;border:1px solid #F3D9C4;border-radius:12px;padding:10px 14px}
</style></head>
<body><main>
${body}
<div class="actions"><button class="btn" onclick="window.print()">Vytisknout / uložit PDF</button></div>
</main>
${qr ? `<script src="/app/vendor/qrcode.js"></script><script>
(function(){var el=document.getElementById('qr');var q=qrcode(0,'M');q.addData(el.dataset.spayd);q.make();el.innerHTML=q.createSvgTag({cellSize:4,margin:2,scalable:true});})();
</script>` : ""}
</body></html>`;

const parties = (job, client) => `<section class="card grid">
  <div><h2>Odběratel</h2><b>${esc(client?.name || "")}</b>${clientIds(client)}<div>${esc(billAddr(job, client))}</div><div class="muted">${esc(client?.phone || "")}</div></div>
  <div><h2>Zakázka</h2><b>${esc(job.title || "")}</b>${workPlace(job, client)}<div class="muted">${job.start_at ? "Termín: " + czDate(job.start_at) : ""}</div></div>
</section>`;

// Záloha: a request for an advance payment. Not a tax document; the final invoice deducts it once it is paid.
// A záloha nobody paid before the final invoice was issued is void (the invoice asks for the whole sum).
export function renderDeposit({ job, client, settings: s }) {
  const total = (job.work_total || 0) + (job.mat_total || 0);
  const paid = !!job.deposit_paid_at;
  const replaced = !paid && !!job.invoice_no;
  const vs = `9${String(job.deposit_no || "").replace(/\D/g, "")}`.slice(0, 10);
  const qr = !paid && !replaced && job.deposit > 0 && s.iban ? spayd({ iban: s.iban, amount: job.deposit, vs, msg: `Zaloha ${job.deposit_no}` }) : "";
  const methods = { qr: "QR platbou", cash: "hotově", card: "kartou", transfer: "převodem" };
  const body = `<section class="card head">
  ${firmBlock(s)}
  <div style="text-align:right"><div style="font-weight:800;font-size:18px">Zálohová faktura č. ${esc(job.deposit_no || "")}</div>
    <div class="muted">Vystaveno: ${czDate(job.deposit_at)}</div>
    ${paid ? `<div style="margin-top:6px"><span class="paid">Zaplaceno ${esc(methods[job.deposit_method] || "")} ${czDate(job.deposit_paid_at)}</span></div>`
      : replaced ? `<div style="margin-top:6px"><span class="void">Nahrazeno fakturou č. ${esc(job.invoice_no)}</span></div>`
      : `<div class="muted">Splatnost: ${czDate(job.deposit_due)}</div>`}</div>
</section>
${parties(job, client)}
<section class="card">
  <h2>Záloha</h2>
  <table><tbody>
    <tr><td>Záloha na zakázku „${esc(job.title || "")}“ (materiál a práce)</td><td class="r">${kc(job.deposit)}</td></tr>
    ${total > 0 ? `<tr><td class="muted">Předpokládaná cena celé zakázky podle rozpočtu</td><td class="r muted">${kc(total)}</td></tr>` : ""}
  </tbody></table>
  <div class="total"><span>${paid ? "Zaplaceno" : "Záloha k úhradě"}</span><b>${kc(job.deposit)}</b></div>
  <p class="muted" style="margin:8px 0 0">Zálohová faktura není daňovým dokladem. Zaplacená záloha se odečte v konečné faktuře po dokončení práce.${s.dph === "1" ? "" : " Nejsem plátce DPH."}</p>
  ${replaced ? `<p class="note" style="margin:10px 0 0">Tato záloha nebyla uhrazena a byla nahrazena konečnou fakturou č. ${esc(job.invoice_no)}. Neplaťte ji prosím — částku najdete ve faktuře.</p>` : ""}
</section>
${qr ? `<section class="card pay"><div id="qr" data-spayd="${esc(qr)}" role="img" aria-label="QR platba"></div>
  <div><h2>QR platba</h2><div>Naskenujte kód v aplikaci své banky.</div>
  <div class="muted">Účet: ${esc(s.account || s.iban)}<br>Variabilní symbol: ${esc(vs)}<br>Částka: ${kc(job.deposit)}</div></div></section>` : ""}`;
  return page(`Zálohová faktura ${job.deposit_no || ""}`, s, body, qr);
}

// Dobropis (opravný doklad): lowers an issued invoice. If the invoice was already paid, we return the difference.
export function renderCredit({ job, client, credit: c, credits, settings: s }) {
  const total = (job.work_total || 0) + (job.mat_total || 0);
  const before = credits.filter((x) => x.id < c.id).reduce((t, x) => t + x.amount, 0);
  const after = total - before - c.amount;
  const methods = { cash: "hotově", card: "na kartu", transfer: "převodem" };
  const body = `<section class="card head">
  ${firmBlock(s)}
  <div style="text-align:right"><div style="font-weight:800;font-size:18px">Opravný doklad – dobropis č. ${esc(c.no)}</div>
    <div class="muted">Vystaveno: ${czDate(c.created_at)}</div>
    <div class="muted">K faktuře č. ${esc(job.invoice_no || "")} ze dne ${czDate(job.done_at)}</div>
    ${c.refund_at ? `<div style="margin-top:6px"><span class="paid">Vráceno ${kc(c.refund_amount)} ${esc(methods[c.refund_method] || "")} ${czDate(c.refund_at)}</span></div>` : ""}</div>
</section>
${parties(job, client)}
<section class="card">
  <h2>Oprava faktury</h2>
  <table><tbody>
    <tr><td>Původní částka faktury č. ${esc(job.invoice_no || "")}</td><td class="r">${kc(total - before)}</td></tr>
    <tr><td>Snížení: ${esc(c.reason)}</td><td class="r">−${kc(c.amount)}</td></tr>
  </tbody></table>
  <div class="total"><span>Částka faktury po opravě</span><b>${kc(after)}</b></div>
  <p class="muted" style="margin:8px 0 0">${s.dph === "1" ? "" : "Nejsem plátce DPH. "}Pokud jste fakturu již uhradili, rozdíl vám vrátíme.</p>
</section>`;
  return page(`Dobropis ${c.no}`, s, body, "");
}
