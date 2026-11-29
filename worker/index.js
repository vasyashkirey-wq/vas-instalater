// Cloudflare Worker for vasinstalater.online.
// Static pages, photos, the 404 pages and the HTTP headers (src/_headers) are
// served by Cloudflare straight from the built _site folder. This script runs
// only for /api/* (see "run_worker_first" in wrangler.jsonc): it handles the
// website form, which sends each request to Telegram.
import { onRequestPost as sendLead } from "../functions/api/lead.js";

const json = (body, status, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/lead") {
      if (request.method === "POST") return sendLead({ request, env });
      return json({ success: false, reason: "method" }, 405, { allow: "POST" });
    }
    if (pathname.startsWith("/api/")) return json({ success: false, reason: "not-found" }, 404);
    return env.ASSETS.fetch(request);
  }
};
