// «Пошук моделі в інтернеті» (Розрахунок → бойлер, котел…): the server asks Claude with web search.
// A local stand-in for the Anthropic API answers here, so the whole path is tested without paying:
// the request the server sends, a paused search that continues, the answer with sources,
// saving the result for 90 days, and clear messages when the key, the credit or the search fails.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startServer, OWNER_CODE } from "./helpers/server.mjs";

const QUERY = "Drazice Ohřívač vody 2200 W, 200 l";
const SHEET = {
  name: "Dražice OKCE 200 S/2,2 kW", type: "elektrický", volume_l: 200, element_kw: 2.2, coil_kw: null, coil_area_m2: null,
  max_pressure_bar: 6, connections: "G 3/4\"", price_czk: null, notes: null,
  sources: [{ title: "Družstevní závody Dražice", url: "https://www.dzd.cz/okce-200-s" }]
};

// ---------- the stand-in API ----------
const requests = [];
const replies = [];
let mock, mockUrl, srv, cookie;

function message(content, stop_reason, extra = {}) {
  return { status: 200, body: { id: `msg_${requests.length}`, type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, stop_sequence: null, container: null, usage: { input_tokens: 1000, output_tokens: 200 }, ...extra } };
}
const apiError = (status, type, msg) => ({ status, body: { type: "error", error: { type, message: msg } }, headers: { "retry-after-ms": "1" } });

before(async () => {
  mock = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      requests.push({ path: req.url, headers: req.headers, body: JSON.parse(raw || "{}") });
      const r = replies.shift() || apiError(500, "api_error", "no reply prepared in the test");
      res.writeHead(r.status, { "content-type": "application/json", "request-id": "req_test", ...(r.headers || {}) });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  mockUrl = `http://127.0.0.1:${mock.address().port}`;
  srv = await startServer({ vars: { ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: mockUrl } });
  const r = await fetch(`${srv.base}/api/app/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Test", phone: "+420 777 222 333", password: "heslo-hledani", setup_code: OWNER_CODE })
  });
  cookie = r.headers.get("set-cookie").match(/vi_s=[^;]*/)[0];
});
after(async () => { await srv?.stop(); mock?.close(); });

let searches = 0; // searches that reached the API side (saved answers don't count)
async function lookup(query = QUERY, kind = "bojler") {
  const r = await fetch(`${srv.base}/api/app/lookup`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ kind, query }) });
  return { status: r.status, data: await r.json() };
}

// ---------- tests ----------
test("a search that pauses continues and returns the data sheet with its sources", async () => {
  const first = [{ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "Dražice OKCE 200 2,2 kW" } }];
  replies.push(message(first, "pause_turn", { container: { id: "container_abc", expires_at: "2026-12-05T16:00:00Z" } }));
  replies.push(message([
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", url: "https://www.dzd.cz/okce-200-s", title: "OKCE 200 S", encrypted_content: "x", page_age: null }] },
    { type: "text", text: "Here is the sheet:\n" + JSON.stringify(SHEET), citations: [{ type: "web_search_result_location", url: "https://www.dzd.cz/okce-200-s", title: "OKCE 200 S", cited_text: "200 l, 2,2 kW", encrypted_index: "x" }] }
  ], "end_turn"));
  const r = await lookup(); searches++;
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.volume_l, 200);
  assert.equal(r.data.element_kw, 2.2);
  assert.deepEqual(r.data.sources, SHEET.sources, "the same page is listed once");

  assert.equal(requests.length, 2);
  const [a, b] = requests;
  assert.match(a.path, /^\/v1\/messages/);
  assert.equal(a.headers.authorization, "Bearer test-key", "the key goes only to the API");
  assert.match(a.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
  assert.equal(a.body.model, "claude-opus-5-5");
  assert.equal(a.body.max_tokens, 16000, "room for thinking and the answer");
  assert.deepEqual(a.body.output_config, { effort: "medium" });
  assert.deepEqual(a.body.tools, [{ type: "web_search_20260318", name: "web_search", max_uses: 5 }]);
  assert.equal(a.body.fallbacks, "default");
  assert.equal(a.body.messages.length, 1);
  assert.match(a.body.messages[0].content, /Drazice Ohřívač vody 2200 W, 200 l/);
  assert.equal(a.body.container, undefined);
  // The paused part goes back unchanged, in the same container
  assert.equal(b.body.messages.length, 2);
  assert.deepEqual(b.body.messages[1], { role: "assistant", content: first });
  assert.equal(b.body.container, "container_abc");
});

test("the same model again comes from the saved answer, without paying", async () => {
  const before = requests.length;
  for (const q of [QUERY, "  drazice ohřívač VODY 2200 w,   200 L "]) {
    const r = await lookup(q);
    assert.equal(r.status, 200);
    assert.equal(r.data.cached, true, q);
    assert.equal(r.data.volume_l, 200);
  }
  assert.equal(requests.length, before, "no new request to the API");
});

test("key, credit and overload problems are explained in plain words", async () => {
  replies.push(apiError(401, "authentication_error", "invalid x-api-key"));
  let r = await lookup("Model A"); searches++;
  assert.equal(r.status, 502);
  assert.match(r.data.error, /Ключ Anthropic не підходить/);

  replies.push(apiError(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."));
  r = await lookup("Model B"); searches++;
  assert.match(r.data.error, /credit balance is too low/);
  assert.match(r.data.error, /поповніть баланс/);

  const before = requests.length;
  for (let i = 0; i < 3; i++) replies.push(apiError(429, "rate_limit_error", "Rate limited"));
  r = await lookup("Model C"); searches++;
  assert.match(r.data.error, /перевантажений/);
  assert.equal(requests.length - before, 3, "tried again twice before giving up");
});

test("a declined search or an answer without data asks to fill in by hand", async () => {
  replies.push(message([], "refusal"));
  let r = await lookup("Model D"); searches++;
  assert.equal(r.status, 502);
  assert.match(r.data.error, /Впишіть дані вручну/);

  replies.push(message([{ type: "text", text: "I could not find this model." }], "end_turn"));
  r = await lookup("Model E"); searches++;
  assert.equal(r.status, 502);
  assert.match(r.data.error, /Не вдалося знайти дані/);
  assert.equal((await lookup("Model E")).data.cached, undefined, "failures are not saved");
  searches++;
});

test("one person can run at most 30 paid searches an hour", async () => {
  while (searches < 30) {
    replies.push(message([{ type: "text", text: JSON.stringify({ ...SHEET, name: `M${searches}` }) }], "end_turn"));
    assert.equal((await lookup(`Model ${searches}`)).status, 200);
    searches++;
  }
  const before = requests.length;
  const r = await lookup("Model 31");
  assert.equal(r.status, 429);
  assert.equal(requests.length, before, "the 31st search is not sent");
  assert.equal((await lookup(QUERY)).data.cached, true, "saved answers still work");
});
