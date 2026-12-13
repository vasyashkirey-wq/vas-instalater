// Ventilation heat loss by ČSN EN 12831-1: the simplified method for natural ventilation, the universal one with heat
// recovery, and the air change a worker types for a room.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctxVm = { window: {} };
vm.createContext(ctxVm);
vm.runInContext(readFileSync(new URL("../src/app/plan.js", import.meta.url), "utf8"), ctxVm);
const VP = ctxVm.window.VI_PLAN;
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ""} ${a} ≠ ${b} ± ${eps}`);
const nat = { te: -12 }, hrv = { te: -12, vent: { k: "hrv", eta: 0.8, n50: 1, fqv: 0.05 } };

test("natural ventilation: 0,5 h⁻¹ in rooms, 0 in ancillary rooms without a window, transfer air into a windowless bathroom", () => {
  // a living room of 50 m³: 0,34 · 0,5 · 50 · 32 K
  const room = VP.airLoss({ name: "Спальня", V: 50, ti: 20, win: true, ext: true, n: null }, nat);
  assert.equal(room.n, 0.5);
  near(room.q, 272, 1e-9);
  // a corridor or pantry without a window has no air of its own (n_min = 0); with a window or a door outside it has 0,5
  assert.equal(VP.airLoss({ name: "Коридор", V: 20, ti: 15, win: false, ext: false, n: null }, nat).q, 0);
  assert.equal(VP.airLoss({ name: "Spíž", V: 8, ti: 15, win: false, ext: false, n: null }, nat).q, 0);
  assert.equal(VP.airLoss({ name: "Předsíň", V: 20, ti: 15, win: true, ext: true, n: null }, nat).n, 0.5);
  // a kitchen and a living room keep 0,5 even without a window of their own
  assert.equal(VP.airLoss({ name: "Kuchyňský kout", V: 20, ti: 20, win: false, ext: false, n: null }, nat).n, 0.5);
  // a bathroom without a window: its fan draws 50 m³/h from the rooms at 20 °C — the example of ČSN EN 12831-1
  // (Zmrhal, Boháč, VVI 2/2021): 50 · 1,2 · 0,28 · (24 − 20) = 67 W
  const bath = VP.airLoss({ name: "Ванна", V: 12, ti: 24, win: false, ext: false, n: null }, nat);
  assert.equal(bath.n, 0);
  assert.equal(bath.vTr, 50);
  near(bath.q, 67, 1.5, "bathroom");
  // a WC without a window at 20 °C: the air from the rooms is as warm as the WC itself
  const wc = VP.airLoss({ name: "Туалет", V: 4, ti: 20, win: false, ext: false, n: null }, nat);
  assert.deepEqual([wc.vTr, wc.q], [25, 0]);
  // a bathroom with a window is ventilated from outside like a room
  const bw = VP.airLoss({ name: "Koupelna", V: 12, ti: 24, win: true, ext: true, n: null }, nat);
  assert.deepEqual([bw.n, bw.vTr], [0.5, 0]);
  near(bw.q, 0.34 * 0.5 * 12 * 36, 1e-9);
});

test("heat recovery: supply air at θrec into the rooms, extract from the bathroom, leaks of the envelope", () => {
  // θrec = −12 + 0,8 · (20 + 12) = 13,6 °C
  const room = VP.airLoss({ name: "Obývací pokoj", V: 50, ti: 20, win: true, ext: true, n: null }, hrv);
  near(room.trec, 13.6, 1e-9);
  near(room.sup, 0.34 * 25 * 6.4, 1e-9, "supply 0,5 h⁻¹ at 13,6 °C");
  near(room.env, 0.34 * 2.5 * 32, 1e-9, "leaks n50 · 0,05");
  near(room.q, 54.4 + 27.2, 1e-9);
  // an inner room has no leaks to the outside
  assert.equal(VP.airLoss({ name: "Pokoj", V: 30, ti: 20, win: false, ext: false, n: null }, hrv).env, 0);
  // the bathroom: extract 50 m³/h taken from the rooms, the leaks of its outer wall
  const bath = VP.airLoss({ name: "Ванна", V: 12, ti: 24, win: true, ext: true, n: null }, hrv);
  near(bath.tr, 0.34 * 50 * 4, 1e-9);
  near(bath.env, 0.34 * 0.6 * 36, 1e-9);
  assert.equal(bath.sup, 0);
  // the kitchen is an extract room: the air comes from the rooms at its own temperature
  const k = VP.airLoss({ name: "Kuchyně", V: 30, ti: 20, win: true, ext: true, n: null }, hrv);
  assert.deepEqual([k.sup, k.tr], [0, 0]);
  near(k.env, 0.34 * 1.5 * 32, 1e-9);
  // with heat recovery the whole house loses much less than with windows
  const all = ["Pokoj", "Ložnice"].map((name) => [VP.airLoss({ name, V: 40, ti: 20, win: true, ext: true, n: null }, nat).q, VP.airLoss({ name, V: 40, ti: 20, win: true, ext: true, n: null }, hrv).q]);
  for (const [a, b] of all) assert.ok(b < a * 0.4, `${b} < 0,4 · ${a}`);
});

test("the air change typed for a room wins; the old 0,5 of the form is not a choice", () => {
  assert.equal(VP.nOwn({}), null);
  assert.equal(VP.nOwn({ n: "" }), null);
  assert.equal(VP.nOwn({ n: 0.5 }), null, "the old default of the form");
  assert.equal(VP.nOwn({ n: 0.5, nSet: 1 }), 0.5);
  assert.equal(VP.nOwn({ n: 1.5 }), 1.5, "changed by hand before the mark existed");
  assert.equal(VP.nOwn({ n: "0,8", nSet: 1 }), 0.8);
  assert.equal(VP.nOwn({ n: -1, nSet: 1 }), 0);
  // a corridor with its own 0,3 h⁻¹, and no transfer air when the worker set the bathroom by hand
  near(VP.airLoss({ name: "Коридор", V: 20, ti: 15, win: false, ext: false, n: 0.3 }, nat).q, 0.34 * 0.3 * 20 * 27, 1e-9);
  const b = VP.airLoss({ name: "Ванна", V: 12, ti: 24, win: false, ext: false, n: 1 }, nat);
  assert.deepEqual([b.vTr, b.own], [0, true]);
});

test("ventilation on the plan: a windowless bathroom and corridor of a flat, the same room with a window", () => {
  const R = (id, x, y, w, l, more = {}) => ({ id, name: id, g: [{ x, y, w, l }], h: 2.6, t: 20, level: 0, ext: {}, op: [], ...more });
  const bath = R("Koupelna", 0, 0, 2, 2.5, { t: 24 }), hall = R("Chodba", 2, 0, 1.5, 4);
  const room = R("Pokoj", 3.5, 0, 4, 4, { ext: { "0r": "out" }, op: [{ id: "w", k: "0r", pos: 1, w: 1.5, h: 1.5, t: "win" }] });
  const c = { rooms: [bath, hall, room], te: -12, tm: 4.3, U: { wall: 0.3, win: 1.2, door: 1.5, roof: 0.2, floor: 0.4, inner: 1.0 }, tb: 0.05, H: 2.9, kind: "flat", flat: { above: "nb", below: "nb", fl: 2 }, levels: [0] };
  // all inner walls (neighbours around): no window, no outer wall
  for (const k of ["0t", "0b", "0l", "0r"]) { bath.ext[k] = "nb"; hall.ext[k] = "nb"; }
  for (const k of ["0t", "0b", "0l"]) room.ext[k] = "nb";
  const qb = VP.loss(bath, c), qh = VP.loss(hall, c), qr = VP.loss(room, c);
  assert.deepEqual([qb.outOp, qb.vent.role, qb.vent.n, qb.vent.vTr], [false, "bath", 0, 50]);
  near(qb.air, 68, 1e-9);
  assert.deepEqual([qh.vent.role, qh.air], ["aux", 0]);
  assert.deepEqual([qr.outOp, qr.vent.n], [true, 0.5]);
  near(qr.air, 0.34 * 0.5 * qr.vol * 32, 1e-9);
  // the worker's own air change on the plan
  hall.n = 0.5; hall.nSet = 1;
  near(VP.loss(hall, c).air, 0.34 * 0.5 * 1.5 * 4 * 2.6 * 32, 1e-9);
});

test("a kitchen in a living room is a living room with supply air; Czech «kuchyň» with ň is a kitchen", () => {
  assert.equal(VP.ventRole("Кухня + вітальня"), "room");
  assert.equal(VP.ventRole("Obývací pokoj + KK"), "room");
  assert.equal(VP.ventRole("Kuchyňský kout"), "room");
  assert.equal(VP.ventRole("Kuchyň"), "kitchen");
  assert.equal(VP.ventRole("Kuchyně"), "kitchen");
  assert.equal(VP.ventRole("Кухня"), "kitchen");
  assert.equal(VP.ventRole("WC, koupelna"), "bath");
  // with heat recovery the living room with a kitchenette gets warmed supply air (ČVUT example: supply 55 m³/h into
  // «Obývací pokoj + KK» of 97,2 m³); a separate kitchen only extracts air coming from the rooms
  const live = VP.airLoss({ name: "Obývací pokoj + KK", V: 97.2, ti: 20, win: true, ext: true, n: null }, hrv);
  near(live.vSup, 48.6, 1e-9);
  near(live.sup, 0.34 * 48.6 * (20 - 13.6), 1e-9);
  const kit = VP.airLoss({ name: "Kuchyň", V: 30, ti: 20, win: true, ext: true, n: null }, hrv);
  assert.equal(kit.vSup, 0);
  assert.equal(kit.sup, 0);
});
