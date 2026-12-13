// Where a request came from. The website form sends the ad parameters of the visit (utm_*, the name of a click id
// such as gclid — never its value) and the site the visitor came from; this turns them into one channel for the
// app's report. Jobs typed in by hand get their channel from a list in the app.
export const LEAD_SOURCES = ["web", "google", "google_ads", "meta", "seznam", "referral", "repeat", "offline", "other"];

// For the Telegram message (Czech, like the rest of it)
export const LEAD_CZ = {
  web: "Web (přímo)", google: "Google (vyhledávání, Mapy)", google_ads: "Reklama Google", meta: "Facebook / Instagram",
  seznam: "Seznam / Firmy.cz", referral: "Doporučení", repeat: "Stálý zákazník", offline: "Auto, leták, cedule", other: "Jiné"
};

const CLICKS = ["gclid", "gbraid", "wbraid", "fbclid", "sznclid", "msclkid"];
// A link or QR code on printed material (flyer, car, sign, business card): utm_medium=print|offline|qr or one of these utm_source names.
// Whole words only, so a source like "autoservis" stays "other".
const OFFLINE_MEDIUM = /^(print|offline|qr|qr_?code|flyer|let[aá]k)$/;
const OFFLINE_SOURCE = /^(let[aá]k|let[aá]ky|flyer|cedule|auto|vizitk[ay]|plak[aá]t|qr)$/;
const low = (v) => String(v ?? "").trim().toLowerCase();
const short = (v, n = 100) => String(v ?? "").replace(/[<>&"'\u0000-\u001f]/g, "").trim().slice(0, n);
const hostOf = (v) => {
  const s = low(v);
  if (!s) return "";
  try { return new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, ""); } catch { return ""; }
};

// f: { source, medium, campaign, content, term, click, ref } as sent by the form (any of them may be missing)
export function classifyLead(f = {}, ownHost = "") {
  const s = low(f.source), m = low(f.medium), click = CLICKS.includes(low(f.click)) ? low(f.click) : "";
  let ref = hostOf(f.ref);
  if (ref && ownHost && (ref === ownHost.replace(/^www\./, "") || ref.endsWith("." + ownHost.replace(/^www\./, "")))) ref = "";
  const paid = /(^|[_-])(cpc|ppc|paid|ads?|display|banner|retargeting|remarketing|pmax|search_ads)([_-]|$)/.test(m) || /^(cpc|ppc|paid.*)$/.test(m);
  const info = {};
  for (const k of ["source", "medium", "campaign", "content", "term"]) if (f[k]) info[k] = short(f[k]);
  if (click) info.click = click;
  if (ref) info.ref = ref;

  let src;
  if (["gclid", "gbraid", "wbraid"].includes(click) || (/google|adwords|gads/.test(s) && paid)) src = "google_ads";
  else if (OFFLINE_MEDIUM.test(m) || OFFLINE_SOURCE.test(s)) src = "offline"; // explicit print tags win over the referrer
  else if (click === "fbclid" || /^(fb|ig|meta)$|facebook|instagram|messenger/.test(s) || /(^|\.)(facebook|instagram|messenger)\.com$|^fb\.com$|^l\.facebook\.com$/.test(ref)) src = "meta";
  else if (click === "sznclid" || /seznam|sklik|firmy|mapy/.test(s) || /(^|\.)(seznam|firmy|mapy)\.cz$|(^|\.)mapy\.com$/.test(ref)) src = "seznam";
  else if (/^(gbp|gmb)$|google/.test(s) || /(^|\.)google\.[a-z.]{2,6}$/.test(ref)) src = "google";
  else if (s || ref || click) src = "other";
  else src = "web";
  return { src, info: Object.keys(info).length ? info : null };
}
