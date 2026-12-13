// Control examples for the heat loss: a published calculation by ČSN EN 12831 re-entered into our plan, each part
// compared, and the results of the plan templates frozen, so that a change in the method never goes unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctxVm = { window: {} };
vm.createContext(ctxVm);
vm.runInContext(readFileSync(new URL("../src/app/plan.js", import.meta.url), "utf8"), ctxVm);
const VP = ctxVm.window.VI_PLAN;
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ""} ${a} ≠ ${b} ± ${eps}`);

// ---------------------------------------------------------------------------------------------------------------
// J. Elcner: Porovnání výpočtu tepelných ztrát dle ČSN 06 0210 a ČSN EN 12831, diplomová práce, VUT v Brně,
// FSI, Energetický ústav, 2008 — kap. 2 (modelová místnost) a 4.4 (výpočet podle ČSN EN 12831), tab. 4.1–4.4.
// Living room 8 × 6 m, clear height 2,7 m, Příbram: θe = −15 °C, θm,e = 3,5 °C; two outer walls (14 m), a window
// 2,4 m² and a French window 8,4 m² (U 1,3), U wall 0,22, inner wall 1,07, door 2,0, floor on the ground 0,32;
// an unheated corridor behind 4 m of the inner wall (b_u = 0,6) with a door 1,77 m², a bathroom at 24 °C behind
// 1,7 m, a bedroom at 20 °C above; natural ventilation n_min = 0,5 h⁻¹ (V_inf = 51,8 m³/h is smaller).
// Published: Φ_T = 1 687 W, Φ_V = 771 W, Φ_HL = 2 458 W.
// ---------------------------------------------------------------------------------------------------------------
const PUB = {
  wall: 8.316, win: 3.12 + 10.92, bridgesOut: 7.47, corridor: 7.921 + 1.177, corridorParts: 7.921,
  bath: -0.56, ground: 9.834, HT: 48.2, PhiT: 1687, PhiV: 771, PhiHL: 2458
};
const U = { wall: 0.22, win: 1.3, door: 2.0, inner: 1.07, floor: 0.32, roof: 0.48 };
const R = (id, x, y, w, l, more = {}) => ({ id, name: id, g: [{ x, y, w, l }], h: 2.7, t: 20, level: 0, ext: {}, op: [], n: 0.5, ...more });
const living = R("Obývací pokoj", 0, 0, 8, 6, {
  op: [
    { id: "o", k: "0t", pos: 0.8, w: 2.0, h: 1.2, t: "win" },     // 2,4 m², perimeter 6,4 m (ψ length in the thesis)
    { id: "f", k: "0t", pos: 3.4, w: 4.2, h: 2.0, t: "win" },     // 8,4 m², perimeter 12,4 m
    { id: "d", k: "0b", pos: 1.5, w: 0.9, h: 1.967, t: "door" }   // 1,77 m² into the corridor
  ]
});
// b_u = 0,6 (ČSN EN 12831, D.4.2 — a space with outer walls and an outer door) ⇔ θu = 20 − 0,6 · 35 = −1 °C
const plan = [living, R("Chodba", 0, 6, 4, 2, { nh: true, t: -1 }), R("Koupelna", 4, 6, 1.7, 2, { t: 24 }), R("Pracovna", 5.7, 6, 2.3, 2), R("Pokoj", 8, 0, 4, 8), R("Ložnice", 0, 0, 8, 6, { level: 1 })];
const ctx = (tb) => ({ rooms: plan, te: -15, tm: 3.5, U, tb, H: 2.7, kind: "house", roof: "out", levels: [0, 1], wt: 0 });
const dt = 35;

test("control example ČSN EN 12831 (VUT Brno, Elcner 2008): the same parts give the same watts, the differences are explained", () => {
  const q = VP.loss(living, ctx(0));
  const by = {};
  for (const i of q.items) by[`${i.el}/${i.cls}`] = (by[`${i.el}/${i.cls}`] || 0) + i.A * i.U * i.b;

  // 1 · identical: windows, the corridor wall and door through b_u, the ventilation, fg2 of the ground
  near(by["win/out"], PUB.win, 0.001, "windows A·U·e, W/K");
  near(by["wall/unh"] + by["door/unh"], PUB.corridorParts, 0.002, "corridor A·U·b_u, W/K");
  near(q.vol, 129.6, 1e-9, "room volume");
  near(q.air, PUB.PhiV, 0.5, "Φ_V = 0,34 · 64,8 m³/h · 35 K");
  near(q.gnd.fg2, 0.471, 0.0005, "fg2 = (20 − 3,5) / 35");
  assert.equal(q.gnd.fg1, 1.45);

  // 2 · walls: the thesis takes 37,8 m² = 14 m × 2,7 m, i.e. without subtracting the windows; the norm wants the net area
  near(14 * 2.7, 37.8, 1e-9);
  near(by["wall/out"], (37.8 - 2.4 - 8.4) * 0.22, 0.001, "net outer wall 27,0 m²");
  const dWall = (by["wall/out"] - PUB.wall) * dt;
  near(dWall, -83.2, 0.1);

  // 3 · the floor: the same fg1 · fg2, U_equiv of the slab by ISO 13370 for the whole ground floor (B′ = 88 / 20 = 4,4 m)
  //     is 0,23 W/(m²·K); the thesis reads 0,30 from table 4 for the room alone (B′ = 3,4 m)
  near(q.gnd.B, 4.4, 1e-9);
  near(q.gnd.ue, 0.234, 0.0005);
  near(VP.uSlab(0.32, 48 / 14, 0.3), 0.246, 0.0005, "ISO 13370 for the thesis' own B′");
  const dGround = (by["floor/gnd"] - PUB.ground) * dt;
  near(dGround, -75.9, 0.5);

  // 4 · the bathroom at 24 °C: the thesis subtracts 0,56 W/K of heat coming in; we leave it out (on the safe side)
  assert.equal(q.items.filter((i) => i.cls === "int").length, 0);
  const dBath = -PUB.bath * dt;

  // 5 · thermal bridges: the thesis sums ψ·l of every joint (8,65 W/K); we use ΔU_tb on the envelope — with 0,15
  //     («старий будинок, балкони») 6,64 W/K, i.e. ψ of 0,35 W/(m·K) around the windows is a poorly detailed house
  const qb = VP.loss(living, ctx(0.15));
  near(qb.bridges, 0.15 * (37.8 + 10.8 * 0.6) * dt, 0.01);
  const dBridges = qb.bridges - (PUB.bridgesOut + 1.177) * dt;
  near(dBridges, -70.2, 0.5);

  // the whole room: 2 248 W against 2 458 W (−8,5 %); without the thesis' wall slip −5,2 %
  near(qb.total, 2248.4, 0.5);
  near(qb.total - PUB.PhiHL, dWall + dGround + dBath + dBridges, 0.5, "the difference is exactly these four parts");
  const rel = (qb.total - PUB.PhiHL) / PUB.PhiHL;
  assert.ok(rel > -0.09 && rel < -0.08, `${(rel * 100).toFixed(1)} %`);
  const relFair = (qb.total - (PUB.PhiHL + dWall)) / (PUB.PhiHL + dWall);
  assert.ok(relFair > -0.055 && relFair < -0.05, `${(relFair * 100).toFixed(1)} %`);
});

test("floor on the ground by ČSN EN 12831 + ISO 13370: realistic U_equiv, the whole house shares one B′", () => {
  // uninsulated old slab ≈ 0,6; insulated slabs come close to their own U, never above it
  near(VP.uSlab(2.0, 5, 0.3), 0.605, 0.001);
  near(VP.uSlab(1.0, 5, 0.3), 0.457, 0.001);
  near(VP.uSlab(0.25, 5, 0.3), 0.189, 0.001);
  for (const u of [2, 1, 0.5, 0.3, 0.2, 0.12]) for (const B of [2, 4, 8, 15]) assert.ok(VP.uSlab(u, B, 0.3) < u, `${u} @ ${B}`);
  // a bigger house loses less through each m² of its floor
  assert.ok(VP.uSlab(0.4, 10, 0.3) < VP.uSlab(0.4, 3, 0.3));

  // two rooms side by side: one slab 8 × 5 m, the shared wall is not a perimeter
  const a = R("a", 0, 0, 4, 5), b = R("b", 4, 0, 4, 5);
  const c = { rooms: [a, b], te: -12, tm: 4.3, U: { wall: 0.3, win: 1.2, door: 1.5, roof: 0.2, floor: 0.4, inner: 1.0 }, tb: 0.05, H: 2.8, kind: "house", roof: "attic", levels: [0] };
  const s = VP.slabOf(c);
  assert.deepEqual([s.A, s.P], [40, 26]);
  near(VP.loss(a, c).gnd.B, 40 / 13, 1e-9);
  // an unheated garage drawn beside: its wall belongs to the perimeter, its floor not to the slab
  const g = R("Garáž", 8, 0, 3, 5, { nh: true });
  const s2 = VP.slabOf({ ...c, rooms: [a, b, g] });
  assert.deepEqual([s2.A, s2.P], [40, 26]);
  // a colder climate (θm,e lower) gives a bigger fg2
  const warm = VP.gndFloor(20, 0.4, c), cold = VP.gndFloor(20, 0.4, { ...c, te: -18, tm: 2.8 });
  near(warm.fg2, 15.7 / 32, 1e-9);
  near(cold.fg2, 17.2 / 38, 1e-9);
  // a flat on a floor above others has no ground at all
  const f = R("f", 0, 0, 4, 5, { ext: {} });
  assert.equal(VP.loss(f, { ...c, rooms: [f], kind: "flat", flat: { above: "nb", below: "nb", fl: 2 } }).gnd, undefined);
});

// Frozen results of every template (Praha, the default U of the tests): a change in the method shows up here first.
// After a deliberate change, update the numbers and say why in the commit.
// 2026-12: ventilation by ČSN EN 12831-1 — 0 in ancillary rooms without a window, transfer air into a windowless bathroom (was 0,5 everywhere).
const FROZEN = { f1kk: 1033, f2kk: 1480, f31p: 1981, hb4: 5057, h2f: 6866 };
test("templates: the heat loss of each one stays where it was (regression lock)", () => {
  const Ut = { wall: 0.3, win: 1.2, door: 1.5, roof: 0.2, floor: 0.4, inner: 1.0 };
  const got = {};
  for (const t of VP.TEMPLATES) {
    const rooms = t.rooms(), levels = t.floors > 1 ? [0, 1] : [0];
    const c = { rooms, te: -12, tm: 4.3, U: Ut, tb: 0.05, H: 2.8, kind: t.kind, flat: t.flat, roof: t.roof || "attic", levels };
    got[t.k] = Math.round(rooms.filter((r) => !r.nh).reduce((s, r) => s + VP.loss(r, c).total, 0));
  }
  assert.deepEqual(Object.keys(got).sort(), Object.keys(FROZEN).sort(), "a template was added or removed");
  for (const k of Object.keys(FROZEN)) near(got[k], FROZEN[k], 1, k);
});
