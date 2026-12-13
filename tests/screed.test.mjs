// The screed of a heated floor and its first heating: fields with joints (Wavin technical handbook — a field at most
// 40 m², a side at most 8 m, fields not longer than 2 : 1, a joint at the doors and where the room is not a rectangle),
// the edge strip from the plan's real perimeter, sleeves where the pipes cross a joint; the ventilation of the calculator
// rooms by ČSN EN 12831-1; and the Czech protocol of the functional heating (ČSN EN 1264-4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { renderProtocol } from "../shared/public-act.js";

const noop = () => {};
const doc = { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const ctx = { window: { VI: { esc: String, icon: () => "", fld: () => "", seg: () => "", me: () => ({}), dlgButtons: () => "" } }, document: doc, localStorage: { getItem: () => null, setItem: noop }, navigator: {}, setTimeout, clearTimeout, console };
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../src/app/plan.js", import.meta.url), "utf8"), ctx);
vm.runInContext(readFileSync(new URL("../src/app/calc.js", import.meta.url), "utf8"), ctx);
const T = ctx.window.VI_CALC_TEST, S = T.state(), SC = T.screed, V = T.vent;
const near = (a, b, eps = 0.01, msg = "") => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b}`);
const bagItem = (bag, re) => bag.list().find((x) => re.test(x.name));

test("screed fields: one field up to 40 m² and 8 m; bigger or longer rooms are split, fields not longer than 2 : 1", () => {
  assert.deepEqual({ ...SC.split(5, 6) }, { n: 1, j: 0 }, "30 m²");
  // 4 × 10 m: a side over 8 m → two fields of 4 × 5 m (1,25 : 1), one joint 4 m across
  near(SC.split(4, 10).n, 2); near(SC.split(4, 10).j, 4);
  // 7 × 7 m = 49 m² → split; the fields stay within 2 : 1 (two of 3,5 × 7 m, joint 7 m)
  const sq = SC.split(7, 7);
  assert.equal(sq.n, 2); near(sq.j, 7);
  // a long corridor 1,5 × 9 m: the side is over 8 m and the fields must stay within 2 : 1 → 3 m long fields
  const cor = SC.split(1.5, 9);
  assert.equal(cor.n, 3); near(cor.j, 3);
  // a big hall 10 × 12 m: within 40 m², 8 m and 2 : 1 at once
  const big = SC.split(10, 12);
  assert.ok(big.n >= 4, `${big.n}`);
  // a 6 m long, 2 m wide corridor of 12 m² stays one field (nothing is over the limits)
  assert.equal(SC.split(2, 6).n, 1);
});

test("screed of a room on the plan: the perimeter from its walls, an L-shaped room gets a joint where its parts meet", () => {
  S.plan = { kind: "house", h: 2.8, levels: [0] };
  const L = { id: "L", name: "Obývák", g: [{ x: 0, y: 0, w: 6, l: 4 }, { x: 0, y: 4, w: 3, l: 3 }], h: 2.6, t: 20, level: 0, ext: {}, op: [] };
  const R = { id: "R", name: "Pokoj", g: [{ x: 6, y: 0, w: 4, l: 4 }], h: 2.6, t: 20, level: 0, ext: {}, op: [] };
  S.heat.rooms = [L, R];
  const l = SC.of(L), r = SC.of(R);
  near(l.perim, 2 * (6 + 7), 1e-9, "L perimeter");   // the outline of the L: 6 + 4 + 3 + 3 + 3 + 7 = 26
  near(l.joint, 3, 1e-9, "the joint where the two parts meet");
  assert.equal(l.fields, 2);
  assert.deepEqual([...l.why], ["shape"]);
  near(r.perim, 16, 1e-9);
  assert.deepEqual([r.fields, r.joint], [1, 0]);
  // two rectangles making one rectangle are one field, no joint
  const two = { id: "T", name: "Pokoj 2", g: [{ x: 0, y: 10, w: 3, l: 4 }, { x: 3, y: 10, w: 3, l: 4 }], h: 2.6, t: 20, level: 0, ext: {}, op: [] };
  S.heat.rooms = [two];
  const t = SC.of(two);
  assert.deepEqual([t.fields, t.joint, t.why.length], [1, 0, 0]);
  near(t.perim, 20, 1e-9);
});

test("floor materials: the edge strip from the plan, joint profiles, sleeves; a big room gets a loop for each field", () => {
  S.plan = { kind: "house", h: 2.8, levels: [0] };
  S.floor = { pipe: "pexa17", manifold: 3, tf: 40, tr: 35, feed: 5 };
  const hall = { id: "H", name: "Obývací pokoj", g: [{ x: 0, y: 0, w: 5, l: 10 }], h: 2.6, t: 20, level: 0, ext: { "0t": "out", "0l": "out", "0b": "out", "0r": "out" }, op: [], floor: "only" };
  const cor = { id: "C", name: "Chodba", g: [{ x: 5, y: 0, w: 1.5, l: 4 }], h: 2.6, t: 15, level: 0, ext: {}, op: [], floor: "only" };
  S.heat.rooms = [hall, cor];
  const f = T.calcFloor();
  const h = f.rows.find((x) => x.r.id === "H"), c = f.rows.find((x) => x.r.id === "C");
  // 5 × 10 m = 50 m²: two fields 5 × 5 m, a joint 5 m; at least one loop in each
  assert.deepEqual([h.scr.fields, h.scr.why.join()], [2, "area,side"]);
  near(h.scr.joint, 5, 1e-9);
  assert.ok(h.loops >= 2, `${h.loops} loops`);
  assert.ok(!f.warn.some((w) => /розділити швами/.test(w)), f.warn.join(" | "));
  // the strip: the perimeters of both rooms (+5 %); joints: the field joint + a door per room except the corridor
  const strip = bagItem(f.bag, /Демпферна стрічка/), prof = bagItem(f.bag, /Дилатаційний профіль/), sl = bagItem(f.bag, /Захисна трубка/);
  near(strip.qty, (h.scr.perim + c.scr.perim) * 1.05, 0.05, "strip");
  near(h.scr.perim + c.scr.perim, 30 + 11, 1e-9, "the shared wall gets a strip on both sides — each room's screed has its own");
  near(prof.qty, (5 + 0.9) * 1.05, 0.05, "joint profile");
  assert.equal(f.screed.doors, 1);
  assert.equal(sl.qty, 2 * (h.loops + c.loops) + 2 * (2 - 1));
  // a room typed without a plan: the strip from a square of its area, as before
  S.heat.rooms = [{ id: "x", name: "Pokoj", area: 16, h: 2.6, t: 20, floor: "only" }];
  const g = T.calcFloor();
  near(bagItem(g.bag, /Демпферна стрічка/).qty, 16 * 1.1, 0.05);
});

test("door joints from the plan: each drawn door between rooms with a heated floor, as wide as the door; a room with no door drawn — one of 0,9 m", () => {
  S.plan = { kind: "house", h: 2.8, levels: [0] };
  S.floor = { pipe: "pexa17", manifold: 3, tf: 40, tr: 35, feed: 5 };
  const rm = (id, name, x, y, w, l, more = {}) => ({ id, name, g: [{ x, y, w, l }], h: 2.6, t: 20, level: 0, ext: {}, op: [], floor: "only", ...more });
  const d = (k, pos, w) => ({ id: "d" + k + pos, k, pos, w, h: 1.97, t: "door" });
  // walls of 15 cm between the rooms (inside sizes); the doors open into the rooms
  const liv = rm("L", "Obývací pokoj", 0, 0, 5, 6, { op: [d("0r", 1, 0.8)] });
  const cor = rm("C", "Chodba", 5.15, 0, 1.5, 6, { t: 15 });
  const bath = rm("B", "Koupelna", 6.8, 0, 2.5, 3, { t: 24, op: [d("0l", 0.5, 0.7)] });
  const bed = rm("P", "Ložnice", 6.8, 3, 2.5, 3, { floor: false, op: [d("0l", 1, 0.8)] });   // radiators — its door still crosses the corridor's floor
  const kid = rm("K", "Dětský pokoj", 0, 6.15, 5, 3);                                        // no door drawn yet
  S.heat.rooms = [liv, cor, bath, bed, kid];
  const f = T.calcFloor();
  assert.deepEqual([f.screed.drawn, f.screed.doors], [3, 4]);
  near(f.screed.joint, 0.8 + 0.7 + 0.8 + 0.9, 1e-9, "door joints");
  near(bagItem(f.bag, /Дилатаційний профіль/).qty, 3.2 * 1.05, 0.05);
  // the bedroom on radiators with its door drawn into a room on radiators too: no joint at all
  cor.floor = false;
  const g = T.calcFloor();
  near(g.screed.joint, 0.8 + 0.7 + 0.9, 1e-9, "the corridor's floor is gone: only the doors of the heated floors");
});

test("a manifold with more than 12 loops is flagged", () => {
  S.plan = null;
  S.floor = { pipe: "pexa17", manifold: 3, tf: 35, tr: 30, feed: 5 };
  S.heat.rooms = Array.from({ length: 7 }, (_, i) => ({ id: "r" + i, name: "Pokoj " + (i + 1), area: 38, h: 2.6, t: 20, floor: "only" }));
  const f = T.calcFloor();
  assert.ok(f.groups[0].loops > 12, `${f.groups[0].loops}`);
  assert.ok(f.warn.some((w) => /до 12 виходів/.test(w)), f.warn.join(" | "));
});

test("rooms typed without a plan: ventilation by ČSN EN 12831-1 and the setting of heat recovery; a heated staircase 10 °C", () => {
  S.plan = null;
  S.heat.vent = "nat";
  const cor = { id: "c", name: "Коридор", area: 8, h: 2.5, t: 15, aWall: 0, aWin: 0, aRoof: 0, aFloor: 8, uFloor: 0.4, n: 0.5 };
  const bath = { id: "b", name: "Ванна", area: 5, h: 2.5, t: 24, aWall: 0, aWin: 0, aFloor: 5, uFloor: 0.4 };
  const liv = { id: "l", name: "Вітальня", area: 20, h: 2.5, t: 20, aWall: 10, aWin: 3, aFloor: 20, uFloor: 0.4 };
  S.heat.rooms = [cor, bath, liv];
  assert.equal(V.loss(cor).air, 0, "an inner corridor without a window — the old 0,5 of the form is not a choice");
  near(V.loss(bath).air, 0.34 * 50 * 4, 1e-9);
  near(V.loss(liv).air, 0.34 * 0.5 * 50 * 32, 1e-9);
  // the worker's own value wins
  cor.n = 0.5; cor.nSet = 1;
  near(V.loss(cor).air, 0.34 * 0.5 * 20 * 27, 1e-9);
  // heat recovery: the living room's air at θrec = −12 + 0,8 · 32 = 13,6 °C plus the leaks
  S.heat.vent = "hrv"; S.heat.eta = 80; S.heat.n50 = 1;
  assert.deepEqual({ ...V.cfg() }, { k: "hrv", eta: 0.8, n50: 1, fqv: 0.05 });
  near(V.loss(liv).air, 0.34 * 25 * 6.4 + 0.34 * 2.5 * 32, 1e-9);
  S.heat.vent = "nat";
  assert.equal(V.tFor("Schodiště"), 10);
  assert.equal(V.tFor("Сходи"), 10);
  assert.equal(V.tFor("Garáž"), 5);
  assert.equal(V.tFor("Хол зі сходами"), 15);
});

test("the protocol of the functional heating: the schedule day by day with dates, the age of the screed, the result", () => {
  const p = { kind: "zatop", date: "2026-12-20", system: "podlahové vytápění – 3 místnosti, 6 okruhů", source: "tepelné čerpadlo 8 kW", screed: "cementový potěr",
    screed_date: "2026-11-20", start_date: "2026-12-12", p_pour: 3, t_max: 35, vent: "1", result: "ok", tech: "Petro", client_name: "Jana Nováková",
    days: [25, 25, 25, 30, 35, 35, 35, 35].map((t, i) => ({ day: i + 1, plan: t, real: t, note: i === 0 ? "start" : "" })) };
  const h = renderProtocol({ job: { address: "Korunní 20, Praha 2" }, client: { name: "Jana Nováková" }, p, settings: { firm: "Váš Instalatér" } });
  assert.match(h, /Protokol o funkčním zátopu podlahového vytápění/);
  assert.match(h, /dle ČSN EN 1264-4/);
  assert.match(h, /22 dní po položení potěru/);
  assert.match(h, /<td class="r">8<\/td><td><span class="dt">19\. 12\. 2026<\/span><\/td><td class="r">35<\/td><td class="r">35<\/td>/, "day 8 falls on 19 December");
  // on a phone the note of a day moves under its date (the note column is hidden below 560 px)
  assert.match(h, /<span class="dt">12\. 12\. 2026<\/span><span class="nar">start<\/span>/);
  assert.match(h, /3 dny teplota přívodu 25 °C, poté zvyšování o 5 °C denně/);
  assert.match(h, /není to vysoušecí ohřev/);
  assert.match(h, /Funkční zátop PROVEDEN/);
  assert.match(h, /Jana Nováková/);
  assert.ok(!/[а-яіїєґ]/i.test(h.replace(/<script[\s\S]*?<\/script>/g, "")), "Czech only");
  // a draft: no measured values yet
  const d = renderProtocol({ job: {}, client: {}, p: { ...p, vent: "", result: "", days: p.days.map((x) => ({ ...x, real: null })) }, settings: {} });
  assert.match(d, /Rozpracováno/);
  assert.match(d, /Zátop dosud nebyl dokončen/);
});

test("the boiler room: safety valve, gauge, fill/drain, air vent, sludge separator once; condensate by the source; none on central heating", () => {
  S.floor = { pipe: "pexa17", manifold: 3, tf: 35, tr: 30, feed: 5 };
  S.heat.vent = "nat";
  const only = () => [{ id: "a", name: "Pokoj", area: 16, h: 2.6, t: 20, floor: "only" }];
  // a house heated only by the floor: the items come with the floor
  S.plan = { kind: "house", h: 2.8, levels: [0], srcKind: "hp" };
  S.heat.rooms = only();
  let b = T.calcFloor().bag;
  assert.equal(bagItem(b, /Запобіжний клапан опалення/).qty, 1);
  assert.equal(bagItem(b, /Манометр опалення/).qty, 1);
  assert.equal(bagItem(b, /наповнення й зливу/).qty, 2);
  assert.equal(bagItem(b, /Автоматичний відвітрювач/).qty, 1);
  assert.equal(bagItem(b, /Сепаратор шламу/).qty, 1);
  assert.ok(bagItem(b, /зовнішнього блока ТН/), "heat pump: condensate of the outdoor unit");
  assert.ok(!bagItem(b, /конденсаційний котел/));
  // a gas boiler: its condensate trap instead
  S.plan.srcKind = "gas";
  b = T.calcFloor().bag;
  assert.ok(bagItem(b, /конденсаційний котел/));
  assert.ok(!bagItem(b, /зовнішнього блока ТН/));
  // radiators and floor in one house: the items are counted with the radiators, not a second time with the floor
  S.heat.rooms = [{ id: "r", name: "Pokoj", area: 16, h: 2.6, t: 20, rad: 1, floor: "rad" }];
  const h = T.calcHeat();
  assert.equal(bagItem(h.bag, /Сепаратор шламу/).qty, 1);
  // a flat on the block's central heating: no source of its own, no boiler room
  S.plan = { kind: "flat", h: 2.7, levels: [0], heatSrc: "central" };
  S.heat.rooms = only();
  assert.ok(!bagItem(T.calcFloor().bag, /Сепаратор шламу/));
});

test("the heating screen with no radiator left (every room on the floor) does not break, whatever the piping mode", () => {
  // a plan laid out «by sections» earlier, then every room switched to floor heating: there is no radiator network
  S.plan = null;
  S.heat.sections = [{ id: "hm", name: "Від котла до 1-го трійника", parent: "0", length: 3, elbows: 2, rads: [] }, { id: "hsA", name: "До: Pokoj", parent: "hm", length: 4, elbows: 2, rads: ["a"] }];
  S.heat.rooms = [{ id: "a", name: "Pokoj", area: 16, h: 2.6, t: 20, floor: "only" }, { id: "b", name: "Koupelna", area: 6, h: 2.6, t: 24, floor: "only" }];
  for (const input of ["sections", "simple", "manifold"]) {
    S.heat.input = input;
    const h = T.heatHtml();
    assert.match(h, /Радіаторів у кімнатах немає/, input);
    assert.ok(!/data-act="hEdit"/.test(h), input + ": no radiator sections to edit");
  }
  assert.doesNotThrow(() => T.floorHtml());
  // with a radiator back the sections are shown with their pipe sizes again
  S.heat.input = "sections";
  S.heat.rooms[0].floor = "none";
  const h = T.heatHtml();
  assert.match(h, /data-act="hEdit" data-id="hm"/);
  assert.ok(!/Радіаторів у кімнатах немає/.test(h));
});
