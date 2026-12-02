// Cloudflare Worker for vasinstalater.online.
// Static pages, photos, the 404 pages, the staff app (/app/) and the HTTP headers
// (src/_headers) are served by Cloudflare straight from the built _site folder.
// This script runs only for /api/* (see "run_worker_first" in wrangler.jsonc):
//   /api/lead   — the website form: saves the request to the app and notifies phones / Telegram
//   /api/app/*  — the staff app's server (login, jobs, estimates, team…)
//   /api/slots  — free time windows for online booking and the «Dnes ještě přijedeme» badge
import { onRequestPost as sendLead } from "../functions/api/lead.js";
import { onRequest as appApi } from "../functions/api/app/[[path]].js";
import { ensureSchema } from "../lib/db-migrate.js";
import { publicSlots } from "../shared/booking.js";

const json = (body, status, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const waitUntil = (p) => ctx.waitUntil(p);

    if (env.DB) {
      try {
        await ensureSchema(env.DB);
      } catch (e) {
        console.log("DB migration failed", e && e.stack);
        if (pathname.startsWith("/api/app")) return json({ error: "База даних ще не готова, спробуйте за хвилину" }, 503);
      }
    }

    if (pathname === "/api/lead") {
      if (request.method === "POST") return sendLead({ request, env, waitUntil });
      return json({ success: false, reason: "method" }, 405, { allow: "POST" });
    }
    if (pathname === "/api/app" || pathname.startsWith("/api/app/")) {
      const path = pathname.slice("/api/app/".length).split("/").filter(Boolean);
      return appApi({ request, env, params: { path }, waitUntil });
    }
    if (pathname === "/api/slots" && request.method === "GET") {
      if (!env.DB) return json({ booking: false, today_free: false, days: [] }, 200);
      try {
        // Short cache at the edge: fresh enough for booking, and a busy page doesn't hit the database on every view
        return json(await publicSlots(env.DB), 200, { "cache-control": "public, max-age=30" });
      } catch (e) {
        console.log("slots failed", e && e.message);
        return json({ booking: false, today_free: false, days: [] }, 200);
      }
    }
    if (pathname.startsWith("/api/")) return json({ success: false, reason: "not-found" }, 404);
    return env.ASSETS.fetch(request);
  }
};
