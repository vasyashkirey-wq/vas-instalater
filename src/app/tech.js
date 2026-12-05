/* Váš Instalatér — technical calculations without a user interface (window.VI_TECH), tested in tests/tech.test.mjs:
   heat pump against the heat load (bivalence point, bin method), tariff D57d, gas pipes (TPG 704 01) and the rooms of gas
   appliances, a rainwater tank (ČVUT / SFŽP method for OPŽP), infiltration (ČSN 75 9010), cesspool / septic tank / small WWTP.
   Every number here is either from the norm or marked as an assumption in the comment next to it. */
(function () {
  'use strict';
  function num(v, d) { if (v === '' || v == null) return d; var n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // ---------- outdoor temperature over a year ----------
  // standard normal distribution (Abramowitz & Stegun 26.2.17, error < 7.5e-8)
  function phi(z) { return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI); }
  function Phi(z) {
    var t = 1 / (1 + 0.2316419 * Math.abs(z)), p = phi(z) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z >= 0 ? 1 - p : p;
  }
  function zOf(p) { var lo = -8, hi = 8; for (var i = 0; i < 80; i++) { var m = (lo + hi) / 2; if (Phi(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; }
  // Hourly temperatures as a normal distribution N(mu, sd), fitted to ČSN 38 3350: the heating season (days below the limit tl)
  // lasts d days and its mean temperature is tes. Two conditions — two unknowns. An approximation for the bin method only.
  function climateFit(tl, tes, d) {
    var p = clamp(num(d, 225) / 365, 0.05, 0.98), z = zOf(p), k = phi(z) / p;    // E[T | T < tl] = mu − sd·k
    var sd = (tl - tes) / (z + k), mu = tl - z * sd;
    return { mu: mu, sd: sd };
  }
  function hoursAt(cl, t) { return 8760 * (Phi((t + 0.5 - cl.mu) / cl.sd) - Phi((t - 0.5 - cl.mu) / cl.sd)); }
  function hoursBelow(cl, t) { return 8760 * Phi((t - cl.mu) / cl.sd); }

  // ---------- heat pump against the heat load ----------
  // pts: [[θe °C, kW], ...] — the heat pump's output from the producer's table at the flow temperature of the system
  function hpPower(pts, t, tOff) {
    if (!pts || !pts.length || t < tOff) return 0;
    var s = pts.slice().sort(function (a, b) { return a[0] - b[0]; });
    if (s.length === 1 || t >= s[s.length - 1][0]) return s[s.length - 1][1];   // above the last point — no extrapolation upwards
    var a = s[0], b = s[1];
    for (var i = 1; i < s.length; i++) { a = s[i - 1]; b = s[i]; if (t <= b[0]) break; }
    return Math.max(0, a[1] + (b[1] - a[1]) / (b[0] - a[0]) * (t - a[0]));
  }
  // load: heating grows linearly from 0 at θi to kw at the design temperature te; above the heating limit tl no heating;
  // hot water — its mean power all year round
  function loadAt(L, t) { return (t < L.tl ? L.kw * Math.max(0, (L.ti - t) / (L.ti - L.te)) : 0) + (L.dhw || 0); }
  // bivalence point and the share of the year's heat the heat pump gives (bin method, 1 K steps, simplified ČSN EN 15316-4-2)
  function bivalence(hp, L, cl) {
    var tOff = num(hp.tOff, -25), tb = null, i, t;
    for (i = 0; i <= 600; i++) {
      t = Math.round((L.tl - i / 10) * 10) / 10;
      if (t < -30) break;
      if (hpPower(hp.pts, t, tOff) < loadAt(L, t) - 1e-9) { tb = t; break; }
    }
    var q = 0, qhp = 0, qheat = 0;
    for (t = -35; t <= 38; t++) {
      var h = hoursAt(cl, t), need = loadAt(L, t), give = Math.min(need, hpPower(hp.pts, t, tOff));
      q += h * need; qhp += h * give; qheat += h * (need - (L.dhw || 0));
    }
    return { tb: tb, q: q, qhp: qhp, qel: q - qhp, qheat: qheat, share: q > 0 ? qhp / q : 1, hBelow: tb == null ? 0 : hoursBelow(cl, tb) };
  }

  // ---------- tariff D57d (ERÚ price decision for electricity distribution) ----------
  // The installed input of the electric heating appliances (the heat pump + its backup heater) must be at least 40 % of the power
  // of the main breaker. Power of the breaker: 3 × 230 V × A (or 230 V × A on one phase).
  function d57(o) {
    var amps = num(o.amps, 25), ph = num(o.phases, 3) === 1 ? 1 : 3;
    var pj = ph * 230 * amps / 1000, inst = num(o.hpEl, 0) + num(o.backup, 0) + num(o.other, 0), need = 0.4 * pj;
    // current of the heating appliances in a phase: compressor cos φ ≈ 0,95, heaters 1
    var cur = ph === 1 ? inst * 1000 / 230 : num(o.hpEl, 0) * 1000 / (Math.sqrt(3) * 400 * 0.95) + (num(o.backup, 0) + num(o.other, 0)) * 1000 / (Math.sqrt(3) * 400);
    return { pj: pj, inst: inst, need: need, ok: inst >= need - 1e-9, share: pj > 0 ? inst / pj : 0, amps: amps, phases: ph, cur: cur, curOk: cur <= 0.8 * amps };
  }

  // ---------- gas: domestic low pressure pipes (TPG 704 01) ----------
  // natural gas: relative density d = 0,5646, net calorific value ≈ 9,5 kWh/m³ (a conservative round value; tranzitní plyn 9,96)
  var GAS = { d: 0.5646, hi: 9.5 };
  // simultaneity: K1 = n^−0,5 cookers and instantaneous water heaters, K2 = n^−0,15 local heaters and storage water heaters,
  // K3 = n^−0,1 boilers (n — number of appliances of that group)
  var GAS_K = { k1: -0.5, k2: -0.15, k3: -0.1 };
  var GAS_LE = { el: 0.7, teeS: 0.5, teeB: 1.3, valve: 0.5 };     // equivalent lengths of fittings, m
  // inner diameters, mm: steel tube ČSN EN 10255 (medium), copper EN 1057, multilayer gas pipe PE-Xb/Al/PE
  var GAS_PIPES = {
    steel: { ua: 'Сталь (ČSN EN 10255)', cz: 'Ocelová trubka (ČSN EN 10255)', sizes: [['DN15 ½″', 16.1], ['DN20 ¾″', 21.7], ['DN25 1″', 27.3], ['DN32 5/4″', 36.0], ['DN40 6/4″', 41.9], ['DN50 2″', 53.1]] },
    cu: { ua: 'Мідь (EN 1057, тверда)', cz: 'Měděná trubka (EN 1057)', sizes: [['15×1', 13], ['18×1', 16], ['22×1', 20], ['28×1,5', 25], ['35×1,5', 32], ['42×1,5', 39], ['54×2', 50]] },
    multi: { ua: 'Металопластик для газу (PE-Xb/Al/PE)', cz: 'Vícevrstvá trubka pro plyn (PE-Xb/Al/PE)', sizes: [['16×2', 12], ['20×2', 16], ['26×3', 20], ['32×3', 26], ['40×3,5', 33], ['50×4', 42]] }
  };
  function gasFlow(kw) { return num(kw, 0) / GAS.hi; }
  function gasVr(apps) {
    var g = { k1: [0, 0], k2: [0, 0], k3: [0, 0] };
    (apps || []).forEach(function (a) { var k = GAS_K[a.g] != null ? a.g : 'k3'; g[k][0] += gasFlow(a.kw); g[k][1]++; });
    return Object.keys(g).reduce(function (s, k) { return s + (g[k][1] ? Math.pow(g[k][1], GAS_K[k]) * g[k][0] : 0); }, 0);
  }
  // pressure loss, Pa, of Vr m³/h through Le m of a pipe of the inner diameter D mm (TPG 704 01, low pressure up to 5 kPa)
  function gasLoss(Vr, Le, D) { return D > 0 ? 19.4 * Vr * Vr * Le * GAS.d / Math.pow(D / 10, 5) : Infinity; }
  function gasD(Vr, Le, dp) { return 10 * Math.pow(19.4 * Vr * Vr * Le * GAS.d / dp, 0.2); }
  function gasRise(H) { return 11.8 * H * (1 - GAS.d); }           // gas lighter than air: + pressure going up, Pa
  function gasLe(s) {
    var L = Math.max(0, num(s.len, 0));
    return L + GAS_LE.el * num(s.el, 0) + GAS_LE.teeS * num(s.teeS, 0) + GAS_LE.teeB * num(s.teeB, 0) + GAS_LE.valve * num(s.valve, 0);
  }
  // secs: [{ id, name, parent: '0' | id, len, el, teeS, teeB, valve, rise (m, + up), apps: [appliance id] }], apps: [{ id, g, kw }]
  // dp: allowed loss from the meter to the furthest appliance, Pa. Returns sizes, losses and the worst path.
  function gasSize(secs, apps, mat, dp) {
    var P = GAS_PIPES[mat] || GAS_PIPES.steel, byId = {}, kids = {}, appById = {};
    dp = num(dp, 100);
    (apps || []).forEach(function (a) { appById[a.id] = a; });
    secs.forEach(function (s) { byId[s.id] = s; (kids[s.parent] = kids[s.parent] || []).push(s); });
    var down = {};
    function fed(s, seen) {
      if (down[s.id]) return down[s.id];
      seen = seen || {}; if (seen[s.id]) return []; seen[s.id] = 1;
      var a = (s.apps || []).filter(function (id) { return appById[id]; });
      (kids[s.id] || []).forEach(function (c) { a = a.concat(fed(c, seen)); });
      return (down[s.id] = a);
    }
    function path(s) { var p = [], x = s, g = 0; while (x && g++ < 100) { p.unshift(x); x = byId[x.parent]; } return p; }
    var info = {};
    secs.forEach(function (s) { var a = fed(s); info[s.id] = { apps: a, Vr: gasVr(a.map(function (id) { return appById[id]; })), Le: gasLe(s), rise: num(s.rise, 0) }; });
    // the longest path (equivalent length) sets the allowed loss per metre
    var ends = secs.filter(function (s) { return (s.apps || []).length; }), leMax = 0;
    ends.forEach(function (s) { leMax = Math.max(leMax, path(s).reduce(function (t, x) { return t + info[x.id].Le; }, 0)); });
    var R = leMax > 0 ? dp / leMax : dp;
    secs.forEach(function (s) {
      var i = info[s.id], need = i.Vr > 0 ? gasD(i.Vr, 1, R) : 0, k = P.sizes.findIndex(function (z) { return z[1] >= need; });
      i.need = need; i.k = k < 0 ? P.sizes.length - 1 : k;
    });
    function evalAll() {
      secs.forEach(function (s) { var i = info[s.id], z = P.sizes[i.k]; i.sz = z; i.dp = i.Vr > 0 ? gasLoss(i.Vr, i.Le, z[1]) : 0; i.v = i.Vr / 3600 / (Math.PI * Math.pow(z[1] / 2000, 2)); });
      var worst = null;
      ends.forEach(function (s) {
        var p = path(s), loss = p.reduce(function (t, x) { return t + info[x.id].dp; }, 0), gain = p.reduce(function (t, x) { return t + gasRise(info[x.id].rise); }, 0);
        (s.apps || []).forEach(function (id) { if (!appById[id]) return; var tot = loss - gain; if (!worst || tot > worst.dp) worst = { app: id, dp: tot, loss: loss, gain: gain, path: p.map(function (x) { return x.id; }) }; });
      });
      return worst;
    }
    var worst = evalAll(), guard = 0;
    // over the allowed loss: the section with the biggest loss on the worst path gets one size bigger
    while (worst && worst.dp > dp + 1e-6 && guard++ < 40) {
      var big = null;
      worst.path.forEach(function (id) { var i = info[id]; if (i.k < P.sizes.length - 1 && (!big || i.dp > info[big].dp)) big = id; });
      if (!big) break;
      info[big].k++;
      worst = evalAll();
    }
    return { info: info, worst: worst, R: R, leMax: leMax, dp: dp, ok: !worst || worst.dp <= dp + 1e-6, mat: P };
  }
  // the room of an appliance (TPG 704 01): A — without a flue (cooker), B — flue with the air from the room, C — closed (turbo)
  // room: 'kitchen' | 'bath' | 'wc' | 'bed' | 'living' | 'tech' | 'other'
  function gasRoom(a) {
    var out = [], kw = num(a.kw, 0), vol = num(a.vol, 0), h = num(a.h, 2.6), t = a.type || 'C';
    if (t === 'A') {
      if (a.room === 'bath' || a.room === 'wc' || a.room === 'bed') out.push(['bad', 'a_room']);
      if (h < 2.3) out.push(['bad', 'a_h']);
    } else if (t === 'B') {
      if (a.room === 'bed' || a.room === 'bath' || a.room === 'wc') out.push(['warn', 'b_room']);
      if (vol < kw * 1) out.push(['bad', 'b_vol', Math.max(0.02, 0.001 * kw)]);
      if (kw > 7 && !a.safety && vol < 2 * kw) out.push(['bad', 'b_safety']);
    }
    if (t !== 'A') out.push(['info', 'flue']);
    return out;
  }

  // ---------- rainwater ----------
  // mean yearly rainfall by region, mm, as given in the method of the OPŽP / SFŽP for rainwater tanks
  var RAIN_REG = [['Praha', 583], ['Středočeský', 583], ['Jihočeský', 693], ['Plzeňský', 686], ['Karlovarský', 728], ['Ústecký', 642], ['Liberecký', 849],
    ['Královéhradecký', 732], ['Pardubický', 702], ['Vysočina', 675], ['Jihomoravský', 561], ['Olomoucký', 718], ['Zlínský', 771], ['Moravskoslezský', 811]];
  // runoff coefficients ψ
  var RAIN_SURF = [['metal', 'Скатний дах: метал, скло', 'Šikmá střecha – plech, sklo', 0.95], ['tile', 'Скатний дах: черепиця, бітум', 'Šikmá střecha – tašky, asfalt', 0.9],
    ['gravel', 'Плаский дах з гравієм', 'Plochá střecha s kačírkem', 0.65], ['green', 'Зелений дах (екстенсивний)', 'Zelená střecha extenzivní', 0.5],
    ['paved', 'Асфальт, бетон', 'Asfalt, beton', 0.9], ['paving', 'Бруківка з замкненими швами', 'Dlažba se zalitými spárami', 0.75], ['grav2', 'Ущільнений гравій', 'Zhutněný štěrk', 0.6]];
  var RAIN_USE = { wc: 25, wash: 15, clean: 2 };   // l per person and day (WC flushing, washing machine, cleaning)
  var TANKS = [2, 3, 4, 5, 6.5, 8, 10, 12, 15, 20];
  // VA = min(inflow, demand) · R / 365 (R — days of reserve, 28 days, or 21), inflow = ha · A · ψ · η (η = 0,9 — filter)
  function rainTank(o) {
    var inflow = num(o.ha, 600) / 1000 * (o.surf || []).reduce(function (s, x) { return s + num(x.a, 0) * num(x.psi, 0.9); }, 0) * 0.9;
    var n = num(o.people, 4), perDay = o.perDay != null ? num(o.perDay, 0) : (o.wc !== false ? RAIN_USE.wc : 0) + (o.wash ? RAIN_USE.wash : 0) + (o.clean ? RAIN_USE.clean : 0);
    var demand = n * perDay * 365 / 1000 + num(o.garden, 0);
    var R = num(o.R, 28), V = Math.min(inflow, demand) * R / 365;
    return { inflow: inflow, demand: demand, V: V, tank: TANKS.find(function (x) { return x >= V - 1e-9; }) || null, perDay: perDay, cover: demand > 0 ? Math.min(1, inflow / demand) : 0 };
  }
  // design rain hd (mm) for the duration (min) at periodicity p = 0,2 and 0,1 — station Praha-Hostivař (Trupl, as quoted in design aids)
  var RAIN_T = [5, 10, 15, 20, 30, 40, 60, 120, 240, 360, 480, 600, 720, 1080, 1440, 2880, 4320];
  var RAIN_HD = {
    '0.2': [11.3, 16.5, 19.5, 21.1, 23.2, 24.7, 26.9, 30.6, 36.6, 42.5, 43.2, 43.8, 44.5, 46.4, 46.9, 58.9, 62.5],
    '0.1': [13.1, 19.5, 23.2, 25.3, 28.1, 30.2, 33.1, 37.9, 45.7, 52.0, 52.8, 53.7, 54.6, 57.2, 58.1, 73.5, 78.9]
  };
  // retention volume of an infiltration device, m³ (ČSN 75 9010): Vvz = max over durations of hd·(Ared + Avz) − (1/f)·kv·Avsak·tc;
  // f = 2 (safety against clogging), Avsak — the infiltration area (bottom), tc in s
  function vvz(ared, kv, avsak, rain, avz) {
    var best = { V: 0, t: rain[0][0] };
    rain.forEach(function (r) { var V = r[1] / 1000 * (ared + (avz || 0)) - 0.5 * kv * avsak * r[0] * 60; if (V > best.V) best = { V: V, t: r[0] }; });
    return best;
  }
  function rainTable(p) { var hd = RAIN_HD[String(p)] || RAIN_HD['0.2']; return RAIN_T.map(function (t, i) { return [t, hd[i]]; }); }
  // the footprint of a trench / block soakaway of the depth h and the voids m that holds Vvz; emptying time ≤ 72 h
  function soakaway(o) {
    var ared = num(o.ared, 0), kv = num(o.kv, 1e-5), h = Math.max(0.2, num(o.h, 1)), m = clamp(num(o.m, 0.3), 0.1, 1), rain = o.rain || rainTable(o.p || 0.2);
    if (!(ared > 0) || !(kv > 0)) return null;
    var lo = 0.01, hi = 5000;
    for (var i = 0; i < 100; i++) { var A = (lo + hi) / 2; if (vvz(ared, kv, A, rain).V > A * h * m) lo = A; else hi = A; }
    var a = hi, v = vvz(ared, kv, a, rain), tpr = v.V / (0.5 * kv * a) / 3600, wider = false;
    // the soil takes the water slowly: a larger bottom, so that the device is empty within 72 h
    if (tpr > 72) {
      lo = a; hi = 20000; wider = true;
      for (i = 0; i < 100; i++) { A = (lo + hi) / 2; var w = vvz(ared, kv, A, rain); if (w.V / (0.5 * kv * A) / 3600 > 72) lo = A; else hi = A; }
      a = hi; v = vvz(ared, kv, a, rain); tpr = v.V / (0.5 * kv * a) / 3600;
    }
    return { A: a, V: v.V, t: v.t, gross: a * h, h: h, m: m, tpr: tpr, ok: tpr <= 72 + 1e-6 && a < 19999, wider: wider, ared: ared, kv: kv };
  }

  // ---------- waste water without a sewer ----------
  // 1 EO = 150 l and 60 g BSK5 a day. Family house: at least 2 persons (up to 40 m²), otherwise at least 4 persons.
  function wasteWater(o) {
    var n = Math.max(1, Math.round(num(o.people, 4))), area = num(o.area, 0);
    var nMin = area > 0 ? (area <= 40 ? 2 : 4) : 1, N = Math.max(n, nMin), q = 0.15;
    return {
      n: n, N: N, nMin: nMin, q: q, bsk: N * 60,
      cess: N * q * 14,                          // žumpa ČSN 75 6081: V = n·q·t, t = 14 days
      cessDays: function (V, real) { return V / (N * (real || 0.1)); },
      septic: 1.5 * N * q * 3,                   // septik ČSN 75 6402: V = a·n·q·t, a = 1,5, t = 3 days
      wwtp: [4, 5, 6, 8, 10, 12, 15, 20].find(function (x) { return x >= N; }) || null   // domestic WWTP ČSN EN 12566-3, size in EO
    };
  }

  window.VI_TECH = {
    Phi: Phi, climateFit: climateFit, hoursAt: hoursAt, hoursBelow: hoursBelow, hpPower: hpPower, loadAt: loadAt, bivalence: bivalence, d57: d57,
    GAS: GAS, GAS_K: GAS_K, GAS_LE: GAS_LE, GAS_PIPES: GAS_PIPES, gasFlow: gasFlow, gasVr: gasVr, gasLoss: gasLoss, gasD: gasD, gasRise: gasRise, gasLe: gasLe, gasSize: gasSize, gasRoom: gasRoom,
    RAIN_REG: RAIN_REG, RAIN_SURF: RAIN_SURF, RAIN_USE: RAIN_USE, TANKS: TANKS, rainTank: rainTank, RAIN_T: RAIN_T, RAIN_HD: RAIN_HD, rainTable: rainTable, vvz: vvz, soakaway: soakaway,
    wasteWater: wasteWater
  };
})();
