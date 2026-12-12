// Floor heating in the calculator (src/app/calc.js) without a browser: the heat output of ČSN EN 1264-2 (KH and the
// limit curve), the design of ČSN EN 1264-3 (cooling σ, the heat down, the water flow, spacing, loops ≤ 100 m and
// ≤ 25 kPa) and the balancing of the loops on the manifold — the numbers counted again by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const noop = () => {};
const doc = { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const ctx = { window: { VI: { esc: String, icon: () => "", fld: () => "" } }, document: doc, localStorage: { getItem: () => null, setItem: noop }, navigator: {}, setTimeout, clearTimeout, console };
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../src/app/plan.js", import.meta.url), "utf8"), ctx);
vm.runInContext(readFileSync(new URL("../src/app/calc.js", import.meta.url), "utf8"), ctx);
const T = ctx.window.VI_CALC_TEST, EN = T.en1264, S = T.state();
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test("ČSN EN 1264-2: KH of a type A floor (45 mm screed) counted by hand; wider spacing and a thicker covering give less", () => {
  // KH = B·aB·aT^(1 − T/0,075)·aD^(250·(D − 0,02)), B = 6,7; aB = (1/α + su/λu0) / (1/α + su/λE + Rλ,B), α = 10,8, su = 0,045,
  // λu0 = 1, λE = 1,2; tile (Rλ,B = 0): aT = 1,23, aD(T = 0,15) = 1,040; pipe 17 mm
  const aB = (1 / 10.8 + 0.045) / (1 / 10.8 + 0.045 / 1.2 + 0);
  near(EN.KH(0.15, 0, 0.017), 6.7 * aB * Math.pow(1.23, 1 - 0.15 / 0.075) * Math.pow(1.04, 250 * (0.017 - 0.02)), 1e-9);
  near(EN.KH(0.15, 0, 0.017), 5.594, 0.001);
  for (const R of [0, 0.05, 0.1, 0.15]) {
    const ks = [0.1, 0.15, 0.2, 0.25].map((t) => EN.KH(t, R, 0.017));
    assert.ok(ks.every((k, i) => i === 0 || k < ks[i - 1]), `R ${R}: a wider spacing gives less`);
  }
  assert.ok(EN.KH(0.15, 0.15, 0.017) < EN.KH(0.15, 0.1, 0.017) && EN.KH(0.15, 0.1, 0.017) < EN.KH(0.15, 0, 0.017), "a carpet gives less than tiles");
  assert.ok(EN.KH(0.15, 0.1, 0.017) > EN.KH(0.15, 0.1, 0.016), "a thicker pipe gives a little more");
});

test("ČSN EN 1264-2: the limit curve — at the floor surface 9 K above the room the floor gives 100 W/m² (q = 8,92·Δθ^1,1)", () => {
  // the narrowest spacing (nG = 0): qG = φ·BG, BG = 100; φ = ((θF,max − θi)/9)^1,1
  near(EN.limit(0.05, EN.KH(0.05, 0, 0.017), 1).q, 100, 1e-9);
  near(8.92 * Math.pow(9, 1.1), 100, 0.05);
  const phiBath = Math.pow((33 - 20) / 9, 1.1);
  near(EN.limit(0.05, EN.KH(0.05, 0, 0.017), phiBath).q, 8.92 * Math.pow(13, 1.1), 0.1);
  // the limit point lies on the characteristic: q = KH·ΔθH
  const KH = EN.KH(0.15, 0.1, 0.017), lim = EN.limit(0.15, KH, 1);
  near(lim.q, KH * lim.dh, 1e-9);
  assert.ok(lim.q < 100 && lim.q > 80, `${lim.q}`);
});

test("ČSN EN 1264-3: ΔθH is the logarithmic mean; σ and θV − θi are found back from it", () => {
  // 40/35 °C in a room at 20 °C: ΔθH = 5 / ln(20/15)
  near(EN.dh(20, 5), 5 / Math.log(20 / 15), 1e-9);
  near(EN.sig(20, 5 / Math.log(20 / 15)), 5, 1e-6);
  near(EN.dv(5 / Math.log(20 / 15), 5), 20, 1e-9);
  assert.equal(EN.sig(20, 20), Infinity, "the water cannot give a floor warmer than itself");
  assert.equal(EN.sig(20, 0), 0);
  // floor coverings: by the norm Rλ,B 0,10, in a bathroom 0, at most 0,15
  assert.equal(EN.fcov({ t: 20 }).R, 0.1);
  assert.equal(EN.fcov({ t: 24 }).R, 0);
  assert.equal(EN.fcov({ t: 20, fx: { sprcha: 1 } }).R, 0);
  assert.equal(EN.fcov({ t: 20, fcov: "tile" }).R, 0.02);
  assert.equal(EN.fcov({ t: 20, fcov: "carpet" }).R, 0.15);
  assert.equal(EN.fcov({ t: 20, fcov: "own", frb: 0.4 }).R, 0.15, "never above 0,15");
});

test("the floor design of a house at 40/35 °C: spacing, flow with the heat down, loops ≤ 100 m and ≤ 25 kPa, the index loop open", () => {
  S.floor = { pipe: "pexa17", manifold: 3, tf: 40, tr: 35, feed: 5 };
  S.heat.rooms = [
    { id: "r1", name: "Obývák", area: 25, h: 2.6, t: 20, floor: "only" },
    { id: "r2", name: "Koupelna", area: 6, h: 2.6, t: 24, floor: "only", fx: { vana: 1 } },
    { id: "r3", name: "Hala", area: 40, h: 2.6, t: 20, floor: "only", fcov: "carpet" }
  ];
  const f = T.calcFloor();
  assert.equal(f.rows.length, 3);
  for (const x of f.rows) {
    const AF = x.r.area * 0.85, KH = EN.KH(x.T, x.cov.R, 0.017);
    near(x.q, x.Q / AF, 1e-9);
    near(x.KH, KH, 1e-9);
    // the widest spacing that does it: the next wider one would not
    const wider = [0.25, 0.2, 0.15, 0.1].filter((t) => t > x.T + 1e-9);
    const dh = EN.dh(x.r.t >= 23 ? 40 - x.r.t : 20, 5);
    if (!x.more) assert.ok(wider.every((t) => EN.KH(t, x.cov.R, 0.017) * dh < x.q), `${x.r.name}: a wider spacing would do`);
    // the heat down (EN 1264-3): qd = (q·Ro + θi − θu) / Ru, Ro = 1/10,8 + Rλ,B + su/λE, Ru = R of the insulation + 0,27
    const Ro = 1 / 10.8 + x.cov.R + 0.045 / 1.2, tu = x.ins.k === "gnd" ? 10 : x.r.t;
    near(x.qd, (x.qOut * Ro + x.r.t - tu) / (x.ins.have + 0.27), 1e-9);
    // the water: m = AF·(q + qd) / (σ·cw), in l/s at the mean water temperature
    const tm = 40 - x.sig / 2, rho = 1000 - 0.0178 * Math.pow(Math.abs(tm - 4), 1.7);
    near(x.ls, AF * (x.qOut + x.qd) / (x.sig * 4190) / rho * 1000, 1e-9);
    // the floor surface: θF = θi + (q / 8,92)^(1/1,1), under 29 °C (33 °C in a bathroom)
    near(x.tf, x.r.t + Math.pow(x.qOut / 8.92, 1 / 1.1), 1e-9);
    assert.ok(x.tf <= x.tmax, `${x.r.name}: ${x.tf} °C on the floor`);
    assert.ok(x.ok, x.r.name);
    assert.ok(x.lp.every((l) => l.len <= 100 && l.kpa <= 25), `${x.r.name}: ${x.lp.map((l) => `${l.len} m ${l.kpa} kPa`)}`);
    near(x.lp.reduce((s, l) => s + l.ls, 0), x.ls, 1e-9);
  }
  const [liv, bath, hall] = f.rows;
  assert.equal(liv.T, 0.15);
  assert.equal(bath.cov.R, 0, "a bathroom by the norm without a covering");
  assert.equal(bath.tmax, 33);
  // a carpet (Rλ,B 0,15): even the narrowest spacing needs more water — less cooling than the design 5 K
  assert.equal(hall.T, 0.1);
  assert.ok(hall.more && hall.sig < 5 && hall.sig >= 2, `σ ${hall.sig}`);
  near(EN.KH(0.1, 0.15, 0.017) * EN.dh(20, hall.sig), hall.q, 0.01);
  assert.equal(f.warn.length, 0, f.warn.join("\n"));
  // balancing: the loops numbered through, the one with the highest resistance open, the others throttled to it
  assert.equal(f.groups.length, 1);
  const g = f.groups[0], idx = Math.max(...g.lp.map((l) => l.kpa));
  assert.deepEqual(g.lp.map((l) => l.no), g.lp.map((_, i) => i + 1));
  near(g.idx, idx, 1e-9);
  for (const l of g.lp) {
    near(l.thr, idx - l.kpa, 1e-9);
    if (l.thr < 0.5) assert.equal(l.kv, null, "the index loop stays fully open");
    else near(l.kv, l.ls * 3.6 / Math.sqrt(l.thr / 100), 1e-9);
  }
  assert.ok(g.lp.some((l) => l.kv === null) && g.lp.some((l) => l.kv > 0));
  assert.ok(f.pumpKpa > idx, "the pump covers the index loop and the feed");
  assert.equal(f.loops, g.lp.length);
});

test("the floor cannot cover the room: a too cold supply asks for a higher one; a too warm surface is never allowed", () => {
  S.floor = { pipe: "pexa17", manifold: 3, tf: 35, tr: 30, feed: 5 };
  S.heat.rooms = [{ id: "r1", name: "Obývák", area: 25, h: 2.6, t: 20, floor: "only" }];
  let f = T.calcFloor();
  assert.equal(f.rows[0].ok, false);
  assert.match(f.warn[0], /Підніміть подачу до/);
  assert.ok(f.tvMin > 35, `${f.tvMin}`);
  // a supply hot enough but a heat loss above the limit curve: the floor gives qG at most, the rest from a radiator
  S.floor.tf = 55; S.floor.tr = 45;
  // a winter garden: 12 m² of old glazing on 10 m² of floor
  S.heat.rooms = [{ id: "r1", name: "Zimní zahrada", area: 10, h: 2.6, t: 20, floor: "only", aWin: 12, uWin: 2.8, aWall: 10, uWall: 0.5 }];
  f = T.calcFloor();
  const x = f.rows[0];
  assert.ok(x.q > x.qG + 0.5, `${x.q} W/m²`);
  assert.equal(x.ok, false);
  near(x.qOut, Math.min(x.qG, x.KH * EN.dh(35, 10)), 1e-9);
  assert.ok(x.tf <= x.tmax + 1e-6, `${x.tf} °C on the floor`);
  assert.match(f.warn[0], /не покриє втрати/);
});
