// Starts the real Worker locally (wrangler dev) with an empty, throw-away database
// and photo storage, so tests never touch the developer's own local data.
// Needs a built site (npm run build) because static pages come from _site.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export const OWNER_CODE = "test-owner-code";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// vars: extra Worker variables for this run, e.g. { ANTHROPIC_API_KEY: "test" }
export async function startServer({ vars = {} } = {}) {
  if (!existsSync(join(ROOT, "_site/index.html"))) throw new Error("No built site in _site — run `npm run build` first");
  const [port, inspector] = [await freePort(), await freePort()];
  const dir = mkdtempSync(join(tmpdir(), "vi-test-"));
  const child = spawn("npx", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector),
    "--persist-to", dir, "--var", `OWNER_SETUP_CODE:${OWNER_CODE}`, ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]), "--log-level", "warn", "--show-interactive-dev-session=false"], {
    cwd: ROOT,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", CI: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;

  const stop = async () => {
    if (child.exitCode === null) {
      try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
      await new Promise((r) => { const t = setTimeout(r, 3000); child.once("exit", () => { clearTimeout(t); r(); }); });
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
    }
    rmSync(dir, { recursive: true, force: true });
  };

  // Ready when the app server answers (the first request also creates the tables)
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(`${base}/api/app/auth/state`);
      if (r.ok) return { base, stop, log: () => log };
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  await stop();
  throw new Error(`wrangler dev did not start:\n${log}`);
}
