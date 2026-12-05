// New calculations of the app (src/app/tech.js) without a browser, against numbers worked out by hand
// or published in design aids: heat pump bivalence and the D57d tariff, domestic gas pipes (TPG 704 01),
// gas appliance rooms, rainwater tank, infiltration (ČSN 75 9010) and waste water without a sewer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctxVm = { window: {} };
vm.createContext(ctxVm);
vm.runInContext(readFileSync(new URL("../src/app/tech.js", import.meta.url), "utf8"), ctxVm);
const VT = ctxVm.window.VI_TECH;
const near = (a, b, eps, what = "") => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} ≠ ${b} ± ${eps}`);

test("climate of the year from ČSN 38 3350 (Praha: 225 days below 13 °C, mean 4,3 °C)", () => {
  const cl = VT.climateFit(13, 4.3, 225);
  // the fitted distribution gives back the heating days and the mean temperature of the heating season
  near(VT.hoursBelow(cl, 13) / 24, 225, 0.5, "days");
  let h = 0, ht = 0;
  for (let t = -40; t < 13; t += 0.1) { const d = VT.hoursAt({ mu: cl.mu, sd: cl.sd }, t) / 10; h += d; ht += d * t; }
  near(ht / h, 4.3, 0.25, "mean");
  // a whole year of hours
  near(VT.hoursBelow(cl, 60), 8760, 0.01, "year");
});

test("heat pump: the bivalence point where the falling power curve meets the house demand", () => {
  const pts = [[-7, 7], [2, 8.75], [7, 10.15]];
  // the power curve: through the points, falling further below A-7, flat above the last point
  near(VT.hpPower(pts, -7, -20), 7, 1e-9);
  near(VT.hpPower(pts, -12, -20), 7 - 5 * 1.75 / 9, 1e-9);
  near(VT.hpPower(pts, 15, -20), 10.15, 1e-9);
  assert.equal(VT.hpPower(pts, -21, -20), 0, "switched off below the cut-off");
  const L = { kw: 8, te: -12, ti: 20, tl: 13, dhw: 0.4 };
  near(VT.loadAt(L, -12), 8.4, 1e-9); near(VT.loadAt(L, 4), 8 * 16 / 32 + 0.4, 1e-9); near(VT.loadAt(L, 15), 0.4, 1e-9);
  const b = VT.bivalence({ pts, tOff: -20 }, L, VT.climateFit(13, 4.3, 225));
  // by hand: 7 + (t + 7)·1,75/9 = 8·(20 − t)/32 + 0,4 → t = −6,66 °C
  near(b.tb, -6.7, 0.051, "tb");
  assert.ok(b.share > 0.95 && b.share < 0.99, `share ${b.share}`);
  near(b.qel, b.q - b.qhp, 1e-6);
  assert.ok(b.hBelow > 50 && b.hBelow < 400, `hours below ${b.hBelow}`);   // a normal distribution: rather more cold hours than real (on the safe side)
});

test("tariff D57d: heating appliances at least 40 % of the main breaker", () => {
  // 3 × 25 A = 17,25 kW, 40 % = 6,9 kW; a heat pump drawing 3,5 kW + a 3 kW heater = 6,5 kW → not enough
  const a = VT.d57({ amps: 25, phases: 3, hpEl: 3.5, backup: 3 });
  near(a.pj, 17.25, 1e-9); near(a.need, 6.9, 1e-9); near(a.inst, 6.5, 1e-9);
  assert.equal(a.ok, false);
  near(a.cur, 3500 / (Math.sqrt(3) * 400 * 0.95) + 3000 / (Math.sqrt(3) * 400), 1e-9);
  assert.equal(a.curOk, true);
  // with a 6 kW heater it passes; on one phase 230 V × 25 A = 5,75 kW
  assert.equal(VT.d57({ amps: 25, phases: 3, hpEl: 3.5, backup: 6 }).ok, true);
  near(VT.d57({ amps: 25, phases: 1, hpEl: 2 }).pj, 5.75, 1e-9);
});

test("gas TPG 704 01: flow, simultaneity, pressure loss and the inner diameter", () => {
  near(VT.gasFlow(24), 24 / 9.5, 1e-9);
  // a boiler 24 kW (K3: n^−0,1) and a cooker 8 kW (K1: n^−0,5), one of each → plain sum
  near(VT.gasVr([{ g: "k3", kw: 24 }, { g: "k1", kw: 8 }]), 32 / 9.5, 1e-9);
  // two cookers: 2^−0,5 · 2·V
  near(VT.gasVr([{ g: "k1", kw: 8 }, { g: "k1", kw: 8 }]), Math.pow(2, -0.5) * 16 / 9.5, 1e-9);
  // D = 10·(19,4·Vr²·Le·d/Δp)^0,2 with d = 0,5646: 13,2 m³/h, 5,6 m, 20 Pa → 35,1 mm, and back
  near(VT.gasD(13.2, 5.6, 20), 35.1, 0.05, "D");
  near(VT.gasLoss(13.2, 5.6, 35.1), 20, 0.1, "Δp");
  // gas going up gains pressure: 11,8·H·(1 − d)
  near(VT.gasRise(10), 11.8 * 10 * (1 - 0.5646), 1e-9);
  near(VT.gasLe({ len: 5, el: 2, teeB: 1, valve: 1 }), 5 + 1.4 + 1.3 + 0.5, 1e-9);
});

test("gas pipes sized as a tree: the worst branch keeps the allowed loss, bigger pipes where needed", () => {
  const apps = [{ id: "k", g: "k3", kw: 24 }, { id: "s", g: "k1", kw: 8 }];
  const secs = [
    { id: "m", parent: "0", len: 12, el: 4, valve: 1, apps: [] },
    { id: "k", parent: "m", len: 4, el: 2, teeB: 1, valve: 1, apps: ["k"] },
    { id: "s", parent: "m", len: 8, el: 3, teeB: 1, valve: 1, apps: ["s"] }
  ];
  for (const mat of ["steel", "cu", "multi"]) {
    const r = VT.gasSize(secs, apps, mat, 100);
    assert.ok(r.ok, `${mat}: ${r.worst.dp} Pa`);
    assert.ok(r.worst.dp <= 100 + 1e-6);
    near(r.info.m.Vr, 32 / 9.5, 1e-9);
    // the loss of each section agrees with the formula for its pipe
    for (const s of secs) { const i = r.info[s.id]; near(i.dp, VT.gasLoss(i.Vr, i.Le, i.sz[1]), 1e-9); }
    // the main is never smaller than a branch
    const P = VT.GAS_PIPES[mat].sizes.map((x) => x[0]);
    assert.ok(P.indexOf(r.info.m.sz[0]) >= P.indexOf(r.info.k.sz[0]));
  }
  // a tight allowed loss forces bigger pipes
  const loose = VT.gasSize(secs, apps, "steel", 100), tight = VT.gasSize(secs, apps, "steel", 30);
  assert.ok(tight.info.m.sz[1] >= loose.info.m.sz[1]);
  assert.ok(tight.worst.dp <= 30 + 1e-6);
});

test("gas appliance rooms: type A, type B volume and air, type C only the flue", () => {
  const codes = (a) => Array.from(VT.gasRoom(a), (x) => x[1]);
  assert.deepEqual(codes({ type: "A", room: "bath", kw: 8, h: 2.6 }), ["a_room"]);
  assert.deepEqual(codes({ type: "A", room: "kitchen", kw: 8, h: 2.2 }), ["a_h"]);
  assert.deepEqual(codes({ type: "A", room: "kitchen", kw: 8, h: "" }), [], "an empty height is not 0 m");
  // type B 24 kW in 20 m³: less than 1 m³/kW → an air opening 0,001 m²/kW = 0,024 m²; no backflow safety and < 2 m³/kW
  const b = VT.gasRoom({ type: "B", room: "tech", kw: 24, vol: 20, safety: false });
  assert.deepEqual(Array.from(b, (x) => x[1]), ["b_vol", "b_safety", "flue"]);
  near(b[0][2], 0.024, 1e-9);
  near(VT.gasRoom({ type: "B", room: "tech", kw: 10, vol: 5, safety: true })[0][2], 0.02, 1e-9, "minimum opening");
  assert.deepEqual(codes({ type: "B", room: "bed", kw: 10, vol: 40, safety: true }), ["b_room", "flue"]);
  assert.deepEqual(codes({ type: "C", room: "bath", kw: 24 }), ["flue"]);
});

test("rainwater tank: 693 mm, 150 m² metal roof, 6 persons × 20 l a day → 3,36 m³", () => {
  const t = VT.rainTank({ ha: 693, surf: [{ a: 150, psi: 0.95 }], people: 6, perDay: 20 });
  near(t.inflow, 0.693 * 150 * 0.95 * 0.9, 1e-9);
  near(t.demand, 6 * 20 * 365 / 1000, 1e-9);
  near(t.V, 3.36, 1e-9);
  assert.equal(t.tank, 4);
  // WC flushing 25 l + washing 15 l per person, 4 persons, a garden 10 m³/year
  const u = VT.rainTank({ ha: 583, surf: [{ a: 120, psi: 0.9 }], people: 4, wash: true, garden: 10 });
  near(u.demand, 4 * 40 * 365 / 1000 + 10, 1e-9);
  near(u.V, Math.min(u.inflow, u.demand) * 28 / 365, 1e-9);
});

test("infiltration ČSN 75 9010: the retention volume of a published example and the 72 h emptying", () => {
  // Ared 329,59 m², kv 5·10⁻⁵ m/s, Avsak 27 m², the 60 min rain 33,4 mm → Vvz = 8,578 m³
  const v = VT.vvz(329.59, 5e-5, 27, [[60, 33.4]]);
  near(v.V, 8.578, 0.001, "Vvz");
  // a block soakaway that holds Vvz in its voids and empties within 72 h
  const s = VT.soakaway({ ared: 135, kv: 1e-5, h: 1, m: 0.3, p: 0.2 });
  near(s.V, s.A * s.h * s.m, 0.01, "fills the voids");
  assert.ok(s.ok && s.tpr <= 72, `Tpr ${s.tpr}`);
  near(s.tpr, s.V / (0.5 * 1e-5 * s.A) / 3600, 1e-9);
  // slow soil: the bottom grows until the device empties in 72 h
  const slow = VT.soakaway({ ared: 135, kv: 1e-6, h: 0.6, m: 0.95, p: 0.2 });
  assert.equal(slow.wider, true);
  near(slow.tpr, 72, 0.01);
  // clay does not take the water at all
  assert.equal(VT.soakaway({ ared: 135, kv: 1e-9, h: 1, m: 0.95 }).ok, false);
  // a heavier rain (once in 10 years) needs more volume
  assert.ok(VT.soakaway({ ared: 135, kv: 1e-5, h: 1, m: 0.3, p: 0.1 }).V > s.V);
});

test("waste water without a sewer: at least 4 persons, cesspool for 14 days, septic tank, WWTP size", () => {
  const w = VT.wasteWater({ people: 3, area: 120 });
  assert.equal(w.N, 4); assert.equal(w.nMin, 4);
  near(w.cess, 4 * 0.15 * 14, 1e-9);
  near(w.septic, 1.5 * 4 * 0.15 * 3, 1e-9);
  assert.equal(w.bsk, 240); assert.equal(w.wwtp, 4);
  near(w.cessDays(10), 25, 1e-9);
  // a small flat counts with 2 persons; a big family keeps its number
  assert.equal(VT.wasteWater({ people: 1, area: 35 }).N, 2);
  assert.equal(VT.wasteWater({ people: 7, area: 160 }).wwtp, 8);
});
