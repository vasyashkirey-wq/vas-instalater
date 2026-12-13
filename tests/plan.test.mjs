// «План будинку»: the plan from sizes (src/app/plan.js) without a browser. Heat loss of a room from the plan
// (ČSN EN 12831 simplified, unheated spaces by ČSN 06 0210), walls shared by rooms, the automatic checks,
// snapping, the templates, the drawings, the photo straightening and the laser meter frames.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctxVm = { window: {} };
vm.createContext(ctxVm);
vm.runInContext(readFileSync(new URL("../src/app/plan.js", import.meta.url), "utf8"), ctxVm);
const VP = ctxVm.window.VI_PLAN;

const U = { wall: 0.3, win: 1.2, door: 1.5, roof: 0.2, floor: 0.4, inner: 1.0 };
const house = (rooms, more = {}) => ({ rooms, te: -12, U, tb: 0.05, H: 2.8, kind: "house", roof: "attic", levels: [0], ...more });
const room = (id, x, y, w, l, more = {}) => ({ id, name: id, g: [{ x, y, w, l }], h: 2.6, t: 20, level: 0, ext: {}, op: [], ...more });
const near = (a, b, eps = 0.5) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
// Floor on the ground by hand: ČSN EN 12831 H_T,ig = fg1·fg2·A·U_equiv·Gw, U_equiv of the slab by ČSN EN ISO 13370
// (λ = 2,0 W/(m·K), Rsi = 0,17, Rse = 0,04 m²K/W), θm,e = 4,3 °C (Praha, ČSN 38 3350) unless given
const groundW = ({ A, P, U, w = 0.3, ti = 20, te = -12, tm = 4.3 }) => {
  const B = A / (0.5 * P), dt = w + 2.0 * (0.17 + (1 / U - 0.17 - 0.04) + 0.04);
  const ue = dt < B ? (2 * 2.0) / (Math.PI * B + dt) * Math.log((Math.PI * B) / dt + 1) : 2.0 / (0.457 * B + dt);
  return 1.45 * ((ti - tm) / (ti - te)) * A * ue * 1.0 * (ti - te);
};

test("a free-standing room: walls, window, attic, ground, thermal bridges and air, counted by hand", () => {
  const r = room("Obývák", 0, 0, 4, 5, { op: [{ id: "w", k: "0t", pos: 1, w: 1.5, h: 1.5, t: "win" }] });
  const q = VP.loss(r, house([r]));
  // Δθ = 20 − (−12) = 32 K; walls (4+5)·2·2,8 = 50,4 m² − window 2,25 m²
  near(q.wall, 48.15 * 0.3 * 32);
  near(q.win, 2.25 * 1.2 * 32);
  // attic without heating: θ = θe + 9 = −3 °C (ČSN 06 0210), b = 23/32
  near(q.roof, 20 * 0.2 * (23 / 32) * 32);
  // floor on the ground: B′ = 20 / (0,5 · 18) = 2,22 m, dt = 0,3 + 2·(1/0,4) = 5,3 m ≥ B′ → U_equiv = 2 / (0,457·2,22 + 5,3) = 0,317;
  // fg2 = (20 − 4,3) / 32 = 0,491 → 1,45 · 0,491 · 20 · 0,317 · 32 = 144 W
  near(q.floor, groundW({ A: 20, P: 18, U: 0.4 }));
  near(q.floor, 144.2, 0.1);
  // ΔUtb · Σ(A·b) of the envelope (walls + windows + roof) · Δθ
  near(q.bridges, 0.05 * (50.4 + 20 * 23 / 32) * 32);
  // ventilation 0,34 · n · V · Δθ
  near(q.air, 0.34 * 0.5 * 20 * 2.6 * 32);
  near(q.total, 462.24 + 86.4 + 92 + 144.18 + 103.64 + 282.88, 1);
  assert.equal(q.outLen, 18);
  assert.equal(q.winA, 2.25);
});

test("rooms that touch share a wall: heat goes only from the warmer one, nothing leaks outside there", () => {
  const bath = room("Koupelna", 0, 0, 2, 3, { t: 24 });
  const bed = room("Ložnice", 2, 0, 4, 3);
  const all = [bath, bed];
  const pb = VP.pieces(bath, all).filter((p) => p.kind === "room");
  assert.equal(pb.length, 1, "the bathroom sees the bedroom behind its right wall");
  assert.equal(pb[0].room.id, "Ložnice");
  near(pb[0].len, 3, 0.01);
  const qb = VP.loss(bath, house(all)), qr = VP.loss(bed, house(all));
  const inner = qb.items.filter((i) => i.cls === "int");
  // 3 m × 2,8 m × U inner 1,0 × (24 − 20) K
  near(inner.reduce((s, i) => s + i.q, 0), 3 * 2.8 * 1.0 * 4, 0.1);
  assert.equal(qr.items.filter((i) => i.cls === "int").length, 0, "the colder bedroom loses nothing to the bathroom");
  assert.equal(qr.outLen, 4 + 3 + 4, "the shared wall is not an outer wall");
});

test("a flat: neighbours at 20 °C take nothing, the staircase by the floor, nothing through the floor and ceiling", () => {
  const r = room("Pokoj", 0, 0, 4, 4, { ext: { "0l": "nb", "0r": "nb", "0b": "stair" } });
  const ctx = { ...house([r]), kind: "flat", flat: { above: "nb", below: "nb", fl: 1 } };
  const q = VP.loss(r, ctx);
  assert.equal(q.roof, 0);
  assert.equal(q.floor, 0);
  const st = q.items.find((i) => i.cls === "stair");
  // ground floor staircase 0 °C (ČSN 06 0210): b = 20 / 32, the inner wall U
  near(st.b, 20 / 32, 0.001);
  assert.equal(st.U, 1.0);
  assert.ok(!q.items.some((i) => i.cls === "nb"), "a heated neighbour flat: no loss");
  // higher up the staircase is warmer: +3 °C on floors 2–4, +6 °C from the 5th
  assert.equal(VP.thetaOf("stair", { ...ctx, flatFl: 3 }, 0), 3);
  assert.equal(VP.thetaOf("stair", { ...ctx, flatFl: 6 }, 0), 6);
  assert.equal(VP.thetaOf("cellar", ctx, 0), 5);
  assert.equal(VP.thetaOf("garage", ctx, 0), -3);
});

test("two storeys: the part of a ground floor room under the upper storey loses nothing upwards", () => {
  const low = room("Dole", 0, 0, 6, 4), up = room("Nahoře", 0, 0, 3, 4, { level: 1 });
  const ctx = house([low, up], { levels: [0, 1] });
  const q = VP.loss(low, ctx);
  // 12 m² are covered by the room above; the other 12 m² are a flat roof (exterior)
  const roof = q.items.filter((i) => i.el === "roof");
  assert.equal(roof.length, 1);
  near(roof[0].A, 12, 0.01);
  assert.equal(roof[0].cls, "out");
  // the upper room: its own floor stands on the heated room below — no loss there
  assert.equal(VP.loss(up, ctx).floor, 0);
});

test("checks: overlapping rooms, a forgotten gap, a living room without a window, a lone room", () => {
  const a = room("Kuchyně", 0, 0, 4, 4), b = room("Pokoj", 3.5, 0, 4, 4);
  const codes = (all) => VP.checks(all, house(all)).map((c) => c.code);
  assert.ok(codes([a, b]).includes("overlap"));
  const c = room("Ložnice", 4.6, 0, 4, 4, { op: [{ id: "w", k: "0t", pos: 1, w: 1.2, h: 1.5, t: "win" }] });
  const d = room("Obývák", 0, 0, 4, 4, { op: [{ id: "w", k: "0t", pos: 1, w: 1.2, h: 1.5, t: "win" }] });
  assert.ok(codes([d, c]).includes("gap"), "0,6 m between two rooms is reported");
  assert.ok(codes([a]).includes("nowin"));
  const e = room("Sklad", 20, 20, 2, 2, { nh: true });
  assert.ok(codes([d, room("Chodba", 4, 0, 2, 4, { t: 15 }), e]).includes("island"));
});

test("dragging snaps to the neighbour's wall, otherwise to a 5 cm grid", () => {
  const a = room("A", 0, 0, 4, 4), b = room("B", 4.3, 0, 3, 4);
  const mv = VP.snapMove(b, [a, b], -0.18, 0.02);
  assert.equal(mv.dx, -0.3, "stuck to the right wall of A");
  assert.equal(mv.sx, true);
  const free = VP.snapMove(b, [a, b], 3.03, 0);
  assert.equal(free.sx, false);
  near(free.dx, 3.05, 0.001);
});

test("templates: every one is a clean plan with plausible heat loss per m²", () => {
  for (const t of VP.TEMPLATES) {
    const rooms = t.rooms(), levels = t.floors > 1 ? [0, 1] : [0];
    const ctx = house(rooms, { kind: t.kind, flat: t.flat, roof: t.roof || "attic", levels });
    const bad = VP.checks(rooms, ctx).filter((c) => ["overlap", "gap", "island", "small"].includes(c.code));
    assert.equal(bad.length, 0, `${t.k}: ${JSON.stringify(bad)}`);
    const heated = rooms.filter((r) => !r.nh), area = heated.reduce((s, r) => s + VP.area(r), 0);
    const total = heated.reduce((s, r) => s + VP.loss(r, ctx).total, 0), wm2 = total / area;
    assert.ok(wm2 > 15 && wm2 < 90, `${t.k}: ${Math.round(wm2)} W/m²`);
    const svg = VP.drawPlan(rooms, { level: 0, width: 760, doc: true, cz: true, ctx });
    assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
    assert.equal((svg.match(/data-room="/g) || []).length, VP.onLevel(rooms, 0).length);
  }
});

test("radiators stand under windows; without an outer wall — along a wall, not in the middle of the room", () => {
  const living = room("Pokoj", 0, 0, 5, 4, { op: [{ id: "w", k: "0t", pos: 1.5, w: 2, h: 1.5, t: "win" }] });
  const [p] = VP.radPoints(living, [living], 1);
  near(p.x, 2.5, 0.01);
  near(p.y, 0.12, 0.01);
  const hall = room("Předsíň", 0, 0, 4, 2, { ext: { "0t": "nb", "0r": "nb", "0b": "stair", "0l": "nb" }, op: [{ id: "d", k: "0b", pos: 1, w: 0.9, h: 2, t: "door" }] });
  const [h] = VP.radPoints(hall, [hall], 1);
  assert.ok(h.y < 0.2 || h.y > 1.8 || h.x < 0.2 || h.x > 3.8, `by a wall: ${JSON.stringify(h)}`);
  assert.ok(!(h.y > 1.8), "not on the wall with the door");
});

test("a heater dragged on the plan: the nearest wall of its room, in the middle under a window, out of a door; the others take the places left", () => {
  const P = room("P", 0, 0, 5, 4, { op: [{ id: "w", k: "0t", pos: 1.5, w: 2, h: 1.5, t: "win" }, { id: "d", k: "0b", pos: 1, w: 0.9, h: 2, t: "door" }] });
  const all = [P];
  // near the window (within 15 cm of it) — in its middle, 12 cm inside the wall face
  const w = VP.radSnap(P, all, { x: 2.2, y: 0.4 });
  assert.equal(w.p.key, "0t"); assert.ok(w.win);
  near(w.x, 2.5, 0.001); near(w.y, 0.12, 0.001); near(w.len, 2, 0.001); near(w.wall, 5, 0.001);
  // by the right wall — stays where it was let go, on the wall
  const r = VP.radSnap(P, all, { x: 4.7, y: 2 });
  assert.equal(r.o, "v"); near(r.x, 4.88, 0.001); near(r.y, 2, 0.001); assert.ok(!r.win);
  // let go in the door (1,0–1,9 m of the bottom wall) — moved along the wall off it, 5 cm from its edge
  const d = VP.radSnap(P, all, { x: 1.4, y: 3.9 });
  assert.equal(d.p.key, "0b"); near(d.y, 3.88, 0.001);
  near(d.x - d.len / 2, 1.9 + 0.05, 0.001);
  // the real length: 1 m fits on the 3 m free part; 3,5 m does not — the longest free part is drawn and reported
  const q = VP.radPoints({ ...P, radAt: [{ x: 1.4, y: 3.9 }] }, all, 1)[0];
  assert.ok(q.own); assert.equal(q.key, "0b"); assert.equal(q.n, 1);
  const f1 = VP.radFit(P, all, q, 1);
  assert.ok(f1.fits); near(f1.len, 1, 0.001); near(f1.free, 3, 0.001); assert.ok(f1.x - 0.5 >= 1.95 - 1e-6 && f1.x + 0.5 <= 4.95 + 1e-6, `off the door and the corner: ${f1.x}`);
  const f2 = VP.radFit(P, all, q, 3.5);
  assert.ok(!f2.fits); near(f2.len, 3, 0.001); near(f2.free, 3, 0.001); near(f2.wall, 5, 0.001);
  // a heater set by hand keeps its place; the one the program places takes the window
  const two = VP.radPoints({ ...P, radAt: [null, { x: 4.7, y: 2 }] }, all, 2);
  assert.ok(!two[0].own && two[0].win && two[0].key === "0t");
  assert.ok(two[1].own && two[1].key === "0r");
  // the window taken by hand — the other goes to the next wall, never on top of it and never into the middle of the room
  const taken = VP.radPoints({ ...P, radAt: [{ x: 2.2, y: 0.4 }] }, all, 2);
  assert.ok(taken[0].own && taken[0].win);
  assert.ok(!taken[1].own && taken[1].key && taken[1].key !== "0t", JSON.stringify(taken[1]));
  // three heaters, none by hand: the window, then the longest walls, each at its own place
  const three = VP.radPoints(P, all, 3);
  assert.equal(new Set(three.map((x) => x.key + ":" + x.t)).size, 3);
  assert.ok(three.every((x) => x.key), "all at walls");
});

test("heaters on the drawing: draggable with a finger-size target while editing, red when too long for the wall; in DXF at their real size", () => {
  const P = room("P", 0, 0, 5, 4, { op: [{ id: "w", k: "0t", pos: 1.5, w: 2, h: 1.5, t: "win" }] });
  const marks = [
    { id: "rad:P:0", x: 2.5, y: 0.12, kind: "rad", o: "h", n: -1, len: 1, dp: 0.1, text: "22-600×1000", dxf: "22-600×1000 · 1 234 W" },
    { id: "rad:P:1", x: 4.88, y: 2, kind: "rad", o: "v", n: 1, len: 3, dp: 0.047, bad: true, text: "10-300×3000", dxf: "10-300×3000" },
  ];
  const edit = VP.drawPlan([P], { level: 0, width: 400, mode: "heat", marks });
  for (const id of ["rad:P:0", "rad:P:1"]) {
    const g = edit.match(new RegExp(`<g data-eq="${id}"[^>]*><rect [^>]*width="([\\d.]+)" height="([\\d.]+)" fill="transparent"`));
    assert.ok(g, id);
    assert.ok(Number(g[1]) >= 36 && Number(g[2]) >= 36, `a finger-size target: ${g[1]}×${g[2]}`);
  }
  assert.equal((edit.match(/stroke="#B91C1C"/g) || []).length, 1, "only the heater too long for its wall is red");
  const doc = VP.drawPlan([P], { level: 0, width: 400, doc: true, cz: true, marks });
  assert.doesNotMatch(doc, /data-eq=/, "nothing to drag in a document");

  const { ents } = readDxf(VP.toDxf([P], [{ level: 0, title: "T", lines: [], marks }], { ctx: { wt: 0.3 } }));
  const on = ents.filter((e) => (e.g.find((x) => x[0] === 8) || [])[1] === "T-TELESA");
  const boxes = [];
  for (let i = 0; i < on.length; i++) if (on[i].type === "POLYLINE") {
    const v = [];
    for (let j = i + 1; j < on.length && on[j].type === "VERTEX"; j++) v.push({ x: Number(on[j].g.find((x) => x[0] === 10)[1]), y: Number(on[j].g.find((x) => x[0] === 20)[1]) });
    const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
    boxes.push({ w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  assert.equal(boxes.length, 2, "one outline per heater");
  // in mm: the length along the wall and the real depth of the type (22 — 100 mm, 10 — 47 mm)
  near(boxes[0].w, 1000, 0.6); near(boxes[0].h, 100, 0.6);
  near(boxes[1].h, 3000, 0.6); near(boxes[1].w, 47, 0.6);
  // 4 cm off the wall face (brackets): measured against each other — the top heater spans x 2,0–3,0 m and y 0,04–0,14 m,
  // the right one x 4,913–4,96 m (the face at 5 m) and y 0,5–3,5 m; DXF is in mm with y upwards
  near(boxes[1].x1 - boxes[0].x0, 4960 - 2000, 0.6);
  near(boxes[0].y1 - boxes[1].y1, 500 - 40, 0.6);
  const texts = on.filter((e) => e.type === "TEXT").map((e) => ({ t: e.g.find((x) => x[0] === 1)[1], rot: Number((e.g.find((x) => x[0] === 50) || [0, 0])[1]) }));
  assert.deepEqual(texts.map((x) => x.t), ["22-600\\U+00D71000 \\U+00B7 1 234 W", "10-300\\U+00D73000"]);
  assert.equal(texts[1].rot, 90, "along a vertical wall");
});

test("drawings: dimensions in mm in the document, labels never on top of each other", () => {
  const rooms = VP.TEMPLATES.find((t) => t.k === "f2kk").rooms();
  const svg = VP.drawPlan(rooms, { level: 0, width: 760, doc: true, cz: true, names: {}, marks: [
    { x: 7, y: 4.5, kind: "stack", text: "stoupačka DN 110" }, { x: 7, y: 4.5, kind: "fx", text: "WC Um" }, { x: 7.1, y: 4.5, kind: "meter", text: "vodoměr" }
  ] });
  assert.ok(svg.includes(">8400<"), "the overall size 8,4 m is written as 8400");
  const ys = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*paint-order="stroke">(stoupačka DN 110|WC Um|vodoměr)</g)].map((m) => Number(m[2]));
  assert.equal(ys.length, 3);
  assert.equal(new Set(ys).size, 3, `three labels at one place are moved apart: ${ys}`);
  const iso = VP.drawIso({ width: 600, cz: true, lines: [{ pts: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3 }], label: "HT 110" }], marks: [], floors: [] });
  assert.ok(iso.includes("HT 110"));
});

test("photo of a paper plan: the 4 corners are straightened onto a rectangle", () => {
  const src = [{ x: 10, y: 12 }, { x: 205, y: 30 }, { x: 190, y: 160 }, { x: 25, y: 140 }];
  const dst = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 70 }, { x: 0, y: 70 }];
  const H = VP.homography(src, dst);
  src.forEach((p, i) => { const q = VP.applyH(H, p.x, p.y); near(q.x, dst[i].x, 1e-6); near(q.y, dst[i].y, 1e-6); });
  // a 4 × 4 picture: the left half black, the right half white; straightened 1:1 it stays the same
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = x < 2 ? 0 : 255, o = (y * 4 + x) * 4; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255; }
  const out = VP.warp({ width: 4, height: 4, data }, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], 4, 4);
  assert.equal(out.data[(1 * 4 + 0) * 4], 0);
  assert.ok(out.data[(1 * 4 + 2) * 4 + 0] > 120, "right half stays light");
  assert.equal(VP.homography([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }], dst), null, "corners on one line are refused");
});

test("laser meters: Bosch GLM and Leica DISTO frames give metres; nonsense is ignored; no Bluetooth — a clear message", async () => {
  const f = new DataView(new ArrayBuffer(16));
  [0xC0, 0x55, 0x10, 0x06].forEach((b, i) => f.setUint8(i, b));
  f.setFloat32(7, 3.457, true);
  assert.equal(VP.parseBosch(f), 3.457);
  f.setUint8(2, 0x11);
  assert.equal(VP.parseBosch(f), null, "another kind of frame");
  const l = new DataView(new ArrayBuffer(4));
  l.setFloat32(0, 2.105, true);
  assert.equal(VP.parseLeica(l), 2.105);
  l.setFloat32(0, -1, true);
  assert.equal(VP.parseLeica(l), null);
  await assert.rejects(VP.laserConnect(() => {}, {}), /Bluetooth/);
});

test("external dimensions (ČSN 73 0540-4): outer corners add the wall thickness, an internal wall half of its own", () => {
  const r = room("A", 0, 0, 4, 5);
  const inner = VP.loss(r, house([r], { roof: "out" }));
  const ext = VP.loss(r, house([r], { roof: "out", wt: 0.4 }));
  near(inner.wall, 18 * 2.8 * 0.3 * 32);
  // outer perimeter 2·(4,8 + 5,8) = 21,2 m; the slab under the walls belongs to the roof and the floor: 4,8 · 5,8 = 27,84 m²
  near(ext.wall, 21.2 * 2.8 * 0.3 * 32);
  near(ext.roof, 27.84 * 0.2 * 32);
  // the ground slab in outer sizes too: A = 27,84 m², P = 21,2 m, w = 0,4 m
  near(ext.floor, groundW({ A: 27.84, P: 21.2, U: 0.4, w: 0.4 }));
  // a neighbour on the right: its wall counts to the axis (+0,075 m), the shared wall itself takes nothing (both 20 °C)
  const a = room("a", 0, 0, 4, 5), b = room("b", 4, 0, 3, 5);
  const qa = VP.loss(a, house([a, b], { roof: "out", wt: 0.4, wi: 0.15 }));
  near(qa.outLen, 4.475 * 2 + 5.8, 0.001);
  near(qa.roof, 4.475 * 5.8 * 0.2 * 32);
});

test("mansard: the slope is roof, under it only the knee wall, the gables lose the triangle, the room less air", () => {
  const r = room("M", 0, 0, 4, 5, { sl: { k: 1.2, a: 45, s: ["0t", "0b"] } });
  const s = VP.slopeOf(r);
  // (2,6 − 1,2) / tan 45° = 1,4 m of slope on both long sides
  near(s.sides["0t"].d, 1.4, 1e-9);
  near(s.proj, 2 * 4 * 1.4, 1e-9);
  near(s.roof, 2 * 4 * 1.4 * Math.SQRT2, 1e-9);
  near(s.vol, 2 * 4 * (1.4 * 1.4 - 1.4 * 1.4 / 2), 1e-9);
  const q = VP.loss(r, house([r], { roof: "out" }));
  // walls: knee walls 2·4·(1,2 + 0,2 slab) + gables 2·(5·2,8 − 2·0,98)
  near(q.wall, (2 * 4 * 1.4 + 2 * (5 * 2.8 - 2 * 0.98)) * 0.3 * 32);
  // roof: slopes 15,84 m² + flat ceiling 20 − 11,2 m²
  near(q.roof, (2 * 4 * 1.4 * Math.SQRT2 + 8.8) * 0.2 * 32);
  near(q.vol, 20 * 2.6 - 7.84, 1e-6);
  near(q.air, 0.34 * 0.5 * 44.16 * 32);
  // no slopes ticked — nothing changes
  assert.equal(VP.slopeOf(room("N", 0, 0, 4, 5, { sl: { k: 1, a: 45, s: [] } })), null);
});

test("U from layers (ČSN EN ISO 6946): Rsi + Σ d/λ + Rse, own λ, empty layers ignored, norms of ČSN 73 0540-2", () => {
  const u = VP.uLayers([{ m: "omvc", d: 1.5 }, { m: "p30", d: 30 }, { m: "eps", d: 15 }, { m: "omvc", d: 1 }], "wall");
  near(u.R, 0.13 + 0.015 / 0.99 + 0.30 / 0.245 + 0.15 / 0.039 + 0.01 / 0.99 + 0.04, 1e-9);
  near(u.U, 0.190, 0.001);
  assert.equal(u.rows.length, 4);
  near(VP.uLayers([{ m: "own", d: 20, lam: 0.04 }], "roof").U, 1 / (0.10 + 5 + 0.04), 1e-9);
  assert.equal(VP.uLayers([{ m: "omvc", d: 0 }], "wall").U, null);
  assert.deepEqual([...VP.UN.wall], [0.30, 0.25]);
  for (const m of VP.MATS) assert.ok(m[3] > 0.01 && m[3] < 2 && m[4] > 0, m[0]);
});

test("pipe sizes are written on the routes of the drawing, on the longest straight piece", () => {
  const r = room("A", 0, 0, 6, 4);
  const svg = VP.drawPlan([r], { level: 0, width: 400, lines: [{ pts: [{ x: 0.5, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 2 }], c: "#C2410C", label: "16×2" }] });
  assert.match(svg, />16×2</);
  // too short a route — no label
  assert.doesNotMatch(VP.drawPlan([r], { level: 0, width: 400, lines: [{ pts: [{ x: 1, y: 1 }, { x: 1.2, y: 1 }], label: "16×2" }] }), />16×2</);
});

// ---------- DXF for designers (AutoCAD R12, ASCII) ----------
// A small reader: group code / value pairs, sections, the layer table, polylines closed by SEQEND
function readDxf(txt) {
  const lines = txt.split("\r\n");
  assert.equal(lines.pop(), "", "ends with CRLF");
  assert.equal(lines.length % 2, 0, "pairs of lines");
  const pairs = [];
  for (let i = 0; i < lines.length; i += 2) {
    assert.match(lines[i], /^\d{1,4}$/, `group code at line ${i + 1}: ${lines[i]}`);
    pairs.push([Number(lines[i]), lines[i + 1]]);
  }
  const sections = {}, ents = [];
  let sec = null, cur = null;
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0 && v === "SECTION") { sec = pairs[++i][1]; sections[sec] = []; continue; }
    if (c === 0 && v === "ENDSEC") { sec = null; continue; }
    if (c === 0 && v === "EOF") { assert.equal(i, pairs.length - 1, "EOF is last"); break; }
    if (!sec) assert.fail(`outside a section: ${c} ${v}`);
    if (c === 0) { cur = { type: v, g: [] }; sections[sec].push(cur); if (sec === "ENTITIES") ents.push(cur); }
    else cur?.g.push([c, v]);
  }
  for (const c of [10, 20, 11, 21, 40, 50, 51]) for (const e of ents) for (const [k, v] of e.g) if (k === c) assert.ok(Number.isFinite(Number(v)), `${e.type} ${k}=${v}`);
  return { sections, ents, pairs };
}

test("DXF: walls, openings, rooms, dimensions, pipes and devices on named layers; Czech letters as \\U+ codes", () => {
  const rooms = VP.TEMPLATES.find((t) => t.k === "f2kk").rooms();
  const names = Object.fromEntries(rooms.map((r) => [r.id, r.name === "Ванна" ? "Koupelna" : r.name === "Вітальня з кухнею" ? "Obývací pokoj s kuchyní" : "Pokoj"]));
  const lvl = rooms[0].level || 0;
  const bath = rooms.find((r) => r.name === "Ванна") || rooms[0];
  const c = VP.center(bath);
  const sheets = [
    { level: lvl, title: "Půdorys bytu – vytápění", lines: [{ pts: [{ x: 0.5, y: 0.5 }, { x: 3, y: 0.5 }, { x: 3, y: 2 }], ly: "supply", label: "16×2" }, { pts: [{ x: 0.6, y: 0.6 }, { x: 3.1, y: 0.6 }], ly: "ret" }],
      marks: [{ x: 3, y: 2, kind: "rad", o: "h", len: 1, text: "22-600×1000" }, { x: 0.5, y: 0.5, kind: "boiler", label: "K", text: "zdroj tepla" }], hatch: { [bath.id]: true } },
    { level: lvl, title: "Půdorys bytu – vodovod a kanalizace", lines: [{ pts: [{ x: c.x, y: c.y }, { x: c.x + 1, y: c.y }], ly: "cold" }, { pts: [{ x: c.x, y: c.y + 0.2 }, { x: c.x + 1, y: c.y + 0.2 }], ly: "sewer" }],
      marks: [{ x: c.x + 1, y: c.y, kind: "stack", text: "stoupačka DN 110" }, { x: c.x, y: c.y, kind: "meter", label: "V" }, { x: c.x, y: c.y + 0.4, kind: "fx" }] }
  ];
  const txt = VP.toDxf(rooms, sheets, { names, ctx: { wt: 0.3 }, stamp: { firm: "Váš Instalatér", object: "Nováková, Říčany", date: "6. 12. 2026", author: "Petro Zeikan", number: "TZ-7" } });
  assert.match(txt, /^0\r\nSECTION\r\n2\r\nHEADER\r\n9\r\n\$ACADVER\r\n1\r\nAC1009\r\n/, "R12 header");
  assert.doesNotMatch(txt, /[^\x00-\x7F]/, "pure ASCII");
  const { sections, ents } = readDxf(txt);
  assert.deepEqual(Object.keys(sections), ["HEADER", "TABLES", "ENTITIES"]);
  const layers = new Set(sections.TABLES.filter((t) => t.type === "LAYER").map((t) => t.g.find((x) => x[0] === 2)[1]));
  for (const l of ["A-STENA-OBVOD", "A-STENA-VNITR", "A-OTVORY", "A-MISTNOST", "A-KOTY", "T-PRIVOD", "T-ZPATECKA", "V-STUDENA", "K-KANALIZACE", "ZARIZENI", "POPIS", "RAZITKO"]) assert.ok(layers.has(l), l);
  const ltypes = new Set(sections.TABLES.filter((t) => t.type === "LTYPE").map((t) => t.g.find((x) => x[0] === 2)[1]));
  for (const t of sections.TABLES.filter((t) => t.type === "LAYER")) assert.ok(ltypes.has(t.g.find((x) => x[0] === 6)[1]), "layer line type defined");
  // every entity sits on a defined layer; polylines: VERTEX… then SEQEND
  let open = false;
  for (const e of ents) {
    const ly = e.g.find((x) => x[0] === 8);
    assert.ok(ly && layers.has(ly[1]), `${e.type} on ${ly && ly[1]}`);
    if (e.type === "POLYLINE") { assert.ok(!open); open = true; }
    else if (e.type === "VERTEX") assert.ok(open, "vertex inside a polyline");
    else if (e.type === "SEQEND") { assert.ok(open); open = false; }
    else assert.ok(!open, `${e.type} inside a polyline`);
  }
  assert.ok(!open);
  const on = (ly, type) => ents.filter((e) => e.g.some((x) => x[0] === 8 && x[1] === ly) && (!type || e.type === type));
  const texts = ents.filter((e) => e.type === "TEXT").map((e) => e.g.find((x) => x[0] === 1)[1]);
  // outer walls: wide polylines (40 = wall thickness 300 mm), inner wall faces: lines
  assert.ok(on("A-STENA-OBVOD", "POLYLINE").length >= 4);
  assert.ok(on("A-STENA-OBVOD", "POLYLINE").every((e) => e.g.some((x) => x[0] === 40 && x[1] === "300")));
  assert.ok(on("A-STENA-VNITR", "LINE").length >= 2);
  assert.ok(on("A-OTVORY", "ARC").length >= 1, "door swings");
  // the routes and devices
  assert.equal(on("T-PRIVOD", "POLYLINE").length, 1);
  assert.equal(on("T-ZPATECKA", "POLYLINE").length, 1);
  assert.equal(on("V-STUDENA", "POLYLINE").length, 1);
  assert.equal(on("K-KANALIZACE", "POLYLINE").length, 1);
  assert.ok(on("T-PODLAHA", "POLYLINE").length >= 1, "floor heating meander");
  assert.ok(on("ZARIZENI", "CIRCLE").length >= 2);
  // Czech letters: Obývací → Ob\U+00FDvac\U+00ED; °C → \U+00B0C
  assert.ok(texts.includes("Ob\\U+00FDvac\\U+00ED pokoj s kuchyn\\U+00ED"));
  assert.ok(texts.some((t) => /\\U\+00B0C$/.test(t)), "room temperature");
  assert.ok(texts.includes("16\\U+00D72"), "pipe size on the route");
  assert.ok(texts.includes("P\\U+016Fdorys bytu \\U+2013 vyt\\U+00E1p\\U+011Bn\\U+00ED"), "sheet title");
  assert.ok(texts.includes("TZ-7/V2"), "title block number per sheet");
  assert.ok(texts.includes("Petro Zeikan"));
  // dimension chains in mm: the overall width of the flat
  const bb = VP.bbox(VP.onLevel(rooms, lvl));
  assert.ok(texts.includes(String(Math.round((bb.x1 - bb.x0) * 1000))), "overall size");
  // the second sheet stands to the right of the first one: x of its title > the first plan
  const titles = on("POPIS", "TEXT").filter((e) => /^P\\U\+016Fdorys/.test(e.g.find((x) => x[0] === 1)[1])).map((e) => Number(e.g.find((x) => x[0] === 10)[1]));
  assert.equal(titles.length, 2);
  assert.ok(titles[1] - titles[0] > (bb.x1 - bb.x0) * 1000, "sheets side by side");
  // the header extents cover every point of the drawing
  const num = (k, re) => Number(txt.match(re)[1]);
  const x0 = num(0, /\$EXTMIN\r\n10\r\n(-?[\d.]+)/), x1 = num(0, /\$EXTMAX\r\n10\r\n(-?[\d.]+)/);
  for (const e of ents) for (const [k, v] of e.g) if (k === 10 && e.type !== "POLYLINE") assert.ok(Number(v) >= x0 - 1 && Number(v) <= x1 + 1, `${e.type} x ${v} in ${x0}…${x1}`);
});

test("devices on the plan: a symbol for every kind, draggable only while editing, on the ZARIZENI layer in DXF; floor-heating feeds on T-PODLAHA", () => {
  const rooms = VP.TEMPLATES.find((t) => t.k === "f2kk").rooms();
  const lvl = rooms[0].level || 0;
  for (const k of Object.keys(VP.EQ)) {
    assert.match(VP.eqSym(k, 50, 50, VP.eqLab(k, true)), /<(rect|circle|path)/, k);
    assert.match(VP.eqIcon(k, 34, VP.eqLab(k)), /^<svg viewBox="0 0 40 30"/, k);
    assert.ok(VP.EQ[k].ua && VP.EQ[k].cz && VP.eqLab(k) && !/[А-Яа-яІіЇїЄє]/.test(VP.eqLab(k, true) + VP.EQ[k].cz), k);
    assert.match(VP.legendIcon("eq:" + k, 1, 9), /scale\(/, k);
  }
  for (const k of Object.keys(VP.SRC)) assert.ok(VP.SRC[k].lab[1] && !/[А-Яа-яІіЇїЄє]/.test(VP.SRC[k].lab[1] + VP.SRC[k].cz), k);
  for (const k of ["src", "wat", "stack"]) assert.match(VP.eqIcon(k, 34, "K"), /<svg/, k);
  const marks = [{ id: "e1", x: 1, y: 1, kind: "eq", eq: "mfh", label: "RÚT", text: "6 vývodů" }, { id: "src", x: 0.5, y: 0.5, kind: "boiler", label: "TČ" },
    { x: 2, y: 1, kind: "rad", v: "ladder", o: "h", len: 0.6 }, { x: 2.5, y: 1, kind: "rad", v: "el", o: "h", len: 0.6 }, { x: 3, y: 1, kind: "riser", fc: "#1D5FA8" }];
  const edit = VP.drawPlan(rooms, { level: lvl, width: 400, mode: "heat", marks });
  assert.match(edit, /data-eq="e1"/);
  assert.match(edit, /data-eq="src"/);
  assert.match(edit, /fill="#1D5FA8"/, "a water riser is blue");
  const doc = VP.drawPlan(rooms, { level: lvl, width: 400, doc: true, cz: true, marks, legend: [["eq:mfh", "rozdělovač"], ["ladder", "žebřík"]] });
  assert.doesNotMatch(doc, /data-eq=/, "a document has nothing to drag");
  assert.match(doc, />RÚT</);
  const { ents } = readDxf(VP.toDxf(rooms, [{ level: lvl, title: "T", lines: [{ pts: [{ x: 0, y: 0 }, { x: 1, y: 0 }], ly: "fsup" }, { pts: [{ x: 0, y: 0.1 }, { x: 1, y: 0.1 }], ly: "fret" }], marks }], { ctx: { wt: 0.3 } }));
  const on = (ly) => ents.filter((e) => (e.g.find((x) => x[0] === 8) || [])[1] === ly);
  assert.ok(on("T-PODLAHA").length >= 2, "floor heating feed and return on their layer");
  assert.ok(on("ZARIZENI").some((e) => e.type === "TEXT" && e.g.some((x) => x[0] === 1 && x[1] === "R\\U+00DAT")), "the manifold's letters");
  assert.ok(on("V-STUDENA").some((e) => e.type === "CIRCLE"), "a water riser on the water layer");
});

test("DXF: a door swing is a quarter circle at the hinge; an L-shaped room has no notch in the outer wall", () => {
  const r = room("L", 0, 0, 4, 4, { g: [{ x: 0, y: 0, w: 4, l: 4 }, { x: 4, y: 0, w: 3, l: 2 }], op: [{ id: "d", k: "0b", pos: 1, w: 0.9, h: 2, t: "door" }] });
  const { ents } = readDxf(VP.toDxf([r], [{ level: 0, title: "L", lines: [], marks: [] }], { ctx: { wt: 0.4 } }));
  const arcs = ents.filter((e) => e.type === "ARC");
  assert.equal(arcs.length, 1);
  const g = Object.fromEntries(arcs[0].g.map(([k, v]) => [k, Number(v)]));
  assert.equal(g[40], 900, "radius = door width");
  assert.equal(((g[51] - g[50]) % 360 + 360) % 360, 90, "a quarter");
  // outer wall bands: wide polylines 400 mm; the corner at (4,2) between the two rectangles is closed
  const bands = ents.filter((e, i) => e.type === "POLYLINE" && e.g.some((x) => x[0] === 8 && x[1] === "A-STENA-OBVOD")).length;
  assert.ok(bands >= 6, `${bands} bands`);
  assert.equal(ents.filter((e) => e.type === "LINE" && e.g.some((x) => x[0] === 8 && x[1] === "A-STENA-VNITR")).length, 0, "the two rectangles of one room have no wall between them");
});

test("a door between rooms: kept once in the room it opens into, seen from both sides — heat loss, heaters, drawing and DXF", () => {
  // inside sizes: a 15 cm wall between the hall and the bathroom; the door opens into the hall
  const hall = room("Předsíň", 0, 0, 4, 2, { t: 15, op: [{ id: "d", k: "0b", pos: 1, w: 0.7, h: 1.97, t: "door" }] });
  const bath = room("Koupelna", 0, 2.15, 4, 2.5, { t: 24 });
  const all = [hall, bath];
  const x = VP.opOther(hall, hall.op[0], all);
  assert.equal(x.room, bath);
  assert.equal(x.key, "0t");
  near(x.len, 0.7, 1e-9);
  assert.equal(VP.opOther(bath, { k: "0b", pos: 1, w: 1 }, all), null, "the outer wall has no room behind it");
  const inner = VP.innerDoors(all);
  assert.equal(inner.length, 1);
  assert.deepEqual([inner[0].room.id, inner[0].other.id, inner[0].w], ["Předsíň", "Koupelna", 0.7]);
  // the bathroom's wall to the hall carries the hall's door
  const pb = VP.pieces(bath, all).find((p) => p.kind === "room");
  const on = VP.opsOn(bath, pb);
  assert.equal(on.length, 1);
  assert.deepEqual([on[0].shared, on[0].owner.id, VP.r2(on[0].a), VP.r2(on[0].b)], [true, "Předsíň", 1, 1.7]);
  assert.equal(VP.opsOn(hall, VP.pieces(hall, all).find((p) => p.kind === "room"))[0].shared, undefined, "in the hall it is its own door");
  // heat loss of the warmer bathroom: the door at U door, the wall to the hall smaller by the door (24 → 15 °C, Δθ 9 K)
  const q = VP.loss(bath, house(all));
  const door = q.items.find((i) => i.el === "door"), wall = q.items.find((i) => i.el === "wall" && i.cls === "int");
  near(door.A, 0.7 * 1.97, 1e-9);
  near(door.q, 0.7 * 1.97 * 1.5 * 9, 1e-6);
  near(wall.A, 4 * 2.8 - 0.7 * 1.97, 1e-9);
  // a heater dragged into the door: moved along the wall out of it (5 cm off the jamb)
  const sn = VP.radSnap(bath, all, { x: 1.3, y: 2.3 });
  assert.equal(sn.p.kind, "room");
  near(sn.t, 1.75 + 0.6, 1e-9);
  // the drawing: the door after all walls, its opening through the whole wall up to the bathroom's line
  const svg = VP.drawPlan(all, { level: 0, width: 400, mode: "open" });
  const s = Number(svg.match(/data-k="([\d.]+),/)[1]);
  assert.equal((svg.match(/data-op="Předsíň\|d"/g) || []).length, 1);
  assert.ok(svg.lastIndexOf('stroke-linecap="square"') < svg.indexOf('data-op="'), "no wall line drawn over the door");
  const rh = Number(svg.slice(svg.indexOf('data-op="')).match(/<rect [^>]*height="([\d.]+)"/)[1]);
  near(rh, 6 + 0.15 * s, 0.02);
  assert.ok((svg.match(/data-wall="/g) || []).length >= 8, "the walls between rooms can be tapped too");
  // DXF: one swing, the jambs from the hall's wall line to the bathroom's (150 mm), the walls of both rooms open there
  const dxf = (rooms) => readDxf(VP.toDxf(rooms, [{ level: 0, title: "P", lines: [], marks: [] }], { ctx: { wt: 0.3 } })).ents;
  const ents = dxf(all), on8 = (ly) => ents.filter((e) => e.g.some((g) => g[0] === 8 && g[1] === ly));
  const g = (e) => Object.fromEntries(e.g.map(([k, v]) => [k, Number(v)]));
  assert.equal(ents.filter((e) => e.type === "ARC").length, 1, "the door is drawn once");
  const jambs = on8("A-OTVORY").filter((e) => e.type === "LINE").map(g).map((e) => Math.hypot(e[11] - e[10], e[21] - e[20])).filter((l) => l < 500);
  assert.deepEqual(jambs.map(Math.round), [150, 150]);
  assert.equal(on8("A-STENA-VNITR").length, 4, "both wall lines are cut by the door");
  // hinge on the other jamb: the swing turns round the other end of the opening
  const c0 = g(ents.find((e) => e.type === "ARC"))[10];
  hall.op[0].hr = true;
  const c1 = g(dxf(all).find((e) => e.type === "ARC"))[10];
  near(c1 - c0, 700, 0.5);
  assert.notEqual(VP.drawPlan(all, { level: 0, width: 400 }), svg.replace(/ data-op="[^"]*" style="cursor:pointer"/g, ""));
});

test("DXF text: everything outside ASCII becomes \\U+XXXX, line breaks become spaces", () => {
  assert.equal(VP.dxfText("Žluťoučký kůň"), "\\U+017Dlu\\U+0165ou\\U+010Dk\\U+00FD k\\U+016F\\U+0148");
  assert.equal(VP.dxfText("a\nb"), "a b");
  assert.equal(VP.dxfText(null), "");
});

test("floor heating (ČSN EN 1264-4, table 1): what is under the floor and the least R of the insulation under the pipes", () => {
  assert.equal(VP.r1264("heat", -12), 0.75);
  assert.equal(VP.r1264("unh", -12), 1.25);
  assert.equal(VP.r1264("gnd", -18), 1.25, "the ground does not depend on the frost");
  assert.equal(VP.r1264("out", 2), 1.25);
  assert.equal(VP.r1264("out", 0), 1.25);
  assert.equal(VP.r1264("out", -5), 1.5);
  assert.equal(VP.r1264("out", -12), 2.0);
  assert.equal(VP.r1264("out", -15), 2.0);
  // a house: the ground floor stands on the ground; upstairs over a heated room, or partly over the street — the stricter one
  const low = room("Dole", 0, 0, 3, 4), up = room("Nahoře", 0, 0, 3, 4, { level: 1 }), big = room("Nahoře", 0, 0, 6, 4, { level: 1 });
  assert.equal(VP.belowFloor(low, house([low, up], { levels: [0, 1] })).k, "gnd");
  assert.equal(VP.belowFloor(up, house([low, up], { levels: [0, 1] })).k, "heat");
  assert.equal(VP.belowFloor(big, house([low, big], { levels: [0, 1] })).k, "out", "half of the room hangs over the outside");
  // a flat: a heated flat below, a cellar below, a passage below
  const f = room("Pokoj", 0, 0, 4, 4), flat = (below) => ({ ...house([f]), kind: "flat", flat: { above: "nb", below, fl: 2 } });
  assert.equal(VP.belowFloor(f, flat("nb")).k, "heat");
  assert.equal(VP.belowFloor(f, flat("cellar")).k, "unh");
  assert.equal(VP.belowFloor(f, flat("out")).k, "out");
});

// two pieces of pipe of different loops (or far apart in one loop) must neither cross nor run on top of each other
function pipeClash(a, b, c, d) {
  const E = 1e-6, o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  if (((d1 > E && d2 < -E) || (d1 < -E && d2 > E)) && ((d3 > E && d4 < -E) || (d3 < -E && d4 > E))) return "cross";
  if (Math.abs(d1) < E && Math.abs(d2) < E) {
    const ax = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? "x" : "y";
    const lo = Math.max(Math.min(a[ax], b[ax]), Math.min(c[ax], d[ax])), hi = Math.min(Math.max(a[ax], b[ax]), Math.max(c[ax], d[ax]));
    if (hi - lo > 1e-4) return "overlap";
  }
  return null;
}
function loopClashes(loops) {
  const S = loops.map((l) => l.pts.slice(1).map((p, i) => [l.pts[i], p, i])), bad = [];
  for (let i = 0; i < S.length; i++) for (let j = i; j < S.length; j++) for (const s of S[i]) for (const t of S[j]) {
    if (i === j && t[2] - s[2] <= 1) continue;
    const r = pipeClash(s[0], s[1], t[0], t[1]);
    if (r) bad.push(`${r}: loop ${i} piece ${s[2]} × loop ${j} piece ${t[2]}`);
  }
  return bad;
}
const insideRoom = (r, p, tol = 0.012) => r.g.some((g) => p.x >= g.x - tol && p.x <= g.x + g.w + tol && p.y >= g.y - tol && p.y <= g.y + g.l + tol);

test("floor loops (ČSN EN 1264): spiral and meander strips inside the room, no pipe crosses another, each loop in its own box", () => {
  const cases = [
    { r: room("Obývák", 0, 0, 5, 4), o: { at: { x: 0.06, y: 1 }, T: 0.15, n: 3, pat: "spiral" } },
    { r: room("Pokoj", 0, 0, 4.2, 3.6), o: { at: { x: 2, y: 3.54 }, T: 0.1, n: 2, pat: "meander" } },
    { r: room("L", 0, 0, 6, 3, { g: [{ x: 0, y: 0, w: 6, l: 3 }, { x: 0, y: 3, w: 3, l: 3 }] }), o: { at: { x: 5.94, y: 1 }, T: 0.2, n: 3, pat: "meander" } },
    { r: room("U", 0, 0, 7, 3, { g: [{ x: 0, y: 0, w: 7, l: 3 }, { x: 0, y: 3, w: 2, l: 2.5 }, { x: 5, y: 3, w: 2, l: 2.5 }] }), o: { at: { x: 3.5, y: 0.06 }, T: 0.15, n: 4, pat: "spiral" } }
  ];
  for (const { r, o } of cases) {
    const lay = VP.floorLoops(r, o), name = r.name + " " + o.pat;
    assert.equal(lay.loops.length, o.n, name);
    assert.deepEqual(loopClashes(lay.loops), [], name);
    for (const l of lay.loops) {
      assert.ok(l.pts.every((p) => insideRoom(r, p)), `${name}: a pipe outside the room`);
      const b = l.box;
      assert.ok(b.x1 - b.x0 >= 2 * o.T && b.y1 - b.y0 >= 2 * o.T && insideRoom(r, { x: b.x0, y: b.y0 }) && insideRoom(r, { x: b.x1, y: b.y1 }), `${name}: the box of a loop`);
      assert.ok(l.lab.x >= b.x0 && l.lab.x <= b.x1 && l.lab.y >= b.y0 && l.lab.y <= b.y1, `${name}: the label point in its box`);
      near(l.area, (b.x1 - b.x0) * (b.y1 - b.y0), 0.05);
      // the pipe of a strip ≈ its area / spacing (EN 1264-3: L = A/T), plus the way to the manifold and back
      assert.ok(l.len >= 0.85 * l.area / o.T && l.len <= l.area / o.T + 2 * (r.g.reduce((s, g) => s + g.w + g.l, 0)) + 1, `${name}: ${l.len} m for ${l.area} m²`);
    }
    // the strips do not overlap and cover most of the room (an edge zone stays free by the walls)
    const A = r.g.reduce((s, g) => s + g.w * g.l, 0), sum = lay.loops.reduce((s, l) => s + l.area, 0);
    assert.ok(sum > 0.6 * A && sum < A, `${name}: ${sum} of ${A} m²`);
    lay.loops.forEach((a, i) => lay.loops.slice(i + 1).forEach((b) => {
      const ox = Math.min(a.box.x1, b.box.x1) - Math.max(a.box.x0, b.box.x0), oy = Math.min(a.box.y1, b.box.y1) - Math.max(a.box.y0, b.box.y0);
      assert.ok(ox <= 1e-6 || oy <= 1e-6, `${name}: two strips on top of each other`);
    }));
  }
  // a room too small for a strip gets no loop
  assert.equal(VP.floorLoops(room("WC", 0, 0, 0.5, 0.9), { T: 0.15 }).loops.length, 0);
});

test("floor loops on the plan: the number and «spacing · length» inside the loop's strip, off the room name and each other", () => {
  const r = room("Obývák", 0, 0, 5, 4), lay = VP.floorLoops(r, { at: { x: 0.06, y: 1 }, T: 0.15, n: 3, pat: "spiral" });
  const marks = lay.loops.map((l, i) => ({ x: l.lab.x, y: l.lab.y, box: l.box, kind: "loop", label: String(i + 1), c: "#C2410C", text: "150 mm · " + Math.round(l.len) + " m" }));
  const svg = VP.drawPlan([r], { level: 0, width: 400, mode: "heat", marks, lines: lay.loops.map((l) => ({ pts: l.pts, c: "#C2410C", w: 1 })) });
  const [k, ox, oy] = svg.match(/data-k="([^"]+)"/)[1].split(",").map(Number);
  const circles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="7.5"/g)].map((m) => ({ x: (+m[1] - ox) / k, y: (+m[2] - oy) / k }));
  assert.equal(circles.length, 3);
  circles.forEach((c, i) => {
    const b = lay.loops[i].box;
    assert.ok(c.x >= b.x0 && c.x <= b.x1 && c.y >= b.y0 && c.y <= b.y1, `loop ${i + 1}: its number in its own strip`);
  });
  for (const l of lay.loops) assert.match(svg, new RegExp(`>150 mm · ${Math.round(l.len)} m<`));
  // the middle loop's label does not sit on the room's name (in the middle of the room)
  const name = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>Obývák</g)][0];
  assert.ok(name && Math.abs((+name[2] - oy) / k - circles[1].y) > 0.15, "the name and the loop number apart");
  // a small plan with no room for the text: the number alone
  const tiny = VP.drawPlan([r], { level: 0, width: 120, mode: "heat", marks });
  assert.equal((tiny.match(/r="7.5"/g) || []).length, 3);
  assert.doesNotMatch(tiny, />150 mm ·/);
  // DXF: the loop's number on T-PODLAHA, its text on POPIS
  const { ents } = readDxf(VP.toDxf([r], [{ level: 0, title: "T", lines: [], marks }], { ctx: { wt: 0.3 } }));
  const on = (ly) => ents.filter((e) => (e.g.find((x) => x[0] === 8) || [])[1] === ly);
  assert.equal(on("T-PODLAHA").filter((e) => e.type === "CIRCLE").length, 3);
  assert.ok(on("POPIS").some((e) => e.type === "TEXT" && e.g.some((x) => x[0] === 1 && /^150 mm \\U\+00B7 \d+ m$/.test(x[1]))), "the loop's text");
});
