/* Váš Instalatér — план квартири або будинку з розмірів (window.VI_PLAN).
   Тут немає DOM: геометрія кімнат, тепловтрати з плану (ČSN EN 12831; підлога на ґрунті — fg1·fg2·Uequiv за ISO 13370; температури неопалюваних
   просторів — ČSN 06 0210), траси, шаблони, креслення SVG (вид зверху й аксонометрія), корекція фото плану
   (гомографія) і розбір даних далекоміра по Bluetooth.
   Кімната — один або кілька прямокутників у метрах: g: [{ x, y, w, l }], x, y — лівий верхній кут,
   w — уздовж x (праворуч), l — уздовж y (вниз). Сторони прямокутника: t — верх, r — право, b — низ, l — ліво.
   Ключ стіни: номер прямокутника + сторона ('0t'). Отвір: { id, k: '0t', pos (м від початку сторони), w, h, t }. */
(function (root) {
  'use strict';
  var TOL = 0.35;   // rooms closer than this share a wall: people measure inside dimensions, walls are 10–30 cm thick
  var EPS = 0.02;
  var SIDES = ['t', 'r', 'b', 'l'];

  function num(v, d) { var n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : d; }
  function r2(x) { return Math.round(x * 100) / 100; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function lev(r) { return num(r.level, 0); }
  function rects(r) {
    return ((r && r.g) || []).filter(function (g) { return g && num(g.w, 0) > 0 && num(g.l, 0) > 0; })
      .map(function (g) { return { x: num(g.x, 0), y: num(g.y, 0), w: num(g.w, 0), l: num(g.l, 0) }; });
  }
  function hasGeo(r) { return rects(r).length > 0; }
  function area(r) { return rects(r).reduce(function (s, g) { return s + g.w * g.l; }, 0); }
  function side(g, s) {
    if (s === 't') return { o: 'h', c: g.y, a: g.x, b: g.x + g.w, n: -1 };
    if (s === 'b') return { o: 'h', c: g.y + g.l, a: g.x, b: g.x + g.w, n: 1 };
    if (s === 'l') return { o: 'v', c: g.x, a: g.y, b: g.y + g.l, n: -1 };
    return { o: 'v', c: g.x + g.w, a: g.y, b: g.y + g.l, n: 1 };
  }
  // s2 lies across the wall from s1 (opposite outward normals, gap 0…tol)
  function faces(s1, s2, tol) {
    if (s1.o !== s2.o || s1.n === s2.n) return false;
    var gap = (s2.c - s1.c) * s1.n;
    return gap > -EPS && gap <= tol;
  }
  function ov(a0, a1, b0, b1) { return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)); }
  function rectOverlap(g, h) { return ov(g.x, g.x + g.w, h.x, h.x + h.w) * ov(g.y, g.y + g.l, h.y, h.y + h.l); }
  function roomOverlap(a, b) {
    var s = 0;
    rects(a).forEach(function (g) { rects(b).forEach(function (h) { s += rectOverlap(g, h); }); });
    return s;
  }
  function bbox(list) {
    var b = null;
    list.forEach(function (r) {
      rects(r).forEach(function (g) {
        if (!b) b = { x0: g.x, y0: g.y, x1: g.x + g.w, y1: g.y + g.l };
        else { b.x0 = Math.min(b.x0, g.x); b.y0 = Math.min(b.y0, g.y); b.x1 = Math.max(b.x1, g.x + g.w); b.y1 = Math.max(b.y1, g.y + g.l); }
      });
    });
    return b;
  }
  function onLevel(all, l) { return all.filter(function (r) { return lev(r) === l && hasGeo(r); }); }
  function biggest(r) { return rects(r).reduce(function (m, g) { return !m || g.w * g.l > m.w * m.l ? g : m; }, null); }

  // ---------- walls: which part of each side touches what ----------
  // kind: 'self' (another rectangle of the same room — no wall), 'room' (an internal wall to p.room), 'free' (outside the drawn rooms)
  function pieces(room, all) {
    var out = [], own = rects(room);
    var others = all.filter(function (o) { return o !== room && lev(o) === lev(room) && hasGeo(o); });
    own.forEach(function (g, i) {
      SIDES.forEach(function (s) {
        var sd = side(g, s), cover = [];
        function take(o2, tag) {
          var a = Math.max(sd.a, o2.a), b = Math.min(sd.b, o2.b);
          if (b - a > EPS) cover.push({ a: a, b: b, tag: tag });
        }
        own.forEach(function (h, j) { if (j !== i) SIDES.forEach(function (s2) { var o2 = side(h, s2); if (faces(sd, o2, EPS * 2)) take(o2, { self: true }); }); });
        others.forEach(function (o) { rects(o).forEach(function (h) { SIDES.forEach(function (s2) { var o2 = side(h, s2); if (faces(sd, o2, TOL)) take(o2, { room: o }); }); }); });
        cover.sort(function (x, y) { return x.a - y.a; });
        var cur = sd.a;
        function push(a, b, tag) {
          if (b - a <= EPS) return;
          out.push({ key: i + s, i: i, s: s, o: sd.o, c: sd.c, n: sd.n, a: a, b: b, len: b - a, sa: sd.a,
            kind: tag ? (tag.self ? 'self' : 'room') : 'free', room: tag && tag.room ? tag.room : null });
        }
        cover.forEach(function (cv) {
          if (cv.a > cur + EPS) push(cur, cv.a, null);
          if (cv.b > cur + EPS) push(Math.max(cur, cv.a), cv.b, cv.tag);
          cur = Math.max(cur, cv.b);
        });
        if (sd.b > cur + EPS) push(cur, sd.b, null);
      });
    });
    return out;
  }
  // a point on a wall piece: t = distance along the side from its start
  function pt(p, t, inset) {
    inset = inset || 0;
    return p.o === 'h' ? { x: t, y: p.c - p.n * inset } : { x: p.c - p.n * inset, y: t };
  }
  function opsOf(room) { return (room.op || []).filter(function (o) { return o && num(o.w, 0) > 0; }); }
  // parts of openings that sit on a wall piece; on a wall between two rooms also the door the other room keeps
  // (a door between rooms is stored once, in the room it opens into) → { op, a, b, len, shared, owner }
  function opsOn(room, p) {
    var out = opsOf(room).filter(function (o) { return o.k === p.key; }).map(function (o) {
      var a = p.sa + num(o.pos, 0), b = a + num(o.w, 0), len = ov(a, b, p.a, p.b);
      return len > EPS ? { op: o, a: Math.max(a, p.a), b: Math.min(b, p.b), len: len } : null;
    }).filter(Boolean);
    if (p.kind === 'room' && p.room) opsOf(p.room).forEach(function (o) {
      var g = rects(p.room)[Number(String(o.k).charAt(0))];
      if (!g) return;
      var sd = side(g, String(o.k).charAt(1));
      if (!faces(p, sd, TOL)) return;
      var a = sd.a + num(o.pos, 0), b = a + num(o.w, 0), len = ov(a, b, p.a, p.b);
      if (len > EPS) out.push({ op: o, a: Math.max(a, p.a), b: Math.min(b, p.b), len: len, shared: true, owner: p.room });
    });
    return out;
  }
  // the room on the other side of an opening and its facing side: null when the opening is in an outer wall
  function opOther(room, op, all) {
    var g = rects(room)[Number(String(op.k).charAt(0))];
    if (!g) return null;
    var sd = side(g, String(op.k).charAt(1)), a = sd.a + num(op.pos, 0), b = a + num(op.w, 0), best = null;
    (all || []).forEach(function (o) {
      if (o === room || lev(o) !== lev(room) || !hasGeo(o)) return;
      rects(o).forEach(function (h, j) {
        SIDES.forEach(function (s2) {
          var sd2 = side(h, s2);
          if (!faces(sd, sd2, TOL)) return;
          var len = ov(a, b, sd2.a, sd2.b);
          if (len > EPS && (!best || len > best.len)) best = { room: o, key: j + s2, sd: sd2, side: sd, len: len };
        });
      });
    });
    return best;
  }
  // doors between rooms, each once: [{ room (it opens into), other, op, w }]
  function innerDoors(all) {
    var out = [];
    (all || []).forEach(function (r) {
      if (!hasGeo(r)) return;
      opsOf(r).forEach(function (o) {
        if ((o.t || 'win') !== 'door') return;
        var x = opOther(r, o, all);
        if (x) out.push({ room: r, other: x.room, op: o, w: num(o.w, 0) });
      });
    });
    return out;
  }

  // ---------- what is behind a wall / ceiling / floor ----------
  // ČSN 06 0210 (θe = −12 °C): staircase with doors outside 0 °C (+3 on floors 2–4, +6 higher), cellar under ground +5 °C,
  // garage-like rooms (mostly outdoors, with outside doors) and attics under a tight roof without insulation θe + 9 °C.
  var EXT = {
    out: { ua: 'Вулиця', cz: 'exteriér' },
    nb: { ua: 'Сусіди (опалюване, 20 °C)', cz: 'sousední byt (20 °C)', t: 20 },
    nb15: { ua: 'Рідко опалюване (15 °C)', cz: 'zřídka vytápěný prostor (15 °C)', t: 15 },
    stair: { ua: 'Під’їзд, сходи без опалення', cz: 'nevytápěné schodiště' },
    cellar: { ua: 'Підвал без опалення (+5 °C)', cz: 'nevytápěný sklep (+5 °C)', t: 5 },
    garage: { ua: 'Гараж, сарай без опалення', cz: 'nevytápěná garáž' , dte: 9 },
    attic: { ua: 'Горище без опалення', cz: 'nevytápěná půda', dte: 9 },
    gnd: { ua: 'Земля', cz: 'zemina' },
    none: { ua: 'Опалюване — без втрат', cz: 'vytápěný prostor' }
  };
  var WALL_OUT = { out: 1, gnd: 1, garage: 1, attic: 1 };   // these walls are built as outer walls (U стін)
  function thetaOf(cls, ctx, l) {
    if (cls === 'out') return ctx.te;
    if (cls === 'stair') {
      var fl = ctx.kind === 'flat' ? num(ctx.flatFl, 1) : l + 1;
      return (ctx.te <= -18 ? -3 : 0) + (fl >= 5 ? 6 : fl >= 2 ? 3 : 0);
    }
    var e = EXT[cls];
    if (!e || cls === 'none' || cls === 'gnd') return null;
    return e.dte != null ? ctx.te + e.dte : e.t;
  }
  function bOf(cls, ti, ctx, l, theta) {
    var dt = ti - ctx.te;
    if (!(dt > 0)) return 0;
    if (cls === 'gnd') return 0.5;                      // a wall on the ground (heated basement), simplified; floors — gndFloor()
    var th = theta != null ? theta : thetaOf(cls, ctx, l);
    if (th == null) return 0;
    return clamp((ti - th) / dt, 0, 1);
  }
  // ---------- floor on the ground: ČSN EN 12831 (H_T,ig) with U_equiv by ČSN EN ISO 13370 ----------
  // H_T,ig = fg1 · fg2 · A · U_equiv · Gw;  fg1 = 1,45 — the yearly swing of the outdoor temperature,
  // fg2 = (θint − θm,e) / (θint − θe), θm,e — mean outdoor temperature of the heating season (ČSN 38 3350),
  // Gw = 1,0 — ground water deeper than 1 m under the slab.
  // U_equiv of a slab on the ground, ISO 13370: B′ = A / (0,5·P) of the whole ground floor (outer sizes),
  // dt = w + λ·(Rsi + Rf + Rse), λ = 2,0 W/(m·K) (clay / silt), Rsi = 0,17, Rse = 0,04 m²K/W;
  //   dt < B′: U = 2λ / (π·B′ + dt) · ln(π·B′/dt + 1);   dt ≥ B′ (well insulated): U = λ / (0,457·B′ + dt)
  // In the plan the floor keeps its own U; b = fg1·fg2·U_equiv / U, so that A·U·b = fg1·fg2·A·U_equiv.
  var LAMBDA_G = 2.0, RSI_F = 0.17, RSE_F = 0.04, FG1 = 1.45, GW = 1.0;
  function uSlab(uFloor, B, w) {
    var rf = Math.max(0, 1 / uFloor - RSI_F - RSE_F), dt = w + LAMBDA_G * (RSI_F + rf + RSE_F);
    return dt < B ? 2 * LAMBDA_G / (Math.PI * B + dt) * Math.log(Math.PI * B / dt + 1) : LAMBDA_G / (0.457 * B + dt);
  }
  // the ground floor of the house as a whole: heated area and the perimeter to the outside / unheated spaces
  function slabOf(ctx) {
    var all = ctx.rooms || [], low = Math.min.apply(null, levelsOf(ctx, all)), A = 0, P = 0, wt = Math.max(0, num(ctx.wt, 0));
    onLevel(all, low).forEach(function (r) {
      if (r.nh) return;
      A += area(r);
      pieces(r, all).forEach(function (p) {
        if (p.kind === 'free') { var c = (r.ext && r.ext[p.key]) || 'out'; if (c === 'out' || c === 'garage') P += p.len; }
        else if (p.kind === 'room' && p.room.nh) P += p.len;
      });
    });
    if (P > 0 && wt > 0) { A += P * wt + 4 * wt * wt; P += 8 * wt; }   // outer sizes of a compact plan
    return { A: A, P: P, B: P > 0 ? A / (0.5 * P) : 0, w: wt > 0 ? wt : 0.3 };
  }
  function gndFloor(ti, uFloor, ctx) {
    var te = ctx.te, tm = ctx.tm != null && isFinite(Number(ctx.tm)) ? Number(ctx.tm) : te + 16.3, s = slabOf(ctx);
    if (!(s.B > 0.3) || !(uFloor > 0) || !(ti > te)) return { b: 0.5 };   // nothing to measure: the old simplification
    var fg2 = clamp((ti - tm) / (ti - te), 0, 1), ue = uSlab(uFloor, s.B, s.w);
    return { b: FG1 * fg2 * GW * ue / uFloor, fg1: FG1, fg2: fg2, gw: GW, ue: ue, B: s.B, A: s.A, P: s.P, tm: tm };
  }
  // all levels of the plan, low → high
  function levelsOf(ctx, all) {
    var lv = (ctx.levels && ctx.levels.length ? ctx.levels : all.map(lev)).slice();
    return lv.length ? lv : [0];
  }

  // ---------- sloped ceilings (mansard): room.sl = { k: knee wall height (nadezdívka) m, a: slope °, s: ['0t', '0b'] } ----------
  // The ceiling rises from the knee wall at the angle a until it reaches the clear height h of the room.
  // For every sloped side: d — horizontal depth of the slope (m), len — its length; the room loses volume under the slope.
  function slopeOf(room) {
    var sl = room && room.sl, gs = rects(room);
    if (!sl || !sl.s || !sl.s.length || !gs.length) return null;
    var hc = num(room.h, 2.6), hk = clamp(num(sl.k, 1.2), 0, hc), ang = clamp(num(sl.a, 45), 10, 75);
    var tan = Math.tan(ang * Math.PI / 180), cos = Math.cos(ang * Math.PI / 180), out = { hk: hk, hc: hc, a: ang, tan: tan, cos: cos, sides: {}, proj: 0, roof: 0, vol: 0 };
    sl.s.forEach(function (key) {
      var i = Number(String(key).charAt(0)), sd = String(key).charAt(1), g = gs[i];
      if (!g || SIDES.indexOf(sd) < 0) return;
      var across = sd === 't' || sd === 'b' ? g.l : g.w, opp = { t: 'b', b: 't', l: 'r', r: 'l' }[sd];
      if (sl.s.indexOf(i + opp) >= 0) across /= 2;                 // both sides slope: they meet in the middle at most
      var d = Math.min((hc - hk) / tan, across), len = sd === 't' || sd === 'b' ? g.w : g.l;
      if (!(d > 0.01)) return;
      out.sides[key] = { d: d, len: len, i: i, s: sd };
      out.proj += len * d;
      out.roof += len * d / cos;
      out.vol += len * (d * (hc - hk) - tan * d * d / 2);
    });
    return out.proj > 0 ? out : null;
  }
  // the part of a gable wall piece (a side of the same rectangle across the slope) that the slope cuts off, m²
  function gableCut(sl, p, g) {
    if (!sl || !g) return 0;
    var cut = 0;
    Object.keys(sl.sides).forEach(function (key) {
      var q = sl.sides[key], r;
      if (q.i !== p.i || q.s === p.s || OPP[q.s] === p.s) return;
      // distance of the piece from the sloped wall, along the gable
      if (q.s === 't') r = [p.a - g.y, p.b - g.y];
      else if (q.s === 'b') r = [g.y + g.l - p.b, g.y + g.l - p.a];
      else if (q.s === 'l') r = [p.a - g.x, p.b - g.x];
      else r = [g.x + g.w - p.b, g.x + g.w - p.a];
      var lo = Math.max(0, r[0]), hi = Math.min(q.d, r[1]);
      if (hi > lo) cut += (sl.hc - sl.hk) * (hi - lo) - sl.tan * (hi * hi - lo * lo) / 2;
    });
    return cut;
  }

  // ---------- external dimensions (ČSN 73 0540-4, ČSN EN ISO 13789): outer walls from corner to corner on the outside ----------
  // wt — outer wall thickness, wi — internal wall thickness (m). An outer corner adds wt to the length of the wall,
  // an internal wall at the corner adds half of its thickness (to its axis). The slab under the walls belongs to the floor / roof.
  var CORNER = { t: ['l', 'r'], b: ['l', 'r'], l: ['t', 'b'], r: ['t', 'b'] };
  var OPP = { t: 'b', b: 't', l: 'r', r: 'l' };
  function extOf(room, ps, wt, wi, isOut) {
    var res = { add: {}, strip: 0, corners: 0 };
    if (!(wt > 0)) return res;
    var gs = rects(room);
    ps.forEach(function (p, k) {
      if (p.kind !== 'free' || !isOut(p)) return;
      var g = gs[p.i], sd = side(g, p.s), add = 0, strip = p.len * wt;
      [[p.a, sd.a, 0], [p.b, sd.b, 1]].forEach(function (e) {
        if (Math.abs(e[0] - e[1]) > 0.02) return;                    // the piece does not reach the corner of the rectangle
        var adj = CORNER[p.s][e[2]], at = sd.c;                       // the corner lies on the adjacent side at our constant coordinate
        var q = ps.find(function (o) { return o.i === p.i && o.s === adj && at >= o.a - 0.02 && at <= o.b + 0.02; });
        if (!q || q.kind === 'self') return;
        if (q.kind === 'free' && isOut(q)) { add += wt; strip += wt * wt / 2; res.corners += 0.5; }   // the corner square is shared by two walls
        else { add += wi / 2; strip += wi / 2 * wt; }               // an internal wall or a wall to the neighbours: to its axis
      });
      res.add[k] = add;
      res.strip += strip;
    });
    ps.forEach(function (p) { if (p.kind === 'room') res.strip += p.len * wi / 2; });
    return res;
  }

  // ---------- heat loss of a room from the plan ----------
  // ctx: { rooms, te, U: { wall, win, door, roof, floor, inner }, tb, H (storey height), kind: 'house' | 'flat',
  //        flat: { above, below, fl }, roof: 'out' | 'attic', levels: [...], wt, wi (external dimensions, m) }
  // ---------- ventilation (ČSN EN 12831-1) ----------
  // natural ventilation — the simplified method: Φ = 0,34·n_min·V·(θi − θe), n_min = 0,5 h⁻¹ in habitable and occupied rooms,
  // 0 in ancillary rooms without a window (corridor, pantry, WC); a bathroom or WC without a window gets its air from the rooms
  // around (20 °C) through the extract fan: Φ = 0,34·V_transfer·(θi − 20), 50 m³/h bathroom, 25 m³/h WC (ČSN EN 15665/Z1).
  // Mechanical ventilation with heat recovery — the universal method: supply air at θrec = θe + η·(20 − θe) into the living
  // rooms, extract from the bathroom, WC and kitchen, the leaks of the envelope n50·f_qv (f_qv 0,05, normal shielding) in the
  // rooms with an outer wall: Φ = Φ_env + Φ_sup + Φ_transfer (Zmrhal, Boháč, VVI 2/2021).
  var AUX_RE = /коридор|передпок|хол|комор|гардероб|сход|chodba|předsíň|zádveří|hala|komor|spíž|šatna|schod|úklid/i;
  var BATH_RE = /ванн|душ|koupel|sprch/i, WC_RE = /туалет|вбиральн|убиральн|\bwc\b|záchod/i, KITCH_RE = /кухн|kuchy[nň]|\bkk\b/i;
  // a kitchen in a living room («Кухня + вітальня», «Obývací pokoj + KK», a kitchenette) is a living room with supply air —
  // in the example of ČVUT (Zmrhal, Boháč, VVI 2/2021, table 1) «Obývací pokoj + KK» has supply 55 and extract 40 m³/h
  var LIVE_RE = /вітальн|гостин|студі|obýv|obyv|\bkk\b|kout|ateliér|jídeln|їдальн/i;
  var V_EXH = { bath: 50, wc: 25 }, T_TRANSFER = 20;
  function ventRole(name) {
    var n = String(name || '');
    return BATH_RE.test(n) ? 'bath' : WC_RE.test(n) ? 'wc' : KITCH_RE.test(n) ? (LIVE_RE.test(n) ? 'room' : 'kitchen') : AUX_RE.test(n) ? 'aux' : 'room';
  }
  // the air change the worker typed; 0,5 without the mark is the old default of the form, not a choice
  function nOwn(room) {
    var v = room && room.n;
    if (v == null || v === '') return null;
    v = num(v, NaN);
    if (!isFinite(v)) return null;
    return room.nSet || v !== 0.5 ? Math.max(0, v) : null;
  }
  function airLoss(o, ctx) {
    var te = num(ctx.te, -12), ti = num(o.ti, 20), dt = ti - te, V = Math.max(0, num(o.V, 0)), role = ventRole(o.name), vk = ctx.vent || {};
    var own = o.n != null && isFinite(o.n), res = { q: 0, env: 0, sup: 0, tr: 0, n: null, role: role, mode: vk.k === 'hrv' ? 'hrv' : 'nat', own: own, vTr: 0 };
    if (!(dt > 0) || !(V > 0)) return res;
    var nMin = own ? Math.max(0, o.n) : !o.win && role !== 'room' && role !== 'kitchen' ? 0 : 0.5;
    if (res.mode === 'nat') {
      res.n = nMin;
      res.env = 0.34 * nMin * V * dt;
      if (!own && !o.win && V_EXH[role]) { res.vTr = V_EXH[role]; res.tr = 0.34 * res.vTr * Math.max(0, ti - T_TRANSFER); }
    } else {
      var eta = clamp(num(vk.eta, 0.8), 0, 0.95), n50 = Math.max(0, num(vk.n50, 1)), fq = clamp(num(vk.fqv, 0.05), 0, 0.1);
      var trec = te + eta * (T_TRANSFER - te), vSup = role === 'room' ? (own ? o.n : 0.5) * V : 0;
      var vEx = V_EXH[role] || (role === 'kitchen' ? 0.5 * V : 0), vEnv = o.ext ? n50 * fq * V : 0, vMin = (role === 'room' ? 0 : nMin) * V;
      var vOut = Math.max(vEnv, vMin - Math.max(vSup, vEx));
      res.trec = trec; res.vSup = vSup; res.vTr = vEx; res.vEnv = vOut;
      res.env = 0.34 * vOut * dt;
      res.sup = 0.34 * vSup * Math.max(0, ti - trec);
      res.tr = 0.34 * vEx * Math.max(0, ti - T_TRANSFER);
      res.n = r2((vOut + vSup) / V);
    }
    res.q = res.env + res.sup + res.tr;
    return res;
  }

  function loss(room, ctx) {
    var all = ctx.rooms, L = lev(room), ti = num(room.t, 20), dt = ti - ctx.te;
    var U = {}, k;
    for (k in ctx.U) U[k] = ctx.U[k];
    for (k in (room.U || {})) if (num(room.U[k], 0) > 0) U[k] = num(room.U[k], 0);
    var H = num(ctx.H, 2.9), items = [], tbA = 0, outLen = 0, winA = 0, outOp = false;
    var res = { wall: 0, win: 0, roof: 0, floor: 0, bridges: 0, air: 0, total: 0, items: items, outLen: 0, winA: 0 };
    if (room.nh || !(dt > 0) || !hasGeo(room)) return res;
    function add(el, cls, A, u, b, env) {
      if (!(A > 0.005) || !(b > 0) || !(u > 0)) return;
      var q = A * u * b * dt;
      items.push({ el: el, cls: cls, A: A, U: u, b: b, q: q });
      res[el === 'door' ? 'win' : el] += q;
      if (env) tbA += A * b;
    }
    var hc = num(room.h, 2.6), slab = Math.max(0, H - hc), sl = slopeOf(room), gs = rects(room);
    var wt = Math.max(0, num(ctx.wt, 0)), wi = wt > 0 ? Math.max(0, num(ctx.wi, 0.15)) : 0;
    var ps = pieces(room, all);
    var ext = extOf(room, ps, wt, wi, function (p) { return !!WALL_OUT[(room.ext && room.ext[p.key]) || 'out']; });
    ps.forEach(function (p, idx) {
      if (p.kind === 'self') return;
      var cls, th = null;
      if (p.kind === 'room') { cls = p.room.nh ? 'unh' : 'int'; th = num(p.room.t, p.room.nh ? 5 : 20); }
      else cls = (room.ext && room.ext[p.key]) || 'out';
      if (cls === 'none') return;
      var b = bOf(cls, ti, ctx, L, th);
      var env = cls !== 'int' && cls !== 'nb' && cls !== 'nb15';
      var aOp = 0, len = p.len + (ext.add[idx] || 0);
      // under a slope only the knee wall stays (+ the floor slab); a gable loses the triangle the slope cuts off
      var aW = len * (sl && sl.sides[p.key] ? sl.hk + slab : H) - gableCut(sl, p, gs[p.i]);
      opsOn(room, p).forEach(function (x) {
        var a = x.len * num(x.op.h, 1.5), t = x.op.t || 'win';
        aOp += a;
        if (cls === 'out' && (t === 'win' || t === 'bdoor')) winA += a;
        if (cls === 'out') outOp = true;
        add(t === 'win' || t === 'bdoor' ? 'win' : 'door', cls, a, t === 'win' || t === 'bdoor' ? U.win : U.door, b, env);
      });
      if (cls === 'out') outLen += len;
      add('wall', cls, aW - aOp, WALL_OUT[cls] ? U.wall : U.inner, b, env);
    });
    // ceiling and floor: the parts not covered by rooms of the next level
    var lv = levelsOf(ctx, all), top = Math.max.apply(null, lv), low = Math.min.apply(null, lv);
    var a = area(room);
    function surf(el, dl, edgeCls) {
      var near = onLevel(all, L + dl), cov = 0;
      near.forEach(function (o) {
        var x = roomOverlap(room, o);
        if (!(x > 0.005)) return;
        cov += x;
        if (o.nh) add(el, 'unh', x, U.inner, bOf('unh', ti, ctx, L, num(o.t, 5)), true);
      });
      var rest = Math.max(0, a - cov);
      if (el === 'roof' && sl) {
        // the slopes are the roof itself, the rest of the ceiling is flat
        var bo = bOf('out', ti, ctx, L), sa = 0;
        Object.keys(sl.sides).forEach(function (key) { var q = sl.sides[key]; sa += q.len * (q.d + wt) / sl.cos; });
        add('roof', 'out', sa, U.roof, bo, true);
        res.slope = sa;
        rest = Math.max(0, rest - sl.proj);
      }
      if (rest < 0.01) return;
      var cls = edgeCls(near.length > 0);
      if (!cls || cls === 'none') return;
      var outer = el === 'roof' ? (cls === 'out' || cls === 'attic') : (cls === 'gnd' || cls === 'out' || cls === 'cellar' || cls === 'garage');
      // external dimensions: the slab reaches the outer face of the outer walls and the axis of the internal ones
      var A = rest + (outer && wt > 0 && a > 0 ? ext.strip * rest / a : 0);
      var u = outer ? (el === 'roof' ? U.roof : U.floor) : U.inner, b = bOf(cls, ti, ctx, L);
      if (el === 'floor' && cls === 'gnd') { res.gnd = gndFloor(ti, u, ctx); b = res.gnd.b; }
      add(el, cls, A, u, b, el === 'roof' && outer);
    }
    var flat = ctx.kind === 'flat', fa = (ctx.flat && ctx.flat.above) || 'nb', fb = (ctx.flat && ctx.flat.below) || 'nb';
    surf('roof', 1, function (any) {
      if (L === top) return flat ? (fa === 'roof' ? 'out' : fa) : (ctx.roof === 'attic' ? 'attic' : 'out');
      return any ? 'out' : 'none';           // a level above exists, nothing drawn over this part: a flat roof / terrace
    });
    surf('floor', -1, function (any) {
      if (L === low) return flat ? fb : (L > 0 ? 'out' : 'gnd');
      if (any) return L > 0 ? 'out' : 'gnd';  // over an overhang, or the part of the floor beside the cellar
      return lv.indexOf(L - 1) >= 0 && L - 1 === -1 ? 'cellar' : 'none';
    });
    res.bridges = num(ctx.tb, 0.05) * tbA * dt;
    res.vol = Math.max(0, a * hc - (sl ? sl.vol : 0));
    res.vent = airLoss({ name: room.name, V: res.vol, ti: ti, win: outOp, ext: outLen > 0 || outOp, n: nOwn(room) }, ctx);
    res.air = res.vent.q;
    res.total = res.wall + res.win + res.roof + res.floor + res.bridges + res.air;
    res.outLen = outLen; res.winA = winA; res.outOp = outOp;
    return res;
  }

  // ---------- positions for pipes ----------
  function mdist(a, b) { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }
  function closestIn(room, p, inset) {
    var best = null;
    rects(room).forEach(function (g) {
      var i = Math.min(inset || 0, g.w / 2, g.l / 2);
      var q = { x: clamp(p.x, g.x + i, g.x + g.w - i), y: clamp(p.y, g.y + i, g.y + g.l - i) };
      var d = Math.hypot(q.x - p.x, q.y - p.y);
      if (!best || d < best.d) best = { x: q.x, y: q.y, d: d };
    });
    return best ? { x: r2(best.x), y: r2(best.y) } : null;
  }
  function center(room) { var g = biggest(room); return g ? { x: g.x + g.w / 2, y: g.y + g.l / 2 } : { x: 0, y: 0 }; }
  function inRoom(room, p) { return rects(room).some(function (g) { return p.x >= g.x - EPS && p.x <= g.x + g.w + EPS && p.y >= g.y - EPS && p.y <= g.y + g.l + EPS; }); }
  // ---------- heaters ----------
  // the walls a heater can stand at: every wall of the room (also one to a neighbour), not a seam between its own parts
  function radWalls(room, all) { return pieces(room, all).filter(function (p) { return p.kind !== 'self' && p.len >= 0.4; }); }
  function isWin(x) { return (x.op.t || 'win') === 'win'; }
  // a heater of length L wanted at t along wall piece p: moved along the wall off the doors and 5 cm off the corners
  // → { t, fits, free } — fits: false where no free part of the wall is that long (free: the longest free part, m)
  function radAlong(room, p, t, L) {
    var m = 0.05, free = [], cur = p.a + m;
    opsOn(room, p).filter(function (x) { return !isWin(x); }).sort(function (u, v) { return u.a - v.a; }).forEach(function (d) {
      if (d.a - m > cur + EPS) free.push([cur, d.a - m]);
      cur = Math.max(cur, d.b + m);
    });
    if (p.b - m > cur + EPS) free.push([cur, p.b - m]);
    var best = null, most = 0;
    free.forEach(function (f) {
      var w = f[1] - f[0], fits = w >= L - 1e-6, c = fits ? clamp(t, f[0] + L / 2, f[1] - L / 2) : (f[0] + f[1]) / 2;
      var d = Math.abs(c - t) + (fits ? 0 : 1e3 - w);
      most = Math.max(most, w);
      if (!best || d < best.d) best = { t: c, fits: fits, d: d };
    });
    return best ? { t: best.t, fits: best.fits, free: most } : { t: (p.a + p.b) / 2, fits: false, free: 0 };
  }
  // where a heater dragged to point P goes: the nearest wall of its own room; near a window — in the middle under it,
  // elsewhere moved along the wall out of a door and off the corners
  function radSnap(room, all, P) {
    var best = null;
    radWalls(room, all).forEach(function (p) {
      var along = p.o === 'h' ? P.x : P.y, across = p.o === 'h' ? P.y : P.x, t = clamp(along, p.a, p.b);
      var d = Math.hypot(across - p.c, along - t);
      if (!best || d < best.d - 1e-9) best = { p: p, t: t, d: d };
    });
    if (!best) return null;
    var p = best.p, win = opsOn(room, p).filter(function (x) { return isWin(x) && best.t >= x.a - 0.15 && best.t <= x.b + 0.15; })[0];
    var len = win ? win.len : Math.min(1.2, p.len * 0.6), t = win ? (win.a + win.b) / 2 : best.t;
    if (!win) { var a = radAlong(room, p, t, len); if (a.fits) t = a.t; }   // not in a door, not in a corner
    var q = pt(p, t, 0.12);
    return { p: p, t: t, x: r2(q.x), y: r2(q.y), o: p.o, len: len, win: !!win, wall: r2(p.len) };
  }
  // heaters stand under the widest windows; without windows — at the longest outer wall, else along a wall without a door.
  // A heater the worker dragged (room.radAt[i] = {x, y}) keeps its place at the nearest wall; the others take the best
  // places left. → [{ x, y (12 cm off the wall), o, n, len (the window or the wall it is meant for), key, t, win, own }]
  function radPoints(room, all, n) {
    n = Math.max(1, Math.round(n || 1));
    var ps = pieces(room, all), cands = [], out = [], used = [], man = Array.isArray(room.radAt) ? room.radAt : [];
    function put(i, p, t, len, win, own) {
      var q = pt(p, t, 0.12);
      out[i] = { x: r2(q.x), y: r2(q.y), o: p.o, n: p.n, len: len, key: p.key, t: r2(t), win: !!win, own: !!own };
      used.push({ key: p.key, t: t, len: len });
    }
    for (var i = 0; i < n; i++) {
      var M = man[i];
      if (M && isFinite(M.x) && isFinite(M.y)) { var sn = radSnap(room, all, M); if (sn) put(i, sn.p, sn.t, sn.len, sn.win, true); }
    }
    ps.forEach(function (p) {
      if (p.kind !== 'free' || ((room.ext && room.ext[p.key]) || 'out') !== 'out') return;
      opsOn(room, p).forEach(function (x) { if (isWin(x)) cands.push({ p: p, m: (x.a + x.b) / 2, len: x.len, w: x.len }); });
    });
    cands.sort(function (a, b) { return b.w - a.w; });
    // then the longest outer walls; with no outer wall (a flat's hall, an inner bathroom) the longest wall without a door
    ps.filter(function (p) { return p.kind === 'free' && ((room.ext && room.ext[p.key]) || 'out') === 'out'; })
      .sort(function (a, b) { return b.len - a.len; })
      .forEach(function (p) { cands.push({ p: p, m: (p.a + p.b) / 2, len: Math.min(1.2, p.len * 0.6), w: 0 }); });
    var doorOn = function (p) { return opsOn(room, p).some(function (x) { return !isWin(x); }); };
    ps.filter(function (p) { return p.kind !== 'self' && p.len >= 0.8; }).sort(function (a, b) { return (doorOn(a) - doorOn(b)) || (b.len - a.len); })
      .forEach(function (p) { cands.push({ p: p, m: (p.a + p.b) / 2, len: Math.min(1.0, p.len * 0.5), w: 0 }); });
    // a place another heater already stands at is taken
    var taken = function (c) { return used.some(function (u) { return u.key === c.p.key && Math.abs(u.t - c.m) < (u.len + c.len) / 2; }); };
    for (var j = 0, k = 0; j < n; j++) {
      if (out[j]) continue;
      while (k < cands.length && taken(cands[k])) k++;
      if (k < cands.length) { var c = cands[k++]; put(j, c.p, c.m, c.len, c.w > 0, false); }
    }
    for (var z = 0; z < n; z++) if (!out[z]) { var cc = center(room); out[z] = { x: r2(cc.x), y: r2(cc.y), o: 'h', n: 1, len: 1, key: null, t: 0, win: false, own: false }; }
    return out;
  }
  // a heater of its real length L (m) at its place q: moved along the wall off the doors and corners, as long as fits
  // → { x, y, len, fits, free, wall } — wall: the length of that wall piece
  function radFit(room, all, q, L) {
    var p = q.key ? pieces(room, all).filter(function (w) { return w.key === q.key && q.t >= w.a - EPS && q.t <= w.b + EPS; })[0] : null;
    if (!p) return { x: q.x, y: q.y, len: L, fits: true, free: L, wall: L };
    var a = radAlong(room, p, q.t, L), len = a.fits ? L : Math.min(L, Math.max(0.2, a.free)), c = pt(p, a.t, 0.12);
    return { x: r2(c.x), y: r2(c.y), len: len, fits: a.fits, free: r2(a.free), wall: r2(p.len) };
  }
  // where the fixtures of a room are: set by hand (room.wet) or the corner nearest the stack
  function wetPoint(room, stack) {
    if (room.wet && inRoom(room, room.wet)) return { x: num(room.wet.x, 0), y: num(room.wet.y, 0) };
    return stack ? closestIn(room, stack, 0.35) : center(room);
  }
  // an orthogonal route a → b (first along x, then along y)
  function lpath(a, b, yFirst) {
    if (Math.abs(a.x - b.x) < EPS || Math.abs(a.y - b.y) < EPS) return [a, b];
    return yFirst ? [a, { x: a.x, y: b.y }, b] : [a, { x: b.x, y: a.y }, b];
  }

  // ---------- floor heating loops ----------
  // Every rectangle of a room is cut into strips across the side nearest to where the pipes come in (o.at); each strip is
  // one loop. The supply and the return run side by side as a band of two pipes T apart (counterflow), so the floor is
  // evenly warm: a bifilar spiral («šnek», the band winds inwards and turns in the middle) or a double meander (the band
  // goes back and forth). The band winds with a pitch of 2T, so every pipe is T from its neighbours. The pipes come in
  // along the wall (a strip e wide is left free there) and every loop has its own pair from the entry point: on each side
  // of the entry the nearest loop gets the lines nearest to its pipes and the farther ones pass by closer to the wall, so
  // no pipe crosses another. Each part of an L- or U-shaped room has loops of its own, reached along the walls.
  // o: { at: {x, y}, T: spacing (m), n: loops wanted, pat: 'spiral' | 'meander', e: distance from the walls (0,15 m) }
  // → { loops: [{ g, pts, len, area, lab: {x, y}, box: {x0, y0, x1, y1}, w, l, ord }] }: pts — one polyline from the entry through the loop and back.
  // Parts smaller than 1 m² or narrower than 0,6 m (niches) stay without pipes.
  function bandLine(W, H, T, pat) {
    var h = T / 2, c = [{ u: 0, v: h }];
    if (W < 2 * T || H < T) return c;
    if (pat === 'meander') {
      var v = h, right = true;
      for (var k = 0; k < 400; k++) {
        c.push({ u: right ? W - h : h, v: v });
        if (v + 2 * T > H - h + 1e-9) break;
        v += 2 * T;
        c.push({ u: right ? W - h : h, v: v });
        right = !right;
      }
      return c;
    }
    var u = 0, L = h, R = W - h, Tp = h, B = H - h, dir = 0;
    for (var g = 0; g < 400; g++) {
      var nu = dir === 0 ? R : dir === 2 ? L : u, nv = dir === 1 ? B : dir === 3 ? Tp : c[c.length - 1].v;
      var p = c[c.length - 1];
      if ((dir === 0 && nu <= p.u + 1e-9) || (dir === 1 && nv <= p.v + 1e-9) || (dir === 2 && nu >= p.u - 1e-9) || (dir === 3 && nv >= p.v - 1e-9)) break;
      if (!bandClear(c, { u: nu, v: nv }, 2 * T)) break;
      c.push({ u: nu, v: nv }); u = nu;
      if (dir === 0) Tp += 2 * T; else if (dir === 1) R -= 2 * T; else if (dir === 2) B -= 2 * T; else L += 2 * T;
      dir = (dir + 1) % 4;
    }
    return c;
  }
  // the next piece of the band keeps 2T from every earlier piece running beside it and crosses none
  function bandClear(c, q, d) {
    var p = c[c.length - 1], hz = Math.abs(q.v - p.v) < 1e-9;
    for (var i = 1; i < c.length - 1; i++) {
      var a = c[i - 1], b = c[i], bh = Math.abs(b.v - a.v) < 1e-9;
      if (hz === bh) {
        var gap = hz ? Math.abs(a.v - p.v) : Math.abs(a.u - p.u);
        var o = hz ? ov(Math.min(a.u, b.u), Math.max(a.u, b.u), Math.min(p.u, q.u), Math.max(p.u, q.u)) : ov(Math.min(a.v, b.v), Math.max(a.v, b.v), Math.min(p.v, q.v), Math.max(p.v, q.v));
        if (o > 1e-9 && gap < d - 1e-6) return false;
      } else {
        var H1 = hz ? [p, q] : [a, b], V1 = hz ? [a, b] : [p, q];
        var x = V1[0].u, y = H1[0].v;
        if (x > Math.min(H1[0].u, H1[1].u) + 1e-9 && x < Math.max(H1[0].u, H1[1].u) - 1e-9 && y > Math.min(V1[0].v, V1[1].v) + 1e-9 && y < Math.max(V1[0].v, V1[1].v) - 1e-9) return false;
      }
    }
    return true;
  }
  // a line beside an orthogonal polyline, d to the left of the way it goes (u to the right, v into the room)
  function bandSide(c, d) {
    function nrm(a, b) { var dx = Math.sign(b.u - a.u), dy = Math.sign(b.v - a.v); return { u: dy, v: -dx }; }
    return c.map(function (p, i) {
      var n1 = i > 0 ? nrm(c[i - 1], p) : null, n2 = i < c.length - 1 ? nrm(p, c[i + 1]) : null, nu = 0, nv = 0;
      if (n1 && n2 && n1.u === n2.u && n1.v === n2.v) { nu = n1.u; nv = n1.v; }
      else { if (n1) { nu += n1.u; nv += n1.v; } if (n2) { nu += n2.u; nv += n2.v; } }
      return { u: p.u + d * nu, v: p.v + d * nv };
    });
  }
  function plen(pts) { var s = 0; for (var i = 1; i < pts.length; i++) s += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y); return s; }
  // the outline of a room made of rectangles (clockwise, y down) and the same outline d inside the walls
  function outline(room) {
    var gs = rects(room), m3 = function (v) { return Math.round(v * 1000) / 1000; };
    var xs = uniq([].concat.apply([], gs.map(function (g) { return [m3(g.x), m3(g.x + g.w)]; }))), ys = uniq([].concat.apply([], gs.map(function (g) { return [m3(g.y), m3(g.y + g.l)]; })));
    function inside(i, j) {
      if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
      var cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
      return gs.some(function (g) { return cx > g.x && cx < g.x + g.w && cy > g.y && cy < g.y + g.l; });
    }
    var next = {}, key = function (x, y) { return x + ',' + y; };
    for (var i = 0; i < xs.length - 1; i++) for (var j = 0; j < ys.length - 1; j++) {
      if (!inside(i, j)) continue;
      var x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1];
      if (!inside(i, j - 1)) next[key(x0, y0)] = { x: x1, y: y0 };
      if (!inside(i + 1, j)) next[key(x1, y0)] = { x: x1, y: y1 };
      if (!inside(i, j + 1)) next[key(x1, y1)] = { x: x0, y: y1 };
      if (!inside(i - 1, j)) next[key(x0, y1)] = { x: x0, y: y0 };
    }
    var ks = Object.keys(next);
    if (!ks.length) return [];
    var start = ks.map(function (k) { var a = k.split(','); return { x: +a[0], y: +a[1] }; }).sort(function (a, b) { return a.y - b.y || a.x - b.x; })[0];
    var poly = [start], p = start;
    for (var g = 0; g < 400; g++) { var q = next[key(p.x, p.y)]; if (!q || (q.x === start.x && q.y === start.y)) break; poly.push(q); p = q; }
    // drop the points in the middle of straight runs
    return poly.filter(function (q, i) {
      var a = poly[(i + poly.length - 1) % poly.length], b = poly[(i + 1) % poly.length];
      return !((Math.abs(a.x - q.x) < 1e-9 && Math.abs(b.x - q.x) < 1e-9) || (Math.abs(a.y - q.y) < 1e-9 && Math.abs(b.y - q.y) < 1e-9));
    });
  }
  function ring(poly, d) {
    var n = poly.length;
    return poly.map(function (p, i) {
      var a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
      // clockwise with y down: the inside is to the right of the way → normal (−dy, dx)
      var n1 = { x: -Math.sign(p.y - a.y), y: Math.sign(p.x - a.x) }, n2 = { x: -Math.sign(b.y - p.y), y: Math.sign(b.x - p.x) };
      return { x: p.x + d * (n1.x + n2.x), y: p.y + d * (n1.y + n2.y) };
    });
  }
  // the way along a closed ring from the point nearest to a to the point nearest to b, the shorter way round
  function ringPath(rg, a, b) {
    var n = rg.length;
    function proj(p) {
      var best = null;
      for (var i = 0; i < n; i++) {
        var A = rg[i], B = rg[(i + 1) % n], q = { x: clamp(p.x, Math.min(A.x, B.x), Math.max(A.x, B.x)), y: clamp(p.y, Math.min(A.y, B.y), Math.max(A.y, B.y)) }, d = Math.hypot(p.x - q.x, p.y - q.y);
        if (!best || d < best.d) best = { i: i, q: q, d: d };
      }
      return best;
    }
    var pa = proj(a), pb = proj(b);
    function walk(dir) {
      var pts = [pa.q], i = pa.i;
      if (pa.i === pb.i) {
        var A = rg[pa.i], fw = (pb.q.x - pa.q.x) * (rg[(pa.i + 1) % n].x - A.x) + (pb.q.y - pa.q.y) * (rg[(pa.i + 1) % n].y - A.y) >= 0;
        if (fw === (dir > 0)) return pts.concat([pb.q]);
      }
      for (var g = 0; g < n + 1; g++) {
        var v = dir > 0 ? rg[(i + 1) % n] : rg[i];
        pts.push(v);
        i = dir > 0 ? (i + 1) % n : (i + n - 1) % n;
        if (i === pb.i) break;
      }
      pts.push(pb.q);
      return pts;
    }
    var f = walk(1), r = walk(-1);
    return plen(f) <= plen(r) ? f : r;
  }
  function floorLoops(room, o) {
    o = o || {};
    var T = Math.max(0.05, num(o.T, 0.15)), e = num(o.e, 0.15), h = T / 2, rx = Math.min(T / 3, 0.04), at = o.at || center(room), all = rects(room);
    // walls of the parts that differ by a few centimetres are one wall (as in the outline)
    var X = uniq([].concat.apply([], all.map(function (g) { return [g.x, g.x + g.w]; }))), Y = uniq([].concat.apply([], all.map(function (g) { return [g.y, g.y + g.l]; })));
    var snap = function (v, L) { return L.reduce(function (b, c) { return Math.abs(c - v) < Math.abs(b - v) ? c : b; }, L[0]); };
    all = all.map(function (g) { var x0 = snap(g.x, X), y0 = snap(g.y, Y); return { x: x0, y: y0, w: snap(g.x + g.w, X) - x0, l: snap(g.y + g.l, Y) - y0 }; });
    var gs = all.map(function (g, i) { return Object.assign({ i: i }, g); }).filter(function (g) { return g.w * g.l >= 1 && Math.min(g.w, g.l) >= 0.6; });
    if (!gs.length) return { loops: [], at: at };
    // loops per part: one each, the rest by area
    var n = Math.max(gs.length, Math.round(num(o.n, 1))), tot = gs.reduce(function (s, g) { return s + g.w * g.l; }, 0);
    var cnt = gs.map(function () { return 1; }), rest = n - gs.length;
    var want = gs.map(function (g) { return rest * g.w * g.l / tot; });
    gs.forEach(function (g, i) { cnt[i] += Math.floor(want[i]); });
    var left = n - cnt.reduce(function (s, k) { return s + k; }, 0);
    gs.map(function (g, i) { return [want[i] - Math.floor(want[i]), i]; }).sort(function (a, b) { return b[0] - a[0]; }).slice(0, left).forEach(function (x) { cnt[x[1]]++; });
    gs.forEach(function (g, i) { g.cnt = cnt[i]; });
    var inG = function (g) { return at.x >= g.x - 0.05 && at.x <= g.x + g.w + 0.05 && at.y >= g.y - 0.05 && at.y <= g.y + g.l + 0.05; };
    var home = gs.filter(inG)[0] || gs[0], poly = gs.length > 1 ? outline({ g: all }) : null, rg = poly ? ring(poly, e / 2) : null;
    gs = [home].concat(gs.filter(function (g) { return g !== home; }));
    // how much of a side of a part another part of the same room goes on along (no wall there), and the pieces of wall left
    function shared(g, sd) {
      var q = side(g, sd), sh = 0, iv = [];
      all.forEach(function (hh, j) {
        if (j !== g.i) SIDES.forEach(function (s2) {
          var q2 = side(hh, s2), o2 = faces(q, q2, 0.05) ? ov(q.a, q.b, q2.a, q2.b) : 0;
          if (o2 > 0) { sh += o2; iv.push([Math.max(q.a, q2.a), Math.min(q.b, q2.b)]); }
        });
      });
      var wl = [], t = q.a;
      iv.sort(function (a, b) { return a[0] - b[0]; }).forEach(function (x) { if (x[0] - t > 0.05) wl.push([t, x[0]]); t = Math.max(t, x[1]); });
      if (q.b - t > 0.05) wl.push([t, q.b]);
      return { len: sh, wall: wl };
    }
    // 1 · every part: the wall the pipes come in along, the heated zone, the strips across that wall
    var parts = [];
    gs.forEach(function (g) {
      var best = null, sh = {}, wall = {};
      SIDES.forEach(function (sd) { var x = shared(g, sd); sh[sd] = x.len; wall[sd] = x.wall; });
      var walls = SIDES.filter(function (sd) { return g === home ? wall[sd].length : sh[sd] < 0.05; });
      if (!walls.length) walls = SIDES.filter(function (sd) { return wall[sd].length; });
      if (!walls.length) walls = SIDES;
      walls.forEach(function (sd) {
        var q = side(g, sd), d, via = null, t = null;
        if (g === home || !rg) {
          // the nearest point of a wall on this side (not of a seam to another part)
          var tA = q.o === 'h' ? at.x : at.y;
          (wall[sd].length ? wall[sd] : [[q.a, q.b]]).forEach(function (w) {
            var m = Math.min(0.1, (w[1] - w[0]) / 2), c = clamp(tA, w[0] + m, w[1] - m);
            if (t === null || Math.abs(c - tA) < Math.abs(t - tA)) t = c;
          });
          d = Math.hypot(tA - t, (q.o === 'h' ? at.y : at.x) - q.c);
        } else {
          // another part: along the walls to the nearer end of that side
          (q.o === 'h' ? [{ x: q.a, y: q.c - q.n * e / 2 }, { x: q.b, y: q.c - q.n * e / 2 }] : [{ x: q.c - q.n * e / 2, y: q.a }, { x: q.c - q.n * e / 2, y: q.b }]).forEach(function (t) {
            var w = ringPath(rg, at, t);
            if (!via || plen(w) < plen(via)) via = w;
          });
          d = plen(via);
        }
        if (!best || d < best.d - 1e-9) best = { s: sd, q: q, d: d, via: via, t: t };
      });
      // the pipes come in along the wall: an entry farther in the room, or by a seam to another part, moves to the
      // nearest piece of wall, into the middle of the strip by it
      if (g === home) {
        var bq0 = best.q, vin = (bq0.c - (bq0.o === 'h' ? at.y : at.x)) * bq0.n, vv = vin > e ? bq0.c - bq0.n * e / 2 : (bq0.o === 'h' ? at.y : at.x);
        at = bq0.o === 'h' ? { x: best.t, y: vv } : { x: vv, y: best.t };
      }
      // e from the walls, T/2 where another part of the same room goes on along the whole side (its pipes are T away)
      function inset(sd) { var q = side(g, sd); return sd !== best.s && sh[sd] >= q.b - q.a - 0.05 ? h : e; }
      var Z = { x0: g.x + inset('l'), y0: g.y + inset('t'), x1: g.x + g.w - inset('r'), y1: g.y + g.l - inset('b') };
      if (Z.x1 - Z.x0 < 2 * T || Z.y1 - Z.y0 < 2 * T) return;
      var hor = best.q.o === 'h', a0 = hor ? Z.x0 : Z.y0, a1 = hor ? Z.x1 : Z.y1;
      var k = Math.max(1, Math.min(g.cnt, Math.floor((a1 - a0 + T) / (0.5 + T)))), wS = (a1 - a0 - (k - 1) * T) / k;
      var via = best.via, ent = via ? via[via.length - 1] : at;
      var part = { g: g, hor: hor, ent: ent, via: via, sv: -best.q.n, cv: best.q.n < 0 ? (hor ? Z.y0 : Z.x0) : (hor ? Z.y1 : Z.x1), depth: hor ? Z.y1 - Z.y0 : Z.x1 - Z.x0, strips: [] };
      var eA = hor ? ent.x : ent.y;
      for (var j = 0; j < k; j++) {
        var s0 = a0 + j * (wS + T), s1 = s0 + wS, nearA = Math.abs(eA - s0) <= Math.abs(eA - s1);
        part.strips.push({ s0: s0, s1: s1, cu: nearA ? s0 : s1, su: nearA ? 1 : -1 });
      }
      parts.push(part);
    });
    // 2 · the pairs coming in along a wall: on each side of the entry the loop nearest to it gets the lines nearest to its
    // pipes, the farther ones pass by closer to the wall, so no pair crosses another; every pipe has a line of its own.
    // Loops of the other parts are the farthest of all and keep their distance from the wall all the way to their part.
    var out = [], hp = parts.filter(function (p) { return p.g === home; })[0];
    // the lines in the strip by the wall, nearest to the pipes first; the rx next to the pipes stays free for the turns
    function lanes(m) { var lev = []; for (var i = 0; i < 2 * m; i++) lev.push(-rx - (i + 1) * (e - rx) / (2 * m + 1)); return lev; }
    function groups(p) {
      var eA = p.hor ? p.ent.x : p.ent.y, gr = { '-1': [], '1': [] };
      p.strips.forEach(function (st) { gr[st.cu - eA > 1e-9 ? '1' : '-1'].push({ st: st, far: Math.abs(st.cu - eA) }); });
      if (p === hp) parts.forEach(function (f) {
        if (f === hp || !f.via) return;
        var a = f.via[0], b = f.via.filter(function (q) { return Math.hypot(q.x - a.x, q.y - a.y) > 1e-6; })[0] || a, fA = f.hor ? f.ent.x : f.ent.y;
        var dir = (hp.hor ? b.x - a.x : b.y - a.y) > 1e-6 ? '1' : '-1';
        f.strips.forEach(function (st) { gr[dir].push({ st: st, other: true, far: 1e3 + plen(f.via) + Math.abs(st.cu - fA) }); });
      });
      [gr['-1'], gr['1']].forEach(function (x) { x.sort(function (a, b) { return a.far - b.far; }); });
      // ranks of both sides interleaved, two lines for each pair; a loop whose return turns on the other side of the entry
      // (the entry between its edge and its return) goes first, so the lines it crosses there are its own
      var ord = [], cross = function (x) { var uE = (eA - x.st.cu) * x.st.su; return !x.other && uE < 0 && uE > -rx - 1e-9; };
      [gr['-1'], gr['1']].forEach(function (g) { g.filter(cross).forEach(function (x) { ord.push(x); }); });
      var rest = { '-1': gr['-1'].filter(function (x) { return !cross(x); }), '1': gr['1'].filter(function (x) { return !cross(x); }) };
      for (var i = 0; i < Math.max(rest['-1'].length, rest['1'].length); i++) [rest['-1'][i], rest['1'][i]].forEach(function (x) { if (x) ord.push(x); });
      var lev = lanes(ord.length);
      ord.forEach(function (x, i) { x.st.lane = [lev[2 * i], lev[2 * i + 1]]; });
    }
    function emit(p, st, vs, vr, wayS, wayR) {
      var su = st.su, hor = p.hor;
      function G(u, v) { var A = st.cu + su * u, B = p.cv + p.sv * v; return hor ? { x: A, y: B } : { x: B, y: A }; }
      var W = st.s1 - st.s0, eA = hor ? p.ent.x : p.ent.y, uE = (eA - st.cu) * su;
      var c = bandLine(W, p.depth, T, o.pat), sup = bandSide(c, h), ret = bandSide(c, -h).reverse();
      // home part: from the entry along the wall; another part: the lines along the walls come straight to the turns
      var lead1 = wayS ? [{ u: 0, v: vs }] : [{ u: uE, v: vs }, { u: 0, v: vs }];
      var lead2 = [{ u: -rx, v: T }, { u: -rx, v: vr }].concat(wayR ? [] : [{ u: uE, v: vr }]);
      var pts = [];
      function add(P) {
        P = { x: Math.round(P.x * 1000) / 1000, y: Math.round(P.y * 1000) / 1000 };
        var L = pts[pts.length - 1];
        if (!L || Math.abs(L.x - P.x) > 1e-6 || Math.abs(L.y - P.y) > 1e-6) pts.push(P);
      }
      if (wayS) wayS(G(0, vs)).forEach(add);
      lead1.concat(sup, ret, lead2).forEach(function (q) { add(G(q.u, q.v)); });
      if (wayR) wayR(G(-rx, vr)).forEach(add);
      var lb = G(W / 2, p.depth / 2), b0 = G(0, 0), b1 = G(W, p.depth);
      out.push({ g: p.g.i, pts: pts, len: plen(pts), area: W * p.depth, lab: { x: r2(lb.x), y: r2(lb.y) }, w: W, l: p.depth,
        box: { x0: r2(Math.min(b0.x, b1.x)), y0: r2(Math.min(b0.y, b1.y)), x1: r2(Math.max(b0.x, b1.x)), y1: r2(Math.max(b0.y, b1.y)) } });
    }
    (hp ? [hp] : []).concat(parts.filter(function (p) { return p !== hp; })).forEach(function (p) {
      if (!p.via) groups(p);
      var eA = p.hor ? p.ent.x : p.ent.y;
      p.strips.slice().sort(function (a, b) { return Math.abs(a.cu - eA) - Math.abs(b.cu - eA); }).forEach(function (st) {
        var ln = st.lane || lanes(1), uE = (eA - st.cu) * st.su;
        // the supply turns into the strip at its edge, the return a third of a spacing before it: whichever comes first
        // on the way from the entry takes the line nearer to the wall
        var vs = uE >= 0 ? ln[0] : ln[1], vr = uE >= 0 ? ln[1] : ln[0];
        if (!p.via) return emit(p, st, vs, vr);
        emit(p, st, vs, vr, function (P) { return ringPath(ring(poly, e + vs), at, P); }, function (P) { return ringPath(ring(poly, e + vr), at, P).reverse(); });
      });
    });
    out.forEach(function (x, i) { x.ord = i; });
    return { loops: out, at: { x: r2(at.x * 10) / 10, y: r2(at.y * 10) / 10 } };
  }

  // ---------- editing helpers ----------
  // move a room by dx, dy and stick it to the edges of the rooms around (thr in metres)
  function snapMove(room, all, dx, dy, thr) {
    thr = thr || 0.25;
    var gs = rects(room), others = [];
    all.forEach(function (o) { if (o !== room && lev(o) === lev(room)) others = others.concat(rects(o)); });
    var bx = null, by = null;
    gs.forEach(function (g) {
      var x0 = g.x + dx, x1 = x0 + g.w, y0 = g.y + dy, y1 = y0 + g.l;
      others.forEach(function (h) {
        var nearY = ov(y0 - 1, y1 + 1, h.y, h.y + h.l) > 0, nearX = ov(x0 - 1, x1 + 1, h.x, h.x + h.w) > 0;
        if (nearY) [h.x, h.x + h.w].forEach(function (e) { [x0, x1].forEach(function (x) { var d = e - x; if (Math.abs(d) < thr && (bx == null || Math.abs(d) < Math.abs(bx))) bx = d; }); });
        if (nearX) [h.y, h.y + h.l].forEach(function (e) { [y0, y1].forEach(function (y) { var d = e - y; if (Math.abs(d) < thr && (by == null || Math.abs(d) < Math.abs(by))) by = d; }); });
      });
    });
    var g0 = gs[0] || { x: 0, y: 0 };
    var nx = bx != null ? dx + bx : Math.round((g0.x + dx) * 20) / 20 - g0.x;   // otherwise a 5 cm grid
    var ny = by != null ? dy + by : Math.round((g0.y + dy) * 20) / 20 - g0.y;
    return { dx: r2(nx), dy: r2(ny), sx: bx != null, sy: by != null };
  }
  // the far corner of rectangle i dragged to (x, y): new size, stuck to nearby edges
  function snapSize(room, all, i, x, y, thr) {
    thr = thr || 0.25;
    var g = rects(room)[i];
    if (!g) return null;
    var ex = x, ey = y, bx = null, by = null;
    all.forEach(function (o) {
      if (o === room || lev(o) !== lev(room)) return;
      rects(o).forEach(function (h) {
        [h.x, h.x + h.w].forEach(function (e) { var d = e - ex; if (Math.abs(d) < thr && (bx == null || Math.abs(d) < Math.abs(bx))) bx = d; });
        [h.y, h.y + h.l].forEach(function (e) { var d = e - ey; if (Math.abs(d) < thr && (by == null || Math.abs(d) < Math.abs(by))) by = d; });
      });
    });
    ex = bx != null ? ex + bx : Math.round(ex * 20) / 20;
    ey = by != null ? ey + by : Math.round(ey * 20) / 20;
    return { w: r2(Math.max(0.5, ex - g.x)), l: r2(Math.max(0.5, ey - g.y)) };
  }
  function freeAt(all, level, g, skip) {
    return !onLevel(all, level).some(function (o) { return o !== skip && rects(o).some(function (h) { return rectOverlap(g, h) > 0.01; }); });
  }
  // where a new w × l room goes: beside the anchor room (where: 'r' | 'b' | 'l' | 't'), else beside everything on the level
  function placeNext(all, level, w, l, anchor, where) {
    var cands = [], same = onLevel(all, level);
    if (anchor && hasGeo(anchor) && lev(anchor) === level) {
      var a = bbox([anchor]);
      (where ? [where] : ['r', 'b', 'l', 't']).forEach(function (s) {
        if (s === 'r') cands.push({ x: a.x1, y: a.y0 }, { x: a.x1, y: a.y1 - l });
        if (s === 'b') cands.push({ x: a.x0, y: a.y1 }, { x: a.x1 - w, y: a.y1 });
        if (s === 'l') cands.push({ x: a.x0 - w, y: a.y0 }, { x: a.x0 - w, y: a.y1 - l });
        if (s === 't') cands.push({ x: a.x0, y: a.y0 - l }, { x: a.x1 - w, y: a.y0 - l });
      });
    }
    var bb = bbox(same);
    if (!bb) return { x: 0, y: 0 };
    cands.push({ x: bb.x1, y: bb.y0 }, { x: bb.x0, y: bb.y1 });
    for (var i = 0; i < cands.length; i++) {
      var c = { x: r2(cands[i].x), y: r2(cands[i].y), w: w, l: l };
      if (freeAt(all, level, c)) return { x: c.x, y: c.y };
    }
    return { x: r2(bb.x1), y: r2(bb.y0) };
  }
  // rooms without sizes on the plan: put them in rows as squares by their area (to be adjusted by hand)
  function autoLayout(list, all, level) {
    var bb = bbox(onLevel(all, level)), x = bb ? bb.x0 : 0, y = bb ? bb.y1 + 1 : 0, rowH = 0, maxW = 12;
    list.forEach(function (r) {
      var a = Math.max(2, num(r.area, 10)), w = r2(Math.max(1.2, Math.round(Math.sqrt(a) * 10) / 10)), l = r2(Math.max(1, Math.round(a / w * 100) / 100));
      if (x + w > (bb ? bb.x0 : 0) + maxW && rowH) { x = bb ? bb.x0 : 0; y = r2(y + rowH); rowH = 0; }
      r.g = [{ x: r2(x), y: r2(y), w: w, l: l }];
      x = r2(x + w); rowH = Math.max(rowH, l);
    });
  }

  // ---------- checks of the plan ----------
  // codes: overlap, island, noext, nowin, small, gap
  function checks(all, ctx) {
    var out = [];
    var lv = levelsOf(ctx, all);
    lv.forEach(function (l) {
      var list = onLevel(all, l);
      for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
        var x = roomOverlap(list[i], list[j]);
        if (x > 0.05) out.push({ code: 'overlap', l: l, ids: [list[i].id, list[j].id], v: r2(x) });
      }
      list.forEach(function (r) {
        var ps = pieces(r, all), touch = ps.some(function (p) { return p.kind === 'room'; });
        if (list.length > 1 && !touch) out.push({ code: 'island', l: l, ids: [r.id] });
        if (r.nh) return;
        var free = ps.filter(function (p) { return p.kind === 'free'; });
        var outside = free.filter(function (p) { return ((r.ext && r.ext[p.key]) || 'out') === 'out'; });
        var wins = opsOf(r).filter(function (o) { return (o.t || 'win') === 'win' || o.t === 'bdoor'; });
        var a = area(r);
        // a living room needs a window (ČSN 73 4301: daylight in habitable rooms)
        if (!wins.length && a >= 8 && num(r.t, 20) >= 20 && num(r.t, 20) < 23 && outside.length && !/коридор|передпок|хол|ванн|туалет|комор|гардероб|технічн|котельн|сход|chodba|předsíň|wc|koupel|spíž|šatna/i.test(r.name || '')) out.push({ code: 'nowin', l: l, ids: [r.id] });
        if (a > 0 && a < 1) out.push({ code: 'small', l: l, ids: [r.id] });
      });
      // gaps 0,35 – 1 m between rooms facing each other: a forgotten corridor or a wall typed twice
      list.forEach(function (r) {
        rects(r).forEach(function (g) {
          SIDES.forEach(function (s) {
            var sd = side(g, s);
            list.forEach(function (o) {
              if (o === r) return;
              rects(o).forEach(function (h) {
                SIDES.forEach(function (s2) {
                  var o2 = side(h, s2);
                  if (sd.o !== o2.o || sd.n === o2.n) return;
                  var gap = (o2.c - sd.c) * sd.n, ovl = ov(sd.a, sd.b, o2.a, o2.b);
                  if (gap > TOL && gap < 0.9 && ovl > 0.8 && r.id < o.id) out.push({ code: 'gap', l: l, ids: [r.id, o.id], v: r2(gap) });
                });
              });
            });
          });
        });
      });
    });
    var seen = {};
    return out.filter(function (c) { var k = c.code + c.ids.join(); if (seen[k]) return false; seen[k] = 1; return true; });
  }

  // ---------- templates ----------
  // R(name, x, y, w, l, opts): opts.t °C, fx, op: [[side, pos, w, h, type]], ext: { side: class }, lv, nh, floor
  var uidN = 0;
  function tid() { uidN++; return 't' + Date.now().toString(36).slice(-4) + uidN.toString(36) + Math.random().toString(36).slice(2, 5); }
  function R(name, x, y, w, l, o) {
    o = o || {};
    var I = window.VI_I18N;
    if (I && I.lang === 'cs') name = window.VI.roomCz ? window.VI.roomCz(name) : I.t(name);   // the worker reads the app in Czech: Czech room names
    var ext = {};
    Object.keys(o.ext || {}).forEach(function (s) { ext['0' + s] = o.ext[s]; });
    return { id: tid(), name: name, g: [{ x: x, y: y, w: w, l: l }], area: r2(w * l), h: o.h || 2.6, t: o.t != null ? o.t : 20, rads: o.rads || 1, level: o.lv || 0,
      fx: o.fx || {}, floor: o.floor || false, nh: !!o.nh, ext: ext,
      op: (o.op || []).map(function (q) { return { id: tid(), k: '0' + q[0], pos: q[1], w: q[2], h: q[3], t: q[4] || 'win' }; }) };
  }
  var W15 = 1.5;
  var TEMPLATES = [
    { k: 'f1kk', kind: 'flat', ua: '1+kk', sub: 'квартира ≈ 30 м²', flat: { above: 'nb', below: 'nb', fl: 3 }, heat: 'own',
      src: { x: 0.3, y: 3.6, l: 0 }, wAt: { x: 0.25, y: 4.75, l: 0 }, sAt: { x: 0.25, y: 4.75 },
      rooms: function () {
        return [
          R('Кімната з кухнею', 0, 0, 6, 3.3, { fx: { drez: 1, mycka: 1 }, ext: { l: 'nb', r: 'nb' }, op: [['t', 0.8, 1.5, W15], ['t', 4.2, 0.9, 2.2, 'bdoor']] }),
          R('Ванна з туалетом', 0, 3.3, 2.2, 1.7, { t: 24, fx: { sprcha: 1, umyv: 1, wc: 1, pracka: 1 }, ext: { l: 'nb', b: 'nb' } }),
          R('Передпокій', 2.2, 3.3, 3.8, 1.7, { t: 15, ext: { b: 'stair', r: 'nb' }, op: [['b', 1.6, 0.9, 2, 'door']] })
        ];
      } },
    { k: 'f2kk', kind: 'flat', ua: '2+kk', sub: 'квартира ≈ 52 м²', flat: { above: 'nb', below: 'nb', fl: 2 }, heat: 'own',
      src: { x: 4.65, y: 4.45, l: 0 }, wAt: { x: 7.0, y: 4.6, l: 0 }, sAt: { x: 7.0, y: 4.45 },
      rooms: function () {
        return [
          R('Вітальня з кухнею', 0, 0, 5, 4.2, { fx: { drez: 1, mycka: 1 }, ext: { l: 'nb' }, op: [['t', 0.7, 2, W15], ['t', 3.4, 0.9, 2.2, 'bdoor']] }),
          R('Спальня', 5, 0, 3.4, 4.2, { ext: { r: 'nb' }, op: [['t', 1, 1.5, W15]] }),
          R('Передпокій', 0, 4.2, 4.4, 2, { t: 15, ext: { l: 'nb', b: 'stair' }, op: [['b', 0.6, 0.9, 2, 'door']] }),
          R('Ванна', 4.4, 4.2, 2.6, 2, { t: 24, fx: { vana: 1, umyv: 1, pracka: 1 }, ext: { b: 'nb' } }),
          R('Туалет', 7, 4.2, 1.4, 2, { fx: { wc: 1, umyv: 1 }, ext: { r: 'nb', b: 'nb' } })
        ];
      } },
    { k: 'f31p', kind: 'flat', ua: '3+1 панелák', sub: 'квартира ≈ 78 м², центральне опалення', flat: { above: 'nb', below: 'nb', fl: 4 }, heat: 'central',
      src: { x: 5.7, y: 5.55, l: 0 }, wAt: { x: 5.7, y: 5.8, l: 0 }, sAt: { x: 5.7, y: 5.6 },
      rooms: function () {
        return [
          R('Вітальня', 0, 0, 4.5, 3.9, { ext: { l: 'nb' }, op: [['t', 0.9, 2.4, W15]] }),
          R('Спальня', 4.5, 0, 3.6, 3.9, { op: [['t', 0.9, 1.8, W15]] }),
          R('Кухня', 8.1, 0, 2.7, 3.9, { fx: { drez: 1, mycka: 1 }, ext: { r: 'nb' }, op: [['t', 0.6, 1.5, W15]] }),
          R('Дитяча', 0, 3.9, 3.3, 3.3, { ext: { l: 'nb' }, op: [['b', 0.9, 1.5, W15]] }),
          R('Передпокій', 3.3, 3.9, 7.5, 1.5, { t: 15, ext: { r: 'stair' }, op: [['r', 0.3, 0.9, 2, 'door']] }),
          R('Ванна', 3.3, 5.4, 2.4, 1.8, { t: 24, fx: { vana: 1, umyv: 1, pracka: 1 }, ext: { b: 'nb' } }),
          R('Туалет', 5.7, 5.4, 1.2, 1.8, { fx: { wc: 1 }, ext: { b: 'nb' } }),
          R('Комора', 6.9, 5.4, 1.5, 1.8, { t: 15, ext: { b: 'nb' } }),
          R('Гардероб', 8.4, 5.4, 2.4, 1.8, { t: 15, ext: { r: 'nb', b: 'nb' } })
        ];
      } },
    { k: 'hb4', kind: 'house', ua: 'Бунгало 4+kk', sub: 'дім 1 поверх ≈ 108 м²', floors: 1, roof: 'attic', heat: 'own',
      src: { x: 11.6, y: 4.4, l: 0 }, wAt: { x: 11.7, y: 4.3, l: 0 }, sAt: { x: 9.8, y: 4.25 },
      rooms: function () {
        return [
          R('Вітальня з кухнею', 0, 0, 7, 5, { fx: { drez: 1, mycka: 1 }, rads: 2, op: [['t', 1, 2, W15], ['t', 4, 2, W15], ['l', 1.3, 2.4, 2.2, 'bdoor']] }),
          R('Спальня', 7, 0, 5, 4, { op: [['t', 1.8, 1.5, W15], ['r', 1.2, 1.2, W15]] }),
          R('Ванна', 7, 4, 3, 2.4, { t: 24, fx: { vana: 1, sprcha: 1, umyv: 1, wc: 1 } }),
          R('Технічна', 10, 4, 2, 2.4, { t: 15, fx: { pracka: 1 }, op: [['r', 0.8, 0.9, 0.9]] }),
          R('Дитяча', 7, 6.4, 5, 2.6, { op: [['b', 1.8, 1.5, W15], ['r', 0.7, 1.2, W15]] }),
          R('Кабінет', 0, 5, 3.6, 4, { op: [['l', 1.4, 1.2, W15], ['b', 1.2, 1.2, W15]] }),
          R('Коридор', 3.6, 5, 3.4, 2.2, { t: 15 }),
          R('Туалет', 3.6, 7.2, 1.6, 1.8, { fx: { wc: 1, umyv: 1 }, op: [['b', 0.5, 0.6, 0.9]] }),
          R('Передпокій', 5.2, 7.2, 1.8, 1.8, { t: 15, op: [['b', 0.4, 1, 2.1, 'door']] })
        ];
      } },
    { k: 'h2f', kind: 'house', ua: 'Двоповерховий дім 5+kk', sub: '2 поверхи по 80 м²', floors: 2, roof: 'attic', heat: 'own',
      src: { x: 9.6, y: 0.4, l: 0 }, wAt: { x: 9.7, y: 0.3, l: 0 }, sAt: { x: 7.8, y: 5.65 },
      rooms: function () {
        return [
          R('Кухня + вітальня', 0, 0, 6, 5, { fx: { drez: 1, mycka: 1 }, rads: 2, op: [['t', 0.8, 2, W15], ['t', 3.4, 2, W15], ['l', 1.6, 2.4, 2.2, 'bdoor']] }),
          R('Кабінет', 0, 5, 3.6, 3, { op: [['l', 0.8, 1.2, W15], ['b', 1.2, 1.2, W15]] }),
          R('Коридор', 3.6, 5, 2.4, 3, { t: 15, op: [['b', 0.7, 1, 2.1, 'door']] }),
          R('Технічна', 6, 0, 4, 2.6, { t: 15, fx: { pracka: 1, vylevka: 1 }, op: [['t', 1.4, 1.2, 1.2]] }),
          R('Хол зі сходами', 6, 2.6, 4, 2.8, { t: 18, op: [['r', 0.9, 1.2, W15]] }),
          R('Ванна', 6, 5.4, 2.4, 2.6, { t: 24, fx: { sprcha: 1, umyv: 1 }, op: [['b', 0.6, 0.9, 0.9]] }),
          R('Туалет', 8.4, 5.4, 1.6, 2.6, { fx: { wc: 1, umyv: 1 }, op: [['r', 0.9, 0.6, 0.9]] }),
          R('Спальня', 0, 0, 5, 4.2, { lv: 1, op: [['t', 1.5, 2, W15], ['l', 1.4, 1.2, W15]] }),
          R('Дитяча 1', 0, 4.2, 5, 3.8, { lv: 1, op: [['l', 1.3, 1.2, W15], ['b', 1.8, 1.5, W15]] }),
          R('Дитяча 2', 5, 0, 5, 2.6, { lv: 1, op: [['t', 1.7, 1.5, W15]] }),
          R('Хол', 5, 2.6, 5, 2.8, { lv: 1, t: 18, op: [['r', 0.8, 1.2, 1.2]] }),
          R('Ванна', 5, 5.4, 3, 2.6, { lv: 1, t: 24, fx: { vana: 1, sprcha: 1, umyv: 2, wc: 1 }, floor: 'both', op: [['b', 1, 1, 1.2]] }),
          R('Гардероб', 8, 5.4, 2, 2.6, { lv: 1, t: 18, op: [['r', 0.9, 0.6, 0.9]] })
        ];
      } }
  ];

  // ---------- drawing: the plan from above ----------
  var C = { ink: '#15202B', muted: '#5B6470', line: '#C9CDC5', soft: '#E2E4E0', orange: '#C2410C', blue: '#1D5FA8', brown: '#7A5B3A', green: '#2F7D4F', red: '#B91C1C' };
  var MAP = [[50, '#FDEBDD', C.ink], [65, '#F9C9A3', C.ink], [80, '#F2A066', C.ink], [95, '#E07A3A', '#fff'], [1e9, '#C2410C', '#fff']];

  // ---------- equipment placed on the plan ----------
  // k: ua / cz name, lab: [ua, cz] letters in the symbol, lay: heat | water | both, one: one in the whole house
  // (a second tap moves it), lvl: one per storey; heat sources (src) share the symbol of the boiler.
  var EQ = {
    mfh: { ua: 'Колектор опалення', cz: 'Rozdělovač a sběrač ÚT', lab: ['КО', 'RÚT'], lay: 'heat', lvl: true },
    mff: { ua: 'Колектор теплої підлоги', cz: 'Rozdělovač podlahového vytápění', lab: ['КП', 'RPT'], lay: 'heat', lvl: true },
    tank: { ua: 'Бойлер (гаряча вода)', cz: 'Zásobník teplé vody', lab: ['ГВ', 'ZTV'], lay: 'both', one: true },
    buf: { ua: 'Буферна ємність', cz: 'Akumulační nádrž', lab: ['БЄ', 'AN'], lay: 'heat', one: true },
    exp: { ua: 'Розширювальний бак', cz: 'Expanzní nádoba ÚT', lab: ['РБ', 'EN'], lay: 'heat', one: true },
    hs: { ua: 'Гідрострілка', cz: 'Hydraulický vyrovnávač', lab: ['ГС', 'HV'], lay: 'heat', one: true },
    hpo: { ua: 'Зовнішній блок теплового насоса', cz: 'Venkovní jednotka TČ', lab: ['ТН', 'TČ'], lay: 'heat', one: true },
    mfw: { ua: 'Колектор води', cz: 'Rozdělovač vody', lab: ['КВ', 'RVD'], lay: 'water', lvl: true },
    flt: { ua: 'Фільтр води', cz: 'Filtr vody', lab: ['ФЛ', 'F'], lay: 'water', one: true },
    prv: { ua: 'Редуктор тиску', cz: 'Redukční ventil', lab: ['РТ', 'RV'], lay: 'water', one: true }
  };
  // heat sources: the letters in the square symbol
  var SRC = {
    gas: { ua: 'Газовий котел', cz: 'Plynový kotel', lab: ['К', 'K'] },
    el: { ua: 'Електрокотел', cz: 'Elektrokotel', lab: ['ЕК', 'EK'] },
    solid: { ua: 'Котел на тверде паливо', cz: 'Kotel na tuhá paliva', lab: ['КТ', 'KTP'] },
    hp: { ua: 'Тепловий насос (внутрішній блок)', cz: 'Tepelné čerpadlo (vnitřní jednotka)', lab: ['ТН', 'TČ'] }
  };
  function eqLab(k, cz) { var e = EQ[k]; return e ? e.lab[cz ? 1 : 0] : ''; }
  // the symbol of a device at (x, y) px; text — the letters in it
  function eqSym(k, x, y, lab) {
    var t = function (tx, ty, fz, col) { return lab ? '<text x="' + r2(tx) + '" y="' + r2(ty) + '" text-anchor="middle" font-size="' + fz + '" font-weight="800" fill="' + col + '" pointer-events="none">' + esc(lab) + '</text>' : ''; };
    var o = C.orange, b = C.blue, ft = lab && lab.length > 2 ? 6.5 : 7.5;
    if (k === 'mfh' || k === 'mff' || k === 'mfw') {
      // a manifold: a bar with its outlets
      var col = k === 'mfw' ? b : o, ticks = '';
      for (var i = 0; i < 5; i++) ticks += 'M' + r2(x - 12 + i * 6) + ' ' + r2(y + 6) + 'V' + r2(y + 10);
      return '<rect x="' + r2(x - 15) + '" y="' + r2(y - 6) + '" width="30" height="12" rx="2" fill="' + (k === 'mff' ? '#FFF4EC' : '#fff') + '" stroke="' + col + '" stroke-width="2"/>' +
        '<path d="' + ticks + '" stroke="' + col + '" stroke-width="1.6"/>' + t(x, y + 2.6, ft, k === 'mfw' ? b : '#9A3412');
    }
    if (k === 'tank') return '<circle cx="' + x + '" cy="' + y + '" r="11" fill="#fff" stroke="' + o + '" stroke-width="2"/><path d="M' + r2(x - 11) + ' ' + r2(y + 3) + 'H' + r2(x + 11) + '" stroke="' + b + '" stroke-width="1.2"/>' + t(x, y + 0.5, ft, '#9A3412');
    if (k === 'buf') return '<rect x="' + r2(x - 8) + '" y="' + r2(y - 13) + '" width="16" height="26" rx="7" fill="#fff" stroke="' + o + '" stroke-width="2"/>' + t(x, y + 2.6, ft, '#9A3412');
    if (k === 'exp') return '<circle cx="' + x + '" cy="' + y + '" r="8" fill="#fff" stroke="' + o + '" stroke-width="2"/><path d="M' + r2(x - 8) + ' ' + y + 'H' + r2(x + 8) + '" stroke="' + o + '" stroke-width="1.4"/>' +
      (lab ? '<text x="' + r2(x + 11) + '" y="' + r2(y + 3) + '" font-size="7.5" font-weight="800" fill="#9A3412" pointer-events="none">' + esc(lab) + '</text>' : '');
    if (k === 'hs') return '<rect x="' + r2(x - 4) + '" y="' + r2(y - 11) + '" width="8" height="22" rx="2" fill="#fff" stroke="' + o + '" stroke-width="2"/><path d="M' + r2(x - 4) + ' ' + r2(y - 3) + 'H' + r2(x + 4) + 'M' + r2(x - 4) + ' ' + r2(y + 3) + 'H' + r2(x + 4) + '" stroke="' + b + '" stroke-width="1"/>' +
      (lab ? '<text x="' + r2(x + 7) + '" y="' + r2(y + 3) + '" font-size="7.5" font-weight="800" fill="#9A3412" pointer-events="none">' + esc(lab) + '</text>' : '');
    if (k === 'hpo') return '<rect x="' + r2(x - 15) + '" y="' + r2(y - 10) + '" width="30" height="20" rx="2" fill="#fff" stroke="' + o + '" stroke-width="2"/><circle cx="' + r2(x - 5) + '" cy="' + y + '" r="6.5" fill="none" stroke="' + o + '" stroke-width="1.4"/>' +
      '<path d="M' + r2(x - 9.5) + ' ' + r2(y - 4.5) + 'L' + r2(x - 0.5) + ' ' + r2(y + 4.5) + 'M' + r2(x - 0.5) + ' ' + r2(y - 4.5) + 'L' + r2(x - 9.5) + ' ' + r2(y + 4.5) + '" stroke="' + o + '" stroke-width="1"/>' + t(x + 8, y + 2.6, 6.5, '#9A3412');
    if (k === 'flt') return '<path d="M' + x + ' ' + r2(y - 9) + 'L' + r2(x + 9) + ' ' + y + 'L' + x + ' ' + r2(y + 9) + 'L' + r2(x - 9) + ' ' + y + 'Z" fill="#fff" stroke="' + b + '" stroke-width="2"/>' + t(x, y + 2.6, 6.5, b);
    if (k === 'prv') return '<path d="M' + r2(x - 10) + ' ' + r2(y - 6) + 'L' + r2(x + 10) + ' ' + r2(y + 6) + 'V' + r2(y - 6) + 'L' + r2(x - 10) + ' ' + r2(y + 6) + 'Z" fill="#fff" stroke="' + b + '" stroke-width="1.8"/><path d="M' + x + ' ' + y + 'V' + r2(y - 11) + 'M' + r2(x - 4) + ' ' + r2(y - 11) + 'H' + r2(x + 4) + '" stroke="' + b + '" stroke-width="1.6"/>' +
      (lab ? '<text x="' + r2(x + 13) + '" y="' + r2(y + 3) + '" font-size="7.5" font-weight="800" fill="' + b + '" pointer-events="none">' + esc(lab) + '</text>' : '');
    return '';
  }
  // a small picture of a device for buttons and lists
  function eqIcon(k, size, lab) {
    var s = size || 34;
    return '<svg viewBox="0 0 40 30" width="' + s + '" height="' + Math.round(s * 0.75) + '" aria-hidden="true" style="flex:none">' + (k === 'src' ? '<rect x="10" y="5" width="20" height="20" rx="3" fill="#fff" stroke="' + C.orange + '" stroke-width="2"/><text x="20" y="19" text-anchor="middle" font-size="9" font-weight="800" fill="#9A3412">' + esc(lab || 'K') + '</text>'
      : k === 'wat' ? '<circle cx="20" cy="15" r="8" fill="#fff" stroke="' + C.blue + '" stroke-width="2"/><text x="20" y="18.5" text-anchor="middle" font-size="9" font-weight="800" fill="' + C.blue + '">V</text>'
      : k === 'stack' ? '<circle cx="20" cy="15" r="8" fill="#fff" stroke="' + C.brown + '" stroke-width="2.5"/><path d="M14.5 9.5L25.5 20.5M25.5 9.5L14.5 20.5" stroke="' + C.brown + '" stroke-width="1.5"/>'
      : eqSym(k, 20, 15, lab)) + '</svg>';
  }
  function mapColor(wm2) { for (var i = 0; i < MAP.length; i++) if (wm2 < MAP[i][0]) return MAP[i]; return MAP[MAP.length - 1]; }
  function fmt(x, d) { return String(Math.round(x * Math.pow(10, d || 0)) / Math.pow(10, d || 0)).replace('.', ','); }
  // room tags as on Czech drawings: 1.01, 1.02 … (suterén: 0.01)
  function tags(all, l) {
    var o = {}, list = onLevel(all, l).slice().sort(function (a, b) { var p = center(a), q = center(b); return Math.round(p.y * 2) - Math.round(q.y * 2) || p.x - q.x; });
    list.forEach(function (r, i) { o[r.id] = (l + 1) + '.' + (i < 9 ? '0' : '') + (i + 1); });
    return o;
  }
  function uniq(vals) {
    vals.sort(function (a, b) { return a - b; });
    var out = [];
    vals.forEach(function (v) { if (!out.length || v - out[out.length - 1] > 0.04) out.push(r2(v)); });
    return out;
  }
  // labels that must not cover each other: each new one moves up / down until it finds a free place
  function labelSpace() {
    var boxes = [];
    function box(x, y, w, fs, a) { var x0 = a === 'middle' ? x - w / 2 : a === 'end' ? x - w : x; return { x0: x0 - 1, y0: y - fs, x1: x0 + w + 1, y1: y + 3 }; }
    function free(b) { return !boxes.some(function (q) { return b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0; }); }
    function cover(b) { return boxes.reduce(function (s, q) { return s + Math.max(0, Math.min(b.x1, q.x1) - Math.max(b.x0, q.x0)) * Math.max(0, Math.min(b.y1, q.y1) - Math.max(b.y0, q.y0)); }, 0); }
    // heights to try: the wanted one, then up / down by a line; with lim [top, bottom] only inside it, its edges too
    function spots(y, fs, lim) {
      var step = fs + 3, t = [0, step, -step, 2 * step, -2 * step, 3 * step, -3 * step];
      if (lim) t = t.concat([lim[0] + fs - y, lim[1] - 3 - y]).filter(function (d) { return y + d - fs >= lim[0] - 1e-6 && y + d + 3 <= lim[1] + 1e-6; });
      return t.map(function (d) { return y + d; });
    }
    return {
      width: function (t, fs) { return String(t).length * fs * 0.58; },
      take: function (x, y, w, fs, a) { boxes.push(box(x, y, w, fs, a)); },
      // the y where a text w wide fits, moved up / down from the wanted one, or null; lim: [top, bottom] it must stay in
      fit: function (x, y, w, fs, a, lim) {
        var ys = spots(y, fs, lim);
        for (var i = 0; i < ys.length; i++) { var b = box(x, ys[i], w, fs, a); if (free(b)) { boxes.push(b); return ys[i]; } }
        return null;
      },
      // nowhere free: of the places xs × heights, the one that covers the least of the other labels
      least: function (xs, y, w, fs, lim) {
        var best = null;
        xs.forEach(function (x) { spots(y, fs, lim).forEach(function (ty) { var c = cover(box(x, ty, w, fs, 'start')); if (!best || c < best.c - 1e-6) best = { x: x, y: ty, c: c }; }); });
        if (best) boxes.push(box(best.x, best.y, w, fs, 'start'));
        return best;
      },
      // returns the y where the text fits (or the wanted one if the place is crowded everywhere)
      place: function (x, y, text, fs, a) {
        var t = this.fit(x, y, String(text).length * fs * 0.58, fs, a);
        if (t != null) return t;
        boxes.push(box(x, y, String(text).length * fs * 0.58, fs, a));
        return y;
      }
    };
  }
  // o: { level, width, cz, doc, sel, mode: 'rooms' | 'open' | 'fx', fill: {id: [bg, fg]}, sub: {id: [lines]},
  //      lines: [{ pts, c, w, dash, label }], marks: [{ x, y, kind, label, len, o, text, c, box }] (kind 'loop': a floor loop's number and its text, kept in box),
  //      hatch: {id: true}, halo: {id: true} (room names on a white outline: over the floor loops), under, title, legend, foot, ctx }
  function drawPlan(all, o) {
    o = o || {};
    var l = o.level || 0, list = onLevel(all, l), bb = bbox(list);
    if (!bb) bb = { x0: 0, y0: 0, x1: 6, y1: 4 };
    if (o.under && o.under.w) { bb = { x0: Math.min(bb.x0, o.under.x), y0: Math.min(bb.y0, o.under.y), x1: Math.max(bb.x1, o.under.x + o.under.w), y1: Math.max(bb.y1, o.under.y + o.under.h) }; }
    // editing rooms: 2 m of free space on the right and below, where a finger can draw the next room
    var grid = o.mode === 'rooms';
    if (grid && list.length) bb = { x0: bb.x0, y0: bb.y0, x1: bb.x1 + 2, y1: bb.y1 + 2 };
    var doc = !!o.doc, cz = !!o.cz, dims = o.dims !== false;
    var padL = dims ? (doc ? 64 : 40) : 14, padT = dims ? (doc ? 64 : 40) : 14, padR = 16, padB = 16;
    var W = o.width || 360, bw = Math.max(1, bb.x1 - bb.x0), bh = Math.max(1, bb.y1 - bb.y0);
    var s = Math.min((W - padL - padR) / bw, o.maxScale || 90);
    var titleH = o.title ? 34 : 0, legH = o.legend && o.legend.length ? 18 * Math.ceil(o.legend.length / 2) + 12 : 0, footH = o.foot ? 22 : 0;
    var Hpx = Math.round(padT + bh * s + padB + legH + footH + titleH);
    var ox = padL - bb.x0 * s, oy = padT + titleH - bb.y0 * s;
    function X(x) { return Math.round((ox + x * s) * 10) / 10; }
    function Y(y) { return Math.round((oy + y * s) * 10) / 10; }
    var fs = doc ? 11 : 11, svg = [];
    svg.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + Hpx + '" width="' + W + '" height="' + Hpx + '" role="img" aria-label="' + esc(o.aria || (cz ? 'Půdorys' : 'План')) + '"' +
      ' data-k="' + r2(s * 100) / 100 + ',' + r2(ox) + ',' + r2(oy) + '" style="font-family:Manrope,system-ui,sans-serif;display:block;touch-action:none;max-width:100%;height:auto">');
    svg.push('<rect width="' + W + '" height="' + Hpx + '" fill="#fff"/>');
    if (o.title) svg.push('<text x="' + padL + '" y="22" font-size="15" font-weight="800" fill="' + C.ink + '">' + esc(o.title) + '</text>');
    if (o.under && o.under.href) svg.push('<image href="' + esc(o.under.href) + '" x="' + X(o.under.x) + '" y="' + Y(o.under.y) + '" width="' + r2(o.under.w * s) + '" height="' + r2(o.under.h * s) + '" opacity="' + (o.under.op || 0.55) + '" preserveAspectRatio="none"/>');
    if (!list.length && !o.under) svg.push('<text x="' + W / 2 + '" y="' + (padT + bh * s / 2) + '" text-anchor="middle" font-size="13" fill="' + C.muted + '">' + esc(cz ? 'Bez místností' : 'Кімнат на цьому поверсі ще немає') + '</text>');
    if (grid) {
      // a light 1 m grid: shows the free space and the scale while drawing
      var gp = [];
      for (var gx = Math.ceil(bb.x0); gx <= bb.x1; gx++) gp.push('M' + X(gx) + ' ' + Y(bb.y0) + 'V' + Y(bb.y1));
      for (var gy = Math.ceil(bb.y0); gy <= bb.y1; gy++) gp.push('M' + X(bb.x0) + ' ' + Y(gy) + 'H' + X(bb.x1));
      svg.push('<path d="' + gp.join('') + '" stroke="#E7E9E4" stroke-width="1" fill="none" pointer-events="none"/>');
    }
    var tg = tags(all, l), ctx = o.ctx;
    // floors of rooms
    list.forEach(function (r) {
      var sel = o.sel === r.id, f = o.fill && o.fill[r.id];
      var bg = f ? f[0] : r.nh ? '#F1F2EE' : sel ? '#FFF4EC' : (o.under ? 'rgba(255,255,255,.35)' : '#fff');
      svg.push('<g data-room="' + esc(r.id) + '">');
      rects(r).forEach(function (g, i) {
        svg.push('<rect data-ri="' + i + '" x="' + X(g.x) + '" y="' + Y(g.y) + '" width="' + r2(g.w * s) + '" height="' + r2(g.l * s) + '" fill="' + bg + '"' + (r.nh ? ' fill-opacity=".9"' : '') + '/>');
      });
      if (o.hatch && o.hatch[r.id]) rects(r).forEach(function (g) {
        var d = '', step = Math.max(5, 0.15 * s), x0 = X(g.x) + 4, x1 = X(g.x + g.w) - 4, yy = Y(g.y) + 4, k = 0;
        while (yy < Y(g.y + g.l) - 4) { d += (k ? 'L' : 'M') + (k % 2 ? x1 : x0) + ' ' + r2(yy) + 'L' + (k % 2 ? x0 : x1) + ' ' + r2(yy); yy += step; k++; }
        if (d) svg.push('<path d="' + d + '" fill="none" stroke="' + C.orange + '" stroke-width="1" stroke-opacity=".45"/>');
      });
      svg.push('</g>');
    });
    // walls: outer thick, to neighbours / unheated grey, internal thin
    list.forEach(function (r) {
      var ps = pieces(r, all);
      ps.forEach(function (p) {
        if (p.kind === 'self') return;
        var cls = p.kind === 'room' ? (p.room.nh ? 'unh' : 'int') : ((r.ext && r.ext[p.key]) || 'out');
        var a = pt(p, p.a), b = pt(p, p.b), st;
        if (cls === 'int') st = 'stroke="' + C.ink + '" stroke-width="1.3"';
        else if (cls === 'out' || cls === 'gnd') st = 'stroke="' + C.ink + '" stroke-width="' + (doc ? 4.5 : 4) + '"';
        else if (cls === 'nb' || cls === 'nb15' || cls === 'none') st = 'stroke="#8A929C" stroke-width="3"';
        else st = 'stroke="#8A929C" stroke-width="3" stroke-dasharray="6 4"';
        svg.push('<line x1="' + X(a.x) + '" y1="' + Y(a.y) + '" x2="' + X(b.x) + '" y2="' + Y(b.y) + '" ' + st + ' stroke-linecap="square"/>');
        if (o.mode === 'open' && p.kind !== 'self') svg.push('<line data-wall="' + esc(r.id) + '|' + p.key + '" x1="' + X(a.x) + '" y1="' + Y(a.y) + '" x2="' + X(b.x) + '" y2="' + Y(b.y) + '" stroke="transparent" stroke-width="22" style="cursor:pointer"/>');
      });
    });
    // windows and doors — after all walls, so a door between rooms cuts the walls of both
    list.forEach(function (r) {
      opsOf(r).forEach(function (op) {
        var g = rects(r)[Number(String(op.k).charAt(0))] , sd;
        if (!g) return;
        sd = side(g, String(op.k).charAt(1));
        var a0 = sd.a + num(op.pos, 0), a1 = Math.min(sd.b, a0 + num(op.w, 0));
        if (a1 - a0 <= EPS) return;
        var p = { o: sd.o, c: sd.c, n: sd.n }, A = pt(p, a0), B = pt(p, a1), t = op.t || 'win', th = doc ? 7 : 6;
        var isH = sd.o === 'h', x0 = Math.min(X(A.x), X(B.x)), y0 = Math.min(Y(A.y), Y(B.y));
        var rw = isH ? Math.abs(X(B.x) - X(A.x)) : th, rh = isH ? th : Math.abs(Y(B.y) - Y(A.y));
        var rx = isH ? x0 : X(A.x) - th / 2, ry = isH ? Y(A.y) - th / 2 : y0;
        // a door to the next room: the opening goes through the whole wall, up to the line of the other room
        var oth = opOther(r, op, all), gap = oth ? Math.max(0, (oth.sd.c - sd.c) * sd.n) * s : 0;
        if (gap > 0) { if (isH) { rh += gap; if (sd.n < 0) ry -= gap; } else { rw += gap; if (sd.n < 0) rx -= gap; } }
        var hit = o.mode === 'open' ? ' data-op="' + esc(r.id) + '|' + esc(op.id) + '" style="cursor:pointer"' : '';
        svg.push('<g' + hit + '>');
        svg.push('<rect x="' + r2(rx) + '" y="' + r2(ry) + '" width="' + r2(rw) + '" height="' + r2(rh) + '" fill="#fff" stroke="none"/>');
        if (gap > th) svg.push('<path d="' + (isH ? 'M' + r2(rx) + ' ' + r2(ry + th / 2) + 'V' + r2(ry + rh - th / 2) + 'M' + r2(rx + rw) + ' ' + r2(ry + th / 2) + 'V' + r2(ry + rh - th / 2)
          : 'M' + r2(rx + th / 2) + ' ' + r2(ry) + 'H' + r2(rx + rw - th / 2) + 'M' + r2(rx + th / 2) + ' ' + r2(ry + rh) + 'H' + r2(rx + rw - th / 2)) + '" stroke="' + C.ink + '" stroke-width="1.3"/>');
        if (t === 'win' || t === 'bdoor') {
          svg.push(isH ? '<path d="M' + r2(rx) + ' ' + r2(ry) + 'H' + r2(rx + rw) + 'M' + r2(rx) + ' ' + r2(ry + rh) + 'H' + r2(rx + rw) + 'M' + r2(rx) + ' ' + r2(ry + rh / 2) + 'H' + r2(rx + rw) + '" stroke="' + C.blue + '" stroke-width="1.2" fill="none"/>'
            : '<path d="M' + r2(rx) + ' ' + r2(ry) + 'V' + r2(ry + rh) + 'M' + r2(rx + rw) + ' ' + r2(ry) + 'V' + r2(ry + rh) + 'M' + r2(rx + rw / 2) + ' ' + r2(ry) + 'V' + r2(ry + rh) + '" stroke="' + C.blue + '" stroke-width="1.2" fill="none"/>');
          svg.push('<path d="' + (isH ? 'M' + r2(rx) + ' ' + r2(ry) + 'V' + r2(ry + rh) + 'M' + r2(rx + rw) + ' ' + r2(ry) + 'V' + r2(ry + rh) : 'M' + r2(rx) + ' ' + r2(ry) + 'H' + r2(rx + rw) + 'M' + r2(rx) + ' ' + r2(ry + rh) + 'H' + r2(rx + rw)) + '" stroke="' + C.ink + '" stroke-width="1.2"/>');
        }
        if (t === 'door' || t === 'bdoor') {
          // the leaf opens into the room: hinge at the start of the opening (op.hr — at its end), swing as a quarter circle
          var w = (a1 - a0) * s, inx = isH ? 0 : -sd.n, iny = isH ? -sd.n : 0, H0 = op.hr ? B : A, H1 = op.hr ? A : B;
          var hx = X(H0.x), hy = Y(H0.y), ex = hx + inx * w, ey = hy + iny * w, bx = X(H1.x), by = Y(H1.y);
          var sweep = (isH ? (sd.n < 0 ? 0 : 1) : (sd.n < 0 ? 1 : 0)) ^ (op.hr ? 1 : 0);
          svg.push('<path d="M' + r2(hx) + ' ' + r2(hy) + 'L' + r2(ex) + ' ' + r2(ey) + 'A' + r2(w) + ' ' + r2(w) + ' 0 0 ' + sweep + ' ' + r2(bx) + ' ' + r2(by) + '" fill="none" stroke="' + C.ink + '" stroke-width="1" stroke-opacity=".7"/>');
        }
        svg.push('</g>');
      });
    });
    // sloped ceilings: a dashed line where the slope meets the flat ceiling (as on architects' plans)
    list.forEach(function (r) {
      var sl = slopeOf(r), gs = rects(r);
      if (!sl) return;
      Object.keys(sl.sides).forEach(function (key) {
        var q = sl.sides[key], g = gs[q.i], d = q.d, x1, y1, x2, y2;
        if (q.s === 't') { x1 = g.x; x2 = g.x + g.w; y1 = y2 = g.y + d; }
        else if (q.s === 'b') { x1 = g.x; x2 = g.x + g.w; y1 = y2 = g.y + g.l - d; }
        else if (q.s === 'l') { y1 = g.y; y2 = g.y + g.l; x1 = x2 = g.x + d; }
        else { y1 = g.y; y2 = g.y + g.l; x1 = x2 = g.x + g.w - d; }
        svg.push('<line x1="' + X(x1) + '" y1="' + Y(y1) + '" x2="' + X(x2) + '" y2="' + Y(y2) + '" stroke="' + C.muted + '" stroke-width="1" stroke-dasharray="7 3 1.5 3" pointer-events="none"/>');
      });
    });
    // pipes and devices
    (o.lines || []).forEach(function (ln) {
      if (!ln.pts || ln.pts.length < 2) return;
      var d = ln.pts.map(function (q, i) { return (i ? 'L' : 'M') + X(q.x) + ' ' + Y(q.y); }).join('');
      svg.push('<path d="' + d + '" fill="none" stroke="' + (ln.c || C.orange) + '" stroke-width="' + (ln.w || 2) + '" stroke-linejoin="round" stroke-linecap="round"' + (ln.dash ? ' stroke-dasharray="' + ln.dash + '"' : '') + '/>');
    });
    // room names first take their place, so the labels of pipes and devices move around them
    var LS = labelSpace(), roomSvg = [];
    list.forEach(function (r) {
      var g = biggest(r), cx = X(g.x + g.w / 2), cy = Y(g.y + g.l / 2), wpx = g.w * s, f = o.fill && o.fill[r.id];
      var fg = f ? f[1] : C.ink, maxCh = Math.max(4, Math.floor(wpx / 6.4)), halo = o.halo && o.halo[r.id] && fg !== '#fff';
      var nm = String(o.names && o.names[r.id] || r.name || ''), lines = [];
      if (doc && tg[r.id]) lines.push([tg[r.id], 10, 800, fg === '#fff' ? '#fff' : C.muted]);
      lines.push([nm.length > maxCh ? nm.slice(0, maxCh - 1) + '…' : nm, wpx < 60 ? 9.5 : fs, 700, fg]);
      lines.push([fmt(area(r), 2) + (cz ? ' m²' : ' м²') + (doc && !r.nh ? ' · ' + fmt(num(r.t, 20), 0) + ' °C' : ''), 9.5, 600, fg === '#fff' ? '#fff' : C.muted]);
      ((o.sub && o.sub[r.id]) || []).forEach(function (t, i) { lines.push([t, i ? 9.5 : 12, i ? 600 : 800, fg]); });
      var hpx = g.l * s, lh = 13;
      if (hpx < lines.length * lh + 4) lines = lines.slice(0, Math.max(1, Math.floor((hpx - 4) / lh)));
      var y0 = cy - (lines.length - 1) * lh / 2 + 4;
      lines.forEach(function (ln, i) {
        var ty = r2(y0 + i * lh);
        LS.take(cx, ty, Math.min(wpx - 4, LS.width(ln[0], ln[1])), ln[1], 'middle');
        roomSvg.push('<text x="' + cx + '" y="' + ty + '" text-anchor="middle" font-size="' + ln[1] + '" font-weight="' + ln[2] + '" fill="' + ln[3] + '"' + (halo ? ' stroke="#fff" stroke-width="3" paint-order="stroke"' : '') + ' pointer-events="none">' + esc(ln[0]) + '</text>');
      });
      if (o.sel === r.id && o.mode === 'rooms') rects(r).forEach(function (q, i) {
        roomSvg.push('<rect x="' + X(q.x) + '" y="' + Y(q.y) + '" width="' + r2(q.w * s) + '" height="' + r2(q.l * s) + '" fill="none" stroke="' + C.orange + '" stroke-width="2.5" pointer-events="none"/>' +
          '<circle data-h="' + i + '" cx="' + X(q.x + q.w) + '" cy="' + Y(q.y + q.l) + '" r="11" fill="' + C.orange + '" stroke="#fff" stroke-width="3" style="cursor:nwse-resize"/>');
      });
    });
    var markTxt = [], devSvg = [];
    (o.marks || []).forEach(function (m) {
      var x = X(m.x), y = Y(m.y), lab = m.label ? esc(m.label) : '';
      // a device that can be moved: a group with a wide transparent target for a finger
      var gOpen = m.id && o.mode ? '<g data-eq="' + esc(m.id) + '" style="cursor:grab"><circle cx="' + x + '" cy="' + y + '" r="18" fill="transparent"/>' : '', gClose = gOpen ? '</g>' : '';
      if (m.kind === 'rad') {
        var len = Math.max(10, (m.len || 1) * s), th = m.v === 'ladder' ? 8 : 6;
        var rw = m.o === 'v' ? th : len, rh = m.o === 'v' ? len : th, rx0 = r2(x - rw / 2), ry0 = r2(y - rh / 2);
        // while editing a heater is dragged along the walls: a target at least 36 px for a finger; one too long for its wall is red
        if (gOpen) { var tw = Math.max(36, rw + 12), th2 = Math.max(36, rh + 12); svg.push('<g data-eq="' + esc(m.id) + '" style="cursor:grab"><rect x="' + r2(x - tw / 2) + '" y="' + r2(y - th2 / 2) + '" width="' + r2(tw) + '" height="' + r2(th2) + '" fill="transparent"/>'); }
        if (m.bad) svg.push('<rect x="' + r2(rx0 - 3) + '" y="' + r2(ry0 - 3) + '" width="' + r2(rw + 6) + '" height="' + r2(rh + 6) + '" fill="none" stroke="' + C.red + '" stroke-width="1.5" stroke-dasharray="3 2"/>');
        if (m.v === 'el') svg.push('<rect x="' + rx0 + '" y="' + ry0 + '" width="' + r2(rw) + '" height="' + r2(rh) + '" fill="#EEF0EC" stroke="' + C.muted + '" stroke-width="1.5"/>');
        else if (m.v === 'conv') svg.push('<rect x="' + rx0 + '" y="' + ry0 + '" width="' + r2(rw) + '" height="' + r2(rh) + '" fill="#FFF4EC" stroke="' + C.orange + '" stroke-width="1.5" stroke-dasharray="3 2"/>');
        else {
          svg.push('<rect x="' + rx0 + '" y="' + ry0 + '" width="' + r2(rw) + '" height="' + r2(rh) + '" fill="#FDEBDD" stroke="' + C.orange + '" stroke-width="1.5"/>');
          if (m.v === 'ladder') {
            // a towel ladder: rungs across the heater
            var rg = '', nR = Math.max(2, Math.floor(len / 6));
            for (var ri = 1; ri < nR; ri++) rg += m.o === 'v' ? 'M' + rx0 + ' ' + r2(ry0 + ri * rh / nR) + 'h' + r2(rw) : 'M' + r2(rx0 + ri * rw / nR) + ' ' + ry0 + 'v' + r2(rh);
            svg.push('<path d="' + rg + '" stroke="' + C.orange + '" stroke-width="1"/>');
          }
        }
        if (gOpen) svg.push('</g>');
      } else if (m.kind === 'boiler') {
        devSvg.push(gOpen + '<rect x="' + (x - 10) + '" y="' + (y - 10) + '" width="20" height="20" rx="3" fill="#fff" stroke="' + C.orange + '" stroke-width="2"/><text x="' + x + '" y="' + (y + 4) + '" text-anchor="middle" font-size="' + (lab.length > 2 ? 8 : 10) + '" font-weight="800" fill="#9A3412">' + (lab || 'K') + '</text>' + gClose);
      } else if (m.kind === 'eq') {
        devSvg.push(gOpen + eqSym(m.eq, x, y, m.label || '') + gClose);
      } else if (m.kind === 'meter') {
        devSvg.push(gOpen + '<circle cx="' + x + '" cy="' + y + '" r="8" fill="#fff" stroke="' + C.blue + '" stroke-width="2"/><text x="' + x + '" y="' + (y + 3.5) + '" text-anchor="middle" font-size="9" font-weight="800" fill="' + C.blue + '">' + (lab || 'V') + '</text>' + gClose);
      } else if (m.kind === 'stack') {
        devSvg.push(gOpen + '<circle cx="' + x + '" cy="' + y + '" r="8" fill="#fff" stroke="' + C.brown + '" stroke-width="2.5"/><path d="M' + (x - 5.5) + ' ' + (y - 5.5) + 'L' + (x + 5.5) + ' ' + (y + 5.5) + 'M' + (x + 5.5) + ' ' + (y - 5.5) + 'L' + (x - 5.5) + ' ' + (y + 5.5) + '" stroke="' + C.brown + '" stroke-width="1.5"/>' + gClose);
      } else if (m.kind === 'fx') {
        svg.push('<circle cx="' + x + '" cy="' + y + '" r="5" fill="#fff" stroke="' + C.ink + '" stroke-width="1.5"/>');
      } else if (m.kind === 'riser') {
        svg.push('<circle cx="' + x + '" cy="' + y + '" r="4" fill="' + (m.fc || C.orange) + '"/>');
      } else if (m.kind === 'loop') {
        // a floor loop: its number in a circle of its colour, the spacing and the length beside it, inside its strip (m.box,
        // in metres) and off other labels; where a small plan has no room for the text, the number alone (the table has the rest)
        var lt = m.text || '', lc = m.c || C.orange, bx = m.box, lim = bx ? [Y(bx.y0) + 1, Y(bx.y1) - 1] : null;
        var xa = bx ? X(bx.x0) + 2 : x - 60, xb = bx ? X(bx.x1) - 2 : x + 60, hit = null;
        // from the middle of the strip towards its ends
        var spotsX = function (gw) {
          var xs = [x - gw / 2];
          if (bx) { for (var v = xa; v + gw <= xb + 1e-6; v += 6) xs.push(v); xs.push(xb - gw); }
          return xs.filter(function (v) { return !bx || (v >= xa - 1e-6 && v + gw <= xb + 1e-6); }).sort(function (a, b) { return Math.abs(a + gw / 2 - x) - Math.abs(b + gw / 2 - x); });
        };
        [18 + LS.width(lt, 9.5), 17].some(function (gw, k) {
          if (k === 0 && !lt) return false;
          return spotsX(gw).some(function (lx) { var ty = LS.fit(lx, y + 4, gw, 9.5, 'start', lim); if (ty != null) hit = { x: lx, y: ty, t: k === 0 }; return ty != null; });
        });
        // no free place: the number where it covers the least of the room's name and the other labels
        if (!hit) { var lb = LS.least(spotsX(17).length ? spotsX(17) : [x - 8], y + 4, 17, 9.5, lim); hit = lb ? { x: lb.x, y: lb.y, t: false } : { x: x - 8, y: y + 4, t: false }; }
        var ly = hit.y - 3.5, cx0 = r2(hit.x + 8);
        markTxt.push('<circle cx="' + cx0 + '" cy="' + r2(ly) + '" r="7.5" fill="#fff" stroke="' + lc + '" stroke-width="1.6"/><text x="' + cx0 + '" y="' + r2(ly + 3.4) + '" text-anchor="middle" font-size="' + (lab.length > 2 ? 7 : 9) + '" font-weight="800" fill="' + lc + '">' + lab + '</text>' +
          (hit.t ? '<text x="' + r2(hit.x + 18) + '" y="' + r2(ly + 3.4) + '" font-size="9.5" font-weight="700" fill="' + C.ink + '" stroke="#fff" stroke-width="3" paint-order="stroke">' + esc(lt) + '</text>' : ''));
        return;
      }
      if (m.text) {
        var tx = x + (m.dx != null ? m.dx : 12), fz = m.fs || 10, ty = LS.place(tx, y + (m.dy != null ? m.dy : 4), m.text, fz, m.a || 'start');
        markTxt.push('<text x="' + r2(tx) + '" y="' + r2(ty) + '" font-size="' + fz + '" font-weight="800" fill="' + (m.c || C.ink) + '" text-anchor="' + (m.a || 'start') + '" stroke="#fff" stroke-width="3" paint-order="stroke">' + esc(m.text) + '</text>');
      }
    });
    // pipe sizes on the routes (as in TechCON): at the middle of the longest straight piece, moved off other labels;
    // the same size close by (lines running side by side) is written once
    var sizeAt = [];
    (o.lines || []).forEach(function (ln) {
      if (!ln.label || !ln.pts || ln.pts.length < 2) return;
      var best = null;
      for (var i = 1; i < ln.pts.length; i++) {
        var a = ln.pts[i - 1], b = ln.pts[i], len = Math.hypot(b.x - a.x, b.y - a.y);
        if (!best || len > best.len) best = { a: a, b: b, len: len };
      }
      if (best.len * s < 34) return;
      var hor = Math.abs(best.b.y - best.a.y) < 1e-6, fz = 8.5;
      var tx = r2((X(best.a.x) + X(best.b.x)) / 2 + (hor ? 0 : 5)), ty0 = (Y(best.a.y) + Y(best.b.y)) / 2 + (hor ? -4 : 3);
      if (sizeAt.some(function (q) { return q[0] === ln.label && Math.hypot(q[1] - tx, q[2] - ty0) < 48; })) return;
      sizeAt.push([ln.label, tx, ty0]);
      var ty = LS.place(tx, ty0, ln.label, fz, hor ? 'middle' : 'start');
      markTxt.push('<text x="' + tx + '" y="' + r2(ty) + '" font-size="' + fz + '" font-weight="700" fill="' + (ln.c || C.ink) + '" text-anchor="' + (hor ? 'middle' : 'start') + '" stroke="#fff" stroke-width="3" paint-order="stroke" pointer-events="none">' + esc(ln.label) + '</text>');
    });
    // devices over the room names (they are moved by a finger), their labels over everything
    svg.push(roomSvg.join(''), devSvg.join(''), markTxt.join(''));
    // dimension chains: every edge of the rooms along the top and the left, plus the overall size
    if (dims && list.length) {
      var xs = [], ys = [];
      list.forEach(function (r) { rects(r).forEach(function (g) { xs.push(g.x, g.x + g.w); ys.push(g.y, g.y + g.l); }); });
      xs = uniq(xs); ys = uniq(ys);
      var unit = doc ? function (v) { return String(Math.round(v * 1000)); } : function (v) { return fmt(v, 2); };
      var tY1 = padT + titleH - (doc ? 36 : 24), tY2 = padT + titleH - (doc ? 16 : 10), lX1 = padL - (doc ? 36 : 24), lX2 = padL - (doc ? 16 : 10);
      var dimStyle = 'stroke="' + C.muted + '" stroke-width=".8"';
      function tick(x, y) { return '<path d="M' + r2(x - 3) + ' ' + r2(y + 3) + 'L' + r2(x + 3) + ' ' + r2(y - 3) + '" ' + dimStyle + '/>'; }
      // chain along the top (inner chain) and the overall (outer chain) — only in documents, on screen one chain
      function chainX(vals, y, big) {
        svg.push('<line x1="' + X(vals[0]) + '" y1="' + y + '" x2="' + X(vals[vals.length - 1]) + '" y2="' + y + '" ' + dimStyle + '/>');
        vals.forEach(function (v, i) {
          svg.push(tick(X(v), y));
          if (i) { var a = vals[i - 1], len = v - a, wp = len * s; if (wp > (doc ? 22 : 26)) svg.push('<text x="' + r2((X(a) + X(v)) / 2) + '" y="' + (y - 4) + '" text-anchor="middle" font-size="' + (big ? 10.5 : 9.5) + '" font-weight="' + (big ? 800 : 600) + '" fill="' + C.ink + '">' + unit(len) + '</text>'); }
        });
      }
      function chainY(vals, x, big) {
        svg.push('<line x1="' + x + '" y1="' + Y(vals[0]) + '" x2="' + x + '" y2="' + Y(vals[vals.length - 1]) + '" ' + dimStyle + '/>');
        vals.forEach(function (v, i) {
          svg.push(tick(x, Y(v)));
          if (i) { var a = vals[i - 1], len = v - a, hp = len * s; if (hp > (doc ? 22 : 26)) { var cy = r2((Y(a) + Y(v)) / 2); svg.push('<text transform="translate(' + (x - 4) + ' ' + cy + ') rotate(-90)" text-anchor="middle" font-size="' + (big ? 10.5 : 9.5) + '" font-weight="' + (big ? 800 : 600) + '" fill="' + C.ink + '">' + unit(len) + '</text>'); } }
        });
      }
      if (doc) { chainX([xs[0], xs[xs.length - 1]], tY1, true); chainY([ys[0], ys[ys.length - 1]], lX1, true); chainX(xs, tY2); chainY(ys, lX2); }
      else { chainX(xs.length > 7 ? [xs[0], xs[xs.length - 1]] : xs, tY2, xs.length > 7); chainY(ys.length > 7 ? [ys[0], ys[ys.length - 1]] : ys, lX2, ys.length > 7); }
    }
    // legend, scale bar, footer
    var ly = Math.round(padT + titleH + bh * s + padB + 8);
    if (legH) {
      o.legend.forEach(function (it, i) {
        var col = i % 2, row = Math.floor(i / 2), x = padL + col * Math.round((W - padL - 10) / 2), y = ly + row * 18;
        svg.push(legendIcon(it[0], x, y) + '<text x="' + (x + 30) + '" y="' + (y + 4) + '" font-size="10.5" fill="' + C.ink + '">' + esc(it[1]) + '</text>');
      });
      ly += legH;
    }
    if (o.foot) svg.push('<text x="' + padL + '" y="' + (ly + 6) + '" font-size="10" fill="' + C.muted + '">' + esc(o.foot) + '</text>');
    if (doc) {
      // a 2 m scale bar in the bottom-right corner
      var sb = 2 * s, sx = W - padR - sb, sy = ly + 2;
      svg.push('<path d="M' + r2(sx) + ' ' + sy + 'H' + r2(sx + sb) + 'M' + r2(sx) + ' ' + (sy - 4) + 'V' + (sy + 4) + 'M' + r2(sx + sb / 2) + ' ' + (sy - 3) + 'V' + (sy + 3) + 'M' + r2(sx + sb) + ' ' + (sy - 4) + 'V' + (sy + 4) + '" stroke="' + C.ink + '" stroke-width="1.2"/>' +
        '<text x="' + r2(sx + sb / 2) + '" y="' + (sy - 7) + '" text-anchor="middle" font-size="9.5" fill="' + C.ink + '">2 m</text>');
    }
    svg.push('</svg>');
    return svg.join('');
  }
  function legendIcon(kind, x, y) {
    var p = 'M' + x + ' ' + y + 'H' + (x + 24);
    if (kind === 'out') return '<path d="' + p + '" stroke="' + C.ink + '" stroke-width="4"/>';
    if (kind === 'nb') return '<path d="' + p + '" stroke="#8A929C" stroke-width="3"/>';
    if (kind === 'unh') return '<path d="' + p + '" stroke="#8A929C" stroke-width="3" stroke-dasharray="6 4"/>';
    if (kind === 'win') return '<rect x="' + x + '" y="' + (y - 3) + '" width="24" height="6" fill="#fff" stroke="' + C.blue + '" stroke-width="1.2"/>';
    if (kind === 'supply') return '<path d="' + p + '" stroke="' + C.orange + '" stroke-width="2.4"/>';
    if (kind === 'return') return '<path d="' + p + '" stroke="' + C.blue + '" stroke-width="2.4" stroke-dasharray="5 3"/>';
    if (kind === 'cold') return '<path d="' + p + '" stroke="' + C.blue + '" stroke-width="2.4"/>';
    if (kind === 'hot') return '<path d="' + p + '" stroke="' + C.orange + '" stroke-width="2.4" stroke-dasharray="5 3"/>';
    if (kind === 'sewer') return '<path d="' + p + '" stroke="' + C.brown + '" stroke-width="3"/>';
    if (kind === 'rad') return '<rect x="' + (x + 2) + '" y="' + (y - 3) + '" width="20" height="6" fill="#FDEBDD" stroke="' + C.orange + '" stroke-width="1.5"/>';
    if (kind === 'fh') return '<path d="M' + x + ' ' + (y - 4) + 'H' + (x + 24) + 'L' + x + ' ' + y + 'H' + (x + 24) + 'L' + x + ' ' + (y + 4) + 'H' + (x + 24) + '" fill="none" stroke="' + C.orange + '" stroke-width="1" stroke-opacity=".6"/>';
    if (kind === 'boiler') return '<rect x="' + (x + 6) + '" y="' + (y - 6) + '" width="12" height="12" rx="2" fill="#fff" stroke="' + C.orange + '" stroke-width="1.5"/>';
    if (kind === 'meter') return '<circle cx="' + (x + 12) + '" cy="' + y + '" r="6" fill="#fff" stroke="' + C.blue + '" stroke-width="1.5"/>';
    if (kind === 'stack') return '<circle cx="' + (x + 12) + '" cy="' + y + '" r="6" fill="#fff" stroke="' + C.brown + '" stroke-width="2"/>';
    if (kind === 'fx') return '<circle cx="' + (x + 12) + '" cy="' + y + '" r="4.5" fill="#fff" stroke="' + C.ink + '" stroke-width="1.5"/>';
    if (kind === 'el') return '<rect x="' + (x + 2) + '" y="' + (y - 3) + '" width="20" height="6" fill="#EEF0EC" stroke="' + C.muted + '" stroke-width="1.5"/>';
    if (kind === 'ladder') return '<rect x="' + (x + 2) + '" y="' + (y - 4) + '" width="20" height="8" fill="#FDEBDD" stroke="' + C.orange + '" stroke-width="1.5"/><path d="M' + (x + 7) + ' ' + (y - 4) + 'v8M' + (x + 12) + ' ' + (y - 4) + 'v8M' + (x + 17) + ' ' + (y - 4) + 'v8" stroke="' + C.orange + '" stroke-width="1"/>';
    if (kind === 'conv') return '<rect x="' + (x + 2) + '" y="' + (y - 3) + '" width="20" height="6" fill="#FFF4EC" stroke="' + C.orange + '" stroke-width="1.5" stroke-dasharray="3 2"/>';
    if (kind === 'feed') return '<path d="' + p + '" stroke="' + C.orange + '" stroke-width="3.4"/>';
    // a device: 'eq:mfh' … drawn a little smaller than on the plan
    if (/^eq:/.test(kind)) { var k = kind.slice(3); return '<g transform="translate(' + (x + 12) + ' ' + y + ') scale(.62)">' + eqSym(k, 0, 0, '') + '</g>'; }
    return '';
  }

  // ---------- DXF (AutoCAD R12, ASCII) for designers: walls, openings, rooms, dimensions, pipes, devices ----------
  // sheets: [{ level, title, lines: [{ pts, ly, label }], marks, hatch }] — one floor plan each, placed side by side.
  // Units mm (R12 has no unit variable: the title block says so), y up (the plan has y down).
  // Text is ASCII with \U+XXXX for Czech letters, so the code page does not matter.
  var DXF_LAYERS = [
    ['A-STENA-OBVOD', 7, 'CONTINUOUS'], ['A-STENA-SOUSED', 8, 'CONTINUOUS'], ['A-STENA-VNITR', 7, 'CONTINUOUS'], ['A-OTVORY', 4, 'CONTINUOUS'],
    ['A-MISTNOST', 7, 'CONTINUOUS'], ['A-SIKMINA', 8, 'DASHDOT'], ['A-KOTY', 8, 'CONTINUOUS'],
    ['T-PRIVOD', 1, 'CONTINUOUS'], ['T-ZPATECKA', 5, 'DASHED'], ['T-PODLAHA', 30, 'CONTINUOUS'], ['T-TELESA', 30, 'CONTINUOUS'],
    ['V-STUDENA', 5, 'CONTINUOUS'], ['V-TEPLA', 1, 'DASHED'], ['K-KANALIZACE', 32, 'CONTINUOUS'], ['ZARIZENI', 3, 'CONTINUOUS'],
    ['POPIS', 7, 'CONTINUOUS'], ['RAZITKO', 7, 'CONTINUOUS']
  ];
  var DXF_LINE = { supply: 'T-PRIVOD', ret: 'T-ZPATECKA', fsup: 'T-PODLAHA', fret: 'T-PODLAHA', cold: 'V-STUDENA', hot: 'V-TEPLA', sewer: 'K-KANALIZACE' };
  function dxfText(t) {
    return String(t == null ? '' : t).replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, function (c) { return '\\U+' + ('000' + c.charCodeAt(0).toString(16).toUpperCase()).slice(-4); });
  }
  function toDxf(all, sheets, o) {
    o = o || {};
    var ctx = o.ctx || {}, wt = num(ctx.wt, 0) > 0 ? num(ctx.wt, 0) : 0.3, names = o.names || {}, st = o.stamp || {};
    var E = [], ext = { x0: 1e12, y0: 1e12, x1: -1e12, y1: -1e12 }, OX = 0, OY = 0;
    function f(v) { return String(Math.round(v * 100) / 100); }
    function X(x) { return OX + x * 1000; }
    function Y(y) { return OY - y * 1000; }
    function grow(x, y) { ext.x0 = Math.min(ext.x0, x); ext.y0 = Math.min(ext.y0, y); ext.x1 = Math.max(ext.x1, x); ext.y1 = Math.max(ext.y1, y); }
    function line(ly, a, b) { grow(X(a.x), Y(a.y)); grow(X(b.x), Y(b.y)); E.push('0', 'LINE', '8', ly, '10', f(X(a.x)), '20', f(Y(a.y)), '30', '0', '11', f(X(b.x)), '21', f(Y(b.y)), '31', '0'); }
    function poly(ly, pts, closed, width) {
      if (pts.length < 2) return;
      E.push('0', 'POLYLINE', '8', ly, '66', '1', '10', '0', '20', '0', '30', '0', '70', closed ? '1' : '0');
      if (width) E.push('40', f(width * 1000), '41', f(width * 1000));
      pts.forEach(function (q) { grow(X(q.x), Y(q.y)); E.push('0', 'VERTEX', '8', ly, '10', f(X(q.x)), '20', f(Y(q.y)), '30', '0'); });
      E.push('0', 'SEQEND', '8', ly);
    }
    function circle(ly, c, r) { grow(X(c.x) - r * 1000, Y(c.y) - r * 1000); grow(X(c.x) + r * 1000, Y(c.y) + r * 1000); E.push('0', 'CIRCLE', '8', ly, '10', f(X(c.x)), '20', f(Y(c.y)), '30', '0', '40', f(r * 1000)); }
    // angles in degrees, counter-clockwise in DXF space (y up)
    function arc(ly, c, r, a0, a1) { E.push('0', 'ARC', '8', ly, '10', f(X(c.x)), '20', f(Y(c.y)), '30', '0', '40', f(r * 1000), '50', f(a0), '51', f(a1)); }
    // a: 'start' | 'middle' | 'end'; h — text height in m; rot — degrees
    function text(ly, p, t, h, a, rot) {
      t = dxfText(t);
      if (!t) return;
      grow(X(p.x), Y(p.y));
      E.push('0', 'TEXT', '8', ly, '10', f(X(p.x)), '20', f(Y(p.y)), '30', '0', '40', f(h * 1000), '1', t);
      if (rot) E.push('50', f(rot));
      if (a === 'middle' || a === 'end') E.push('72', a === 'middle' ? '1' : '2', '11', f(X(p.x)), '21', f(Y(p.y)), '31', '0');
    }
    function rect(ly, x0, y0, x1, y1) { poly(ly, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], true); }
    // a wall side split around its openings: [[a, b], …] of solid wall
    function solid(p, ops) {
      var out = [], cur = p.a;
      ops.slice().sort(function (u, v) { return u.a - v.a; }).forEach(function (q) { if (q.a > cur + EPS) out.push([cur, q.a]); cur = Math.max(cur, q.b); });
      if (p.b > cur + EPS) out.push([cur, p.b]);
      return out;
    }
    function opening(r, p, q, band) {
      var op = q.op, t = op.t || 'win', A = pt(p, q.a), B = pt(p, q.b), th = band ? wt : 0.12;
      // a door to the next room: the jambs reach the line of the other room's wall
      var oth = band ? null : opOther(r, op, all), gp = oth ? Math.max(0, (oth.sd.c - p.c) * p.n) : 0, thick = gp >= th / 2;
      var out = band ? -wt : thick ? -gp : -th / 2, inn = band || thick ? 0 : th / 2;
      var Ao = pt(p, q.a, out), Bo = pt(p, q.b, out), Ai = pt(p, q.a, inn), Bi = pt(p, q.b, inn);
      line('A-OTVORY', Ai, Ao); line('A-OTVORY', Bi, Bo);
      if (t === 'win' || t === 'bdoor') {
        [0.35, 0.65].forEach(function (k) { line('A-OTVORY', { x: Ai.x + (Ao.x - Ai.x) * k, y: Ai.y + (Ao.y - Ai.y) * k }, { x: Bi.x + (Bo.x - Bi.x) * k, y: Bi.y + (Bo.y - Bi.y) * k }); });
      }
      if (t === 'door' || t === 'bdoor') {
        // the leaf opens into the room: hinge at the start, swing as a quarter circle; wider than 1,25 m — two leaves
        var ix = p.o === 'h' ? 0 : -p.n, iy = p.o === 'h' ? -p.n : 0;
        var leaf = function (H, T) {
          var w = Math.hypot(T.x - H.x, T.y - H.y), E2 = { x: H.x + ix * w, y: H.y + iy * w };
          line('A-OTVORY', H, E2);
          var angB = Math.atan2(-(T.y - H.y), T.x - H.x) * 180 / Math.PI, angE = Math.atan2(-(E2.y - H.y), E2.x - H.x) * 180 / Math.PI;
          var d = ((angE - angB) % 360 + 360) % 360;
          if (d <= 180) arc('A-OTVORY', H, w, angB, angE); else arc('A-OTVORY', H, w, angE, angB);
        };
        if (q.b - q.a > 1.25) { var M = pt(p, (q.a + q.b) / 2); leaf(A, M); leaf(B, M); } else if (op.hr) leaf(B, A); else leaf(A, B);
      }
      // the size of the opening: outside the building at outer walls, beside the wall inside
      text('POPIS', pt(p, (q.a + q.b) / 2, band ? -(wt + 0.22) : 0.25), (t === 'win' ? 'O ' : 'D ') + Math.round(num(op.w, 0) * 1000) + (num(op.h, 0) > 0 ? '/' + Math.round(num(op.h, 0) * 1000) : ''), 0.1, 'middle', p.o === 'v' ? 90 : 0);
    }
    var seen = {};
    function once(k) { if (seen[k]) return false; seen[k] = 1; return true; }
    sheets.forEach(function (sh, si) {
      var list = onLevel(all, sh.level || 0), bb = bbox(list) || { x0: 0, y0: 0, x1: 6, y1: 4 };
      OX = si ? ext.x1 + 4000 - (bb.x0 - wt - 2) * 1000 : -(bb.x0 - wt - 2) * 1000;
      OY = (bb.y0 - wt - 2) * 1000;
      seen = {};
      var tg = tags(all, sh.level || 0);
      text('POPIS', { x: bb.x0 - wt, y: bb.y0 - wt - 1.9 }, sh.title || '', 0.3, 'start');
      list.forEach(function (r) {
        var ps = pieces(r, all);
        ps.forEach(function (p) {
          if (p.kind === 'self') return;
          var ops = opsOn(r, p), segs = solid(p, ops);
          if (p.kind === 'room') {
            segs.forEach(function (sg) { var a = pt(p, sg[0]), b = pt(p, sg[1]); if (once([a.x, a.y, b.x, b.y].map(f).join(','))) line('A-STENA-VNITR', a, b); });
            ops.forEach(function (q) { if (!q.shared) opening(r, p, q, false); });   // a door between rooms — once, from the room it opens into
            return;
          }
          var cls = (r.ext && r.ext[p.key]) || 'out', ly = WALL_OUT[cls] ? 'A-STENA-OBVOD' : 'A-STENA-SOUSED';
          var g = rects(r)[p.i], s0 = p.o === 'h' ? g.x : g.y, s1 = p.o === 'h' ? g.x + g.w : g.y + g.l;
          segs.forEach(function (sg) {
            var a0 = sg[0], b0 = sg[1];
            // close the outside corner: extend the band where the perpendicular side of the rectangle is outside too
            if (Math.abs(a0 - s0) < EPS && ps.some(function (q) { return q.i === p.i && q.kind === 'free' && q.o !== p.o && Math.abs(q.c - s0) < EPS && Math.abs((p.n > 0 ? q.b : q.a) - p.c) < EPS * 2; })) a0 -= wt;
            if (Math.abs(b0 - s1) < EPS && ps.some(function (q) { return q.i === p.i && q.kind === 'free' && q.o !== p.o && Math.abs(q.c - s1) < EPS && Math.abs((p.n > 0 ? q.b : q.a) - p.c) < EPS * 2; })) b0 += wt;
            poly(ly, [pt(p, a0, -wt / 2), pt(p, b0, -wt / 2)], false, wt);
          });
          ops.forEach(function (q) { opening(r, p, q, true); });
        });
        // sloped ceiling: the line where the slope meets the flat ceiling
        var sl = slopeOf(r), gs = rects(r);
        if (sl) Object.keys(sl.sides).forEach(function (key) {
          var q = sl.sides[key], g = gs[q.i], d = q.d;
          if (q.s === 't') line('A-SIKMINA', { x: g.x, y: g.y + d }, { x: g.x + g.w, y: g.y + d });
          else if (q.s === 'b') line('A-SIKMINA', { x: g.x, y: g.y + g.l - d }, { x: g.x + g.w, y: g.y + g.l - d });
          else if (q.s === 'l') line('A-SIKMINA', { x: g.x + d, y: g.y }, { x: g.x + d, y: g.y + g.l });
          else line('A-SIKMINA', { x: g.x + g.w - d, y: g.y }, { x: g.x + g.w - d, y: g.y + g.l });
        });
        // floor heating: a meander in the room
        if (sh.hatch && sh.hatch[r.id]) gs.forEach(function (g) {
          var pts = [], yy = g.y + 0.2, k = 0;
          while (yy < g.y + g.l - 0.2) { pts.push({ x: k % 2 ? g.x + g.w - 0.2 : g.x + 0.2, y: yy }, { x: k % 2 ? g.x + 0.2 : g.x + g.w - 0.2, y: yy }); yy += 0.3; k++; }
          poly('T-PODLAHA', pts, false);
        });
        var c = biggest(r), cx = c.x + c.w / 2, cy = c.y + c.l / 2;
        if (tg[r.id]) text('A-MISTNOST', { x: cx, y: cy - 0.32 }, tg[r.id], 0.14, 'middle');
        text('A-MISTNOST', { x: cx, y: cy }, names[r.id] || r.name || '', 0.2, 'middle');
        text('A-MISTNOST', { x: cx, y: cy + 0.3 }, fmt(area(r), 2) + ' m2' + (r.nh ? '' : ' · ' + fmt(num(r.t, 20), 0) + ' °C'), 0.14, 'middle');
      });
      (sh.lines || []).forEach(function (ln) {
        if (!ln.pts || ln.pts.length < 2) return;
        poly(DXF_LINE[ln.ly] || 'POPIS', ln.pts, false);
        if (ln.label) {
          var best = null;
          for (var i = 1; i < ln.pts.length; i++) { var a = ln.pts[i - 1], b = ln.pts[i], len = Math.hypot(b.x - a.x, b.y - a.y); if (!best || len > best.len) best = { a: a, b: b, len: len }; }
          var hor = Math.abs(best.b.y - best.a.y) < 1e-6;
          if (best.len > 0.5) text('POPIS', { x: (best.a.x + best.b.x) / 2 + (hor ? 0 : -0.08), y: (best.a.y + best.b.y) / 2 + (hor ? -0.08 : 0) }, ln.label, 0.1, 'middle', hor ? 0 : 90);
        }
      });
      (sh.marks || []).forEach(function (m) {
        var c = { x: m.x, y: m.y };
        if (m.kind === 'rad') {
          var len = Math.max(0.2, m.len || 1) / 2, th = 0.05;
          if (m.n == null) { if (m.o === 'v') rect('T-TELESA', m.x - th, m.y - len, m.x + th, m.y + len); else rect('T-TELESA', m.x - len, m.y - th, m.x + len, m.y + th); }
          else {
            // the heater's point stands 12 cm inside the wall face; the heater itself 4 cm off the wall (brackets), its real
            // depth (m.dp) and length; its type and size along it, on the room side
            var nn = m.n > 0 ? 1 : -1, dp = num(m.dp, 0.1), wc = (m.o === 'v' ? m.x : m.y) + nn * 0.12, a1 = wc - nn * 0.04, a2 = wc - nn * (0.04 + dp);
            var tb = wc - nn * (0.04 + dp + (nn < 0 ? 0.16 : 0.06));
            if (m.o === 'v') rect('T-TELESA', Math.min(a1, a2), m.y - len, Math.max(a1, a2), m.y + len); else rect('T-TELESA', m.x - len, Math.min(a1, a2), m.x + len, Math.max(a1, a2));
            if (m.dxf) text('T-TELESA', m.o === 'v' ? { x: tb, y: m.y } : { x: m.x, y: tb }, m.dxf, 0.1, 'middle', m.o === 'v' ? 90 : 0);
            return;
          }
        }
        else if (m.kind === 'boiler') { rect('ZARIZENI', m.x - 0.25, m.y - 0.2, m.x + 0.25, m.y + 0.2); text('ZARIZENI', { x: m.x, y: m.y + 0.06 }, m.label || 'K', 0.15, 'middle'); }
        else if (m.kind === 'meter') { circle('ZARIZENI', c, 0.12); text('ZARIZENI', { x: m.x, y: m.y + 0.05 }, m.label || 'V', 0.12, 'middle'); }
        else if (m.kind === 'stack') { circle('K-KANALIZACE', c, 0.11); line('K-KANALIZACE', { x: m.x - 0.08, y: m.y - 0.08 }, { x: m.x + 0.08, y: m.y + 0.08 }); line('K-KANALIZACE', { x: m.x + 0.08, y: m.y - 0.08 }, { x: m.x - 0.08, y: m.y + 0.08 }); }
        else if (m.kind === 'eq') {
          // devices: a manifold as a bar, vessels as circles, the rest as small rectangles; the letters inside
          if (m.eq === 'mfh' || m.eq === 'mff' || m.eq === 'mfw') rect('ZARIZENI', m.x - 0.35, m.y - 0.1, m.x + 0.35, m.y + 0.1);
          else if (m.eq === 'tank' || m.eq === 'exp') circle('ZARIZENI', c, m.eq === 'tank' ? 0.25 : 0.15);
          else if (m.eq === 'hpo') { rect('ZARIZENI', m.x - 0.45, m.y - 0.3, m.x + 0.45, m.y + 0.3); circle('ZARIZENI', { x: m.x - 0.15, y: m.y }, 0.2); }
          else rect('ZARIZENI', m.x - 0.15, m.y - 0.2, m.x + 0.15, m.y + 0.2);
          if (m.label) text('ZARIZENI', { x: m.x, y: m.y + 0.05 }, m.label, 0.1, 'middle');
        }
        else if (m.kind === 'fx') circle('ZARIZENI', c, 0.08);
        else if (m.kind === 'riser') circle(m.fc === '#1D5FA8' ? 'V-STUDENA' : 'T-PRIVOD', c, 0.05);
        else if (m.kind === 'loop') { circle('T-PODLAHA', c, 0.13); text('T-PODLAHA', { x: m.x, y: m.y + 0.05 }, m.label || '', 0.12, 'middle'); if (m.text) text('POPIS', { x: m.x + 0.2, y: m.y + 0.05 }, m.text, 0.1, 'start'); return; }
        if (m.text) text('POPIS', { x: m.x + (m.dx != null ? m.dx / 50 : 0.15), y: m.y + (m.dy != null ? m.dy / 50 : 0.05) }, m.text, 0.1, m.a || 'start');
      });
      // dimension chains above and to the left: every room edge and the overall size, mm
      if (list.length) {
        var xs = [], ys = [];
        list.forEach(function (r) { rects(r).forEach(function (g) { xs.push(g.x, g.x + g.w); ys.push(g.y, g.y + g.l); }); });
        xs = uniq(xs); ys = uniq(ys);
        var tk = 0.06;
        function chainX(vals, y, h) {
          line('A-KOTY', { x: vals[0] - 0.2, y: y }, { x: vals[vals.length - 1] + 0.2, y: y });
          vals.forEach(function (v, i) {
            line('A-KOTY', { x: v - tk, y: y + tk }, { x: v + tk, y: y - tk });
            line('A-KOTY', { x: v, y: y - 0.12 }, { x: v, y: y + 0.12 });
            if (i) text('A-KOTY', { x: (vals[i - 1] + v) / 2, y: y - 0.06 }, String(Math.round((v - vals[i - 1]) * 1000)), h, 'middle');
          });
        }
        function chainY(vals, x, h) {
          line('A-KOTY', { x: x, y: vals[0] - 0.2 }, { x: x, y: vals[vals.length - 1] + 0.2 });
          vals.forEach(function (v, i) {
            line('A-KOTY', { x: x - tk, y: v + tk }, { x: x + tk, y: v - tk });
            line('A-KOTY', { x: x - 0.12, y: v }, { x: x + 0.12, y: v });
            if (i) text('A-KOTY', { x: x - 0.06, y: (vals[i - 1] + v) / 2 }, String(Math.round((v - vals[i - 1]) * 1000)), h, 'middle', 90);
          });
        }
        chainX(xs, bb.y0 - wt - 0.6, 0.12); chainX([xs[0], xs[xs.length - 1]], bb.y0 - wt - 1.1, 0.15);
        chainY(ys, bb.x0 - wt - 0.6, 0.12); chainY([ys[0], ys[ys.length - 1]], bb.x0 - wt - 1.1, 0.15);
      }
      // title block (razítko) under the plan, right-aligned
      var bx1 = bb.x1 + wt, bx0 = bx1 - 7, by0 = bb.y1 + wt + 1, rows = [['Firma', st.firm], ['Akce', st.object], ['Výkres', sh.title], ['Číslo', (st.number || '') + (st.number ? '/' : '') + 'V' + (si + 1)], ['Datum', st.date], ['Zpracoval', st.author], ['Jednotky', 'mm (světlé rozměry místností), M 1:50 při tisku']];
      rect('RAZITKO', bx0, by0, bx1, by0 + rows.length * 0.4);
      rows.forEach(function (rw, i) {
        if (i) line('RAZITKO', { x: bx0, y: by0 + i * 0.4 }, { x: bx1, y: by0 + i * 0.4 });
        text('RAZITKO', { x: bx0 + 0.1, y: by0 + i * 0.4 + 0.27 }, rw[0], 0.12, 'start');
        text('RAZITKO', { x: bx0 + 1.6, y: by0 + i * 0.4 + 0.27 }, rw[1] || '', 0.14, 'start');
      });
      line('RAZITKO', { x: bx0 + 1.5, y: by0 }, { x: bx0 + 1.5, y: by0 + rows.length * 0.4 });
    });
    if (ext.x0 > ext.x1) ext = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
    var H = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSBASE', '10', '0', '20', '0', '30', '0',
      '9', '$EXTMIN', '10', f(ext.x0), '20', f(ext.y0), '30', '0', '9', '$EXTMAX', '10', f(ext.x1), '20', f(ext.y1), '30', '0',
      '9', '$LIMMIN', '10', f(ext.x0), '20', f(ext.y0), '9', '$LIMMAX', '10', f(ext.x1), '20', f(ext.y1),
      '9', '$LTSCALE', '40', '50', '9', '$TEXTSIZE', '40', '150', '9', '$FILLMODE', '70', '1', '0', 'ENDSEC'];
    var T = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LTYPE', '70', '3',
      '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0',
      '0', 'LTYPE', '2', 'DASHED', '70', '0', '3', '__ __ __', '72', '65', '73', '2', '40', '9', '49', '6', '49', '-3',
      '0', 'LTYPE', '2', 'DASHDOT', '70', '0', '3', '__ . __ .', '72', '65', '73', '4', '40', '14', '49', '7', '49', '-3', '49', '1', '49', '-3',
      '0', 'ENDTAB', '0', 'TABLE', '2', 'LAYER', '70', String(DXF_LAYERS.length + 1),
      '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS'];
    DXF_LAYERS.forEach(function (l) { T.push('0', 'LAYER', '2', l[0], '70', '0', '62', String(l[1]), '6', l[2]); });
    T.push('0', 'ENDTAB', '0', 'TABLE', '2', 'STYLE', '70', '1', '0', 'STYLE', '2', 'STANDARD', '70', '0', '40', '0', '41', '1', '50', '0', '71', '0', '42', '150', '3', 'txt', '4', '', '0', 'ENDTAB', '0', 'ENDSEC');
    var out = H.concat(T, ['0', 'SECTION', '2', 'ENTITIES'], E, ['0', 'ENDSEC', '0', 'EOF']);
    return out.join('\r\n') + '\r\n';
  }

  // ---------- drawing: axonometry of water and sewer pipes ----------
  // o: { width, cz, lines: [{ pts: [{x,y,z}], c, w, dash }], marks: [{ x, y, z, kind, text }], floors: [{ z, bb, label }], title }
  var COS = Math.cos(Math.PI / 6), SIN = Math.sin(Math.PI / 6);
  function drawIso(o) {
    o = o || {};
    var pts = [];
    (o.lines || []).forEach(function (ln) { pts = pts.concat(ln.pts); });
    (o.marks || []).forEach(function (m) { pts.push(m); });
    (o.floors || []).forEach(function (f) { if (f.bb) pts.push({ x: f.bb.x0, y: f.bb.y0, z: f.z }, { x: f.bb.x1, y: f.bb.y0, z: f.z }, { x: f.bb.x0, y: f.bb.y1, z: f.z }, { x: f.bb.x1, y: f.bb.y1, z: f.z }); });
    function P(q) { return { u: (q.x - q.y) * COS, v: (q.x + q.y) * SIN - (q.z || 0) }; }
    var W = o.width || 360, titleH = o.title ? 30 : 0;
    if (!pts.length) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' 80" width="' + W + '" height="80"><text x="' + W / 2 + '" y="44" text-anchor="middle" font-size="13" fill="' + C.muted + '">' + esc(o.cz ? 'Bez potrubí' : 'Немає труб для схеми') + '</text></svg>';
    var u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    pts.forEach(function (q) { var p = P(q); u0 = Math.min(u0, p.u); u1 = Math.max(u1, p.u); v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v); });
    var pad = 30, s = Math.min((W - pad * 2 - 40) / Math.max(1, u1 - u0), o.maxScale || 40), H = Math.round((v1 - v0) * s + pad * 2 + titleH + 10);
    function X(q) { return r2(pad + 20 + (P(q).u - u0) * s); }
    function Y(q) { return r2(pad + titleH + (P(q).v - v0) * s); }
    var svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(o.aria || (o.cz ? 'Axonometrie potrubí' : 'Аксонометрія труб')) + '" style="font-family:Manrope,system-ui,sans-serif;display:block;max-width:100%;height:auto"><rect width="' + W + '" height="' + H + '" fill="#fff"/>'];
    if (o.title) svg.push('<text x="' + pad + '" y="20" font-size="15" font-weight="800" fill="' + C.ink + '">' + esc(o.title) + '</text>');
    (o.floors || []).forEach(function (f) {
      if (!f.bb) return;
      var c = [{ x: f.bb.x0, y: f.bb.y0, z: f.z }, { x: f.bb.x1, y: f.bb.y0, z: f.z }, { x: f.bb.x1, y: f.bb.y1, z: f.z }, { x: f.bb.x0, y: f.bb.y1, z: f.z }];
      svg.push('<path d="M' + c.map(function (q) { return X(q) + ' ' + Y(q); }).join('L') + 'Z" fill="#F7F8F5" stroke="' + C.soft + '" stroke-dasharray="3 4"/>');
      if (f.label) svg.push('<text x="' + (X(c[3]) - 4) + '" y="' + (Y(c[3]) + 4) + '" text-anchor="end" font-size="10" font-weight="800" fill="' + C.muted + '">' + esc(f.label) + '</text>');
    });
    var lineTxt = [];
    (o.lines || []).forEach(function (ln) {
      if (!ln.pts || ln.pts.length < 2) return;
      var d = ln.pts.map(function (q, i) { return (i ? 'L' : 'M') + X(q) + ' ' + Y(q); }).join('');
      if (ln.halo !== false) svg.push('<path d="' + d + '" fill="none" stroke="#fff" stroke-width="' + ((ln.w || 2) + 4) + '" stroke-linejoin="round"/>');
      svg.push('<path d="' + d + '" fill="none" stroke="' + (ln.c || C.blue) + '" stroke-width="' + (ln.w || 2) + '" stroke-linejoin="round" stroke-linecap="round"' + (ln.dash ? ' stroke-dasharray="' + ln.dash + '"' : '') + '/>');
      if (ln.label) {
        var i = Math.max(0, Math.min(ln.pts.length - 2, ln.li != null ? ln.li : ln.pts.length - 2)), a = ln.pts[i], b = ln.pts[i + 1];
        lineTxt.push([(X(a) + X(b)) / 2 + 4, (Y(a) + Y(b)) / 2 - 5, ln.label, ln.c || C.blue]);
      }
    });
    // devices first (they sit at the ends of pipes), then the pipe sizes find free places around them
    var LS = labelSpace(), txt = [];
    (o.marks || []).forEach(function (m) {
      var x = X(m), y = Y(m);
      if (m.kind === 'fx') svg.push('<rect x="' + (x - 7) + '" y="' + (y - 5) + '" width="14" height="10" rx="2.5" fill="#fff" stroke="' + C.ink + '" stroke-width="1.4"/>');
      else if (m.kind === 'meter') svg.push('<circle cx="' + x + '" cy="' + y + '" r="6" fill="#fff" stroke="' + C.blue + '" stroke-width="2"/>');
      else if (m.kind === 'heater') svg.push('<rect x="' + (x - 12) + '" y="' + (y - 9) + '" width="24" height="18" rx="4" fill="#fff" stroke="' + C.orange + '" stroke-width="1.5"/>');
      if (m.kind) LS.take(x - 8, y + 5, 16, 10, 'start');
      if (m.text) {
        var tx = x + (m.dx != null ? m.dx : 10), ty = LS.place(tx, y + (m.dy != null ? m.dy : 4), m.text, 10, m.a || 'start');
        txt.push('<text x="' + r2(tx) + '" y="' + r2(ty) + '" font-size="10" font-weight="700" fill="' + (m.c || C.ink) + '" text-anchor="' + (m.a || 'start') + '" stroke="#fff" stroke-width="3" paint-order="stroke">' + esc(m.text) + '</text>');
      }
    });
    lineTxt.forEach(function (t) {
      var ty = LS.place(t[0], t[1], t[2], 9.5, 'start');
      txt.push('<text x="' + r2(t[0]) + '" y="' + r2(ty) + '" font-size="9.5" font-weight="800" fill="' + t[3] + '" stroke="#fff" stroke-width="3" paint-order="stroke">' + esc(t[2]) + '</text>');
    });
    svg.push(txt.join(''), '</svg>');
    return svg.join('');
  }

  // ---------- U of a construction from its layers (ČSN EN ISO 6946, ČSN 73 0540-2/-3) ----------
  // λ, W/(m·K): design values of ČSN 73 0540-3 and typical data of manufacturers (masonry blocks — equivalent λ of the wall);
  // for a particular product its data sheet wins. [key, Ukrainian, Czech, λ, usual thickness cm, group]
  var MATS = [
    ['omvc', 'Штукатурка вапняно-цементна', 'Omítka vápenocementová', 0.99, 1.5, 'fin'],
    ['omsad', 'Штукатурка гіпсова', 'Omítka sádrová', 0.57, 1, 'fin'],
    ['sdk', 'Гіпсокартон', 'Sádrokartonová deska', 0.22, 1.25, 'fin'],
    ['cp', 'Цегла повнотіла (CP)', 'Cihla plná pálená (CP)', 0.80, 45, 'wall'],
    ['cdm', 'Цегла пустотіла CDm', 'Cihla děrovaná CDm', 0.62, 37.5, 'wall'],
    ['p30', 'Porotherm 30 Profi', 'Porotherm 30 Profi', 0.245, 30, 'wall'],
    ['p38', 'Porotherm 38 Profi', 'Porotherm 38 Profi', 0.205, 38, 'wall'],
    ['p44eko', 'Porotherm 44 EKO+ Profi', 'Porotherm 44 EKO+ Profi', 0.096, 44, 'wall'],
    ['p44t', 'Porotherm 44 T Profi (з мінватою)', 'Porotherm 44 T Profi', 0.068, 44, 'wall'],
    ['ytp2', 'Газобетон Ytong P2-400', 'Pórobeton Ytong P2-400', 0.10, 37.5, 'wall'],
    ['ytp4', 'Газобетон P4-500', 'Pórobeton P4-500', 0.13, 30, 'wall'],
    ['kam', 'Змішана кладка (камінь + цегла)', 'Smíšené zdivo (kámen + cihla)', 1.10, 60, 'wall'],
    ['zb', 'Залізобетон, панель', 'Železobeton, panel', 1.58, 15, 'wall'],
    ['beton', 'Бетон, стяжка', 'Beton, mazanina', 1.30, 5, 'wall'],
    ['wood', 'Дерево (ялина, сосна)', 'Dřevo měkké', 0.18, 10, 'wood'],
    ['osb', 'OSB плита', 'Deska OSB', 0.13, 1.5, 'wood'],
    ['eps', 'Пінополістирол EPS 70 F (білий)', 'EPS 70 F (bílý)', 0.039, 15, 'ins'],
    ['epsg', 'Пінополістирол сірий (графіт)', 'EPS šedý (grafitový)', 0.032, 15, 'ins'],
    ['xps', 'XPS (цоколь, підлога)', 'XPS', 0.034, 10, 'ins'],
    ['eps150', 'Пінополістирол EPS 150 S (під стяжку)', 'EPS 150 S (pod mazaninu)', 0.035, 10, 'ins'],
    ['mwf', 'Мінвата фасадна (кам’яна)', 'Minerální vlna fasádní (kamenná)', 0.039, 16, 'ins'],
    ['mwg', 'Мінвата скляна (рулон, плити)', 'Minerální vlna skelná', 0.035, 20, 'ins'],
    ['mwr', 'Мінвата між кроквами (з деревом 10 %)', 'Minerální vlna mezi krokvemi (10 % dřeva)', 0.05, 20, 'ins'],
    ['pir', 'PIR плити', 'Desky PIR', 0.022, 12, 'ins'],
    ['dvd', 'Деревоволокниста плита', 'Dřevovláknitá deska', 0.045, 6, 'ins'],
    ['cel', 'Целюлоза (вдувна)', 'Foukaná celulóza', 0.040, 20, 'ins']
  ];
  var MATK = {}; MATS.forEach(function (m) { MATK[m[0]] = m; });
  // surface resistances, m²K/W: wall — horizontal flow, roof — up, floor — down; towards unheated space Rse = Rsi
  var RS = { wall: [0.13, 0.04], roof: [0.10, 0.04], floor: [0.17, 0.0], inner: [0.13, 0.13] };
  // requirement U_N,20 and recommended value (ČSN 73 0540-2:2011, θim = 20 °C)
  var UN = { wall: [0.30, 0.25], roof: [0.24, 0.16], floor: [0.45, 0.30], inner: [0.60, 0.40], win: [1.5, 1.2], door: [1.7, 1.2] };
  // ---------- what is under a heated floor: ČSN EN 1264-4, table 1 — the least thermal resistance R of the insulation
  // under the pipes of floor heating, m²K/W: a heated room below 0,75; an unheated or now and then heated room below,
  // or the ground (ground water deeper than 5 m) 1,25; the outdoor air below by the design outdoor temperature θd:
  // θd ≥ 0 °C 1,25, 0 > θd ≥ −5 °C 1,50, −5 > θd ≥ −15 °C 2,00 (colder: 2,00 as well — the table ends there).
  // A room partly over the ground and partly over a heated room takes the stricter requirement.
  var BELOW_ORDER = { heat: 0, unh: 1, gnd: 2, out: 3 };
  function belowFloor(room, ctx) {
    var k = 'heat';
    loss(room, ctx).items.forEach(function (it) {
      if (it.el !== 'floor') return;
      var c = it.cls === 'gnd' ? 'gnd' : it.cls === 'out' ? 'out' : 'unh';
      if (BELOW_ORDER[c] > BELOW_ORDER[k]) k = c;
    });
    return { k: k };
  }
  function r1264(k, te) {
    if (k === 'heat') return 0.75;
    if (k !== 'out') return 1.25;
    return te >= 0 ? 1.25 : te >= -5 ? 1.5 : 2.0;
  }

  // layers: [{ m: key or '', name, lam, d (cm) }]; el: 'wall' | 'roof' | 'floor' | 'inner'
  function uLayers(layers, el) {
    var rs = RS[el] || RS.wall, rows = [], R = rs[0] + rs[1];
    (layers || []).forEach(function (L) {
      var m = MATK[L.m], lam = num(L.lam, m ? m[3] : 0), d = num(L.d, 0) / 100;
      if (!(lam > 0) || !(d > 0)) return;
      rows.push({ m: L.m, ua: m ? m[1] : (L.name || 'Шар'), cz: m ? m[2] : (L.name || 'Vrstva'), d: d, lam: lam, R: d / lam });
      R += d / lam;
    });
    return { U: rows.length ? 1 / R : null, R: R, Rsi: rs[0], Rse: rs[1], rows: rows };
  }

  // ---------- photo of a paper plan: perspective correction ----------
  // homography H that maps the 4 points src → dst (each [{x,y}] × 4); returns 9 numbers (h33 = 1)
  function homography(src, dst) {
    var A = [], b = [];
    for (var i = 0; i < 4; i++) {
      var x = src[i].x, y = src[i].y, u = dst[i].x, v = dst[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    var h = solve(A, b);
    return h ? h.concat([1]) : null;
  }
  function solve(A, b) {
    var n = b.length, M = A.map(function (row, i) { return row.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      for (var r2_ = 0; r2_ < n; r2_++) {
        if (r2_ === c) continue;
        var f = M[r2_][c] / M[c][c];
        for (var k = c; k <= n; k++) M[r2_][k] -= f * M[c][k];
      }
    }
    return M.map(function (row, i) { return row[n] / row[i]; });
  }
  function applyH(H, x, y) { var w = H[6] * x + H[7] * y + H[8]; return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w }; }
  // straighten a photo: corners (top-left, top-right, bottom-right, bottom-left) in the source image land on dst
  // (default: the corners of the outW × outH result; pass an inner quad to keep a margin around the house)
  // src / result: { width, height, data: Uint8ClampedArray RGBA }
  function warp(src, corners, outW, outH, dst) {
    var H = homography(dst || [{ x: 0, y: 0 }, { x: outW, y: 0 }, { x: outW, y: outH }, { x: 0, y: outH }], corners);
    if (!H) return null;
    var out = new Uint8ClampedArray(outW * outH * 4), sw = src.width, sh = src.height, d = src.data;
    for (var y = 0; y < outH; y++) {
      for (var x = 0; x < outW; x++) {
        var p = applyH(H, x + 0.5, y + 0.5), fx = p.x - 0.5, fy = p.y - 0.5, o = (y * outW + x) * 4;
        var x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
        if (x0 < 0 || y0 < 0 || x0 + 1 >= sw || y0 + 1 >= sh) { out[o] = out[o + 1] = out[o + 2] = 255; out[o + 3] = 255; continue; }
        for (var c = 0; c < 4; c++) {
          var i00 = (y0 * sw + x0) * 4 + c, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
          out[o + c] = (d[i00] * (1 - ax) + d[i10] * ax) * (1 - ay) + (d[i01] * (1 - ax) + d[i11] * ax) * ay;
        }
      }
    }
    return { width: outW, height: outH, data: out };
  }

  // ---------- laser distance meters (Bluetooth LE) ----------
  // Leica DISTO: service 3ab10100-…, the distance comes as float32 little-endian metres (characteristic 3ab10101 or 3ab1010d).
  // Bosch GLM 50C / 100C: service 02a6c0d0-…, characteristic 02a6c0d1-…; after the command C0 55 02 01 00 1A the meter
  // sends every measurement as a frame C0 55 10 06 … with the distance as float32 LE in bytes 7–10.
  var LASER = {
    leica: { service: '3ab10100-f831-4395-b29d-570977d5bf94', chars: ['3ab10101-f831-4395-b29d-570977d5bf94', '3ab1010d-f831-4395-b29d-570977d5bf94'] },
    bosch: { service: '02a6c0d0-0451-4000-b000-fb3210111989', char: '02a6c0d1-0451-4000-b000-fb3210111989', sync: [0xC0, 0x55, 0x02, 0x01, 0x00, 0x1A] }
  };
  function dv(v) { return v instanceof DataView ? v : new DataView(v.buffer ? v.buffer : v, v.byteOffset || 0, v.byteLength); }
  function sane(m) { return isFinite(m) && m > 0.02 && m < 300 ? Math.round(m * 1000) / 1000 : null; }
  function parseLeica(v) { v = dv(v); return v.byteLength >= 4 ? sane(v.getFloat32(0, true)) : null; }
  function parseBosch(v) {
    v = dv(v);
    if (v.byteLength < 11 || v.getUint8(0) !== 0xC0 || v.getUint8(1) !== 0x55 || v.getUint8(2) !== 0x10 || v.getUint8(3) !== 0x06) return null;
    return sane(v.getFloat32(7, true));
  }
  // connect to a meter; onValue(metres) for each measurement; resolves with { name, stop() }
  function laserConnect(onValue, nav) {
    nav = nav || (typeof navigator !== 'undefined' ? navigator : null);
    if (!nav || !nav.bluetooth) return Promise.reject(new Error('Цей браузер не бачить Bluetooth. Працює Chrome на Android або на комп’ютері; на iPhone — ні.'));
    var dev;
    return nav.bluetooth.requestDevice({
      filters: [{ services: [LASER.leica.service] }, { services: [LASER.bosch.service] }, { namePrefix: 'DISTO' }, { namePrefix: 'GLM' }, { namePrefix: 'Bosch' }],
      optionalServices: [LASER.leica.service, LASER.bosch.service]
    }).then(function (d) { dev = d; return d.gatt.connect(); }).then(function (server) {
      return server.getPrimaryService(LASER.bosch.service).then(function (svc) {
        return svc.getCharacteristic(LASER.bosch.char).then(function (ch) {
          ch.addEventListener('characteristicvaluechanged', function (e) { var m = parseBosch(e.target.value); if (m) onValue(m); });
          return ch.startNotifications().then(function () { return ch.writeValue(new Uint8Array(LASER.bosch.sync)); });
        });
      }).catch(function () {
        return server.getPrimaryService(LASER.leica.service).then(function (svc) {
          return svc.getCharacteristics().then(function (list) {
            // DISTO sends only after the notifications of its characteristics are switched on
            return Promise.all(list.filter(function (ch) { return ch.properties && (ch.properties.notify || ch.properties.indicate); }).map(function (ch) {
              if (LASER.leica.chars.indexOf(String(ch.uuid).toLowerCase()) >= 0) ch.addEventListener('characteristicvaluechanged', function (e) { var m = parseLeica(e.target.value); if (m) onValue(m); });
              return ch.startNotifications().catch(function () {});
            }));
          });
        });
      });
    }).then(function () {
      return { name: dev.name || 'Далекомір', stop: function () { try { dev.gatt.disconnect(); } catch (e) {} } };
    });
  }

  root.VI_PLAN = {
    TOL: TOL, SIDES: SIDES, EXT: EXT, TEMPLATES: TEMPLATES, MAP: MAP, C: C,
    num: num, r2: r2, rects: rects, hasGeo: hasGeo, area: area, side: side, pieces: pieces, pt: pt, opsOf: opsOf, opsOn: opsOn, opOther: opOther, innerDoors: innerDoors,
    bbox: bbox, onLevel: onLevel, roomOverlap: roomOverlap, rectOverlap: rectOverlap, center: center, inRoom: inRoom, biggest: biggest,
    thetaOf: thetaOf, bOf: bOf, loss: loss, uSlab: uSlab, slabOf: slabOf, gndFloor: gndFloor, slopeOf: slopeOf, extOf: extOf, MATS: MATS, MATK: MATK, UN: UN, RS: RS, uLayers: uLayers, belowFloor: belowFloor, r1264: r1264, radPoints: radPoints, wetPoint: wetPoint, closestIn: closestIn, mdist: mdist, lpath: lpath, floorLoops: floorLoops, bandLine: bandLine, radSnap: radSnap, radFit: radFit,
    airLoss: airLoss, ventRole: ventRole, nOwn: nOwn,
    snapMove: snapMove, snapSize: snapSize, placeNext: placeNext, freeAt: freeAt, autoLayout: autoLayout, checks: checks, tags: tags,
    EQ: EQ, SRC: SRC, eqLab: eqLab, eqSym: eqSym, eqIcon: eqIcon,
    mapColor: mapColor, drawPlan: drawPlan, drawIso: drawIso, legendIcon: legendIcon, toDxf: toDxf, dxfText: dxfText, DXF_LAYERS: DXF_LAYERS,
    homography: homography, applyH: applyH, warp: warp, LASER: LASER, parseLeica: parseLeica, parseBosch: parseBosch, laserConnect: laserConnect
  };
})(typeof window !== 'undefined' ? window : this);
