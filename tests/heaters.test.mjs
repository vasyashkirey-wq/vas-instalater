// Heaters on the plan in the calculator (src/app/calc.js) without a browser: the picked heater's real length and depth,
// its place on the wall at that length, the warning when it does not fit, and the note when no length is enough.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const noop = () => {};
const doc = { addEventListener: noop, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const ctx = { window: { VI: { esc: String, icon: () => "", fld: () => "" } }, document: doc, localStorage: { getItem: () => null, setItem: noop }, navigator: {}, setTimeout, clearTimeout, console };
ctx.btoa = btoa; ctx.unescape = unescape;
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../src/app/plan.js", import.meta.url), "utf8"), ctx);
vm.runInContext(readFileSync(new URL("../src/app/calc.js", import.meta.url), "utf8"), ctx);
const T = ctx.window.VI_CALC_TEST, S = T.state(), H = T.heaters;
const near = (a, b, eps = 0.001) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

// a 5 × l m room alone: a 2 m window in the top wall, a door 1,0–1,9 m in the bottom one
const room = (l, more = {}) => ({ id: "p", name: "Pokoj", g: [{ x: 0, y: 0, w: 5, l }], area: 5 * l, h: 2.6, t: 20, level: 0, ext: {}, rads: 1,
  op: [{ id: "w", k: "0t", pos: 1.5, w: 2, h: 1.5, t: "win" }, { id: "d", k: "0b", pos: 1, w: 0.9, h: 2, t: "door" }], ...more });

test("the picked heater has its real length and depth for the drawing: panel by type, ladder width, sections, convector", () => {
  S.heat.tf = 70; S.heat.tr = 55;
  const cases = [
    [{ rt: "panel", ptype: "22" }, (h) => { const m = h.short.match(/^22-600×(\d+)$/); assert.ok(m, h.short); near(h.lenM, Number(m[1]) / 1000); near(h.dp, 0.1); }],
    [{ rt: "panel", ptype: "11", pmax: 3000 }, (h) => { const m = h.short.match(/^11-600×(\d+)$/); assert.ok(m, h.short); near(h.lenM, Number(m[1]) / 1000); near(h.dp, 0.063); }],
    [{ rt: "panel", ptype: "33" }, (h) => near(h.dp, 0.155)],
    [{ rt: "ladder" }, (h) => { const m = h.short.match(/×(\d+)$/); assert.ok(m, h.short); near(h.lenM, Number(m[1]) / 1000); near(h.dp, 0.035); }],
    [{ rt: "sect" }, (h) => { const n = Number(h.short.match(/^(\d+)/)[1]); near(h.lenM, n * 0.08); near(h.dp, 0.08); }],
    [{ rt: "conv", cw: 300 }, (h) => { const m = h.short.match(/(\d+)$/); near(h.lenM, Number(m[1]) / 1000); near(h.dp, 0.26); }],
    [{ rt: "el" }, (h) => assert.equal(h.lenM, undefined, "an electric heater has no length to fit")],
  ];
  for (const [set, check] of cases) {
    const r = room(4, set);
    S.heat.rooms = [r];
    const h = H.room(r);
    assert.ok(h, JSON.stringify(set));
    check(h);
  }
});

test("no panel long enough: the note says so instead of asking for a shorter one; too short a limit asks for the length needed", () => {
  S.heat.tf = 70; S.heat.tr = 55;
  const big = room(4, { rt: "panel", ph: 300, ptype: "10", pmax: 4000 });
  S.heat.rooms = [big];
  const h = H.room(big);
  assert.equal(h.short, "10-300×3000");
  assert.ok(!h.ok);
  assert.match(h.note, /^Навіть найдовший 10-300×3000 не дасть потрібного/);
  const lim = room(4, { rt: "panel", ptype: "22", pmax: 600 });
  S.heat.rooms = [lim];
  const h2 = H.room(lim);
  assert.match(h2.note, /^Не вміщається в 600 мм — потрібно (\d+) мм/);
  assert.ok(Number(h2.note.match(/потрібно (\d+)/)[1]) > 600);
});

test("heaters on the walls at their real length: under the window, dragged to a wall too short — the plan check says so", () => {
  S.heat.tf = 70; S.heat.tr = 55;
  // the program's place: under the window, at the picked length, the window's 2 m remembered as the slot
  const r = room(4, { rt: "panel", ptype: "22" });
  S.heat.rooms = [r];
  const [q] = H.places(r);
  assert.ok(q.real && q.fits && q.win && !q.own);
  near(q.len, H.room(r).lenM); near(q.slot, 2); near(q.x, 2.5); near(q.y, 0.12);
  // dragged to the right wall of a room 2,5 m deep: a 3 m heater does not fit on the 2,4 m left of it (5 cm off each corner)
  const s = room(2.5, { rt: "panel", ph: 300, ptype: "10", pmax: 3000, radAt: [{ x: 4.7, y: 1.2 }] });
  S.heat.rooms = [s];
  const [b] = H.places(s);
  assert.ok(b.own && b.real && !b.fits);
  assert.equal(b.key, "0r");
  near(b.free, 2.4); near(b.len, 2.4); near(b.want, 3); near(b.wall, 2.5);
  const warn = H.checks().filter((c) => /не вміщається на стіні/.test(c[1]));
  assert.equal(warn.length, 1, JSON.stringify(H.checks()));
  assert.equal(warn[0][0], "warn");
  assert.equal(warn[0][1], "«Pokoj»: радіатор 3000 мм не вміщається на стіні (вільно 2,4 м) — вищий радіатор, два менші або інша стіна (тягніть по плану).");
  assert.equal(warn[0][2], "p", "a tap on the check opens the room");
  // an electric heater has no length to fit: no check
  const e = room(2.5, { rt: "el", radAt: [{ x: 4.7, y: 1.2 }] });
  S.heat.rooms = [e];
  const [z] = H.places(e);
  assert.ok(!z.real && z.fits && z.own);
  assert.equal(H.checks().filter((c) => /не вміщається на стіні/.test(c[1])).length, 0);
});

test("the document drawing and the DXF: each heater with its size and output at the system temperatures, at its real length and depth", () => {
  S.heat.tf = 70; S.heat.tr = 55;
  const r = room(4, { rt: "panel", ptype: "22", rads: 2 });
  S.heat.rooms = [r];
  const h = H.room(r);
  const label = h.short + " · " + Math.round(h.give) + " W";
  const svg = Buffer.from(H.docPlans()[0].split(",")[1], "base64").toString("utf8");
  assert.equal(svg.split(">" + label + "<").length - 1, 2, `both heaters labelled «${label}»`);
  const marks = H.dxfSheets().flatMap((sh) => sh.marks).filter((m) => m.kind === "rad");
  assert.equal(marks.length, 2);
  for (const m of marks) {
    assert.equal(m.dxf, label);
    near(m.len, h.lenM); near(m.dp, 0.1);
    assert.ok(!m.bad);
    assert.ok(m.n === 1 || m.n === -1, "the side of the wall is known");
  }
  assert.equal(marks.map((m) => m.id).join(" "), "rad:p:0 rad:p:1");
});
