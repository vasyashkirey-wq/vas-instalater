// Works (before/after photos) and reviews published from the staff app on the home page of the website.
// The client gives consent on the page of his own invoice and handover protocol; the owner then decides
// what goes on the site. The Worker adds the published items to the static home page as it is served
// (HTMLRewriter), so they are in the HTML for visitors and for Google, without rebuilding the site.
// Nothing here ever shows the client's address or full name: a district and a signature the client chose.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const SHOW_MAX = 6;   // newest items of each kind on the page
const TTL = 60_000;          // what this Worker instance read stays fresh for a minute

let memo = { at: 0, data: null };
export function invalidateShowcase() { memo = { at: 0, data: null }; }

// Only what is published, has the client's consent, belongs to a job that is not in the trash
// and (for works) whose photos still exist as JPEG.
export async function loadShowcase(db, { fresh = false } = {}) {
  if (!fresh && memo.data && Date.now() - memo.at < TTL) return memo.data;
  const photoOk = (col) => `(s.${col} IS NULL OR EXISTS (SELECT 1 FROM photos p WHERE p.id = s.${col} AND p.job_id = s.job_id AND p.content_type = 'image/jpeg'))`;
  const works = (await db.prepare(
    `SELECT s.id, s.title_cz, s.title_ua, s.title_en, s.area, s.photo_before, s.photo_after, s.published_at FROM showcase s JOIN jobs j ON j.id = s.job_id
     WHERE s.kind = 'work' AND s.status = 'published' AND s.consent_at IS NOT NULL AND j.deleted_at IS NULL AND s.photo_after IS NOT NULL
       AND ${photoOk("photo_before")} AND ${photoOk("photo_after")}
     ORDER BY s.published_at DESC, s.id DESC LIMIT ${SHOW_MAX}`
  ).all()).results;
  const reviews = (await db.prepare(
    `SELECT s.id, s.stars, s.text, s.name, s.area, s.created_at FROM showcase s JOIN jobs j ON j.id = s.job_id
     WHERE s.kind = 'review' AND s.status = 'published' AND s.consent_at IS NOT NULL AND j.deleted_at IS NULL AND length(trim(COALESCE(s.text, ''))) > 0
     ORDER BY s.created_at DESC, s.id DESC LIMIT ${SHOW_MAX}`
  ).all()).results;
  memo = { at: Date.now(), data: { works, reviews } };
  return memo.data;
}

// Is this photo on the website right now? (the public photo address works only then)
export async function isPublicPhoto(db, id) {
  const r = await db.prepare(
    `SELECT p.* FROM photos p JOIN showcase s ON s.job_id = p.job_id AND (s.photo_before = p.id OR s.photo_after = p.id) JOIN jobs j ON j.id = p.job_id
     WHERE p.id = ? AND s.kind = 'work' AND s.status = 'published' AND s.consent_at IS NOT NULL AND j.deleted_at IS NULL AND p.content_type = 'image/jpeg' LIMIT 1`
  ).bind(id).first();
  return r || null;
}

const photoUrl = (id) => `/api/app/public/web/foto/${id}`;

// The same markup as the CMS cards in src/_includes/home.njk; the words come from the page itself (data-l-*)
export function workCard(w, lang, L) {
  const name = w[`title_${lang}`] || w.title_cz || "";
  const ph = (id, label) => id
    ? `<figure class="ba-item"><button type="button" class="zoom" data-zoom data-caption="${esc(label)}: ${esc(name)}" aria-label="${esc(L.zoom)}: ${esc(label)} – ${esc(name)}"><img src="${photoUrl(id)}" alt="${esc(label)}: ${esc(name)}" loading="lazy" decoding="async"></button><figcaption class="ba-tag">${esc(label)}</figcaption></figure>`
    : `<figure class="ba-item"><div class="ph">${esc(label)}</div><figcaption class="ba-tag">${esc(label)}</figcaption></figure>`;
  return `<article class="work" data-sc-id="${w.id}"><div class="ba">${ph(w.photo_before, L.before)}${ph(w.photo_after, L.after)}</div>` +
    `<div class="work-body"><b>${esc(name)}</b>${w.area ? `<span>${esc(w.area)}</span>` : ""}</div></article>`;
}

export function reviewCard(r, L) {
  const n = Math.min(5, Math.max(1, Number(r.stars) || 5));
  const d = new Date(String(r.created_at || "").slice(0, 10) + "T12:00:00Z");
  const date = isNaN(d) ? "" : new Intl.DateTimeFormat(L.locale || "cs-CZ", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
  const small = [r.area, L.src, date].filter((x) => x && String(x).trim()).join(" · ");
  const name = String(r.name || "").trim() || "—";
  return `<figure class="review" data-sc-id="${r.id}"><span class="stars" role="img" aria-label="${esc(String(L.stars || "{n} / 5").replace("{n}", n))}">${"★".repeat(n)}<span class="star-off">${"★".repeat(5 - n)}</span></span>` +
    `<blockquote><p>${esc(r.text).replace(/\r?\n/g, "<br>")}</p></blockquote>` +
    `<figcaption><span class="avatar" aria-hidden="true">${esc(name[0].toUpperCase())}</span><span class="who"><b>${esc(name)}</b><small>${esc(small)}</small></span></figcaption></figure>`;
}

// The static home page with the published items put in. Without items (or on any error) the page goes out as built.
export function withShowcase(res, data, lang) {
  const works = data.works || [], reviews = data.reviews || [];
  if (!works.length && !reviews.length) return res;
  const unhide = { element(el) { el.removeAttribute("hidden"); } };
  let rw = new HTMLRewriter();
  if (works.length) {
    rw = rw.on("#realizace", unhide).on('[data-sc-nav="realizace"]', unhide).on('[data-sc="works"]', {
      element(el) {
        const L = { before: el.getAttribute("data-l-before"), after: el.getAttribute("data-l-after"), zoom: el.getAttribute("data-l-zoom") };
        el.prepend(works.map((w) => workCard(w, lang, L)).join(""), { html: true });
      }
    });
  }
  if (reviews.length) {
    rw = rw.on("#recenze", unhide).on('[data-sc-nav="recenze"]', unhide).on("[data-sc-note]", unhide).on('[data-sc="reviews"]', {
      element(el) {
        const L = { stars: el.getAttribute("data-l-stars"), src: el.getAttribute("data-l-src"), locale: el.getAttribute("data-l-locale") };
        el.prepend(reviews.map((r) => reviewCard(r, L)).join(""), { html: true });
      }
    });
  }
  const out = rw.transform(res);
  const h = new Headers(out.headers);
  h.delete("etag"); h.delete("last-modified"); h.delete("content-length");
  h.set("cache-control", "no-cache");
  return new Response(out.body, { status: out.status, statusText: out.statusText, headers: h });
}
