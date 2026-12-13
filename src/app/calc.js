/* Váš Instalatér — розрахунок: водопровід, опалення, бойлер.
   Вода: ČSN 75 5455 (jmenovité výtoky QA, Z1) — QD = √(Σ QA²·n) для житла; макс. швидкість ≤ 2 м/с (ČSN EN 806-3).
   Опалення: орієнтовні тепловтрати (Вт/м²) → потужність радіаторів (EN 442, n = 1,3) → витрата → діаметр за швидкістю.
   Бойлер: ČSN 06 0320 — 40–50 л теплої води 55 °C на людину за добу (РД), дози: душ 25 л, ванна 80 л.
   Втрати тиску: Darcy-Weisbach + Swamee-Jain, місцеві опори +30 %. */
(function () {
  'use strict';
  var VI = window.VI;
  var esc = VI.esc, icon = VI.icon, fld = VI.fld;
  // the worker reads the app in Czech: drawings use their Czech labels (the same as in the client's document)
  var UI_CZ = !!(window.VI_I18N && window.VI_I18N.lang === 'cs');
  // names the program makes up itself (examples, templates, a new room or section) — in the worker's language
  function L10(s) { return UI_CZ ? window.VI_I18N.t(s) : s; }
  function RN(s) { return UI_CZ ? roomCz(s) : s; }   // a room: «Ванна» → «Koupelna», «Дитяча 2» → «Dětský pokoj 2»

  // ---------- data ----------
  // od × wall (mm); roughness ε in mm
  var MAT = {
    ppr20: { ua: 'PPR PN20 (холодна + гаряча)', cz: 'PPR PN20', sh: 'PPR PN20', eps: 0.007, bar: 4, plate: 20, sizes: [[16, 2.7], [20, 3.4], [25, 4.2], [32, 5.4], [40, 6.7], [50, 8.3], [63, 10.5]] },
    ppr16: { ua: 'PPR PN16 (лише холодна)', cz: 'PPR PN16', sh: 'PPR PN16', eps: 0.007, bar: 4, plate: 20, coldOnly: true, sizes: [[20, 2.8], [25, 3.5], [32, 4.4], [40, 5.5], [50, 6.9], [63, 8.6]] },
    pprf: { ua: 'PPR Stabi / Faser (опалення, гаряча)', cz: 'PPR Stabi', sh: 'PPR Stabi', eps: 0.007, bar: 4, plate: 20, sizes: [[20, 2.8], [25, 3.5], [32, 4.4], [40, 5.5], [50, 6.9]] },
    multi: { ua: 'Металопластик PE-X/Al/PE', cz: 'Vícevrstvá trubka PE-X/Al/PE', sh: 'металопластик PE-X/Al/PE', eps: 0.007, plate: 16, sizes: [[16, 2], [20, 2], [26, 3], [32, 3], [40, 3.5], [50, 4]] },
    pex: { ua: 'PE-X', cz: 'PE-X', sh: 'PE-X', eps: 0.007, plate: 16, sizes: [[16, 2.2], [20, 2.8], [25, 3.5], [32, 4.4]] },
    cu: { ua: 'Мідь', cz: 'Měď', sh: 'мідь', eps: 0.0015, bar: 5, plate: 15, sizes: [[12, 1], [15, 1], [18, 1], [22, 1], [28, 1], [35, 1.5], [42, 1.5], [54, 2]] },
    nerez: { ua: 'Нержавійка (прес)', cz: 'Nerez lisovací', sh: 'нержавійка (прес)', eps: 0.0015, bar: 6, plate: 15, sizes: [[15, 1], [18, 1], [22, 1.2], [28, 1.2], [35, 1.5], [42, 1.5], [54, 1.5]] },
    ocel: { ua: 'Сталь оцинкована', cz: 'Ocel pozinkovaná', sh: 'сталь оцинкована', eps: 0.15, bar: 6, plate: 21.3, sizes: [[21.3, 2.65, '½″ DN15'], [26.9, 2.65, '¾″ DN20'], [33.7, 3.25, '1″ DN25'], [42.4, 3.25, '5/4″ DN32'], [48.3, 3.25, '6/4″ DN40'], [60.3, 3.65, '2″ DN50']] }
  };
  function dimName(m, sz) {
    if (sz[2]) return sz[2];
    var s = String(sz[1]).replace('.', ',');
    return sz[0] + '×' + s;
  }
  function dShort(m, sz) { return sz[2] ? sz[2].split(' ')[0] : String(sz[0]); }

  // ČSN 75 5455 tab. 1 (po změně Z1): QA l/s, pmin kPa; hot = má teplou vodu
  var FX = [
    { k: 'umyv', ua: 'Умивальник', qa: 0.1, hot: true, pmin: 100, valves: [['Кутовий вентиль ½″×⅜″', 'Rohový ventil ½″×⅜″', 2]] },
    { k: 'wc', ua: 'Унітаз (бачок)', qa: 0.1, hot: false, pmin: 50, valves: [['Кутовий вентиль ½″×⅜″', 'Rohový ventil ½″×⅜″', 1]] },
    { k: 'bidet', ua: 'Біде', qa: 0.1, hot: true, pmin: 100, valves: [['Кутовий вентиль ½″×⅜″', 'Rohový ventil ½″×⅜″', 2]] },
    { k: 'sprcha', ua: 'Душ', qa: 0.2, hot: true, pmin: 100, valves: [] },
    { k: 'vana', ua: 'Ванна', qa: 0.4, hot: true, pmin: 100, valves: [] },
    { k: 'drez', ua: 'Кухонна мийка', qa: 0.2, hot: true, pmin: 100, valves: [['Кутовий вентиль ½″×⅜″', 'Rohový ventil ½″×⅜″', 2]] },
    { k: 'mycka', ua: 'Посудомийка', qa: 0.2, hot: false, pmin: 100, valves: [['Кутовий вентиль ½″×¾″', 'Rohový ventil ½″×¾″', 1]] },
    { k: 'pracka', ua: 'Пральна машина', qa: 0.2, hot: false, pmin: 100, valves: [['Вентиль для пральки ½″×¾″', 'Pračkový ventil ½″×¾″', 1]] },
    { k: 'vylevka', ua: 'Технічна мийка (výlevka)', qa: 0.2, hot: true, pmin: 100, valves: [] },
    { k: 'zahrada', ua: 'Кран у саду / гаражі', qa: 0.3, hot: false, pmin: 100, valves: [['Незамерзаючий вуличний кран', 'Nezámrzný venkovní ventil', 1]] },
    { k: 'pisoar', ua: 'Пісуар (напірний змив)', qa: 0.3, hot: false, pmin: 100, valves: [] }
  ];
  var FXK = {}; FX.forEach(function (f) { FXK[f.k] = f; });

  var BUILD = [
    { k: 'pas', ua: 'Пасивний / нізькоенергетичний', w: 30 },
    { k: 'new', ua: 'Новобудова, утеплена', w: 50 },
    { k: 'ins', ua: 'Старший будинок, утеплений', w: 70 },
    { k: 'old', ua: 'Неутеплений (цегла, панель)', w: 100 },
    { k: 'vold', ua: 'Старий, тонкі стіни / великі вікна', w: 130 }
  ];
  var RMAX = 150;  // Pa/m — usual limit for heating pipes (quiet, small pump)
  var T_OUT = -12; // Praha: the reference of the typical W/m² (BUILD); ČSN EN 12831 national annex
  // the object's town: θe for heat loss (ČSN EN 12831-1 NA / ČSN 73 0540-3) and the heating season (ČSN 38 3350)
  function cityOf() { var n = S.heat.city || (S.cost && S.cost.city) || 'Praha'; return CLIMATE.find(function (x) { return x[0] === n; }) || CLIMATE[0]; }
  function tOut() { return cityOf()[1]; }
  var BOILERS = [50, 80, 100, 120, 125, 150, 160, 200, 250, 300, 400, 500];

  // ---------- physics ----------
  function nu(t) { return 1.792e-6 / (1 + 0.0337 * t + 0.000221 * t * t); }
  function rho(t) { return 1000 - 0.0178 * Math.pow(Math.abs(t - 4), 1.7); }
  function idOf(sz) { return sz[0] - 2 * sz[1]; }
  function vel(qls, idmm) { var d = idmm / 1000; return qls / 1000 / (Math.PI * d * d / 4); }
  function rPerM(qls, idmm, t, eps) {   // Pa/m
    if (qls <= 0) return 0;
    var d = idmm / 1000, v = vel(qls, idmm), re = v * d / nu(t);
    var lam = re < 2300 ? 64 / re : 0.25 / Math.pow(Math.log10(eps / 1000 / (3.7 * d) + 5.74 / Math.pow(re, 0.9)), 2);
    return lam / d * rho(t) * v * v / 2;
  }
  // smallest pipe with speed ≤ vmax (and, for heating, friction ≤ rmax Pa/m)
  function pick(m, qls, vmax, minOd, rmax, t) {
    var list = m.sizes.filter(function (s) { return !minOd || s[0] >= minOd; });
    for (var i = 0; i < list.length; i++) {
      if (vel(qls, idOf(list[i])) > vmax) continue;
      if (rmax && rPerM(qls, idOf(list[i]), t, m.eps) > rmax) continue;
      return { sz: list[i], ok: true };
    }
    return { sz: list[list.length - 1], ok: false };
  }
  function qd(counts, hotOnly) {     // ČSN 75 5455, obytné budovy
    var s = 0;
    Object.keys(counts).forEach(function (k) { var f = FXK[k]; if (f && (!hotOnly || f.hot)) s += f.qa * f.qa * counts[k]; });
    return Math.sqrt(s);
  }
  function r2(x) { return Math.round(x * 100) / 100; }
  function r1(x) { return Math.round(x * 10) / 10; }
  // for people: Czech/Ukrainian decimal comma (3,5 kW); r1 / r2 stay numbers for calculations
  function d1(x) { return String(r1(x)).replace('.', ','); }
  function d2(x) { return String(r2(x)).replace('.', ','); }
  function num(v, d) { var n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : d; }

  // ---------- state ----------
  var KEY = 'vi-calc-v1';
  function blank() {
    return {
      mode: 'water',
      water: { input: 'simple', mat: 'ppr20', vmax: 2, p: 3, simple: { fx: { umyv: 1, wc: 1, sprcha: 1, drez: 1, pracka: 1 }, main: 10, branch: 2.5 }, sections: [] },
      heat: { input: 'simple', mat: 'multi', tf: 70, tr: 55, vmax: 0.5, build: 'new', rooms: [], main: 10, branch: 3, sections: [] },
      boiler: { people: 4, vana: true, heat: 'night' },
      sewer: { k: 0.5, fx: { umyv: 1, wc75: 1, vana: 1, drez: 1, pracka: 1 }, conn: 1.5, stack: 3, main: 8, slope: 2, roof: 0, roofVent: true },
      floor: { pipe: 'pexa17', manifold: 3, tf: 35, tr: 30, feed: 5 },
      tools: { tab: 'exp', exp: { vo: '', tmax: 80, h: 5, pmax: 2.5, bojler: 200, pin: 3, psv: 6 }, dil: { mat: 'ppr20', len: 10, dt: 50, od: 25 }, iso: { mat: 'ppr20', od: 20, lambda: 0.04 }, flow: { mat: 'ppr20', od: 20, q: 0.3, unit: 'ls', t: 10, len: 10 }, circ: { len: '', iso: 'std', t: 55, dt: 5 }, press: { p: '', hTop: '', hLow: '', psv: 6 }, tc: { loss: '', te: -12, w: '', mode: 'mono' }, gas: { mat: 'steel', dp: 100, main: { len: 6, el: 3, rise: 0 }, apps: [] }, rain: { reg: 'Praha', surf: [{ k: 'tile', a: '' }], people: '', wc: true, wash: false, clean: false, garden: '', R: 28, soil: 'silt', kv: '', dev: 'crate', h: 1, p: 0.2 }, cov: { people: '', area: '', kind: 'wwtp' } }
    };
  }
  var S;
  try { S = JSON.parse(localStorage.getItem(KEY)) || blank(); } catch (e) { S = blank(); }
  (function () { var b = blank(); Object.keys(b).forEach(function (k) { if (S[k] == null) S[k] = b[k]; }); if (!S.tools.exp) S.tools = b.tools; ['circ', 'press', 'tc', 'gas', 'rain', 'cov'].forEach(function (k) { if (!S.tools[k]) S.tools[k] = b.tools[k]; }); })();
  function store() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
  function save() { store(); touched(); }   // + saved to the database a few seconds later (projects, below)
  var uid = function () { return Math.random().toString(36).slice(2, 8); };

  // ---------- material list ----------
  function Bag() { this.items = {}; }
  Bag.prototype.add = function (ua, cz, unit, qty, group) {
    if (!qty) return;
    var k = ua + '|' + unit;
    if (!this.items[k]) this.items[k] = { name: ua, name_cz: cz, unit: unit, qty: 0, group: group || 'fit' };
    this.items[k].qty += qty;
  };
  Bag.prototype.list = function () {
    var order = { pipe: 0, fit: 1, valve: 2, rad: 3, unit: 4, other: 5 };
    return Object.keys(this.items).map(function (k) { return this.items[k]; }, this).sort(function (a, b) { return order[a.group] - order[b.group] || a.name.localeCompare(b.name); });
  };
  function addPipe(bag, m, sz, meters, hot) {
    var dn = dimName(m, sz);
    bag.add('Труба ' + m.sh + ' ' + dn, (m.k === 'multi' ? '' : 'Trubka ') + m.cz + ' ' + dn, 'м', meters, 'pipe');
    bag.add('Кріплення для труби ' + dShort(m, sz), 'Příchytka ' + dShort(m, sz), 'шт', Math.ceil(meters / clampStep(m, sz)), 'other');
    if (hot) bag.add('Ізоляція для труби ' + dShort(m, sz), 'Izolace návleková ' + dShort(m, sz), 'м', meters, 'other');
  }
  // the largest spacing of pipe clamps, horizontal run, m (producers' tables: PPR, multilayer, Cu EN 1057, steel)
  function clampStep(m, sz) {
    var d = sz[0], k = m.k;
    if (k === 'ppr20' || k === 'ppr16') return d <= 25 ? 0.6 : d <= 40 ? 0.8 : 1.0;
    if (k === 'pprf') return d <= 25 ? 0.9 : 1.2;
    if (k === 'multi') return d <= 20 ? 1.0 : d <= 26 ? 1.5 : 2.0;
    if (k === 'pex') return 0.6;
    if (k === 'cu' || k === 'nerez') return d <= 15 ? 1.25 : d <= 22 ? 1.5 : d <= 28 ? 1.8 : 2.4;
    if (k === 'ocel') return d <= 26.9 ? 2.0 : 2.5;
    return 0.8;
  }
  function fit(bag, m, what, sz, qty) {
    var d = dShort(m, sz);
    var names = { elbow: ['Коліно 90° ', 'Koleno 90° '], tee: ['Трійник ', 'T-kus '], valve: ['Кульовий кран ', 'Kulový ventil '] };
    bag.add(names[what][0] + m.sh + ' ' + d, names[what][1] + m.cz + ' ' + d, 'шт', qty, what === 'valve' ? 'valve' : 'fit');
  }
  function reducer(bag, m, big, small, qty) {
    var a = dShort(m, big), b = dShort(m, small);
    bag.add('Перехід (редукція) ' + m.sh + ' ' + a + '→' + b, 'Redukce ' + m.cz + ' ' + a + '/' + b, 'шт', qty, 'fit');
  }
  function plate(bag, m, qty) {
    var p = m.k === 'ocel' ? '½″' : m.plate + '×½″';
    bag.add('Водорозетка ' + m.sh + ' ' + p, 'Nástěnka ' + m.cz + ' ' + p, 'шт', qty, 'fit');
  }
  Object.keys(MAT).forEach(function (k) { MAT[k].k = k; });
  function plateSize(m) { return m.sizes.find(function (s) { return s[0] >= m.plate; }) || m.sizes[0]; }

  // ======================================================================
  // WATER
  // ======================================================================
  function waterMats() {
    var m = MAT[S.water.mat] || MAT.ppr20;
    return { cold: m, hot: m.coldOnly ? MAT.ppr20 : m };
  }

  function calcWaterSimple() {
    var W = S.water, M = waterMats(), vmax = num(W.vmax, 2), bag = new Bag();
    var fx = W.simple.fx, L = num(W.simple.main, 10), b = num(W.simple.branch, 2.5);
    var nCold = 0, nHot = 0;
    Object.keys(fx).forEach(function (k) { if (fx[k] > 0 && FXK[k]) { nCold += fx[k]; if (FXK[k].hot) nHot += fx[k]; } });
    var qC = qd(fx), qH = qd(fx, true);
    var res = { qC: qC, qH: qH, rows: [], warn: [] };
    if (!nCold) return res;
    var mainC = pick(M.cold, qC, vmax), mainH = nHot ? pick(M.hot, qH, vmax) : null;
    res.mainC = mainC; res.mainH = mainH;
    if (!mainC.ok || (mainH && !mainH.ok)) res.warn.push('Навіть найбільша труба не вкладається у швидкість — перевірте дані.');
    var plateC = plateSize(M.cold), plateH = plateSize(M.hot);
    addPipe(bag, M.cold, mainC.sz, L * 1.1);
    if (mainH) addPipe(bag, M.hot, mainH.sz, L * 1.1, true);
    fit(bag, M.cold, 'valve', mainC.sz, 1); if (mainH) fit(bag, M.hot, 'valve', mainH.sz, 1);
    fit(bag, M.cold, 'elbow', mainC.sz, 4); if (mainH) fit(bag, M.hot, 'elbow', mainH.sz, 4);
    fit(bag, M.cold, 'tee', mainC.sz, Math.max(0, nCold - 1)); if (mainH) fit(bag, M.hot, 'tee', mainH.sz, Math.max(0, nHot - 1));
    var worst = 0;
    Object.keys(fx).forEach(function (k) {
      var n = fx[k], f = FXK[k];
      if (!(n > 0) || !f) return;
      var brC = pick(M.cold, f.qa, vmax, M.cold.plate), brH = f.hot ? pick(M.hot, f.qa, vmax, M.hot.plate) : null;
      res.rows.push({ name: f.ua, n: n, qa: f.qa, c: brC.sz, h: brH && brH.sz, vC: vel(f.qa, idOf(brC.sz)) });
      addPipe(bag, M.cold, brC.sz, n * b * 1.1);
      fit(bag, M.cold, 'elbow', brC.sz, 2 * n);
      if (brC.sz[0] < mainC.sz[0]) reducer(bag, M.cold, mainC.sz, brC.sz, n);
      if (brH) {
        addPipe(bag, M.hot, brH.sz, n * b * 1.1, true);
        fit(bag, M.hot, 'elbow', brH.sz, 2 * n);
        if (brH.sz[0] < mainH.sz[0]) reducer(bag, M.hot, mainH.sz, brH.sz, n);
      }
      if (brC.sz[0] > plateC[0]) reducer(bag, M.cold, brC.sz, plateC, n);
      plate(bag, M.cold, n * (f.hot ? 2 : 1));
      f.valves.forEach(function (v) { bag.add(v[0], v[1], 'шт', v[2] * n, 'valve'); });
      var loss = (rPerM(qC, idOf(mainC.sz), 10, M.cold.eps) * L + rPerM(f.qa, idOf(brC.sz), 10, M.cold.eps) * b) * 1.3 / 1000 + f.pmin;
      if (loss > worst) { worst = loss; res.worstFx = f.ua; }
    });
    res.need = worst; res.avail = num(W.p, 3) * 100;
    res.vMainC = vel(qC, idOf(mainC.sz)); res.vMainH = mainH ? vel(qH, idOf(mainH.sz)) : 0;
    res.bag = bag;
    return res;
  }

  // Колекторна (променева) розводка: лічильник → колектор → окрема труба до кожного приладу, без трійників
  // довжина труби від котла / лічильника до колектора на поверсі g (в один бік)
  function mfGroupsHtml(kind, r) {
    var X = kind === 'heat' ? S.heat : S.water, gs = r.groups || [];
    var m = MAT[S.heat.mat] || MAT.multi, M = waterMats();
    if (!gs.length) return '<p class="hint">Колектори з’являться, коли будуть ' + (kind === 'heat' ? 'радіатори' : 'лінії') + '.</p>';
    return '<section class="section"><span class="label">Колектори по поверхах</span><div class="list">' + gs.map(function (g) {
      var name = g.g === 'all' ? 'Колектор' : 'Колектор — ' + levelShort(num(g.g, 0));
      var chips = kind === 'heat' ? chipD(m, g.main.sz, true) : chipD(M.cold, g.c.sz) + (g.h ? chipD(M.hot, g.h.sz, true) : '');
      var info = kind === 'heat' ? g.outs + ' вих. · ' + Math.round(g.w) + ' Вт · ' + Math.round(g.q * 3600) + ' л/год' : g.nC + ' вих. холодної' + (g.nH ? ', ' + g.nH + ' гарячої' : '') + ' · ' + d2(g.qC) + ' л/с';
      return '<div class="li" style="flex-wrap:wrap;gap:6px"><span class="grow" style="min-width:55%"><span class="t">' + esc(name) + '</span><span class="s">' + info + '</span></span>' +
        '<label class="small" style="display:flex;align-items:center;gap:6px">труба від ' + (kind === 'heat' ? 'котла' : 'лічильника') + '<input data-bind="' + kind + '.mfFeed.' + g.g + '" value="' + g.L + '" inputmode="decimal" aria-label="Довжина труби до колектора, м" style="width:64px;min-height:40px"> м</label>' +
        '<span class="chips" style="width:100%">' + chips + '</span></div>';
    }).join('') + '</div><span class="hint">Кожен колектор має свою трубу від ' + (kind === 'heat' ? 'котла (подача + зворот)' : 'лічильника (холодна + гаряча)') + '. Довжину за замовчуванням рахую з висоти поверху + 2 м.</span></section>';
  }
  function mfFeedLen(X, g, def) {
    if (X.mfFeed && X.mfFeed[g] != null && X.mfFeed[g] !== '') return num(X.mfFeed[g], def);
    var p = S.plan || {}, src = num(p.src, 0);
    return Math.round((Math.abs(num(g, 0) - src) * num(p.h, 2.9) + 2) * 10) / 10;
  }
  function calcWaterManifold() {
    var W = S.water, M = waterMats(), vmax = num(W.vmax, 2), bag = new Bag(), lines = W.lines || [];
    var res = { rows: [], warn: [], bag: bag, groups: [] };
    var cnt = {};
    lines.forEach(function (l) { if (FXK[l.fx]) cnt[l.fx] = (cnt[l.fx] || 0) + 1; });
    var qC = qd(cnt), qH = qd(cnt, true);
    res.qC = qC; res.qH = qH;
    var good = lines.filter(function (l) { return FXK[l.fx]; });
    if (!good.length) return res;
    var L = num(W.mfMain, 5), per = !!W.mfPer;
    var mC = pick(M.cold, qC, vmax), mH = qH > 0 ? pick(M.hot, qH, vmax) : null;
    res.mainC = mC; res.mainH = mH; res.per = per;
    res.vMainC = vel(qC, idOf(mC.sz)); res.vMainH = mH ? vel(qH, idOf(mH.sz)) : 0;
    var nC = good.length, nH = good.filter(function (l) { return FXK[l.fx].hot; }).length;
    res.nC = nC; res.nH = nH;
    var kw = model('kolWater');
    var plateC = plateSize(M.cold), plateH = plateSize(M.hot), worst = 0;
    var groups = {};
    good.forEach(function (l) { var g = per ? String(l.mg != null ? l.mg : l.lv != null ? l.lv : 0) : 'all'; (groups[g] = groups[g] || []).push(l); });
    Object.keys(groups).sort().forEach(function (g) {
      var gl = groups[g], gc = {};
      gl.forEach(function (l) { gc[l.fx] = (gc[l.fx] || 0) + 1; });
      var gqC = per ? qd(gc) : qC, gqH = per ? qd(gc, true) : qH, Lg = per ? mfFeedLen(W, g, L) : L;
      var gC = per ? pick(M.cold, gqC, vmax) : mC, gH = gqH > 0 ? (per ? pick(M.hot, gqH, vmax) : mH) : null;
      addPipe(bag, M.cold, gC.sz, Lg * 1.1); fit(bag, M.cold, 'elbow', gC.sz, 3); fit(bag, M.cold, 'valve', gC.sz, 1);
      // the hot water feed: from the tank when it stands elsewhere on the plan
      var LgH = W.mfHot && W.mfHot[g] != null && W.mfHot[g] !== '' ? num(W.mfHot[g], Lg) : Lg;
      if (gH) { addPipe(bag, M.hot, gH.sz, LgH * 1.1, true); fit(bag, M.hot, 'elbow', gH.sz, 3); fit(bag, M.hot, 'valve', gH.sz, 1); }
      var gnC = gl.length, gnH = gl.filter(function (l) { return FXK[l.fx].hot; }).length;
      if (kw && !per) bag.add('Колектор ' + kw.name + ' (холодна)', 'Rozdělovač ' + kw.name + ' (studená)', 'шт', 1, 'valve');
      else bag.add('Колектор холодної води на ' + gnC + ' вих. (з кранами)', 'Rozdělovač studené vody ' + gnC + ' vývodů (s ventily)', 'шт', 1, 'valve');
      if (gnH) bag.add('Колектор гарячої води на ' + gnH + ' вих. (з кранами)', 'Rozdělovač teplé vody ' + gnH + ' vývodů (s ventily)', 'шт', 1, 'valve');
      bag.add('Шафа для колекторів', 'Skříň rozdělovače', 'шт', 1, 'other');
      var lossC = rPerM(gqC, idOf(gC.sz), 10, M.cold.eps) * Lg * 1.3 / 1000;
      var lossH = gH ? rPerM(gqH, idOf(gH.sz), 55, M.hot.eps) * LgH * 1.3 / 1000 : 0;
      var rise = per ? (num(g, 0) - num((S.plan || {}).src, 0)) * num((S.plan || {}).h, 2.9) : 0;
      gl.forEach(function (l) {
        var f = FXK[l.fx], len = num(l.len, 5);
        var c = pick(M.cold, f.qa, vmax, M.cold.plate), h = f.hot ? pick(M.hot, f.qa, vmax, M.hot.plate) : null;
        addPipe(bag, M.cold, c.sz, len * 1.1); fit(bag, M.cold, 'elbow', c.sz, num(l.el, 2));
        bag.add('Перехідник колектор → труба ' + M.cold.cz + ' ' + dShort(M.cold, c.sz), 'Přechodka rozdělovač – ' + M.cold.cz + ' ' + dShort(M.cold, c.sz), 'шт', 1, 'fit');
        if (c.sz[0] > plateC[0]) reducer(bag, M.cold, c.sz, plateC, 1);
        if (h) {
          addPipe(bag, M.hot, h.sz, len * 1.1, true); fit(bag, M.hot, 'elbow', h.sz, num(l.el, 2));
          bag.add('Перехідник колектор → труба ' + M.hot.cz + ' ' + dShort(M.hot, h.sz), 'Přechodka rozdělovač – ' + M.hot.cz + ' ' + dShort(M.hot, h.sz), 'шт', 1, 'fit');
          if (h.sz[0] > plateH[0]) reducer(bag, M.hot, h.sz, plateH, 1);
        }
        plate(bag, M.cold, f.hot ? 2 : 1);
        f.valves.forEach(function (v) { bag.add(v[0], v[1], 'шт', v[2], 'valve'); });
        var need = Math.max(lossC + rPerM(f.qa, idOf(c.sz), 10, M.cold.eps) * len * 1.3 / 1000,
          h ? lossH + rPerM(f.qa, idOf(h.sz), 55, M.hot.eps) * len * 1.3 / 1000 : 0) + f.pmin + Math.max(0, rise) * 9.81;
        if (need > worst) { worst = need; res.worstFx = (l.name || f.ua); }
        res.rows.push({ l: l, f: f, c: c.sz, h: h && h.sz, v: vel(f.qa, idOf(c.sz)) });
      });
      res.groups.push({ g: g, qC: gqC, qH: gqH, c: gC, h: gH, L: Lg, nC: gnC, nH: gnH });
      if (!gC.ok || (gH && !gH.ok)) res.warn.push('Труба до колектора: навіть найбільша не вкладається у швидкість.');
    });
    res.need = worst; res.avail = num(W.p, 3) * 100;
    return res;
  }

  // tree helpers
  function kids(list, id) { return list.filter(function (s) { return s.parent === id; }); }
  function descendants(list, id) {
    var out = [], st = [id];
    while (st.length) { var x = st.pop(); kids(list, x).forEach(function (c) { if (out.indexOf(c.id) < 0) { out.push(c.id); st.push(c.id); } }); }
    return out;
  }

  function calcWaterSections() {
    var W = S.water, M = waterMats(), vmax = num(W.vmax, 2), list = W.sections, bag = new Bag();
    var res = { rows: [], warn: [], bag: bag, reducers: [] };
    var agg = {}, byId = {};
    list.forEach(function (s) { byId[s.id] = s; });
    function aggregate(s, seen) {
      if (agg[s.id]) return agg[s.id];
      seen = seen || {};
      if (seen[s.id]) return {};
      seen[s.id] = 1;
      var a = {};
      Object.keys(s.fx || {}).forEach(function (k) { a[k] = (a[k] || 0) + num(s.fx[k], 0); });
      kids(list, s.id).forEach(function (c) { var ca = aggregate(c, seen); Object.keys(ca).forEach(function (k) { a[k] = (a[k] || 0) + ca[k]; }); });
      return (agg[s.id] = a);
    }
    list.forEach(function (s) { aggregate(s); });
    var info = {};
    list.forEach(function (s) {
      var a = agg[s.id], qC = qd(a), qH = qd(a, true), L = num(s.length, 0);
      var pc = pick(M.cold, qC || 0.1, vmax), ph = qH > 0 ? pick(M.hot, qH, vmax) : null;
      info[s.id] = {
        qC: qC, qH: qH, c: pc.sz, h: ph && ph.sz, ok: pc.ok && (!ph || ph.ok),
        vC: vel(qC, idOf(pc.sz)), vH: ph ? vel(qH, idOf(ph.sz)) : 0,
        lossC: rPerM(qC, idOf(pc.sz), 10, M.cold.eps) * L * 1.3 / 1000,
        lossH: ph ? rPerM(qH, idOf(ph.sz), 55, M.hot.eps) * L * 1.3 / 1000 : 0
      };
      if (!info[s.id].ok) res.warn.push('Ділянка «' + s.name + '»: навіть найбільша труба перевищує швидкість.');
    });
    // pressure along paths
    var worst = 0, worstName = '';
    list.forEach(function (s) {
      var path = 0, hpath = 0, rise = 0, x = s, guard = 0;
      while (x && guard++ < 100) { path += info[x.id].lossC; hpath += info[x.id].lossH; rise += num(x.rise, 0); x = byId[x.parent]; }
      info[s.id].cum = path; info[s.id].cumH = hpath; info[s.id].rise = rise;
      var pm = 0;
      Object.keys(s.fx || {}).forEach(function (k) { if (num(s.fx[k], 0) > 0 && FXK[k]) pm = Math.max(pm, FXK[k].pmin); });
      if (pm) {
        var need = Math.max(path, hpath) + rise * 9.81 + pm;
        if (need > worst) { worst = need; worstName = s.name; }
      }
    });
    res.need = worst; res.worstFx = worstName; res.avail = num(W.p, 3) * 100;

    // materials
    var plateC = plateSize(M.cold), plateH = plateSize(M.hot);
    var roots = kids(list, '0');
    roots.forEach(function (r) {
      var i = info[r.id];
      fit(bag, M.cold, 'valve', i.c, 1);
      if (i.h) fit(bag, M.hot, 'valve', i.h, 1);
    });
    list.forEach(function (s) {
      var i = info[s.id], L = num(s.length, 0), el = num(s.elbows, 2);
      addPipe(bag, M.cold, i.c, L * 1.1);
      fit(bag, M.cold, 'elbow', i.c, el);
      if (i.h) { addPipe(bag, M.hot, i.h, L * 1.1, true); fit(bag, M.hot, 'elbow', i.h, el); }
      var outC = 0, outH = 0;
      Object.keys(s.fx || {}).forEach(function (k) {
        var n = num(s.fx[k], 0), f = FXK[k];
        if (!(n > 0) || !f) return;
        outC += n; if (f.hot) outH += n;
        plate(bag, M.cold, n * (f.hot ? 2 : 1));
        f.valves.forEach(function (v) { bag.add(v[0], v[1], 'шт', v[2] * n, 'valve'); });
        i.fxRed = i.fxRed || [];
        if (i.c[0] > plateC[0]) { reducer(bag, M.cold, i.c, plateC, n); i.fxRed.push({ fx: f.ua, n: n, c: [i.c, plateC] }); res.reducers.push({ at: 'Перед водорозеткою: ' + f.ua + (n > 1 ? ' ×' + n : '') + ' (ділянка «' + s.name + '»)', c: [i.c, plateC] }); }
        if (f.hot && i.h && i.h[0] > plateH[0]) { reducer(bag, M.hot, i.h, plateH, n); i.fxRed.push({ fx: f.ua, n: n, h: [i.h, plateH] }); res.reducers.push({ at: 'Перед водорозеткою: ' + f.ua + (n > 1 ? ' ×' + n : '') + ' (ділянка «' + s.name + '»)', c: [i.h, plateH], hot: true }); }
      });
      kids(list, s.id).forEach(function (c) {
        var ci = info[c.id];
        outC++; if (ci.h) outH++;
        if (ci.c[0] < i.c[0]) { reducer(bag, M.cold, i.c, ci.c, 1); ci.redIn = [i.c, ci.c]; res.reducers.push({ at: 'Трійник після «' + s.name + '» → на «' + c.name + '»', c: [i.c, ci.c] }); }
        if (ci.h && i.h && ci.h[0] < i.h[0]) { reducer(bag, M.hot, i.h, ci.h, 1); ci.redInH = [i.h, ci.h]; res.reducers.push({ at: 'Трійник після «' + s.name + '» → на «' + c.name + '»', c: [i.h, ci.h], hot: true }); }
      });
      fit(bag, M.cold, 'tee', i.c, Math.max(0, outC - 1));
      if (i.h) fit(bag, M.hot, 'tee', i.h, Math.max(0, outH - 1));
    });
    res.info = info;
    return res;
  }

  // ======================================================================
  // HEATING
  // ======================================================================
  // detailed = ČSN EN 12831 simplified: Σ U·A·b·Δt + ΔUtb·A·Δt + ventilation (VP.airLoss: ČSN EN 12831-1)
  // ΔU_tb (W/m²K) — thermal bridges, simplified per ČSN EN 12831 / ČSN 73 0540
  var TB = [[0.02, '0,02 — пасивний, мости вирішені'], [0.05, '0,05 — новобудова, добрі деталі'], [0.1, '0,10 — звичайне виконання'], [0.15, '0,15 — старий будинок, балкони, перемички']];
  function tbU() { var v = num(S.heat.tb, 0.05); return v > 0 && v <= 0.3 ? v : 0.05; }
  // ventilation of the house (ČSN EN 12831-1): natural — the simplified method; with heat recovery — the universal one
  function ventCfg() {
    var H = S.heat, hrv = H.vent === 'hrv';
    return { k: hrv ? 'hrv' : 'nat', eta: Math.max(0, Math.min(95, vOr(H.eta, 80))) / 100, n50: Math.max(0, Math.min(15, vOr(H.n50, 1))), fqv: 0.05 };
  }
  function tRec() { var v = ventCfg(); return tOut() + v.eta * (20 - tOut()); }
  // the air of a room entered without a plan (walls and windows typed in)
  function airOf(r, n) {
    var V = num(r.area, 0) * num(r.h, 2.6);
    return VP.airLoss({ name: r.name, V: V, ti: num(r.t, 20), win: num(r.aWin, 0) > 0, ext: num(r.aWall, 0) + num(r.aWin, 0) > 0, n: n === undefined ? VP.nOwn(r) : n }, { te: tOut(), vent: ventCfg() });
  }
  function isDetail(r) { return isGeo(r) || num(r.aWall, 0) + num(r.aWin, 0) + num(r.aRoof, 0) + num(r.aFloor, 0) > 0; }
  function roomLossParts(r) {
    if (isGeo(r)) return VP.loss(r, planCtx());   // walls, windows, ceiling and floor measured on the plan
    var ti = num(r.t, 20), dt = ti - tOut();
    var parts = {
      wall: num(r.aWall, 0) * num(r.uWall, 0.3) * dt,
      win: num(r.aWin, 0) * num(r.uWin, 1.2) * dt,
      roof: num(r.aRoof, 0) * num(r.uRoof, 0.24) * num(r.bRoof, 1) * dt,
      floor: num(r.aFloor, 0) * num(r.uFloor, 0.45) * num(r.bFloor, 0.5) * dt,
      bridges: tbU() * (num(r.aWall, 0) + num(r.aWin, 0) + num(r.aRoof, 0) * num(r.bRoof, 1)) * dt,
      air: 0
    };
    parts.vent = airOf(r);
    parts.air = parts.vent.q;
    parts.total = parts.wall + parts.win + parts.roof + parts.floor + parts.bridges + parts.air;
    return parts;
  }
  function roomLoss(r) {
    if (r.nh) return 0;   // unheated room of the plan (garage, staircase): drawn for its walls, no heater
    if (isDetail(r)) return roomLossParts(r).total;
    var H = S.heat, b = BUILD.find(function (x) { return x.k === (r.build || H.build); }) || BUILD[1];
    var ti = num(r.t, 20), h = num(r.h, 2.6);
    return num(r.area, 0) * b.w * (h / 2.6) * ((ti - tOut()) / (20 - T_OUT));
  }
  // ČSN EN 442-2: heater output scales with the logarithmic mean temperature difference,
  // Φ = Φn·(ΔT/ΔTn)^n, ΔT = (tf − tr) / ln((tf − ti) / (tr − ti)), ΔTn = 49,83 K at 75/65/20 °C
  var DT_N = 10 / Math.log(55 / 45);
  function lmtd(tf, tr, ti) {
    var a = tf - ti, b = tr - ti;
    if (a <= 0.5 || b <= 0.5) return 0;
    return Math.abs(a - b) < 0.01 ? a : (a - b) / Math.log(a / b);
  }
  function nominal(q, ti) {   // required output at 75/65/20 (EN 442, n = 1,3)
    var H = S.heat, dt = lmtd(num(H.tf, 70), num(H.tr, 55), ti);
    if (dt <= 5) return null;
    return q / Math.pow(dt / DT_N, 1.3);
  }
  function flowLs(w) { var H = S.heat, dT = num(H.tf, 70) - num(H.tr, 55); var tm = (num(H.tf, 70) + num(H.tr, 55)) / 2; return dT > 0 ? w / (4186 * dT) / rho(tm) * 1000 : 0; }

  // Як гріється кімната: none = радіатор, only = лише тепла підлога, both = підлога + радіатор догріває решту
  function fmode(r) { return r.floor === true ? 'only' : (r.floor === 'only' || r.floor === 'both') ? r.floor : 'none'; }
  function floorTmax(r) { return num(r.t, 20) >= 23 ? 33 : 29; }      // ČSN EN 1264: житлові 29 °C, ванна 33 °C
  function split(r) {
    var o = split0(r);
    if (o.rad > 0 && rtype(r) === 'el') { o.el = o.rad; o.rad = 0; } else o.el = 0;   // електричний — не з котла
    return o;
  }
  function split0(r) {
    var Q = roomLoss(r), m = fmode(r);
    if (m === 'none') return { q: Q, rad: Q, fl: 0 };
    if (m === 'only') return { q: Q, rad: 0, fl: Q };
    var f = Math.min(Q, floorCap(r)), rad = Q - f;
    if (rad < 50) { rad = 0; f = Q; }
    return { q: Q, rad: rad, fl: f };
  }

  // ======================================================================
  // HEATERS: panel radiators, towel ladders, sectional, convectors, electric
  // ======================================================================
  // Korado Radik Klasik, W per metre at 75/65/20 °C (manufacturer table)
  var PANEL_WM = {
    '10': { 300: 330, 400: 424, 500: 514, 600: 604, 700: 694, 900: 875 },
    '11': { 300: 549, 400: 708, 500: 858, 600: 1002, 700: 1139, 900: 1394 },
    '20': { 500: 838, 600: 978, 700: 1117 },
    '21': { 300: 745, 400: 937, 500: 1117, 600: 1288, 700: 1450, 900: 1754 },
    '22': { 300: 966, 400: 1216, 500: 1452, 600: 1679, 700: 1897, 900: 2313 },
    '33': { 300: 1379, 400: 1738, 500: 2079, 600: 2406, 700: 2723, 900: 3328 }
  };
  var PANEL_L = [400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1400, 1600, 1800, 2000, 2300, 2600, 3000];
  // Koralux Linear Classic, bottom connection: [height, width, W at 75/65/20, exponent n]
  var LADDER = [[700, 450, 255, 1.2226], [700, 500, 280, 1.2226], [700, 600, 329, 1.2225], [700, 750, 400, 1.2224],
    [900, 450, 333, 1.2358], [900, 500, 365, 1.2347], [900, 600, 429, 1.2325], [900, 750, 522, 1.2292],
    [1220, 450, 462, 1.2568], [1220, 500, 507, 1.2540], [1220, 600, 596, 1.2484], [1220, 750, 726, 1.2400],
    [1500, 450, 581, 1.2521], [1500, 500, 638, 1.2483], [1500, 600, 750, 1.2408], [1500, 750, 913, 1.2294],
    [1820, 450, 725, 1.2421], [1820, 500, 795, 1.2393], [1820, 600, 934, 1.2337], [1820, 750, 1138, 1.2252]];
  var EL_W = [300, 400, 500, 600, 750, 1000, 1250, 1500, 2000, 2500];
  // for the drawing only: the depth of a panel radiator by its type (usual catalogue depths, ± 5 mm), a section 80 mm wide,
  // a floor convector (trench) about 26 cm wide — the real ones by the data sheet of the model
  var PANEL_DP = { '10': 0.047, '11': 0.063, '20': 0.064, '21': 0.08, '22': 0.1, '33': 0.155 }, SECT_W = 0.08, CONV_W = 0.26;
  var CONV_L = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2400, 2800, 3000];
  var RTYPES = [['panel', 'Панельний радіатор (deskový)'], ['ladder', 'Рушникосушка (koupelnový žebřík)'], ['sect', 'Секційний (článkový)'], ['conv', 'Конвектор (podlahový / nástěnný)'], ['el', 'Електричний (рушникосушка / обігрівач)']];
  function rtype(r) { return r.rt || (num(r.t, 20) >= 23 ? 'ladder' : 'panel'); }
  // the size of a heater by its type: panel height, type, longest length and connection; ladder width; a section's or a
  // convector's output (the room form and the heater dialog on the plan)
  function radTypeStyle() {
    return '<style>.rt-o{display:none}' + RTYPES.map(function (x) { return 'form:has(select[name=rt] option[value=' + x[0] + ']:checked) .rt-' + x[0]; }).join(',') + '{display:grid;grid-template-columns:1fr 1fr;gap:10px}.rt-o .f{margin:0}</style>';
  }
  function radTypeFields(r) {
    return '<div class="rt-o rt-panel">' +
      '<label class="f">Висота, мм<select name="ph">' + [300, 400, 500, 600, 700, 900].map(function (v) { return '<option' + (num(r.ph, 600) === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">Тип<select name="ptype">' + [['auto', 'авто'], ['10', '10'], ['11', '11'], ['20', '20'], ['21', '21'], ['22', '22'], ['33', '33']].map(function (v) { return '<option value="' + v[0] + '"' + ((r.ptype || 'auto') === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select></label>' +
      fld('Макс. довжина, мм', 'pmax', r.pmax || 1600, 'number', 'inputmode="numeric" step="100"') +
      '<label class="f">Підключення<select name="conn"><option value="vk"' + (r.conn !== 'k' ? ' selected' : '') + '>VK — знизу</option><option value="k"' + (r.conn === 'k' ? ' selected' : '') + '>K — збоку</option></select></label></div>' +
      '<div class="rt-o rt-ladder">' +
      '<label class="f">Ширина, мм<select name="lw">' + [[0, 'авто'], [450, '450'], [500, '500'], [600, '600'], [750, '750']].map(function (v) { return '<option value="' + v[0] + '"' + (num(r.lw, 0) === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">ТЕН (влітку — від розетки)<select name="ten">' + [[0, 'без ТЕНа'], [300, '300 Вт'], [400, '400 Вт'], [600, '600 Вт'], [800, '800 Вт']].map(function (v) { return '<option value="' + v[0] + '"' + (num(r.ten, 0) === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="rt-o rt-sect" style="grid-template-columns:1fr">' + fld('Потужність 1 секції при 75/65/20, Вт', 'sw', r.sw || 128, 'number', 'inputmode="numeric"') + '</div>' +
      '<div class="rt-o rt-conv" style="grid-template-columns:1fr">' + fld('Конвектор: Вт на 1 м при 75/65/20 (з каталогу)', 'cw', r.cw || '', 'number', 'inputmode="numeric" placeholder="напр. 650"') + '</div>' +
      '<span class="rt-o rt-el hint" style="grid-template-columns:1fr">Електричний обігрівач не підключається до котла — його потужність не входить у котел і труби.</span>';
  }
  function readRadType(fd, r) {
    if (fd.get('rt')) r.rt = fd.get('rt');
    r.ph = num(fd.get('ph'), 600); r.ptype = fd.get('ptype'); r.pmax = num(fd.get('pmax'), 1600); r.conn = fd.get('conn');
    r.lw = num(fd.get('lw'), 0); r.ten = num(fd.get('ten'), 0); r.sw = num(fd.get('sw'), 128); r.cw = num(fd.get('cw'), 0);
  }
  function dtm(r) { var H = S.heat; return lmtd(num(H.tf, 70), num(H.tr, 55), num(r.t, 20)); }
  function at(q75, r, n) { var d = dtm(r); return d > 0 ? q75 * Math.pow(d / DT_N, n) : 0; }      // output at real temperatures
  function need75(q, r, n) { var d = dtm(r); return d > 5 ? q / Math.pow(d / DT_N, n) : null; }
  // q = W needed from ONE heater
  function pickHeater(r, q) {
    var k = rtype(r), o = { k: k, ok: true, note: '' };
    if (k === 'el') {
      var w = EL_W.find(function (x) { return x >= q; }) || EL_W[EL_W.length - 1];
      o.w = w; o.ok = w >= q; o.short = w + ' Вт ел.'; o.ua = 'Електричний обігрівач / рушникосушка ' + w + ' Вт'; o.cz = 'Elektrické otopné těleso ' + w + ' W'; o.give = w;
      if (!o.ok) o.note = 'Потрібно ' + Math.round(q) + ' Вт — поставте два.';
      return o;
    }
    if (dtm(r) <= 5) { o.ok = false; o.note = 'Подача надто низька для радіатора в цій кімнаті.'; o.ua = 'Радіатор — ' + r.name; o.cz = 'Otopné těleso'; o.short = '?'; o.q75 = null; return o; }
    if (k === 'ladder') {
      var lw = num(r.lw, 0), list = LADDER.filter(function (x) { return !lw || x[1] === lw; });
      if (!list.length) list = LADDER;
      list = list.slice().sort(function (a, b) { return a[2] - b[2]; });
      var hit = list.find(function (x) { return x[2] >= need75(q, r, x[3]); }) || list[list.length - 1];
      o.size = hit; o.q75 = hit[2]; o.give = at(hit[2], r, hit[3]); o.ok = o.give >= q * 0.97;
      o.short = 'рушн. ' + hit[0] + '×' + hit[1]; o.lenM = hit[1] / 1000; o.dp = 0.035;
      o.ua = 'Рушникосушка ' + hit[0] + '×' + hit[1] + ' мм (' + hit[2] + ' Вт 75/65/20)'; o.cz = 'Koupelnové otopné těleso ' + hit[0] + '×' + hit[1] + ' mm (' + hit[2] + ' W 75/65/20)';
      if (!o.ok) o.note = 'Рушникосушка дає лише ' + Math.round(o.give) + ' Вт з потрібних ' + Math.round(q) + ' — додайте теплу підлогу, другий радіатор або ТЕН.';
      return o;
    }
    if (k === 'sect') {
      var ws = num(r.sw, 128) || 128, n75 = need75(q, r, 1.3), c = Math.max(3, Math.ceil(n75 / ws));
      o.q75 = c * ws; o.give = at(o.q75, r, 1.3); o.cnt = c; o.lenM = c * SECT_W; o.dp = 0.08;
      o.short = c + ' секц.'; o.ua = 'Секційний радіатор ' + c + ' секц. × ' + ws + ' Вт'; o.cz = 'Článkový radiátor ' + c + ' článků (' + ws + ' W/čl. 75/65/20)';
      if (c > 25) o.note = c + ' секцій — довгий; краще два радіатори.';
      return o;
    }
    if (k === 'conv') {
      var cw = num(r.cw, 0), c75 = need75(q, r, 1.3);
      if (cw > 0) {
        var L = CONV_L.find(function (x) { return x / 1000 * cw >= c75; }) || CONV_L[CONV_L.length - 1];
        o.q75 = L / 1000 * cw; o.give = at(o.q75, r, 1.3); o.ok = o.give >= q * 0.97; o.short = 'конв. ' + L; o.lenM = L / 1000; o.dp = CONV_W;
        o.ua = 'Конвектор ' + L + ' мм (' + Math.round(o.q75) + ' Вт 75/65/20)'; o.cz = 'Konvektor délky ' + L + ' mm (' + Math.round(o.q75) + ' W 75/65/20)';
      } else {
        o.q75 = c75; o.give = q; o.short = 'конв. ≥' + Math.ceil(c75 / 10) * 10;
        o.ua = 'Конвектор ≥ ' + Math.ceil(c75 / 10) * 10 + ' Вт (75/65/20)'; o.cz = 'Konvektor min. ' + Math.ceil(c75 / 10) * 10 + ' W (75/65/20)';
        o.note = 'Впишіть потужність конвектора на метр з каталогу — підберу довжину.';
      }
      return o;
    }
    // panel
    var h = num(r.ph, 600), maxL = num(r.pmax, 1600) || 1600, p75 = need75(q, r, 1.3);
    var types = r.ptype && r.ptype !== 'auto' ? [r.ptype] : ['11', '22', '33'], best = null;
    types.forEach(function (ty) {
      if (best) return;
      var wm = PANEL_WM[ty][h]; if (!wm) return;
      var L = PANEL_L.find(function (l) { return l * wm / 1000 >= p75; });
      if (L && L <= maxL) best = { ty: ty, L: L, wm: wm };
    });
    if (!best) {
      var ty2 = types[types.length - 1], wm2 = PANEL_WM[ty2][h] || PANEL_WM[ty2][600];
      var Lx = PANEL_L.find(function (l) { return l * wm2 / 1000 >= p75; }), L2 = Lx || PANEL_L[PANEL_L.length - 1];
      best = { ty: ty2, L: L2, wm: wm2 };
      o.note = Lx ? 'Не вміщається в ' + maxL + ' мм — потрібно ' + L2 + ' мм, або поставте два радіатори.'
        : 'Навіть найдовший ' + ty2 + '-' + h + '×' + L2 + ' не дасть потрібного — вищий або глибший радіатор чи два радіатори.';
    }
    var conn = r.conn === 'k' ? 'K' : 'VK';
    o.size = best; o.q75 = best.L * best.wm / 1000; o.give = at(o.q75, r, 1.3); o.ok = o.give >= q * 0.97; o.lenM = best.L / 1000; o.dp = PANEL_DP[best.ty] || 0.1;
    o.short = best.ty + '-' + h + '×' + best.L;
    o.ua = 'Панельний радіатор ' + best.ty + '-' + h + '×' + best.L + ' ' + conn + ' (' + Math.round(o.q75) + ' Вт 75/65/20)';
    o.cz = 'Deskové otopné těleso ' + best.ty + '-' + h + '×' + best.L + ' ' + conn + ' (' + Math.round(o.q75) + ' W 75/65/20)';
    return o;
  }

  function radiatorItems(bag, rooms) {
    rooms.forEach(function (r) {
      var sp = split(r), n = Math.max(1, num(r.rads, 1));
      if (sp.el > 0) {
        var he = pickHeater(r, sp.el / n);
        bag.add(he.ua + ' — ' + r.name, he.cz + ' — ' + roomCz(r.name), 'шт', n, 'rad');
        bag.add('Розетка / підключення для обігрівача (у ванній IP44)', 'Zásuvka / připojení topného tělesa (koupelna IP44)', 'шт', n, 'other');
        return;
      }
      if (sp.rad <= 0) return;
      var hz = pickHeater(r, sp.rad / n), rm = model('rad_' + r.id);
      if (rm) bag.add('Радіатор ' + rm.name + ' — ' + r.name, 'Otopné těleso ' + rm.name + ' — ' + roomCz(r.name), 'шт', n, 'rad');
      else bag.add(hz.ua + ' — ' + r.name, hz.cz + ' — ' + roomCz(r.name), 'шт', n, 'rad');
      if (hz.k === 'ladder') {
        bag.add('Термостатичний вентильний комплект для рушникосушки (подача + зворот)', 'Připojovací ventilová sada termostatická pro koupelnový radiátor', 'шт', n, 'valve');
        bag.add('Термостатична головка', 'Termostatická hlavice', 'шт', n, 'valve');
        bag.add('Тримачі рушникосушки', 'Držáky koupelnového radiátoru', 'компл', n, 'other');
        if (num(r.ten, 0) > 0) {
          bag.add('Електричний ТЕН ' + num(r.ten, 0) + ' Вт для рушникосушки', 'Elektrická topná tyč ' + num(r.ten, 0) + ' W', 'шт', n, 'valve');
          bag.add('Трійник для ТЕНа (rozbočovač)', 'Rozbočovač pro topnou tyč', 'шт', n, 'fit');
        }
      } else if (hz.k === 'panel' && r.conn !== 'k') {
        bag.add('Термостатична головка', 'Termostatická hlavice', 'шт', n, 'valve');
        bag.add('Нижнє H-підключення (H-šroubení), кутове', 'Připojovací šroubení H, rohové', 'шт', n, 'valve');
        bag.add('Кронштейн для радіатора', 'Konzola otopného tělesa', 'шт', 2 * n, 'other');
      } else {
        bag.add('Термостатичний вентиль + головка', 'Termostatický ventil + hlavice', 'шт', n, 'valve');
        bag.add('Зворотне різьбове зʼєднання (šroubení)', 'Regulační šroubení', 'шт', n, 'valve');
        bag.add(hz.k === 'conv' ? 'Кріплення конвектора' : 'Кронштейн для радіатора', hz.k === 'conv' ? 'Upevnění konvektoru' : 'Konzola otopného tělesa', 'шт', hz.k === 'conv' ? n : 2 * n, 'other');
      }
      bag.add('Повітровідвідник (odvzdušňovací ventil)', 'Odvzdušňovací ventil', 'шт', n, 'valve');
    });
  }

  function calcHeat() {
    var H = S.heat, m = MAT[H.mat] || MAT.multi, vmax = num(H.vmax, 0.5), bag = new Bag();
    var tm = (num(H.tf, 70) + num(H.tr, 55)) / 2;
    var res = { rooms: [], warn: [], bag: bag, reducers: [] };
    var total = 0;
    var totalRad = 0, totalFl = 0, totalEl = 0;
    H.rooms.forEach(function (r) {
      if (r.nh) return;
      var sp = split(r), n = Math.max(1, num(r.rads, 1)), qn = sp.rad > 0 ? nominal(sp.rad / n, num(r.t, 20)) : null;
      var ht = sp.rad > 0 ? pickHeater(r, sp.rad / n) : sp.el > 0 ? pickHeater(r, sp.el / n) : null;
      total += sp.q; totalRad += sp.rad; totalFl += sp.fl; totalEl += sp.el;
      if (ht && ht.note) res.warn.push(r.name + ': ' + ht.note);
      res.rooms.push({ r: r, q: sp.q, rad: sp.rad, fl: sp.fl, el: sp.el, n: n, qn: qn, ht: ht, mode: fmode(r) });
    });
    res.total = total; res.totalRad = totalRad; res.totalFl = totalFl; res.totalEl = totalEl;
    var radRooms = res.rooms.filter(function (x) { return x.rad > 0; });
    if (num(H.tf, 70) <= num(H.tr, 55)) res.warn.push('Температура подачі має бути вища за зворот.');
    if (!H.rooms.length) return res;
    radiatorItems(bag, H.rooms);
    var maxNeed = 0;
    if (!radRooms.length) {
      // лише тепла підлога — мережі радіаторів немає
    } else if (H.input === 'simple') {
      var qAll = flowLs(totalRad), main = pick(m, qAll, vmax, 0, RMAX, tm), L = num(H.main, 10), b = num(H.branch, 3);
      res.main = main; res.qAll = qAll; res.vMain = vel(qAll, idOf(main.sz)); res.Lmain = L; res.rMain = rPerM(qAll, idOf(main.sz), tm, m.eps);
      addPipe(bag, m, main.sz, 2 * L * 1.1);
      fit(bag, m, 'elbow', main.sz, 8);
      var nRad = radRooms.reduce(function (s, x) { return s + x.n; }, 0);
      fit(bag, m, 'tee', main.sz, 2 * Math.max(0, nRad - 1));
      res.branches = radRooms.map(function (x) {
        var ql = flowLs(x.rad / x.n), br = pick(m, ql, vmax, 0, RMAX, tm);
        addPipe(bag, m, br.sz, 2 * b * x.n * 1.1);
        fit(bag, m, 'elbow', br.sz, 4 * x.n);
        if (br.sz[0] < main.sz[0]) { reducer(bag, m, main.sz, br.sz, 2 * x.n); }
        var loss = (rPerM(qAll, idOf(main.sz), tm, m.eps) * L + rPerM(ql, idOf(br.sz), tm, m.eps) * b) * 2 * 1.3;
        maxNeed = Math.max(maxNeed, loss);
        return { name: x.r.name, id: x.r.id, ql: ql, sz: br.sz, loss: loss, w: x.rad / x.n, n: x.n, len: b, v: vel(ql, idOf(br.sz)), r: rPerM(ql, idOf(br.sz), tm, m.eps) };
      });
      if (!main.ok) res.warn.push('Головна труба: навіть найбільший діаметр перевищує швидкість.');
    } else if (H.input === 'manifold') {
      var qM = flowLs(totalRad), mm = pick(m, qM, vmax, 0, RMAX, tm), Lm = num(H.mfMain, 5);
      res.main = mm; res.qAll = qM; res.vMain = vel(qM, idOf(mm.sz));
      var per = !!H.mfPer, groups = {}, outs = 0;
      radRooms.forEach(function (x) { var g = per ? String(x.r.mfl != null ? x.r.mfl : rLevel(x.r)) : 'all'; (groups[g] = groups[g] || []).push(x); });
      res.branches = []; res.groups = [];
      var kh = model('kolHeat');
      Object.keys(groups).sort().forEach(function (g) {
        var gr = groups[g], w = gr.reduce(function (s, x) { return s + x.rad; }, 0), q = flowLs(w);
        var Lg = per ? mfFeedLen(H, g, Lm) : Lm, mg = per ? pick(m, q, vmax, 0, RMAX, tm) : mm, go = 0;
        addPipe(bag, m, mg.sz, 2 * Lg * 1.1);
        fit(bag, m, 'elbow', mg.sz, 6);
        gr.forEach(function (x) {
          var ql = flowLs(x.rad / x.n), br = pick(m, ql, vmax, 0, RMAX, tm), len = num(x.r.line, 6);
          go += x.n;
          addPipe(bag, m, br.sz, 2 * len * x.n * 1.1);
          fit(bag, m, 'elbow', br.sz, 2 * num(x.r.hel, 2) * x.n);
          bag.add('Перехідник колектор → труба ' + m.sh + ' ' + dShort(m, br.sz), 'Přechodka rozdělovač – ' + m.cz + ' ' + dShort(m, br.sz), 'шт', 2 * x.n, 'fit');
          var loss = (rPerM(q, idOf(mg.sz), tm, m.eps) * Lg + rPerM(ql, idOf(br.sz), tm, m.eps) * len) * 2 * 1.3;
          maxNeed = Math.max(maxNeed, loss);
          res.branches.push({ name: x.r.name, id: x.r.id, ql: ql, sz: br.sz, len: len, n: x.n, loss: loss, g: g, w: x.rad / x.n, v: vel(ql, idOf(br.sz)), r: rPerM(ql, idOf(br.sz), tm, m.eps) });
        });
        outs += go;
        if (go) {
          bag.add(kh && !per ? 'Колектор ' + kh.name : 'Колектор опалення на ' + go + ' вих. (подача + зворот)', kh && !per ? 'Rozdělovač ' + kh.name : 'Rozdělovač a sběrač ÚT ' + go + ' vývodů', 'шт', 1, 'valve');
          bag.add('Шафа для колектора', 'Skříň rozdělovače', 'шт', 1, 'other');
          if (per) bag.add('Кульовий кран ' + m.sh + ' на колектор (подача/зворот)', 'Kulový ventil ' + m.cz + ' k rozdělovači', 'шт', 2, 'valve');
        }
        res.groups.push({ g: g, w: w, q: q, main: mg, L: Lg, outs: go, v: vel(q, idOf(mg.sz)), r: rPerM(q, idOf(mg.sz), tm, m.eps) });
        if (!mg.ok) res.warn.push('Труба до колектора: навіть найбільший діаметр перевищує швидкість.');
      });
      res.outs = outs; res.per = per;
    } else {
      var list = H.sections, byId = {}, load = {};
      list.forEach(function (s) { byId[s.id] = s; });
      var roomById = {}; res.rooms.forEach(function (x) { roomById[x.r.id] = x; });
      function L_(s, seen) {
        if (load[s.id] != null) return load[s.id];
        seen = seen || {}; if (seen[s.id]) return 0; seen[s.id] = 1;
        var w = 0;
        (s.rads || []).forEach(function (rid) { var x = roomById[rid]; if (x) w += x.rad; });
        kids(list, s.id).forEach(function (c) { w += L_(c, seen); });
        return (load[s.id] = w);
      }
      var info = {};
      list.forEach(function (s) {
        var w = L_(s), ql = flowLs(w), p = pick(m, ql || 0.01, vmax, 0, RMAX, tm), Ls = num(s.length, 0);
        info[s.id] = { w: w, ql: ql, sz: p.sz, v: vel(ql, idOf(p.sz)), r: rPerM(ql, idOf(p.sz), tm, m.eps), loss: rPerM(ql, idOf(p.sz), tm, m.eps) * Ls * 2 * 1.3 };
        if (!p.ok) res.warn.push('Ділянка «' + s.name + '»: навіть найбільша труба перевищує швидкість.');
        addPipe(bag, m, p.sz, 2 * Ls * 1.1);
        fit(bag, m, 'elbow', p.sz, 2 * num(s.elbows, 2));
      });
      list.forEach(function (s) {
        var i = info[s.id], out = 0;
        (s.rads || []).forEach(function (rid) { var x = roomById[rid]; if (x && x.rad > 0) out += x.n; });
        kids(list, s.id).forEach(function (c) {
          out++;
          if (info[c.id].sz[0] < i.sz[0]) { reducer(bag, m, i.sz, info[c.id].sz, 2); info[c.id].redIn = [i.sz, info[c.id].sz]; res.reducers.push({ at: 'Трійник після «' + s.name + '» → на «' + c.name + '» (подача і зворот)', c: [i.sz, info[c.id].sz] }); }
        });
        fit(bag, m, 'tee', i.sz, 2 * Math.max(0, out - 1));
        var path = 0, x = s, g = 0;
        while (x && g++ < 100) { path += info[x.id].loss; x = byId[x.parent]; }
        if ((s.rads || []).length) maxNeed = Math.max(maxNeed, path);
        (s.rads || []).forEach(function (rid) { res.radPath = res.radPath || {}; res.radPath[rid] = path; });
      });
      res.info = info;
    }
    // pump: path loss + thermostatic valve ≈ 10 kPa (boiler resistance — from its data sheet)
    res.pumpKpa = maxNeed / 1000 + 10;
    res.flowM3h = flowLs(totalRad) * 3.6;
    res.boilerKw = (total - totalEl) * 1.1 / 1000;
    if (radRooms.length) bag.add('Кульовий кран ' + m.sh + ' (подача/зворот)', 'Kulový ventil ' + m.cz + ' (přívod/zpátečka)', 'шт', 2, 'valve');
    if (radRooms.length) plantItems(bag);
    return res;
  }
  // what a closed heating system with its own source needs besides the source itself (ČSN 06 0830: a safety valve and a
  // pressure gauge; filling and draining at the lowest point, an air vent at the highest one; a magnetic sludge separator
  // on the return before the source; the condensate of a condensing boiler or of the outdoor unit of a heat pump).
  // Counted once: with the radiators, or with the floor when the house has no radiators. Not for the risers of a block.
  function plantItems(bag) {
    if (central()) return;
    var k = srcKind();
    bag.add('Запобіжний клапан опалення (якщо його нема в джерелі тепла)', 'Pojistný ventil ÚT (není-li součástí zdroje tepla)', 'шт', 1, 'valve');
    bag.add('Манометр опалення з краном', 'Tlakoměr ÚT s kohoutem', 'шт', 1, 'valve');
    bag.add('Кран для наповнення й зливу', 'Napouštěcí a vypouštěcí kohout', 'шт', 2, 'valve');
    bag.add('Автоматичний відвітрювач із запірним клапаном', 'Automatický odvzdušňovací ventil s uzávěrem', 'шт', 1, 'valve');
    bag.add('Сепаратор шламу з магнітом (на звороті перед джерелом)', 'Odkalovač s magnetem (na zpátečce před zdrojem)', 'шт', 1, 'valve');
    if (k === 'gas') bag.add('Сифон і відведення конденсату в каналізацію (конденсаційний котел)', 'Sifon a odvod kondenzátu do kanalizace (kondenzační kotel)', 'шт', 1, 'other');
    if (k === 'hp') bag.add('Відведення конденсату зовнішнього блока ТН (дренаж або гравійне ложе)', 'Odvod kondenzátu venkovní jednotky TČ (drenáž nebo štěrkové lože)', 'шт', 1, 'other');
  }

  // ======================================================================
  // BOILER (ČSN 06 0320)
  // ======================================================================
  function calcBoiler() {
    var B = S.boiler, p = Math.max(1, num(B.people, 4));
    var daily = p * 50, dailyLow = p * 40;              // l/den, 55 °C
    var peak = (B.vana ? 80 : 0) + 25 * Math.max(0, p - (B.vana ? 1 : 0));  // l, 55 °C
    var need = B.heat === 'night' ? daily : Math.max(peak, B.vana ? 80 : 50);
    var size = BOILERS.find(function (x) { return x >= need; }) || BOILERS[BOILERS.length - 1];
    var kwh = size * 1.163 * 45 / 1000;
    return { daily: daily, dailyLow: dailyLow, peak: peak, need: need, size: size, kwh: kwh, kwNight: kwh / 8, kwFast: kwh / 1.5 };
  }

  // ======================================================================
  // UI
  // ======================================================================
  function matSelect(name, cur, heating) {
    return '<label class="f">Матеріал труб<select data-bind="' + name + '">' + Object.keys(MAT).filter(function (k) { return !(heating && MAT[k].coldOnly); }).map(function (k) {
      return '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + esc(MAT[k].ua) + '</option>';
    }).join('') + '</select></label>';
  }
  function bindInput(label, path, val, attrs) {
    return '<label class="f">' + esc(label) + '<input data-bind="' + path + '" value="' + esc(val) + '" inputmode="decimal" ' + (attrs || '') + '></label>';
  }
  function counter(path, n, label, sub) {
    return '<div class="li"><span class="grow"><span class="t">' + esc(label) + '</span>' + (sub ? '<span class="s">' + esc(sub) + '</span>' : '') + '</span>' +
      '<span class="qty"><button type="button" aria-label="Менше" data-act="cnt" data-path="' + path + '" data-v="-1">−</button><span>' + (n || 0) + '</span><button type="button" aria-label="Більше" data-act="cnt" data-path="' + path + '" data-v="1">+</button></span></div>';
  }
  function getPath(path) { return path.split('.').reduce(function (o, k) { return o == null ? o : o[k]; }, S); }
  function setPath(path, v) {
    var ks = path.split('.'), o = S;
    for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = v;
  }
  function redTxt(m, pair) { return dShort(m, pair[0]) + '→' + dShort(m, pair[1]); }
  // what reductions belong to a section (for cards and the plan list)
  function secRedHtml(kind, i) {
    var o = [];
    if (kind === 'heat') {
      if (i.redIn) o.push('Перехід ' + redTxt(MAT[S.heat.mat] || MAT.multi, i.redIn) + ' — на початку ділянки, у трійнику (подача і зворот)');
    } else {
      var M = waterMats();
      if (i.redIn || i.redInH) o.push('Перехід на початку ділянки, у трійнику: ' + [i.redIn ? 'холодна ' + redTxt(M.cold, i.redIn) : '', i.redInH ? 'гаряча ' + redTxt(M.hot, i.redInH) : ''].filter(Boolean).join(', '));
      var g = {};
      (i.fxRed || []).forEach(function (x) { var k = x.c ? 'х ' + redTxt(M.cold, x.c) : 'г ' + redTxt(M.hot, x.h); g[k] = (g[k] || 0) + x.n; });
      var ks = Object.keys(g);
      if (ks.length) o.push('Біля приладів (перед водорозеткою): ' + ks.map(function (k) { return (k[0] === 'х' ? 'холодна ' : 'гаряча ') + k.slice(2) + ' ×' + g[k]; }).join(', '));
    }
    return o.map(function (x) { return '<span class="small" style="color:#9A3412;font-weight:700">⇣ ' + esc(x) + '</span>'; }).join('');
  }
  function chipD(m, sz, hot) { return '<span class="chip" style="' + (hot ? 'background:#FDEBDD;color:#9A3412' : 'background:#E6EEF8;color:#15467C') + '">' + esc(m.sh || m.cz) + ' ' + esc(dimName(m, sz)) + '</span>'; }

  function bagHtml(bag) {
    var l = bag.list();
    if (S.mode === 'tools') TOOL_BAG = bag;
    if (!l.length) return '';
    var groups = { pipe: 'Труби', fit: 'Фітинги й переходи', valve: 'Крани й вентилі', rad: 'Радіатори', unit: 'Обладнання', other: 'Кріплення та ізоляція' };
    var html = '<section class="section"><span class="label">Що купити (орієнтовно, із запасом 10 %)</span><div class="list">';
    var last = '';
    l.forEach(function (it) {
      if (it.group !== last) { html += '<div class="li" style="background:#F7F8F5;min-height:0;padding:8px 16px"><b class="small">' + groups[it.group] + '</b></div>'; last = it.group; }
      var q = it.unit === 'м' ? Math.ceil(it.qty) : Math.round(it.qty);
      var mat = S.mode === 'sewer' || S.mode === 'floor' || S.mode === 'tools' ? null : MAT[S.mode === 'heat' ? S.heat.mat : S.water.mat];
      var bars = it.group === 'pipe' && mat && mat.bar ? ' <span class="muted small">(≈ ' + Math.ceil(q / mat.bar) + ' шт по ' + mat.bar + ' м)</span>' : '';
      html += '<div class="li"><span class="grow"><span>' + esc(it.name) + '</span><span class="s">' + esc(it.name_cz) + '</span></span><b>' + q + ' ' + esc(it.unit) + '</b>' + bars + '</div>';
    });
    return html + '</div><button type="button" class="btn primary big block" data-act="toEstimate">' + icon('calc', 20) + 'Додати в кошторис (rozpočet)</button></section>';
  }

  function pressureCard(res) {
    if (!res.need) return '';
    var ok = res.need <= res.avail;
    return '<section class="card" style="' + (ok ? 'border-color:#2F7D4F;background:#F2FAF5' : 'border-color:#F1C4BF;background:#FDF2F1') + '">' +
      '<b>' + (ok ? '✓ Тиску вистачає' : '⚠ Тиску може не вистачити') + '</b>' +
      '<span class="small">Найдальша точка (' + esc(res.worstFx || '') + ') потребує ≈ ' + d1(res.need / 100) + ' бар, на вводі ' + d1(res.avail / 100) + ' бар.' +
      (ok ? '' : ' Візьміть трубу на розмір більшу на головній лінії або перевірте тиск на вводі.') + '</span>' +
      '<span class="hint">Враховано: тертя в трубах +30 % на фітинги, підйом труби, мінімальний тиск приладу (ČSN 75 5455). Без втрат у лічильнику і фільтрі.</span></section>';
  }

  // ---------- water view ----------
  // the water page + the longest wait for hot water (details — «Інструменти» → «Циркуляція»)
  function waterPage() {
    var html = waterHtml(), w = hotWait(), top = w[0];
    if (!top) return html;
    return html + '<section class="card' + (top.bad ? ' warn' : '') + '" style="gap:6px"><div class="row-between"><span class="label" style="margin:0">Гаряча вода до приладу</span><b class="' + (top.bad ? 'bad-t' : 'ok-t') + '">до ≈ ' + Math.round(top.t) + ' с</b></div>' +
      '<span class="small">Найдовше — ' + esc((top.name ? top.name + ' · ' : '') + top.ua) + ': ' + d1(top.V) + ' л у трубі.' + (top.bad ? ' Більше ' + WAIT_T + ' с — варто циркуляцію.' : '') + '</span>' +
      '<button type="button" class="btn sm" data-act="toolsTab" data-v="circ">Кожен прилад і циркуляція</button></section>';
  }
  function waterHtml() {
    var W = S.water, M = waterMats();
    var html = '<section class="card"><span class="label">Налаштування</span>' + matSelect('water.mat', W.mat) +
      (MAT[W.mat].coldOnly ? '<span class="hint">Для гарячої води автоматично береться PPR PN20.</span>' : '') +
      '<div class="grid2">' + bindInput('Тиск на вводі, бар', 'water.p', W.p) + bindInput('Макс. швидкість, м/с', 'water.vmax', W.vmax) + '</div>' +
      '<span class="hint">Норма дозволяє до 2,0 м/с (ČSN EN 806-3). Поставте 1,5 — буде тихіше, але труби товстіші.</span></section>' +
      VI.seg([['simple', 'Простий'], ['manifold', 'Колектор'], ['sections', 'Ділянки']], W.input, 'winput');
    if (W.input === 'simple') {
      var r = calcWaterSimple();
      html += '<section class="section"><span class="label">1. Які прилади підключаємо</span><div class="list">' +
        FX.map(function (f) { return counter('water.simple.fx.' + f.k, W.simple.fx[f.k], f.ua, f.qa + ' л/с' + (f.hot ? ' · хол + гар' : ' · лише холодна')); }).join('') + '</div></section>' +
        '<section class="section"><span class="label">2. Довжини</span><div class="grid2">' + bindInput('Головна лінія, м', 'water.simple.main', W.simple.main) + bindInput('До кожного приладу, м', 'water.simple.branch', W.simple.branch) + '</div>' +
        '<span class="hint">Головна — від крана/лічильника до останнього приладу. Середня довжина відводу від головної до приладу.</span></section>';
      if (!r.mainC) return html + '<div class="empty">Додайте хоча б один прилад</div>';
      html += '<section class="dark-card"><span class="muted">Одночасна витрата (розрахункова)</span>' +
        '<div class="row-between"><span>Холодна</span><b class="big-num" style="font-size:22px">' + d2(r.qC) + ' л/с · ' + Math.round(r.qC * 60) + ' л/хв</b></div>' +
        (r.mainH ? '<div class="row-between"><span>Гаряча</span><b class="big-num" style="font-size:22px">' + d2(r.qH) + ' л/с · ' + Math.round(r.qH * 60) + ' л/хв</b></div>' : '') +
        '<div style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Головна труба</span><div class="chips" style="margin-top:6px">' + chipD(M.cold, r.mainC.sz) + (r.mainH ? chipD(M.hot, r.mainH.sz, true) : '') + '</div>' +
        '<span class="small muted">Швидкість: хол ' + d2(r.vMainC) + ' м/с' + (r.mainH ? ', гар ' + d2(r.vMainH) + ' м/с' : '') + '</span></div></section>' +
        '<section class="section"><span class="label">Відводи до приладів</span><div class="list">' + r.rows.map(function (x) {
          return '<div class="li"><span class="grow"><span class="t">' + esc(x.name) + (x.n > 1 ? ' × ' + x.n : '') + '</span><span class="s">' + x.qa + ' л/с</span></span><span class="chips">' + chipD(M.cold, x.c) + (x.h ? chipD(M.hot, x.h, true) : '') + '</span></div>';
        }).join('') + '</div><span class="hint">Перехід (редукція) ставиться там, де від головної труби відходить тонша — у трійнику або одразу за ним.</span></section>' +
        pressureCard(r) + r.warn.map(function (w) { return '<div class="empty">' + esc(w) + '</div>'; }).join('') + bagHtml(eqBag(r.bag, 'water'));
      return html;
    }
    if (W.input === 'manifold') {
      var rm = calcWaterManifold(), lines = W.lines || [];
      html += '<p class="hint" style="margin:0">Від лічильника одна труба йде до колектора (розподільника). Від колектора — окрема труба до кожного приладу, без трійників і з’єднань у стіні. Кожен прилад можна перекрити на колекторі.</p>' +
        '<label class="check"><input type="checkbox" data-bind="water.mfPer"' + (W.mfPer ? ' checked' : '') + '> Окремий колектор на кожному поверсі</label>' +
        (W.mfPer ? mfGroupsHtml('water', rm) : bindInput('Від лічильника до колектора, м', 'water.mfMain', num(W.mfMain, 5)));
      if (!lines.length) html += '<div class="empty">Ліній ще немає.<br><br><button type="button" class="btn" data-act="mfExample">Показати приклад (ванна + кухня)</button></div>';
      html += lines.map(function (l, i) {
        var row = rm.rows.find(function (x) { return x.l === l; });
        return '<div class="card" style="gap:8px"><div class="row-between" style="align-items:center"><b>Лінія ' + (i + 1) + '</b><button type="button" class="price-btn" data-act="mfDel" data-i="' + i + '" aria-label="Прибрати лінію">Прибрати</button></div>' +
          (W.mfPer ? '<label class="f">Колектор на поверсі<select data-bind="water.lines.' + i + '.lv">' + levels().map(function (lv) { return '<option value="' + lv + '"' + (num(l.lv, 0) === lv ? ' selected' : '') + '>' + esc(levelShort(lv)) + '</option>'; }).join('') + '</select></label>' : '') +
          '<div class="grid2"><label class="f">Прилад<select data-bind="water.lines.' + i + '.fx">' + FX.map(function (f) { return '<option value="' + f.k + '"' + (f.k === l.fx ? ' selected' : '') + '>' + esc(f.ua) + '</option>'; }).join('') + '</select></label>' +
          bindInput('Довжина, м', 'water.lines.' + i + '.len', num(l.len, 5)) + '</div>' +
          (row ? '<span class="chips">' + chipD(M.cold, row.c) + (row.h ? chipD(M.hot, row.h, true) : '') + '</span>' : '') + '</div>';
      }).join('') +
        '<button type="button" class="btn big block" data-act="mfAdd">' + icon('plus', 20) + 'Додати лінію до приладу</button>';
      if (rm.mainC && !rm.per) {
        html += '<section class="dark-card"><span class="muted">До колектора йде</span>' +
          '<div class="row-between"><span>Холодна · ' + d2(rm.qC) + ' л/с</span><span class="chips">' + chipD(M.cold, rm.mainC.sz) + '</span></div>' +
          (rm.mainH ? '<div class="row-between"><span>Гаряча · ' + d2(rm.qH) + ' л/с</span><span class="chips">' + chipD(M.hot, rm.mainH.sz, true) + '</span></div>' : '') +
          '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Колектор холодної</span><b>' + rm.nC + ' виходів</b></div>' +
          (rm.nH ? '<div class="row-between"><span class="muted">Колектор гарячої</span><b>' + rm.nH + ' виходів</b></div>' : '') + '</section>' +
          '<p class="hint">Переходів у стінах немає: перехід лише на колекторі (на кожен вихід — перехідник під трубу) і, за потреби, біля водорозетки.</p>' +
          modelCard('kolWater', 'kolektor', kolWaterChecks()) +
          pressureCard(rm) + rm.warn.map(function (w) { return '<div class="empty">' + esc(w) + '</div>'; }).join('') + bagHtml(eqBag(rm.bag, 'water'));
      }
      return html;
    }
    // sections
    var rs = calcWaterSections();
    html += '<p class="hint" style="margin:0">Розбийте трубу на ділянки: від лічильника до першого розгалуження, далі кожна гілка окремо. На кінці ділянки — прилади або наступні ділянки.</p>';
    if (!W.sections.length) html += '<div class="empty">Ділянок ще немає.<br><br><button type="button" class="btn" data-act="wExample">Показати приклад (ванна + кухня)</button></div>';
    html += W.sections.map(function (s) {
      var i = rs.info[s.id], par = s.parent === '0' ? 'від лічильника' : 'від «' + ((W.sections.find(function (x) { return x.id === s.parent; }) || {}).name || '?') + '»';
      var fxs = Object.keys(s.fx || {}).filter(function (k) { return num(s.fx[k], 0) > 0 && FXK[k]; }).map(function (k) { return FXK[k].ua + (s.fx[k] > 1 ? ' ×' + s.fx[k] : ''); });
      return '<button type="button" class="card" style="text-align:left;cursor:pointer" data-act="wEdit" data-id="' + s.id + '"><div class="row-between"><b style="font-size:16px">' + esc(s.name) + '</b><span class="muted small">' + esc(par) + ' · ' + num(s.length, 0) + ' м</span></div>' +
        (fxs.length ? '<span class="small">На кінці: ' + esc(fxs.join(', ')) + '</span>' : '') +
        '<span class="chips">' + chipD(M.cold, i.c) + (i.h ? chipD(M.hot, i.h, true) : '') + '</span>' +
        '<span class="small muted">' + d2(i.qC) + ' л/с · ' + d2(i.vC) + ' м/с' + (i.h ? ' · гар ' + d2(i.qH) + ' л/с' : '') + '</span>' + secRedHtml('water', i) + '</button>';
    }).join('');
    html += '<button type="button" class="btn big block" data-act="wAdd">' + icon('plus', 20) + 'Додати ділянку</button>';
    if (rs.reducers.length) html += '<section class="section"><span class="label">Де ставити переходи (редукції)</span><div class="list">' + rs.reducers.map(function (x) {
      return '<div class="li"><span class="grow"><span class="t">' + esc(x.at) + '</span><span class="s">' + (x.hot ? 'гаряча' : 'холодна') + '</span></span><b>' + esc(dShort(M.cold, x.c[0])) + ' → ' + esc(dShort(M.cold, x.c[1])) + '</b></div>';
    }).join('') + '</div></section>';
    if (W.sections.length) html += pressureCard(rs) + rs.warn.map(function (w) { return '<div class="empty">' + esc(w) + '</div>'; }).join('') + bagHtml(eqBag(rs.bag, 'water')) +
      '<button type="button" class="btn danger" data-act="wClear">Очистити ділянки</button>';
    return html;
  }

  function sectionDlg(kind, s) {
    var list = kind === 'water' ? S.water.sections : S.heat.sections;
    var isNew = !s;
    s = s || { id: uid(), name: L10('Ділянка ') + (list.length + 1), parent: list.length ? list[list.length - 1].id : '0', length: 3, rise: 0, elbows: 2, fx: {}, rads: [] };
    var bad = descendants(list, s.id).concat([s.id]);
    var parents = [['0', kind === 'water' ? 'Лічильник / головний кран' : 'Котел']].concat(list.filter(function (x) { return bad.indexOf(x.id) < 0; }).map(function (x) { return [x.id, x.name]; }));
    var loads = kind === 'water'
      ? '<span class="label">Прилади на кінці ділянки</span><div class="list">' + FX.map(function (f) {
        return '<label class="li"><span class="grow">' + esc(f.ua) + '</span><input type="number" min="0" step="1" name="fx_' + f.k + '" value="' + (num((s.fx || {})[f.k], 0) || '') + '" placeholder="0" style="width:80px;min-height:40px"></label>';
      }).join('') + '</div>'
      : '<span class="label">Радіатори на кінці ділянки</span>' + (S.heat.rooms.length ? '<div class="list">' + S.heat.rooms.map(function (r) {
        return '<label class="li check"><input type="checkbox" name="rad" value="' + r.id + '"' + ((s.rads || []).indexOf(r.id) >= 0 ? ' checked' : '') + '> <span class="grow">' + esc(r.name) + '</span></label>';
      }).join('') + '</div>' : '<p class="hint">Спершу додайте кімнати.</p>');
    VI.openDlg('<form><h2>' + (isNew ? 'Нова ділянка' : 'Ділянка') + '</h2>' + fld('Назва', 'name', s.name, 'text', 'required') +
      '<label class="f">Звідки йде<select name="parent">' + parents.map(function (p) { return '<option value="' + p[0] + '"' + (p[0] === s.parent ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('') + '</select></label>' +
      '<div class="grid2">' + fld('Довжина, м', 'length', s.length, 'number', 'step="0.1" inputmode="decimal"') + fld('Колін 90°', 'elbows', s.elbows, 'number', 'inputmode="numeric"') + '</div>' +
      (kind === 'water' ? fld('Підйом труби вгору, м', 'rise', s.rise || 0, 'number', 'step="0.1" inputmode="decimal"') : '') +
      loads + VI.dlgButtons('Зберегти', isNew ? '' : '<button type="button" class="btn danger" data-act="secDel" data-kind="' + kind + '" data-id="' + s.id + '">Видалити</button>') + '</form>', function (fd) {
      s.name = fd.get('name'); s.parent = fd.get('parent'); s.length = num(fd.get('length'), 0); s.elbows = num(fd.get('elbows'), 0);
      if (kind === 'water') {
        s.rise = num(fd.get('rise'), 0); s.fx = {};
        FX.forEach(function (f) { var n = num(fd.get('fx_' + f.k), 0); if (n > 0) s.fx[f.k] = Math.round(n); });
      } else s.rads = fd.getAll('rad');
      if (isNew) list.push(s);
      save(); draw();
    });
  }

  // ---------- heating view ----------
  // ---- hydraulic balancing: preset of thermostatic radiator valves ----
  // kv at xp 2 K from manufacturer data sheets
  var VALVES = {
    ran: { ua: 'Danfoss RA-N 15', steps: ['1', '2', '3', '4', '5', '6', '7', 'N'], kv: [0.04, 0.09, 0.16, 0.25, 0.36, 0.43, 0.52, 0.73] },
    vex: { ua: 'Heimeier V-exact II', steps: ['1', '2', '3', '4', '5', '6', '7', '8'], kv: [0.049, 0.090, 0.150, 0.265, 0.330, 0.470, 0.590, 0.670], cont: true }
  };
  var DP_VALVE = 10000;   // Pa на клапані найвіддаленішого радіатора
  function presetFor(v, kvNeed) {
    var k = v.kv;
    if (kvNeed > k[k.length - 1]) return { s: v.steps[k.length - 1], short: true };
    if (kvNeed <= k[0]) return { s: v.steps[0] };
    for (var i = 1; i < k.length; i++) {
      if (kvNeed <= k[i]) {
        if (!v.cont) return { s: v.steps[i] };
        var x = i + (kvNeed - k[i - 1]) / (k[i] - k[i - 1]);   // 1-based position between steps
        return { s: String(Math.ceil(x * 2) / 2).replace('.', ',') };
      }
    }
    return { s: v.steps[k.length - 1] };
  }
  function balanceRows(r) {
    var rows = [];
    if (r.branches && r.branches.length && r.branches[0].loss != null) r.branches.forEach(function (b) { rows.push({ id: b.id, name: b.name, ql: b.ql, loss: b.loss }); });
    else if (r.radPath) r.rooms.forEach(function (x) { if (x.rad > 0 && r.radPath[x.r.id] != null) rows.push({ id: x.r.id, name: x.r.name, ql: flowLs(x.rad / x.n), loss: r.radPath[x.r.id] }); });
    return rows;
  }
  // ---- comparison with another calculation (TechCON, Protech, the designer's project): room by room ----
  // The firm types the other program's room losses next to ours; within ±10 % is a match, over ±20 % needs a look.
  var REF_SRC = ['TechCON', 'Protech – Tepelné ztráty', 'DEK – Tepelné ztráty', 'TZB-info', 'Projektová dokumentace'];
  function refOf() { var R = S.heat.ref; return R && typeof R === 'object' ? R : {}; }
  function refCalc(hr) {
    var R = refOf(), rr = R.rooms || {};
    var rows = hr.rooms.map(function (x) { var t = num(rr[x.r.id], 0); return { r: x.r, our: x.q, their: t > 0 ? t : null, dev: t > 0 ? (x.q - t) / t : null }; });
    var got = rows.filter(function (x) { return x.their; }), tTot = num(R.total, 0);
    var our = got.length ? got.reduce(function (s, x) { return s + x.our; }, 0) : hr.total, their = got.length ? got.reduce(function (s, x) { return s + x.their; }, 0) : tTot;
    if (tTot > 0 && got.length === rows.length) their = tTot;   // the other program's own total wins when every room is typed
    if (tTot > 0 && !got.length) our = hr.total;
    return { src: R.src || '', rows: rows, got: got.length, n: rows.length, our: our, their: their, dev: their > 0 ? (our - their) / their : null,
      ok: got.filter(function (x) { return Math.abs(x.dev) <= 0.1; }).length, far: got.filter(function (x) { return Math.abs(x.dev) > 0.2; }).length };
  }
  function devChip(d) {
    if (d == null) return '';
    var a = Math.abs(d), col = a <= 0.1 ? '#1F5C38;background:#E3F1E8' : a <= 0.2 ? '#92400E;background:#FEF3C7' : '#B42318;background:#FDECEA';
    return '<span class="chip" style="color:' + col + '">' + (d > 0 ? '+' : d < 0 ? '−' : '') + Math.round(a * 100) + ' %</span>';
  }
  function refHtml(hr) {
    var R = refOf(), c = refCalc(hr), rr = R.rooms || {}, open = c.got > 0 || num(R.total, 0) > 0;
    return '<details class="card" id="hRef" style="padding:12px"' + (open ? ' open' : '') + '><summary style="font-weight:800;cursor:pointer">Звірка з іншим розрахунком' + (c.dev != null ? ' ' + devChip(c.dev) : '') + '</summary>' +
      '<p class="small muted" style="margin:8px 0">Маєте розрахунок цього ж будинку з TechCON, Protech чи від проєктанта? Впишіть його тепловтрати — побачите, де числа розходяться і чому.</p>' +
      '<label class="f">Чим рахували<input data-bind="heat.ref.src" data-text value="' + esc(c.src) + '" list="refSrc" placeholder="Напр.: TechCON"></label><datalist id="refSrc">' + REF_SRC.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      '<div class="list">' + c.rows.map(function (x) {
        return '<div class="li" style="gap:8px"><span class="grow" style="min-width:0"><span class="t">' + esc(x.r.name) + '</span><span class="s">у нас ' + czInt(x.our) + ' Вт</span></span>' + devChip(x.dev) +
          '<input data-bind="heat.ref.rooms.' + x.r.id + '" data-blank value="' + esc(rr[x.r.id] == null ? '' : rr[x.r.id]) + '" inputmode="numeric" placeholder="Вт" aria-label="' + esc(x.r.name) + ' — Вт за іншим розрахунком" style="width:84px;min-height:40px"></div>';
      }).join('') + '</div>' +
      bindInput('Разом за іншим розрахунком, Вт (якщо по кімнатах немає)', 'heat.ref.total', R.total == null ? '' : R.total, 'data-blank inputmode="numeric" placeholder="напр. 8450"') +
      (c.dev != null ? '<div class="dark-card" style="margin-top:8px"><div class="row-between"><span class="muted">' + (c.got ? 'Кімнати з числами (' + c.got + ' з ' + c.n + ')' : 'Будинок разом') + '</span><b>' + czInt(c.our) + ' / ' + czInt(c.their) + ' Вт</b></div>' +
        '<span class="small">Наш розрахунок ' + (Math.abs(c.dev) < 0.005 ? (c.src ? 'збігається з ' + esc(c.src) : 'збігається') : (c.dev > 0 ? 'більший на ' : 'менший на ') + Math.round(Math.abs(c.dev) * 100) + ' %' + (c.src ? ', ніж за ' + esc(c.src) : '')) +
        (c.got ? '. У межах ±10 %: ' + c.ok + ' з ' + c.got + (c.far ? ', понад ±20 %: ' + c.far : '') : '') + '.</span></div>' : '') +
      '<span class="hint">Звідки зазвичай різниця: мороз θe (−12 / −15 / −18 °C) і температури кімнат; внутрішні чи зовнішні розміри; теплові мости (ΔU<sub>tb</sub> чи ψ по стиках); повітрообмін n і щільність n50; підлога на ґрунті (U<sub>equiv</sub>); температура сусідніх і неопалюваних приміщень; чи віднято вікна від стін. Звірка йде в документ для клієнта.</span></details>';
  }
  function balanceHtml(r) {
    var rows = balanceRows(r);
    if (!rows.length) return '';
    var H = S.heat, vk = H.valve || 'ran', v = VALVES[vk], max = 0;
    rows.forEach(function (x) { max = Math.max(max, x.loss); });
    var short = false;
    var list = rows.map(function (x) {
      var dp = max - x.loss + DP_VALVE, q = x.ql * 3.6, kvNeed = q / Math.sqrt(dp / 100000), ps = presetFor(v, kvNeed);
      if (ps.short) short = true;
      return '<div class="li"><span class="grow"><span class="t">' + esc(x.name) + '</span><span class="s">' + Math.round(x.ql * 3600) + ' л/год · клапан бере ' + d1(dp / 1000) + ' кПа · kv ' + d2(kvNeed) + '</span></span><b class="big-num" style="font-size:22px;min-width:44px;text-align:right">' + ps.s + '</b></div>';
    }).join('');
    return '<section class="section"><span class="label">Налаштування клапанів радіаторів (вирівнювання)</span>' +
      '<label class="f">Термостатичний клапан<select data-bind="heat.valve">' + Object.keys(VALVES).map(function (k) { return '<option value="' + k + '"' + (k === vk ? ' selected' : '') + '>' + VALVES[k].ua + '</option>'; }).join('') + '</select></label>' +
      '<div class="list">' + list + '</div>' +
      (short ? '<div class="empty">Деяким радіаторам навіть повністю відкритого клапана замало — збільште трубу до них або поставте насос сильніше.</div>' : '') +
      '<span class="hint">Цифра — на яку позицію крутити вставку клапана (ключем або кільцем). Найдальший радіатор отримує найбільше відкриття, ближчі — менше, щоб усі гріли рівно. Розраховано для перепаду ' + d1(DP_VALVE / 1000) + ' кПа на найдальшому клапані; насос має давати ≈ ' + d1(r.pumpKpa / 9.81) + ' м. Значення kv — з технічних листів виробника (xp 2 K).' + (v.cont ? ' V-exact II налаштовується плавно — можна ставити й половинки.' : '') + '</span>' +
      '<button type="button" class="btn block" data-act="balProto">' + icon('doc', 18) + 'Протокол вирівнювання з підписом</button></section>';
  }
  // the balancing protocol of the linked job (Protokol o hydraulickém vyvážení): rows from this calculation,
  // set on site and signed in the job; an unsigned protocol of the same calculation is refreshed instead of a second one
  function balanceProto() {
    var jobId = PROJ.job_id || (curQ && Number(curQ.get('job'))) || 0;
    if (!jobId) { VI.toast('Привʼяжіть розрахунок до заявки — протокол зберігається в ній'); return saveDlg(); }
    var r = calcHeat(), rows = balanceRows(r);
    // the floor loops of every floor manifold: the flow to set on its flow meter (the loop with the highest resistance open)
    var fr = S.heat.rooms.some(function (x) { return fmode(x) !== 'none'; }) ? calcFloor() : null, fgs = fr && fr.groups ? fr.groups : [];
    var ploops = [].concat.apply([], fgs.map(function (g) {
      // one floor manifold per storey: the storey tells which manifold the loop is on
      var where = fgs.length > 1 && g.g !== 'all' ? ', ' + (Number(g.g) === -1 ? 'suterén' : (Number(g.g) + 1) + '. NP') : '';
      return g.lp.map(function (l) {
        return { room: 'Okruh ' + l.no + ' – ' + roomCz(l.r.name) + where, len: Math.round(l.len), dp: Math.round(l.kpa * 10) / 10, kv: l.kv ? Math.round(l.kv * 1000) / 1000 : null, calc: d2(l.ls * 60), set: d2(l.ls * 60) };
      });
    }));
    if (!rows.length && !ploops.length) throw new Error('Немає радіаторів з розрахованими трубами');
    var H = S.heat, v = VALVES[H.valve || 'ran'], max = rows.reduce(function (m, x) { return Math.max(m, x.loss); }, 0);
    var prow = rows.map(function (x) {
      var dp = max - x.loss + DP_VALVE, kvNeed = x.ql * 3.6 / Math.sqrt(dp / 100000), ps = presetFor(v, kvNeed);
      return { room: roomCz(x.name), q: Math.round(x.ql * 3600), dp: Math.round(dp / 100) / 10, kv: Math.round(kvNeed * 1000) / 1000, calc: ps.s, set: ps.s };
    });
    var F = S.floor, fpump = fr && ploops.length ? 'podlaha Δp-c, ' + d1(fr.pumpKpa / 9.81) + ' m' : '';
    var pump = (prow.length ? 'Δp-c, ' + d1(r.pumpKpa / 9.81) + ' m' + (r.flowM3h ? ', Q ≈ ' + d2(r.flowM3h) + ' m³/h' : '') : '') + (prow.length && fpump ? '; ' : '') + fpump;
    // the system as the calculation names it; one typed in the protocol by hand stays
    var SYS_AUTO = ['otopná soustava, dvoutrubková', 'otopná soustava, dvoutrubková, s podlahovým vytápěním', 'podlahové vytápění'];
    var system = prow.length && ploops.length ? 'otopná soustava, dvoutrubková, s podlahovým vytápěním' : ploops.length ? 'podlahové vytápění' : 'otopná soustava, dvoutrubková';
    return autosave().then(function () { return VI.api('GET', 'jobs/' + jobId); }).then(function (j) {
      var list = j.protocols || [], me = VI.me() || {}, st = me.settings || {};
      var old = list.find(function (x) { return x.kind === 'balance' && PROJ.id && String(x.calc_id) === String(PROJ.id) && !x.sign_client; });
      var p = Object.assign(old || { id: Math.random().toString(36).slice(2, 10), kind: 'balance', date: new Date().toISOString().slice(0, 10), source: '', p_fill: 1.5,
        tech: (me.user && me.user.name) || '', tech_cert: st.tech_cert || '', client_name: (j.client || {}).name || '', vent: '', result: '' }, {
        calc_id: PROJ.id ? String(PROJ.id) : '', system: old && old.system && SYS_AUTO.indexOf(old.system) < 0 ? old.system : system, valve: prow.length ? v.ua : '', dp_valve: DP_VALVE / 1000, pump: pump,
        t_flow: prow.length ? num(H.tf, 70) : num(F.tf, 35), t_return: prow.length ? num(H.tr, 55) : num(F.tr, 30), rows: prow, loops: ploops
      });
      if (old) p.result = p.vent === '1' ? 'ok' : '';
      var nl = list.filter(function (x) { return x.id !== p.id; }).concat([p]);
      return VI.api('PATCH', 'jobs/' + jobId, { protocols: nl }).then(function () {
        VI.toast(old ? 'Протокол оновлено з розрахунку' : 'Протокол створено — виставте клапани й підпишіть');
        location.hash = '#/job/' + jobId + '/protokol/' + p.id;
      });
    });
  }
  // the protocol of the first (functional) heating of the floor, filled from the calculation: the design supply, rooms, loops
  function zatopProto() {
    var jobId = PROJ.job_id || (curQ && Number(curQ.get('job'))) || 0;
    if (!jobId) { VI.toast('Привʼяжіть розрахунок до заявки — протокол зберігається в ній'); return saveDlg(); }
    var fr = calcFloor();
    if (!fr.rows.length) throw new Error('Немає кімнат з теплою підлогою');
    var F = S.floor, tmax = num(F.tf, 35), nR = fr.rows.length;
    var system = 'podlahové vytápění – ' + nR + ' ' + plCz(nR, 'místnost', 'místnosti', 'místností') + ', ' + fr.loops + ' ' + plCz(fr.loops, 'okruh', 'okruhy', 'okruhů') + ', trubka ' + (FPIPE[F.pipe] || FPIPE.pexa17)[1];
    return autosave().then(function () { return VI.api('GET', 'jobs/' + jobId); }).then(function (j) {
      var list = j.protocols || [], me = VI.me() || {}, st = me.settings || {};
      var old = list.find(function (x) { return x.kind === 'zatop' && PROJ.id && String(x.calc_id) === String(PROJ.id) && !x.sign_client; });
      var plan = VI.zatopPlan(tmax), prev = old && old.days || [];
      var p = Object.assign(old || { id: Math.random().toString(36).slice(2, 10), kind: 'zatop', date: new Date().toISOString().slice(0, 10), source: '', screed: 'cementový potěr', screed_date: '',
        start_date: new Date().toISOString().slice(0, 10), p_pour: 3, tech: (me.user && me.user.name) || '', tech_cert: st.tech_cert || '', client_name: (j.client || {}).name || '', vent: '', result: '' }, {
        calc_id: PROJ.id ? String(PROJ.id) : '', system: system, t_max: tmax,
        days: plan.map(function (d, i) { return prev[i] ? Object.assign(d, { real: prev[i].real == null ? '' : prev[i].real, note: prev[i].note || '' }) : d; })
      });
      if (old) p.result = p.vent === '1' && p.days.every(function (x) { return x.real !== '' && x.real != null; }) ? 'ok' : '';
      var nl = list.filter(function (x) { return x.id !== p.id; }).concat([p]);
      return VI.api('PATCH', 'jobs/' + jobId, { protocols: nl }).then(function () {
        VI.toast(old ? 'Протокол оновлено з розрахунку' : 'Протокол першого нагріву створено — впишіть дату стяжки');
        location.hash = '#/job/' + jobId + '/protokol/' + p.id;
      });
    });
  }
  function cityField() {
    var c = cityOf();
    return '<label class="f">Місто (клімат за ČSN 38 3350)<select data-bind="heat.city">' + CLIMATE.map(function (x) { return '<option' + (x[0] === c[0] ? ' selected' : '') + '>' + esc(x[0]) + '</option>'; }).join('') + '</select>' +
      '<span class="small muted">мороз для розрахунку ' + String(c[1]).replace('-', '−') + ' °C — найближче місто з таблиці</span></label>';
  }
  function heatHtml() {
    var H = S.heat, m = MAT[H.mat] || MAT.multi, r = calcHeat();
    // no radiator at all (every room on the floor or electric): there is no radiator network to lay out
    var noRad = !r.rooms.some(function (x) { return x.rad > 0; });
    var html = '<section class="card"><span class="label">Налаштування</span>' + matSelect('heat.mat', H.mat, true) +
      '<div class="grid3">' + bindInput('Подача, °C', 'heat.tf', H.tf) + bindInput('Зворот, °C', 'heat.tr', H.tr) + bindInput('Швидк., м/с', 'heat.vmax', H.vmax) + '</div>' +
      cityField() + '<label class="f">Будинок<select data-bind="heat.build">' + BUILD.map(function (b) { return '<option value="' + b.k + '"' + (b.k === H.build ? ' selected' : '') + '>' + esc(b.ua) + ' (~' + b.w + ' Вт/м²)</option>'; }).join('') + '</select></label>' +
      (H.rooms.some(isDetail) ? '<label class="f">Теплові мости ΔU<sub>tb</sub>, Вт/(м²·K) — для кімнат зі стінами й вікнами<select data-bind="heat.tb">' + TB.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === tbU() ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') + '</select></label>' + ventHtml() : '') +
      '<span class="hint">Конденсаційний котел / тепловий насос: 55/45 °C. Звичайний котел: 70/55 °C. Швидкість у трубах опалення 0,3–0,6 м/с і тертя до 150 Па/м — без шуму, насос невеликий.</span></section>';
    html += '<section class="section"><div class="row-between"><span class="label">Кімнати</span><button type="button" class="btn sm" data-act="roomAdd">' + icon('plus', 16) + 'Кімната</button></div>' +
      (r.rooms.length ? '<div class="list">' + r.rooms.map(function (x) {
        return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="roomEdit" data-id="' + x.r.id + '"><span class="grow"><span class="t">' + esc(x.r.name) + '</span><span class="s">' + num(x.r.area, 0) + ' м² · ' + num(x.r.t, 20) + ' °C · втрати ≈ ' + Math.round(x.q) + ' Вт' + (isDetail(x.r) ? ' · детально' : '') + '</span></span>' +
          (x.mode === 'only' || (x.mode === 'both' && !x.rad) ? '<span style="text-align:right"><b>тепла підлога</b><br><span class="small muted">' + (x.mode === 'both' ? 'радіатор не потрібен' : 'див. вкладку') + '</span></span>' :
          x.mode === 'both' ? '<span style="text-align:right"><b>підлога ' + Math.round(x.fl) + ' Вт</b><br><span class="small muted">+ ' + esc(x.ht ? x.ht.short : 'радіатор') + '</span></span>' :
          '<span style="text-align:right"><b' + (x.ht && !x.ht.ok ? ' style="color:#B42318"' : '') + '>' + (x.ht ? (x.n > 1 ? x.n + ' × ' : '') + esc(x.ht.short) : '—') + '</b><br><span class="small muted">' + (x.ht && x.ht.give ? 'дає ' + Math.round(x.ht.give * x.n) + ' Вт' : '') + '</span></span>') + '</button>';
      }).join('') + '</div>' : '<div class="empty">Додайте кімнати — площа й температура.<br><br><button type="button" class="btn" data-act="hExample">Показати приклад (квартира 3+1)</button></div>') +
      '<span class="hint">Тип нагрівача вибирається в кімнаті: панельний (тип-висота×довжина), рушникосушка (висота×ширина), секційний, конвектор або електричний. Розміри — за таблицями Korado Radik і Koralux Linear Classic для 75/65/20 °C, перераховані на ваші ' + num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C. Інший виробник — звірте з його таблицею.</span></section>';
    if (!r.rooms.length) return html;
    html += '<section class="dark-card"><div class="row-between"><span class="muted">Тепловтрати разом</span><b class="big-num" style="font-size:22px">' + d1(r.total / 1000) + ' кВт</b></div>' +
      (r.totalFl > 0 ? '<div class="row-between"><span class="muted">Радіатори / тепла підлога</span><b>' + d1(r.totalRad / 1000) + ' / ' + d1(r.totalFl / 1000) + ' кВт</b></div>' : '') +
      (r.totalEl > 0 ? '<div class="row-between"><span class="muted">Електричні обігрівачі (не від котла)</span><b>' + d1(r.totalEl / 1000) + ' кВт</b></div>' : '') +
      '<div class="row-between"><span class="muted">Котел (із запасом 10 %)</span><b>' + d1(r.boilerKw) + ' кВт</b></div>' +
      '<div class="row-between"><span class="muted">Витрата води</span><b>' + d2(r.flowM3h) + ' м³/год</b></div>' +
      '<div class="row-between"><span class="muted">Насос: напір ≈</span><b>' + d1(r.pumpKpa / 9.81) + ' м (' + Math.round(r.pumpKpa) + ' кПа)</b></div>' +
      '<span class="small muted">' + (r.totalRad > 0 ? 'Витрата й насос — для контуру радіаторів. ' : '') + 'До напору насоса додайте опір котла з його паспорта. Для котла з бойлером ГВП — потужність по бойлеру теж.</span></section>' +
      (r.totalFl > 0 && r.totalRad > 0 ? '<section class="card" style="border-color:#BFD3EE;background:#F4F8FD"><b>Радіатори + тепла підлога в одній системі</b><span class="small">' +
        (num(H.tf, 70) > num(S.floor.tf, 35) + 5 ? 'Радіатори — ' + num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C, підлога — ' + num(S.floor.tf, 35) + '/' + num(S.floor.tr, 30) + ' °C. Потрібен змішувальний вузол (клапан + насос) і запобіжний термостат для підлоги. Склад — у вкладці «Тепла підлога».'
          : 'Котел працює на низькій температурі (' + num(H.tf, 70) + ' °C) — підлогу можна підключити без змішування, але радіатори мають бути більші (програма вже порахувала їх на ' + num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C).') +
        '</span><button type="button" class="btn sm" data-act="mode" data-v="floor">До теплої підлоги</button></section>' : '') +
      refHtml(r) +
      modelCard('kotel', 'kotel', checksKotel) +
      (r.totalRad > 0 ? modelCard('pump', 'cerpadlo', checksPump(r.pumpKpa, r.flowM3h)) : '') +
      (r.rooms.some(function (x) { return x.rad > 0; }) ? '<details class="card" style="padding:12px"><summary style="font-weight:800;cursor:pointer">Моделі радіаторів по кімнатах (пошук і перевірка)</summary>' +
        r.rooms.filter(function (x) { return x.rad > 0; }).map(function (x) { return '<div class="section"><b>' + esc(x.r.name) + ' — треба ' + Math.round(x.rad / x.n) + ' Вт' + (x.n > 1 ? ' × ' + x.n : '') + '</b>' + modelCard('rad_' + x.r.id, 'radiator', checksRad(x)) + '</div>'; }).join('') + '</details>' : '') +
      (noRad ? '' : VI.seg([['simple', 'Простий'], ['manifold', 'Колектор'], ['sections', 'Ділянки']], H.input, 'hinput'));
    if (noRad) {
      if (r.rooms.length) html += '<div class="empty">Радіаторів у кімнатах немає — труби радіаторів не рахуються. Тепла підлога: труби, колектор і контури — на вкладці «Тепла підлога».<br><br><button type="button" class="btn" data-act="mode" data-v="floor">До теплої підлоги</button></div>';
    } else if (H.input === 'manifold') {
      html += '<p class="hint" style="margin:0">Від котла пара труб іде до колектора, від колектора — окрема пара (подача + зворот) до кожного радіатора. Довжину вказуйте в один бік.</p>' +
        '<label class="check"><input type="checkbox" data-bind="heat.mfPer"' + (H.mfPer ? ' checked' : '') + '> Окремий колектор на кожному поверсі</label>' +
        (H.mfPer ? mfGroupsHtml('heat', r) : bindInput('Від котла до колектора, м', 'heat.mfMain', num(H.mfMain, 5))) +
        '<section class="section"><span class="label">Лінії до радіаторів</span><div class="list">' + H.rooms.map(function (rm0, i) {
          if (split(rm0).rad <= 0) return '';
          var b = (r.branches || []).find(function (x) { return x.name === rm0.name; });
          return '<div class="li" style="flex-wrap:wrap"><span class="grow"><span class="t">' + esc(rm0.name) + (num(rm0.rads, 1) > 1 ? ' · ' + rm0.rads + ' рад.' : '') + '</span>' + (b ? '<span class="s">' + Math.round(b.ql * 3600) + ' л/год на радіатор</span>' : '') + '</span>' +
            '<input data-bind="heat.rooms.' + i + '.line" value="' + num(rm0.line, 6) + '" inputmode="decimal" aria-label="Довжина до радіатора, м" style="width:76px;min-height:40px"> <span class="small muted">м</span>' + (b ? chipD(m, b.sz, true) : '') + '</div>';
        }).join('') + '</div></section>' +
        (r.main && !r.per ? '<section class="dark-card"><div class="row-between"><span class="muted">Від котла до колектора</span><span class="chips">' + chipD(m, r.main.sz, true) + '</span></div>' +
          '<div class="row-between"><span class="muted">Колектор</span><b>' + (r.outs || 0) + ' виходів (подача + зворот)</b></div>' +
          '<span class="small muted">' + Math.round(r.qAll * 3600) + ' л/год · ' + d2(r.vMain) + ' м/с</span></section>' : '') +
        '<p class="hint">Кімнати з теплою підлогою підключаються до свого колектора — див. вкладку «Тепла підлога».</p>' + modelCard('kolHeat', 'kolektor', kolHeatChecks());
    } else if (H.input === 'simple') {
      html += '<div class="grid2">' + bindInput('Головна лінія, м (в один бік)', 'heat.main', H.main) + bindInput('До радіатора, м', 'heat.branch', H.branch) + '</div>' +
        '<section class="section"><span class="label">Труби (подача + зворот)</span><div class="list"><div class="li"><span class="grow"><span class="t">Головна</span><span class="s">' + Math.round(r.qAll * 3600) + ' л/год · ' + d2(r.vMain) + ' м/с</span></span>' + chipD(m, r.main.sz, true) + '</div>' +
        r.branches.map(function (b) { return '<div class="li"><span class="grow"><span class="t">' + esc(b.name) + '</span><span class="s">' + Math.round(b.ql * 3600) + ' л/год</span></span>' + chipD(m, b.sz, true) + '</div>'; }).join('') + '</div>' +
        '<span class="hint">Перехід (редукція) — у трійнику, де від головної відходить тонша труба до радіатора.</span></section>';
    } else {
      html += '<p class="hint" style="margin:0">Ділянки: від котла до розгалуження, далі гілки. На кінці ділянки — радіатори кімнат. Довжину вказуйте в один бік: програма рахує подачу і зворот.</p>';
      if (!H.sections.length) html += '<div class="empty">Ділянок ще немає</div>';
      html += H.sections.map(function (s) {
        var i = r.info && r.info[s.id], par = s.parent === '0' ? 'від котла' : 'від «' + ((H.sections.find(function (x) { return x.id === s.parent; }) || {}).name || '?') + '»';
        var rads = (s.rads || []).map(function (id) { var x = H.rooms.find(function (q) { return q.id === id; }); return x ? x.name : null; }).filter(Boolean);
        return '<button type="button" class="card" style="text-align:left;cursor:pointer" data-act="hEdit" data-id="' + s.id + '"><div class="row-between"><b style="font-size:16px">' + esc(s.name) + '</b><span class="muted small">' + esc(par) + ' · ' + num(s.length, 0) + ' м</span></div>' +
          (rads.length ? '<span class="small">Радіатори: ' + esc(rads.join(', ')) + '</span>' : '') +
          (i ? '<span class="chips">' + chipD(m, i.sz, true) + '</span><span class="small muted">' + Math.round(i.w) + ' Вт · ' + Math.round(i.ql * 3600) + ' л/год · ' + d2(i.v) + ' м/с · ' + Math.round(i.r) + ' Па/м</span>' + secRedHtml('heat', i) : '') + '</button>';
      }).join('') + '<button type="button" class="btn big block" data-act="hAdd">' + icon('plus', 20) + 'Додати ділянку</button>';
      if (r.reducers.length) html += '<section class="section"><span class="label">Де ставити переходи (редукції)</span><div class="list">' + r.reducers.map(function (x) {
        return '<div class="li"><span class="grow t">' + esc(x.at) + '</span><b>' + esc(dShort(m, x.c[0])) + ' → ' + esc(dShort(m, x.c[1])) + '</b></div>';
      }).join('') + '</div></section>';
    }
    html += balanceHtml(r);
    html += r.warn.map(function (w) { return '<div class="empty">' + esc(w) + '</div>'; }).join('') + bagHtml(eqBag(r.bag, 'heat'));
    return html + '<p class="hint">Тепловтрати — орієнтовні (за типом будинку). Для проєкту чи дотації потрібен точний розрахунок за ČSN EN 12831. Потужність радіаторів — за EN 442 (логарифмічний температурний напір, n = 1,3); тепла підлога — у своїй вкладці.</p>';
  }

  var U_LISTS = '<datalist id="uWallL"><option value="1.4" label="стара цегла 45 см без утеплення (типово)"><option value="0.8" label="панель без утеплення (типово)"><option value="0.3" label="норма ČSN (вимога)"><option value="0.25" label="рекомендовано / утеплено 12–15 см"><option value="0.15" label="пасивний"></datalist>' +
    '<datalist id="uWinL"><option value="2.7" label="старе дерев’яне подвійне (типово)"><option value="1.5" label="пластикове 2000-х"><option value="1.1" label="нове двошарове"><option value="0.8" label="тришарове"></datalist>' +
    '<datalist id="uRoofL"><option value="1.0" label="без утеплення (типово)"><option value="0.24" label="норма ČSN"><option value="0.16" label="рекомендовано"></datalist>' +
    '<datalist id="uFloorL"><option value="1.0" label="без утеплення (типово)"><option value="0.45" label="норма ČSN"><option value="0.3" label="рекомендовано"></datalist>';
  // the air of a room by ČSN EN 12831-1, as the worker reads it
  function ventText(v) {
    if (!v) return '';
    var w = ' ≈ ' + Math.round(v.q) + ' Вт';
    if (v.mode === 'hrv') return (v.vSup ? 'приплив ' + Math.round(v.vSup) + ' м³/год підігрітого до ' + d1(v.trec) + ' °C' : v.vTr ? 'витяжка ' + Math.round(v.vTr) + ' м³/год, повітря з сусідніх кімнат' : 'без припливу') + ' · інфільтрація ' + d1(v.vEnv) + ' м³/год' + w;
    return d1(v.n) + ' обміну на годину' + (v.vTr ? ' + повітря з сусідніх кімнат ' + v.vTr + ' м³/год' : '') + w;
  }
  function roomAir(r, n) {
    if (!isGeo(r)) return airOf(r, n);
    var c = planCtx(), q = VP.loss(r, c);
    return VP.airLoss({ name: r.name, V: q.vol, ti: num(r.t, 20), win: q.outOp, ext: q.outLen > 0 || q.outOp, n: n }, c);
  }
  function nField(r) {
    var own = VP.nOwn(r), auto = r.id && (isGeo(r) || num(r.area, 0) > 0) ? roomAir(r, null) : null;
    return fld(ventCfg().k === 'hrv' ? 'Приплив, разів/год (порожнє — авто)' : 'Повітрообмін, разів/год (порожнє — авто)', 'n', own == null ? '' : String(own).replace('.', ','), 'text', 'inputmode="decimal" placeholder="авто"') +
      '<span class="hint">Авто за ČSN EN 12831-1' + (auto && auto.q > 0 ? ' — тут ' + ventText(auto) : '') + '. Кімнати — 0,5; коридор, комора, WC без вікна — 0; ванна чи WC без вікна — повітря з сусідніх кімнат через витяжку (50 / 25 м³/год).</span>';
  }
  function nRead(fd, r) {
    var v = String(fd.get('n') == null ? '' : fd.get('n')).trim();
    if (v === '') { delete r.n; delete r.nSet; } else { r.n = Math.max(0, num(v, 0.5)); r.nSet = 1; }
  }
  var VENT = [['nat', 'Природна — вікна, витяжка у ванній'], ['hrv', 'Рекуперація — вентиляція з поверненням тепла']];
  function ventHtml() {
    var H = S.heat, v = ventCfg(), hrv = v.k === 'hrv';
    return '<label class="f">Вентиляція<select data-bind="heat.vent">' + VENT.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === v.k ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      (hrv ? '<datalist id="n50L"><option value="1.0" label="рекуперація, рекомендовано (рівень I)"><option value="0.8" label="рекуперація, рівень II"><option value="0.6" label="пасивний, рівень I"><option value="1.5" label="звичайне нове будівництво"></datalist>' +
        '<div class="grid2">' + bindInput('ККД рекуперації, %', 'heat.eta', Math.round(v.eta * 100), 'type="number" min="0" max="95" step="1"') + bindInput('Щільність n50, разів/год', 'heat.n50', String(v.n50).replace('.', ','), 'list="n50L"') + '</div>' +
        '<span class="hint">ККД — з паспорта установки при її витраті. n50 — з blower-door тесту; без нього ČSN 73 0540-2 рекомендує для будинку з рекуперацією 1,0 (рівень I) або 0,8 (рівень II). Свіже повітря приходить у кімнати підігрітим до ' + d1(tRec()) + ' °C, з ванни (50 м³/год) і WC (25 м³/год) — витяжка; щілинами (n50 × 0,05) — у кімнати із зовнішньою стіною.</span>' :
        '<span class="hint">ČSN EN 12831-1: у кімнатах 0,5 обміну повітря на годину; коридор, комора, WC без вікна — 0; ванна чи WC без вікна — повітря з сусідніх кімнат через витяжку. Окремій кімнаті можна задати свій обмін.</span>');
  }
  function roomDlg(r) {
    var isNew = !r;
    r = r || { id: uid(), name: RN('Кімната ' + (S.heat.rooms.length + 1)), area: 15, h: 2.6, t: 20, rads: 1, build: '' };
    var geo = !isNew && isGeo(r), uP = geo ? uPlan() : null, uR = r.U || {};
    VI.openDlg('<form><h2>' + (isNew ? 'Нова кімната' : esc(r.name)) + '</h2>' + fld('Назва', 'name', r.name, 'text', 'required') +
      (geo ? '<div class="grid2">' + fld('Світла висота, м', 'h', r.h, 'number', 'step="0.05" inputmode="decimal"') + fld('Темп., °C', 't', r.t, 'number', 'inputmode="numeric"') + '</div>' +
        '<span class="hint">Площа ' + d2(VP.area(r)) + ' м², поверх і довжини труб — з плану (кнопка «Розміри»). Ванна — 24 °C, кімнати — 20 °C, коридор — 15–18 °C.</span>' :
      '<div class="grid3">' + fld('Площа, м²', 'area', r.area, 'number', 'step="0.1" inputmode="decimal"') + fld('Висота, м', 'h', r.h, 'number', 'step="0.05" inputmode="decimal"') + fld('Темп., °C', 't', r.t, 'number', 'inputmode="numeric"') + '</div>' +
      '<span class="hint">Ванна — 24 °C, кімнати — 20 °C, коридор — 15–18 °C.</span>' +
      '<div class="grid2"><label class="f">Поверх<select name="level">' + levels().map(function (l) { return '<option value="' + l + '"' + (rLevel(r) === l ? ' selected' : '') + '>' + esc(levelShort(l)) + '</option>'; }).join('') + '</select></label>' +
      fld('Від котла / колектора, м', 'dist', r.dist == null ? '' : r.dist, 'number', 'step="0.5" inputmode="decimal" placeholder="авто"') + '</div>') +
      radTypeStyle() + '<div class="grid2"><label class="f">Тип нагрівача<select name="rt">' + RTYPES.map(function (x) { return '<option value="' + x[0] + '"' + (rtype(r) === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
      fld('Скільки штук у кімнаті', 'rads', r.rads, 'number', 'min="1" inputmode="numeric"') + '</div>' +
      radTypeFields(r) +
      '<details class="card" style="padding:12px"' + (Object.keys(roomFx(r)).length ? ' open' : '') + '><summary style="font-weight:800;cursor:pointer">Сантехніка в кімнаті (для води й каналізації)</summary><div class="list">' +
      FX.map(function (f) { return '<label class="li"><span class="grow">' + esc(f.ua) + '</span><input type="number" min="0" step="1" name="rfx_' + f.k + '" value="' + (num((r.fx || {})[f.k], 0) || '') + '" placeholder="0" style="width:76px;min-height:40px"></label>'; }).join('') + '</div></details>' +
      '<label class="f">Тепла підлога в кімнаті<select name="floor">' + [['none', 'Ні — лише нагрівач'], ['only', 'Лише тепла підлога'], ['both', 'Тепла підлога + нагрівач догріває']].map(function (o) { return '<option value="' + o[0] + '"' + (fmode(r) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      (geo ? '<details' + (Object.keys(uR).some(function (k) { return num(uR[k], 0) > 0; }) ? ' open' : '') + ' class="card" style="padding:12px"><summary style="font-weight:800;cursor:pointer">Інші U саме в цій кімнаті</summary>' +
        '<p class="hint">Порожнє — як у всьому плані (крок «Тип»). Заповніть, якщо тут, наприклад, нові вікна або утеплена стіна.</p>' + U_LISTS +
        '<div class="grid2">' + U_FIELDS.map(function (f) { return fld(f[1] + ', Вт/м²K', 'ru_' + f[0], num(uR[f[0]], 0) > 0 ? uR[f[0]] : '', 'number', 'step="0.01" min="0" inputmode="decimal" placeholder="' + d2(uP[f[0]]) + '"' + (f[2] ? ' list="' + f[2] + '"' : '')); }).join('') + '</div>' +
        '</details>' + nField(r) :
      '<label class="f">Тип стін / вікон<select name="build"><option value="">Як увесь будинок</option>' + BUILD.map(function (b) { return '<option value="' + b.k + '"' + (b.k === r.build ? ' selected' : '') + '>' + esc(b.ua) + '</option>'; }).join('') + '</select></label>' +
      '<details' + (isDetail(r) ? ' open' : '') + ' class="card" style="padding:12px"><summary style="font-weight:800;cursor:pointer">Детально: стіни, вікна, U (точніше)</summary>' +
      '<p class="hint">Якщо заповнити — програма рахує за ČSN EN 12831 (спрощено), а не за типом будинку. Площі — лише ті, що межують з вулицею, землею чи неопалюваним.</p>' +
      U_LISTS +
      '<div class="grid2">' + fld('Зовн. стіни, м² (без вікон)', 'aWall', r.aWall || '', 'number', 'step="0.1" inputmode="decimal"') + fld('U стін, Вт/м²K', 'uWall', r.uWall || 0.3, 'number', 'step="0.01" inputmode="decimal" list="uWallL"') + '</div>' +
      '<div class="grid2">' + fld('Вікна й двері, м²', 'aWin', r.aWin || '', 'number', 'step="0.1" inputmode="decimal"') + fld('U вікон', 'uWin', r.uWin || 1.2, 'number', 'step="0.01" inputmode="decimal" list="uWinL"') + '</div>' +
      '<div class="grid3">' + fld('Стеля / дах, м²', 'aRoof', r.aRoof || '', 'number', 'step="0.1" inputmode="decimal"') + fld('U стелі', 'uRoof', r.uRoof || 0.24, 'number', 'step="0.01" inputmode="decimal" list="uRoofL"') +
      '<label class="f">Над нею<select name="bRoof"><option value="1"' + (num(r.bRoof, 1) === 1 ? ' selected' : '') + '>вулиця</option><option value="0.5"' + (num(r.bRoof, 1) === 0.5 ? ' selected' : '') + '>неопал. горище</option></select></label></div>' +
      '<div class="grid3">' + fld('Підлога, м²', 'aFloor', r.aFloor || '', 'number', 'step="0.1" inputmode="decimal"') + fld('U підлоги', 'uFloor', r.uFloor || 0.45, 'number', 'step="0.01" inputmode="decimal" list="uFloorL"') +
      '<label class="f">Під нею<select name="bFloor"><option value="0.5"' + (num(r.bFloor, 0.5) === 0.5 ? ' selected' : '') + '>земля / підвал</option><option value="1"' + (num(r.bFloor, 0.5) === 1 ? ' selected' : '') + '>вулиця (проїзд)</option></select></label></div>' +
      nField(r) +
      '<span class="hint">Норми ČSN 73 0540-2: стіна 0,30 (рекоменд. 0,25), дах 0,24, підлога на землі 0,45, у неопалюване 0,60 Вт/м²K.</span></details>') +
      VI.dlgButtons('Зберегти', isNew ? '' : '<button type="button" class="btn danger" data-act="roomDel" data-id="' + r.id + '">Видалити</button>') + '</form>', function (fd) {
      r.name = fd.get('name'); r.h = num(fd.get('h'), 2.6); r.t = num(fd.get('t'), 20); r.rads = Math.max(1, Math.round(num(fd.get('rads'), 1))); trimRadAt(r);
      if (!geo) { r.area = num(fd.get('area'), 0); r.build = fd.get('build'); }
      readRadType(fd, r);
      r.floor = fd.get('floor') === 'none' ? false : fd.get('floor');
      r.fx = {}; FX.forEach(function (f) { var n = num(fd.get('rfx_' + f.k), 0); if (n > 0) r.fx[f.k] = Math.round(n); });
      VAR_RES = null;
      if (geo) {
        r.U = {}; U_FIELDS.forEach(function (f) { var v = num(fd.get('ru_' + f[0]), 0); if (v > 0) r.U[f[0]] = v; });
        if (!Object.keys(r.U).length) delete r.U;
        nRead(fd, r);
        syncArea(r);
      } else {
        r.level = num(fd.get('level'), 0);
        r.dist = String(fd.get('dist')).trim() === '' ? null : num(fd.get('dist'), 3);
        ['aWall', 'uWall', 'aWin', 'uWin', 'aRoof', 'uRoof', 'bRoof', 'aFloor', 'uFloor', 'bFloor'].forEach(function (k) { r[k] = num(fd.get(k), 0); });
        nRead(fd, r);
      }
      if (isNew) S.heat.rooms.push(r);
      save(); draw();
    });
  }

  // ---------- boiler view ----------
  function boilerHtml() {
    var B = S.boiler, r = calcBoiler();
    return '<section class="card"><span class="label">Хто живе</span>' + bindInput('Людей', 'boiler.people', B.people, 'type="number" min="1"') +
      '<label class="check"><input type="checkbox" data-bind="boiler.vana"' + (B.vana ? ' checked' : '') + '> Є ванна (наповнення ≈ 80 л гарячої)</label>' +
      '<label class="f">Як гріється<select data-bind="boiler.heat"><option value="night"' + (B.heat === 'night' ? ' selected' : '') + '>Електробойлер, нічний тариф (гріє 8 год)</option><option value="kotel"' + (B.heat === 'kotel' ? ' selected' : '') + '>Від котла / постійно (догріває швидко)</option></select></label></section>' +
      '<section class="dark-card"><span class="muted">Рекомендований об’єм</span><span style="font-weight:800;font-size:40px">' + r.size + ' л</span>' +
      '<div class="row-between"><span class="muted">Гарячої води (55 °C) на добу</span><b>' + r.dailyLow + '–' + r.daily + ' л</b></div>' +
      '<div class="row-between"><span class="muted">Пікове споживання (вечір)</span><b>' + r.peak + ' л</b></div>' +
      '<div class="row-between"><span class="muted">Енергія на нагрів бойлера</span><b>' + d1(r.kwh) + ' кВт·год</b></div>' +
      (B.heat === 'night' ? '<div class="row-between"><span class="muted">Потужність ТЕНа для 8 год</span><b>≥ ' + d1(r.kwNight) + ' кВт</b></div>'
        : '<div class="row-between"><span class="muted">Догрів за 1,5 год потребує</span><b>≈ ' + d1(r.kwFast) + ' кВт від котла</b></div>') + '</section>' +
      '<p class="hint">' + (B.heat === 'night' ? 'Нічний тариф: бойлер має вмістити всю добову потребу, бо вдень не догріває.' : 'З котлом бойлер догріває швидко, тому вистачає об’єму на вечірній пік.') +
      ' Норми: ČSN 06 0320 — 40–50 л/особу на добу в РД; душ ≈ 25 л, ванна ≈ 80 л води 55 °C.</p>' +
      modelCard('bojler', 'bojler', checksBojler) +
      '<button type="button" class="btn primary big block" data-act="boilerEst">' + icon('calc', 20) + 'Додати бойлер у кошторис</button>';
  }

  // ---------- examples ----------
  function waterExample() {
    var a = uid(), b = uid(), c = uid();
    S.water.sections = [
      { id: a, name: L10('Від лічильника до ванної'), parent: '0', length: 6, rise: 0, elbows: 3, fx: {} },
      { id: b, name: L10('Ванна кімната'), parent: a, length: 4, rise: 0, elbows: 2, fx: { umyv: 1, wc: 1, vana: 1, pracka: 1 } },
      { id: c, name: L10('Кухня'), parent: a, length: 5, rise: 0, elbows: 3, fx: { drez: 1, mycka: 1 } }
    ];
  }
  function heatExample() {
    var ids = [uid(), uid(), uid(), uid(), uid()];
    S.heat.rooms = [
      { id: ids[0], name: RN('Вітальня'), area: 22, h: 2.6, t: 20, rads: 2 },
      { id: ids[1], name: RN('Спальня'), area: 14, h: 2.6, t: 20, rads: 1 },
      { id: ids[2], name: RN('Дитяча'), area: 12, h: 2.6, t: 20, rads: 1 },
      { id: ids[3], name: RN('Кухня'), area: 9, h: 2.6, t: 20, rads: 1 },
      { id: ids[4], name: RN('Ванна'), area: 5, h: 2.6, t: 24, rads: 1 }
    ];
    var a = uid(), b = uid(), c = uid();
    S.heat.sections = [
      { id: a, name: L10('Від котла до коридору'), parent: '0', length: 4, elbows: 2, rads: [] },
      { id: b, name: L10('Ліва гілка'), parent: a, length: 8, elbows: 3, rads: [ids[0], ids[3]] },
      { id: c, name: L10('Права гілка'), parent: a, length: 10, elbows: 4, rads: [ids[1], ids[2], ids[4]] }
    ];
  }

  // ---------- add to estimate ----------
  // devices placed on the plan that no calculation counts yet: the heating expansion vessel (size from its calculation),
  // the buffer, the hydraulic separator, the pipes from the source to the tank's coil; water — filter and reducer
  var EXP_L = [8, 12, 18, 25, 35, 50, 80, 100, 140, 200];
  function eqItems(bag, part) {
    var has = function (re) { return bag.list().some(function (it) { return re.test(it.name); }); };
    if (part === 'heat') {
      if (eqPlaced('exp').length) {
        var need = expNeed(), sz = need ? EXP_L.find(function (v) { return v >= need; }) : null;
        bag.add('Розширювальний бак опалення' + (sz ? ' ' + sz + ' л' : ''), 'Expanzní nádoba ÚT' + (sz ? ' ' + sz + ' l' : ''), 'шт', 1, 'unit');
      }
      if (eqPlaced('buf').length) bag.add('Буферна (акумуляційна) ємність — об’єм за інструкцією теплового насоса', 'Akumulační nádrž – objem dle návodu tepelného čerpadla', 'шт', 1, 'unit');
      if (eqPlaced('hs').length) bag.add('Гідрострілка (гідравлічний розділювач)', 'Hydraulický vyrovnávač dynamických tlaků', 'шт', 1, 'valve');
      var tf = S.plan && !central() && Array.isArray(S.plan.eq) && eqPlaced('tank').length ? planRoutes().feeds.find(function (f) { return f.k === 'tank'; }) : null;
      if (tf) {
        // the coil of the tank: about 15 kW, the pipe sized like any other heating pipe
        var m = MAT[S.heat.mat] || MAT.multi, tm = (num(S.heat.tf, 70) + num(S.heat.tr, 55)) / 2, ps = pick(m, flowLs(15000), num(S.heat.vmax, 0.5), 0, RMAX, tm);
        addPipe(bag, m, ps.sz, 2 * tf.len * 1.1);
        fit(bag, m, 'elbow', ps.sz, 2 * routeElbows(tf));
      }
    }
    if (part === 'water') {
      var wr = waterRes(), main = wr.mainC || wr.main, M = waterMats(), d = main && main.sz ? ' ' + dShort(M.cold, main.sz) : '';
      if (eqPlaced('prv').length && !has(/^Редуктор тиску/)) bag.add('Редуктор тиску' + d + ' з манометром', 'Redukční ventil' + d + ' s manometrem', 'шт', 1, 'valve');
      if (eqPlaced('flt').length && !has(/^Фільтр механічний/)) bag.add('Фільтр механічний' + d + ' зі зворотним промиванням', 'Filtr mechanický' + d + ' s propíráním', 'шт', 1, 'valve');
    }
  }
  // the list of material on the screen is the same as in the estimate: with the devices placed on the plan
  function eqBag(bag, part) { if (S.plan && Array.isArray(S.plan.eq) && S.plan.eq.length) eqItems(bag, part); return bag; }
  function bagFor(mode) {
    var keep = S.mode; S.mode = mode;
    try { return currentBag(); } finally { S.mode = keep; }
  }
  function hasData(mode) {
    if (mode === 'water') return S.water.input === 'manifold' ? (S.water.lines || []).length > 0 : S.water.input === 'sections' ? S.water.sections.length > 0 : Object.keys(S.water.simple.fx).some(function (k) { return S.water.simple.fx[k] > 0; });
    if (mode === 'sewer') return Object.keys(S.sewer.fx).some(function (k) { return S.sewer.fx[k] > 0; });
    if (mode === 'heat') return S.heat.rooms.some(function (r) { return split(r).rad > 0; }) || !!model('kotel') || ['exp', 'buf', 'hs'].some(function (k) { return eqPlaced(k).length > 0; });
    if (mode === 'floor') return S.heat.rooms.some(function (r) { return fmode(r) !== 'none'; });
    if (mode === 'boiler') return !!model('bojler');
    return false;
  }
  var PARTS = [['water', 'Вода'], ['sewer', 'Каналізація'], ['heat', 'Опалення (радіатори, котел)'], ['floor', 'Тепла підлога'], ['boiler', 'Бойлер']];
  function wholeDlg(jobId) {
    VI.openDlg('<form><h2>Весь об’єкт у кошторис</h2><p class="hint" style="margin:0">Позначте, що додати. Однакові позиції з різних розділів складаються разом.</p>' +
      PARTS.map(function (p) { return '<label class="check"><input type="checkbox" name="part" value="' + p[0] + '"' + (hasData(p[0]) ? ' checked' : '') + '> ' + p[1] + '</label>'; }).join('') +
      '<label class="check" style="border-top:1px solid var(--line2);padding-top:8px"><input type="checkbox" name="works" checked> Роботи за нормо-годинами (' + VI.kc(window.VI_NORMS.rate()) + '/год)</label>' +
      VI.dlgButtons('Далі') + '</form>', function (fd) {
      var parts = fd.getAll('part');
      if (!parts.length) throw new Error('Нічого не вибрано');
      var all = new Bag(), ops = [];
      parts.forEach(function (m) { bagFor(m).list().forEach(function (it) { all.add(it.name, it.name_cz, it.unit, it.qty, it.group); }); if (fd.get('works')) ops = ops.concat(opsFor(m)); });
      return toEstimate(jobId, all, ops).then(function () { return 'keep'; });
    });
  }
  function currentBag() {
    if (S.mode === 'plan') {
      var all = new Bag();
      ['water', 'sewer', 'heat', 'floor', 'boiler'].forEach(function (m) { if (hasData(m)) bagFor(m).list().forEach(function (it) { all.add(it.name, it.name_cz, it.unit, it.qty, it.group); }); });
      return all;
    }
    if (S.mode === 'water') { var wb = (S.water.input === 'simple' ? calcWaterSimple() : S.water.input === 'manifold' ? calcWaterManifold() : calcWaterSections()).bag; eqItems(wb, 'water'); return wb; }
    if (S.mode === 'heat') {
      var hb = calcHeat().bag, kt = model('kotel'), pm = model('pump');
      if (kt) hb.add('Котел ' + kt.name, 'Kotel ' + kt.name, 'шт', 1, 'unit');
      if (pm) hb.add('Насос ' + pm.name, 'Oběhové čerpadlo ' + pm.name, 'шт', 1, 'valve');
      eqItems(hb, 'heat');
      return hb;
    }
    if (S.mode === 'sewer') return calcSewer().bag;
    if (S.mode === 'tools') return TOOL_BAG || new Bag();   // the material of the open tool (heat pump, gas, rainwater…)
    if (S.mode === 'floor') { var fb = calcFloor().bag, pf = model('pumpFloor'); if (pf) fb.add('Насос / змішувальний вузол ' + pf.name, 'Čerpadlo / směšovací skupina ' + pf.name, 'шт', 1, 'valve'); return fb; }
    var r = calcBoiler(), bag = new Bag();
    var bm = model('bojler');
    bag.add(bm ? 'Бойлер ' + bm.name : 'Бойлер ' + r.size + ' л', bm ? 'Ohřívač vody ' + bm.name : 'Ohřívač vody (bojler) ' + r.size + ' l', 'шт', 1, 'unit');
    bag.add('Запобіжний клапан для бойлера', 'Pojistný ventil k bojleru', 'шт', 1, 'valve');
    bag.add('Розширювальний бак для ГВП', 'Expanzní nádoba pro TV', 'шт', 1, 'other');
    return bag;
  }
  // ops — work by norm-hours ([operation, quantity], norms.js); by default from the open section
  function toEstimate(jobId, bagIn, opsIn) {
    var bag = bagIn || currentBag(), items = bag && bag.list(), ops = opsIn || (bagIn ? [] : opsFor(S.mode));
    if (!items || !items.length) throw new Error('Немає що додавати');
    function go(id) {
      return Promise.all([VI.api('GET', 'jobs/' + id), VI.api('GET', 'catalog'), VI.api('GET', 'stock')]).then(function (r) {
        var job = r[0], cat = r[1], stock = r[2], list = job.items.slice();
        items.forEach(function (it) {
          var q = it.unit === 'м' ? Math.ceil(it.qty) : Math.round(it.qty);
          var st = stock.find(function (s) { return s.name === it.name || (s.name_cz && s.name_cz === it.name_cz); });
          var c = fuzzyFind(cat.filter(function (s) { return s.kind === 'mat' && s.price; }), it) || cat.find(function (s) { return s.kind === 'mat' && (s.name === it.name || (s.name_cz && s.name_cz === it.name_cz)); });
          var ex = list.find(function (x) { return x.kind === 'mat' && x.name === it.name; });
          if (ex) ex.qty += q;
          else list.push({ kind: 'mat', name: it.name, name_cz: it.name_cz, unit: it.unit, qty: q, price: (st && st.price) || (c && c.price) || 0, stock_id: st ? st.id : null });
        });
        var works = window.VI_NORMS.works(ops);
        window.VI_NORMS.merge(list, works);
        return VI.api('PATCH', 'jobs/' + id, { items: list }).then(function () { return works.length; });
      }).then(function (nw) { VI.toast('Додано в кошторис: матеріали' + (nw ? ' і роботи за нормо-годинами' : '') + '. Впишіть ціни, де «ціна?».'); location.hash = '#/job/' + id + '/estimate'; });
    }
    if (jobId) return go(jobId);
    pendingBag = bag; pendingOps = ops;
    return Promise.all([VI.api('GET', 'jobs?status=new'), VI.api('GET', 'jobs?status=planned')]).then(function (r) {
      var jobs = r[0].concat(r[1]);
      VI.openDlg('<form><h2>У кошторис якої заявки?</h2>' + (jobs.length ? '<div class="pick">' + jobs.map(function (j) {
        return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="toJob" data-id="' + j.id + '"><span class="grow"><span class="t">' + esc(j.client_name || 'Клієнт') + '</span><span class="s">' + esc([j.title, j.address].filter(Boolean).join(' · ')) + '</span></span></button>';
      }).join('') + '</div>' : '<p class="muted">Немає відкритих заявок.</p>') +
        '<div class="btns"><button type="button" class="btn" data-close>Скасувати</button><a class="btn primary" href="#/job/new?then=estimate">Нова заявка</a></div></form>');
    });
  }

  // ======================================================================
  // SEWER — ČSN EN 12056-2 (systém I) + ČSN 75 6760
  // Qww = K·√ΣDU; якщо Qww < DUmax → DUmax.
  // ======================================================================
  var DU = [
    { k: 'umyvatko', ua: 'Маленький умивальник', du: 0.3, dn: 40 },
    { k: 'umyv', ua: 'Умивальник', du: 0.5, dn: 40 },
    { k: 'bidet', ua: 'Біде', du: 0.5, dn: 40 },
    { k: 'pisoar', ua: 'Пісуар', du: 0.5, dn: 50 },
    { k: 'sprcha', ua: 'Душ (піддон без пробки / трап)', du: 0.6, dn: 50 },
    { k: 'sprchaz', ua: 'Душовий піддон з пробкою', du: 0.8, dn: 50 },
    { k: 'vana', ua: 'Ванна', du: 0.8, dn: 50 },
    { k: 'drez', ua: 'Кухонна мийка', du: 0.8, dn: 50 },
    { k: 'mycka', ua: 'Посудомийка', du: 0.8, dn: 50 },
    { k: 'pracka', ua: 'Пральна машина (до 6 кг)', du: 0.8, dn: 50 },
    { k: 'vpust50', ua: 'Трап у підлозі DN 50', du: 0.8, dn: 50 },
    { k: 'vpust70', ua: 'Трап у підлозі DN 70', du: 1.5, dn: 70 },
    { k: 'vylevka', ua: 'Технічна мийка (výlevka)', du: 1.5, dn: 70 },
    { k: 'wc45', ua: 'Унітаз, бачок до 4,5 л', du: 1.8, dn: 100, wc: true },
    { k: 'wc75', ua: 'Унітаз, бачок до 7,5 л', du: 2.0, dn: 100, wc: true },
    { k: 'wc9', ua: 'Унітаз, бачок 9 л', du: 2.5, dn: 100, wc: true }
  ];
  var DUK = {}; DU.forEach(function (d) { DUK[d.k] = d; });
  var K_LIST = [[0.5, 'Квартира, будинок, офіс (0,5)'], [0.7, 'Готель, школа, ресторан (0,7)'], [1.0, 'Громадські туалети (1,0)']];
  // нев'язані (без вентиляції) підключення: Qmax, макс. довжина, мін. ухил
  var CONN = [{ dn: 40, q: 0.5, len: 4, slope: 3 }, { dn: 50, q: 0.8, len: 6, slope: 3 }, { dn: 70, q: 1.5, len: 6, slope: 2 }, { dn: 100, q: 2.5, len: 6, slope: 2 }];
  // збірне (svodné) при заповненні 70 %: Qmax [л/с] за ухилом
  var SVOD = { 1: [1.7, 2.5, 4.2, 6.8, 12.8, 23.7], 1.5: [2.0, 3.0, 5.1, 8.3, 15.7, 29.1], 2: [2.4, 3.5, 5.9, 9.6, 18.2, 33.6], 2.5: [2.6, 3.9, 6.7, 10.8, 20.3, 37.6], 3: [2.9, 4.3, 7.3, 11.8, 22.3, 41.2], 3.5: [3.1, 4.7, 7.9, 12.8, 24.1, 44.5], 4: [3.3, 5.0, 8.4, 13.7, 25.8, 47.6], 4.5: [3.5, 5.3, 8.9, 14.5, 27.3, 50.5], 5: [3.7, 5.6, 9.4, 15.3, 28.8, 53.3] };
  var SVOD_DN = [70, 90, 100, 125, 150, 200];
  var RAIN_OUT = [[70, 2.0], [100, 3.0], [125, 6.0], [150, 9.0]];
  function htName(dn) { return { 40: 'HT 40', 50: 'HT 50', 70: 'HT 75', 90: 'HT 90', 100: 'HT 110', 125: 'KG 125', 150: 'KG 160', 200: 'KG 200' }[dn] || 'DN ' + dn; }
  function kgName(dn) { return { 100: 'KG 110', 125: 'KG 125', 150: 'KG 160', 200: 'KG 200', 70: 'KG 110', 90: 'KG 110' }[dn] || 'KG DN ' + dn; }

  function calcSewer() {
    var W = S.sewer, K = num(W.k, 0.5), bag = new Bag(), res = { rows: [], warn: [], bag: bag };
    var sum = 0, max = 0, n = 0, hasWc = false, minSvod = 0;
    DU.forEach(function (d) {
      var c = num(W.fx[d.k], 0);
      if (!(c > 0)) return;
      sum += d.du * c; max = Math.max(max, d.du); n += c;
      if (d.wc) hasWc = true;
      if (d.wc) minSvod = Math.max(minSvod, 100);
      if (d.k === 'vana' || d.k === 'drez' || d.k === 'pisoar') minSvod = Math.max(minSvod, 70);
      res.rows.push({ d: d, n: c });
    });
    res.sum = sum; res.max = max;
    if (!n) return res;
    var q = K * Math.sqrt(sum);
    res.qRaw = q; res.q = Math.max(q, max);
    // stoupačka (odpadní potrubí): не менша за найбільше підключення; з унітазом — DN 100
    var biggest = res.rows.reduce(function (m, r) { return Math.max(m, r.d.dn); }, 0);
    res.stack = Math.max(biggest, hasWc ? 100 : 70);
    // svodné
    var slope = SVOD[num(W.slope, 2)] ? num(W.slope, 2) : 2;
    var qr = num(W.roof, 0) * 0.03;          // дощ із даху (окремо, якщо роздільна)
    res.qr = qr;
    var qTot = res.q;                          // splašky — окремо від дощу (oddílná)
    var idx = SVOD_DN.findIndex(function (dn, i) { return SVOD[slope][i] >= qTot && dn >= Math.max(minSvod, 100); });
    res.svod = idx >= 0 ? SVOD_DN[idx] : SVOD_DN[SVOD_DN.length - 1];
    res.svodQ = idx >= 0 ? SVOD[slope][idx] : null;
    res.slope = slope;
    if (idx < 0) res.warn.push('Збірна труба: потрібен більший ухил або фахівець.');
    if (qr > 0) { var rp = RAIN_OUT.find(function (x) { return x[1] >= qr; }); res.rainDn = rp ? rp[0] : null; }
    // matеріали
    var conn = num(W.conn, 1.5), stack = num(W.stack, 3), main = num(W.main, 8);
    res.rows.forEach(function (r) {
      var c = CONN.find(function (x) { return x.dn >= r.d.dn && x.q >= r.d.du; }) || CONN[CONN.length - 1];
      r.conn = c;
      bag.add('Труба ' + htName(c.dn) + ' (каналізація)', 'Trubka ' + htName(c.dn), 'м', r.n * conn * 1.1, 'pipe');
      bag.add('Коліно ' + htName(c.dn) + ' 87°', 'Koleno ' + htName(c.dn) + ' 87°', 'шт', r.n, 'fit');
      bag.add('Коліно ' + htName(c.dn) + ' 45°', 'Koleno ' + htName(c.dn) + ' 45°', 'шт', r.n, 'fit');
      var into = res.stack;
      bag.add('Відгалуження (odbočka) ' + htName(into) + '/' + htName(c.dn).replace(/^(HT|KG) /, '') + ' 45°', 'Odbočka ' + htName(into) + '/' + htName(c.dn).replace(/^(HT|KG) /, '') + ' 45°', 'шт', r.n, 'fit');
    });
    bag.add('Труба ' + htName(res.stack) + ' (стояк)', 'Trubka ' + htName(res.stack) + ' (odpadní potrubí)', 'м', stack * 1.1, 'pipe');
    bag.add('Ревізія (čisticí tvarovka) ' + htName(res.stack), 'Čisticí tvarovka ' + htName(res.stack), 'шт', 1, 'fit');
    bag.add(W.roofVent ? 'Вихід вентиляції на дах' : 'Аератор (přivzdušňovací ventil) ' + htName(res.stack), W.roofVent ? 'Větrací hlavice / prostup střechou' : 'Přivzdušňovací ventil ' + htName(res.stack), 'шт', 1, 'valve');
    bag.add('Труба ' + kgName(res.svod) + ' (у землі / під підлогою)', 'Trubka ' + kgName(res.svod) + ' (svodné)', 'м', main * 1.1, 'pipe');
    bag.add('Коліно ' + kgName(res.svod) + ' 45°', 'Koleno ' + kgName(res.svod) + ' 45°', 'шт', 2, 'fit');
    bag.add('Перехід HT→KG ' + htName(res.stack).replace('HT ', '') , 'Přechod HT/KG ' + htName(res.stack).replace('HT ', ''), 'шт', 1, 'fit');
    return res;
  }

  function sewerHtml() {
    var W = S.sewer, r = calcSewer();
    var html = '<section class="card"><span class="label">Налаштування</span><label class="f">Тип будинку<select data-bind="sewer.k">' + K_LIST.map(function (k) { return '<option value="' + k[0] + '"' + (num(W.k, 0.5) === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label></section>' +
      '<section class="section"><span class="label">1. Що зливає воду</span><div class="list">' + DU.map(function (d) { return counter('sewer.fx.' + d.k, W.fx[d.k], d.ua, d.du + ' л/с · підключення від DN ' + d.dn); }).join('') + '</div></section>' +
      '<section class="section"><span class="label">2. Довжини</span><div class="grid3">' + bindInput('До приладу, м', 'sewer.conn', W.conn) + bindInput('Стояк, м', 'sewer.stack', W.stack) + bindInput('Збірна, м', 'sewer.main', W.main) + '</div>' +
      '<label class="f">Ухил збірної труби<select data-bind="sewer.slope">' + Object.keys(SVOD).map(function (k) { return '<option value="' + k + '"' + (String(num(W.slope, 2)) === k ? ' selected' : '') + '>' + String(k).replace('.', ',') + ' % (' + Math.round(num(k, 0) * 10) + ' мм на 1 м)</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input type="checkbox" data-bind="sewer.roofVent"' + (W.roofVent ? ' checked' : '') + '> Стояк виходить на дах (вентиляція). Якщо ні — ставимо аератор.</label>' +
      bindInput('Площа даху для дощової води, м² (0 — не рахувати)', 'sewer.roof', W.roof) + '</section>';
    if (!r.rows.length) return html + '<div class="empty">Додайте хоча б один прилад</div>';
    html += '<section class="dark-card"><span class="muted">Розрахунковий стік (Qww = K·√ΣDU)</span><span style="font-weight:800;font-size:32px">' + d2(r.q) + ' л/с</span>' +
      '<span class="small muted">ΣDU = ' + d2(r.sum) + ' · K = ' + num(W.k, 0.5) + (r.qRaw < r.max ? ' · менше за найбільший прилад, тому беремо ' + r.max + ' л/с' : '') + '</span>' +
      '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Стояк</span><b>' + htName(r.stack) + '</b></div>' +
      '<div class="row-between"><span class="muted">Збірна (ухил ' + String(r.slope).replace('.', ',') + ' %)</span><b>' + kgName(r.svod) + (r.svodQ ? ' · до ' + r.svodQ + ' л/с' : '') + '</b></div>' +
      '<div class="row-between"><span class="muted">Підключення будинку до вулиці</span><b>не менше KG 160 (DN 150)</b></div>' +
      (r.qr ? '<div class="row-between"><span class="muted">Дощ з даху ' + d2(r.qr) + ' л/с</span><b>' + (r.rainDn ? 'ринва DN ' + r.rainDn : 'кілька водостоків') + '</b></div>' : '') + '</section>' +
      '<section class="section"><span class="label">Труба до кожного приладу (без вентиляції)</span><div class="list">' + r.rows.map(function (x) {
        return '<div class="li"><span class="grow"><span class="t">' + esc(x.d.ua) + (x.n > 1 ? ' × ' + x.n : '') + '</span><span class="s">ухил ≥ ' + x.conn.slope + ' % · довжина ≤ ' + x.conn.len + ' м</span></span><b>' + htName(x.conn.dn) + '</b></div>';
      }).join('') + '</div><span class="hint">Без вентиляції: не більше 3 колін понад 67,5°. Довше або більше колін — підключення з вентиляцією чи аератор. Унітаз — завжди DN 100 (HT 110).</span></section>' +
      r.warn.map(function (w) { return '<div class="empty">' + esc(w) + '</div>'; }).join('') + bagHtml(r.bag) +
      '<p class="hint">Норми: ČSN EN 12056-2, ČSN 75 6760. Швидкість у збірній трубі має бути 0,7–5 м/с. Роздільна система: дощ іде окремо від стічних вод.</p>';
    return html;
  }

  // ======================================================================
  // FLOOR HEATING — ČSN EN 1264-2 (heat output) and -3 (design): type A, the pipes in a screed 45 mm above them (λ 1,2)
  // ======================================================================
  var FPIPE = { pexa17: ['PE-Xa 17×2', 'PE-Xa 17×2'], pexa16: ['PE-Xa 16×2', 'PE-Xa 16×2'], pert16: ['PE-RT 16×2', 'PE-RT 16×2'], multi16: ['Металопластик 16×2', 'Vícevrstvá 16×2'] };
  // q = KH·ΔθH, KH = B·aB·aT^mT·aD^mD (aU^mU = 1 at 45 mm of screed). B = 6,7 W/(m²K) is the PE-X pipe (λ 0,35, wall 2 mm);
  // PE-RT and multilayer pipes conduct as well or better, so it stays on the safe side. Tables: EN 1264-2, annex A.
  var EN_RB = [0, 0.05, 0.1, 0.15];                              // Rλ,B of the floor covering, m²K/W
  var EN_AT = [1.23, 1.188, 1.156, 1.134];                       // aT by Rλ,B
  var EN_T = [0.05, 0.075, 0.1, 0.15, 0.2, 0.225, 0.3, 0.375];   // spacing T, m
  var EN_AD = [[1.013, 1.013, 1.012, 1.011], [1.021, 1.019, 1.016, 1.014], [1.029, 1.025, 1.022, 1.018], [1.04, 1.034, 1.029, 1.024],
    [1.046, 1.04, 1.035, 1.03], [1.049, 1.043, 1.038, 1.033], [1.053, 1.049, 1.044, 1.039], [1.056, 1.051, 1.046, 1.042]];   // aD by T × Rλ,B
  // limit curves (su/λE = 0,0375): qG = φ·BG·(ΔθH/φ)^nG — where the floor surface reaches θF,max (φ = ((θF,max − θi)/9)^1,1)
  var EN_GT = [0.05, 0.1, 0.15, 0.2, 0.225, 0.3, 0.375], EN_BG = [100, 89.3, 76.3, 63.1, 56.5, 36.4, 18.2], EN_NG = [0, 0.033, 0.076, 0.123, 0.146, 0.245, 0.405];
  function lerp(xs, ys, x) {
    if (x <= xs[0]) return ys[0];
    for (var i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (x - xs[i - 1]) / (xs[i] - xs[i - 1]) * (ys[i] - ys[i - 1]);
    return ys[ys.length - 1];
  }
  function enKH(T, Rb, D) {
    var aB = (1 / 10.8 + 0.045) / (1 / 10.8 + 0.045 / 1.2 + Rb), aT = lerp(EN_RB, EN_AT, Rb);
    var aD = lerp(EN_T, EN_AD.map(function (row) { return lerp(EN_RB, row, Rb); }), T);
    return 6.7 * aB * Math.pow(aT, 1 - T / 0.075) * Math.pow(aD, 250 * (D - 0.02));
  }
  // the most a floor gives without a too warm surface: where q = KH·ΔθH meets the limit curve
  function enLimit(T, KH, phi) {
    var BG = lerp(EN_GT, EN_BG, T), nG = lerp(EN_GT, EN_NG, T), dh = phi * Math.pow(BG / KH, 1 / (1 - nG));
    return { dh: dh, q: KH * dh };
  }
  // ΔθH (logarithmic) of the water dv = θV − θi above the room, cooling by σ in the loop
  function enDh(dv, sig) { return dv > sig + 1e-6 && sig > 0 ? sig / Math.log(dv / (dv - sig)) : sig > 0 ? 0 : Math.max(0, dv); }
  // the cooling σ in a loop that gives ΔθH; Infinity — the water is too cold for it
  function enSig(dv, dh) {
    if (!(dh > 0)) return 0;
    if (dh >= dv - 1e-6) return Infinity;
    var lo = 1e-6, hi = dv - 1e-9;
    for (var i = 0; i < 60; i++) { var m = (lo + hi) / 2; if (enDh(dv, m) > dh) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  // θV − θi that gives ΔθH with the cooling σ
  function enDv(dh, sig) { return sig + sig / (Math.exp(sig / dh) - 1); }
  // floor coverings (EN 1264-3: the design takes Rλ,B = 0,10, in bathrooms 0; 0,15 at most)
  var FCOV = { tile: ['Плитка, камінь', 0.02], lam: ['Ламінат, вініл', 0.07], wood: ['Паркет, дошка', 0.1], carpet: ['Ковролін', 0.15] };
  function wetRoom(r) { var fx = r.fx || {}; return num(r.t, 20) >= 23 || num(fx.vana, 0) > 0 || num(fx.sprcha, 0) > 0; }
  function fcov(r) {
    if (r.fcov === 'own') return { k: 'own', R: Math.max(0, Math.min(0.15, num(r.frb, 0.1))) };
    if (FCOV[r.fcov]) return { k: r.fcov, R: FCOV[r.fcov][1] };
    return { k: 'auto', R: wetRoom(r) ? 0 : 0.1 };
  }
  var FSP = [0.25, 0.2, 0.15, 0.1];   // spacings tried, widest first (0,30 m only when chosen)
  function fD() { return S.floor.pipe === 'pexa17' ? 0.017 : 0.016; }
  // the floor of a room at the system's supply: for each spacing KH, the limit and what it gives with the design cooling
  function floorEv(r) {
    var F = S.floor, ti = num(r.t, 20), tv = num(F.tf, 35), sd = Math.max(1, tv - num(F.tr, 30)), dv = tv - ti, cv = fcov(r);
    var tmax = floorTmax(r), phi = Math.pow(Math.max(0.5, tmax - ti) / 9, 1.1), avail = enDh(dv, sd), own = num(r.fsp, 0);
    var list = own >= 50 && own <= 300 ? [own / 1000] : FSP;
    return { ti: ti, tv: tv, sd: sd, dv: dv, cov: cv, tmax: tmax, phi: phi, avail: avail, own: own >= 50 && own <= 300, ev: list.map(function (T) {
      var KH = enKH(T, cv.R, fD()), lim = enLimit(T, KH, phi);
      return { T: T, KH: KH, qG: lim.q, qMax: Math.max(0, Math.min(lim.q, KH * avail)) };
    }) };
  }
  // what the floor of a room gives at most (W): the narrowest spacing (or the chosen one), 85 % of the area with pipes
  function floorCap(r) { var e = floorEv(r), x = e.ev[e.ev.length - 1]; return num(r.area, 0) * 0.85 * x.qMax; }
  // where the loops of a room start: by its wall nearest to the floor manifold (none — the heat source)
  function floorAt(r) {
    if (!isGeo(r)) return null;
    var fm = central() ? null : mfFor('mff', rLevel(r)), fo = fm || srcAt();
    return fo ? VP.closestIn(r, fo, 0.075) : null;
  }
  var LOOP_MEMO = {}, LOOP_N = 0;
  function loopLay(r, at, T, n) {
    var k = JSON.stringify([r.g, at, T, n, r.fpat || 'spiral']);
    if (!LOOP_MEMO[k]) {
      if (++LOOP_N > 400) { LOOP_MEMO = {}; LOOP_N = 1; }
      LOOP_MEMO[k] = VP.floorLoops(r, { at: at, T: T, n: n, pat: r.fpat === 'meander' ? 'meander' : 'spiral' });
    }
    return LOOP_MEMO[k];
  }
  var LOOP_C = ['#C2410C', '#1D5FA8', '#15803D', '#7C3AED', '#B45309', '#0F766E', '#BE185D', '#4D7C0F'];
  // ---- insulation under the pipes: ČSN EN 1264-4, tab. 1 (values in plan.js r1264) ----
  // R under the pipes = the system board (R from its data sheet, 0,75 typical for 30–35 mm EPS) + the insulation layers
  // of the floor composition («Підлога з шарів»); what is missing is added as EPS 150 S (λ 0,035) in standard thicknesses.
  var FH_BELOW = { heat: 'Опалюване приміщення', unh: 'Неопалюване або рідко опалюване', gnd: 'Ґрунт', out: 'Зовнішнє повітря' };
  var FH_BELOW_CZ = { heat: 'vytápěný prostor', unh: 'nevytápěný / občas vytápěný prostor', gnd: 'zemina', out: 'venkovní vzduch' };
  var FH_LAM = 0.035, FH_EPS = [20, 30, 40, 50, 60, 80, 100, 120, 140, 160, 200];
  function insR(layers) {
    var R = 0;
    (layers || []).forEach(function (L) {
      var m = VP.MATK[L.m], lam = num(L.lam, m ? m[3] : 0), d = num(L.d, 0) / 100;
      if (m && m[5] === 'ins' && lam > 0 && d > 0) R += d / lam;
    });
    return R;
  }
  function fhBelowAuto(r) {
    var p = S.plan;
    if (isGeo(r) && p) return VP.belowFloor(r, planCtx()).k;
    if (p && p.kind === 'flat') { var b = (p.flat && p.flat.below) || 'nb'; return b === 'nb' ? 'heat' : b === 'out' ? 'out' : 'unh'; }
    return rLevel(r) > 0 ? 'heat' : 'gnd';
  }
  function fhLay() { var l = S.plan && S.plan.lay && S.plan.lay.floor; return l && l.length ? l : null; }
  function fhIns(r) {
    var auto = fhBelowAuto(r), k = FH_BELOW[r.fbl] ? r.fbl : auto, rmin = VP.r1264(k, tOut());
    // what is already under the board: the floor composed from layers (step «Тип»), else the millimetres the worker typed;
    // only above the ground, a cellar or outside — a ceiling between heated floors has no insulation of its own
    var rb = Math.max(0, num(S.floor.boardR, 0.75)), lay = fhLay();
    var rl = k === 'heat' ? 0 : lay ? insR(lay) : Math.max(0, num(S.floor.insMm, 0)) / 1000 / FH_LAM, need = rmin - rb - rl, mm = 0;
    if (need > 0.005) {
      var dm = need * FH_LAM * 1000;
      mm = FH_EPS.find(function (d) { return d >= dm - 0.5; }) || Math.ceil(dm / 10) * 10;
    }
    return { k: k, auto: auto, own: !!FH_BELOW[r.fbl], rmin: rmin, rb: rb, rl: rl, mm: mm, have: rb + rl + mm / 1000 / FH_LAM, ok: !(need > 0.005) };
  }
  // screed fields of a heated floor (Wavin, technical handbook for surface heating): a joint where a field is over 40 m²,
  // a side over 8 m (fields at most 2 : 1), at the doors and where the room is not a rectangle; the pipes of a loop stay in
  // their field, only the connecting ones cross a joint, each in a 0,5 m sleeve
  function fieldSplit(W, L) {
    if (W * L <= 40 + 1e-6 && Math.max(W, L) <= 8 + 1e-6) return { n: 1, j: 0 };
    var best = null;
    [true, false].some(function (ratio) {
      for (var nx = 1; nx <= 12; nx++) for (var ny = 1; ny <= 12; ny++) {
        var w = W / nx, l = L / ny, a = Math.max(w, l), b = Math.min(w, l);
        if (w * l > 40 + 1e-6 || a > 8 + 1e-6 || (ratio && a > 2 * b + 1e-6)) continue;
        var n = nx * ny, j = (nx - 1) * L + (ny - 1) * W;
        if (!best || n < best.n || (n === best.n && j < best.j - 1e-9)) best = { n: n, j: j };
      }
      return !!best;
    });
    return best || { n: 1, j: 0 };
  }
  function screedOf(r) {
    var why = {}, fields = 0, joint = 0, perim = 0, geo = isGeo(r);
    function part(w, l) {
      var f = fieldSplit(w, l);
      if (w * l > 40 + 1e-6) why.area = 1;
      if (Math.max(w, l) > 8 + 1e-6) why.side = 1;
      fields += f.n; joint += f.j;
    }
    if (geo) {
      var gs = VP.rects(r), self = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sum = 0;
      VP.pieces(r, S.heat.rooms).forEach(function (p) { if (p.kind === 'self') self += p.len; else perim += p.len; });
      gs.forEach(function (g) { x0 = Math.min(x0, g.x); y0 = Math.min(y0, g.y); x1 = Math.max(x1, g.x + g.w); y1 = Math.max(y1, g.y + g.l); sum += g.w * g.l; });
      if (gs.length > 1 && Math.abs((x1 - x0) * (y1 - y0) - sum) > 0.05) {   // L- or T-shaped: a joint where the parts meet
        gs.forEach(function (g) { part(g.w, g.l); });
        joint += self / 2; why.shape = 1;
      } else part(x1 - x0, y1 - y0);
    } else {
      var a = Math.max(0, num(r.area, 0)), sq = Math.sqrt(a);
      perim = 4 * sq; part(sq, sq);
    }
    return { fields: Math.max(1, fields), joint: joint, perim: perim, geo: geo, why: Object.keys(why) };
  }
  var SCREED_WHY = { area: 'поле понад 40 м²', side: 'сторона понад 8 м', shape: 'кімната не прямокутна' };
  function calcFloor() {
    var F = S.floor, rooms = S.heat.rooms.filter(function (r) { return fmode(r) !== 'none'; }), bag = new Bag(), res = { rows: [], bag: bag, warn: [] };
    var pid = F.pipe === 'pexa17' ? 13 : 12, totalPipe = 0, totalQ = 0, totalQd = 0, tvMin = 0, stripM = 0, jointM = 0, sleeves = 0;
    rooms.forEach(function (r) {
      var sp0 = split(r), Q = sp0.fl, e = floorEv(r), area = num(r.area, 0), AF = area * 0.85, q = AF > 0 ? Q / AF : 0;
      totalQ += Q;
      // the widest spacing that gives the room its heat with the design cooling; else the narrowest one
      var x = e.ev.find(function (v) { return q <= v.qMax + 0.05; }), short = !x;
      if (!x) x = e.ev[e.ev.length - 1];
      var sig = enSig(e.dv, q / x.KH), qOut = q, ok = true, more = false;
      if (short) {
        if (q > x.qG + 0.5) { ok = false; qOut = Math.min(x.qG, x.KH * e.avail); sig = e.sd; }   // the surface would be too warm
        else if (isFinite(sig) && sig >= 2) more = true;                                      // more water (less cooling) still does it
        else { ok = false; qOut = x.qMax; sig = e.sd; }                                       // the supply is too cold
      }
      if (!(sig > 0) || !isFinite(sig)) sig = e.sd;
      // the supply this room needs with the design cooling at the narrowest spacing
      var xn = e.ev[e.ev.length - 1], tvNeed = q > 0 && q <= xn.qG + 0.5 ? e.ti + enDv(q / xn.KH, e.sd) : null;
      if (tvNeed != null) tvMin = Math.max(tvMin, tvNeed);
      // the water: the heat up into the room and down through the insulation (ČSN EN 1264-3)
      var ins = fhIns(r), Ro = 1 / 10.8 + e.cov.R + 0.045 / 1.2, Ru = ins.have + 0.27, tu = ins.k === 'heat' ? e.ti : ins.k === 'out' ? tOut() : 10;
      var qd = qOut > 0 ? Math.max(0, (qOut * Ro + e.ti - tu) / Ru) : 0, tm = e.tv - sig / 2;
      var ls = AF * (qOut + qd) / (sig * 4190) / rho(tm) * 1000;
      if (ins.k !== 'heat') totalQd += AF * qd;
      // loops: from the plan (each part of the room its own), else equal ones; each ≤ 100 m and ≤ 25 kPa
      var fd = num(r.fdist != null ? r.fdist : F.manifold, 3), at = floorAt(r), lp = null, nPrev = 0, scr = screedOf(r);
      function hyd(list) {
        var A = list.reduce(function (s, l) { return s + l.area; }, 0) || 1;
        return list.map(function (l) { var f = ls * l.area / A; return { r: r, len: l.len, area: l.area, ls: f, kpa: rPerM(f, pid, tm, 0.007) * l.len * 1.3 / 1000, lay: l.lay || null }; });
      }
      for (var n = Math.max(1, Math.ceil((AF / x.T + 2 * fd) / 100) - 1, scr.fields); n <= 16; n++) {
        var list = null;
        if (at) {
          var lay = loopLay(r, at, x.T, n);
          if (lay.loops.length > nPrev) { nPrev = lay.loops.length; list = lay.loops.map(function (l) { return { len: l.len + 2 * fd, area: l.area, lay: l }; }); }
          else if (nPrev) break;            // the room does not split into more loops
        }
        if (!list) list = Array.apply(null, Array(n)).map(function () { return { len: AF / x.T / n + 2 * fd, area: AF / n }; });
        lp = hyd(list);
        if (lp.every(function (l) { return l.len <= 100 && l.kpa <= 25; }) && lp.length >= scr.fields) break;
      }
      var pipe = lp.reduce(function (s, l) { return s + l.len; }, 0);
      totalPipe += pipe;
      var row = { r: r, Q: Q, q: q, qOut: qOut, qMax: x.qMax, qG: x.qG, tf: e.ti + Math.pow(Math.max(qOut, 0) / 8.92, 1 / 1.1), sp: [Math.round(x.T * 1000), r2(1 / x.T)], T: x.T, KH: x.KH,
        cov: e.cov, own: e.own, sig: sig, tr: e.tv - sig, more: more, qd: qd, ls: ls, tvNeed: tvNeed, pipe: pipe, loops: lp.length, lp: lp, ok: ok, tmax: e.tmax, rad: sp0.rad, mode: fmode(r), ins: ins, scr: scr };
      row.loopQ = Q / lp.length; row.loopLen = Math.max.apply(null, lp.map(function (l) { return l.len; })); row.loopLs = ls / lp.length; row.loopKpa = Math.max.apply(null, lp.map(function (l) { return l.kpa; }));
      if (!ok && q > x.qG + 0.5) res.warn.push('«' + r.name + '»: підлога не покриє втрати навіть з кроком ' + row.sp[0] + ' мм: потрібно ' + Math.round(q) + ' Вт/м², а з поверхнею до ' + e.tmax + ' °C — найбільше ' + Math.round(x.qG) + ' Вт/м². Виберіть «Підлога + радіатор» або утепліть кімнату.');
      else if (!ok) res.warn.push('«' + r.name + '»: при подачі ' + d1(e.tv) + ' °C підлога дає ' + Math.round(qOut) + ' Вт/м² з потрібних ' + Math.round(q) + '. Підніміть подачу до ' + d1(Math.ceil(tvNeed * 2) / 2) + ' °C або виберіть «Підлога + радіатор».');
      if (lp.some(function (l) { return l.len > 100.5 || l.kpa > 25; })) res.warn.push('«' + r.name + '»: контур довший за 100 м або з опором понад 25 кПа — поставте колектор ближче до кімнати або візьміть ширший крок.');
      if (scr.fields > lp.length) res.warn.push('«' + r.name + '»: стяжку треба розділити швами на ' + scr.fields + ' ' + plUa(scr.fields, 'поле', 'поля', 'полів') + ' (' + scr.why.map(function (k) { return SCREED_WHY[k]; }).join(', ') + '), а контурів лише ' + lp.length + '. Крізь шов проходять тільки підводи в гільзах — розділіть кімнату на зони на плані.');
      res.rows.push(row);
      bag.add('Ізоляційна система плита — ' + r.name, 'Systémová deska — ' + roomCz(r.name), 'м²', area * 1.05, 'other');
      if (ins.mm) bag.add('Додаткове утеплення під теплу підлогу: EPS 150 S, ' + ins.mm + ' мм', 'Doplňková izolace pod podlahové vytápění: EPS 150 S, ' + ins.mm + ' mm', 'м²', area * 1.05, 'other');
      stripM += scr.perim * (scr.geo ? 1.05 : 1.1); jointM += scr.joint; sleeves += 2 * Math.max(0, scr.fields - 1);
    });
    // the edge strip along every wall (from the plan — its real perimeter), a joint in each door between rooms where one of
    // them has a heated floor (the doors drawn on the plan, the joint as wide as the door; a room with no door drawn —
    // one door of 0,9 m, the corridor's doors are those of its rooms) and where the fields meet;
    // each loop crosses the door joint with two pipes in sleeves
    var inner = VP.innerDoors(geoRooms()).filter(function (d) { return rooms.indexOf(d.room) >= 0 || rooms.indexOf(d.other) >= 0; });
    var guess = rooms.filter(function (r) { return VP.ventRole(r.name) !== 'aux' && !inner.some(function (d) { return d.room === r || d.other === r; }); });
    if (!inner.length && !guess.length) guess = rooms;
    var doors = inner.length + guess.length;
    jointM += inner.reduce(function (sm, d) { return sm + d.w; }, 0) + guess.length * 0.9;
    sleeves += 2 * res.rows.reduce(function (s, x) { return s + x.loops; }, 0);
    if (stripM > 0) bag.add('Демпферна стрічка', 'Dilatační okrajový pás', 'м', stripM, 'other');
    if (jointM > 0) bag.add('Дилатаційний профіль у стяжку (шви в дверях і між полями)', 'Dilatační profil do potěru (spáry ve dveřích a mezi poli)', 'м', jointM * 1.05, 'other');
    if (sleeves > 0) bag.add('Захисна трубка для труби крізь шов, 0,5 м', 'Ochranná trubka pro průchod potrubí dilatační spárou, 0,5 m', 'шт', sleeves, 'other');
    res.screed = { strip: stripM, joint: jointM, sleeves: sleeves, doors: doors, drawn: inner.length };
    res.totalPipe = totalPipe; res.totalQ = totalQ; res.totalQd = totalQd;
    res.loops = res.rows.reduce(function (s, x) { return s + x.loops; }, 0);
    if (!rooms.length) return res;
    var ftf = num(F.tf, 35), fsd = Math.max(1, ftf - num(F.tr, 30)), ftm = ftf - fsd / 2;
    res.tv = ftf; res.sd = fsd; res.tvMin = tvMin > 0 ? Math.ceil(tvMin * 2) / 2 : null;
    // balancing on each floor manifold (rooms remember theirs: r.ffl, else one for the whole house): the loops numbered in
    // the order of the rooms, the loop with the highest resistance sets the pump, the others are throttled to it
    var gm = {};
    // before «Застосувати» a room on the plan goes to the floor manifold its loops are drawn from (that of its storey)
    var mffOn = !central() && eqOf('mff').length > 0;
    res.rows.forEach(function (x) {
      var g = x.r.ffl != null ? String(x.r.ffl) : 'all';
      if (x.r.ffl == null && mffOn && isGeo(x.r)) { var m = mfFor('mff', rLevel(x.r)); if (m) g = String(eqLvl(m)); }
      (gm[g] = gm[g] || []).push(x);
    });
    res.groups = Object.keys(gm).sort().map(function (g) {
      var lps = [].concat.apply([], gm[g].map(function (x) { return x.lp; })), idx = Math.max.apply(null, lps.map(function (l) { return l.kpa; }));
      var fl = 0, ft = 0;
      lps.forEach(function (l, i) { l.no = i + 1; l.thr = Math.max(0, idx - l.kpa); l.kv = l.thr >= 0.5 ? l.ls * 3.6 / Math.sqrt(l.thr / 100) : null; });
      gm[g].forEach(function (x) { fl += x.ls; ft += x.ls * x.tr; });
      return { g: g, loops: lps.length, lp: lps, idx: idx, flowLs: fl, tr: fl > 0 ? ft / fl : ftf - fsd };
    });
    res.maxLoop = Math.max.apply(null, res.groups.map(function (g) { return g.idx; }));
    res.groups.forEach(function (g) {
      if (g.loops > 12) res.warn.push('Колектор на ' + g.loops + ' ' + plUa(g.loops, 'контур', 'контури', 'контурів') + ': звичайні колектори мають до 12 виходів — поставте другий колектор теплої підлоги (на плані, ближче до частини кімнат).');
    });
    res.flowLs = res.rows.reduce(function (s, x) { return s + x.ls; }, 0);
    res.tr = res.flowLs > 0 ? res.rows.reduce(function (s, x) { return s + x.ls * x.tr; }, 0) / res.flowLs : ftf - fsd;
    var pn = FPIPE[F.pipe] || FPIPE.pexa17;
    // труба від котла до колектора підлоги
    var hm = MAT[S.heat.mat] || MAT.multi, feed = pick(hm, res.flowLs || 0.01, num(S.heat.vmax, 0.5), 0, RMAX, ftm), feedL = num(F.feed, 5);
    res.feed = feed.sz; res.feedMat = hm;
    if (feedL > 0) { addPipe(bag, hm, feed.sz, 2 * feedL * 1.1); fit(bag, hm, 'elbow', feed.sz, 4); }
    res.pumpKpa = res.maxLoop + rPerM(res.flowLs, idOf(feed.sz), ftm, hm.eps) * feedL * 2 * 1.3 / 1000 + 5;
    // змішування: котел гарячіший за підлогу → змішувальний вузол + запобіжний термостат
    var hasRad = S.heat.rooms.some(function (r) { return split(r).rad > 0; });
    res.mix = num(S.heat.tf, 70) > ftf + 5;
    res.hasRad = hasRad;
    if (res.mix) {
      bag.add('Змішувальний вузол для теплої підлоги (3-ходовий клапан + насос)', 'Směšovací čerpadlová skupina pro podlahové vytápění', 'шт', 1, 'valve');
      bag.add('Запобіжний термостат теплої підлоги', 'Bezpečnostní termostat podlahového vytápění', 'шт', 1, 'valve');
      if (hasRad && !eqPlaced('hs').length) bag.add('Гідрострілка (гідравлічний розділювач) — рекомендовано', 'Hydraulický vyrovnávač dynamických tlaků (doporučeno)', 'шт', 1, 'valve');
    }
    bag.add('Труба для теплої підлоги ' + pn[0], 'Trubka pro podlahové vytápění ' + pn[1], 'м', totalPipe * 1.05, 'pipe');
    if (!hasRad) plantItems(bag);
    // one manifold per floor manifold on the plan (rooms remember theirs: r.ffl), else one for the whole house
    var kf = model('kolFloor');
    res.groups.forEach(function (gr) {
      var n = gr.loops, one = res.groups.length === 1;
      bag.add(kf && one ? 'Колектор ' + kf.name : 'Колектор теплої підлоги на ' + n + ' ' + plUa(n, 'контур', 'контури', 'контурів') + ' з витратомірами', kf && one ? 'Rozdělovač ' + kf.name : 'Rozdělovač/sběrač ' + n + ' okruhů s průtokoměry', 'шт', 1, 'valve');
      bag.add('Шафа для колектора', 'Skříň rozdělovače', 'шт', 1, 'other');
      // every further manifold needs its own mixing group (the first one is counted above)
      if (res.mix && !one && gr !== res.groups[0]) {
        bag.add('Змішувальний вузол для теплої підлоги (3-ходовий клапан + насос)', 'Směšovací čerpadlová skupina pro podlahové vytápění', 'шт', 1, 'valve');
        bag.add('Запобіжний термостат теплої підлоги', 'Bezpečnostní termostat podlahového vytápění', 'шт', 1, 'valve');
      }
    });
    bag.add('Євроконус для труби ' + pn[0], 'Svěrné šroubení (eurokonus) ' + pn[1], 'шт', res.loops * 2, 'fit');
    bag.add('Скоби для кріплення труби (такер)', 'Příchytky trubek (tacker)', 'шт', Math.ceil(totalPipe * 2), 'other');
    return res;
  }

  // the floor covering of a room, as the worker sees it
  var FCOV_OPT = [['auto', 'За нормою: R 0,10 (ванна — 0)'], ['tile', 'Плитка, камінь — R 0,02'], ['lam', 'Ламінат, вініл — R 0,07 (орієнтовно)'], ['wood', 'Паркет, дошка — R 0,10'], ['carpet', 'Ковролін — R 0,15'], ['own', 'Свій тепловий опір R']];
  function covName(c) { return c.k === 'auto' ? 'покриття за нормою' : c.k === 'own' ? 'своє покриття' : FCOV[c.k][0].toLowerCase(); }
  // covering, spacing and laying of the floor loops of a room (the heating dialog on the plan and the floor screen)
  function floorFields(r) {
    var c = r.fcov && (FCOV[r.fcov] || r.fcov === 'own') ? r.fcov : 'auto', sp = num(r.fsp, 0);
    // long choices on their own lines (a phone shows the chosen text whole), the short ones side by side
    return '<label class="f">Покриття підлоги<select name="fcov">' + FCOV_OPT.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === c ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' +
      '<div class="grid2">' + fld('Свій R, м²K/Вт', 'frb', r.frb != null ? String(r.frb).replace('.', ',') : '', 'text', 'inputmode="decimal" placeholder="0,10"') +
      '<label class="f">Крок труби<select name="fsp"><option value="">Автоматично</option>' + [100, 150, 200, 250, 300].map(function (v) { return '<option value="' + v + '"' + (v === sp ? ' selected' : '') + '>' + v + ' мм</option>'; }).join('') + '</select></label></div>' +
      '<label class="f">Укладання<select name="fpat"><option value="spiral">Равлик (подача поруч зі зворотом)</option><option value="meander"' + (r.fpat === 'meander' ? ' selected' : '') + '>Змійка</option></select></label>' +
      '<span class="hint">Покриття гальмує тепло: за ČSN EN 1264 найбільше R 0,15 м²K/Вт. Своє R — з технічного листа покриття. Крок «Автоматично» — найширший, що покриває втрати кімнати.</span>';
  }
  function readFloorFields(fd, r) {
    var c = String(fd.get('fcov') || 'auto'), rb = String(fd.get('frb') || '').replace(',', '.'), sp = num(fd.get('fsp'), 0);
    if (FCOV[c] || c === 'own') r.fcov = c; else delete r.fcov;
    if (c === 'own' && rb !== '' && isFinite(+rb)) r.frb = Math.max(0, Math.min(0.15, +rb)); else if (c !== 'own') delete r.frb;
    if (sp >= 100 && sp <= 300) r.fsp = sp; else delete r.fsp;
    if (fd.get('fpat') === 'meander') r.fpat = 'meander'; else delete r.fpat;
  }
  function floorRoomDlg(r) {
    var x = calcFloor().rows.find(function (y) { return y.r === r; });
    VI.openDlg('<form><h2>' + esc(r.name) + '</h2>' + (x ? '<span class="small muted">' + Math.round(x.Q) + ' Вт · крок ' + x.sp[0] + ' мм · ' + x.loops + ' ' + plUa(x.loops, 'контур', 'контури', 'контурів') + '</span>' : '') +
      floorFields(r) + VI.dlgButtons('Зберегти') + '</form>', function (fd) { readFloorFields(fd, r); VAR_RES = null; save(); draw(); });
  }
  // the loops of one floor manifold: what to set on each outlet
  function loopTable(g, short) {
    // a phone-wide table: what the fitter sets (flow, kv) next to the loop; the throttling in kPa is in the document,
    // the resistance not in a dialog (short)
    return '<div class="tbl-wrap"><table class="tbl sm lt"><thead><tr><th>№</th><th>Кімната</th><th>Довжина, м</th><th>л/хв</th>' + (short ? '' : '<th>Опір, кПа</th>') + '<th>kv</th></tr></thead><tbody>' +
      g.lp.map(function (l) {
        return '<tr><td><b>' + l.no + '</b></td><td>' + esc(l.r.name) + '</td><td>' + Math.round(l.len) + '</td><td><b>' + d2(l.ls * 60) + '</b></td>' + (short ? '' : '<td>' + d1(l.kpa) + '</td>') + '<td>' + (l.kv ? d2(l.kv) : 'відкрито') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function floorHtml() {
    var F = S.floor, r = calcFloor();
    var html = '<section class="card"><span class="label">Налаштування</span><label class="f">Труба<select data-bind="floor.pipe">' + Object.keys(FPIPE).map(function (k) { return '<option value="' + k + '"' + (k === F.pipe ? ' selected' : '') + '>' + FPIPE[k][0] + '</option>'; }).join('') + '</select></label>' +
      bindInput('Від колектора до кімнати, м (в один бік)', 'floor.manifold', F.manifold) +
      '<div class="grid3">' + bindInput('Подача, °C', 'floor.tf', num(F.tf, 35)) + bindInput('Зворот, °C', 'floor.tr', num(F.tr, 30)) + bindInput('Від котла до колектора, м', 'floor.feed', num(F.feed, 5)) + '</div>' +
      (r.tvMin ? '<div class="row-between"><span class="small">Найнижча подача для цих кімнат: <b>' + d1(r.tvMin) + ' °C</b> (найвимогливіша — з кроком 100 мм)</span>' +
        (Math.abs(r.tvMin - num(F.tf, 35)) >= 0.5 ? '<button type="button" class="btn sm" data-act="fTv" data-v="' + r.tvMin + '">Взяти</button>' : '') + '</div>' : '') +
      '<span class="hint">Подача — вода з колектора, зворот — з найнавантаженішої кімнати (різниця 5 °C за ČSN EN 1264-3). Крок і витрату кожна кімната бере сама. Нижча подача — дешевше з тепловим насосом.</span></section>';
    if (!r.rows.length) return html + '<div class="empty">Кімнат з теплою підлогою ще немає.<br>Відкрийте «Опалення» → кімнату → «Тепла підлога в кімнаті» → «Лише тепла підлога» або «Тепла підлога + нагрівач догріває».<br><br><button type="button" class="btn" data-act="mode" data-v="heat">До опалення</button></div>';
    html += '<section class="dark-card"><div class="row-between"><span class="muted">Контурів (до 100 м і 25 кПа кожен)</span><b class="big-num" style="font-size:24px">' + r.loops + '</b></div>' +
      '<div class="row-between"><span class="muted">Труби разом</span><b>' + Math.ceil(r.totalPipe) + ' м</b></div>' +
      '<div class="row-between"><span class="muted">Колектор</span><b>' + r.groups.map(function (g) { return 'на ' + g.loops + ' ' + plUa(g.loops, 'вихід', 'виходи', 'виходів'); }).join(' + ') + '</b></div>' +
      '<div class="row-between"><span class="muted">Подача / зворот разом</span><b>' + d1(r.tv) + ' / ' + d1(r.tr) + ' °C</b></div>' +
      '<div class="row-between"><span class="muted">Потужність підлоги</span><b>' + d1(r.totalQ / 1000) + ' кВт · ' + Math.round(r.flowLs * 3600) + ' л/год</b></div>' +
      (r.totalQd >= 50 ? '<div class="row-between"><span class="muted">Униз через утеплення (втрата)</span><b>' + d1(r.totalQd / 1000) + ' кВт</b></div>' : '') +
      '<div class="row-between"><span class="muted">Від котла до колектора</span><span class="chips">' + chipD(r.feedMat, r.feed, true) + '</span></div>' +
      '<div class="row-between"><span class="muted">Насос підлоги: напір ≈</span><b>' + d1(r.pumpKpa / 9.81) + ' м</b></div></section>' +
      (r.mix ? '<section class="card" style="border-color:#BFD3EE;background:#F4F8FD"><b>Потрібне змішування</b><span class="small">Котел гріє до ' + num(S.heat.tf, 70) + ' °C, а підлозі треба ' + num(F.tf, 35) + ' °C. Ставимо змішувальний вузол (3-ходовий клапан + насос) і запобіжний термостат, щоб гаряча вода не потрапила в підлогу.' +
        (r.hasRad ? ' Є і радіатори, і підлога — два контури з насосами, тому рекомендується гідрострілка між котлом і контурами.' : '') + '</span></section>'
        : '<section class="card"><b>Змішування не потрібне</b><span class="small">Котел працює на низькій температурі (' + num(S.heat.tf, 70) + ' °C). Якщо є радіатори, вони порахувані на цю ж температуру.</span></section>') +
      '<section class="section"><span class="label">По кімнатах</span><div class="list">' + r.rows.map(function (x) {
        return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="fRoom" data-i="' + S.heat.rooms.indexOf(x.r) + '"><span class="grow"><span class="t">' + esc(x.r.name) + ' — крок ' + x.sp[0] + ' мм' + (x.r.fpat === 'meander' ? ', змійка' : '') + '</span>' +
          (x.mode === 'both' ? '<span class="s" style="color:var(--blue)">' + (x.rad > 0 ? 'Підлога дає ' + Math.round(x.Q) + ' Вт, радіатор догріває ' + Math.round(x.rad) + ' Вт' : 'Підлоги вистачає — радіатор не потрібен') + '</span>' : '') +
          '<span class="s">' + Math.round(x.Q) + ' Вт · ' + Math.round(x.q) + ' Вт/м² (до ' + Math.round(x.qMax) + (x.more ? ' при ' + d1(r.sd) + ' K' : '') + ') · поверхня ≈ ' + d1(x.tf) + ' °C (≤ ' + x.tmax + ')</span>' +
          '<span class="s">' + esc(covName(x.cov)) + ', R ' + d2(x.cov.R) + ' · вода остигає на ' + d1(x.sig) + ' K → ' + d1(x.tr) + ' °C · ' + d2(x.ls * 60) + ' л/хв</span>' +
          '<span class="s">' + Math.ceil(x.pipe) + ' м труби · ' + x.loops + ' ' + plUa(x.loops, 'контур', 'контури', 'контурів') + ' · до ' + d1(x.loopKpa) + ' кПа</span>' +
          (x.scr.fields > 1 ? '<span class="s" style="color:#9A3412">Стяжка — ' + x.scr.fields + ' ' + plUa(x.scr.fields, 'поле', 'поля', 'полів') + ', шви ' + d1(x.scr.joint) + ' м (' + x.scr.why.map(function (k) { return SCREED_WHY[k]; }).join(', ') + ')</span>' : '') +
          '</span>' + (x.ok ? '<b style="color:var(--green)">✓</b>' : '<b style="color:#B42318">⚠</b>') + '</button>';
      }).join('') + '</div><span class="hint">Торкніться кімнати: покриття, крок, равлик чи змійка.</span></section>' + fhInsHtml(r) +
      r.groups.map(function (g) {
        return '<section class="section"><span class="label">' + (g.g === 'all' || r.groups.length === 1 ? 'Колектор' : 'Колектор · ' + esc(levelShort(+g.g))) + ': що виставити на виходах</span>' + loopTable(g) +
          '<span class="hint">Витратомір на кожному виході: крутіть, поки поплавок не покаже л/хв. Контур з найбільшим опором (' + d1(g.idx) + ' кПа) відкритий повністю, решту вирівнює дросель; kv — для колектора з вентилями з попереднім налаштуванням.</span></section>';
      }).join('') +
      '<button type="button" class="btn block" data-act="balProto">' + icon('doc', 18) + 'Протокол вирівнювання з підписом</button>' +
      '<button type="button" class="btn block" data-act="zatopProto">' + icon('doc', 18) + 'Протокол першого нагріву (funkční zátop)</button>' +
      modelCard('kolFloor', 'kolektor', kolFloorChecks()) +
      modelCard('pumpFloor', 'cerpadlo', checksPump(r.pumpKpa, r.flowLs * 3.6)) +
      r.warn.map(function (w) { return '<div class="empty">' + esc(w) + '</div>'; }).join('') + bagHtml(r.bag) +
      '<p class="hint">ČSN EN 1264-2: тепловий потік з кроку, покриття й труби (стяжка 45 мм над трубою); поверхня підлоги — до 29 °C у кімнатах, до 33 °C у ванній. ČSN EN 1264-3: подача від найвимогливішої кімнати, витрата з тепла в кімнату й униз через утеплення. Площа з трубою ≈ 85 % кімнати. Довжини контурів — з плану, якщо кімнату накреслено. Шви в стяжці (посібник Wavin): поле до 40 м² і сторона до 8 м, поля не довші за 2 : 1, шов у дверях і там, де кімната не прямокутна; крізь шов — лише підводи в захисних трубках 0,5 м. Демпферна стрічка — по периметру з плану.</p>';
    return html;
  }

  // insulation under the pipes, room by room: what is below (from the plan or chosen), R needed and R there
  // rooms with the same result in one line; what is under each room's floor — in a fold (taken from the plan)
  function fhGroups(rows) {
    var groups = [], by = {};
    rows.forEach(function (x) {
      var n = x.ins, key = n.k + '|' + n.mm + '|' + r2(n.rl) + '|' + (n.own ? 1 : 0);
      if (!by[key]) { by[key] = { n: n, rooms: [] }; groups.push(by[key]); }
      by[key].rooms.push(x.r);
    });
    var html = '<div class="list">' + groups.map(function (g) {
      var n = g.n, parts = 'плита ' + d2(n.rb) + (n.rl > 0 ? (fhLay() ? ' + шари підлоги ' : ' + утеплювач під плитою ') + d2(n.rl) : '') + (n.mm ? ' + EPS ' + n.mm + ' мм ' + d2(n.mm / 1000 / FH_LAM) : '') + ' = ' + d2(n.have);
      return '<div class="li fh-ins"><span class="grow"><span class="t">Під підлогою: ' + esc(FH_BELOW[n.k]) + '</span>' +
        '<span class="s">' + g.rooms.map(function (x) { return esc(x.name); }).join(', ') + '</span>' +
        '<span class="s">Потрібно R ≥ ' + d2(n.rmin) + ' м²K/Вт: ' + parts + '</span>' +
        (n.mm ? '<span class="s" style="color:#9A3412">Додати під плиту EPS 150 S ' + n.mm + ' мм — уже в матеріалі</span>' : '') + '</span>' +
        (n.mm ? '<b style="color:#B45309">+' + n.mm + '</b>' : '<b style="color:var(--green)">✓</b>') + '</div>';
    }).join('') + '</div>';
    html += '<details class="fh-below"><summary>Що під підлогою кожної кімнати</summary><div class="fh-grid">' + rows.map(function (x) {
      var n = x.ins, idx = S.heat.rooms.indexOf(x.r);
      return '<label class="f"><span>' + esc(x.r.name) + '</span><select data-bind="heat.rooms.' + idx + '.fbl"><option value=""' + (n.own ? '' : ' selected') + '>' + esc(FH_BELOW[n.auto]) + (isGeo(x.r) ? ' (з плану)' : ' (типово)') + '</option>' +
        Object.keys(FH_BELOW).map(function (k) { return '<option value="' + k + '"' + (n.own && n.k === k ? ' selected' : '') + '>' + esc(FH_BELOW[k]) + '</option>'; }).join('') + '</select></label>';
    }).join('') + '</div></details>';
    return html;
  }
  function fhInsHtml(r) {
    var F = S.floor, te = tOut(), bad = r.rows.filter(function (x) { return !x.ins.ok; }).length;
    return '<section class="section"><span class="label">Утеплення під трубами (ČSN EN 1264-4)</span>' +
      '<div class="card" style="gap:8px">' + bindInput('Системна плита: тепловий опір R, м²K/Вт', 'floor.boardR', String(num(F.boardR, 0.75)).replace('.', ',')) +
      '<span class="hint">З технічного листа плити. Типово 0,75 — пінополістирол 30–35 мм.</span>' +
      (fhLay() ? '<span class="hint">Під плитою над ґрунтом, підвалом чи вулицею — утеплення з «Підлога з шарів» (крок «Тип» плану): R ' + d2(insR(fhLay())) + ' м²K/Вт, зараховано.</span>' :
        '<label class="f">Утеплювач, що вже є під плитою над ґрунтом, підвалом чи вулицею, мм<input data-bind="floor.insMm" data-blank value="' + (F.insMm != null && F.insMm !== '' ? esc(String(F.insMm)) : '') + '" inputmode="numeric" placeholder="0"></label>' +
        '<span class="hint">Пінополістирол, λ 0,035. У новобудові він зазвичай уже є в підлозі — впишіть товщину, і зайве не докупите. Точніше — складіть «Підлога з шарів» у кроці «Тип» плану.</span>') + '</div>' +
      fhGroups(r.rows) +
      '<span class="hint">Найменший опір утеплювача під трубами: над опалюваним приміщенням 0,75; над неопалюваним або рідко опалюваним приміщенням і на ґрунті 1,25 (ґрунтова вода глибше 5 м); над зовнішнім повітрям ' + d2(VP.r1264('out', te)) + ' м²K/Вт (мороз ' + czT(te) + ' °C). ' +
      'Над опалюваним приміщенням вистачає самої плити.' + (bad ? ' Де не вистачає — EPS 150 S уже доданий до матеріалу.' : '') + '</span></section>';
  }

  // ======================================================================
  // TOOLS: expansion vessel, pipe expansion, insulation, pipe flow
  // ======================================================================
  var VESSELS = [8, 12, 18, 25, 35, 50, 80, 100, 140, 200, 250, 300];
  var VESSELS_TV = [8, 12, 18, 25, 33, 50, 80, 100];
  var ALPHA = { ppr20: 0.15, ppr16: 0.15, pprf: 0.05, multi: 0.025, pex: 0.15, cu: 0.017, nerez: 0.0165, ocel: 0.012 };
  var STD_ISO = [6, 9, 13, 20, 25, 30, 40, 50];
  function nExp(t) { return rho(10) / rho(t) - 1; }
  function heatWaterVolume() {
    // pipes from the heating calc (supply+return) + radiators ≈ 8 l/kW (panel) + boiler 5 l — orientačně
    var H = S.heat, m = MAT[H.mat] || MAT.multi, r = calcHeat(), vol = 0;
    if (!r.rooms.length) return 0;
    if (H.input === 'simple' && r.main) {
      vol += 2 * num(H.main, 10) * Math.PI * Math.pow(idOf(r.main.sz) / 2000, 2) * 1000;
      r.branches.forEach(function (b) { vol += 2 * num(H.branch, 3) * Math.PI * Math.pow(idOf(b.sz) / 2000, 2) * 1000; });
    } else if (r.info) {
      H.sections.forEach(function (s) { var i = r.info[s.id]; if (i) vol += 2 * num(s.length, 0) * Math.PI * Math.pow(idOf(i.sz) / 2000, 2) * 1000; });
    }
    var radKw = r.rooms.reduce(function (a, x) { return a + x.rad; }, 0) / 1000;
    vol += radKw * 8 + 5;
    vol += calcFloor().totalPipe * 0.13;    // 16–17×2: ≈ 0,13 l/m
    return Math.round(vol);
  }
  function isoU(od, s, lambda) {   // W/(m·K), αe = 10
    var d = od / 1000, D = (od + 2 * s) / 1000;
    return Math.PI / (Math.log(D / d) / (2 * lambda) + 1 / (10 * D));
  }
  function isoReq(m, od) {        // vyhláška 193/2007, příl.: DN10–15 0,15; DN20–32 0,18; DN40–65 0,27
    var plastic = ['ppr20', 'ppr16', 'pprf', 'multi', 'pex'].indexOf(m) >= 0;
    var lim15 = plastic ? 20 : 18, lim32 = plastic ? 40 : 42;
    return od <= lim15 ? 0.15 : od <= lim32 ? 0.18 : 0.27;
  }

  function toolsHtml() {
    var T = S.tools, tab = T.tab || 'exp';
    TOOL_BAG = null;
    var html = VI.seg([['exp', 'Бак'], ['dil', 'Розширення'], ['iso', 'Ізоляція'], ['flow', 'Труба'], ['circ', 'Циркуляція'], ['press', 'Тиск води'], ['tc', 'Тепл. насос'], ['gas', 'Газ'], ['rain', 'Дощ. вода'], ['cov', 'Септик / ЧОВ']], tab, 'ttab').replace('class="seg"', 'class="seg" style="grid-auto-flow:row;grid-template-columns:repeat(4,1fr)"');
    if (tab === 'circ') return html + circHtml();
    if (tab === 'press') return html + pressHtml();
    if (tab === 'tc') return html + tcHtml();
    if (tab === 'gas') return html + gasHtml();
    if (tab === 'rain') return html + rainHtml();
    if (tab === 'cov') return html + covHtml();
    if (tab === 'exp') {
      var E = T.exp, auto = heatWaterVolume(), vo = num(E.vo, 0) || auto;
      var n = nExp(num(E.tmax, 80)), pd = num(E.h, 5) * 0.0981 + 0.2, ph = num(E.pmax, 2.5);
      var ve = 1.3 * vo * n, vEN = ph > pd ? ve * (ph + 1) / (ph - pd) : 0;
      var size = VESSELS.find(function (x) { return x >= vEN; }) || null;
      var Vb = num(E.bojler, 200), pin = num(E.pin, 3), phTv = num(E.psv, 6) * 0.9, nTv = nExp(60);
      var vTv = phTv > pin ? Vb * nTv * (phTv + 1) / (phTv - pin) : 0;
      var sizeTv = VESSELS_TV.find(function (x) { return x >= vTv; }) || null;
      html += '<section class="card"><span class="label">Опалення — розширювальний бак (ČSN 06 0830)</span>' +
        bindInput('Води в системі, л' + (auto ? ' (порожньо = ' + auto + ' л з розрахунку)' : ''), 'tools.exp.vo', E.vo, 'placeholder="' + (auto || '') + '"') +
        '<div class="grid3">' + bindInput('Макс. темп., °C', 'tools.exp.tmax', E.tmax) + bindInput('Висота системи над баком, м', 'tools.exp.h', E.h) + bindInput('Макс. тиск, бар', 'tools.exp.pmax', E.pmax) + '</div>' +
        '<span class="hint">Макс. тиск — трохи нижче за запобіжний клапан (клапан 3 бар → 2,5 бар).</span></section>' +
        (vo ? '<section class="dark-card"><div class="row-between"><span class="muted">Бак опалення</span><b class="big-num" style="font-size:26px">' + (size ? size + ' л' : 'понад 300 л') + '</b></div>' +
          '<div class="row-between"><span class="muted">Розрахунково</span><b>' + d1(vEN) + ' л</b></div>' +
          '<div class="row-between"><span class="muted">Тиск повітря в баку (накачати)</span><b>' + d1(pd) + ' бар</b></div>' +
          '<div class="row-between"><span class="muted">Тиск води при заповненні</span><b>' + d1(pd + 0.2) + ' бар</b></div>' +
          '<span class="small muted">Розширення води: ' + d2(n * 100) + ' % · Ve = 1,3·V·n = ' + d1(ve) + ' л</span></section>' : '<div class="empty">Вкажіть об’єм води або заповніть «Опалення»</div>') +
        '<section class="card"><span class="label">Гаряча вода — бак для бойлера</span><div class="grid3">' + bindInput('Бойлер, л', 'tools.exp.bojler', E.bojler) + bindInput('Тиск води, бар', 'tools.exp.pin', E.pin) + bindInput('Клапан бойлера, бар', 'tools.exp.psv', E.psv) + '</div>' +
        '<div class="row-between"><span>Бак для ГВП (питна вода!)</span><b>' + (sizeTv ? sizeTv + ' л' : '—') + '</b></div>' +
        '<span class="hint">Розрахунково ' + d1(vTv) + ' л при нагріві до 60 °C. Повітря в баку — на 0,2 бар нижче за тиск води (після редуктора).</span></section>';
    } else if (tab === 'dil') {
      var D = T.dil, a = ALPHA[D.mat] || 0.15, dl = a * num(D.len, 10) * num(D.dt, 50);
      var ppr = D.mat === 'ppr20' || D.mat === 'ppr16' || D.mat === 'pprf';
      var ls = 20 * Math.sqrt(num(D.od, 25) * dl), lk = Math.max(2 * dl + 150, 10 * num(D.od, 25));
      html += '<section class="card"><span class="label">Теплове розширення труби</span>' + matSelect('tools.dil.mat', D.mat) +
        '<div class="grid3">' + bindInput('Довжина між фікс. точками, м', 'tools.dil.len', D.len) + bindInput('Різниця темп., °C', 'tools.dil.dt', D.dt) + bindInput('Діаметр, мм', 'tools.dil.od', D.od) + '</div>' +
        '<span class="hint">Різниця: монтаж ~10–15 °C → гаряча вода 60 °C (≈ 50) або опалення 70–80 °C (≈ 60–70).</span></section>' +
        '<section class="dark-card"><div class="row-between"><span class="muted">Подовження</span><b class="big-num" style="font-size:28px">' + d1(dl) + ' мм</b></div>' +
        '<span class="small muted">ΔL = α·L·Δt, α = ' + String(a).replace('.', ',') + ' мм/(м·K)</span>' +
        (ppr ? '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Вільне плече (Ls = 20·√(D·ΔL))</span><b>' + Math.round(ls) + ' мм</b></div>' +
          '<div class="row-between"><span class="muted">П-компенсатор, ширина</span><b>' + Math.round(lk) + ' мм</b></div>' : '<span class="small muted">Компенсатор — за інструкцією виробника труби.</span>') + '</section>' +
        '<p class="hint">PPR звичайна розширюється в 3 рази більше, ніж Stabi / Faser. На прямих довгих ділянках ставте компенсатори або використовуйте повороти як вільні плечі.</p>';
    } else if (tab === 'iso') {
      var Iz = T.iso, mI = MAT[Iz.mat] || MAT.ppr20, od = num(Iz.od, 20), lam = num(Iz.lambda, 0.04), req = isoReq(Iz.mat, od);
      var need = STD_ISO.find(function (t) { return isoU(od, t, lam) <= req; });
      html += '<section class="card"><span class="label">Теплоізоляція гарячої води й опалення</span>' + matSelect('tools.iso.mat', Iz.mat) +
        '<label class="f">Діаметр труби<select data-bind="tools.iso.od">' + mI.sizes.map(function (sz) { return '<option value="' + sz[0] + '"' + (sz[0] === od ? ' selected' : '') + '>' + esc(dimName(mI, sz)) + '</option>'; }).join('') + '</select></label>' +
        '<label class="f">Ізоляція<select data-bind="tools.iso.lambda"><option value="0.035"' + (lam === 0.035 ? ' selected' : '') + '>λ 0,035 (каучук, якісна)</option><option value="0.04"' + (lam === 0.04 ? ' selected' : '') + '>λ 0,040 (спінений PE)</option><option value="0.045"' + (lam === 0.045 ? ' selected' : '') + '>λ 0,045</option></select></label></section>' +
        '<section class="dark-card"><div class="row-between"><span class="muted">Мінімальна товщина</span><b class="big-num" style="font-size:28px">' + (need ? need + ' мм' : '> 50 мм') + '</b></div>' +
        '<span class="small muted">Вимога вихл. 193/2007 Sb.: U ≤ ' + String(req).replace('.', ',') + ' Вт/(м·K)' + (need ? ', з ' + need + ' мм виходить ' + d2(isoU(od, need, lam)) : '') + '</span></section>' +
        '<p class="hint">Вимога стосується розводки опалення й гарячої води. Холодну воду ізолюють від конденсату (ČSN 75 5409). Підводку до радіатора коротшу за 2 м можна не рахувати.</p>';
    } else {
      var Fl = T.flow, mF = MAT[Fl.mat] || MAT.ppr20, szF = mF.sizes.find(function (x) { return x[0] === num(Fl.od, 20); }) || mF.sizes[0];
      var qls = Fl.unit === 'lh' ? num(Fl.q, 0) / 3600 : Fl.unit === 'lm' ? num(Fl.q, 0) / 60 : num(Fl.q, 0);
      var v = vel(qls, idOf(szF)), R = rPerM(qls, idOf(szF), num(Fl.t, 10), mF.eps);
      html += '<section class="card"><span class="label">Швидкість і втрати в трубі</span>' + matSelect('tools.flow.mat', Fl.mat) +
        '<label class="f">Розмір<select data-bind="tools.flow.od">' + mF.sizes.map(function (sz) { return '<option value="' + sz[0] + '"' + (sz === szF ? ' selected' : '') + '>' + esc(dimName(mF, sz)) + ' (всередині ' + d1(idOf(sz)) + ' мм)</option>'; }).join('') + '</select></label>' +
        '<div class="grid3">' + bindInput('Витрата', 'tools.flow.q', Fl.q) +
        '<label class="f">Одиниці<select data-bind="tools.flow.unit"><option value="ls"' + (Fl.unit === 'ls' ? ' selected' : '') + '>л/с</option><option value="lm"' + (Fl.unit === 'lm' ? ' selected' : '') + '>л/хв</option><option value="lh"' + (Fl.unit === 'lh' ? ' selected' : '') + '>л/год</option></select></label>' +
        bindInput('Темп., °C', 'tools.flow.t', Fl.t) + '</div>' + bindInput('Довжина, м', 'tools.flow.len', Fl.len) + '</section>' +
        '<section class="dark-card"><div class="row-between"><span class="muted">Швидкість</span><b class="big-num" style="font-size:28px">' + d2(v) + ' м/с</b></div>' +
        '<div class="row-between"><span class="muted">Тертя</span><b>' + Math.round(R) + ' Па/м</b></div>' +
        '<div class="row-between"><span class="muted">Втрата на ' + num(Fl.len, 10) + ' м (+30 % фітинги)</span><b>' + d1(R * num(Fl.len, 10) * 1.3 / 1000) + ' кПа · ' + d2(R * num(Fl.len, 10) * 1.3 / 100000) + ' бар</b></div></section>' +
        '<p class="hint">Вода: до 2 м/с (ČSN EN 806-3). Опалення: 0,3–0,6 м/с і до ~150 Па/м — тихо. Розрахунок: Darcy-Weisbach.</p>';
    }
    return html;
  }


  // ======================================================================
  // CIRCULATION of hot water, WATER PRESSURE, HEAT PUMP
  // ======================================================================
  function waterRes() { var I = S.water.input; return I === 'manifold' ? calcWaterManifold() : I === 'sections' ? calcWaterSections() : calcWaterSimple(); }
  // hot pipe: total length (for heat loss) and longest path from the heater (for waiting time)
  function hotPipe() {
    var W = S.water, M = waterMats(), out = { len: 0, path: 0, vol: 0, branches: 1 };
    if (W.input === 'sections' && W.sections.length) {
      var rs = calcWaterSections(), byId = {};
      W.sections.forEach(function (s) { byId[s.id] = s; });
      W.sections.forEach(function (s) {
        var i = rs.info[s.id]; if (!i || !i.h) return;
        out.len += num(s.length, 0);
        var x = s, L = 0, V = 0, g = 0;
        while (x && g++ < 100) { var ii = rs.info[x.id]; L += num(x.length, 0); if (ii && ii.h) V += num(x.length, 0) * Math.PI * Math.pow(idOf(ii.h) / 2000, 2) * 1000; x = byId[x.parent]; }
        if (L > out.path) { out.path = L; out.vol = V; }
      });
      out.branches = Math.max(1, W.sections.filter(function (s) { var i = rs.info[s.id]; return i && i.h && kids(W.sections, s.id).filter(function (c) { return rs.info[c.id] && rs.info[c.id].h; }).length === 0; }).length);
    } else if (W.input === 'manifold') {
      var rm = calcWaterManifold();
      (rm.groups || []).forEach(function (g) { if (g.h) { out.len += g.L; if (g.L > out.path) { out.path = g.L; out.vol = g.L * Math.PI * Math.pow(idOf(g.h.sz) / 2000, 2) * 1000; } } });
      out.branches = Math.max(1, (rm.groups || []).filter(function (g) { return g.h; }).length);
      var lmax = 0; (W.lines || []).forEach(function (l) { if (FXK[l.fx] && FXK[l.fx].hot) lmax = Math.max(lmax, num(l.len, 5)); });
      out.lineMax = lmax;
    } else {
      var rsS = calcWaterSimple();
      out.len = num(W.simple.main, 10); out.path = out.len + num(W.simple.branch, 2.5);
      if (rsS.mainH) out.vol = out.len * Math.PI * Math.pow(idOf(rsS.mainH.sz) / 2000, 2) * 1000;
    }
    out.len = Math.round(out.len * 10) / 10;
    return out;
  }
  // ---- how long the hot water takes to every tap: volume of the hot pipe from the heater ÷ flow of the tap ----
  // ČSN EN 806-2: at a tap fully opened the hot water should come within ≈ 30 s; DVGW W 551: ≤ 3 l of water in a hot pipe without circulation
  var WAIT_T = 30, WAIT_V = 3, WAIT_CONN = 0.5;   // + 0,5 m of a connection at the tap (wall plate, hose)
  function pipeL(sz, len) { return Math.max(0, len) * Math.PI * Math.pow(idOf(sz) / 2000, 2) * 1000; }
  function hotWait() {
    var W = S.water, M = waterMats(), vmax = num(W.vmax, 2), rows = [];
    function row(name, k, V, len, n) { var f = FXK[k]; rows.push({ name: name, fx: k, ua: f.ua, cz: FX_CZ[k] || f.ua, V: V, len: len, t: V / f.qa, n: n || 1 }); }
    var plateH = plateSize(M.hot);
    if (W.input === 'manifold') {
      var rm = calcWaterManifold(), gs = {};
      (rm.groups || []).forEach(function (g) { gs[g.g] = g; });
      (rm.rows || []).forEach(function (x) {
        if (!x.h) return;
        var g = gs[rm.per ? String(x.l.lv != null ? x.l.lv : 0) : 'all'], len = num(x.l.len, 5);
        row(x.l.name || '', x.l.fx, (g && g.h ? pipeL(g.h.sz, g.L) : 0) + pipeL(x.h, len) + pipeL(plateH, WAIT_CONN), (g ? g.L : 0) + len + WAIT_CONN);
      });
    } else if (W.input === 'sections' && W.sections.length) {
      var rs = calcWaterSections(), byId = {};
      W.sections.forEach(function (s) { byId[s.id] = s; });
      W.sections.forEach(function (s) {
        var V = 0, L = 0, x = s, g = 0;
        while (x && g++ < 100) { var ii = rs.info[x.id]; L += num(x.length, 0); if (ii && ii.h) V += pipeL(ii.h, num(x.length, 0)); x = byId[x.parent]; }
        Object.keys(s.fx || {}).forEach(function (k) {
          var f = FXK[k], n = num(s.fx[k], 0); if (!f || !f.hot || !(n > 0)) return;
          var br = pick(M.hot, f.qa, vmax, M.hot.plate);
          row(s.name, k, V + pipeL(br.sz, 1) + pipeL(plateH, WAIT_CONN), L + 1 + WAIT_CONN, n);
        });
      });
    } else {
      var sm = calcWaterSimple(), L0 = num(W.simple.main, 10), b = num(W.simple.branch, 2.5);
      (sm.rows || []).forEach(function (x) {
        var k = Object.keys(FXK).find(function (q) { return FXK[q].ua === x.name; });
        if (!k || !x.h || !sm.mainH) return;
        row('', k, pipeL(sm.mainH.sz, L0) + pipeL(x.h, b) + pipeL(plateH, WAIT_CONN), L0 + b + WAIT_CONN, x.n);
      });
    }
    rows.forEach(function (r) { r.bad = r.t > WAIT_T; r.big = r.V > WAIT_V; });
    return rows.sort(function (a, b) { return b.t - a.t; });
  }
  function hotWaitHtml(rows) {
    if (!rows.length) return '';
    var bad = rows.filter(function (r) { return r.bad; }).length, big = rows.filter(function (r) { return r.big; }).length;
    return '<section class="card"><span class="label">Скільки чекати гарячу на кожному приладі (без циркуляції)</span><div class="list">' +
      rows.map(function (r) {
        return '<div class="li"><span class="grow"><span class="t">' + esc((r.name ? r.name + ' · ' : '') + r.ua) + (r.n > 1 ? ' × ' + r.n : '') + '</span><span class="s">' + d1(r.len) + ' м гарячої труби · ' + d1(r.V) + ' л' + (r.big ? ' <span class="bad-t">понад ' + WAIT_V + ' л</span>' : '') + '</span></span>' +
          '<b class="' + (r.bad ? 'bad-t' : 'ok-t') + '" style="white-space:nowrap">≈ ' + Math.round(r.t) + ' с</b></div>';
      }).join('') + '</div>' +
      '<span class="small">' + (bad ? '<b class="bad-t">' + bad + ' ' + plUa(bad, 'прилад', 'прилади', 'приладів') + ' — довше ' + WAIT_T + ' с.</b> Порада: циркуляція (нижче), менша труба до приладу або бойлер / проточний нагрівач ближче.' : big ? 'Час у нормі, але в трубі понад ' + WAIT_V + ' л — за правилом 3 літрів (DVGW W 551) краще циркуляція або коротша гаряча.' : '✓ Гаряча на всіх приладах до ' + WAIT_T + ' с — циркуляція не обов’язкова.') + '</span>' +
      '<p class="hint" style="margin:0">Час = об’єм гарячої труби від бойлера до крана ÷ витрата крана (ČSN 75 5455). Це мінімум: поки прогріється стінка труби — ще на 20–50 % довше. Норма ČSN EN 806-2: ≈ 30 с.</p></section>';
  }
  var ISO_W = { good: [7, 'добра ізоляція (20 мм і більше)'], std: [10, 'звичайна ізоляція (9–13 мм)'], poor: [15, 'тонка або пошкоджена'], none: [25, 'без ізоляції'] };
  function circHtml() {
    var C = S.tools.circ, M = waterMats(), hp = hotPipe(), L = num(C.len, 0) || hp.len || 10;
    var q = ISO_W[C.iso] ? ISO_W[C.iso][0] : 10, dt = Math.max(1, num(C.dt, 5)), tw = num(C.t, 55);
    var loss = q * L, qlh = loss / (1.163 * dt), qls = qlh / 3600;
    var cp = pick(M.hot, qls, 0.5);
    var dp = rPerM(qls, idOf(cp.sz), tw, M.hot.eps) * L * 1.3 + 5000;
    var wait = hp.vol ? hp.vol / 0.1 : 0;
    var bag = new Bag();
    addPipe(bag, M.hot, cp.sz, L * 1.1, true);
    fit(bag, M.hot, 'elbow', cp.sz, Math.ceil(L / 3));
    bag.add('Циркуляційний насос для питної води (нерж./бронза) з таймером', 'Cirkulační čerpadlo pro pitnou vodu (nerez/bronz) s časovačem', 'шт', 1, 'valve');
    bag.add('Зворотний клапан ' + dShort(M.hot, cp.sz), 'Zpětná klapka ' + dShort(M.hot, cp.sz), 'шт', 1, 'valve');
    bag.add('Кульовий кран ' + dShort(M.hot, cp.sz), 'Kulový ventil ' + dShort(M.hot, cp.sz), 'шт', 2, 'valve');
    bag.add('Термостатичний циркуляційний вентиль (на кінець гілки)', 'Termostatický cirkulační ventil', 'шт', hp.branches, 'valve');
    return '<section class="card"><span class="label">Циркуляція гарячої води</span>' +
      '<p class="hint" style="margin:0">Друга тонка труба повертає гарячу воду до бойлера, щоб на крані гаряча йшла одразу. Довжина — гаряча магістраль від бойлера до найдальшої гілки' + (S.water.input === 'manifold' ? ' (при колекторі — до колектора)' : '') + '.</p>' +
      bindInput('Гаряча магістраль, м' + (hp.len ? ' (порожньо = ' + hp.len + ' м з розрахунку води)' : ''), 'tools.circ.len', C.len, 'placeholder="' + (hp.len || '') + '"') +
      '<label class="f">Ізоляція труби<select data-bind="tools.circ.iso">' + Object.keys(ISO_W).map(function (k) { return '<option value="' + k + '"' + (k === (C.iso || 'std') ? ' selected' : '') + '>' + ISO_W[k][1] + ' ≈ ' + ISO_W[k][0] + ' Вт/м</option>'; }).join('') + '</select></label>' +
      '<div class="grid2">' + bindInput('Гаряча з бойлера, °C', 'tools.circ.t', C.t) + bindInput('Охолодження до кінця, °C', 'tools.circ.dt', C.dt) + '</div></section>' +
      '<section class="dark-card"><div class="row-between"><span class="muted">Втрати тепла в трубі</span><b>' + Math.round(loss) + ' Вт</b></div>' +
      '<div class="row-between"><span class="muted">Циркуляція</span><b class="big-num" style="font-size:24px">' + Math.round(qlh) + ' л/год</b></div>' +
      '<div class="row-between"><span class="muted">Труба циркуляції</span><span class="chips">' + chipD(M.hot, cp.sz, true) + '</span></div>' +
      '<div class="row-between"><span class="muted">Насос: витрата / напір</span><b>' + Math.round(qlh) + ' л/год · ' + d1(dp / 9810) + ' м</b></div>' +
      (wait ? '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Без циркуляції чекати гарячу на найдальшому крані</span><b>≈ ' + Math.round(wait) + ' с</b></div>' : '') + '</section>' +
      hotWaitHtml(hotWait()) +
      '<section class="card"><b>Як зробити</b><span class="small">Циркуляційну трубу ведемо поруч із гарячою до кінця кожної гілки й назад у бойлер (вхід «cirkulace»). На кінці кожної гілки — термостатичний вентиль, він сам ділить воду між гілками. Біля насоса — зворотний клапан і два крани. Таймер: вмикати зранку й увечері, вночі не треба.</span>' +
      '<span class="small">Гаряча на крані має бути 50–70 °C (вимога гігієни для питної води), тому з бойлера ' + tw + ' °C і охолодження не більше ' + dt + ' °C.' + (tw - dt < 50 ? ' <b style="color:#B42318">Зараз на кінці вийде ' + (tw - dt) + ' °C — мало.</b>' : '') + '</span></section>' +
      '<p class="hint">Втрати: ' + q + ' Вт на метр. Циркуляція = втрати ÷ (1,163 × охолодження). Швидкість у циркуляції до 0,5 м/с. Напір: тертя +30 % і ≈ 5 кПа на клапани.' + (hp.lineMax ? ' При колекторі лінії до приладів без циркуляції — найдовша гаряча ' + hp.lineMax + ' м, робіть їх якнайкоротшими.' : '') + '</p>' +
      bagHtml(bag);
  }
  function pressHtml() {
    var Pr = S.tools.press, p = S.plan || {}, W = S.water, wr = waterRes();
    var lvAll = levels(), src = num(p.src, 0), h = num(p.h, 2.9);
    var autoTop = Math.round(((Math.max.apply(null, lvAll) - src) * h + 1) * 10) / 10;
    var autoLow = Math.round((Math.min(0, Math.min.apply(null, lvAll) - src) * h) * 10) / 10;
    var pin = num(Pr.p, 0) || num(W.p, 3), hTop = Pr.hTop !== '' && Pr.hTop != null ? num(Pr.hTop, 0) : autoTop, hLow = Pr.hLow !== '' && Pr.hLow != null ? num(Pr.hLow, 0) : autoLow;
    var pLow = pin - hLow * 0.0981, pTop = pin - hTop * 0.0981, need = (wr.need || 0) / 100, psv = num(Pr.psv, 6);
    var out = [], set = Math.min(5, Math.max(3, Math.ceil((need + 0.5) * 2) / 2)), bag = new Bag(), M = waterMats();
    var redNeed = pLow > 5 || pin > psv * 0.8;
    if (redNeed) {
      out.push(check(false, 'Тиск на вводі ' + d1(pin) + ' бар' + (pLow > 5 ? ', на найнижчому крані ' + d1(pLow) + ' бар — більше 5 бар (ČSN EN 806-2: на крані до 5 бар).' : '.') + (pin > psv * 0.8 ? ' Також більше 80 % від запобіжного клапана бойлера (' + psv + ' бар) — клапан буде капати.' : '') + ' <b>Потрібен редуктор тиску</b>, налаштувати на ' + String(set).replace('.', ',') + ' бар.'));
      var sz = wr.mainC ? wr.mainC.sz : plateSize(M.cold);
      bag.add('Редуктор тиску ' + dShort(M.cold, sz) + ' з манометром', 'Redukční ventil ' + dShort(M.cold, sz) + ' s manometrem', 'шт', 1, 'valve');
      bag.add('Фільтр механічний перед редуктором', 'Filtr mechanický před redukčním ventilem', 'шт', 1, 'valve');
    } else out.push(check(true, 'Тиск ' + d1(pin) + ' бар — редуктор не обов’язковий (на найнижчому крані ' + d1(pLow) + ' бар ≤ 5 бар).'));
    if (need) {
      var have = redNeed ? set : pin;
      if (need > have) {
        var Hm = (need - have) * 10.2 + 3, Q = (wr.qC || 0.3) * 3.6;
        out.push(check(false, 'Найдальшій точці потрібно ≈ ' + d1(need) + ' бар, а є ' + d1(have) + ' бар. <b>Потрібна станція підвищення тиску</b> (domácí vodárna / tlaková stanice): ' + d2(Q) + ' м³/год, напір ≥ ' + d1(Hm) + ' м. Або труби на розмір більші.'));
        bag.add('Станція підвищення тиску ' + d2(Q) + ' м³/год, ' + Math.ceil(Hm) + ' м', 'Domácí vodárna / ATS ' + d2(Q) + ' m³/h, ' + Math.ceil(Hm) + ' m', 'шт', 1, 'valve');
      } else out.push(check(true, 'Найдальшій точці (' + esc(wr.worstFx || '') + ') потрібно ≈ ' + d1(need) + ' бар — є ' + d1(have) + ' бар' + (redNeed ? ' після редуктора' : '') + '.'));
    } else out.push(check(null, 'Заповніть вкладку «Вода» — тоді перевірю, чи вистачає тиску найдальшому крану.'));
    out.push(check(pTop >= 1, 'На найвищому крані (' + hTop + ' м над вводом) статичний тиск ≈ ' + d1(pTop) + ' бар.'));
    return '<section class="card"><span class="label">Тиск води в будинку</span><div class="grid3">' +
      bindInput('Тиск на вводі, бар', 'tools.press.p', Pr.p, 'placeholder="' + num(W.p, 3) + '"') +
      bindInput('Найвищий кран над вводом, м', 'tools.press.hTop', Pr.hTop, 'placeholder="' + autoTop + '"') +
      bindInput('Найнижчий кран (мінус = нижче), м', 'tools.press.hLow', Pr.hLow, 'placeholder="' + autoLow + '"') + '</div>' +
      bindInput('Запобіжний клапан бойлера, бар', 'tools.press.psv', Pr.psv) +
      '<span class="hint">Тиск на вводі — манометром на крані біля лічильника, коли вода не тече. Висоти беру з «Плану будинку», якщо не вписати.</span></section>' +
      '<section class="section"><span class="label">Висновок</span><div class="list">' + out.join('') + '</div></section>' +
      '<p class="hint">Кожні 10 м висоти = мінус 1 бар. Редуктор ставимо одразу за лічильником і фільтром, налаштовуємо на 3–4 бар (не менше, ніж треба найдальшому крану). Якщо тиск на вводі більше 80 % від запобіжного клапана бойлера, редуктор потрібен завжди.</p>' + bagHtml(bag);
  }
  var TC_BUF = [0, 50, 80, 100, 150, 200, 300, 500, 750, 1000];
  function tcCalc() {
    var T = S.tools.tc, hr = calcHeat(), b = calcBoiler();
    var lossAuto = hr.total ? r1(hr.total / 1000) : 0, loss = num(T.loss, 0) || lossAuto || 8;
    var tf = num(S.heat.tf, 70), wAuto = tf <= 40 ? 35 : tf <= 50 ? 45 : 55, w = num(T.w, 0) || wAuto;
    var dhw = b.kwh / 24, design = loss + dhw;
    var mono = T.mode !== 'biv', hpKw = mono ? design : design * 0.75, el = mono ? 0 : [3, 6, 9, 12].find(function (x) { return x >= design - hpKw; }) || 12;
    var minVol = 15 * hpKw, sysVol = heatWaterVolume(), buf = TC_BUF.find(function (x) { return x >= minVol - sysVol; });
    if (buf == null) buf = TC_BUF[TC_BUF.length - 1];
    var tv = BOILERS.find(function (x) { return x >= b.need * 45 / 40; }) || BOILERS[BOILERS.length - 1];
    return { loss: loss, lossAuto: lossAuto, w: w, wAuto: wAuto, dhw: dhw, design: design, hpKw: hpKw, el: el, minVol: minVol, sysVol: sysVol, buf: Math.max(0, buf), tv: tv, mono: mono, flowLh: hpKw * 1000 / (1.163 * 5) };
  }
  function tcHtml() {
    var T = S.tools.tc, c = tcCalc();
    var bag = new Bag();
    bag.add('Тепловий насос ' + d1(c.hpKw) + ' кВт (A-7/W' + c.w + ')', 'Tepelné čerpadlo ' + d1(c.hpKw) + ' kW (A-7/W' + c.w + ')', 'шт', 1, 'unit');
    if (c.buf) bag.add('Буферна (акумуляційна) ємність ' + c.buf + ' л', 'Akumulační nádrž ' + c.buf + ' l', 'шт', 1, 'unit');
    bag.add('Бойлер для ТН ' + c.tv + ' л (великий змійовик)', 'Zásobník TV pro TČ ' + c.tv + ' l (velký výměník)', 'шт', 1, 'unit');
    bag.add('Триходовий перемикальний клапан опалення / бойлер', 'Přepínací trojcestný ventil ÚT / TV', 'шт', 1, 'valve');
    bag.add('Сепаратор шламу з магнітом', 'Odkalovač s magnetem', 'шт', 1, 'valve');
    if (!c.mono) bag.add('Електричний дохрів ' + c.el + ' кВт', 'Elektrokotel / topná patrona ' + c.el + ' kW', 'шт', 1, 'unit');
    return '<section class="card"><span class="label">Тепловий насос — підбір</span><div class="grid2">' +
      bindInput('Тепловтрати будинку, кВт', 'tools.tc.loss', T.loss, 'placeholder="' + (c.lossAuto || '') + '"') +
      bindInput('Розрахункова t° надворі', 'tools.tc.te', T.te) + '</div>' +
      '<label class="f">Температура подачі<select data-bind="tools.tc.w">' + [[35, 'W35 — тепла підлога'], [45, 'W45 — підлога + радіатори / великі радіатори'], [55, 'W55 — звичайні радіатори']].map(function (o) { return '<option value="' + o[0] + '"' + (c.w === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">Режим<select data-bind="tools.tc.mode"><option value="mono"' + (c.mono ? ' selected' : '') + '>Моновалентний — ТН покриває все</option><option value="biv"' + (!c.mono ? ' selected' : '') + '>Бівалентний — ТН ~75 %, решту ТЕН у морози</option></select></label>' +
      '<span class="hint">Тепловтрати беру з вкладки «Опалення», якщо не вписати. Гаряча вода — з вкладки «Бойлер» (' + S.boiler.people + ' осіб).</span></section>' +
      '<section class="dark-card"><div class="row-between"><span class="muted">Потрібна потужність ТН при ' + num(T.te, -12) + ' °C надворі, W' + c.w + '</span><b class="big-num" style="font-size:28px">' + d1(c.hpKw) + ' кВт</b></div>' +
      '<div class="row-between"><span class="muted">з них опалення / гаряча вода (у середньому)</span><b>' + d1(c.loss) + ' + ' + d1(c.dhw) + ' кВт</b></div>' +
      (!c.mono ? '<div class="row-between"><span class="muted">Електричний дохрів</span><b>' + c.el + ' кВт</b></div>' : '') +
      '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Мінімум води в системі (≈ 15 л на кВт)</span><b>' + Math.round(c.minVol) + ' л</b></div>' +
      '<div class="row-between"><span class="muted">Вода в трубах і радіаторах зараз</span><b>' + Math.round(c.sysVol) + ' л</b></div>' +
      '<div class="row-between"><span class="muted">Буферна ємність</span><b>' + (c.buf ? c.buf + ' л' : 'не обов’язково') + '</b></div>' +
      '<div class="row-between"><span class="muted">Бойлер для ТН</span><b>' + c.tv + ' л</b></div>' +
      '<div class="row-between"><span class="muted">Витрата через ТН (Δt 5 °C)</span><b>' + Math.round(c.flowLh) + ' л/год</b></div></section>' +
      '<section class="card"><b>На що дивитися</b><span class="small">• Потужність беріть з таблиці виробника саме при ' + num(T.te, -12) + ' °C (або A-7) і W' + c.w + ' — не «номінальну» A7/W35, вона завжди більша.<br>• Що нижча температура подачі, то дешевше працює ТН: підлога W35 найкраща, радіатори W55 — найдорожче.<br>• Бойлер для ТН більший, бо гріє до 50–55 °C, а не до 60–70 °C; раз на тиждень ТЕН прогріває до 60 °C+ проти легіонели.<br>• Буфер потрібен, коли води в системі мало або багато термоголовок закриваються — інакше ТН часто вмикається й вимикається.</span></section>' +
      tcDeepHtml() + modelCard('tcModel', 'tc', tcChecks()) +
      '<p class="hint">Мінімальний об’єм ≈ 15 л на кВт ТН (для радіаторів; при теплій підлозі може бути менше, бо гріється й стяжка). Гаряча вода: добова енергія з «Бойлера» ÷ 24 год. Це орієнтовний підбір — остаточно за даними виробника.</p>' + bagHtml(bag);
  }
  function tcChecks() {
    return function (d) {
      var c = tcCalc(), o = [], p = c.w <= 35 ? d.power_a7w35_kw : d.power_a7w55_kw;
      if (p != null) o.push(check(p >= c.hpKw * 0.98, 'Потужність при A-7/W' + (c.w <= 35 ? 35 : 55) + ': ' + mval(p) + ' кВт, треба ' + d1(c.hpKw) + ' кВт.'));
      else if (d.power_a2w35_kw != null) o.push(check(null, 'Відома лише потужність A2/W35: ' + mval(d.power_a2w35_kw) + ' кВт — при морозі буде менше. Треба ' + d1(c.hpKw) + ' кВт.'));
      if (d.max_flow_temp_c != null) o.push(check(d.max_flow_temp_c >= c.w + 5, 'Макс. подача ' + mval(d.max_flow_temp_c) + ' °C, система W' + c.w + '.'));
      if (d.min_flow_lh != null) o.push(check(c.flowLh >= d.min_flow_lh, 'Мінімальна витрата ТН ' + mval(d.min_flow_lh) + ' л/год, у системі ≈ ' + Math.round(c.flowLh) + ' л/год.'));
      if (d.min_water_volume_l != null) o.push(check(c.sysVol + c.buf >= d.min_water_volume_l, 'Мінімальний об’єм води за виробником ' + mval(d.min_water_volume_l) + ' л, у системі з буфером ≈ ' + Math.round(c.sysVol + c.buf) + ' л.'));
      if (d.noise_db != null) o.push(check(null, 'Шум ' + mval(d.noise_db) + ' дБ — перевірте відстань до сусідів.'));
      return o;
    };
  }

  // ======================================================================
  // TECH: the heat pump in depth (bivalence, D57d, subsidies), gas (TPG 704 01), rainwater (ČSN 75 9010), waste water
  // the pure calculations are in tech.js (window.VI_TECH)
  // ======================================================================
  var VT = window.VI_TECH;
  var TOOL_BAG = null;                                   // the material of the open tool (for «Додати в кошторис»)
  var TC_COP = { 35: 2.6, 45: 2.2, 55: 1.9 };            // typical COP of an air–water heat pump at A-7
  var BREAKERS = [10, 13, 16, 20, 25, 32, 40, 50, 63];
  function vOr(v, d) { return v === '' || v == null ? d : num(v, d); }
  function pct(x) { return Math.round(x * 100) + ' %'; }
  function tcHp() {
    var T = S.tools.tc, c = tcCalc(), d = model('tcModel') || {}, w = c.w;
    var m7 = w <= 35 ? d.power_a7w35_kw : w >= 55 ? d.power_a7w55_kw : d.power_a7w35_kw != null && d.power_a7w55_kw != null ? (d.power_a7w35_kw + d.power_a7w55_kw) / 2 : null;
    var p7 = num(T.p7, 0) || m7 || r1(c.hpKw);
    var p2 = num(T.p2, 0) || (w <= 35 && d.power_a2w35_kw) || r1(p7 * 1.25), p7p = num(T.p7p, 0) || r1(p7 * 1.45);
    var off = vOr(T.off, -20), te = vOr(T.te, -12), cr = cityOf(), cl = VT.climateFit(13, cr[3][0], cr[3][1]);
    var L = { kw: c.loss, te: te, ti: 20, tl: 13, dhw: c.dhw }, hp = { pts: [[-7, p7], [2, p2], [7, p7p]], tOff: off };
    var b = VT.bivalence(hp, L, cl), atTe = VT.hpPower(hp.pts, te, off), loadTe = VT.loadAt(L, te), backKw = Math.max(0, loadTe - atTe);
    var cop = num(T.cop, 0) || TC_COP[w <= 35 ? 35 : w <= 45 ? 45 : 55], hpEl = p7 / cop;
    var bk = T.bk === '' || T.bk == null ? (c.mono ? ([3, 6, 9].find(function (x) { return x >= backKw; }) || 9) : c.el) : num(T.bk, 0);
    var dd = VT.d57({ amps: vOr(T.amps, 25), phases: vOr(T.ph, 3), hpEl: hpEl, backup: bk, other: num(T.other, 0) });
    var aMax = BREAKERS.filter(function (a) { return 0.4 * dd.phases * 230 * a / 1000 <= dd.inst + 1e-9; }).pop() || null;
    return { c: c, w: w, p7: p7, p2: p2, p7p: p7p, off: off, te: te, city: cr[0], cl: cl, L: L, hp: hp, b: b, atTe: atTe, loadTe: loadTe, backKw: backKw, cop: cop, hpEl: hpEl, bk: bk, dd: dd, aMax: aMax, fromModel: !num(T.p7, 0) && m7 != null, days: cr[3][1] };
  }
  function tcRow(h, t) { var q = VT.loadAt(h.L, t), p = VT.hpPower(h.hp.pts, t, h.off); return { t: t, q: q, p: Math.min(p, q), pFull: p, back: Math.max(0, q - p), hrs: VT.hoursAt(h.cl, t) }; }
  // the bivalence chart: the demand of the house and the power of the heat pump against the outdoor temperature (one axis, kW)
  function bivSvg(h) {
    var W = 340, H = 214, l = 36, r = 14, t = 22, bt = 30, x0 = Math.min(-15, Math.floor(h.te) - 3), x1 = 16, pw = W - l - r, ph = H - t - bt;
    var rows = [], tt;
    for (tt = x0; tt <= x1; tt++) rows.push(tcRow(h, tt));
    var top = rows.reduce(function (m, x) { return Math.max(m, x.q, x.pFull); }, 1), step = top > 24 ? 10 : top > 12 ? 5 : top > 6 ? 2 : 1, ymax = Math.ceil(top * 1.08 / step) * step;
    function X(v) { return l + (v - x0) / (x1 - x0) * pw; }
    function Y(v) { return t + (1 - v / ymax) * ph; }
    function f(v) { return Math.round(v * 10) / 10; }
    var g = [], i, v;
    for (v = 0; v <= ymax + 1e-9; v += step) g.push('<line x1="' + l + '" x2="' + (W - r) + '" y1="' + f(Y(v)) + '" y2="' + f(Y(v)) + '" stroke="#EEF0EC"/><text x="' + (l - 6) + '" y="' + f(Y(v) + 4) + '" text-anchor="end" font-size="10" fill="#5B6470">' + v + '</text>');
    for (v = Math.ceil(x0 / 5) * 5; v <= x1; v += 5) g.push('<line x1="' + f(X(v)) + '" x2="' + f(X(v)) + '" y1="' + (H - bt) + '" y2="' + (H - bt + 4) + '" stroke="#C9CDC5"/><text x="' + f(X(v)) + '" y="' + (H - bt + 15) + '" text-anchor="middle" font-size="10" fill="#5B6470">' + czT(v) + '</text>');
    g.push('<text x="' + (W - r) + '" y="' + (H - 3) + '" text-anchor="end" font-size="10" fill="#5B6470">t° надворі, °C</text><text x="' + (l - 6) + '" y="' + (t - 9) + '" text-anchor="end" font-size="10" fill="#5B6470">кВт</text>');
    // the part the backup heater covers
    var up = [], dn = [];
    for (i = 0; i < rows.length && rows[i].back > 1e-6; i++) { up.push(f(X(rows[i].t)) + ',' + f(Y(rows[i].q))); dn.unshift(f(X(rows[i].t)) + ',' + f(Y(rows[i].p))); }
    if (i > 0 && i < rows.length && h.b.tb != null && h.b.tb > rows[i - 1].t) up.push(f(X(h.b.tb)) + ',' + f(Y(VT.loadAt(h.L, h.b.tb))));   // closes at the bivalence point
    if (up.length > 1) g.push('<polygon points="' + up.concat(dn).join(' ') + '" fill="#FDEBDD"/>');
    g.push('<line x1="' + l + '" x2="' + (W - r) + '" y1="' + (H - bt) + '" y2="' + (H - bt) + '" stroke="#C9CDC5"/>');
    g.push('<polyline points="' + rows.map(function (x) { return f(X(x.t)) + ',' + f(Y(x.q)); }).join(' ') + '" fill="none" stroke="#C2410C" stroke-width="2" stroke-linejoin="round"/>');
    g.push('<polyline points="' + rows.map(function (x) { return f(X(x.t)) + ',' + f(Y(x.pFull)); }).join(' ') + '" fill="none" stroke="#1D5FA8" stroke-width="2" stroke-linejoin="round"/>');
    if (h.b.tb != null && h.b.tb >= x0) {
      var bx = f(X(h.b.tb)), by = f(Y(VT.loadAt(h.L, h.b.tb)));
      g.push('<line x1="' + bx + '" x2="' + bx + '" y1="' + t + '" y2="' + (H - bt) + '" stroke="#15202B" stroke-dasharray="3 3" stroke-width="1"/><circle cx="' + bx + '" cy="' + by + '" r="4.5" fill="#15202B" stroke="#fff" stroke-width="2"/>' +
        '<text x="' + Math.min(W - r, Math.max(l + 60, +bx)) + '" y="' + (t - 9) + '" text-anchor="' + (bx > W - r - 70 ? 'end' : 'middle') + '" font-size="10.5" font-weight="700" fill="#15202B">бівалентна точка ' + czT(r1(h.b.tb)) + ' °C</text>');
    }
    // direct labels at the warm end, where the two lines are apart
    var yq = Y(rows[rows.length - 1].q), yp = Y(rows[rows.length - 1].pFull), lq = yp < yq ? yq - 6 : yq + 14, lp = yp < yq ? yp + 14 : yp - 6;
    if (Math.abs(lq - lp) < 12) { if (lq < lp) lq = lp - 12; else lp = lq - 12; }
    g.push('<text x="' + (W - r) + '" y="' + f(Math.max(t + 10, Math.min(H - bt - 3, lq))) + '" text-anchor="end" font-size="10.5" font-weight="700" fill="#15202B">потреба</text>');
    g.push('<text x="' + (W - r) + '" y="' + f(Math.max(t + 10, Math.min(H - bt - 3, lp))) + '" text-anchor="end" font-size="10.5" font-weight="700" fill="#15202B">тепловий насос</text>');
    g.push('<line class="biv-x" x1="0" x2="0" y1="' + t + '" y2="' + (H - bt) + '" stroke="#15202B" stroke-width="1" visibility="hidden"/>');
    var data = { x0: x0, x1: x1, l: l, pw: pw, W: W, rows: rows.map(function (x) { return [x.t, r1(x.q), r1(x.p), r1(x.back), Math.round(x.hrs)]; }) };
    return '<div class="biv" data-biv="' + esc(JSON.stringify(data)) + '"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Графік бівалентності: потреба будинку і потужність теплового насоса залежно від температури надворі" style="width:100%;height:auto;display:block;touch-action:pan-y;font-family:Manrope,system-ui,sans-serif">' + g.join('') + '</svg><div class="biv-tip" hidden></div></div>' +
      '<div class="plegend"><span><i style="background:#C2410C"></i>потреба будинку (опалення + гаряча вода)</span><span><i style="background:#1D5FA8"></i>тепловий насос при W' + h.w + '</span><span><i style="background:#FDEBDD;height:10px;border:1px solid #F4C9A8"></i>покриває дохрів</span></div>';
  }
  function bivHover(e) {
    var box = e.target && e.target.closest ? e.target.closest('.biv') : null;
    document.querySelectorAll('.biv').forEach(function (b) { if (b === box) return; var tp = b.querySelector('.biv-tip'), ln = b.querySelector('.biv-x'); if (tp) tp.hidden = true; if (ln) ln.setAttribute('visibility', 'hidden'); });
    if (!box) return;
    var svg = box.querySelector('svg'), rc = svg.getBoundingClientRect(), D, tp = box.querySelector('.biv-tip'), ln = box.querySelector('.biv-x');
    try { D = JSON.parse(box.dataset.biv); } catch (x) { return; }
    var sx = (e.clientX - rc.left) * D.W / rc.width, tt = Math.round(D.x0 + (sx - D.l) / D.pw * (D.x1 - D.x0));
    if (tt < D.x0 || tt > D.x1) { tp.hidden = true; ln.setAttribute('visibility', 'hidden'); return; }
    var row = D.rows[tt - D.x0], X = D.l + (tt - D.x0) / (D.x1 - D.x0) * D.pw;
    ln.setAttribute('x1', X); ln.setAttribute('x2', X); ln.setAttribute('visibility', 'visible');
    tp.innerHTML = '<b>' + czT(row[0]) + ' °C</b><span><i style="background:#C2410C"></i>потреба ' + d1(row[1]) + ' кВт</span><span><i style="background:#1D5FA8"></i>ТН дає ' + d1(row[2]) + ' кВт</span>' +
      (row[3] > 0 ? '<span><i style="background:#FDEBDD;border:1px solid #F4C9A8"></i>дохрів ' + d1(row[3]) + ' кВт</span>' : '') + '<span class="muted">≈ ' + row[4] + ' год на рік</span>';
    tp.hidden = false;
    var px = X / D.W * rc.width;
    tp.style.left = Math.max(0, Math.min(rc.width - tp.offsetWidth, px - tp.offsetWidth / 2)) + 'px';
  }
  document.addEventListener('pointermove', bivHover);
  document.addEventListener('pointerdown', bivHover);
  function tcDeepHtml() {
    var T = S.tools.tc, h = tcHp(), c = h.c, dd = h.dd, b = h.b;
    var temps = [h.te, -10, -7, -5, -2, 0, 2, 5, 7, 10, 13].filter(function (x, i, a) { return x >= h.te && a.indexOf(x) === i; }).sort(function (x, y) { return x - y; });
    var html = '<section class="card"><span class="label">Потужність вибраного ТН (таблиця виробника, W' + h.w + ')</span><div class="grid3">' +
      bindInput('при A-7, кВт', 'tools.tc.p7', T.p7, 'placeholder="' + d1(h.p7) + '" data-blank') + bindInput('при A2, кВт', 'tools.tc.p2', T.p2, 'placeholder="' + d1(h.p2) + '" data-blank') + bindInput('при A7, кВт', 'tools.tc.p7p', T.p7p, 'placeholder="' + d1(h.p7p) + '" data-blank') + '</div>' +
      bindInput('ТН вимикається нижче, °C', 'tools.tc.off', T.off, 'placeholder="−20" data-blank') +
      '<span class="hint">' + (h.fromModel ? 'A-7 взято зі знайденої моделі. ' : 'Порожньо — ТН потужністю, як підібрано вище. ') + 'Якщо не знаєте A2 і A7, беру типову криву: A2 ≈ 1,25 × A-7, A7 ≈ 1,45 × A-7. Нижче A-7 потужність далі падає.</span></section>' +
      '<section class="card"><span class="label">Бівалентність — скільки покриє ТН, а скільки дохрів</span>' + bivSvg(h) +
      '<details class="small"><summary>Таблицею</summary><div class="tbl-wrap"><table class="tbl sm" style="margin-top:8px"><thead><tr><th>t°, °C</th><th>Потреба, кВт</th><th>ТН, кВт</th><th>Дохрів, кВт</th><th>Год/рік</th></tr></thead><tbody>' +
      temps.map(function (t) { var x = tcRow(h, t); return '<tr><td>' + czT(t) + '</td><td>' + d1(x.q) + '</td><td>' + d1(x.p) + '</td><td>' + (x.back > 0.05 ? d1(x.back) : '—') + '</td><td>' + Math.round(x.hrs) + '</td></tr>'; }).join('') + '</tbody></table></div></details></section>' +
      '<section class="dark-card"><div class="row-between"><span class="muted">Бівалентна точка</span><b class="big-num" style="font-size:24px">' + (b.tb == null || b.tb < h.te ? 'нижче ' + czT(h.te) + ' °C' : czT(r1(b.tb)) + ' °C') + '</b></div>' +
      '<div class="row-between"><span class="muted">При ' + czT(h.te) + ' °C: потреба / ТН дає</span><b>' + d1(h.loadTe) + ' / ' + d1(Math.min(h.atTe, h.loadTe)) + ' кВт</b></div>' +
      '<div class="row-between"><span class="muted">Дохрів у найсильніший мороз</span><b>' + (h.backKw > 0.05 ? d1(h.backKw) + ' кВт' : 'не потрібен') + '</b></div>' +
      '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span class="muted">Тепла за рік від ТН (орієнтовно)</span><b>' + pct(b.share) + '</b></div>' +
      '<div class="row-between"><span class="muted">Дохрів електрикою за рік (орієнтовно)</span><b>' + czInt(b.qel) + ' кВт·год</b></div>' +
      '<div class="row-between"><span class="muted">Годин на рік нижче бівалентної точки</span><b>' + czInt(b.hBelow) + '</b></div>' +
      '<span class="small muted">Клімат: ' + esc(h.city) + ' (ČSN 38 3350: ' + h.days + ' днів опалення). Розподіл температур за рік — наближення, тому частки орієнтовні.</span></section>';
    // D57d
    var apsOpt = BREAKERS.filter(function (a) { return a >= 16; }).map(function (a) { return '<option value="' + a + '"' + (a === dd.amps ? ' selected' : '') + '>' + a + ' А</option>'; }).join('');
    var ck = [];
    ck.push(check(dd.ok, 'Електричні прилади опалення ' + d1(dd.inst) + ' кВт (ТН ≈ ' + d1(h.hpEl) + ' + дохрів ' + d1(h.bk) + (num(T.other, 0) ? ' + інші ' + d1(num(T.other, 0)) : '') + ') = ' + pct(dd.share) + ' від автомата ' + d1(dd.pj) + ' кВт (' + (dd.phases === 3 ? '3 × ' : '') + '230 В × ' + dd.amps + ' А). Для D57d треба ≥ 40 % — ' + d1(dd.need) + ' кВт.'));
    if (!dd.ok) ck.push(check(null, 'Як виконати: ' + (h.aMax && h.aMax < dd.amps ? 'менший головний автомат (до ' + h.aMax + ' А), ' : '') + 'дохрів (ТЕН) більшої потужності, або довести, що прилади покривають тепловтрати будинку — підійде розрахунок тепловтрат з цього документа (Technická zpráva), чи ≥ 80 % потреби тепла за PENB.'));
    ck.push(check(dd.curOk, 'Струм опалення ≈ ' + d1(dd.cur) + ' А' + (dd.phases === 3 ? ' на фазу' : '') + ' — до 80 % автомата (' + d1(dd.amps * 0.8) + ' А).'));
    ck.push(check(null, 'D57d: низький тариф 20 годин на добу, компресор ТН у високому тарифі не блокується. D56d нові договори вже не укладає.'));
    html += '<section class="card"><span class="label">Тариф D57d — чи пройде</span><div class="grid2">' +
      '<label class="f">Головний автомат<select data-bind="tools.tc.amps">' + apsOpt + '</select></label>' +
      '<label class="f">Фази<select data-bind="tools.tc.ph"><option value="3"' + (dd.phases === 3 ? ' selected' : '') + '>3 фази</option><option value="1"' + (dd.phases === 1 ? ' selected' : '') + '>1 фаза</option></select></label></div><div class="grid3">' +
      bindInput('COP при A-7', 'tools.tc.cop', T.cop, 'placeholder="' + d1(h.cop) + '" data-blank') + bindInput('ТЕН, кВт', 'tools.tc.bk', T.bk, 'placeholder="' + h.bk + '" data-blank') + bindInput('Інше, кВт', 'tools.tc.other', T.other, 'placeholder="0" data-blank') + '</div>' +
      '<div class="list">' + ck.join('') + '</div>' +
      '<span class="hint">ТЕН — дохрів у ТН чи в буфері. Інше — інші електричні прилади опалення (конвектори, електрична тепла підлога). Електрична потужність ТН = A-7 ÷ COP. Умова 40 % — за ціновим рішенням ERÚ для тарифу D57d; остаточно вирішує дистриб’ютор (ČEZ Distribuce, EG.D, PREdistribuce).</span></section>';
    // subsidies
    var sub = S.cost && S.cost.sub && num(S.cost.sub.hp, 0);
    html += '<section class="card"><span class="label">Дотації на ТН — станом на 12/2026</span>' +
      '<div class="list">' + check(null, '<b>Nová zelená úsporám Light</b> (пенсіонери й домогосподарства з допомогою на житло): ТН повітря–вода чи земля–вода до 150 000 Kč, повітря–повітря до 100 000 Kč; разом з утепленням до 400 000 Kč.') +
      check(null, '<b>Інші домогосподарства</b> — безвідсоткова позика NZÚ: ТН повітря–вода до 350 000 Kč, земля–вода до 400 000 Kč; на 10–15 років. Потрібен renovační pas (безкоштовно через EKIS).') +
      check(null, '«Котлікові дотації» замінила NZÚ Light — у свого краю перевірте залишки старої програми.') + '</div>' +
      (sub ? '<p class="small" style="margin:0;color:var(--green-ink)">✓ У «Вартість опалення» враховано дотацію ' + czInt(sub) + ' Kč на ТН.</p>' : '<button type="button" class="btn sm" data-act="tcSub">Врахувати 150 000 Kč (NZÚ Light) в окупності</button>') +
      '<span class="hint">Умови змінюються — перед поданням перевірте на <a href="https://novazelenausporam.cz" target="_blank" rel="noopener">novazelenausporam.cz</a>. Позика не зменшує ціну, тому в окупність її не вписую.</span></section>';
    return html;
  }

  // ---------- gas (TPG 704 01) ----------
  // [key, ua, cz, group of simultaneity, appliance type A/B/C, kW, room]
  var GAS_APP = [
    ['cond', 'Котел конденсаційний (турбо)', 'Kondenzační kotel', 'k3', 'C', 24, 'tech'], ['atm', 'Котел атмосферний (у комин)', 'Atmosférický kotel', 'k3', 'B', 24, 'tech'],
    ['hob', 'Плита / варильна поверхня', 'Sporák / varná deska', 'k1', 'A', 8, 'kitchen'], ['wh', 'Проточний водонагрівач (колонка)', 'Průtokový ohřívač vody', 'k2', 'B', 20, 'kitchen'],
    ['waw', 'Газовий конвектор', 'Plynové topidlo (WAW)', 'k3', 'C', 4, 'living'], ['other', 'Інший прилад', 'Jiný spotřebič', 'k3', 'C', 10, 'tech']];
  var GAS_ROOM = [['kitchen', 'Кухня', 'kuchyně'], ['living', 'Кімната, вітальня', 'obytná místnost'], ['tech', 'Котельня, техн. приміщення', 'technická místnost'], ['bath', 'Ванна', 'koupelna'], ['wc', 'Туалет', 'WC'], ['bed', 'Спальня', 'ložnice'], ['other', 'Коридор, інше', 'jiná místnost']];
  var GAS_GR = { k1: ['плита', 'sporák'], k2: ['проточний водонагрівач', 'průtokový ohřívač'], k3: ['котел, топидло', 'kotel, topidlo'] };
  var GAS_TYPE = { A: ['A — без відводу спалин', 'A – bez odvodu spalin'], B: ['B — комин, повітря з приміщення', 'B – komín, vzduch z místnosti'], C: ['C — закритий (турбо)', 'C – uzavřený (turbo)'] };
  function gasState() { var G = S.tools.gas; if (!G) G = S.tools.gas = { mat: 'steel', dp: 100, main: { len: 6, el: 3, rise: 0 }, apps: [] }; G.main = G.main || { len: 6, el: 3, rise: 0 }; G.apps = G.apps || []; return G; }
  function gasCalc() {
    var G = gasState(), apps = G.apps.filter(function (a) { return num(a.kw, 0) > 0; });
    if (!apps.length) return null;
    var many = apps.length > 1;
    var secs = [{ id: 'm', name: many ? 'Hlavní ventil (HUP) – rozbočení' : 'Hlavní ventil (HUP) – spotřebič', ua: many ? 'Від головного крана до розгалуження' : 'Від головного крана до приладу', parent: '0', len: vOr(G.main.len, 6), el: vOr(G.main.el, 3), valve: 1, rise: num(G.main.rise, 0), apps: [] }];
    apps.forEach(function (a) { secs.push({ id: a.id, name: a.cz || a.name, ua: a.name, parent: 'm', len: vOr(a.len, 3), el: vOr(a.el, 2), teeB: many ? 1 : 0, valve: 1, rise: num(a.rise, 0), apps: [a.id] }); });
    var r = VT.gasSize(secs, apps, G.mat, vOr(G.dp, 100));
    r.secs = secs; r.apps = apps;
    return r;
  }
  function gasMsg(a, x, cz) {
    var kw = num(a.kw, 0), vol = num(a.vol, 0), f = function (v) { return String(r1(v)).replace('.', ','); };
    var M = {
      a_room: ['Прилад типу A (без відводу спалин) не можна ставити у ванній, туалеті чи спальні.', 'Spotřebič typu A nesmí být umístěn v koupelně, WC ani v ložnici.'],
      a_h: ['Для приладу типу A висота приміщення має бути не менше 2,3 м.', 'Světlá výška místnosti se spotřebičem typu A min. 2,3 m.'],
      b_room: ['Прилад типу B у спальні, ванній чи туалеті — не рекомендую: краще прилад типу C (турбо). Перевірте за TPG 704 01 та інструкцією виробника.', 'Spotřebič typu B v ložnici, koupelně nebo WC se nedoporučuje – vhodnější je spotřebič typu C; ověřit podle TPG 704 01 a pokynů výrobce.'],
      b_vol: ['Об’єм приміщення ' + f(vol) + ' м³ менший за 1 м³ на кВт (треба ' + f(kw) + ' м³) — потрібен отвір для повітря ззовні не менше ' + String(r2(x[2])).replace('.', ',') + ' м².', 'Objem místnosti ' + f(vol) + ' m³ je menší než 1 m³/kW (' + f(kw) + ' m³) – nutný přívod spalovacího vzduchu z venkovního prostoru min. ' + String(r2(x[2])).replace('.', ',') + ' m².'],
      b_safety: ['Прилад типу B понад 7 кВт без запобіжника від зворотного руху спалин — приміщення має бути не менше 2 м³ на кВт (' + f(2 * kw) + ' м³).', 'Spotřebič typu B nad 7 kW bez pojistky proti zpětnému toku spalin – objem místnosti min. 2 m³/kW (' + f(2 * kw) + ' m³).'],
      flue: ['Перед запуском — ревізія відводу спалин (vyhl. 34/2016 Sb.).', 'Před uvedením do provozu revize spalinové cesty (vyhláška č. 34/2016 Sb.).']
    };
    return (M[x[1]] || ['', ''])[cz ? 1 : 0];
  }
  function gasChecks(cz) {
    var G = gasState(), out = [];
    G.apps.forEach(function (a) {
      var list = VT.gasRoom(a);
      if (a.type === 'B' && !(num(a.vol, 0) > 0)) { list = list.filter(function (x) { return x[1] !== 'b_vol' && x[1] !== 'b_safety'; }); if (!cz) out.push([null, esc(a.name) + ': впишіть об’єм приміщення — перевірю повітря для горіння.']); }
      list.forEach(function (x) { if (x[1] === 'flue') return; out.push([x[0] === 'bad' ? false : null, (cz ? (a.cz || a.name) : esc(a.name)) + ': ' + gasMsg(a, x, cz)]); });
    });
    var nb = G.apps.filter(function (a) { return a.type === 'B'; }).length;
    if (nb > 4) out.push([false, cz ? 'Na jeden komín nejvýše 4 spotřebiče typu B.' : 'До одного комина — не більше 4 приладів типу B.']);
    if (G.apps.some(function (a) { return a.type !== 'A'; })) out.push([null, cz ? 'Před uvedením do provozu revize spalinové cesty (vyhláška č. 34/2016 Sb.).' : 'Перед запуском — ревізія відводу спалин (vyhl. 34/2016 Sb.), комин — кominík.']);
    return out;
  }
  function gasBag(r) {
    var bag = new Bag(), P = r.mat, G = gasState();
    var nm = { steel: ['Труба сталева для газу ', 'Ocelová trubka závitová '], cu: ['Труба мідна для газу ', 'Měděná trubka '], multi: ['Труба металопластикова для газу ', 'Vícevrstvá trubka pro plyn '] }[G.mat] || ['Труба ', 'Trubka '];
    r.secs.forEach(function (s) {
      var i = r.info[s.id], sz = i.sz[0], L = num(s.len, 0) * 1.1;
      bag.add(nm[0] + sz, nm[1] + sz, 'м', L, 'pipe');
      bag.add('Коліно для газу ' + sz, 'Koleno ' + sz, 'шт', num(s.el, 0), 'fit');
      bag.add('Кріплення труби ' + sz, 'Příchytka ' + sz, 'шт', Math.ceil(L / 2), 'other');
    });
    if (r.apps.length > 1) bag.add('Трійник для газу ' + r.info.m.sz[0], 'T-kus ' + r.info.m.sz[0], 'шт', r.apps.length - 1, 'fit');
    bag.add('Кульовий кран для газу (перед приладом)', 'Kulový kohout pro plyn (uzávěr spotřebiče)', 'шт', r.apps.length, 'valve');
    bag.add('Газовий шланг / підключення приладу (з сертифікатом)', 'Připojovací hadice / přípojka spotřebiče (certifikovaná)', 'шт', r.apps.filter(function (a) { return a.g === 'k1'; }).length, 'valve');
    return bag;
  }
  function gasHtml() {
    var G = gasState(), r = gasCalc(), P = VT.GAS_PIPES[G.mat] || VT.GAS_PIPES.steel;
    var html = '<section class="card"><span class="label">Газопровід у будинку (низький тиск до 5 кПа, TPG 704 01)</span>' +
      '<label class="f">Матеріал труб<select data-bind="tools.gas.mat">' + Object.keys(VT.GAS_PIPES).map(function (k) { return '<option value="' + k + '"' + (k === G.mat ? ' selected' : '') + '>' + esc(VT.GAS_PIPES[k].ua) + '</option>'; }).join('') + '</select></label>' +
      '<b class="small">Від головного крана до розгалуження</b><div class="grid3">' + bindInput('Довжина, м', 'tools.gas.main.len', G.main.len) + bindInput('Колін', 'tools.gas.main.el', G.main.el) + bindInput('Підйом, м', 'tools.gas.main.rise', G.main.rise) + '</div>' +
      bindInput('Допустима втрата тиску, Па', 'tools.gas.dp', G.dp) +
      '<span class="hint">Головний кран (HUP) — на вводі газу, біля лічильника. Підйом: + вгору, − вниз (газ легший за повітря, угору тиск трохи росте). Допустима втрата для будинку зазвичай 100 Па (у старих мережах уточніть у дистриб’ютора).</span></section>' +
      '<section class="section"><span class="label">Прилади</span><div class="list">' + (G.apps.length ? G.apps.map(function (a) {
        return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="gasApp" data-id="' + a.id + '"><span class="grow"><span class="t">' + esc(a.name) + '</span><span class="s">' + d1(num(a.kw, 0)) + ' кВт · тип ' + esc(a.type) + ' · ' + esc((GAS_ROOM.find(function (x) { return x[0] === a.room; }) || GAS_ROOM[6])[1]) + ' · підводка ' + d1(vOr(a.len, 3)) + ' м</span></span>' + icon('right', 18) + '</button>';
      }).join('') : '<div class="li"><span class="grow muted small">Додайте котел, плиту та інші газові прилади.</span></div>') + '</div>' +
      '<button type="button" class="btn sm" data-act="gasApp">+ Газовий прилад</button></section>';
    if (!r) return html + '<p class="hint">Розрахунок за TPG 704 01: витрата V = потужність ÷ 9,5 кВт·год/м³, одночасність Vr = Σ n^K · V (K: плити −0,5; проточні водонагрівачі −0,15; котли −0,1), втрата Δp = 19,4 · Vr² · Le · d / D⁵.</p>';
    var w = r.worst, rows = r.secs.map(function (s) { var i = r.info[s.id]; return '<div class="li"><span class="grow"><span class="t">' + esc(s.ua) + '</span><span class="s">' + d2(i.Vr) + ' м³/год · Le ' + d1(i.Le) + ' м · v ' + d1(i.v) + ' м/с · Δp ' + Math.round(i.dp) + ' Па</span></span><span class="chip" style="background:#FFF4D6;color:#7A5200">' + esc(i.sz[0]) + '</span></div>'; }).join('');
    var ck = gasChecks(false);
    html += '<section class="dark-card"><div class="row-between"><span class="muted">Найгірша гілка: втрата тиску</span><b class="big-num" style="font-size:24px">' + Math.round(w.dp) + ' Па</b></div>' +
      '<div class="row-between"><span class="muted">Допустимо</span><b>' + Math.round(r.dp) + ' Па</b></div>' +
      (w.gain > 0.5 ? '<div class="row-between"><span class="muted">з них підйом додає тиску</span><b>+' + Math.round(w.gain) + ' Па</b></div>' : '') +
      '<div class="row-between"><span class="muted">Витрата газу (одночасна)</span><b>' + d2(r.info.m.Vr) + ' м³/год</b></div>' +
      '<div class="row-between"><span class="muted">Головна труба</span><b>' + esc(r.info.m.sz[0]) + '</b></div>' +
      '<span class="small" style="color:' + (r.ok ? '#8FD6A9' : '#FFB4A8') + '">' + (r.ok ? '✓ Труби витримують допустиму втрату тиску.' : '⚠ Навіть найбільші труби не вкладаються — скоротіть трасу або уточніть тиск у дистриб’ютора.') + '</span></section>' +
      '<section class="section"><span class="label">Ділянки</span><div class="list">' + rows + '</div>' +
      '<span class="hint">Le — довжина разом з колінами (0,7 м), трійником (1,3 м) і краном (0,5 м). ' + esc(P.ua) + '.</span></section>' +
      '<section class="section"><span class="label">Приміщення й відвід спалин</span><div class="list">' + (ck.length ? ck.map(function (x) { return check(x[0], x[1]); }).join('') : check(true, 'Зауважень немає.')) + '</div></section>' +
      '<p class="hint">Перед запуском: тлакова зкоушка газопроводу й výchozí revize — робить оправнена особа (газ — vyhrazené technické zařízení). Металопластик для газу — тільки система з сертифікатом для газу й прес-фітинги цієї системи.</p>' + bagHtml(gasBag(r));
    return html;
  }
  function gasAppDlg(id) {
    var G = gasState(), a = G.apps.find(function (x) { return x.id === id; }) || null, cur = a || { kind: 'cond', type: 'C', g: 'k3', kw: 24, room: 'tech', len: 3, el: 2, rise: 0, safety: true };
    function opt(list, v) { return list.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === v ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join(''); }
    VI.openDlg('<form><h2>' + (a ? 'Газовий прилад' : 'Новий газовий прилад') + '</h2>' +
      '<label class="f">Що це<select name="kind">' + opt(GAS_APP, cur.kind) + '</select></label>' +
      fld('Назва (як у документі)', 'name', a ? a.name : GAS_APP[0][1], 'text', 'maxlength="60"') +
      '<div class="grid2">' + fld('Потужність (příkon), кВт', 'kw', cur.kw, 'text', 'inputmode="decimal"') + '<label class="f">Одночасність<select name="g">' + opt(Object.keys(GAS_GR).map(function (k) { return [k, GAS_GR[k][0]]; }), cur.g) + '</select></label></div>' +
      '<label class="f">Тип приладу<select name="type">' + opt(Object.keys(GAS_TYPE).map(function (k) { return [k, GAS_TYPE[k][0]]; }), cur.type) + '</select></label>' +
      '<label class="f">Приміщення<select name="room">' + opt(GAS_ROOM, cur.room) + '</select></label>' +
      '<div class="grid2">' + fld('Об’єм приміщення, м³', 'vol', cur.vol || '', 'text', 'inputmode="decimal" placeholder="Д × Ш × В"') + fld('Висота приміщення, м', 'h', cur.h || '', 'text', 'inputmode="decimal" placeholder="2,6"') + '</div>' +
      '<label class="check"><input type="checkbox" name="safety"' + (cur.safety !== false ? ' checked' : '') + '> Є запобіжник від зворотного руху спалин (для типу B)</label>' +
      '<div class="grid3">' + fld('Підводка від розгалуження, м', 'len', cur.len, 'text', 'inputmode="decimal"') + fld('Колін', 'el', cur.el, 'text', 'inputmode="numeric"') + fld('Підйом (+), м', 'rise', cur.rise || 0, 'text', 'inputmode="decimal"') + '</div>' +
      '<span class="hint">Потужність — příkon з паспорта (не výkon). Тип: A — плита; B — атмосферний котел чи колонка в комин; C — турбо / конденсаційний з коаксіальним димоходом.</span>' +
      VI.dlgButtons(a ? 'Зберегти' : 'Додати', a ? '<button type="button" class="btn danger" data-act="gasDel" data-id="' + a.id + '">Видалити</button>' : '') + '</form>', function (fd) {
      var kind = fd.get('kind'), pre = GAS_APP.find(function (x) { return x[0] === kind; }) || GAS_APP[5];
      var kw = num(fd.get('kw'), 0);
      if (!(kw > 0) || kw > 200) throw new Error('Вкажіть потужність приладу, кВт');
      var o = a || { id: 'g' + uid() };
      o.kind = kind; o.name = String(fd.get('name') || pre[1]).trim().slice(0, 60) || pre[1]; o.cz = o.name === pre[1] ? pre[2] : o.name;
      o.kw = kw; o.g = fd.get('g'); o.type = fd.get('type'); o.room = fd.get('room'); o.vol = num(fd.get('vol'), 0) || ''; o.h = num(fd.get('h'), 0) || '';
      o.safety = !!fd.get('safety'); o.len = Math.max(0, num(fd.get('len'), 3)); o.el = Math.max(0, Math.round(num(fd.get('el'), 2))); o.rise = num(fd.get('rise'), 0);
      if (!a) G.apps.push(o);
      save(); draw();
    });
    // a different kind brings its typical values
    var f = VI.dlg.querySelector('form'), last = cur.kind;
    f.elements.kind.addEventListener('change', function () {
      var pre = GAS_APP.find(function (x) { return x[0] === f.elements.kind.value; }), old = GAS_APP.find(function (x) { return x[0] === last; });
      if (!pre) return;
      if (!f.elements.name.value.trim() || (old && f.elements.name.value === old[1])) f.elements.name.value = pre[1];
      f.elements.g.value = pre[3]; f.elements.type.value = pre[4]; f.elements.kw.value = pre[5]; f.elements.room.value = pre[6];
      last = pre[0];
    });
  }

  // ---------- rainwater (ČSN 75 9010, ČSN EN 16941-1) ----------
  var RAIN_SOIL = [['gravel', 'Гравій, гравійний пісок', 'štěrk, štěrkopísek', 1e-3], ['sand', 'Пісок', 'písek', 1e-4], ['silt', 'Глинистий пісок', 'hlinitý písek', 1e-5], ['loam', 'Суглинок, лес', 'písčitá hlína, spraš', 1e-6], ['clay', 'Глина', 'jíl, jílovitá hlína', 1e-8]];
  var RAIN_DEV = { crate: ['Інфільтраційні блоки (95 % пустот)', 'vsakovací bloky (mezerovitost 95 %)', 0.95], gravel: ['Гравійна траншея (30 % пустот)', 'štěrková rýha (mezerovitost 30 %)', 0.3] };
  function rainState() { var R = S.tools.rain; if (!R) R = S.tools.rain = { reg: 'Praha', surf: [{ k: 'tile', a: '' }], people: '', wc: true, wash: false, clean: false, garden: '', R: 28, soil: 'silt', kv: '', dev: 'crate', h: 1, p: 0.2 }; R.surf = R.surf || []; return R; }
  function rainCalc() {
    var R = rainState(), reg = VT.RAIN_REG.find(function (x) { return x[0] === R.reg; }) || VT.RAIN_REG[0];
    var surf = R.surf.map(function (s) { var t = VT.RAIN_SURF.find(function (x) { return x[0] === s.k; }) || VT.RAIN_SURF[1]; return { a: num(s.a, 0), psi: t[3], t: t }; }).filter(function (s) { return s.a > 0; });
    if (!surf.length) return null;
    var ared = surf.reduce(function (t, s) { return t + s.a * s.psi; }, 0), people = num(R.people, 0) || num(S.boiler.people, 4);
    var use = R.wc !== false || R.wash || R.clean || num(R.garden, 0) > 0;
    var tank = use ? VT.rainTank({ ha: reg[1], surf: surf, people: people, wc: R.wc !== false, wash: !!R.wash, clean: !!R.clean, garden: num(R.garden, 0), R: vOr(R.R, 28) }) : null;
    var soil = RAIN_SOIL.find(function (x) { return x[0] === R.soil; }) || RAIN_SOIL[2], kv = num(R.kv, 0) || soil[3], dev = RAIN_DEV[R.dev] || RAIN_DEV.crate;
    var soak = VT.soakaway({ ared: ared, kv: kv, h: vOr(R.h, 1), m: dev[2], p: num(R.p, 0.2) === 0.1 ? 0.1 : 0.2 });
    return { R: R, reg: reg, surf: surf, ared: ared, people: people, tank: tank, soil: soil, kv: kv, fromTest: num(R.kv, 0) > 0, dev: dev, soak: soak, area: surf.reduce(function (t, s) { return t + s.a; }, 0) };
  }
  function kvTxt(kv) { var e = Math.floor(Math.log10(kv)), m = kv / Math.pow(10, e); return (Math.abs(m - 1) < 1e-9 ? '' : String(r1(m)).replace('.', ',') + '·') + '10' + String(e).replace('-', '⁻').replace(/\d/g, function (d) { return '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]; }) + ' м/с'; }
  function rainBag(r) {
    var bag = new Bag(), s = r.soak;
    if (r.tank && r.tank.tank) {
      bag.add('Підземний бак для дощової води ' + String(r.tank.tank).replace('.', ',') + ' м³', 'Podzemní nádrž na dešťovou vodu ' + String(r.tank.tank).replace('.', ',') + ' m³', 'шт', 1, 'unit');
      bag.add('Фільтр дощової води на вході в бак', 'Filtr dešťové vody na přítoku', 'шт', 1, 'valve');
      bag.add('Заспокоювач притоку й плаваючий забір', 'Uklidňovač přítoku a plovoucí sání', 'компл', 1, 'fit');
      if (r.R.wc !== false || r.R.wash) bag.add('Насосна станція для дощової води з доповненням питною (вільний вилив)', 'Čerpací jednotka pro dešťovou vodu s dopouštěním pitnou vodou (volný výtok)', 'шт', 1, 'valve');
      else bag.add('Занурювальний насос для поливу', 'Ponorné čerpadlo pro zálivku', 'шт', 1, 'valve');
    }
    if (s && s.ok) {
      if (r.R.dev === 'gravel') bag.add('Гравій 16/32 мм для траншеї', 'Štěrk 16/32 mm do vsakovací rýhy', 'м³', s.gross * 1.05, 'other');
      else bag.add('Інфільтраційні блоки (vsakovací bloky), загальний об’єм', 'Vsakovací bloky (celkový objem)', 'м³', s.gross, 'unit');
      bag.add('Геотекстиль навколо інфільтраційного пристрою', 'Geotextilie kolem vsakovacího zařízení', 'м²', (2 * s.A + 4 * Math.sqrt(s.A) * s.h) * 1.1, 'other');
      bag.add('Ревізійна (kontrolní) шахта з відстійником', 'Revizní šachta s kalovým prostorem', 'шт', 1, 'fit');
    }
    return bag;
  }
  function rainHtml() {
    var R = rainState(), r = rainCalc();
    var html = '<section class="card"><span class="label">Дощова вода — звідки</span>' +
      '<label class="f">Край (середні опади за рік)<select data-bind="tools.rain.reg">' + VT.RAIN_REG.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === R.reg ? ' selected' : '') + '>' + esc(x[0]) + ' — ' + x[1] + ' мм</option>'; }).join('') + '</select></label>' +
      R.surf.map(function (s, i) {
        return '<div class="grid2" style="align-items:end"><label class="f">Поверхня ' + (i + 1) + '<select data-bind="tools.rain.surf.' + i + '.k">' + VT.RAIN_SURF.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === s.k ? ' selected' : '') + '>' + esc(x[1]) + ' (ψ ' + String(x[3]).replace('.', ',') + ')</option>'; }).join('') + '</select></label>' +
          '<div class="btns" style="align-items:end">' + bindInput('Площа в плані, м²', 'tools.rain.surf.' + i + '.a', s.a, 'style="min-width:0"') + (R.surf.length > 1 ? '<button type="button" class="icon-btn" aria-label="Прибрати поверхню" data-act="rainDel" data-i="' + i + '">✕</button>' : '') + '</div></div>';
      }).join('') +
      (R.surf.length < 6 ? '<button type="button" class="btn sm" data-act="rainAdd">+ Ще поверхня (доріжка, гараж…)</button>' : '') +
      '<span class="hint">Площа даху — у плані (проєкція), не по скату. ψ — яка частина дощу стікає.</span></section>' +
      '<section class="card"><span class="label">Бак — на що вода</span>' +
      '<label class="check"><input type="checkbox" data-bind="tools.rain.wc"' + (R.wc !== false ? ' checked' : '') + '> Змив унітазів (≈ 25 л на людину за день)</label>' +
      '<label class="check"><input type="checkbox" data-bind="tools.rain.wash"' + (R.wash ? ' checked' : '') + '> Пральна машина (≈ 15 л)</label>' +
      '<label class="check"><input type="checkbox" data-bind="tools.rain.clean"' + (R.clean ? ' checked' : '') + '> Прибирання (≈ 2 л)</label>' +
      '<div class="grid3">' + bindInput('Людей', 'tools.rain.people', R.people, 'placeholder="' + num(S.boiler.people, 4) + '" data-blank') + bindInput('Полив, м³/рік', 'tools.rain.garden', R.garden, 'placeholder="0" data-blank') +
      '<label class="f">Запас, днів<select data-bind="tools.rain.R"><option value="21"' + (num(R.R, 28) === 21 ? ' selected' : '') + '>21</option><option value="28"' + (num(R.R, 28) !== 21 ? ' selected' : '') + '>28</option></select></label></div>' +
      '<span class="hint">Полив: город ≈ 0,5–1 м³ на 10 м² за сезон.</span></section>';
    if (!r) return html + '<div class="empty">Впишіть площу даху — порахую бак і відведення в ґрунт</div>';
    var t = r.tank, s = r.soak;
    if (t) html += '<section class="dark-card"><div class="row-between"><span class="muted">Бак на дощову воду</span><b class="big-num" style="font-size:26px">' + (t.tank ? String(t.tank).replace('.', ',') + ' м³' : 'понад 20 м³') + '</b></div>' +
      '<div class="row-between"><span class="muted">Розрахунково (запас ' + vOr(R.R, 28) + ' днів)</span><b>' + d2(t.V) + ' м³</b></div>' +
      '<div class="row-between"><span class="muted">Набіжить за рік / потрібно</span><b>' + d1(t.inflow) + ' / ' + d1(t.demand) + ' м³</b></div>' +
      '<div class="row-between"><span class="muted">Дощ покриє потребу</span><b>' + pct(t.cover) + '</b></div>' +
      '<span class="small muted">V = min(притік, потреба) · ' + vOr(R.R, 28) + ' / 365; притік = опади ' + r.reg[1] + ' мм × ' + d1(r.ared) + ' м² × 0,9 (фільтр).</span></section>';
    html += '<section class="card"><span class="label">Перелив — у ґрунт (vsakování, ČSN 75 9010)</span>' +
      '<label class="f">Ґрунт (орієнтовно)<select data-bind="tools.rain.soil">' + RAIN_SOIL.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === r.soil[0] ? ' selected' : '') + '>' + esc(x[1]) + ' — ' + kvTxt(x[3]) + '</option>'; }).join('') + '</select></label>' +
      '<label class="f">Пристрій<select data-bind="tools.rain.dev">' + Object.keys(RAIN_DEV).map(function (k) { return '<option value="' + k + '"' + (k === (R.dev || 'crate') ? ' selected' : '') + '>' + esc(RAIN_DEV[k][0]) + '</option>'; }).join('') + '</select></label>' +
      '<div class="grid2">' + bindInput('kv із замірів, м/с', 'tools.rain.kv', R.kv, 'placeholder="напр. 2e-5" data-blank') + bindInput('Висота пристрою, м', 'tools.rain.h', R.h) + '</div>' +
      '<label class="f">Розрахунковий дощ<select data-bind="tools.rain.p"><option value="0.2"' + (num(R.p, 0.2) !== 0.1 ? ' selected' : '') + '>раз на 5 років (p = 0,2)</option><option value="0.1"' + (num(R.p, 0.2) === 0.1 ? ' selected' : '') + '>раз на 10 років (p = 0,1)</option></select></label>' +
      '<span class="hint">kv за типом ґрунту — лише орієнтир. Для проєкту потрібні заміри на місці (vsakovací zkouška), а за сумнівного ґрунту — гідрогеолог.</span></section>';
    if (s) html += '<section class="dark-card"><div class="row-between"><span class="muted">Площа дна пристрою</span><b class="big-num" style="font-size:24px">' + d1(s.A) + ' м²</b></div>' +
      '<div class="row-between"><span class="muted">Об’єм пристрою (' + d1(s.h) + ' м висотою)</span><b>' + d1(s.gross) + ' м³</b></div>' +
      '<div class="row-between"><span class="muted">Затримає води (Vvz)</span><b>' + d2(s.V) + ' м³</b></div>' +
      '<div class="row-between"><span class="muted">Найгірший дощ триває</span><b>' + (s.t >= 60 ? d1(s.t / 60) + ' год' : s.t + ' хв') + '</b></div>' +
      '<div class="row-between"><span class="muted">Спорожниться за</span><b>' + d1(s.tpr) + ' год</b></div>' +
      '<span class="small" style="color:' + (s.ok ? '#8FD6A9' : '#FFB4A8') + '">' + (!s.ok ? '⚠ Ґрунт майже не вбирає воду — відводити в ґрунт не вийде: бак з регульованим відтоком у каналізацію чи потік (за погодженням).' : s.wider ? '✓ Дно збільшене, щоб пристрій спорожнявся за 72 год (ґрунт вбирає повільно).' : '✓ Спорожнення до 72 год — вимога ČSN 75 9010 виконана.') + '</span>' +
      '<span class="small muted">Ared = ' + d1(s.ared) + ' м² (Σ A·ψ), kv = ' + kvTxt(s.kv) + (r.fromTest ? ' (заміри)' : ' (орієнтовно)') + ', коефіцієнт безпеки f = 2. Дощі — станція Praha (Trupl).</span></section>' +
      '<p class="hint">Дно пристрою — не менше 1 м над рівнем ґрунтової води. Перед пристроєм — шахта з відстійником (піскоуловлювач), щоб не замулився. Доповнення бака питною водою — лише через вільний вилив (EN 1717), без прямого з’єднання з водогоном; труби дощової води — з позначкою «užitková voda».</p>';
    return html + bagHtml(rainBag(r));
  }

  // ---------- waste water without a sewer ----------
  var COV_KIND = { wwtp: ['Домашня ЧОВ', 'Domovní čistírna odpadních vod (DČOV)'], septic: ['Септик + ґрунтовий фільтр', 'Septik s dočištěním (zemní filtr)'], cess: ['Вигрібна яма (вивіз)', 'Bezodtoká jímka (žumpa)'] };
  var CESS = [6, 8, 10, 12, 15, 20], SEPTIC = [2, 3, 4, 5, 6, 8];
  function covCalc() {
    var C = S.tools.cov || (S.tools.cov = { people: '', area: '', kind: 'wwtp' });
    var area = num(C.area, 0) || Math.round(calcHeat().rooms.reduce(function (s, x) { return s + num(x.r.area, 0); }, 0));
    var w = VT.wasteWater({ people: num(C.people, 0) || num(S.boiler.people, 4), area: area });
    w.area = area; w.kind = COV_KIND[C.kind] ? C.kind : 'wwtp';
    w.cessV = CESS.find(function (x) { return x >= w.cess - 1e-9; }) || null; w.septicV = SEPTIC.find(function (x) { return x >= w.septic - 1e-9; }) || null;
    w.days = w.cessV ? w.cessDays(w.cessV) : null;
    return w;
  }
  function covBag(w) {
    var bag = new Bag();
    if (w.kind === 'wwtp') bag.add('Домашня ЧОВ на ' + w.wwtp + ' EO (ČSN EN 12566-3)', 'Domovní ČOV pro ' + w.wwtp + ' EO (ČSN EN 12566-3)', 'шт', w.wwtp ? 1 : 0, 'unit');
    else if (w.kind === 'septic') { bag.add('Септик ' + w.septicV + ' м³', 'Septik ' + w.septicV + ' m³', 'шт', w.septicV ? 1 : 0, 'unit'); bag.add('Ґрунтовий фільтр (дочищення за септиком)', 'Zemní filtr (dočištění za septikem)', 'компл', 1, 'unit'); }
    else bag.add('Вигрібна яма (водонепроникна) ' + w.cessV + ' м³', 'Bezodtoká jímka (žumpa) ' + w.cessV + ' m³', 'шт', w.cessV ? 1 : 0, 'unit');
    bag.add('Ревізійна шахта', 'Revizní šachta', 'шт', 1, 'fit');
    return bag;
  }
  function covHtml() {
    var C = S.tools.cov || (S.tools.cov = { people: '', area: '', kind: 'wwtp' }), w = covCalc();
    function opt(k, title, body) { return '<label class="li" style="align-items:flex-start;min-height:0"><input type="radio" name="covk" data-bind="tools.cov.kind" value="' + k + '"' + (w.kind === k ? ' checked' : '') + ' style="margin-top:4px"><span class="grow"><span class="t">' + title + '</span><span class="s">' + body + '</span></span></label>'; }
    return '<section class="card"><span class="label">Стоки без каналізації</span><div class="grid2">' +
      bindInput('Людей (постійно)', 'tools.cov.people', C.people, 'placeholder="' + num(S.boiler.people, 4) + '" data-blank') + bindInput('Житлова площа, м²', 'tools.cov.area', C.area, 'placeholder="' + (w.area || '') + '" data-blank') + '</div>' +
      '<span class="hint">Будинок рахують мінімум на 4 особи (до 40 м² — на 2), навіть якщо живе менше. 1 EO = 150 л і 60 г BSK5 за день.</span></section>' +
      '<section class="dark-card"><div class="row-between"><span class="muted">Розрахунково</span><b class="big-num" style="font-size:24px">' + w.N + ' EO</b></div>' +
      '<div class="row-between"><span class="muted">Стоки за день</span><b>' + d2(w.N * w.q) + ' м³</b></div>' +
      '<div class="row-between"><span class="muted">Забруднення BSK5</span><b>' + w.bsk + ' г за день</b></div>' + (w.N > w.n ? '<span class="small muted">Живе ' + w.n + ', але рахую ' + w.N + ' — мінімум для будинку.</span>' : '') + '</section>' +
      '<section class="section"><span class="label">Варіанти</span><div class="list">' +
      opt('wwtp', 'Домашня ЧОВ — ' + (w.wwtp ? w.wwtp + ' EO' : 'понад 20 EO'), 'Очищену воду — у потік, канаву чи в ґрунт. Потрібен дозвіл водоправного úřadu на скид; у ґрунт — ще й гідрогеологічний posudek. Сервіс 2× на рік, вивіз мулу.') +
      opt('septic', 'Септик — ' + (w.septicV ? w.septicV + ' м³' : '—') + ' (розрахунково ' + d1(w.septic) + ' м³)', 'Сам септик ліміти скиду не виконає — за ним ґрунтовий фільтр чи інше дочищення. Мул вивозити 1–2× на рік.') +
      opt('cess', 'Вигрібна яма (žumpa) — ' + (w.cessV ? w.cessV + ' м³' : '—') + ' (мін. ' + d1(w.cess) + ' м³ на 14 днів)', 'Без дозволу на скид, але вивозити ≈ кожні ' + (w.days ? Math.round(w.days) : '—') + ' днів (' + (w.days ? Math.round(365 / w.days) : '—') + '× на рік при 100 л на людину). Доклади про вивіз зберігати.') + '</div></section>' +
      '<p class="hint">Ліміти для скиду (BSK5, CHSK, NL) встановлює водоправний úřad за NV 401/2015 Sb. (поверхневі води) чи NV 57/2016 Sb. (ґрунтові води) — у документі їх не вигадую. Вигрібна яма — ČSN 75 6081, септик — ČSN 75 6402, ЧОВ — ČSN EN 12566-3.</p>' + bagHtml(covBag(w));
  }

  // ---------- the document (Czech) ----------
  function tcReport() {
    var h = tcHp(), c = h.c, b = h.b, dd = h.dd;
    var temps = [h.te, -10, -7, -5, -2, 0, 2, 5, 7, 10, 13].filter(function (x, i, a) { return x >= h.te && a.indexOf(x) === i; }).sort(function (x, y) { return x - y; });
    var sec = { h: 'Tepelné čerpadlo – bivalence a připojení',
      p: ['Bod bivalence a podíl tepelného čerpadla na roční potřebě tepla jsou stanoveny metodou teplotních tříd (bin method, zjednodušeně podle ČSN EN 15316-4-2): četnost venkovních teplot je odvozena z klimatických údajů ČSN 38 3350 (' + esc(h.city) + ', ' + h.days + ' dní otopného období), potřeba tepla roste lineárně od meze vytápění 13 °C do výpočtové teploty, teplá voda průměrným výkonem po celý rok. Výkon tepelného čerpadla je proložen body A-7 / A2 / A7 při výstupní teplotě W' + h.w + '. Výsledky jsou orientační.'],
      kv: [['Tepelná ztráta objektu', d1(c.loss) + ' kW'], ['Příprava teplé vody (průměrný výkon)', d1(c.dhw) + ' kW'], ['Výpočtová venkovní teplota θe', czT(h.te) + ' °C'], ['Výstupní teplota otopné vody', 'W' + h.w],
        ['Výkon tepelného čerpadla A-7 / A2 / A7', d1(h.p7) + ' / ' + d1(h.p2) + ' / ' + d1(h.p7p) + ' kW' + (num(S.tools.tc.p7, 0) ? ' (podle výrobce)' : h.fromModel ? ' (podle technického listu)' : ' (typická charakteristika)')],
        ['Bod bivalence', b.tb == null || b.tb < h.te ? 'pod θe – TČ pokryje celou potřebu' : czT(r1(b.tb)) + ' °C'], ['Výkon dohřevu při θe', h.backKw > 0.05 ? d1(h.backKw) + ' kW' : '—'],
        ['Podíl TČ na roční potřebě tepla (orientačně)', Math.round(b.share * 100) + ' %'], ['Elektrický dohřev za rok (orientačně)', czInt(b.qel) + ' kWh'],
        ['Akumulační nádrž', c.buf ? c.buf + ' l' : 'není nutná'], ['Zásobník teplé vody', c.tv + ' l']],
      tables: [{ caption: 'Pokrytí potřeby tepla tepelným čerpadlem podle venkovní teploty', head: ['θe °C', 'Potřeba kW', 'TČ kW', 'Dohřev kW', 'Hodin za rok'], num: [true, true, true, true, true],
        rows: temps.map(function (t) { var x = tcRow(h, t); return [czT(t), d1(x.q), d1(x.p), x.back > 0.05 ? d1(x.back) : '—', czInt(x.hrs)]; }) }],
      warn: [] };
    sec.kv.push(['Distribuční sazba D57d', 'jistič ' + (dd.phases === 3 ? '3×' : '1×') + dd.amps + ' A (' + d1(dd.pj) + ' kW); el. topné spotřebiče ' + d1(dd.inst) + ' kW = ' + Math.round(dd.share * 100) + ' % – ' + (dd.ok ? 'splňuje podmínku 40 %' : 'nesplňuje podmínku 40 %')]);
    if (!dd.ok) sec.warn.push('Pro sazbu D57d nestačí instalovaný příkon elektrických topných spotřebičů (min. 40 % hodnoty hlavního jističe, tj. ' + d1(dd.need) + ' kW): ' + (h.aMax && h.aMax < dd.amps ? 'snížit hlavní jistič na ' + h.aMax + ' A, ' : '') + 'zvýšit výkon dohřevu, nebo doložit, že spotřebiče pokryjí tepelnou ztrátu objektu (tento výpočet) či min. 80 % potřeby tepla podle PENB.');
    if (!dd.curOk) sec.warn.push('Proud topných spotřebičů ≈ ' + d1(dd.cur) + ' A překračuje 80 % hlavního jističe – ověřit soudobost a jištění.');
    return sec;
  }
  function gasReport() {
    var r = gasCalc(); if (!r) return null;
    var G = gasState(), ck = gasChecks(true);
    return { h: 'Plynovod a odvod spalin',
      p: ['Nízkotlaký domovní plynovod (do 5 kPa) je dimenzován podle TPG 704 01: objemový průtok V = Φ / Hi (Hi = 9,5 kWh/m³), výpočtový průtok Vr = Σ n^K·V (K = −0,5 sporáky, −0,15 průtokové ohřívače, −0,1 kotle a topidla), tlaková ztráta Δp = 19,4·Vr²·Le·d / D⁵ (d = 0,56) s ekvivalentními délkami tvarovek; vztlak plynu ve stoupajících úsecích 11,8·H·(1 − d) Pa.'],
      kv: [['Materiál potrubí', VT.GAS_PIPES[G.mat] ? VT.GAS_PIPES[G.mat].cz : ''], ['Výpočtový průtok plynu', d2(r.info.m.Vr) + ' m³/h'], ['Dovolená tlaková ztráta', Math.round(r.dp) + ' Pa'], ['Tlaková ztráta nejnepříznivější větve', Math.round(r.worst.dp) + ' Pa' + (r.ok ? ' – vyhovuje' : ' – nevyhovuje')]],
      tables: [
        { caption: 'Plynové spotřebiče', head: ['Spotřebič', 'Druh', 'Typ', 'Příkon kW', 'V m³/h', 'Místnost'], num: [false, false, false, true, true, false],
          rows: r.apps.map(function (a) { return [a.cz || a.name, GAS_GR[a.g] ? GAS_GR[a.g][1] : '', GAS_TYPE[a.type] ? GAS_TYPE[a.type][1] : a.type, d1(num(a.kw, 0)), d2(VT.gasFlow(a.kw)), (GAS_ROOM.find(function (x) { return x[0] === a.room; }) || GAS_ROOM[6])[2]]; }) },
        { caption: 'Dimenzování plynovodu po úsecích', head: ['Úsek', 'Popis', 'Vr m³/h', 'L m', 'Le m', 'Potrubí', 'v m/s', 'Δp Pa'], num: [true, false, true, true, true, false, true, true],
          rows: r.secs.map(function (s, i) { var x = r.info[s.id]; return [String(i + 1), s.id === 'm' ? s.name : 'Rozbočení – ' + lcFirst(s.name), d2(x.Vr), d1(num(s.len, 0)), d1(x.Le), x.sz[0], d1(x.v), czInt(x.dp)]; }) }],
      warn: ck.filter(function (x) { return x[0] === false; }).map(function (x) { return x[1]; }).concat(ck.filter(function (x) { return x[0] !== false; }).map(function (x) { return x[1]; })).concat(['Před uvedením do provozu tlaková zkouška a výchozí revize plynového zařízení oprávněnou osobou.'])
    };
  }
  function rainReport() {
    var r = rainCalc(); if (!r) return null;
    var t = r.tank, s = r.soak, sec = { h: 'Hospodaření se srážkovými vodami',
      p: ['Srážkové vody se přednostně využívají nebo vsakují na pozemku (vyhláška č. 501/2006 Sb.). Akumulační nádrž: VA = min(přítok, potřeba)·R/365, přítok = ha·ΣA·ψ·0,9 (ČSN EN 16941-1, TNV 75 9011). Vsakovací zařízení podle ČSN 75 9010: Vvz = max[hd·Ared − kv·Avsak·tc / f], f = 2, návrhové srážky stanice Praha (Trupl), doba prázdnění do 72 h.'],
      kv: [['Lokalita (průměrný roční úhrn)', r.reg[0] + ' – ' + r.reg[1] + ' mm'], ['Odvodňovaná plocha / redukovaná plocha Ared', d1(r.area) + ' / ' + d1(r.ared) + ' m²']],
      tables: [{ caption: 'Odvodňované plochy', head: ['Plocha', 'A m²', 'ψ', 'A·ψ m²'], num: [false, true, true, true], rows: r.surf.map(function (x) { return [x.t[2], d1(x.a), String(x.psi).replace('.', ','), d1(x.a * x.psi)]; }) }], warn: [] };
    if (t) sec.kv.push(['Využití dešťové vody', [r.R.wc !== false ? 'splachování WC' : '', r.R.wash ? 'praní' : '', r.R.clean ? 'úklid' : '', num(r.R.garden, 0) ? 'zálivka ' + d1(num(r.R.garden, 0)) + ' m³/rok' : ''].filter(Boolean).join(', ') + ' (' + r.people + ' os.)'],
      ['Roční přítok / potřeba', d1(t.inflow) + ' / ' + d1(t.demand) + ' m³'], ['Akumulační nádrž', d2(t.V) + ' m³ výpočtově → navržena ' + (t.tank ? String(t.tank).replace('.', ',') + ' m³' : 'nad 20 m³') + ' (zásoba ' + vOr(r.R.R, 28) + ' dní)']);
    if (s) {
      sec.kv.push(['Vsakovací zařízení', r.dev[1] + ', výška ' + d2(s.h) + ' m, periodicita p = ' + (num(r.R.p, 0.2) === 0.1 ? '0,1' : '0,2')],
        ['Koeficient vsaku kv', kvTxt(s.kv).replace(' м/с', ' m/s') + (r.fromTest ? ' (vsakovací zkouška)' : ' (orientačně – ' + r.soil[2] + ', nutno ověřit zkouškou)')],
        ['Retenční objem Vvz', d2(s.V) + ' m³ (kritický déšť ' + s.t + ' min)'], ['Vsakovací plocha / objem zařízení', d1(s.A) + ' m² / ' + d1(s.gross) + ' m³'], ['Doba prázdnění', d1(s.tpr) + ' h' + (s.ok ? ' – vyhovuje (≤ 72 h)' : ' – nevyhovuje')]);
      if (!s.ok) sec.warn.push('Propustnost zeminy je pro vsakování nedostatečná – navrhnout retenci s regulovaným odtokem (po dohodě se správcem kanalizace / toku).');
      if (!r.fromTest) sec.warn.push('Koeficient vsaku je orientační – před realizací provést vsakovací zkoušku, případně hydrogeologický posudek.');
      sec.warn.push('Dno vsakovacího zařízení min. 1 m nad hladinou podzemní vody; před zařízením revizní šachta s kalovým prostorem.');
    }
    if (t) sec.warn.push('Doplňování nádrže pitnou vodou pouze přes volný výtok (ČSN EN 1717); rozvod užitkové vody označit a nepropojovat s vodovodem.');
    return sec;
  }
  function covReport() {
    var w = covCalc(), k = w.kind;
    return { h: 'Odpadní vody bez napojení na kanalizaci',
      p: ['Návrh pro ' + w.N + ' ekvivalentních obyvatel (EO; 1 EO = 150 l/den a 60 g BSK5/den)' + (w.N > w.n ? ', minimální obsazení rodinného domu' : '') + '. Vypouštění vyčištěných odpadních vod do povrchových nebo podzemních vod podléhá povolení vodoprávního úřadu, který stanoví emisní limity (NV č. 401/2015 Sb., resp. NV č. 57/2016 Sb.; u vypouštění do podzemních vod s hydrogeologickým posudkem).'],
      kv: [['Počet EO', String(w.N) + (w.N > w.n ? ' (trvale bydlí ' + w.n + ')' : '')], ['Množství odpadních vod', d2(w.N * w.q) + ' m³/den'], ['Znečištění BSK5', w.bsk + ' g/den'], ['Zvolené řešení', COV_KIND[k][1]]],
      tables: [{ caption: 'Porovnání řešení', head: ['Řešení', 'Výpočet', 'Navrženo', 'Poznámka'], num: [false, false, false, false], rows: [
        ['Domovní ČOV (ČSN EN 12566-3)', w.N + ' EO', w.wwtp ? w.wwtp + ' EO' : 'nad 20 EO', 'povolení k vypouštění, servis dle výrobce'],
        ['Septik (ČSN 75 6402) + zemní filtr', 'V = 1,5·n·q·3 = ' + d1(w.septic) + ' m³', w.septicV ? w.septicV + ' m³' : '—', 'septik vyžaduje dočištění'],
        ['Žumpa (ČSN 75 6081)', 'V = n·q·14 = ' + d1(w.cess) + ' m³', w.cessV ? w.cessV + ' m³' : '—', 'vývoz ≈ každých ' + (w.days ? Math.round(w.days) : '—') + ' dní (100 l/os. a den)']] }],
      warn: k === 'cess' ? ['Žumpa musí být vodotěsná; doklady o vyvážení odpadních vod je nutné uchovávat (zákon č. 254/2001 Sb.).'] : k === 'septic' ? ['Samotný septik zpravidla nesplní emisní limity – nutné dočištění (zemní filtr, vegetační čistírna).'] : []
    };
  }

  // ======================================================================
  // MODELS: пошук моделі котла / бойлера / колектора і перевірка з розрахунком
  // ======================================================================
  var KIND_UA = { kotel: 'котла', bojler: 'бойлера', kolektor: 'колектора', radiator: 'радіатора', cerpadlo: 'насоса', tc: 'теплового насоса' };
  var KIND_PH = { tc: 'напр. Daikin Altherma 3 R MT 8 kW', radiator: 'напр. Korado Radik VK 22-600×1000', cerpadlo: 'напр. Grundfos ALPHA2 25-60 180', kotel: 'напр. Vaillant ecoTEC plus VU 25CS/1-5', bojler: 'напр. Dražice OKCE 125 NTR/2,2kW', kolektor: 'напр. Ivar CS 553 VEP 6 vývodů' };
  var MFIELDS = {
    kotel: [['type', 'Тип'], ['power_min_kw', 'Потужність мін., кВт'], ['power_max_kw', 'Потужність макс. (опалення), кВт'], ['dhw_power_kw', 'Потужність на гарячу воду, кВт'], ['max_flow_temp_c', 'Макс. температура подачі, °C'], ['expansion_vessel_l', 'Вбудований розширювальний бак, л'], ['pump_head_m', 'Насос: доступний напір, м'], ['builtin_tank_l', 'Вбудований бойлер, л'], ['connections', 'Підключення'], ['price_czk', 'Ціна, Kč']],
    bojler: [['type', 'Тип'], ['volume_l', 'Об’єм, л'], ['element_kw', 'ТЕН, кВт'], ['coil_kw', 'Теплообмінник (змійовик), кВт'], ['coil_area_m2', 'Площа змійовика, м²'], ['max_pressure_bar', 'Макс. тиск, бар'], ['connections', 'Підключення'], ['price_czk', 'Ціна, Kč']],
    radiator: [['type', 'Тип'], ['height_mm', 'Висота, мм'], ['length_mm', 'Довжина, мм'], ['output_w_75_65_20', 'Потужність 75/65/20, Вт'], ['exponent_n', 'Експонента n'], ['connection', 'Підключення'], ['water_volume_l', 'Об’єм води, л'], ['price_czk', 'Ціна, Kč']],
    tc: [['type', 'Тип'], ['power_a7w35_kw', 'Потужність A-7/W35, кВт'], ['power_a2w35_kw', 'Потужність A2/W35, кВт'], ['power_a7w55_kw', 'Потужність A-7/W55, кВт'], ['cop_a7w35', 'COP A7/W35'], ['scop_35', 'SCOP (35 °C)'], ['max_flow_temp_c', 'Макс. подача, °C'], ['min_flow_lh', 'Мін. витрата, л/год'], ['min_water_volume_l', 'Мін. об’єм води, л'], ['backup_heater_kw', 'Вбудований ТЕН, кВт'], ['refrigerant', 'Холодоагент'], ['noise_db', 'Шум, дБ'], ['price_czk', 'Ціна, Kč']],
    cerpadlo: [['max_head_m', 'Макс. напір, м'], ['max_flow_m3h', 'Макс. витрата, м³/год'], ['power_w', 'Споживання, Вт'], ['connections', 'Підключення'], ['price_czk', 'Ціна, Kč']],
    kolektor: [['use', 'Для чого'], ['outlets', 'Кількість виходів'], ['inlet', 'Вхід'], ['outlet', 'Виходи'], ['flowmeters', 'Витратоміри'], ['flowmeter_range_lmin', 'Діапазон витратомірів, л/хв'], ['max_temp_c', 'Макс. температура, °C'], ['max_pressure_bar', 'Макс. тиск, бар'], ['price_czk', 'Ціна, Kč']]
  };
  function model(slot) { S.models = S.models || {}; return S.models[slot] && S.models[slot].data ? S.models[slot].data : null; }
  function mval(v) {
    if (v === true) return 'так'; if (v === false) return 'ні';
    if (v == null || v === '') return '—';
    return typeof v === 'number' ? String(v).replace('.', ',') : esc(v);
  }
  function check(ok, text) { return '<div class="li" style="min-height:0"><b style="color:' + (ok === true ? 'var(--green)' : ok === false ? '#B42318' : 'var(--blue)') + '">' + (ok === true ? '✓' : ok === false ? '⚠' : 'ℹ') + '</b><span class="grow small">' + text + '</span></div>'; }
  function modelCard(slot, kind, checksFn) {
    S.models = S.models || {};
    var M = S.models[slot] || {}, d = M.data;
    var html = '<section class="card"><span class="label">Модель ' + KIND_UA[kind] + ' — пошук в інтернеті</span>' +
      '<div class="btns" style="align-items:stretch"><input data-model-q="' + slot + '" value="' + esc(M.query || '') + '" placeholder="' + esc(KIND_PH[kind]) + '" aria-label="Модель ' + KIND_UA[kind] + '" style="flex:2;min-width:0">' +
      '<button type="button" class="btn dark" style="flex:0 0 auto" data-act="mLookup" data-slot="' + slot + '" data-kind="' + kind + '"' + (M.loading ? ' disabled' : '') + '>' + (M.loading ? 'Шукаю…' : 'Знайти') + '</button></div>';
    if (M.loading) html += '<p class="hint">Шукаю технічний лист виробника — це займає 20–60 секунд.</p>';
    if (M.error) html += '<p class="err">' + esc(M.error) + '</p>' + (d ? '' : '<button type="button" class="btn sm" data-act="mManual" data-slot="' + slot + '" data-kind="' + kind + '">Вписати дані вручну</button>');
    if (d) {
      html += '<div class="row-between"><b>' + esc(d.name || M.query) + '</b>' + (d.cached ? '<span class="chip">збережене</span>' : '') + (d.demo ? '<span class="chip new">демо</span>' : '') + '</div>' +
        '<div class="list">' + MFIELDS[kind].map(function (f) {
          return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left;min-height:44px" data-act="mEdit" data-slot="' + slot + '" data-kind="' + kind + '" data-key="' + f[0] + '"><span class="grow small">' + f[1] + '</span><b>' + mval(d[f[0]]) + '</b></button>';
        }).join('') + '</div>';
      if (d.notes) html += '<p class="hint" style="margin:0">' + esc(d.notes) + '</p>';
      var checks = checksFn ? checksFn(d) : [];
      if (checks.length) html += '<span class="label">Перевірка з вашим розрахунком</span><div class="list">' + checks.join('') + '</div>';
      if (d.sources && d.sources.length) html += '<span class="small muted">Джерела:</span>' + d.sources.map(function (x) { return '<a class="small" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title || x.url) + '</a>'; }).join('');
      html += '<p class="hint" style="margin:0">Цифри знайдені автоматично — звірте з паспортом. Натисніть на рядок, щоб виправити.</p>' +
        '<div class="btns"><button type="button" class="btn sm" data-act="mFresh" data-slot="' + slot + '" data-kind="' + kind + '">Шукати знову</button><button type="button" class="btn sm danger" data-act="mClear" data-slot="' + slot + '">Прибрати</button></div>';
    }
    return html + '</section>';
  }
  function mLookup(slot, kind, fresh) {
    var inp = document.querySelector('[data-model-q="' + slot + '"]');
    var q = inp ? inp.value.trim() : '';
    if (!q) throw new Error('Впишіть модель');
    S.models[slot] = { query: q, loading: true };
    draw();
    return VI.api('POST', 'lookup', { kind: kind, query: q, fresh: !!fresh }).then(function (d) {
      S.models[slot] = { query: q, data: d };
    }).catch(function (e) {
      S.models[slot] = { query: q, error: e.message };
    }).then(function () { save(); if (location.hash.indexOf('#/vypocet') === 0) draw(); });
  }
  function expNeed() {   // heating expansion vessel need (same formula as the tool)
    var E = S.tools.exp, vo = num(E.vo, 0) || heatWaterVolume();
    if (!vo) return null;
    var n = nExp(num(E.tmax, 80)), pd = num(E.h, 5) * 0.0981 + 0.2, ph = num(E.pmax, 2.5);
    return ph > pd ? 1.3 * vo * n * (ph + 1) / (ph - pd) : null;
  }
  function checksKotel(d) {
    var r = calcHeat(), out = [];
    if (!r.rooms.length) return [check(null, 'Додайте кімнати в «Опалення», щоб порівняти котел з потребою будинку.')];
    var need = r.boilerKw, mild = r.total / 1000 * (20 - 5) / (20 - tOut());
    if (d.power_max_kw != null) out.push(check(d.power_max_kw >= need, 'Потужність ' + d1(d.power_max_kw) + ' кВт ' + (d.power_max_kw >= need ? '≥' : '<') + ' потрібно ' + d1(need) + ' кВт (тепловтрати + 10 %).'));
    if (d.power_min_kw != null) out.push(check(d.power_min_kw <= mild, 'Мінімальна ' + d1(d.power_min_kw) + ' кВт; при +5 °C будинку треба ≈ ' + d1(mild) + ' кВт.' + (d.power_min_kw > mild ? ' Котел часто вмикатиметься й вимикатиметься (тактування).' : '')));
    if (d.max_flow_temp_c != null) out.push(check(d.max_flow_temp_c >= num(S.heat.tf, 70), 'Макс. подача ' + d.max_flow_temp_c + ' °C, у розрахунку ' + num(S.heat.tf, 70) + ' °C.'));
    var en = expNeed();
    if (d.expansion_vessel_l != null && en) out.push(check(d.expansion_vessel_l >= en, 'Вбудований бак ' + d.expansion_vessel_l + ' л, потрібно ≈ ' + d1(en) + ' л.' + (d.expansion_vessel_l < en ? ' Додайте окремий бак (вкладка «Ще» → «Бак»).' : '')));
    if (d.pump_head_m != null) out.push(check(d.pump_head_m >= r.pumpKpa / 9.81, 'Насос котла ' + d1(d.pump_head_m) + ' м, системі треба ≈ ' + d1(r.pumpKpa / 9.81) + ' м.'));
    if (d.dhw_power_kw != null || d.builtin_tank_l != null) out.push(check(null, 'Гаряча вода: ' + (d.dhw_power_kw != null ? d1(d.dhw_power_kw) + ' кВт' : '') + (d.builtin_tank_l ? ', бойлер ' + d.builtin_tank_l + ' л' : '') + '. Порівняйте з вкладкою «Бойлер».'));
    return out;
  }
  function checksBojler(d) {
    var b = calcBoiler(), out = [], p = num(S.water.p, 3);
    if (d.volume_l != null) out.push(check(d.volume_l >= b.need * 0.95, 'Об’єм ' + d.volume_l + ' л, рекомендовано ' + b.size + ' л (' + num(S.boiler.people, 4) + ' осіб).'));
    if (d.element_kw) {
      var h = (d.volume_l || b.size) * 1.163 * 45 / 1000 / d.element_kw;
      out.push(check(S.boiler.heat === 'night' ? h <= 8 : null, 'ТЕН ' + d1(d.element_kw) + ' кВт нагріває весь бак ≈ за ' + d1(h) + ' год' + (S.boiler.heat === 'night' ? ' (нічний тариф — 8 год).' : '.')));
    }
    if (d.coil_kw) out.push(check(null, 'Від котла через змійовик ' + d1(d.coil_kw) + ' кВт — нагрів ≈ ' + Math.round((d.volume_l || b.size) * 1.163 * 45 / 1000 / d.coil_kw * 60) + ' хв. Котел має дати щонайменше ' + d1(d.coil_kw) + ' кВт.'));
    if (d.max_pressure_bar != null) out.push(check(p <= d.max_pressure_bar * 0.8, 'Макс. тиск бойлера ' + d.max_pressure_bar + ' бар, у мережі ' + p + ' бар.' + (p > d.max_pressure_bar * 0.8 ? ' Поставте редуктор тиску.' : '')));
    out.push(check(null, 'Обов’язково: запобіжний клапан і розширювальний бак для гарячої води (вкладка «Ще» → «Бак»).'));
    return out;
  }
  function parseRange(s) { var m = String(s || '').replace(/,/g, '.').match(/(\d+(?:\.\d+)?)\s*[-–…]\s*(\d+(?:\.\d+)?)/); return m ? [Number(m[1]), Number(m[2])] : null; }
  function checksKol(need, extra) {
    return function (d) {
      var out = [];
      if (d.outlets != null && need != null) out.push(check(d.outlets >= need, 'Виходів ' + d.outlets + ', потрібно ' + need + '.' + (d.outlets > need ? ' Зайві закрийте заглушками.' : '')));
      if (extra) out = out.concat(extra(d));
      return out;
    };
  }
  function kolWaterChecks() {
    var rm = calcWaterManifold();
    return checksKol(rm.nC, function (d) {
      var o = [];
      if (rm.nH) o.push(check(null, 'Для гарячої води потрібен ще один колектор на ' + rm.nH + ' виходів.'));
      if (d.max_pressure_bar != null) o.push(check(num(S.water.p, 3) <= d.max_pressure_bar, 'Макс. тиск ' + d.max_pressure_bar + ' бар, у мережі ' + num(S.water.p, 3) + ' бар.'));
      if (d.inlet && rm.mainC) o.push(check(null, 'Вхід ' + esc(d.inlet) + ' — труба до колектора ' + esc(dimName(waterMats().cold, rm.mainC.sz)) + '. Потрібен перехідник під цей вхід.'));
      return o;
    });
  }
  function kolHeatChecks() {
    var r = calcHeat();
    return checksKol(r.outs || 0, function (d) {
      var o = [];
      if (d.max_temp_c != null) o.push(check(d.max_temp_c >= num(S.heat.tf, 70), 'Макс. температура ' + d.max_temp_c + ' °C, подача ' + num(S.heat.tf, 70) + ' °C.'));
      return o;
    });
  }
  function kolFloorChecks() {
    var f = calcFloor();
    return checksKol(f.loops, function (d) {
      var o = [], rg = parseRange(d.flowmeter_range_lmin);
      var flows = [].concat.apply([], f.rows.map(function (x) { return x.lp.map(function (l) { return l.ls * 60; }); }));   // л/хв на контур
      if (rg && flows.length) {
        var mx = Math.max.apply(null, flows), mn = Math.min.apply(null, flows);
        o.push(check(mx <= rg[1] && mn >= rg[0] * 0.9, 'Витрата на контур ' + d2(mn) + '–' + d2(mx) + ' л/хв за розрахунком, витратоміри ' + rg[0] + '–' + rg[1] + ' л/хв.'));
      }
      if (d.flowmeters === false) o.push(check(null, 'Без витратомірів контури складніше налаштувати — краще колектор з витратомірами.'));
      return o;
    });
  }
  function checksRad(x) {
    return function (d) {
      var out = [], H = S.heat, dt = lmtd(num(H.tf, 70), num(H.tr, 55), num(x.r.t, 20));
      if (d.output_w_75_65_20 && dt > 5) {
        var real = d.output_w_75_65_20 * Math.pow(dt / DT_N, d.exponent_n || 1.3), need = x.rad / x.n;
        out.push(check(real >= need * 0.97, 'При ' + num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C дає ≈ ' + Math.round(real) + ' Вт, кімнаті треба ' + Math.round(need) + ' Вт' + (x.n > 1 ? ' на кожен з ' + x.n : '') + '.' + (real < need * 0.97 ? ' Візьміть довший або тип 22/33.' : '')));
      }
      return out;
    };
  }
  function checksPump(needKpa, flowM3h) {
    return function (d) {
      var out = [];
      if (d.max_head_m != null) out.push(check(d.max_head_m >= needKpa / 9.81, 'Макс. напір ' + d1(d.max_head_m) + ' м, потрібно ≈ ' + d1(needKpa / 9.81) + ' м.'));
      if (d.max_flow_m3h != null) out.push(check(d.max_flow_m3h >= flowM3h, 'Макс. витрата ' + d2(d.max_flow_m3h) + ' м³/год, потрібно ' + d2(flowM3h) + ' м³/год.'));
      return out;
    };
  }
  function modelActs() {
    return {
      mLookup: function (el) { return mLookup(el.dataset.slot, el.dataset.kind); },
      mFresh: function (el) { return mLookup(el.dataset.slot, el.dataset.kind, true); },
      mClear: function (el) { delete S.models[el.dataset.slot]; save(); draw(); },
      mManual: function (el) { var M = S.models[el.dataset.slot] || {}; S.models[el.dataset.slot] = { query: M.query, data: { name: M.query || 'Моя модель', sources: [] } }; save(); draw(); },
      mEdit: function (el) {
        var d = model(el.dataset.slot), key = el.dataset.key, f = MFIELDS[el.dataset.kind].find(function (x) { return x[0] === key; });
        VI.openDlg('<form><h2>' + esc(f[1]) + '</h2>' + fld('', 'v', d[key] == null ? '' : d[key]) + VI.dlgButtons('Готово') + '</form>', function (fd) {
          var v = String(fd.get('v')).trim(), n = Number(v.replace(',', '.'));
          d[key] = v === '' ? null : /^(так|ano|yes|true)$/i.test(v) ? true : /^(ні|ne|no|false)$/i.test(v) ? false : isFinite(n) && v !== '' ? n : v;
          save(); draw();
        });
      }
    };
  }

  // ======================================================================
  // PLAN: будинок по поверхах, кімнати по порядку від котла / колектора → схема, перенесення в розрахунки, варіанти
  // ======================================================================
  function P() {
    if (!S.plan) S.plan = { floors: 1, basement: false, h: 2.9, src: 0, layer: 'heat', heatStyle: 'manifold', waterStyle: 'manifold' };
    var p = S.plan;
    // the plan from sizes (see «PLAN FROM SIZES» below)
    if (!p.kind) p.kind = 'house';
    if (!p.U) p.U = JSON.parse(JSON.stringify(U_PRESET[S.heat.build] || U_PRESET.new));
    if (!p.flat) p.flat = { above: 'nb', below: 'nb', fl: 2 };
    if (!p.roof) p.roof = 'attic';
    if (!p.heatSrc) p.heatSrc = 'own';
    return p;
  }
  function levels() {
    var p = P(), out = [];
    if (p.basement) out.push(-1);
    for (var i = 0; i < Math.max(1, num(p.floors, 1)); i++) out.push(i);
    return out;
  }
  function levelName(l) { return l === -1 ? 'Підвал' : l === 0 ? '1-й поверх (přízemí)' : (l + 1) + '-й поверх'; }
  function levelShort(l) { return l === -1 ? 'Підвал' : (l + 1) + '-й пов.'; }
  function rLevel(r) { return num(r.level, 0); }
  function rDist(r, i) { return r.dist != null && r.dist !== '' ? num(r.dist, 3) : 3 * (i + 1); }
  function vert(r) { return Math.abs(rLevel(r) - num(P().src, 0)) * num(P().h, 2.9); }
  function plUa(n, one, few, many) { n = Math.abs(Math.round(n)) % 100; var d = n % 10; return n > 10 && n < 20 ? many : d === 1 ? one : d >= 2 && d <= 4 ? few : many; }
  function plCz(n, one, few, many) { n = Math.abs(Math.round(n)); return n === 1 ? one : n >= 2 && n <= 4 ? few : many; }
  function roomsSorted() {
    return S.heat.rooms.map(function (r, i) { return { r: r, i: i, d: rDist(r, i) }; })
      .sort(function (a, b) { return rLevel(b.r) - rLevel(a.r) || a.d - b.d; });
  }
  function roomFx(r) { var o = {}; Object.keys(r.fx || {}).forEach(function (k) { if (num(r.fx[k], 0) > 0 && FXK[k]) o[k] = num(r.fx[k], 0); }); return o; }

  // Перенести план у всі розрахунки
  function applyPlan(heatStyle, waterStyle) {
    var p = P(), lv = levels();
    heatStyle = heatStyle || p.heatStyle; waterStyle = waterStyle || p.waterStyle;
    // the plan from sizes measures every line; the list of rooms only knows their order
    var geo = wizOn() && geoRooms().length ? geoDistances(heatStyle, waterStyle) : null;
    if (geo) {
      p.src = num(srcAt().l, 0);
      geoRooms().forEach(function (r) { var o = geo.d[r.id]; if (o) r.dist = o.d; });
    }
    var h = num(p.h, 2.9), src = num(p.src, 0);
    var rooms = roomsSorted();
    function lineLen(x, perFloor) { return Math.round((x.d + (perFloor ? 0 : vert(x.r)) + 1) * 10) / 10; }
    function gw(x) { return geo && geo.d[x.r.id] && geo.d[x.r.id].w != null ? geo.d[x.r.id] : null; }
    function wd(x) { var o = gw(x); return o ? o.w : x.d; }
    function lineLenW(x, perFloor) { var o = gw(x); return o ? Math.round((o.w + (perFloor ? 0 : o.vw) + 1) * 10) / 10 : lineLen(x, perFloor); }
    // manifolds placed on the plan: every line is measured from its own manifold, each manifold has its feed from the source
    var mfh = geo && !central() && heatStyle !== 'tee' ? eqOf('mfh') : [], mff = geo && !central() ? eqOf('mff') : [], mfw = geo && waterStyle !== 'tee' ? eqOf('mfw') : [];
    rooms.forEach(function (x) {
      x.r.dist = x.d; x.r.line = lineLen(x, heatStyle === 'floor'); x.r.fdist = geo && geo.d[x.r.id] ? geo.d[x.r.id].f : x.d;
      var o = geo && geo.d[x.r.id];
      if (o && o.hel != null) x.r.hel = o.hel; else delete x.r.hel;
      if (mfh.length && o && o.mfl != null) { x.r.line = r1(x.d + num(o.v, 0) + 1); x.r.mfl = String(o.mfl); } else delete x.r.mfl;
      if (mff.length && o && o.ffl != null) x.r.ffl = String(o.ffl); else delete x.r.ffl;
    });
    if (mff.length) S.floor.feed = r1(geo.rt.feeds.filter(function (f) { return f.k === 'mff'; }).reduce(function (t, f) { return t + f.len; }, 0));
    // ---- heating (central heating of a block of flats: radiators on the building's risers — piping stays as it is)
    if (geo && central()) { /* nothing to lay out */ }
    else if (mfh.length) {
      S.heat.input = 'manifold'; S.heat.mfMain = 2; S.heat.mfPer = true; S.heat.mfFeed = {};
      geo.rt.feeds.forEach(function (f) { if (f.k === 'mfh') S.heat.mfFeed[String(eqLvl(f.e))] = f.len; });
    }
    else if (heatStyle === 'manifold' || heatStyle === 'floor') { S.heat.input = 'manifold'; S.heat.mfMain = 2; S.heat.mfPer = heatStyle === 'floor'; S.heat.mfFeed = {}; }
    else {
      S.heat.input = 'sections';
      var secs = [{ id: 'hm', name: L10('Від котла до 1-го трійника'), parent: '0', length: num(p.mainLen, 1), elbows: 2, rads: [] }], riser = {};
      riser[src] = 'hm';
      lv.filter(function (l) { return l > src; }).forEach(function (l) { var id = 'hr' + l; secs.push({ id: id, name: L10('Стояк → ' + levelShort(l)), parent: riser[l - 1] || '0', length: h, elbows: 0, rads: [] }); riser[l] = id; });
      lv.filter(function (l) { return l < src; }).sort(function (a, b) { return b - a; }).forEach(function (l) { var id = 'hr' + l; secs.push({ id: id, name: L10('Стояк → ' + levelShort(l)), parent: riser[l + 1] || '0', length: h, elbows: 0, rads: [] }); riser[l] = id; });
      lv.forEach(function (l) {
        var prev = riser[l], pd = 0;
        rooms.filter(function (x) { return rLevel(x.r) === l && split(x.r).rad > 0; }).forEach(function (x) {
          var id = 'hs' + x.r.id;
          secs.push({ id: id, name: L10('До: ') + x.r.name, parent: prev, length: Math.max(0.5, x.d - pd), elbows: 2, rads: [x.r.id] });
          prev = id; pd = x.d;
        });
      });
      S.heat.sections = secs;
    }
    // ---- water
    var anyFx = rooms.some(function (x) { return Object.keys(roomFx(x.r)).length; });
    if (anyFx) {
      if (waterStyle === 'manifold' || waterStyle === 'floor') {
        var wpf = waterStyle === 'floor' && !mfw.length;
        S.water.input = 'manifold'; S.water.mfMain = 2; S.water.mfPer = wpf || mfw.length > 0; S.water.mfFeed = {}; S.water.mfHot = {};
        // placed water manifolds: cold from the inlet, hot from the tank (if it is on the plan), each manifold its own
        geo && geo.rt.wfeeds.forEach(function (f) { var g = String(eqLvl(f.e)); if (f.k === 'cold') S.water.mfFeed[g] = f.len; if (f.k === 'hot') S.water.mfHot[g] = f.len; });
        S.water.lines = [];
        rooms.forEach(function (x) {
          var fx = roomFx(x.r), o = gw(x);
          Object.keys(fx).forEach(function (k) { for (var n = 0; n < fx[k]; n++) S.water.lines.push(Object.assign({ fx: k, len: lineLenW(x, wpf), name: x.r.name, lv: rLevel(x.r) }, o && o.wel != null ? { el: o.wel } : {}, o && o.wml != null && mfw.length ? { mg: String(o.wml) } : {})); });
        });
      } else {
        S.water.input = 'sections';
        var ws = [{ id: 'wm', name: L10('Від лічильника до 1-го трійника'), parent: '0', length: num(p.mainLen, 1), rise: 0, elbows: 2, fx: {} }], wr = {};
        wr[src] = 'wm';
        lv.filter(function (l) { return l > src; }).forEach(function (l) { var id = 'wr' + l; ws.push({ id: id, name: L10('Стояк → ' + levelShort(l)), parent: wr[l - 1] || '0', length: h, rise: h, elbows: 0, fx: {} }); wr[l] = id; });
        lv.filter(function (l) { return l < src; }).sort(function (a, b) { return b - a; }).forEach(function (l) { var id = 'wr' + l; ws.push({ id: id, name: L10('Стояк → ' + levelShort(l)), parent: wr[l + 1] || '0', length: h, rise: -h, elbows: 0, fx: {} }); wr[l] = id; });
        lv.forEach(function (l) {
          var prev = wr[l], pd = 0;
          rooms.filter(function (x) { return rLevel(x.r) === l && Object.keys(roomFx(x.r)).length; }).sort(function (a, b) { return wd(a) - wd(b); }).forEach(function (x) {
            var id = 'ws' + x.r.id;
            ws.push({ id: id, name: L10('До: ') + x.r.name, parent: prev, length: Math.max(0.5, r1(wd(x) - pd)), rise: 0, elbows: 2, fx: roomFx(x.r) });
            prev = id; pd = wd(x);
          });
        });
        S.water.sections = ws;
      }
      // ---- sewer
      var sfx = {};
      var map = { umyv: 'umyv', wc: 'wc75', bidet: 'bidet', sprcha: 'sprcha', vana: 'vana', drez: 'drez', mycka: 'mycka', pracka: 'pracka', vylevka: 'vylevka', pisoar: 'pisoar' };
      rooms.forEach(function (x) { var fx = roomFx(x.r); Object.keys(fx).forEach(function (k) { if (map[k]) sfx[map[k]] = (sfx[map[k]] || 0) + fx[k]; }); });
      S.sewer.fx = sfx;
      var wl = rooms.filter(function (x) { return Object.keys(roomFx(x.r)).length; }).map(function (x) { return rLevel(x.r); });
      S.sewer.stack = Math.round(((Math.max.apply(null, wl) - Math.min(0, Math.min.apply(null, wl)) + 1) * h + 1) * 10) / 10;
      // branches measured from each group of fixtures to the stack; the house drain to the nearest outer wall + 1,5 m outside
      if (geo && geo.rt.sewer.length) {
        var nfx = 0, sum = 0;
        geo.rt.sewer.forEach(function (x) { Object.keys(x.fx).forEach(function (k) { nfx += x.fx[k]; sum += x.fx[k] * (x.len + 0.5); }); });
        if (nfx) S.sewer.conn = r1(sum / nfx);
        if (p.kind !== 'flat' && geo.rt.st) {
          var st = geo.rt.st, bb = VP.bbox(VP.onLevel(S.heat.rooms, Math.min.apply(null, lv)));
          if (bb) S.sewer.main = r1(Math.min(st.x - bb.x0, bb.x1 - st.x, st.y - bb.y0, bb.y1 - st.y) + 1.5);
        }
      }
    }
    S.tools.exp.h = Math.round(((Math.max.apply(null, lv) - src) * h + 1.5) * 10) / 10;
    p.heatStyle = heatStyle; p.waterStyle = waterStyle;
  }

  // ---- variants: same house, different systems ----
  var PRICES = null, PRICES_AT = 0, PRICE_LIST = [];
  // supplier names differ from ours: matched by tokens (norms.js)
  function fuzzyFind(list, it) { return window.VI_NORMS.match(list, it); }
  function priceFor(it) { var c = fuzzyFind(PRICE_LIST, it); return c ? c.price : 0; }
  function loadPrices() {
    if (PRICES && Date.now() - PRICES_AT < 60000) return Promise.resolve(PRICES);
    return Promise.all([VI.api('GET', 'catalog').catch(function () { return []; }), VI.api('GET', 'stock').catch(function () { return []; })]).then(function (r) {
      PRICES = {}; PRICES_AT = Date.now();
      PRICE_LIST = r[1].concat(r[0].filter(function (c) { return c.kind !== 'work'; })).filter(function (c) { return c.price; });
      PRICE_LIST.forEach(function (c) { PRICES[c.name] = c.price; if (c.name_cz) PRICES[c.name_cz] = c.price; });
      return PRICES;
    });
  }
  function summarize(bag) {
    var o = { pipe: 0, fit: 0, valve: 0, rad: 0, cost: 0, priced: 0, unpriced: 0 };
    bag.list().forEach(function (it) {
      var q = it.unit === 'м' ? Math.ceil(it.qty) : Math.round(it.qty);
      if (it.group === 'pipe') o.pipe += q; else if (it.group === 'fit') o.fit += q; else if (it.group === 'valve') o.valve += q; else if (it.group === 'rad') o.rad += q;
      var pr = PRICES && (PRICES[it.name] || PRICES[it.name_cz] || priceFor(it));
      if (pr) { o.cost += pr * q; o.priced++; } else o.unpriced++;
    });
    return o;
  }
  var VARIANTS = [
    { k: 'rt', ua: 'Радіатори, трійники (магістраль)', heat: 'tee', fl: 'none', pro: 'Найменше труби, звично', con: 'З’єднання в підлозі/стінах, складніше балансувати' },
    { k: 'rm', ua: 'Радіатори через колектор', heat: 'manifold', fl: 'none', pro: 'Кожен радіатор окремо, без з’єднань у підлозі', con: 'Більше труби, потрібен колектор' },
    { k: 'rf', ua: 'Радіатори, колектор на кожному поверсі', heat: 'floor', fl: 'none', multi: true, pro: 'Коротші лінії, на кожному поверсі все перекривається окремо', con: 'Кілька колекторів і шаф' },
    { k: 'ff', ua: 'Тепла підлога всюди (радіатор догріває, де треба)', heat: 'manifold', fl: 'both', pro: 'Комфорт, низька температура — ідеально для теплового насоса', con: 'Дорожче, довше гріє, потрібна стяжка' },
    { k: 'mix', ua: 'Підлога у ванних + радіатори', heat: 'manifold', fl: 'bath', pro: 'Тепла підлога там, де найприємніше', con: 'Потрібен змішувальний вузол при котлі 70 °C' }
  ];
  function computeVariant(v, waterStyle) {
    var keep = JSON.stringify(S), out;
    try {
      S.heat.rooms.forEach(function (r) { r.floor = v.fl === 'none' ? false : v.fl === 'both' ? 'both' : (num(r.t, 20) >= 23 ? 'only' : false); });
      applyPlan(v.heat, waterStyle);
      var all = new Bag();
      ['heat', 'floor', 'water'].forEach(function (m) { if (m === 'water' && !(S.water.lines || []).length && !S.water.sections.length) return; bagFor(m).list().forEach(function (it) { all.add(it.name, it.name_cz, it.unit, it.qty, it.group); }); });
      var h = calcHeat(), f = calcFloor();
      out = summarize(all);
      out.pump = h.totalRad > 0 ? h.pumpKpa / 9.81 : 0; out.fl = f.totalQ || 0; out.loops = f.loops || 0; out.mix = f.mix;
    } finally { S = JSON.parse(keep); }
    return out;
  }
  function pickVariant(k) {
    var v = VARIANTS.find(function (x) { return x.k === k; });
    S.heat.rooms.forEach(function (r) { r.floor = v.fl === 'none' ? false : v.fl === 'both' ? 'both' : (num(r.t, 20) >= 23 ? 'only' : false); });
    applyPlan(v.heat, P().waterStyle);
  }

  // ---- SVG schematic ----
  var FXI = { umyv: 'Ум', wc: 'WC', bidet: 'Бд', sprcha: 'Душ', vana: 'Ван', drez: 'Мий', mycka: 'ПММ', pracka: 'Прк', vylevka: 'Вил', zahrada: 'Сад', pisoar: 'Пс' };
  var FXI_CZ = { umyv: 'Um', wc: 'WC', bidet: 'Bd', sprcha: 'Spr', vana: 'Va', drez: 'Dř', mycka: 'Myč', pracka: 'Pr', vylevka: 'Výl', zahrada: 'Zahr', pisoar: 'Pis' };
  var SHORT_CZ = [[/рушн\./g, 'žebř.'], [/конв\./g, 'konv.'], [/секц\./g, 'čl.'], [/Вт ел\./g, 'W el.']];
  // opts.cz — Czech labels for the client's document; opts.layer — which network to draw
  function planSvg(opts) {
    opts = opts || {};
    var cz = !!opts.cz || UI_CZ, L = function (ua, c) { return cz ? c : ua; };
    var p = P(), layer = opts.layer || p.layer || 'heat', lv = levels().slice().sort(function (a, b) { return b - a; });
    var fxi = cz ? FXI_CZ : FXI;
    var shortOf = function (hz) { var t = hz.short || ''; if (cz) SHORT_CZ.forEach(function (x) { t = t.replace(x[0], x[1]); }); return t; };
    var lvShort = function (l) { return cz ? (l === -1 ? 'Suterén' : (l + 1) + '. NP') : levelShort(l); };
    var src = num(p.src, 0), rooms = roomsSorted();
    var H = S.heat, hr = calcHeat(), fr = calcFloor();
    var mHeat = MAT[H.mat] || MAT.multi;
    var BAND = 164, X0 = 130, GAP = 18, PAD = 12, LY = 130;
    // діаметри по ділянках (лише коли розведено трійниками)
    var wsr = layer === 'water' && S.water.input === 'sections' && S.water.sections.length ? calcWaterSections() : null;
    var hinfo = layer === 'heat' && S.heat.input === 'sections' ? hr.info : null;
    var WM = waterMats();
    function dLab(id) {
      if (hinfo && hinfo[id]) return dShort(mHeat, hinfo[id].sz);
      var i = wsr && wsr.info[id];
      return i ? L('х', 'S') + dShort(WM.cold, i.c) + (i.h ? ' ' + L('г', 'T') + dShort(WM.hot, i.h) : '') : null;
    }
    function rLab(id) {
      if (hinfo && hinfo[id]) return hinfo[id].redIn ? redTxt(mHeat, hinfo[id].redIn) : null;
      var i = wsr && wsr.info[id];
      if (!i) return null;
      if (i.redIn && i.redInH) return L('х', 'S') + redTxt(WM.cold, i.redIn) + ' ' + L('г', 'T') + redTxt(WM.hot, i.redInH);
      return i.redIn ? (i.h ? L('х', 'S') : '') + redTxt(WM.cold, i.redIn) : i.redInH ? L('г', 'T') + redTxt(WM.hot, i.redInH) : null;
    }
    var pre = layer === 'heat' ? 'h' : 'w';
    function tx(x, y, s, o) { o = o || {}; return '<text x="' + x + '" y="' + y + '" font-size="' + (o.fs || 11) + '" font-weight="800" fill="' + (o.c || '#15202B') + '" text-anchor="' + (o.a || 'middle') + '" stroke="#fff" stroke-width="3" paint-order="stroke">' + esc(s) + '</text>'; }
    var lastEnd = 0;
    function redMark(x, y, s) {
      var tx0 = Math.max(x - 4, lastEnd + 8); lastEnd = tx0 + (s.length + 2) * 6.4;
      return '<rect x="' + (x - 5) + '" y="' + (y - 5) + '" width="10" height="10" transform="rotate(45 ' + x + ' ' + y + ')" fill="#F59E0B" stroke="#fff" stroke-width="1.5"/>' + tx(tx0, y + 20, '⇣ ' + s, { c: '#B45309', a: 'start', fs: 10.5 });
    }
    var bands = {}, maxW = X0 + 120;
    lv.forEach(function (l, bi) {
      var x = X0 + 24, list = rooms.filter(function (r) { return rLevel(r.r) === l; });
      bands[l] = { y: PAD + bi * BAND, rooms: list.map(function (r) { var w = Math.max(96, Math.min(190, num(r.r.area, 10) * 6)); var o = { x: x, w: w, r: r }; x += w + GAP; return o; }) };
      maxW = Math.max(maxW, x + 10);
    });
    var W = maxW, Ht = PAD * 2 + lv.length * BAND;
    var col = layer === 'heat' ? ['#C2410C', '#1D5FA8'] : layer === 'water' ? ['#1D5FA8', '#C2410C'] : ['#7A5B3A', '#7A5B3A'];
    var svg = '<svg viewBox="0 0 ' + W + ' ' + Ht + '" width="' + W + '" height="' + Ht + '" role="img" aria-label="' + L('Схема будинку: ', 'Schéma: ') + (layer === 'heat' ? L('опалення', 'vytápění') : layer === 'water' ? L('вода', 'vodovod') : L('каналізація', 'kanalizace')) + '" style="font-family:Manrope,system-ui,sans-serif">' +
      '<rect x="0" y="0" width="' + W + '" height="' + Ht + '" fill="#fff"/>';
    // floors
    lv.forEach(function (l) {
      var y = bands[l].y;
      svg += '<rect x="2" y="' + y + '" width="' + (W - 4) + '" height="' + (BAND - 8) + '" rx="12" fill="' + (l === src ? '#F7F8F5' : '#FFFFFF') + '" stroke="#E2E4E0"/>' +
        '<text x="12" y="' + (y + 20) + '" font-size="12" font-weight="800" fill="#5B6470">' + esc(lvShort(l)) + '</text>';
    });
    // riser
    var sy0 = (bands[num(p.src, 0)] ? bands[num(p.src, 0)].y : bands[lv[0]].y) + 66;
    var top = Math.min(sy0, bands[lv[0]].y + LY), bot = Math.max(sy0, bands[lv[lv.length - 1]].y + LY);
    if (lv.length) {
      svg += '<line x1="' + (X0 - 6) + '" y1="' + top + '" x2="' + (X0 - 6) + '" y2="' + bot + '" stroke="' + col[0] + '" stroke-width="4"/>';
      if (layer !== 'sewer') svg += '<line x1="' + (X0 + 2) + '" y1="' + top + '" x2="' + (X0 + 2) + '" y2="' + bot + '" stroke="' + col[1] + '" stroke-width="3" stroke-dasharray="' + (layer === 'water' ? '6 4' : '0') + '"/>';
    }
    // source
    var sy = bands[src] ? bands[src].y : bands[lv[0]].y;
    var mainD = dLab(pre + 'm');
    var srcText = layer === 'heat' ? [L('Котел', 'Zdroj tepla'), mainD ? L('вихід ', 'výstup ') + mainD + L(' мм', ' mm') : S.heat.input === 'manifold' ? L('+ колектор', '+ rozdělovač') : ''] : layer === 'water' ? [L('Лічильник', 'Vodoměr'), mainD ? mainD + L(' мм', ' mm') : S.water.input === 'manifold' ? L('+ колектор', '+ rozdělovač') : ''] : [L('Стояк', 'Stoupačka'), 'HT/KG'];
    svg += '<rect x="14" y="' + (sy + 34) + '" width="98" height="64" rx="10" fill="#15202B"/><text x="63" y="' + (sy + 60) + '" font-size="12" font-weight="800" fill="#fff" text-anchor="middle">' + esc(srcText[0]) + '</text><text x="63" y="' + (sy + 78) + '" font-size="11" fill="#C9CFD6" text-anchor="middle">' + esc(srcText[1]) + '</text>' +
      '<line x1="112" y1="' + (sy + 66) + '" x2="' + (X0 - 6) + '" y2="' + (sy + 66) + '" stroke="' + col[0] + '" stroke-width="4"/>';
    // rooms
    lv.forEach(function (l) {
      var b = bands[l], ly = b.y + LY;
      if (b.rooms.length) {
        var last = b.rooms[b.rooms.length - 1];
        svg += '<line x1="' + (X0 - 6) + '" y1="' + ly + '" x2="' + (last.x + last.w / 2) + '" y2="' + ly + '" stroke="' + col[0] + '" stroke-width="3"/>';
        if (layer !== 'sewer') svg += '<line x1="' + (X0 + 2) + '" y1="' + (ly + 7) + '" x2="' + (last.x + last.w / 2) + '" y2="' + (ly + 7) + '" stroke="' + col[1] + '" stroke-width="2.5" stroke-dasharray="' + (layer === 'water' ? '6 4' : '0') + '"/>';
      }
      b.rooms.forEach(function (o) {
        var r = o.r.r, sp = split(r), fx = roomFx(r), fxs = Object.keys(fx), mode = fmode(r);
        var hasLoad = layer === 'heat' ? sp.q > 0 : fxs.length > 0;
        var onTrunk = layer === 'heat' ? sp.rad > 0 : hasLoad;   // підлога живиться від свого колектора
        var fill = mode !== 'none' && layer === 'heat' ? '#FDF1E7' : '#FFFFFF';
        svg += '<rect x="' + o.x + '" y="' + (b.y + 26) + '" width="' + o.w + '" height="80" rx="10" fill="' + fill + '" stroke="' + (hasLoad ? '#15202B' : '#C9CDC5') + '" stroke-width="1.5"/>' +
          '<text x="' + (o.x + 8) + '" y="' + (b.y + 44) + '" font-size="12" font-weight="800" fill="#15202B">' + esc((cz ? roomCz(r.name) : r.name).slice(0, 18)) + '</text>' +
          '<text x="' + (o.x + 8) + '" y="' + (b.y + 60) + '" font-size="10.5" fill="#5B6470">' + String(num(r.area, 0)).replace('.', ',') + L(' м² · ', ' m² · ') + String(o.r.d).replace('.', ',') + (layer === 'heat' ? L(' м від котла', ' m od zdroje') : L(' м від вводу', ' m od přípojky')) + '</text>';
        var line2 = '', line3 = '';
        if (layer === 'heat') {
          line2 = Math.round(sp.q) + L(' Вт', ' W');
          var nH = Math.max(1, num(r.rads, 1)), hz = sp.rad > 0 ? pickHeater(r, sp.rad / nH) : sp.el > 0 ? pickHeater(r, sp.el / nH) : null;
          var hs = hz ? (nH > 1 ? nH + '× ' : '') + shortOf(hz) : '';
          line3 = mode === 'only' ? L('тепла підлога', 'podlahové topení') : mode === 'both' ? (hz ? L('підл. + ', 'podl. + ') + hs : L('тепла підлога', 'podlahové topení')) : hs || L('радіатор', 'otopné těleso');
          var br = (hr.branches || []).find(function (x) { return x.name === r.name; });
          if (br) line2 += ' · ' + dShort(mHeat, br.sz) + L(' мм', ' mm');
        } else if (layer === 'water') {
          line2 = fxs.map(function (k) { return (fxi[k] || k) + (fx[k] > 1 ? '×' + fx[k] : ''); }).join(' ') || '—';
          var rw = (calcWaterManifold().rows || []).filter(function (x) { return x.l.name === r.name; });
          if (rw.length) line3 = L('лінії: ', 'potrubí: ') + rw.map(function (x) { return dShort(waterMats().cold, x.c); }).join(', ') + L(' мм', ' mm');
        } else {
          var dn = 0;
          fxs.forEach(function (k) { var m = { wc: 100, vana: 50, sprcha: 50, drez: 50, mycka: 50, pracka: 50, umyv: 40, bidet: 40, vylevka: 70, pisoar: 50 }[k] || 50; dn = Math.max(dn, m); });
          line2 = fxs.map(function (k) { return fxi[k] || k; }).join(' ') || '—';
          line3 = dn ? L('до стояка ', 'do stoupačky ') + htName(dn) : '';
        }
        svg += '<text x="' + (o.x + 8) + '" y="' + (b.y + 78) + '" font-size="11" fill="#15202B">' + esc(line2) + '</text>' +
          '<text x="' + (o.x + 8) + '" y="' + (b.y + 94) + '" font-size="10.5" fill="' + col[0] + '" font-weight="700">' + esc(line3) + '</text>';
        if (onTrunk) svg += '<line x1="' + (o.x + o.w / 2) + '" y1="' + (b.y + 106) + '" x2="' + (o.x + o.w / 2) + '" y2="' + ly + '" stroke="' + col[0] + '" stroke-width="2.5"/><circle cx="' + (o.x + o.w / 2) + '" cy="' + ly + '" r="4" fill="' + col[0] + '"/>';
      });
      // діаметри на магістралі та редукції
      if (layer !== 'sewer' && (hinfo || wsr)) {
        var xp = X0 - 6; lastEnd = 0;
        if (l !== num(p.src, 0)) {
          var rd = dLab(pre + 'r' + l), rr = rLab(pre + 'r' + l);
          if (rd) svg += tx(X0 - 12, b.y + 62, L('стояк', 'stoupačka'), { a: 'end', fs: 10, c: '#5B6470' }) + tx(X0 - 12, b.y + 76, rd + (layer === 'heat' ? L(' мм', ' mm') : ''), { a: 'end', c: col[0] });
          if (rr) svg += tx(X0 - 12, b.y + 92, '⇣ ' + rr, { a: 'end', fs: 10.5, c: '#B45309' });
        }
        b.rooms.forEach(function (o) {
          var id = pre + 's' + o.r.r.id, d = dLab(id);
          if (!d) return;
          var cx = o.x + o.w / 2, r = rLab(id);
          svg += tx((xp + cx) / 2, ly - 6, d, { c: col[0] });
          if (r) svg += redMark(xp + (xp === X0 - 6 ? 14 : 0), ly + 3, r);
          xp = cx;
        });
      }
    });
    return svg + '</svg>';
  }

  // список ділянок магістралі: діаметр і де ставити перехід
  function pipeList(layer) {
    var list, info, kind = layer, title;
    if (layer === 'heat' && S.heat.input === 'sections' && S.heat.sections.length) { list = S.heat.sections; info = calcHeat().info; title = 'Труби опалення по ділянках'; }
    else if (layer === 'water' && S.water.input === 'sections' && S.water.sections.length) { list = S.water.sections; info = calcWaterSections().info; title = 'Труби води по ділянках'; }
    else {
      if (layer === 'sewer') return '';
      var man = layer === 'heat' ? S.heat.input === 'manifold' : S.water.input === 'manifold';
      return man ? '<p class="hint" style="margin:0">Розведено через колектор: від колектора до кожного ' + (layer === 'heat' ? 'радіатора' : 'приладу') + ' своя труба без переходів у стінах. Діаметри — у вкладці «' + (layer === 'heat' ? 'Опалення' : 'Вода') + '».</p>' : '';
    }
    if (!info) return '';
    var m = MAT[S.heat.mat] || MAT.multi, M = waterMats(), nRed = 0;
    var rows = list.map(function (s) {
      var i = info[s.id]; if (!i) return '';
      var chips = kind === 'heat' ? chipD(m, i.sz, true) : chipD(M.cold, i.c) + (i.h ? chipD(M.hot, i.h, true) : '');
      var red = secRedHtml(kind, i); if (red) nRed++;
      return '<div class="li" style="flex-wrap:wrap;gap:6px"><span class="grow" style="min-width:60%"><span class="t">' + esc(s.name) + '</span><span class="s">' + num(s.length, 0) + ' м' + (kind === 'heat' ? ' · ' + Math.round(i.w) + ' Вт' : ' · ' + d2(i.qC) + ' л/с') + '</span></span><span class="chips">' + chips + '</span>' +
        (red ? '<span style="display:flex;flex-direction:column;gap:2px;width:100%">' + red + '</span>' : '') + '</div>';
    }).join('');
    return '<section class="section"><span class="label">' + title + '</span><div class="list">' + rows + '</div>' +
      '<span class="hint">Діаметр підібрано за витратою на кожній ділянці (' + (kind === 'heat' ? 'швидкість до ' + num(S.heat.vmax, 0.5) + ' м/с і тертя до 150 Па/м' : 'ČSN 75 5455, швидкість до ' + num(S.water.vmax, 2) + ' м/с') + '). ' +
      (nRed ? 'Помаранчеве ⇣ — де ставити перехід (редукцію): у трійнику, одразу на початку тоншої ділянки.' : 'Переходів на магістралі немає — одна товщина труби.') + ' Довжину ділянки можна змінити у вкладці «' + (kind === 'heat' ? 'Опалення' : 'Вода') + '» → «Ділянки».</span></section>';
  }

  function planHtml() {
    if (wizOn()) return planWizHtml();
    return '<section class="card" style="border-color:#BFD3EE;background:#F4F8FD"><b>Новий спосіб: план з розмірів</b><span class="small">Кімнати прямокутниками в метрах, вікна й двері дотиком — стіни, вікна, стеля й підлога йдуть у тепловтрати самі, довжини труб міряє план. Ваші кімнати стануть на план за площею.</span>' +
      '<button type="button" class="btn sm dark" data-act="pWiz">Намалювати план</button></section>' + planListHtml();
  }
  function planListHtml() {
    var p = P(), lv = levels(), rooms = roomsSorted();
    var html = '<section class="card"><span class="label">Будинок</span><div class="grid3">' +
      '<label class="f">Поверхів<select data-bind="plan.floors">' + [1, 2, 3, 4].map(function (n) { return '<option value="' + n + '"' + (num(p.floors, 1) === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
      bindInput('Висота поверху, м', 'plan.h', num(p.h, 2.9)) +
      '<label class="f">Котел / ввід води<select data-bind="plan.src">' + lv.map(function (l) { return '<option value="' + l + '"' + (num(p.src, 0) === l ? ' selected' : '') + '>' + esc(levelShort(l)) + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="check"><input type="checkbox" data-bind="plan.basement"' + (p.basement ? ' checked' : '') + '> Є підвал</label>' +
      '<span class="hint">Котел і колектор стоять в одному місці (котельня). Кімнати вписуйте по порядку: перша — найближче до котла, далі — дальші. Відстань можна виправити.</span></section>';
    html += '<section class="section"><div class="row-between"><span class="label">Кімнати по поверхах</span><button type="button" class="btn sm" data-act="roomAdd">' + icon('plus', 16) + 'Кімната</button></div>';
    if (!rooms.length) html += '<div class="empty">Кімнат ще немає.<br><br><button type="button" class="btn" data-act="planExample">Показати приклад (будинок 2 поверхи)</button></div>';
    lv.slice().sort(function (a, b) { return b - a; }).forEach(function (l) {
      var list = rooms.filter(function (x) { return rLevel(x.r) === l; });
      if (!list.length) return;
      html += '<span class="small muted" style="font-weight:800">' + esc(levelName(l)) + '</span><div class="list">' + list.map(function (x, k) {
        var fx = roomFx(x.r), mode = fmode(x.r);
        return '<div class="li"><span style="width:26px;height:26px;flex:none;border-radius:50%;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px">' + (k + 1) + '</span>' +
          '<button type="button" class="grow" style="border:0;background:none;text-align:left;padding:0" data-act="roomEdit" data-id="' + x.r.id + '"><span class="t">' + esc(x.r.name) + '</span><span class="s">' + x.d + ' м · ' + num(x.r.area, 0) + ' м² · ' + (mode === 'none' ? 'радіатор' : mode === 'only' ? 'підлога' : 'підлога + рад.') +
          (Object.keys(fx).length ? ' · ' + Object.keys(fx).map(function (f) { return FXI[f] + (fx[f] > 1 ? '×' + fx[f] : ''); }).join(' ') : '') + '</span></button>' +
          '<span class="qty"><button type="button" aria-label="Ближче до котла" data-act="pMove" data-id="' + x.r.id + '" data-v="-1">↑</button><button type="button" aria-label="Далі від котла" data-act="pMove" data-id="' + x.r.id + '" data-v="1">↓</button></span></div>';
      }).join('') + '</div>';
    });
    html += '</section>';
    if (!rooms.length) return html;
    html += VI.seg([['heat', 'Опалення'], ['water', 'Вода'], ['sewer', 'Каналізація']], p.layer || 'heat', 'pLayer') +
      '<div class="card" style="padding:8px;overflow-x:auto">' + planSvg() + '</div>' +
      '<p class="hint" style="margin:0">Схема, не креслення: кімнати стоять по порядку від котла. ' + ((p.layer || 'heat') === 'heat' ? 'Червона — подача, синя — зворот.' : (p.layer === 'water' ? 'Синя — холодна, червона пунктирна — гаряча; «х25 г20» — діаметри холодної й гарячої, мм.' : 'Коричнева — стоки до стояка.')) + ' Розміри труб з’являються після «Застосувати».</p>' + pipeList(p.layer || 'heat') +
      '<section class="card"><span class="label">Як розвести</span><div class="grid2">' +
      '<label class="f">Опалення<select data-bind="plan.heatStyle"><option value="manifold"' + (p.heatStyle === 'manifold' ? ' selected' : '') + '>Колектор</option><option value="floor"' + (p.heatStyle === 'floor' ? ' selected' : '') + '>Колектор на кожному поверсі</option><option value="tee"' + (p.heatStyle === 'tee' ? ' selected' : '') + '>Трійники (магістраль)</option></select></label>' +
      '<label class="f">Вода<select data-bind="plan.waterStyle"><option value="manifold"' + (p.waterStyle === 'manifold' ? ' selected' : '') + '>Колектор</option><option value="floor"' + (p.waterStyle === 'floor' ? ' selected' : '') + '>Колектор на кожному поверсі</option><option value="tee"' + (p.waterStyle === 'tee' ? ' selected' : '') + '>Трійники (магістраль)</option></select></label></div>' +
      '<button type="button" class="btn primary big block" data-act="pApply">' + icon('check', 20) + 'Застосувати план до всіх розрахунків</button>' +
      '<span class="hint">Заповнить «Вода», «Каналізація», «Опалення», «Тепла підлога» й бак: довжини з відстаней і поверхів, прилади з кімнат.</span></section>';
    // variants
    html += '<section class="section"><div class="row-between"><span class="label">Варіанти опалення для цього будинку</span><button type="button" class="btn sm" data-act="pVar">Порахувати</button></div>';
    if (VAR_RES) {
      html += VARIANTS.filter(function (v) { return VAR_RES[v.k]; }).map(function (v) {
        var x = VAR_RES[v.k];
        return '<div class="card" style="gap:8px"><b>' + esc(v.ua) + '</b>' +
          '<div class="grid3"><span><span class="small muted">Труби</span><br><b>' + x.pipe + ' м</b></span><span><span class="small muted">Фітинги</span><br><b>' + x.fit + ' шт</b></span><span><span class="small muted">Радіатори</span><br><b>' + x.rad + '</b></span></div>' +
          (x.fl ? '<span class="small">Тепла підлога ' + d1(x.fl / 1000) + ' кВт · ' + x.loops + ' ' + plUa(x.loops, 'контур', 'контури', 'контурів') + (x.mix ? ' · потрібне змішування' : '') + '</span>' : '') +
          (x.priced ? '<span class="small">Матеріал з цінами з прайсу ≈ <b>' + VI.kc(x.cost) + '</b> (' + x.unpriced + ' поз. без ціни)</span>' : '<span class="small muted">Ціни: заповніть «Прайс» — тоді тут буде сума.</span>') +
          '<span class="small" style="color:var(--green)">+ ' + esc(v.pro) + '</span><span class="small" style="color:#9A3412">− ' + esc(v.con) + '</span>' +
          '<button type="button" class="btn sm dark" data-act="pPick" data-v="' + v.k + '">Вибрати цей варіант</button></div>';
      }).join('') + '<p class="hint">Порівняння за матеріалом. Вода в усіх варіантах — як вибрано вище («' + (p.waterStyle === 'tee' ? 'трійники' : p.waterStyle === 'floor' ? 'колектор на кожному поверсі' : 'колектор') + '»).</p>';
    } else html += '<p class="hint" style="margin:0">Порахує 4 варіанти: радіатори на трійниках, радіатори через колектор, тепла підлога всюди, підлога у ванних + радіатори.</p>';
    return html + '</section>';
  }
  var VAR_RES = null;

  function planExample() {
    var p = P();
    p.floors = 2; p.basement = false; p.h = 2.9; p.src = 0;
    function R(name, area, t, level, dist, fx, floor, rads) { return { id: uid(), name: RN(name), area: area, h: 2.6, t: t, rads: rads || 1, level: level, dist: dist, fx: fx || {}, floor: floor || false }; }
    S.heat.rooms = [
      R('Технічна + котел', 6, 18, 0, 1, { pracka: 1, vylevka: 1 }),
      R('Кухня + вітальня', 34, 20, 0, 4, { drez: 1, mycka: 1 }, false, 2),
      R('Туалет', 3, 20, 0, 5, { wc: 1, umyv: 1 }),
      R('Коридор', 8, 18, 0, 6),
      R('Ванна', 8, 24, 1, 3, { vana: 1, sprcha: 1, umyv: 1, wc: 1 }, 'only'),
      R('Спальня', 16, 20, 1, 5),
      R('Дитяча 1', 13, 20, 1, 8),
      R('Дитяча 2', 12, 20, 1, 11)
    ];
    S.heat.sections = [];
  }

  function planActs() {
    return Object.assign(planWizActs(), {
      pLayer: function (el) { P().layer = el.dataset.v; save(); draw(); },
      planExample: function () { planExample(); VAR_RES = null; save(); draw(); },
      pMove: function (el) {
        var list = roomsSorted(), x = list.find(function (y) { return y.r.id === el.dataset.id; });
        var same = list.filter(function (y) { return rLevel(y.r) === rLevel(x.r); });
        var i = same.indexOf(x), j = i + Number(el.dataset.v);
        if (j < 0 || j >= same.length) return;
        var a = same[i], b = same[j], da = a.d, db = b.d;
        if (da === db) db = da + Number(el.dataset.v);
        a.r.dist = db; b.r.dist = da; VAR_RES = null; save(); draw();
      },
      pApply: function () { applyPlan(); save(); VI.toast('План перенесено в усі розрахунки'); draw(); },
      pVar: function () {
        return loadPrices().then(function () {
          VAR_RES = {};
          VARIANTS.forEach(function (v) { if (!v.multi || levels().length > 1) VAR_RES[v.k] = computeVariant(v, P().waterStyle); });
          draw();
        });
      },
      pPick: function (el) { pickVariant(el.dataset.v); save(); VI.toast('Варіант застосовано до розрахунків'); draw(); }
    });
  }

  // ======================================================================
  // PLAN FROM SIZES: type → rooms → windows and doors → devices → check
  // geometry, heat loss from the plan and drawings — plan.js (window.VI_PLAN)
  // ======================================================================
  var VP = window.VI_PLAN;
  // U, W/m²K by the kind of building (ČSN 73 0540-2: wall 0,30 / roof 0,24 / floor 0,45 required; recommended 0,25 / 0,16 / 0,30)
  var U_PRESET = {
    pas: { wall: 0.15, win: 0.8, door: 0.9, roof: 0.12, floor: 0.2, inner: 0.4 },
    new: { wall: 0.25, win: 1.1, door: 1.3, roof: 0.16, floor: 0.3, inner: 0.6 },
    ins: { wall: 0.35, win: 1.3, door: 1.7, roof: 0.24, floor: 0.45, inner: 1.0 },
    old: { wall: 1.2, win: 1.6, door: 2.5, roof: 0.8, floor: 1.0, inner: 1.6 },
    vold: { wall: 1.6, win: 2.7, door: 3.0, roof: 1.0, floor: 1.2, inner: 2.0 }
  };
  var U_FIELDS = [['wall', 'Зовнішні стіни', 'uWallL'], ['win', 'Вікна', 'uWinL'], ['door', 'Двері', ''], ['roof', 'Стеля / дах', 'uRoofL'], ['floor', 'Підлога', 'uFloorL'], ['inner', 'Стіни до сусідів, сходів', '']];
  var STEPS = [['type', 'Тип'], ['rooms', 'Кімнати'], ['open', 'Вікна й двері'], ['heat', 'Опалення'], ['fx', 'Вода й стоки'], ['check', 'Перевірка']];
  var OPT = { win: 'Вікно', bdoor: 'Балконні двері', door: 'Двері' };
  var OPS = { win: [1.2, 1.5], bdoor: [0.9, 2.2], door: [0.9, 2.0] };
  var SEL = null, LAS = null, DRAG = null;
  function isGeo(r) { return !!(VP && VP.hasGeo(r)); }
  function geoRooms() { return S.heat.rooms.filter(isGeo); }
  function wizOn() { var p = P(); return p.view !== 'list' && (p.wiz === true || geoRooms().length > 0 || !S.heat.rooms.length); }
  function central() { var p = P(); return p.kind === 'flat' && p.heatSrc === 'central'; }
  function uPlan() {
    var p = P(), d = U_PRESET[S.heat.build] || U_PRESET.new, o = {};
    Object.keys(d).forEach(function (k) { var v = num((p.U || {})[k], d[k]); o[k] = v > 0 ? v : d[k]; });
    return o;
  }
  function planCtx() {
    var p = P();
    return { rooms: S.heat.rooms, te: tOut(), tm: cityOf()[3][0], U: uPlan(), tb: tbU(), H: num(p.h, 2.9), kind: p.kind, flat: p.flat, flatFl: num(p.flat && p.flat.fl, 1), roof: p.roof, levels: levels(), wt: wallT() / 100, wi: 0.15, vent: ventCfg() };
  }
  // outer wall thickness, cm: the plan is drawn with inner sizes, heat loss counts the outer ones (ČSN 73 0540-4); 0 — inner sizes
  function wallT() { var p = P(), v = p.wt; return v == null || v === '' ? (p.kind === 'flat' ? 30 : 40) : Math.max(0, Math.min(120, num(v, 0))); }
  function curLvl() { var p = P(), lv = levels(); if (lv.indexOf(num(p.lvl, 0)) < 0) p.lvl = lv.indexOf(0) >= 0 ? 0 : lv[0]; return num(p.lvl, 0); }
  function syncArea(r) { if (isGeo(r)) r.area = r2(VP.area(r)); }
  function selRoom() { var r = SEL && S.heat.rooms.find(function (x) { return x.id === SEL; }); return r && isGeo(r) && rLevel(r) === curLvl() ? r : null; }
  function cvWidth() {
    var pg = document.querySelector('.page'), w = pg ? pg.getBoundingClientRect().width - (window.innerWidth >= 1024 ? 80 : 40) : Math.min(window.innerWidth, 560) - 40;
    return Math.round(Math.max(300, Math.min(700, w - 14)));
  }
  function levelLabel(l) { var p = P(); return p.kind === 'flat' && levels().length === 1 ? 'Квартира' : levelShort(l); }

  // ---- where the boiler, the water inlet and the stack are ----
  function autoSrc() {
    var rs = geoRooms(), t = rs.find(function (r) { return /технічн|котельн|котел|technick|kotel/i.test(r.name || ''); }) || rs.find(function (r) { return rLevel(r) === 0; }) || rs[0];
    if (!t) return { x: 0, y: 0, l: 0, auto: true };
    var c = VP.center(t);
    return { x: r2(c.x), y: r2(c.y), l: rLevel(t), auto: true };
  }
  function autoStack() {
    var rs = geoRooms(), t = rs.find(function (r) { return num((r.fx || {}).wc, 0) > 0; }) || rs.find(function (r) { return Object.keys(roomFx(r)).length; });
    if (!t) return null;
    var g = VP.biggest(t);
    return { x: r2(g.x + 0.25), y: r2(g.y + 0.25), auto: true, room: t };
  }
  function okPt(q) { return q && isFinite(num(q.x, NaN)) && isFinite(num(q.y, NaN)); }
  function srcAt() { var p = P(); return okPt(p.srcAt) ? p.srcAt : autoSrc(); }
  function wAt() { var p = P(); return okPt(p.wAt) ? p.wAt : srcAt(); }
  function stackAt() { var p = P(); return okPt(p.sAt) ? p.sAt : autoStack(); }

  // ---- devices on the plan (p.eq): manifolds, tanks, vessels, the outdoor unit of a heat pump, filter, reducer ----
  // { id, k, x, y, l }; the heat source, the water inlet and the stack keep their own places (srcAt / wAt / sAt)
  function eqAll() { var p = P(); if (!Array.isArray(p.eq)) p.eq = []; return p.eq.filter(function (e) { return e && VP.EQ[e.k] && okPt(e); }); }
  // for the calculations: does not create the plan when there is none
  function eqPlaced(k) { var p = S.plan; return p && Array.isArray(p.eq) ? p.eq.filter(function (e) { return e && e.k === k && okPt(e); }) : []; }
  function eqOf(k) { return eqAll().filter(function (e) { return e.k === k; }); }
  function eqLvl(e) { return num(e && e.l, 0); }
  // the manifold a room on storey l is fed from: the one on its storey, else the one on the nearest storey
  function mfFor(k, l) {
    var list = eqOf(k);
    if (!list.length) return null;
    return list.slice().sort(function (a, b) { return Math.abs(eqLvl(a) - l) - Math.abs(eqLvl(b) - l) || eqLvl(a) - eqLvl(b); })[0];
  }
  function srcKind() { var k = P().srcKind; return VP.SRC[k] ? k : 'gas'; }
  function srcLab(cz) { return VP.SRC[srcKind()].lab[cz ? 1 : 0]; }
  function eqName(k, cz) { return k === 'src' ? VP.SRC[srcKind()][cz ? 'cz' : 'ua'] : k === 'wat' ? (cz ? 'Vodoměr' : 'Ввід води, водомір') : k === 'stack' ? (cz ? 'Stoupačka' : 'Стояк каналізації') : VP.EQ[k] ? VP.EQ[k][cz ? 'cz' : 'ua'] : k; }
  // put a device at pt (x, y, l); a second one of a kind that stands once (per storey) only moves the first
  function placeEq(k, pt) {
    var p = P();
    if (k === 'src') { p.srcAt = { x: pt.x, y: pt.y, l: pt.l }; p.src = pt.l; return 'src'; }
    if (k === 'wat') { p.wAt = { x: pt.x, y: pt.y, l: pt.l }; return 'wat'; }
    if (k === 'stack') { p.sAt = { x: pt.x, y: pt.y }; return 'stack'; }
    var d = VP.EQ[k];
    if (!d) return null;
    eqAll();
    var e = p.eq.find(function (q) { return q && q.k === k && (d.one || eqLvl(q) === pt.l); });
    if (e) { e.x = pt.x; e.y = pt.y; e.l = pt.l; return e.id; }
    e = { id: uid(), k: k, x: pt.x, y: pt.y, l: pt.l };
    p.eq.push(e);
    return e.id;
  }
  function eqById(id) {
    if (id === 'src') return Object.assign({ k: 'src' }, srcAt());
    if (id === 'wat') return Object.assign({ k: 'wat' }, wAt());
    if (id === 'stack') { var st = stackAt(); return st ? Object.assign({ k: 'stack', l: curLvl() }, st) : null; }
    return eqAll().find(function (e) { return e.id === id; }) || null;
  }
  function moveEq(id, q) {
    var p = P();
    if (id === 'src') { p.srcAt = { x: q.x, y: q.y, l: q.l }; p.src = q.l; }
    else if (id === 'wat') p.wAt = { x: q.x, y: q.y, l: q.l };
    else if (id === 'stack') p.sAt = { x: q.x, y: q.y };
    else { var e = eqAll().find(function (x) { return x.id === id; }); if (e) { e.x = q.x; e.y = q.y; e.l = q.l; } }
  }

  // the heaters of a room as they stand: their places on the walls (dragged by the worker or chosen by the program), each
  // of its real length (the picked size) moved along the wall off the doors and corners; fit: false — too long for the wall
  function roomHeater(r) {
    var sp = split(r), n = Math.max(1, num(r.rads, 1));
    return sp.rad > 0 ? pickHeater(r, sp.rad / n) : sp.el > 0 ? pickHeater(r, sp.el / n) : null;
  }
  function radPlaces(r, ht) {
    if (ht === undefined) ht = roomHeater(r);
    var Lm = ht && ht.lenM > 0 ? ht.lenM : 0;
    return VP.radPoints(r, S.heat.rooms, num(r.rads, 1)).map(function (q) {
      if (!Lm || !q.key) return Object.assign({}, q, { real: false, fits: true });
      var f = VP.radFit(r, S.heat.rooms, q, Lm);
      return Object.assign({}, q, { x: f.x, y: f.y, len: f.len, slot: q.len, real: true, fits: f.fits, free: f.free, wall: f.wall, want: Lm });
    });
  }
  // a heater on the plan by its mark id «rad:<room>:<i>»
  function radById(id) {
    if (!id || String(id).indexOf('rad:') !== 0) return null;
    var t = String(id).slice(4), k = t.lastIndexOf(':'), rid = t.slice(0, k), i = Number(t.slice(k + 1));
    var r = S.heat.rooms.find(function (x) { return x.id === rid; });
    if (!r || !(i >= 0)) return null;
    var q = radPlaces(r)[i];
    return q ? { r: r, i: i, x: q.x, y: q.y, q: q } : null;
  }
  // fewer heaters: the places of those gone are forgotten
  function trimRadAt(r) {
    if (!Array.isArray(r.radAt)) return;
    r.radAt = r.radAt.slice(0, Math.max(1, num(r.rads, 1)));
    if (!r.radAt.some(Boolean)) delete r.radAt;
  }
  // a room moved: the points set by hand inside it go with it (the fixtures, the heaters dragged to their walls)
  function shiftPts(r, dx, dy) {
    if (r.wet) { r.wet.x = r2(r.wet.x + dx); r.wet.y = r2(r.wet.y + dy); }
    if (Array.isArray(r.radAt)) r.radAt.forEach(function (q) { if (q) { q.x = r2(q.x + dx); q.y = r2(q.y + dy); } });
  }
  // a tap on a heater: what it must give, what was picked and what it gives, where it stands; its type and size
  function radDlg(r, i) {
    var ht = roomHeater(r), qs = radPlaces(r, ht), q = qs[i] || qs[0], n = Math.max(1, num(r.rads, 1)), sp = split(r), need = (sp.rad > 0 ? sp.rad : sp.el) / n, H = S.heat;
    var own = Array.isArray(r.radAt) && r.radAt[i], el = rtype(r) === 'el', ok = ht && ht.ok !== false && ht.give >= need * 0.97;
    var where = q.win ? 'під вікном ' + d2(q.slot) + ' м' : q.key ? 'біля стіни ' + d2(q.wall || q.slot) + ' м' : 'посеред кімнати';
    var rows = [[n > 1 ? 'Потрібно від одного радіатора' : 'Потрібно від радіатора', czInt(need) + ' Вт']];
    if (ht) {
      rows.push(['Підібрано', esc(ht.short)]);
      if (ht.give > 0) rows.push([el ? 'Потужність' : 'Дасть при ' + d1(num(H.tf, 70)) + '/' + d1(num(H.tr, 55)) + ' °C', '<span class="' + (ok ? 'ok-t' : 'bad-t') + '">' + czInt(ht.give) + ' Вт ' + (ok ? '✓' : '✗') + '</span>']);
      if (q.real) rows.push(['Довжина · вільно на стіні', Math.round(q.want * 1000) + ' мм · ' + d2(q.free) + ' м']);
    }
    VI.openDlg('<form><h2>' + (n > 1 ? 'Радіатор ' + (i + 1) + ' з ' + n : 'Радіатор') + ' · ' + esc(r.name) + '</h2><span class="small muted">' + esc(where) + ' · ' + (own ? 'поставлено вручну' : 'місце вибрала програма') + '</span>' +
      '<section class="card' + (ok && q.fits !== false ? '' : ' warn') + '" style="gap:6px">' + rows.map(function (x) { return '<div class="row-between"><span class="muted">' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('') +
      (q.fits === false ? '<span class="warn-t">Не вміщається на цій стіні — поставте вищий радіатор, два менші (кімната → «Скільки нагрівачів») або іншу стіну.</span>' : '') +
      (ht && ht.note ? '<span class="hint">' + esc(ht.note) + '</span>' : '') + '</section>' +
      radTypeStyle() + '<label class="f">Тип нагрівача<select name="rt">' + RTYPES.map(function (x) { return '<option value="' + x[0] + '"' + (rtype(r) === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
      radTypeFields(r) +
      '<span class="hint">' + (n > 1 ? 'Усі радіатори кімнати однакові. ' : '') + 'Розмір програма підбирає за тепловтратами. Тягніть радіатор по плану — він стає до найближчої стіни своєї кімнати, біля вікна — посередині під ним, двері оминає.</span>' +
      (own ? '<button type="button" class="btn sm block" data-act="radAuto" data-id="' + r.id + '" data-i="' + i + '">Повернути на місце, яке вибере програма</button>' : '') +
      '<button type="button" class="btn sm block" data-act="pHeatRoom" data-id="' + r.id + '">Кімната: чим гріти, скільки радіаторів</button>' +
      VI.dlgButtons('Зберегти') + '</form>', function (fd) { readRadType(fd, r); VAR_RES = null; save(); draw(); });
  }
  // pipes measured on the plan: horizontal along the walls (L-shaped) + vertical between storeys + 1 m of connections
  // heatStyle / waterStyle: as in the plan, unless a variant asks for another (radiators on tees ignore the manifolds)
  function planRoutes(heatStyle, waterStyle) {
    var p = P(), H = num(p.h, 2.9), all = S.heat.rooms, src = srcAt(), wa = wAt(), st = stackAt(), cen = central();
    var out = { heat: [], floor: [], feeds: [], wfeeds: [], water: [], sewer: [], src: src, wa: wa, st: st, H: H };
    var useMf = !cen && (heatStyle || p.heatStyle) !== 'tee', useWm = (waterStyle || p.waterStyle) !== 'tee';
    // one pipe route a → b: horizontal along the walls on b's storey (from a's riser), vertical between storeys, 1 m of connections
    function leg(a, b) {
      var hor = VP.mdist(a, b), vt = Math.abs(num(a.l, 0) - num(b.l, 0)) * H;
      return { hor: r1(hor), vert: r1(vt), len: r1(hor + vt + 1), path: VP.lpath({ x: a.x, y: a.y }, { x: b.x, y: b.y }) };
    }
    geoRooms().forEach(function (r) {
      var L = rLevel(r), sp = split(r);
      if (sp.rad > 0) {
        var mf = useMf ? mfFor('mfh', L) : null, o = mf || src;
        radPlaces(r).forEach(function (q, i) {
          var g = cen ? { hor: 1.5, vert: 0, len: 2.5, path: null } : leg(o, Object.assign({ l: L }, q));
          out.heat.push({ r: r, i: i, q: q, L: L, hor: g.hor, vert: g.vert, len: g.len, path: g.path, mf: mf ? mf.id : null, mfl: mf ? eqLvl(mf) : null });
        });
      }
      if (sp.fl > 0 && !cen) {
        // floor heating: the loops start at the floor manifold (its own, else the nearest storey's; none — at the source)
        var fm = mfFor('mff', L), fo = fm || src, ent = VP.closestIn(r, fo, 0.075) || VP.center(r), fg = leg(fo, Object.assign({ l: L }, ent));
        out.floor.push({ r: r, q: ent, L: L, hor: fg.hor, vert: fg.vert, len: fg.len, path: fg.path, mf: fm ? fm.id : null, mfl: fm ? eqLvl(fm) : null });
      }
      var fx = roomFx(r);
      if (Object.keys(fx).length) {
        var wm = useWm ? mfFor('mfw', L) : null, wo = wm || wa, w = VP.wetPoint(r, st), wg = leg(wo, Object.assign({ l: L }, w));
        out.water.push({ r: r, q: w, L: L, fx: fx, hor: wg.hor, vert: wg.vert, len: wg.len, path: VP.lpath({ x: wo.x, y: wo.y }, w, true), mf: wm ? wm.id : null, mfl: wm ? eqLvl(wm) : null });
        if (st) {
          var sl = VP.mdist(w, st), wc = num(fx.wc, 0) > 0;
          out.sewer.push({ r: r, q: w, L: L, fx: fx, len: r1(sl), dn: wc ? 110 : fx.vana || fx.drez || fx.pracka || fx.sprcha || fx.mycka ? 50 : 40, wc: wc, path: VP.lpath(w, { x: st.x, y: st.y }) });
        }
      }
    });
    // pipes between the devices: source → each manifold, the tank and the buffer; the outdoor unit → the source
    if (!cen) {
      eqOf('mfh').forEach(function (e) { if (useMf) out.feeds.push(Object.assign({ k: 'mfh', e: e, a: src, b: e }, leg(src, e))); });
      eqOf('mff').forEach(function (e) { out.feeds.push(Object.assign({ k: 'mff', e: e, a: src, b: e }, leg(src, e))); });
      eqOf('tank').forEach(function (e) { out.feeds.push(Object.assign({ k: 'tank', e: e, a: src, b: e }, leg(src, e))); });
      eqOf('buf').forEach(function (e) { out.feeds.push(Object.assign({ k: 'buf', e: e, a: src, b: e }, leg(src, e))); });
      eqOf('hpo').forEach(function (e) { out.feeds.push(Object.assign({ k: 'hpo', e: e, a: e, b: src }, leg(e, src))); });
    }
    // water: the inlet → each water manifold (cold), the tank → each water manifold (hot), the inlet → the tank
    var tank = eqOf('tank')[0];
    (useWm ? eqOf('mfw') : []).forEach(function (e) {
      out.wfeeds.push(Object.assign({ k: 'cold', e: e, a: wa, b: e }, leg(wa, e)));
      if (tank) out.wfeeds.push(Object.assign({ k: 'hot', e: e, a: tank, b: e }, leg(tank, e)));
    });
    if (tank) out.wfeeds.push(Object.assign({ k: 'tankc', e: tank, a: wa, b: tank }, leg(wa, tank)));
    return out;
  }
  // 90° elbows on one pipe of a line: every corner of the route on the plan, 2 where it changes storey, 2 at its ends
  // (down from the manifold into the floor, up to the radiator valve / wall plate)
  function routeElbows(x) { return (x.path ? Math.max(0, x.path.length - 2) : 1) + (x.vert > 0 ? 2 : 0) + 2; }
  // distances for applyPlan: the plan measures them instead of the order of rooms
  function geoDistances(heatStyle, waterStyle) {
    var RT = planRoutes(heatStyle, waterStyle), d = {};
    RT.heat.forEach(function (x) { var o = d[x.r.id] = d[x.r.id] || { h: [], w: null }; o.h.push(x.hor); (o.he = o.he || []).push(routeElbows(x)); o.v = x.vert; if (x.mf) o.mfl = x.mfl; });
    RT.floor.forEach(function (x) { var o = d[x.r.id] = d[x.r.id] || { h: [], w: null }; if (x.mf) { o.fm = r1(x.hor + x.vert); o.ffl = x.mfl; } });
    RT.water.forEach(function (x) { var o = d[x.r.id] = d[x.r.id] || { h: [], w: null }; o.w = x.hor; o.vw = x.vert; o.wel = routeElbows(x); if (x.mf) o.wml = x.mfl; });
    Object.keys(d).forEach(function (k) { var o = d[k]; if (o.he) o.hel = Math.ceil(o.he.reduce(function (s, v) { return s + v; }, 0) / o.he.length); });
    geoRooms().forEach(function (r) {
      var o = d[r.id] = d[r.id] || { h: [], w: null }, src = RT.src;
      var near = VP.closestIn(r, src, 0.3) || src;
      o.d = o.h.length ? r1(o.h.reduce(function (s, v) { return s + v; }, 0) / o.h.length) : r1(VP.mdist(src, near));
      o.f = o.fm != null ? o.fm : r1(VP.mdist(src, near));
    });
    return { rt: RT, d: d };
  }

  // ---- checks: geometry (plan.js) + pipes and heat ----
  function planChecks(RT) {
    var p = P(), ctx = planCtx(), all = S.heat.rooms, out = [];
    function nm(id) { var r = all.find(function (x) { return x.id === id; }); return r ? '«' + r.name + '»' : '?'; }
    VP.checks(all, ctx).forEach(function (c) {
      var a = nm(c.ids[0]), b = c.ids[1] ? nm(c.ids[1]) : '';
      if (c.code === 'overlap') out.push(['bad', a + ' і ' + b + ' налазять одна на одну (' + d2(c.v) + ' м²) — посуньте одну з них.', c.ids[0]]);
      if (c.code === 'island') out.push(['bad', a + ' не торкається жодної кімнати — притисніть до сусідньої, інакше всі її стіни рахуються зовнішніми.', c.ids[0]]);
      if (c.code === 'gap') out.push(['warn', 'Між ' + a + ' і ' + b + ' щілина ' + d2(c.v) + ' м: забули коридор? Якщо там лише стіна — притисніть кімнати.', c.ids[0]]);
      if (c.code === 'nowin') out.push(['warn', 'У ' + a + ' немає вікна — додайте на кроці «Вікна й двері» (житлова кімната без вікна — рідкість).', c.ids[0]]);
      if (c.code === 'small') out.push(['warn', a + ' менша за 1 м² — перевірте розміри.', c.ids[0]]);
    });
    var lv = levels();
    lv.forEach(function (l) { if (!VP.onLevel(all, l).length && geoRooms().length) out.push(['warn', levelName(l) + ' без кімнат: стеля й підлога сусіднього поверху рахуються як до опалюваного. Намалюйте його або зменшіть кількість поверхів.']); });
    geoRooms().forEach(function (r) {
      if (p.kind === 'flat' && !r.nh) {
        var outs = VP.pieces(r, all).filter(function (q) { return q.kind === 'free' && ((r.ext && r.ext[q.key]) || 'out') === 'out' && q.len > 1.5; });
        if (outs.length && !VP.opsOf(r).some(function (o) { return !VP.opOther(r, o, all); })) out.push(['warn', '«' + r.name + '»: зовнішня стіна без вікон. Якщо там сусіди чи під’їзд — позначте це (крок «Вікна й двері» → «Тип стіни»).', r.id]);
      }
      if (r.nh && Object.keys(roomFx(r)).length) out.push(['warn', '«' + r.name + '» без опалення, а там вода — утепліть труби й прилади, щоб узимку не замерзли.', r.id]);
    });
    if (!central() && !okPt(p.srcAt) && geoRooms().length) out.push(['info', 'Котел поставлено автоматично (' + roomAt(srcAt()) + '). Уточніть на кроці «Опалення» → «Обладнання» — від нього міряються труби.']);
    if (RT.water.length && !okPt(p.sAt) && RT.st) out.push(['info', 'Стояк каналізації поставлено автоматично (' + roomAt(RT.st) + '). Уточніть на кроці «Вода й стоки» → «Обладнання».']);
    // devices on the plan
    if (!central()) {
      var mfh = eqOf('mfh'), useMf = p.heatStyle !== 'tee';
      eqAll().forEach(function (e) {
        var inside = roomAt(e) !== 'поза кімнатами';
        if (e.k === 'hpo') { if (inside) out.push(['warn', 'Зовнішній блок теплового насоса стоїть у «' + roomAt(e) + '» — він має бути надворі, біля стіни.']); }
        else if (!inside) out.push(['warn', eqName(e.k) + ' стоїть поза кімнатами — посуньте всередину (крок «' + (VP.EQ[e.k].lay === 'water' ? 'Вода й стоки' : 'Опалення') + '»).']);
      });
      RT.feeds.forEach(function (f) { if (f.k === 'hpo' && f.len > 15) out.push(['warn', 'Від зовнішнього блока ТН до внутрішнього ' + d1(f.len) + ' м — більшість виробників дозволяє до 15 м. Посуньте блоки ближче або перевірте інструкцію.']); });
      if (srcKind() === 'hp' && !eqOf('hpo').length && geoRooms().length) out.push(['info', 'Джерело — тепловий насос: поставте його зовнішній блок (крок «Опалення» → «Обладнання»), щоб виміряти трасу.']);
      if (useMf && mfh.length) {
        var lvR = {};
        RT.heat.forEach(function (x) { lvR[x.L] = 1; });
        Object.keys(lvR).forEach(function (l) { if (!mfh.some(function (e) { return eqLvl(e) === num(l, 0); }) && Object.keys(lvR).length > 1) out.push(['info', levelName(num(l, 0)) + ': радіатори живляться від колектора іншого поверху. Свій колектор на поверсі — коротші гілки й простіше налаштування.']); });
        mfh.forEach(function (e) { if (!RT.heat.some(function (x) { return x.mf === e.id; })) out.push(['warn', 'Колектор радіаторів (' + levelShort(eqLvl(e)) + ') без радіаторів — приберіть його або додайте радіатори.']); });
      }
      if (!useMf && mfh.length) out.push(['info', 'Радіатори — трійниками (магістраль), тож колектор радіаторів на плані не враховується.']);
      if (RT.floor.length && !eqOf('mff').length && eqAll().length) out.push(['info', 'Є тепла підлога, а колектора підлоги на плані немає — контури міряються від котла. Поставте колектор біля кімнат з підлогою.']);
      var fm = eqOf('mff');
      fm.forEach(function (e) { if (!RT.floor.some(function (x) { return x.mf === e.id; })) out.push(['warn', 'Колектор теплої підлоги (' + levelShort(eqLvl(e)) + ') без контурів — приберіть його або оберіть теплу підлогу в кімнатах.']); });
    }
    // a heater of the picked size longer than the free part of its wall
    var radBad = {};
    RT.heat.forEach(function (x) {
      if (!x.q || !x.q.real || x.q.fits !== false || radBad[x.r.id]) return;
      radBad[x.r.id] = 1;
      out.push(['warn', '«' + x.r.name + '»: радіатор ' + Math.round(x.q.want * 1000) + ' мм не вміщається на стіні (вільно ' + d2(x.q.free) + ' м) — вищий радіатор, два менші або інша стіна (тягніть по плану).', x.r.id]);
    });
    RT.sewer.forEach(function (x) {
      if (x.len > 4) out.push(['warn', '«' + x.r.name + '»: до стояка ' + d1(x.len) + ' м. Без провітрювання гілка — до 4 м (ČSN EN 12056-2): поставте přivzdušňovací ventil або ближче стояк.', x.r.id]);
      var cm = Math.round(x.len * (x.wc ? 2 : 3) + (x.dn >= 100 ? 11 : 5) + 2);
      if (cm > 14) out.push(['info', '«' + x.r.name + '»: спад ' + (x.wc ? 2 : 3) + ' % на ' + d1(x.len) + ' м — у підлозі треба ≈ ' + cm + ' см під трубу.', x.r.id]);
    });
    var hr = calcHeat(), worst = null;
    hr.rooms.forEach(function (x) { var a = num(x.r.area, 0); if (a >= 3 && (!worst || x.q / a > worst.q / num(worst.r.area, 1))) worst = x; });
    if (worst && worst.q / num(worst.r.area, 1) > 100) out.push(['info', 'Найбільші втрати на м² — «' + worst.r.name + '» (' + Math.round(worst.q / num(worst.r.area, 1)) + ' Вт/м²). Перевірте U стін і вікон, або це просто кутова кімната.', worst.r.id]);
    return out;
  }
  function roomAt(q) {
    if (!q) return '—';
    var r = geoRooms().find(function (x) { return (q.l == null || rLevel(x) === num(q.l, 0)) && VP.inRoom(x, q); });
    return r ? r.name : 'поза кімнатами';
  }

  // ---- drawing on screen ----
  function lossMap(level) {
    var fill = {}, sub = {};
    calcHeat().rooms.forEach(function (x) {
      if (!isGeo(x.r) || rLevel(x.r) !== level) return;
      var a = VP.area(x.r), wm = a > 0 ? x.q / a : 0, c = VP.mapColor(wm);
      fill[x.r.id] = [c[1], c[2]]; sub[x.r.id] = [czInt(x.q) + ' Вт', Math.round(wm) + ' Вт/м²'];
    });
    return { fill: fill, sub: sub };
  }
  // pipes and devices of one storey for the drawing (doc: Czech labels)
  // pipe sizes for the labels on the routes: heating — the branch to the room, water — cold / hot line to the room
  function pipeTags() {
    var out = { heat: {}, water: {} }, H = S.heat, mH = MAT[H.mat] || MAT.multi, M = waterMats();
    var hr = calcHeat();
    (hr.branches || []).forEach(function (b) { if (b.id && b.sz) out.heat[b.id] = dimName(mH, b.sz); });
    if (hr.info) geoRooms().forEach(function (r) { var i = hr.info['hs' + r.id]; if (i && i.sz) out.heat[r.id] = dimName(mH, i.sz); });
    var W = S.water, wr = waterRes();
    function both(c, h) { return c ? dimName(M.cold, c) + (h ? ' / ' + dimName(M.hot, h) : '') : ''; }
    if (W.input === 'manifold') {
      geoRooms().forEach(function (r) {
        var rows = (wr.rows || []).filter(function (x) { return x.l && x.l.name === r.name; });
        if (!rows.length) return;
        var big = rows.reduce(function (m, x) { return !m || x.c[0] > m.c[0] || (x.h && (!m.h || x.h[0] > m.h[0])) ? x : m; }, null);
        out.water[r.id] = both(big.c, rows.reduce(function (m, x) { return x.h && (!m || x.h[0] > m[0]) ? x.h : m; }, null));
      });
    } else if (W.input === 'sections' && wr.info) {
      geoRooms().forEach(function (r) { var i = wr.info['ws' + r.id]; if (i) out.water[r.id] = both(i.c, i.h); });
    }
    return out;
  }
  // doc — for the client's document and the DXF: heaters labelled with their output too
  function overlay(level, layer, RT, cz, doc) {
    var lines = [], marks = [], hatch = {}, halo = {}, src = RT.src, wa = RT.wa, st = RT.st, L = function (u, c) { return cz ? c : u; }, cen = central();
    var heat = layer === 'heat' || layer === 'all', water = layer === 'water' || layer === 'all';
    var hr = heat ? calcHeat() : null, tags = layer === 'all' ? { heat: {}, water: {} } : pipeTags(), seen = {}, riserAt = {};
    var RED = '#C2410C', BLUE = '#1D5FA8';
    // a supply + return pair along one route; pairs running side by side are shifted a little apart
    function pair(pts, k, w, lab, la, lb) {
      var off = (k % 5) * 0.07;
      lines.push({ pts: pts.map(function (q) { return { x: q.x + off, y: q.y + off }; }), c: RED, w: w, label: lab || '', ly: la });
      lines.push({ pts: pts.map(function (q) { return { x: q.x + off + 0.12, y: q.y + off + 0.12 }; }), c: BLUE, w: Math.max(1.4, w - 0.3), dash: '5 3', ly: lb });
    }
    // where a pipe comes up from (or goes down to) another storey: drawn once per place
    function riser(q, c) {
      var k = r2(q.x) + ',' + r2(q.y);
      if (riserAt[k]) return;
      riserAt[k] = 1;
      marks.push({ x: q.x, y: q.y, kind: 'riser', fc: c, text: '↕', dy: -9, a: 'middle', fs: 10, c: c });
    }
    // a heater: its real length along the wall (its size written at every one), draggable while editing; red when it is
    // longer than the free wall; in the document and the DXF its output too
    function radMark(r, i, q, v, ht, c) {
      var size = ht && ht.short && ht.short !== '?' ? (cz ? czHeater(ht) : ht.short) : '';
      var give = ht && ht.give > 0 && v !== 'el' ? Math.round(ht.give) : 0, len = q.real ? q.len : v === 'el' ? Math.min(1.2, Math.max(0.5, q.len * 0.6)) : Math.min(1.6, Math.max(0.6, q.len * 0.8));
      var txt = size + (doc && give ? ' · ' + czInt(give) + ' W' : '');
      return { id: 'rad:' + r.id + ':' + i, x: q.x, y: q.y, kind: 'rad', v: v, o: q.o, n: q.key ? q.n : null, len: len, dp: ht && ht.dp ? ht.dp : 0.08, bad: q.real && !q.fits,
        text: txt, dxf: txt, dx: q.o === 'v' ? (q.n > 0 ? -10 : 10) : 0, dy: q.o === 'h' ? (q.n > 0 ? -10 : 16) : 4, a: q.o === 'v' ? (q.n > 0 ? 'end' : 'start') : 'middle', fs: 9.5, c: c };
    }
    function eqMark(e, text, c) {
      if (seen[e.id] || eqLvl(e) !== level) return;
      seen[e.id] = 1;
      marks.push({ id: e.id, x: e.x, y: e.y, kind: 'eq', eq: e.k, label: VP.eqLab(e.k, cz), text: text || '', dy: e.k.charAt(0) === 'm' ? 24 : 22, a: 'middle', fs: 9, c: c || '#9A3412' });
    }
    if (hr) {
      var mH = MAT[S.heat.mat] || MAT.multi, byId = {}, gs = {}, fr = RT.floor.length ? calcFloor() : null, fl = {};
      hr.rooms.forEach(function (x) { byId[x.r.id] = x; if (isGeo(x.r) && rLevel(x.r) === level && x.fl > 0) hatch[x.r.id] = true; });
      (hr.groups || []).forEach(function (g) { gs[g.g] = g; });
      ((fr && fr.rows) || []).forEach(function (x) { fl[x.r.id] = x.loops; });
      // source → manifolds, the tank, the buffer; the outdoor unit → the source
      if (!cen) RT.feeds.forEach(function (f, k) {
        var la = num(f.a.l, 0), lb = num(f.b.l, 0), g = gs[String(eqLvl(f.e))] || (eqOf('mfh').length === 1 ? gs.all : null);
        var lab = f.k === 'mfh' && g && g.main ? dimName(mH, g.main.sz) : f.k === 'mff' && fr && fr.feed ? dimName(fr.feedMat || mH, fr.feed) : '';
        if (lb === level && f.path) pair(f.path, k, 3, lab, 'supply', 'ret');
        if (la !== lb && (la === level || lb === level)) riser(f.a, RED);
      });
      RT.heat.filter(function (x) { return x.L === level; }).forEach(function (x, k) {
        var o = x.mf ? eqById(x.mf) : src;
        if (x.path) pair(x.path, k, 2, x.i === 0 ? tags.heat[x.r.id] : '', 'supply', 'ret');
        if (!cen && o && num(o.l, 0) !== level) riser(o, RED);
        var hz = byId[x.r.id], v = rtype(x.r);
        marks.push(radMark(x.r, x.i, x.q, v === 'ladder' || v === 'conv' ? v : '', hz && hz.ht, '#9A3412'));
        if (cen) marks.push({ x: x.q.x, y: x.q.y, kind: 'riser' });
      });
      // electric heaters: on the wall, no pipes
      hr.rooms.forEach(function (x) {
        if (!(x.el > 0) || !isGeo(x.r) || rLevel(x.r) !== level) return;
        radPlaces(x.r, x.ht).forEach(function (q, i) { marks.push(radMark(x.r, i, q, 'el', x.ht, '#5F6B66')); });
      });
      // floor heating: from its manifold (or the source) to where the loops enter the room
      if (!cen) RT.floor.filter(function (x) { return x.L === level; }).forEach(function (x, k) {
        var o = x.mf ? eqById(x.mf) : src;
        if (x.path) pair(x.path, k + 2, 1.6, '', 'fsup', 'fret');
        if (o && num(o.l, 0) !== level) riser(o, RED);
      });
      // the floor loops as they are laid, numbered as on their manifold: spacing and length beside the number
      if (fr) fr.rows.forEach(function (x) {
        if (!isGeo(x.r) || rLevel(x.r) !== level) return;
        x.lp.forEach(function (l) {
          if (!l.lay) return;
          var c = LOOP_C[(l.no - 1) % LOOP_C.length];
          lines.push({ pts: l.lay.pts, c: c, w: 1.1, ly: 'fsup' });
          marks.push({ x: l.lay.lab.x, y: l.lay.lab.y, box: l.lay.box, kind: 'loop', label: String(l.no), c: c, text: x.sp[0] + L(' мм · ', ' mm · ') + Math.round(l.len) + L(' м', ' m') });
          delete hatch[x.r.id];
          halo[x.r.id] = true;
        });
      });
      if (!cen && num(src.l, 0) === level) marks.push({ id: 'src', x: src.x, y: src.y, kind: 'boiler', label: srcLab(cz), text: d1(hr.boilerKw || 0) + L(' кВт', ' kW'), dy: -15, a: 'middle', fs: 9, c: '#9A3412' });
      if (!cen) {
        eqAll().forEach(function (e) {
          if (VP.EQ[e.k].lay !== 'heat' && e.k !== 'tank') return;
          // outlets counted on the plan: radiators and floor loops fed from this manifold
          var n = e.k === 'mfh' ? RT.heat.filter(function (x) { return x.mf === e.id; }).length : e.k === 'mff' ? RT.floor.reduce(function (s, x) { return s + (x.mf === e.id ? num(fl[x.r.id], 0) : 0); }, 0) : 0;
          eqMark(e, n ? n + ' ' + (e.k === 'mfh' ? L('вих.', plCz(n, 'vývod', 'vývody', 'vývodů')) : cz ? plCz(n, 'okruh', 'okruhy', 'okruhů') : plUa(n, 'контур', 'контури', 'контурів')) : '');
        });
      }
    }
    if (water) {
      var wr = RT.wfeeds.length ? waterRes() : null, M = waterMats(), wg = {};
      ((wr && wr.groups) || []).forEach(function (g) { wg[g.g] = g; });
      RT.wfeeds.forEach(function (f, k) {
        var la = num(f.a.l, 0), lb = num(f.b.l, 0), g = wg[String(eqLvl(f.e))], off = (k % 4) * 0.08, hot = f.k === 'hot';
        if (lb === level && f.path) {
          var c = hot ? RED : BLUE, sz = g && (hot ? g.h : g.c);
          lines.push({ pts: f.path.map(function (q) { return { x: q.x + off, y: q.y - off }; }), c: c, w: 2.8, dash: hot ? '6 3' : '', label: f.k !== 'tankc' && sz ? dimName(hot ? M.hot : M.cold, sz.sz) : '', ly: hot ? 'hot' : 'cold' });
        }
        if (la !== lb && (la === level || lb === level)) riser(f.a, hot ? RED : BLUE);
      });
      RT.water.filter(function (x) { return x.L === level; }).forEach(function (x, k) {
        var off = (k % 5) * 0.07, hot = Object.keys(x.fx).some(function (f) { return FXK[f] && FXK[f].hot; }), o = x.mf ? eqById(x.mf) : wa;
        lines.push({ pts: x.path.map(function (q) { return { x: q.x + off, y: q.y - off }; }), c: BLUE, w: 2, label: tags.water[x.r.id], ly: 'cold' });
        if (hot) lines.push({ pts: x.path.map(function (q) { return { x: q.x + off + 0.12, y: q.y - off - 0.12 }; }), c: RED, w: 1.8, dash: '5 3', ly: 'hot' });
        if (o && num(o.l, 0) !== level) riser(o, BLUE);
        marks.push({ x: x.q.x, y: x.q.y, kind: 'fx', text: Object.keys(x.fx).map(function (f) { return (cz ? FXI_CZ : FXI)[f] + (x.fx[f] > 1 ? '×' + x.fx[f] : ''); }).join(' '), fs: 9.5 });
      });
      // the meter usually stands right by the stack: drawn a little aside, so both symbols stay visible
      var wx = wa.x;
      if (st && Math.hypot(wa.x - st.x, wa.y - st.y) < 0.35) wx = r2(st.x - 0.4);
      if (num(wa.l, 0) === level && (RT.water.length || RT.wfeeds.length || okPt(P().wAt))) marks.push({ id: 'wat', x: wx, y: wa.y, kind: 'meter', label: 'V', text: L('ввід, водомір', 'vodoměr'), dy: 20, a: 'middle', c: BLUE });
      eqAll().forEach(function (e) {
        if (VP.EQ[e.k].lay !== 'water' && e.k !== 'tank') return;
        var nc = 0, nh = 0;
        if (e.k === 'mfw') RT.water.forEach(function (x) { if (x.mf === e.id) Object.keys(x.fx).forEach(function (f) { nc += x.fx[f]; if (FXK[f] && FXK[f].hot) nh += x.fx[f]; }); });
        eqMark(e, nc ? nc + (nh ? '+' + nh : '') + L(' вих.', ' vývodů') : '', BLUE);
      });
    }
    if ((layer === 'sewer' || layer === 'all') && st) {
      RT.sewer.filter(function (x) { return x.L === level; }).forEach(function (x) {
        lines.push({ pts: x.path, c: '#7A5B3A', w: x.wc ? 3.2 : 2.4, ly: 'sewer' });
        if (layer === 'sewer') marks.push({ x: x.q.x, y: x.q.y, kind: 'fx', text: (x.dn >= 100 ? 'HT 110' : 'HT ' + x.dn) + ' · ' + (x.wc ? 2 : 3) + ' %', fs: 9.5, c: '#7A5B3A' });
      });
      if (RT.sewer.length || okPt(P().sAt)) marks.push({ id: 'stack', x: st.x, y: st.y, kind: 'stack', text: L('стояк', 'stoupačka') + ' DN 110', dy: -12, a: 'middle', c: '#7A5B3A' });
    }
    return { lines: lines, marks: marks, hatch: hatch, halo: halo };
  }
  function czHeater(ht) { var t = ht.short || ''; SHORT_CZ.forEach(function (x) { t = t.replace(x[0], x[1]); }); return t; }
  function planCanvas(mode, extra) {
    var l = curLvl(), o = Object.assign({ level: l, width: cvWidth(), mode: mode, sel: SEL, ctx: planCtx(), cz: UI_CZ }, extra || {});
    var p = P();
    var uh = underHref(l);
    if (uh) o.under = Object.assign({ href: uh }, p.under[l]);
    return '<div class="card plan-cv" id="planCv" data-mode="' + mode + '"' + (mode ? ' data-edit="1"' : '') + '>' + VP.drawPlan(S.heat.rooms, o) + '</div>';
  }
  function levelSeg() {
    var lv = levels();
    if (lv.length < 2) return '';
    return VI.seg(lv.slice().sort(function (a, b) { return a - b; }).map(function (l) { return [l, levelShort(l) + ' · ' + VP.onLevel(S.heat.rooms, l).length]; }), curLvl(), 'pLvl');
  }
  function stepsBar(cur) {
    var i0 = STEPS.findIndex(function (s) { return s[0] === cur; });
    return '<ol class="psteps" aria-label="Кроки плану">' + STEPS.map(function (s, i) {
      return '<li class="' + (i < i0 ? 'done' : i === i0 ? 'on' : '') + '"><button type="button" data-act="pStep" data-v="' + s[0] + '"' + (i === i0 ? ' aria-current="step"' : '') + '><span class="ps-n">' + (i + 1) + '</span>' + s[1] + '</button></li>';
    }).join('') + '</ol>';
  }
  function nextBtn(step, text) { return '<button type="button" class="btn primary big block" data-act="pStep" data-v="' + step + '">' + esc(text) + icon('right', 20) + '</button>'; }

  // ---- step 1: what it is ----
  // ---- U from layers of material (ČSN EN ISO 6946; λ — ČSN 73 0540-3 and producers' sheets) ----
  var LAY_EL = { wall: 'Зовнішня стіна', roof: 'Стеля / дах', floor: 'Підлога', inner: 'Стіна до сусідів' };
  var LAY_CZ = { wall: 'Obvodová stěna', roof: 'Strop pod půdou / střecha', floor: 'Podlaha', inner: 'Stěna k sousedům / nevytápěnému prostoru' };
  var LAY_DEF = {
    wall: [{ m: 'omvc', d: 1.5 }, { m: 'p38', d: 38 }, { m: 'omvc', d: 1.5 }],
    roof: [{ m: 'sdk', d: 1.25 }, { m: 'mwg', d: 6 }, { m: 'mwr', d: 18 }],
    floor: [{ m: 'beton', d: 5 }, { m: 'eps', d: 10 }, { m: 'beton', d: 15 }],
    inner: [{ m: 'omvc', d: 1.5 }, { m: 'cp', d: 30 }, { m: 'omvc', d: 1.5 }]
  };
  var MAT_GR = [['fin', 'Оздоблення'], ['wall', 'Кладка, бетон'], ['wood', 'Дерево'], ['ins', 'Утеплення']];
  function unMark(U, k) { var un = VP.UN[k]; return U <= un[1] + 1e-9 ? '<span class="ok-t">✓ рекомендоване</span>' : U <= un[0] + 1e-9 ? '<span class="ok-t">✓ норма</span>' : '<span class="bad-t">гірше норми ' + d2(un[0]) + '</span>'; }
  function layU(k) { var L = (P().lay || {})[k], u = L && L.length ? VP.uLayers(L, k) : null; return u && u.U ? u : null; }
  function layDlg(k) {
    var p = P(), cur = (p.lay || {})[k], ls = (cur && cur.length ? cur : LAY_DEF[k]).map(function (x) { return { m: x.m, d: x.d, lam: x.lam }; });
    while (ls.length < Math.min(7, Math.max(4, ls.length + 2))) ls.push({ m: '', d: '' });
    var un = VP.UN[k];
    VI.openDlg('<form class="lay"><h2>' + esc(LAY_EL[k]) + ' з шарів</h2>' +
      '<span class="hint">Шари зсередини назовні. Товщина — в см. λ, Вт/(м·K) — з бібліотеки; якщо є технічний лист виробника — впишіть свою.</span>' +
      '<div class="lay-head small muted"><span>Матеріал</span><span>см</span><span>λ</span></div>' +
      ls.map(function (L, i) {
        var m = VP.MATK[L.m];
        return '<div class="lay-row"><select name="lm' + i + '" aria-label="Шар ' + (i + 1) + ': матеріал"><option value="">— немає —</option>' +
          MAT_GR.map(function (g) {
            return '<optgroup label="' + g[1] + '">' + VP.MATS.filter(function (x) { return x[5] === g[0]; }).map(function (x) { return '<option value="' + x[0] + '"' + (L.m === x[0] ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</optgroup>';
          }).join('') + '<option value="own"' + (L.m === 'own' ? ' selected' : '') + '>Інший (свій λ)</option></select>' +
          '<input name="ld' + i + '" value="' + (L.d === '' || L.d == null ? '' : String(L.d).replace('.', ',')) + '" inputmode="decimal" aria-label="Шар ' + (i + 1) + ': товщина, см" placeholder="' + (m ? String(m[4]).replace('.', ',') : '') + '">' +
          '<input name="ll' + i + '" value="' + (num(L.lam, 0) > 0 ? String(L.lam).replace('.', ',') : '') + '" inputmode="decimal" aria-label="Шар ' + (i + 1) + ': λ" placeholder="' + (m ? String(m[3]).replace('.', ',') : 'λ') + '"></div>';
      }).join('') +
      '<p class="lay-u" aria-live="polite"></p>' +
      '<span class="hint">Опори тепловіддачі Rsi + Rse = ' + d2(VP.RS[k][0] + VP.RS[k][1]) + ' м²K/Вт (ČSN EN ISO 6946). Норма ČSN 73 0540-2: U ≤ ' + d2(un[0]) + ', рекомендовано ' + d2(un[1]) + ' Вт/(м²·K). Перерви теплоізоляції (крокви, стійки) — беріть матеріал «між кроквами» або свій λ.</span>' +
      VI.dlgButtons('Взяти це U', cur && cur.length ? '<button type="button" class="btn" data-act="pLayDel" data-v="' + k + '">Без шарів</button>' : '') + '</form>', function (fd) {
      var out = layRead(fd, ls.length), u = VP.uLayers(out, k);
      if (!u.U) throw new Error('Додайте хоча б один шар з товщиною');
      if (!p.lay) p.lay = {};
      p.lay[k] = out;
      p.U[k] = Math.round(u.U * 1000) / 1000;
      VAR_RES = null; save(); draw();
    });
    var f = VI.dlg.querySelector('form.lay');
    function upd() {
      var u = VP.uLayers(layRead(new FormData(f), ls.length), k), el = f.querySelector('.lay-u');
      el.innerHTML = u.U ? 'R = ' + d2(u.R) + ' м²K/Вт · <b>U = ' + d2(u.U) + ' Вт/(м²·K)</b> ' + unMark(u.U, k) : 'Додайте шар — U порахується тут.';
      // the library's λ and the usual thickness of the chosen material as hints
      for (var i = 0; i < ls.length; i++) {
        var M = VP.MATK[f.elements['lm' + i].value];
        f.elements['ld' + i].placeholder = M ? String(M[4]).replace('.', ',') : '';
        f.elements['ll' + i].placeholder = M ? String(M[3]).replace('.', ',') : 'λ';
      }
    }
    f.addEventListener('input', upd); f.addEventListener('change', upd); upd();
  }
  function layRead(fd, n) {
    var out = [];
    for (var i = 0; i < n; i++) {
      var m = String(fd.get('lm' + i) || ''), M = VP.MATK[m], d = num(fd.get('ld' + i), 0), lam = num(fd.get('ll' + i), 0);
      if (!m) continue;
      if (!(d > 0) && M) d = M[4];
      if (!(d > 0) || (!M && !(lam > 0))) continue;
      var L = { m: m, d: Math.round(d * 100) / 100 };
      if (lam > 0 && (!M || Math.abs(lam - M[3]) > 1e-6)) L.lam = lam;
      out.push(L);
    }
    return out;
  }

  function stepType() {
    var p = P(), house = p.kind !== 'flat';
    var html = '<section class="card"><span class="label">Що рахуємо</span>' + VI.seg([['house', 'Будинок'], ['flat', 'Квартира']], p.kind, 'pKind') +
      '<span class="hint">' + (house ? 'Будинок: зовнішні стіни, дах і підлога на землі — все з плану.' : 'Квартира: позначте, де сусіди й під’їзд — туди тепло майже не йде, а через вулицю йде.') + '</span></section>';
    var tpls = VP.TEMPLATES.filter(function (t) { return t.kind === p.kind; });
    html += '<section class="section"><span class="label">Почати з шаблону або з нуля</span><div class="ptpl">' + tpls.map(function (t) {
      var rooms = t.rooms();
      return '<button type="button" data-act="pTpl" data-v="' + t.k + '"><span class="ptpl-img">' + VP.drawPlan(rooms, { level: 0, width: 200, dims: false, names: rooms.reduce(function (o, r) { o[r.id] = ''; return o; }, {}) }).replace(/<text[^>]*>[^<]*<\/text>/g, '') + '</span><b>' + esc(t.ua) + '</b><span class="small muted">' + esc(t.sub) + '</span></button>';
    }).join('') + '<button type="button" data-act="pNew"><span class="ptpl-img ptpl-new">' + icon('plus', 28) + '</span><b>З нуля</b><span class="small muted">кімнати за вашими розмірами</span></button></div>' +
      '<span class="hint">Шаблон — для старту: розміри кімнат міняються одним дотиком. Свої заміри (рулетка або далекомір) — точніше.</span></section>';
    html += '<section class="card"><span class="label">' + (house ? 'Будинок' : 'Квартира') + '</span>';
    if (house) {
      html += '<div class="grid3"><label class="f">Поверхів<select data-bind="plan.floors">' + [1, 2, 3, 4].map(function (n) { return '<option value="' + n + '"' + (num(p.floors, 1) === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
        bindInput('Висота поверху, м', 'plan.h', num(p.h, 2.9)) + '<label class="f">Підвал<select data-bind="plan.basement"><option value=""' + (!p.basement ? ' selected' : '') + '>ні</option><option value="1"' + (p.basement ? ' selected' : '') + '>є</option></select></label></div>' +
        '<label class="f">Над останнім поверхом<select data-bind="plan.roof"><option value="attic"' + (p.roof === 'attic' ? ' selected' : '') + '>Горище без опалення (утеплена стеля)</option><option value="out"' + (p.roof === 'out' ? ' selected' : '') + '>Дах (мансарда, плаский дах)</option></select></label>';
    } else {
      html += '<div class="grid2">' + bindInput('Поверх у будинку', 'plan.flat.fl', num(p.flat.fl, 2), 'type="number" min="1" max="30"') + bindInput('Висота поверху, м', 'plan.h', num(p.h, 2.9)) + '</div>' +
        '<div class="grid2"><label class="f">Над квартирою<select data-bind="plan.flat.above">' + [['nb', 'Сусіди'], ['attic', 'Горище без опалення'], ['roof', 'Дах']].map(function (o) { return '<option value="' + o[0] + '"' + (p.flat.above === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="f">Під квартирою<select data-bind="plan.flat.below">' + [['nb', 'Сусіди'], ['cellar', 'Підвал без опалення'], ['garage', 'Гараж, неопалюване'], ['out', 'Вулиця, проїзд']].map(function (o) { return '<option value="' + o[0] + '"' + (p.flat.below === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label></div>' +
        '<label class="f">Опалення<select data-bind="plan.heatSrc"><option value="own"' + (p.heatSrc !== 'central' ? ' selected' : '') + '>Свій котел (газ, електро, ТН)</option><option value="central"' + (p.heatSrc === 'central' ? ' selected' : '') + '>Центральне — стояки будинку</option></select></label>';
    }
    html += '</section>';
    // insulation
    var U = uPlan();
    html += '<section class="card"><span class="label">Стіни, вікна, клімат</span>' + cityField() +
      '<label class="f">Тип будинку — типові U<select data-bind="heat.build">' + BUILD.map(function (b) { return '<option value="' + b.k + '"' + (b.k === S.heat.build ? ' selected' : '') + '>' + esc(b.ua) + '</option>'; }).join('') + '</select></label>' +
      U_LISTS + '<div class="grid3">' + U_FIELDS.map(function (f) { return '<label class="f">' + f[1] + '<input data-bind="plan.U.' + f[0] + '" value="' + esc(String(U[f[0]]).replace('.', ',')) + '" inputmode="decimal"' + (f[2] ? ' list="' + f[2] + '"' : '') + '></label>'; }).join('') + '</div>' +
      '<span class="label" style="margin-top:4px">U з шарів — точніше за типове</span><div class="grid2 lay-btns">' + Object.keys(LAY_EL).map(function (k) {
        var u = layU(k);
        return '<button type="button" class="btn sm" data-act="pLay" data-v="' + k + '">' + (u ? '<span><b>' + esc(LAY_EL[k]) + '</b> U ' + d2(u.U) + ' ' + unMark(u.U, k) + '</span>' : icon('plus', 16) + esc(LAY_EL[k])) + '</button>';
      }).join('') + '</div>' +
      '<div class="grid2">' + bindInput('Товщина зовнішніх стін, см', 'plan.wt', wallT(), 'type="number" min="0" max="120" step="1"') + '<span class="hint" style="align-self:end">Площі стін — по зовнішніх розмірах (ČSN 73 0540-4), як у проєктантів. 0 — по внутрішніх.</span></div>' +
      '<label class="f">Теплові мости ΔU<sub>tb</sub><select data-bind="heat.tb">' + TB.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === tbU() ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') + '</select></label>' + ventHtml() +
      '<span class="hint">U, Вт/(м²·K). Норма ČSN 73 0540-2: стіна 0,30, дах 0,24, підлога на землі 0,45, вікна 1,5. Стара цегла 45 см ≈ 1,4, панель без утеплення ≈ 0,8–1,0. Тип будинку підставляє типові U — потім кожне можна змінити; окрема кімната може мати свої.</span></section>';
    html += nextBtn('rooms', 'Далі: кімнати');
    html += '<button type="button" class="btn block" data-act="pList">Простіше: кімнати списком, без креслення</button>';
    return html;
  }

  // ---- step 2: rooms ----
  function stepRooms() {
    var l = curLvl(), list = VP.onLevel(S.heat.rooms, l), r = selRoom(), loose = S.heat.rooms.filter(function (x) { return !isGeo(x); });
    var html = levelSeg() + planCanvas('rooms');
    html += '<div class="grid2"><button type="button" class="btn primary" data-act="pAdd">' + icon('plus', 18) + 'Кімната</button>' +
      '<button type="button" class="btn" data-act="pPhoto">' + icon('cam', 18) + (P().under && P().under[l] ? 'Фото плану' : 'План з фото') + '</button></div>';
    if (r) html += selPanel(r);
    else html += '<p class="hint" style="margin:0">' + (list.length ? 'Торкніться кімнати, щоб змінити. Тягніть пальцем — кімната прилипає до сусідніх; помаранчевий кут — розмір. Або проведіть по порожньому місцю — нова кімната.' : 'Додайте першу кімнату: ширина × довжина з рулетки чи далекоміра. Наступні стануть поруч автоматично.') + '</p>';
    if (list.length) {
      var tot = list.reduce(function (s, x) { return s + (x.nh ? 0 : VP.area(x)); }, 0);
      html += '<section class="section"><div class="row-between"><span class="label">' + esc(levelLabel(l)) + '</span><span class="small muted">опалювана площа ' + d1(tot) + ' м²</span></div><div class="list">' +
        list.map(function (x) {
          return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:' + (x.id === SEL ? '#FFF4EC' : '#fff') + ';text-align:left" data-act="pSel" data-id="' + x.id + '"><span class="grow"><span class="t">' + esc(x.name) + '</span><span class="s">' +
            VP.rects(x).map(function (g) { return d2(g.w) + ' × ' + d2(g.l); }).join(' + ') + ' м · ' + d1(VP.area(x)) + ' м²' + (x.nh ? ' · неопалюване' : ' · ' + num(x.t, 20) + ' °C') + '</span></span>' + icon('right', 18) + '</button>';
        }).join('') + '</div></section>';
    }
    if (levels().length > 1 && !list.length) {
      var from = levels().filter(function (x) { return x !== l && VP.onLevel(S.heat.rooms, x).length; })[0];
      if (from != null) html += '<button type="button" class="btn block" data-act="pCopyLvl" data-v="' + from + '">Скопіювати кімнати з «' + esc(levelShort(from)) + '» (потім змінити)</button>';
    }
    if (loose.length) html += '<section class="card warn"><b>' + loose.length + ' ' + plUa(loose.length, 'кімната', 'кімнати', 'кімнат') + ' без розмірів на плані</b><span class="small">' + esc(loose.map(function (x) { return x.name; }).join(', ')) + '</span>' +
      '<button type="button" class="btn sm dark" data-act="pLayout">Розставити на плані за площею</button></section>';
    return html + (list.length ? nextBtn('open', 'Далі: вікна й двері') : '');
  }
  function selPanel(r) {
    var gs = VP.rects(r);
    return '<section class="card" style="gap:10px;border-color:#F4B48A"><div class="row-between"><b style="font-size:17px">' + esc(r.name) + '</b><span class="small muted">' + d2(VP.area(r)) + ' м²' + (r.nh ? ' · без опалення' : ' · ' + num(r.t, 20) + ' °C') + '</span></div>' +
      '<span class="small">' + gs.map(function (g) { return d2(g.w) + ' × ' + d2(g.l) + ' м'; }).join(' + ') + (gs.length > 1 ? ' (Г-подібна)' : '') + '</span>' +
      '<div class="grid2"><button type="button" class="btn" data-act="pGeo" data-id="' + r.id + '">' + icon('edit', 18) + 'Розміри</button><button type="button" class="btn" data-act="roomEdit" data-id="' + r.id + '">Опалення, прилади</button></div>' +
      '<div class="pnudge" role="group" aria-label="Посунути на 5 см">' + [['-1,0', '←', 'Ліворуч'], ['0,-1', '↑', 'Вгору'], ['0,1', '↓', 'Вниз'], ['1,0', '→', 'Праворуч']].map(function (a) {
        return '<button type="button" class="btn sm" data-act="pNudge" data-v="' + a[0] + '" aria-label="' + a[2] + ' на 5 см">' + a[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="grid2"><button type="button" class="btn sm" data-act="pAdd" data-near="' + r.id + '">' + icon('plus', 16) + 'Кімната поруч</button><button type="button" class="btn sm" data-act="pDup" data-id="' + r.id + '">Копія</button></div></section>';
  }

  // ---- step 3: windows, doors, walls ----
  function stepOpen() {
    var p = P(), tool = ['win', 'bdoor', 'door', 'wall'].indexOf(p.tool) >= 0 ? p.tool : 'win', l = curLvl();
    var html = levelSeg() + VI.seg([['win', 'Вікно'], ['bdoor', 'Балк. двері'], ['door', 'Двері'], ['wall', 'Тип стіни']], tool, 'pTool') + planCanvas('open');
    html += '<p class="hint" style="margin:0">' + (tool === 'wall' ? 'Торкніться стіни й виберіть, що за нею: вулиця, сусіди, під’їзд, гараж, земля. Від цього залежать втрати.'
      : tool === 'door' ? 'Торкніться стіни там, де двері: на зовнішній — вхідні 90 × 200 см, на стіні між кімнатами — міжкімнатні 80 × 197 см (у ванну 70, у туалет 60). Двері відчиняються в кімнату, у якій ви торкнулися. Торкніться дверей — змінити розмір, бік відчинення чи видалити.'
      : 'Торкніться стіни там, де ' + (tool === 'bdoor' ? 'балконні двері' : 'вікно') + ' — додасться за типовим розміром. Торкніться ще раз — змінити розмір чи видалити.') + '</p>';
    html += '<div class="plegend">' + [['out', 'вулиця'], ['nb', 'сусіди'], ['unh', 'неопалюване'], ['win', 'вікно']].map(function (x) { return '<span><svg width="26" height="10" aria-hidden="true">' + VP.legendIcon(x[0], 1, 5) + '</svg>' + x[1] + '</span>'; }).join('') + '</div>';
    var rows = VP.onLevel(S.heat.rooms, l).filter(function (r) { return !r.nh; }).map(function (r) {
      var ops = VP.opsOf(r).filter(function (o) { return !VP.opOther(r, o, S.heat.rooms); }), wa = 0, outL = 0;
      var nd = VP.innerDoors(S.heat.rooms).filter(function (d) { return d.room === r || d.other === r; }).length;
      ops.forEach(function (o) { if ((o.t || 'win') !== 'door') wa += num(o.w, 0) * num(o.h, 0); });
      VP.pieces(r, S.heat.rooms).forEach(function (q) { if (q.kind === 'free' && ((r.ext && r.ext[q.key]) || 'out') === 'out') outL += q.len; });
      return '<div class="li"><span class="grow"><span class="t">' + esc(r.name) + '</span><span class="s">зовнішні стіни ' + d1(outL) + ' м · ' + (ops.length ? ops.length + ' ' + plUa(ops.length, 'отвір', 'отвори', 'отворів') + ', вікна ' + d1(wa) + ' м²' : 'без вікон') + (nd ? ' · двері між кімнатами: ' + nd : '') + '</span></span></div>';
    }).join('');
    if (rows) html += '<section class="section"><span class="label">' + esc(levelLabel(l)) + '</span><div class="list">' + rows + '</div></section>';
    html += '<button type="button" class="btn block" data-act="pAutoWin">Додати типове вікно там, де його немає</button>';
    return html + nextBtn('heat', 'Далі: опалення');
  }

  // ---- step 4: heating — what heats each room, the source, manifolds and the rest of the boiler room ----
  var HEAT_OPT = [['panel', 'Радіатор', 'rad'], ['ladder', 'Рушникосушка', 'ladder'], ['conv', 'Конвектор', 'conv'], ['sect', 'Секційний радіатор', 'rad'],
    ['floor', 'Тепла підлога', 'fh'], ['both', 'Підлога + радіатор', 'fh'], ['el', 'Електричний', 'el'], ['none', 'Без опалення', 'unh']];
  var EQ_SHORT = { src: 'Котел / ТН', mfh: 'Колектор радіаторів', mff: 'Колектор підлоги', tank: 'Бойлер', exp: 'Розшир. бак', hs: 'Гідрострілка', buf: 'Буфер', hpo: 'Зовн. блок ТН', wat: 'Ввід, водомір', flt: 'Фільтр', prv: 'Редуктор', mfw: 'Колектор води', stack: 'Стояк' };
  var EQ_HEAT = ['src', 'mfh', 'mff', 'tank', 'exp', 'hs', 'buf', 'hpo'], EQ_WATER = ['wat', 'flt', 'prv', 'mfw', 'tank', 'stack'];
  function heatKind(r) { if (r.nh) return 'none'; var m = fmode(r); return m === 'only' ? 'floor' : m === 'both' ? 'both' : rtype(r); }
  function heatShort(r) { var k = heatKind(r), o = HEAT_OPT.find(function (x) { return x[0] === k; }); return o ? o[1] : ''; }
  function eqKey(list, k, def) { return list.indexOf(k) >= 0 ? k : def; }
  function eqPalette(keys, cur, act) {
    return '<div class="peq" role="group" aria-label="Що поставити на план">' + keys.map(function (k) {
      var on = k === cur;
      return '<button type="button" data-act="' + act + '" data-v="' + k + '" aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + '>' + VP.eqIcon(k, 34, k === 'src' ? srcLab(UI_CZ) : VP.eqLab(k, UI_CZ)) + '<span>' + esc(EQ_SHORT[k]) + '</span></button>';
    }).join('') + '</div>';
  }
  function legendRow(items) { return '<div class="plegend">' + items.map(function (x) { return '<span><svg width="' + (x[0].indexOf('eq:') === 0 ? 30 : 26) + '" height="18" aria-hidden="true">' + VP.legendIcon(x[0], 1, 9) + '</svg>' + esc(x[1]) + '</span>'; }).join('') + '</div>'; }
  // pipes of one device: what it is connected to and how long
  function feedRows(id, RT) {
    var e = eqById(id), WH = { mfh: 'До колектора радіаторів', mff: 'До колектора підлоги', tank: 'До бойлера', buf: 'До буфера' };
    if (!e) return [];
    var out = [];
    RT.feeds.forEach(function (f) {
      if (id === 'src') out.push([f.k === 'hpo' ? 'Від зовнішнього блока ТН' : WH[f.k] + (levels().length > 1 ? ' (' + levelShort(eqLvl(f.e)) + ')' : ''), f]);
      else if (f.e.id === id) out.push([f.k === 'hpo' ? 'До внутрішнього блока (котла)' : 'Від джерела тепла', f]);
    });
    RT.wfeeds.forEach(function (f) {
      if (id === 'wat' && f.k !== 'hot') out.push([f.k === 'tankc' ? 'Холодна до бойлера' : 'Холодна до колектора води' + (levels().length > 1 ? ' (' + levelShort(eqLvl(f.e)) + ')' : ''), f]);
      else if (f.e.id === id) out.push([f.k === 'hot' ? 'Гаряча від бойлера' : f.k === 'tankc' ? 'Холодна від вводу' : 'Холодна від вводу', f]);
      else if (e.k === 'tank' && f.k === 'hot') out.push(['Гаряча до колектора води', f]);
    });
    return out;
  }
  function pipesText(fr) { return fr.length === 1 ? 'труба ' + d1(fr[0][1].len) + ' м' : 'труби ' + fr.map(function (x) { return d1(x[1].len); }).join(' + ') + ' м'; }

  function stepHeat() {
    var p = P(), l = curLvl(), RT = planRoutes(), cen = central(), tool = !cen && p.htool === 'eq' ? 'eq' : 'room', hr = calcHeat();
    var ov = overlay(l, 'heat', RT, UI_CZ), sub = {}, byId = {};
    hr.rooms.forEach(function (x) { byId[x.r.id] = x; if (isGeo(x.r) && rLevel(x.r) === l) sub[x.r.id] = [czInt(x.q) + ' Вт'].concat(ov.halo[x.r.id] && x.r.floor === 'only' ? [] : [heatShort(x.r)]); });
    var html = levelSeg() + (cen ? '' : VI.seg([['room', 'Кімнати'], ['eq', 'Обладнання']], tool, 'pHTool'));
    if (tool === 'eq') html += eqPalette(EQ_HEAT, eqKey(EQ_HEAT, p.eqk, 'mfh'), 'pEqK');
    html += planCanvas('heat', Object.assign(ov, { sub: sub }));
    html += '<p class="hint" style="margin:0">' + (tool === 'eq' ? 'Виберіть, що ставити, і торкніться місця на плані. Поставлене тягніть пальцем; торкніться — властивості й видалення. Колектор на кожен поверх — свій.' : 'Торкніться кімнати й виберіть, чим гріти: радіатор, рушникосушка, тепла підлога, електричний або без опалення. Радіатор тягніть пальцем до іншої стіни; торкніться — розмір і тип.' + (cen ? '' : ' Котел і колектори — у «Обладнання».')) + '</p>';
    var kinds = {}, used = {};
    geoRooms().forEach(function (r) { kinds[heatKind(r)] = 1; });
    eqAll().forEach(function (e) { if (VP.EQ[e.k].lay !== 'water') used[e.k] = 1; });
    var leg = [['supply', 'подача'], ['return', 'зворот'], ['rad', 'радіатор']];
    if (kinds.ladder) leg.push(['ladder', 'рушникосушка']);
    if (kinds.conv) leg.push(['conv', 'конвектор']);
    if (kinds.floor || kinds.both) leg.push(['fh', 'тепла підлога']);
    if (kinds.el) leg.push(['el', 'електричний']);
    if (!cen) leg.push(['boiler', eqName('src', UI_CZ).toLowerCase()]);
    EQ_HEAT.forEach(function (k) { if (used[k]) leg.push(['eq:' + k, eqName(k, UI_CZ).toLowerCase()]); });
    html += legendRow(leg);
    // rooms of this storey
    var rows = VP.onLevel(S.heat.rooms, l).map(function (r) {
      var x = byId[r.id], n = x ? x.n : 1;
      var s = r.nh ? 'без опалення' : heatShort(r) + (x ? ' · ' + czInt(x.q) + ' Вт' : '') + (x && x.ht && (x.rad > 0 || x.el > 0) ? ' · ' + (n > 1 ? n + '× ' : '') + x.ht.short : '') + (x && x.fl > 0 && x.rad > 0 ? ' · підлога ' + czInt(x.fl) + ' Вт' : '');
      return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="pHeatRoom" data-id="' + r.id + '"><span class="grow"><span class="t">' + esc(r.name) + '</span><span class="s">' + esc(s) + '</span></span>' + (x && x.ht && x.ht.ok === false ? '<span class="pbadge">на межі</span>' : '') + icon('right', 18) + '</button>';
    }).join('');
    if (rows) html += '<section class="section"><div class="row-between"><span class="label">' + esc(levelLabel(l)) + '</span><span class="small muted">втрати ' + d1(hr.rooms.filter(function (x) { return isGeo(x.r) && rLevel(x.r) === l; }).reduce(function (s, x) { return s + x.q; }, 0) / 1000) + ' кВт</span></div><div class="list">' + rows + '</div></section>';
    if (!cen) {
      // devices on the plan with their pipes
      var dev = [{ id: 'src', k: 'src', l: num(srcAt().l, 0) }].concat(eqAll().filter(function (e) { return VP.EQ[e.k].lay !== 'water'; }));
      html += '<section class="section"><span class="label">Обладнання на плані</span><div class="list">' + dev.map(function (e) {
        var q = eqById(e.id), fr = feedRows(e.id, RT), s = (levels().length > 1 ? levelShort(eqLvl(q)) + ' · ' : '') + roomAt(q);
        if (e.k === 'src') s += ' · потрібно ' + d1(hr.boilerKw || 0) + ' кВт' + (okPt(p.srcAt) ? '' : ' · місце автоматично');
        if (e.k === 'mfh') { var no = RT.heat.filter(function (x) { return x.mf === e.id; }).length; s += ' · ' + no + ' ' + plUa(no, 'вихід', 'виходи', 'виходів'); }
        return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="pEqDlg" data-id="' + e.id + '">' + VP.eqIcon(e.k, 34, e.k === 'src' ? srcLab(UI_CZ) : VP.eqLab(e.k, UI_CZ)) + '<span class="grow"><span class="t">' + esc(eqName(e.k)) + '</span><span class="s">' + esc(s) + (fr.length && e.k !== 'src' ? ' · ' + esc(pipesText(fr)) : '') + '</span></span>' + icon('right', 18) + '</button>';
      }).join('') + '</div></section>';
      html += '<section class="card"><span class="label">Система</span><div class="grid2">' +
        '<label class="f">Джерело тепла<select data-bind="plan.srcKind">' + Object.keys(VP.SRC).map(function (k) { return '<option value="' + k + '"' + (srcKind() === k ? ' selected' : '') + '>' + esc(VP.SRC[k].ua) + '</option>'; }).join('') + '</select></label>' +
        '<label class="f">Радіатори<select data-bind="plan.heatStyle"><option value="manifold"' + (p.heatStyle !== 'floor' && p.heatStyle !== 'tee' ? ' selected' : '') + '>Колектор</option><option value="floor"' + (p.heatStyle === 'floor' ? ' selected' : '') + '>Колектор на кожному поверсі</option><option value="tee"' + (p.heatStyle === 'tee' ? ' selected' : '') + '>Трійники (магістраль)</option></select></label></div>' +
        '<span class="hint">' + (eqOf('mfh').length && p.heatStyle !== 'tee' ? 'Колектори стоять на плані: кожен радіатор має свою пару труб від колектора свого поверху, до колектора — подача від котла.' : 'Колектор без місця на плані стоїть біля котла. Поставте його в центрі поверху — гілки до радіаторів коротші.') + '</span>' +
        '<button type="button" class="btn block" data-act="pAutoEq">' + icon('plus', 18) + 'Розставити колектори й бак автоматично</button></section>';
    }
    return html + nextBtn('fx', 'Далі: вода й каналізація');
  }

  // what heats a room: one tap on the plan
  function heatDlg(r) {
    var k = heatKind(r), Q = roomLoss(r), cap = floorCap(r), fe = floorEv(r), fT = fe.ev[fe.ev.length - 1].T;
    VI.openDlg('<form class="hdlg"><h2>' + esc(r.name) + '</h2><span class="small muted">' + d1(VP.area(r)) + ' м² · ' + (r.nh ? 'зараз без опалення' : 'тепловтрати ' + czInt(Q) + ' Вт') + '</span>' +
      '<style>form:has(input[name=ht][value=floor]:checked) .hd-n,form:has(input[name=ht][value=none]:checked) .hd-n{display:none}.hdlg .hd-f{display:none}form:has(input[name=ht][value=floor]:checked) .hd-f,form:has(input[name=ht][value=both]:checked) .hd-f{display:grid;gap:10px}</style>' +
      '<fieldset class="hopts"><legend class="label">Чим гріти</legend>' + HEAT_OPT.map(function (o) {
        return '<label class="hopt"><input type="radio" name="ht" value="' + o[0] + '"' + (o[0] === k ? ' checked' : '') + '><svg width="26" height="14" aria-hidden="true">' + VP.legendIcon(o[2], 1, 7) + '</svg><span>' + esc(o[1]) + '</span></label>';
      }).join('') + '</fieldset>' +
      '<div class="grid2"><label class="f hd-n">Скільки нагрівачів<select name="rads">' + [1, 2, 3, 4, 5, 6].map(function (n) { return '<option' + (Math.max(1, num(r.rads, 1)) === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
      fld('Темп., °C', 't', r.t, 'number', 'inputmode="numeric"') + '</div>' +
      (r.nh ? '' : '<span class="hint">Тепла підлога тут дасть до ' + czInt(cap) + ' Вт (ČSN EN 1264: подача ' + d1(fe.tv) + ' °C, крок ' + Math.round(fT * 1000) + ' мм, ' + covName(fe.cov) + ', поверхня до ' + floorTmax(r) + ' °C)' + (Q > cap * 1.02 ? ' — менше за втрати: оберіть «Підлога + радіатор», радіатор догріє решту.' : ' — вистачить і без радіатора.') + ' Електричний не підключається до котла.</span>') +
      (r.nh ? '' : '<div class="hd-f">' + floorFields(r) + '</div>') +
      '<button type="button" class="btn sm block" data-act="roomEdit" data-id="' + r.id + '">Більше: розмір радіатора, U, сантехніка</button>' +
      VI.dlgButtons('Зберегти') + '</form>', function (fd) {
      var v = String(fd.get('ht') || 'panel'), wasNh = !!r.nh, t = num(fd.get('t'), num(r.t, 20)), tSame = t === num(r.t, 20);
      if (v === 'none') { r.nh = true; if (!wasNh && tSame) t = nhT(r.name); }
      else {
        r.nh = false;
        if (wasNh && tSame) t = tFor(r.name);
        r.floor = v === 'floor' ? 'only' : v === 'both' ? 'both' : false;
        if (r.floor && fd.get('fcov') != null) readFloorFields(fd, r);
        if (['panel', 'ladder', 'conv', 'sect', 'el'].indexOf(v) >= 0) r.rt = v;
        if (v !== 'floor') { r.rads = Math.max(1, Math.min(6, Math.round(num(fd.get('rads'), 1)))); trimRadAt(r); }
      }
      r.t = t; VAR_RES = null; save(); draw();
    });
  }

  // a device on the plan: what it is, where, its pipes; the heat source — its kind and the power it needs
  var EQ_HINT = {
    src: 'Від нього міряються подачі до колекторів, бойлера й буфера.',
    mfh: 'Кожен радіатор — своя пара труб від колектора, без з’єднань у підлозі. Ставте в центрі поверху: гілки коротші й рівніші.',
    mff: 'Контури теплої підлоги до 100 м кожен (ČSN EN 1264). Колектор — якнайближче до кімнат з підлогою, на кожен поверх свій.',
    tank: 'Бойлер непрямого нагріву: подача й зворот від котла до змійовика. Об’єм — у розрахунку «Бойлер».',
    buf: 'Згладжує роботу теплового насоса чи котла на тверде паливо. Об’єм — за інструкцією виробника.',
    exp: 'Тримає тиск, коли вода нагрівається. Об’єм — з розрахунку розширювального бака (ČSN 06 0830).',
    hs: 'Розділяє контур котла й контури опалення: потрібна, коли кілька насосів — радіатори й тепла підлога зі змішуванням.',
    hpo: 'Надворі, біля стіни, на консолі чи підставці; траса до внутрішнього блока — за інструкцією, зазвичай до 15 м.',
    mfw: 'Кожен прилад — своя труба від колектора, без з’єднань у стіні.',
    flt: 'Механічний фільтр — одразу за водоміром.',
    prv: 'Редуктор тиску — за фільтром: у мережі буває більше 5 бар.',
    wat: 'Ввід води й водомір: від нього міряються труби води.',
    stack: 'Стояк каналізації DN 110: до нього йдуть стоки з усіх поверхів.'
  };
  function eqDlg(id) {
    var e = eqById(id);
    if (!e) return;
    var k = e.k, RT = planRoutes(), fr = feedRows(id, RT), hr = k === 'src' ? calcHeat() : null, info = '';
    if (k === 'src') info = '<label class="f">Що це<select name="sk">' + Object.keys(VP.SRC).map(function (s) { return '<option value="' + s + '"' + (srcKind() === s ? ' selected' : '') + '>' + esc(VP.SRC[s].ua) + '</option>'; }).join('') + '</select></label>' +
      '<div class="row-between"><span class="muted">Потрібна потужність</span><b>' + d1(hr.boilerKw || 0) + ' кВт</b></div><span class="hint">Тепловтрати + 10 %' + (eqOf('tank').length ? '; бойлер від котла — котел з пріоритетом гарячої води' : '') + '.</span>';
    if (k === 'mfh' || k === 'mff' || k === 'mfw') {
      var list = k === 'mfh' ? RT.heat : k === 'mff' ? RT.floor : RT.water, mine = list.filter(function (x) { return x.mf === id; });
      info = '<div class="list">' + (mine.length ? mine.map(function (x) { return '<div class="li"><span class="grow"><span class="t">' + esc(x.r.name) + (k === 'mfh' && num(x.r.rads, 1) > 1 ? ' · ' + (x.i + 1) : '') + '</span><span class="s">' + esc(levelShort(x.L)) + '</span></span><b>' + d1(x.len) + ' м</b></div>'; }).join('') : '<div class="empty">Від цього колектора ще нічого не живиться.</div>') + '</div>';
      // a floor manifold: its loops and what to set on each outlet
      var fgs = k === 'mff' && mine.length ? calcFloor().groups || [] : [], fg = fgs.find(function (g) { return g.g === String(eqLvl(e)); }) || (fgs.length === 1 ? fgs[0] : null);
      if (fg) info += '<span class="label">Контури: що виставити</span>' + loopTable(fg, true) + '<span class="hint">Зворот разом ' + d1(fg.tr) + ' °C. Найбільший опір контуру ' + d1(fg.idx) + ' кПа — він відкритий повністю.</span>';
    }
    if (k === 'exp') { var ve = expNeed(); info = '<div class="row-between"><span class="muted">Потрібний об’єм</span><b>' + (ve ? d1(ve) + ' л' : '—') + '</b></div>'; }
    if (k === 'tank') { var cb = calcBoiler(); info = '<div class="row-between"><span class="muted">Об’єм за розрахунком</span><b>' + cb.size + ' л</b></div>'; }
    var pipes = fr.length ? '<span class="label">Труби</span><div class="list">' + fr.map(function (x) { return '<div class="li"><span class="grow"><span class="t">' + esc(x[0]) + '</span><span class="s">по плану ' + d1(x[1].hor) + ' м' + (x[1].vert ? ' + стояк ' + d1(x[1].vert) + ' м' : '') + ' + 1 м підключення</span></span><b>' + d1(x[1].len) + ' м</b></div>'; }).join('') + '</div>' : '';
    var fixed = k === 'src' || k === 'wat' || k === 'stack';
    VI.openDlg('<form><h2>' + VP.eqIcon(k, 40, k === 'src' ? srcLab(UI_CZ) : VP.eqLab(k, UI_CZ)) + ' ' + esc(eqName(k)) + '</h2><span class="small muted">' + esc((levels().length > 1 && k !== 'stack' ? levelShort(eqLvl(e)) + ' · ' : '') + roomAt(e)) + '</span>' +
      info + pipes + '<span class="hint">' + esc(EQ_HINT[k] || '') + ' Посунути — тягніть символ на плані.</span>' +
      '<button type="button" class="btn sm block' + (fixed ? '' : ' danger') + '" data-act="pEqDel" data-id="' + id + '">' + (fixed ? 'Поставити автоматично' : 'Прибрати з плану') + '</button>' +
      VI.dlgButtons('Готово') + '</form>', function (fd) {
      if (k === 'src' && VP.SRC[fd.get('sk')]) { P().srcKind = String(fd.get('sk')); VAR_RES = null; save(); draw(); }
    });
  }
  function delEq(id) {
    var p = P();
    if (id === 'src') { delete p.srcAt; }
    else if (id === 'wat') delete p.wAt;
    else if (id === 'stack') delete p.sAt;
    else p.eq = eqAll().filter(function (e) { return e.id !== id; });
  }
  // manifolds where the pipes are shortest: in the hall of each storey, near the middle of its heaters; the expansion vessel
  // by the source; the outdoor unit of a heat pump outside, by the wall nearest to the source
  function autoEq() {
    var p = P(), RT = planRoutes(), src = srcAt(), n = 0, hall = /коридор|хол\b|передпок|сход|chodba|hala|předsíň|schod/i;
    function spot(l, pts, dx) {
      var c = pts.reduce(function (s, q) { return { x: s.x + q.x / pts.length, y: s.y + q.y / pts.length }; }, { x: 0, y: 0 });
      var rs = VP.onLevel(S.heat.rooms, l).filter(isGeo).sort(function (a, b) { return VP.mdist(VP.center(a), c) - VP.mdist(VP.center(b), c); });
      var t = rs.find(function (r) { return hall.test(r.name || ''); }) || rs[0];
      var q = t ? (VP.closestIn(t, c, 0.35) || VP.center(t)) : c;
      return { x: r2(q.x + dx), y: r2(q.y), l: l };
    }
    levels().forEach(function (l) {
      var rads = RT.heat.filter(function (x) { return x.L === l; }), fls = RT.floor.filter(function (x) { return x.L === l; });
      if (rads.length && p.heatStyle !== 'tee' && !eqOf('mfh').some(function (e) { return eqLvl(e) === l; })) { placeEq('mfh', spot(l, rads.map(function (x) { return x.q; }), 0)); n++; }
      if (fls.length && !eqOf('mff').some(function (e) { return eqLvl(e) === l; })) { placeEq('mff', spot(l, fls.map(function (x) { return x.q; }), rads.length ? 0.45 : 0)); n++; }
    });
    if (!eqOf('exp').length && (RT.heat.length || RT.floor.length)) {
      // beside the source, in its room
      var sr = geoRooms().find(function (r) { return rLevel(r) === num(src.l, 0) && VP.inRoom(r, src); }), ep = { x: src.x + 0.45, y: src.y };
      if (sr && !VP.inRoom(sr, ep)) ep = { x: src.x - 0.45, y: src.y };
      if (sr && !VP.inRoom(sr, ep)) ep = VP.closestIn(sr, ep, 0.2) || ep;
      placeEq('exp', { x: r2(ep.x), y: r2(ep.y), l: num(src.l, 0) }); n++;
    }
    if (srcKind() === 'hp' && !eqOf('hpo').length) {
      var sl = num(src.l, 0), gs = [];
      VP.onLevel(S.heat.rooms, sl).filter(isGeo).forEach(function (r) { gs = gs.concat(VP.rects(r)); });
      if (gs.length) {
        var x0 = Math.min.apply(null, gs.map(function (g) { return g.x; })), x1 = Math.max.apply(null, gs.map(function (g) { return g.x + g.w; }));
        var y0 = Math.min.apply(null, gs.map(function (g) { return g.y; })), y1 = Math.max.apply(null, gs.map(function (g) { return g.y + g.l; }));
        var ds = [[src.x - x0, { x: x0 - 1, y: src.y }], [x1 - src.x, { x: x1 + 1, y: src.y }], [src.y - y0, { x: src.x, y: y0 - 1 }], [y1 - src.y, { x: src.x, y: y1 + 1 }]].sort(function (a, b) { return a[0] - b[0]; });
        placeEq('hpo', { x: r2(ds[0][1].x), y: r2(ds[0][1].y), l: sl }); n++;
      }
    }
    return n;
  }

  // ---- step 5: water and sewage — fixtures, the water inlet and its devices, the stack ----
  function stepFx() {
    var p = P(), tool = p.tool === 'eq' ? 'eq' : 'wet', layer = p.layer === 'sewer' ? 'sewer' : 'water', RT = planRoutes(), l = curLvl();
    var ov = overlay(l, layer, RT, UI_CZ), wk = eqKey(EQ_WATER, p.weqk, 'wat');
    var html = levelSeg() + VI.seg([['wet', 'Прилади'], ['eq', 'Обладнання']], tool, 'pTool');
    if (tool === 'eq') html += eqPalette(EQ_WATER, wk, 'pWEqK');
    html += planCanvas('fx', ov) +
      '<p class="hint" style="margin:0">' + (tool === 'eq' ? 'Виберіть, що ставити, і торкніться місця: ввід з водоміром, фільтр, редуктор, колектор води, бойлер, стояк каналізації. Поставлене тягніть пальцем; торкніться — властивості.' : 'Торкніться місця в кімнаті, де стоять умивальник, ванна, мийка, — і вкажіть прилади.') + '</p>' +
      VI.seg([['water', 'Вода'], ['sewer', 'Каналізація']], layer, 'pLayer');
    var used = {};
    eqAll().forEach(function (e) { if (VP.EQ[e.k].lay !== 'heat') used[e.k] = 1; });
    var leg = layer === 'water' ? [['cold', 'холодна'], ['hot', 'гаряча'], ['meter', 'водомір'], ['fx', 'прилади']] : [['sewer', 'стоки'], ['stack', 'стояк']];
    if (layer === 'water') ['flt', 'prv', 'mfw', 'tank'].forEach(function (k) { if (used[k]) leg.push(['eq:' + k, eqName(k, UI_CZ).toLowerCase()]); });
    html += legendRow(leg);
    // lengths measured on the plan
    var rows = layer === 'water' ? RT.water.map(function (x) { return '<div class="li"><span class="grow"><span class="t">' + esc(x.r.name) + '</span><span class="s">' + esc(Object.keys(x.fx).map(function (f) { return FXK[f].ua + (x.fx[f] > 1 ? ' ×' + x.fx[f] : ''); }).join(', ')) + (x.mf ? ' · від колектора' : '') + '</span></span><b>' + d1(x.len) + ' м</b></div>'; }).join('')
      : RT.sewer.map(function (x) { return '<div class="li"><span class="grow"><span class="t">' + esc(x.r.name) + '</span><span class="s">HT ' + (x.dn >= 100 ? 110 : x.dn) + ' · спад ' + (x.wc ? 2 : 3) + ' %</span></span><b' + (x.len > 4 ? ' style="color:#B42318"' : '') + '>' + d1(x.len) + ' м</b></div>'; }).join('');
    html += '<section class="section"><span class="label">Довжини з плану</span>' + (rows ? '<div class="list">' + rows + '</div>' : '<div class="empty">Ще немає приладів — виберіть «Прилади» й торкніться кімнати.</div>') + '</section>';
    // devices with their pipes
    var dev = [{ id: 'wat', k: 'wat' }].concat(eqAll().filter(function (e) { return VP.EQ[e.k].lay !== 'heat'; }));
    if (RT.st) dev.push({ id: 'stack', k: 'stack' });
    html += '<section class="section"><span class="label">Обладнання на плані</span><div class="list">' + dev.map(function (e) {
      var q = eqById(e.id), fr = feedRows(e.id, RT), auto = (e.k === 'wat' && !okPt(p.wAt)) || (e.k === 'stack' && !okPt(p.sAt));
      var s = (levels().length > 1 && e.k !== 'stack' ? levelShort(eqLvl(q)) + ' · ' : '') + roomAt(q) + (auto ? ' · місце автоматично' : '') + (fr.length ? ' · ' + pipesText(fr) : '');
      return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="pEqDlg" data-id="' + e.id + '">' + VP.eqIcon(e.k, 34, VP.eqLab(e.k, UI_CZ)) + '<span class="grow"><span class="t">' + esc(eqName(e.k)) + '</span><span class="s">' + esc(s) + '</span></span>' + icon('right', 18) + '</button>';
    }).join('') + '</div></section>';
    html += '<section class="card"><span class="label">Як розвести воду</span>' +
      '<label class="f">Вода<select data-bind="plan.waterStyle"><option value="manifold"' + (p.waterStyle !== 'floor' && p.waterStyle !== 'tee' ? ' selected' : '') + '>Колектор</option><option value="floor"' + (p.waterStyle === 'floor' ? ' selected' : '') + '>Колектор на кожному поверсі</option><option value="tee"' + (p.waterStyle === 'tee' ? ' selected' : '') + '>Трійники (магістраль)</option></select></label>' +
      '<span class="hint">' + (eqOf('mfw').length ? 'Колектори води стоять на плані: кожен прилад — своя труба від колектора свого поверху; холодна до колектора — від вводу, гаряча — від бойлера.' : 'Траса — уздовж стін (кут 90°).') + ' Реальна буває довша: обходи, підйоми до приладів; запас 10 % додається до матеріалу.</span></section>';
    return html + nextBtn('check', 'Далі: перевірка й результат');
  }

  // ---- step 6: checks, heat map, results ----
  function stepCheck() {
    var p = P(), RT = planRoutes(), l = curLvl(), hr = calcHeat(), checks = planChecks(RT);
    var html = '';
    var bad = checks.filter(function (c) { return c[0] === 'bad'; }).length;
    html += '<section class="card ' + (bad ? 'warn' : checks.length ? '' : 'ok') + '"><div class="row-between"><b>' + (bad ? 'Є помилки в плані' : checks.length ? 'План готовий, є зауваження' : 'План без помилок') + '</b><span class="small muted">' + checks.length + ' ' + plUa(checks.length, 'пункт', 'пункти', 'пунктів') + '</span></div>' +
      (checks.length ? '<div class="list pchecks">' + checks.map(function (c) {
        return '<' + (c[2] ? 'button type="button" data-act="pGoRoom" data-id="' + c[2] + '"' : 'div') + ' class="li pc-' + c[0] + '"><span class="pc-dot" aria-hidden="true"></span><span class="grow small">' + esc(c[1]) + '</span></' + (c[2] ? 'button' : 'div') + '>';
      }).join('') + '</div>' : '<span class="small">Кімнати зімкнуті, вікна є, труби в межах норм.</span>') + '</section>';
    // heat loss summary
    var lv = levels(), per = {};
    hr.rooms.forEach(function (x) { var k = rLevel(x.r); per[k] = (per[k] || 0) + x.q; });
    var area = hr.rooms.reduce(function (s, x) { return s + num(x.r.area, 0); }, 0);
    html += '<section class="dark-card"><div class="row-between"><span class="muted">Тепловтрати ' + (p.kind === 'flat' ? 'квартири' : 'будинку') + '</span><b class="big-num" style="font-size:24px">' + d1(hr.total / 1000) + ' кВт</b></div>' +
      (lv.length > 1 ? lv.map(function (x) { return per[x] ? '<div class="row-between"><span class="muted">' + esc(levelShort(x)) + '</span><b>' + d1(per[x] / 1000) + ' кВт</b></div>' : ''; }).join('') : '') +
      '<div class="row-between"><span class="muted">На м² опалюваної площі (' + d1(area) + ' м²)</span><b>' + (area ? Math.round(hr.total / area) : 0) + ' Вт/м²</b></div>' +
      (central() ? '' : '<div class="row-between"><span class="muted">Котел (запас 10 %)</span><b>' + d1(hr.boilerKw || hr.total * 1.1 / 1000) + ' кВт</b></div>') +
      '<span class="small muted">' + esc(cityOf()[0]) + ', ' + czT(tOut()) + ' °C · ČSN EN 12831 спрощено: стіни, вікна, стеля, підлога з плану + мости + провітрювання.</span></section>';
    // heat map
    var mp = lossMap(l);
    html += '<section class="section"><span class="label">Карта тепловтрат' + (lv.length > 1 ? ' · ' + esc(levelShort(l)) : '') + '</span>' + levelSeg() +
      '<div class="card plan-cv">' + VP.drawPlan(S.heat.rooms, { level: l, width: cvWidth(), fill: mp.fill, sub: mp.sub, ctx: planCtx(), cz: UI_CZ, aria: 'Карта тепловтрат: кімнати зафарбовані за ватами на квадратний метр' }) + '</div>' +
      '<div class="pscale" aria-label="Шкала: ват на квадратний метр">' + VP.MAP.map(function (m, i) { return '<span><i style="background:' + m[1] + '"></i>' + (i === 0 ? '< 50' : i === VP.MAP.length - 1 ? '> 95 Вт/м²' : VP.MAP[i - 1][0] + '–' + m[0]) + '</span>'; }).join('') + '</div>';
    var worst = null;
    hr.rooms.forEach(function (x) { var a = num(x.r.area, 0); if (a >= 2 && (!worst || x.q / a > worst.q / num(worst.r.area, 1))) worst = x; });
    if (worst) {
      var pp = roomLossParts(worst.r), big = [['wall', 'стіни'], ['win', 'вікна й двері'], ['roof', 'стеля'], ['floor', 'підлога'], ['air', 'провітрювання'], ['bridges', 'теплові мости']].sort(function (a, b) { return pp[b[0]] - pp[a[0]]; });
      html += '<section class="card" style="gap:6px"><div class="row-between"><b>Найслабше місце — «' + esc(worst.r.name) + '»</b><span class="pbadge">' + Math.round(worst.q / num(worst.r.area, 1)) + ' Вт/м²</span></div>' +
        '<span class="small">Найбільше тепла йде через ' + big[0][1] + ' (' + Math.round(pp[big[0][0]]) + ' Вт) і ' + big[1][1] + ' (' + Math.round(pp[big[1][0]]) + ' Вт).' + (worst.ht && !worst.ht.ok ? ' Нагрівач на межі — розгляньте більший або теплу підлогу.' : '') + '</span></section>';
    }
    html += '</section>' + insHtml();
    // drawings
    var lay = ['heat', 'water', 'sewer', 'axo'].indexOf(p.draw) >= 0 ? p.draw : 'heat';
    html += '<section class="section"><span class="label">Креслення</span>' + VI.seg([['heat', 'Опалення'], ['water', 'Вода'], ['sewer', 'Каналізація'], ['axo', '3D схема']], lay, 'pDraw');
    if (lay === 'axo') html += '<div class="card plan-cv">' + isoSvg(RT, UI_CZ, cvWidth(), '', 60) + '</div><p class="hint" style="margin:0">Аксонометрія: стояк, гілки зі спадом до стояка, холодна й гаряча вода до приладів. Будується з плану — у документі для клієнта вона теж є.</p>';
    else html += '<div class="card plan-cv">' + VP.drawPlan(S.heat.rooms, Object.assign({ level: l, width: cvWidth(), ctx: planCtx(), cz: UI_CZ }, overlay(l, lay, RT, UI_CZ))) + '</div>';
    html += '</section>';
    // apply + variants + estimate
    html += '<section class="card"><span class="label">Перенести в розрахунки</span>' +
      '<button type="button" class="btn primary big block" data-act="pApply">' + icon('check', 20) + 'Застосувати план до всіх розрахунків</button>' +
      '<span class="hint">Заповнить «Опалення» (кімнати, радіатори, довжини ліній), «Воду» (прилади й довжини), «Каналізацію» (прилади, гілки, стояк), «Теплу підлогу» й бак. Довжини — з плану.</span>' +
      '<button type="button" class="btn dark block" data-act="pEst">' + icon('calc', 20) + 'Матеріал і роботи в кошторис</button></section>';
    html += pipeList(p.layer === 'water' ? 'water' : 'heat');
    html += variantsHtml();
    return html;
  }
  // ---- insulation variants: the same house with more insulation on the walls, the ceiling or the floor ----
  // An added layer: U1 = 1 / (1/U0 + d/λ) (ČSN EN ISO 6946). The heat loss is counted again on the plan — the floor on the
  // ground again through ČSN EN ISO 13370 — and the yearly heat follows the design heat loss (degree days, ČSN 38 3350),
  // with the present way of heating from «Вартість опалення». The price per m² comes from whoever insulates (no guesses).
  var INS = {
    wall: { el: 'wall', m: 'eps', ds: [10, 14, 20], ua: 'Фасад: пінополістирол EPS 70 F', sh: 'Фасад', cz: 'Fasáda', mat: 'EPS 70 F' },
    attic: { el: 'roof', m: 'cel', ds: [16, 24, 30], ua: 'Стеля під горищем: вдувна целюлоза або мінвата', sh: 'Стеля під горищем', cz: 'Strop pod půdou', mat: 'foukaná celulóza' },
    roof: { el: 'roof', m: 'mwg', ds: [8, 12, 16], ua: 'Дах: ще шар утеплювача', sh: 'Дах', cz: 'Střecha', mat: 'minerální vlna nebo EPS', note: 'Скатний дах — мінвата між кроквами й під ними; плоский — EPS або PIR зверху.' },
    gnd: { el: 'floor', m: 'eps150', ds: [8, 12, 16], ua: 'Підлога на ґрунті: EPS 150 S під нову стяжку', sh: 'Підлога на ґрунті', cz: 'Podlaha na zemině', mat: 'EPS 150 S pod novou mazaninu', note: 'Лише разом з новою підлогою: стару стяжку знімають.' },
    cellar: { el: 'floor', m: 'eps', ds: [8, 12, 16], ua: 'Стеля підвалу знизу: пінополістирол або мінвата', sh: 'Стеля підвалу', cz: 'Strop nad sklepem', mat: 'EPS zespodu' },
    under: { el: 'floor', m: 'eps', ds: [10, 14, 20], ua: 'Підлога над вулицею, проїздом: утеплення знизу', sh: 'Підлога над вулицею', cz: 'Podlaha nad exteriérem', mat: 'EPS zespodu' }
  };
  var INS_CACHE = null;
  // runs fn with an extra thermal resistance on some constructions ({ wall: R, roof: R, floor: R }), then puts back the U values
  function withExtra(adds, fn) {
    var p = P(), base = uPlan(), keepP = {}, keepR = [];
    Object.keys(adds).forEach(function (el) {
      keepP[el] = Object.prototype.hasOwnProperty.call(p.U, el) ? p.U[el] : undefined;
      p.U[el] = 1 / (1 / base[el] + adds[el]);
    });
    S.heat.rooms.forEach(function (r) {
      if (!r.U) return;
      Object.keys(adds).forEach(function (el) { var u = num(r.U[el], 0); if (u > 0) { keepR.push([r, el, r.U[el]]); r.U[el] = 1 / (1 / u + adds[el]); } });
    });
    try { return fn(); } finally {
      Object.keys(keepP).forEach(function (el) { if (keepP[el] === undefined) delete p.U[el]; else p.U[el] = keepP[el]; });
      keepR.forEach(function (x) { x[0].U[x[1]] = x[2]; });
    }
  }
  function insHeat() {
    var p = P(), skip = { ins: 1, lvl: 1, draw: 1, layer: 1, view: 1, step: 1 }, pk = {};
    Object.keys(p).forEach(function (k) { if (!skip[k]) pk[k] = p[k]; });
    var key = sig({ h: S.heat, p: pk });
    if (INS_CACHE && INS_CACHE.key === key) return INS_CACHE.v;
    var ctx = planCtx(), U = uPlan(), A = { wall: 0, attic: 0, roof: 0, gnd: 0, cellar: 0, under: 0 };
    geoRooms().forEach(function (r) {
      if (r.nh) return;
      VP.loss(r, ctx).items.forEach(function (it) {
        if (it.el === 'wall' && /^(out|gnd|garage|attic)$/.test(it.cls)) A.wall += it.A;
        else if (it.el === 'roof' && it.cls === 'attic') A.attic += it.A;
        else if (it.el === 'roof' && it.cls === 'out') A.roof += it.A;
        else if (it.el === 'floor' && it.cls === 'gnd') A.gnd += it.A;
        else if (it.el === 'floor' && it.cls === 'out') A.under += it.A;
        else if (it.el === 'floor' && (it.cls === 'cellar' || it.cls === 'garage')) A.cellar += it.A;
      });
    });
    var q0 = calcHeat().total, list = [];
    var fk = A.gnd >= A.cellar && A.gnd >= A.under ? 'gnd' : A.cellar >= A.under ? 'cellar' : 'under';
    [['wall', A.wall], [A.attic >= A.roof ? 'attic' : 'roof', A.attic + A.roof], [fk, A.gnd + A.cellar + A.under]].forEach(function (c) {
      var def = INS[c[0]], el = def.el, u0 = U[el], area = c[1];
      if (!(area > 0.5) || !(u0 > 0) || !(q0 > 0)) return;
      var lam = VP.MATK[def.m][3], x = { k: c[0], el: el, A: area, u0: u0, lam: lam, good: u0 <= VP.UN[el][1] + 1e-9, rows: [] };
      if (!x.good) def.ds.forEach(function (d) {
        var R = d / 100 / lam, adds = {}; adds[el] = R;
        var q1 = withExtra(adds, function () { return calcHeat().total; });
        x.rows.push({ d: d, R: R, u1: 1 / (1 / u0 + R), q1: q1, dq: q0 - q1 });
      });
      list.push(x);
    });
    // everything at once — the middle variant of each construction
    var many = list.filter(function (x) { return x.rows.length; }), all = null;
    if (many.length > 1) {
      var adds = {};
      many.forEach(function (x) { adds[x.el] = x.rows[1].R; });
      var qa = withExtra(adds, function () { return calcHeat().total; });
      all = { q1: qa, dq: q0 - qa, parts: many.map(function (x) { return { x: x, r: x.rows[1] }; }) };
    }
    INS_CACHE = { key: key, v: { q0: q0, list: list, all: all } };
    return INS_CACHE.v;
  }
  // + money: Kč a year at the present heating, the investment from the price per m², the payback
  function insVariants() {
    if (!geoRooms().length) return null;
    var h = insHeat();
    if (!h.list.length) return null;
    var c = null;
    try { c = calcCost(); } catch (e) { c = null; }
    var base = c && c.base, perW = c && base && c.qh > 0 && c.lossKw > 0 ? c.qh / (c.lossKw * 1000) / (base.eta || 1) * base.kwh : 0;   // Kč a year per watt of heat loss
    var kwhW = c && c.qh > 0 && c.lossKw > 0 ? c.qh / (c.lossKw * 1000) : 0;
    var pr = P().ins || {};
    function money(x, r) {
      var price = num(pr[x.el + '_' + r.d], 0), inv = price > 0 ? price * x.A : 0, kc = r.dq * perW;
      return { kwh: r.dq * kwhW, kc: kc, price: price, inv: inv, pb: inv > 0 ? (kc > 0 ? inv / kc : Infinity) : null };
    }
    var list = h.list.map(function (x) { return { k: x.k, el: x.el, A: x.A, u0: x.u0, lam: x.lam, good: x.good, rows: x.rows.map(function (r) { return Object.assign({}, r, money(x, r)); }) }; });
    var all = null;
    if (h.all) {
      var inv = 0, priced = true;
      h.all.parts.forEach(function (o) { var m = money(o.x, o.r); if (m.inv > 0) inv += m.inv; else priced = false; });
      var kc = h.all.dq * perW;
      all = { q1: h.all.q1, dq: h.all.dq, kwh: h.all.dq * kwhW, kc: kc, inv: priced ? inv : 0, pb: priced && inv > 0 ? (kc > 0 ? inv / kc : Infinity) : null,
        parts: h.all.parts.map(function (o) { return { k: o.x.k, d: o.r.d }; }) };
    }
    return { q0: h.q0, list: list, all: all, base: base, perW: perW };
  }
  function yrsUa(y) {
    if (!isFinite(y)) return 'не окупиться';
    if (y > 40) return 'понад 40 років';
    if (y < 1) return 'менше року';
    var n = Math.round(y), I = window.VI_I18N;
    return '≈ ' + n + ' ' + (I && I.lang === 'cs' ? I.plural(n, 'рік', 'роки', 'років') : plUa(n, 'рік', 'роки', 'років'));
  }
  function insHtml() {
    var v = insVariants();
    if (!v) return '';
    var pr = P().ins || {}, html = '<section class="section"><span class="label">Варіанти утеплення</span>';
    v.list.forEach(function (x) {
      var def = INS[x.k];
      html += '<div class="card ins-card"><div class="row-between"><b>' + esc(def.ua) + '</b><span class="pbadge">' + Math.round(x.A) + ' м²</span></div>' +
        '<span class="small muted">Зараз U ' + d2(x.u0) + ' Вт/(м²·K) ' + unMark(x.u0, x.el) + (x.good ? '' : ' · утеплювач λ ' + x.lam.toFixed(3).replace('.', ',')) + '</span>' +
        (x.good ? '<span class="small" style="color:var(--green)">Уже на рекомендованому рівні — далі утеплювати мало сенсу.</span>' : '');
      x.rows.forEach(function (r) {
        var key = x.el + '_' + r.d;
        html += '<div class="ins-row"><div class="ins-t"><span><b>+ ' + r.d + ' см</b> → U ' + d2(r.u1) + ' ' + unMark(r.u1, x.el) + '</span>' +
          '<span class="small">−' + d1(r.dq / 1000) + ' кВт (−' + Math.round(r.dq / v.q0 * 100) + ' %)' + (r.kc > 0 ? ' · ≈ ' + VI.kc(Math.round(r.kc / 100) * 100) + ' на рік' : '') + '</span>' +
          (r.pb != null ? '<span class="small">Вкладення ' + VI.kc(Math.round(r.inv / 1000) * 1000) + ' · окупність ' + yrsUa(r.pb) + '</span>' : '') + '</div>' +
          '<label class="f ins-p">Kč/м²<input data-bind="plan.ins.' + key + '" data-blank value="' + (pr[key] !== '' && pr[key] != null ? esc(String(pr[key])) : '') + '" inputmode="numeric" placeholder="ціна" aria-label="Ціна з роботою за м², + ' + r.d + ' см"></label>' +
          '<button type="button" class="btn sm" data-act="pInsUse" data-v="' + x.k + '" data-d="' + r.d + '">Взяти</button></div>';
      });
      var note = def.note || (x.k === 'wall' && P().kind === 'flat' ? 'Фасад утеплюють для всього будинку (рішення SVJ / власників), не для однієї квартири.' : '');
      if (note && x.rows.length) html += '<span class="hint">' + esc(note) + '</span>';
      html += '</div>';
    });
    if (v.all) {
      html += '<div class="card pwhat"><b>Усе разом (середні варіанти)</b><span class="small">' + v.all.parts.map(function (o) { return esc(INS[o.k].sh) + ' +' + o.d + ' см'; }).join(' · ') + '</span>' +
        '<span class="small">Тепловтрати ' + d1(v.q0 / 1000) + ' → ' + d1(v.all.q1 / 1000) + ' кВт (−' + Math.round(v.all.dq / v.q0 * 100) + ' %)' + (v.all.kc > 0 ? ' · ≈ ' + VI.kc(Math.round(v.all.kc / 100) * 100) + ' на рік' : '') + '</span>' +
        (v.all.pb != null ? '<span class="small">Вкладення ' + VI.kc(Math.round(v.all.inv / 1000) * 1000) + ' · окупність ' + yrsUa(v.all.pb) + '</span>' : '') + '</div>';
    }
    if (!v.list.some(function (x) { return x.rows.length; })) return html + '<p class="hint">Стіни, стеля й підлога вже на рекомендованому рівні ČSN 73 0540-2 — додаткове утеплення окупається погано.</p></section>';
    html += '<p class="hint">Гроші — при теперішньому опаленні' + (v.base ? ' («' + esc(v.base.ua) + '», ' + d2(v.base.kwh) + ' Kč/кВт·год)' : '') + ', як у «Вартість опалення за рік». ' +
      'Ціну з роботою за м² візьміть з пропозиції фірми, що утеплює, — тоді тут буде окупність. «Взяти» — рахувати опалення вже для утепленого будинку.</p>';
    return html + '</section>';
  }
  function variantsHtml() {
    var p = P();
    if (central()) return '';
    var html = '<section class="section"><div class="row-between"><span class="label">Варіанти опалення</span><button type="button" class="btn sm" data-act="pVar">Порахувати</button></div>';
    if (VAR_RES) {
      html += VARIANTS.filter(function (v) { return VAR_RES[v.k]; }).map(function (v) {
        var x = VAR_RES[v.k];
        return '<div class="card" style="gap:8px"><b>' + esc(v.ua) + '</b>' +
          '<div class="grid3"><span><span class="small muted">Труби</span><br><b>' + x.pipe + ' м</b></span><span><span class="small muted">Фітинги</span><br><b>' + x.fit + ' шт</b></span><span><span class="small muted">Радіатори</span><br><b>' + x.rad + '</b></span></div>' +
          (x.fl ? '<span class="small">Тепла підлога ' + d1(x.fl / 1000) + ' кВт · ' + x.loops + ' ' + plUa(x.loops, 'контур', 'контури', 'контурів') + (x.mix ? ' · потрібне змішування' : '') + '</span>' : '') +
          (x.priced ? '<span class="small">Матеріал з цінами з прайсу ≈ <b>' + VI.kc(x.cost) + '</b> (' + x.unpriced + ' поз. без ціни)</span>' : '<span class="small muted">Ціни: заповніть «Прайс» — тоді тут буде сума.</span>') +
          '<span class="small" style="color:var(--green)">+ ' + esc(v.pro) + '</span><span class="small" style="color:#9A3412">− ' + esc(v.con) + '</span>' +
          '<button type="button" class="btn sm dark" data-act="pPick" data-v="' + v.k + '">Вибрати цей варіант</button></div>';
      }).join('') + '<p class="hint">Порівняння за матеріалом, довжини — з плану. Вода — як вибрано («' + (p.waterStyle === 'tee' ? 'трійники' : p.waterStyle === 'floor' ? 'колектор на кожному поверсі' : 'колектор') + '»).</p>';
    } else html += '<p class="hint" style="margin:0">Порахує варіанти: радіатори на трійниках, через колектор, тепла підлога всюди, підлога у ванних + радіатори.</p>';
    return html + '</section>';
  }

  // ---- axonometry of water and sewer from the plan ----
  function isoData(RT, cz) {
    var p = P(), H = num(p.h, 2.9), lv = levels(), low = Math.min.apply(null, lv), lines = [], marks = [], floors = [];
    var L = function (u, c) { return cz ? c : u; };
    function z(l) { return (l - low) * H; }
    var used = {};
    RT.water.forEach(function (x) { used[x.L] = 1; });
    RT.sewer.forEach(function (x) { used[x.L] = 1; });
    var lvls = Object.keys(used).map(Number).sort(function (a, b) { return a - b; });
    if (!lvls.length) return { lines: [], marks: [], floors: [] };
    // floor plates only around the pipes (± 1,2 m): a flat with the bathroom in a corner stays readable
    var px = [], py = [];
    RT.water.concat(RT.sewer, RT.wfeeds).forEach(function (x) { (x.path || []).concat([x.q || x.path[0]]).forEach(function (q) { if (q) { px.push(num(q.x, 0)); py.push(num(q.y, 0)); } }); });
    if (RT.water.length) { px.push(num(RT.wa.x, 0)); py.push(num(RT.wa.y, 0)); }
    if (RT.sewer.length && RT.st) { px.push(num(RT.st.x, 0)); py.push(num(RT.st.y, 0)); }
    var pb = { x0: Math.min.apply(null, px) - 1.2, y0: Math.min.apply(null, py) - 1.2, x1: Math.max.apply(null, px) + 1.2, y1: Math.max.apply(null, py) + 1.2 };
    lvls.forEach(function (l) {
      var bb = VP.bbox(VP.onLevel(S.heat.rooms, l));
      if (bb) bb = { x0: Math.max(bb.x0, pb.x0), y0: Math.max(bb.y0, pb.y0), x1: Math.min(bb.x1, pb.x1), y1: Math.min(bb.y1, pb.y1) };
      if (bb && (bb.x1 - bb.x0 < 0.5 || bb.y1 - bb.y0 < 0.5)) bb = null;
      floors.push({ z: z(l), bb: bb, label: cz ? (l === -1 ? 'Suterén' : (l + 1) + '. NP') : levelShort(l) });
    });
    var wa = RT.wa, st = RT.st, wl = num(wa.l, 0), top = Math.max.apply(null, lvls);
    var wr = waterRows();
    // water: meter → riser at the inlet → each fixture group (cold solid, hot dashed beside it)
    if (RT.water.length) {
      var zr0 = z(Math.min(wl, lvls[0])) + 0.4, zr1 = z(Math.max(wl, top)) + 0.4;
      marks.push({ x: wa.x, y: wa.y, z: z(wl) + 0.4, kind: 'meter', text: L('водомір', 'vodoměr'), dx: -10, a: 'end', c: '#1D5FA8' });
      if (zr1 > zr0) lines.push({ pts: [{ x: wa.x, y: wa.y, z: zr0 }, { x: wa.x, y: wa.y, z: zr1 }], c: '#1D5FA8', w: 2.4 });
      // water manifolds and the tank placed on the plan: cold from the inlet, hot from the tank, a riser where the storey changes
      RT.wfeeds.forEach(function (f) {
        var hot = f.k === 'hot', za = z(num(f.a.l, 0)) + 0.4, zb = z(num(f.b.l, 0)) + 0.4, c = hot ? '#C2410C' : '#1D5FA8', sh = hot ? 0.15 : 0;
        var pts = (f.path || [f.a, f.b]).map(function (q) { return { x: q.x + sh, y: q.y - sh, z: zb }; });
        if (za !== zb) pts.unshift({ x: f.a.x + sh, y: f.a.y - sh, z: za });
        lines.push({ pts: pts, c: c, w: 2.4, dash: hot ? '5 3' : '' });
      });
      eqAll().forEach(function (e) { if (e.k === 'mfw' || e.k === 'tank') marks.push({ x: e.x, y: e.y, z: z(eqLvl(e)) + 0.4, kind: '', text: e.k === 'mfw' ? L('колектор води', 'rozdělovač vody') : L('бойлер', 'zásobník TV'), dx: 10, a: 'start', c: '#1D5FA8' }); });
      RT.water.forEach(function (x) {
        var zz = z(x.L) + 0.4, hot = Object.keys(x.fx).some(function (f) { return FXK[f] && FXK[f].hot; });
        var pts = x.path.map(function (q) { return { x: q.x, y: q.y, z: zz }; });
        pts.push({ x: x.q.x, y: x.q.y, z: zz + 0.5 });
        var row = wr[x.r.id];
        lines.push({ pts: pts, c: '#1D5FA8', w: 2, label: row ? row.c : '', li: 0 });
        if (hot) lines.push({ pts: pts.map(function (q) { return { x: q.x + 0.15, y: q.y - 0.15, z: q.z }; }), c: '#C2410C', w: 1.8, dash: '5 3', label: row && row.h ? row.h : '', li: 1 });
        marks.push({ x: x.q.x, y: x.q.y, z: zz + 0.5, kind: 'fx', text: (cz ? roomCz(x.r.name) : x.r.name) + ': ' + Object.keys(x.fx).map(function (f) { return (cz ? FXI_CZ : FXI)[f] + (x.fx[f] > 1 ? '×' + x.fx[f] : ''); }).join(' ') });
      });
    }
    // sewer: the stack through every storey, a branch with slope from each group of fixtures, vent over the roof
    if (RT.sewer.length && st) {
      var zs0 = z(lvls[0]) - 0.6, zs1 = z(top) + H + 0.6;
      lines.push({ pts: [{ x: st.x, y: st.y, z: zs0 }, { x: st.x, y: st.y, z: zs1 }], c: '#5B6470', w: 4.5, label: 'HT 110', li: 0 });
      marks.push({ x: st.x, y: st.y, z: zs1, text: L('вентиляція над дах', 'větrací potrubí nad střechu'), dy: -6, c: '#5B6470' });
      var sv = calcSewer();
      if (p.kind !== 'flat') {
        var bb = VP.bbox(VP.onLevel(S.heat.rooms, lvls[0])) || { x0: st.x, y0: st.y, x1: st.x, y1: st.y };
        var dists = [[st.x - bb.x0, { x: bb.x0 - 1, y: st.y }], [bb.x1 - st.x, { x: bb.x1 + 1, y: st.y }], [st.y - bb.y0, { x: st.x, y: bb.y0 - 1 }], [bb.y1 - st.y, { x: st.x, y: bb.y1 + 1 }]].sort(function (a, b) { return a[0] - b[0]; });
        var ex = dists[0][1];
        lines.push({ pts: [{ x: st.x, y: st.y, z: zs0 }, { x: ex.x, y: ex.y, z: zs0 - 0.1 }], c: '#5B6470', w: 4.5, label: 'KG ' + (sv.svod || 125) + ' · ' + (sv.slope || 2) + ' %', li: 0 });
        marks.push({ x: ex.x, y: ex.y, z: zs0 - 0.1, text: L('до шахти / каналізації', 'do revizní šachty'), dy: 14, c: '#5B6470' });
      }
      RT.sewer.forEach(function (x) {
        var zz = z(x.L) + 0.15, drop = x.len * (x.wc ? 0.02 : 0.03);
        var pts = x.path.map(function (q, i) { var f = x.path.length > 1 ? i / (x.path.length - 1) : 0; return { x: q.x, y: q.y, z: zz - drop * f }; });
        lines.push({ pts: pts, c: '#5B6470', w: x.wc ? 3.4 : 2.6, label: 'HT ' + (x.dn >= 100 ? 110 : x.dn) + ' · ' + (x.wc ? 2 : 3) + ' %', li: 0 });
      });
    }
    return { lines: lines, marks: marks, floors: floors };
  }
  // pipe sizes per room after «Застосувати» (manifold lines)
  function waterRows() {
    var o = {};
    try {
      if (S.water.input !== 'manifold') return o;
      var M = waterMats();
      (calcWaterManifold().rows || []).forEach(function (x) {
        var r = S.heat.rooms.find(function (q) { return q.name === x.l.name; });
        if (!r) return;
        var cur = o[r.id] = o[r.id] || { c: '', h: '' };
        if (x.c) cur.c = 'PPR ' + dShort(M.cold, x.c);
        if (x.h) cur.h = dShort(M.hot, x.h);
      });
    } catch (e) {}
    return o;
  }
  function isoSvg(RT, cz, width, title, maxScale) {
    var d = isoData(RT, cz);
    return VP.drawIso({ width: width, cz: cz, lines: d.lines, marks: d.marks, floors: d.floors, title: title, maxScale: maxScale });
  }

  // ---- the whole step view ----
  function planWizHtml() {
    var p = P(), step = STEPS.some(function (s) { return s[0] === p.step; }) ? p.step : 'type';
    if (step !== 'type' && step !== 'rooms' && !geoRooms().length) step = 'rooms';
    var body = { type: stepType, rooms: stepRooms, open: stepOpen, heat: stepHeat, fx: stepFx, check: stepCheck }[step]();
    return stepsBar(step) + body;
  }

  // ---- dialogs ----
  var NAMES = ['Вітальня', 'Кухня', 'Кухня + вітальня', 'Спальня', 'Дитяча', 'Кабінет', 'Ванна', 'Туалет', 'Ванна з туалетом', 'Коридор', 'Передпокій', 'Хол', 'Технічна', 'Комора', 'Гардероб', 'Пральня', 'Гараж', 'Сходи'];
  // an unheated space: its usual temperature at −12 °C outside (ČSN 06 0210)
  function nhT(name) {
    var n = String(name || '').toLowerCase();
    if (/гараж|сарай|garáž|kůln/.test(n)) return Math.round(tOut() + 9);
    if (/сход|під’їзд|під'їзд|schod/.test(n)) return 3;
    if (/підвал|льох|sklep|suterén/.test(n)) return 5;
    if (/горищ|půd/.test(n)) return Math.round(tOut() + 9);
    if (/комор|гардероб|spíž|šatn/.test(n)) return 15;
    return 10;
  }
  function tFor(name) {
    var n = String(name || '').toLowerCase();
    if (/ванн|душ|koupel|sprch/.test(n)) return 24;
    if (/коридор|передпок|хол|комор|гардероб|технічн|котельн|chodba|předsíň|hala|komor|spíž|šatna|technick|kotel/.test(n)) return 15;
    if (/сход|schod/.test(n)) return 10;              // vytápěné schodiště (ČSN EN 12831-1, národní příloha)
    if (/гараж|сарай|garáž|kůln/.test(n)) return 5;
    return 20;
  }
  function laserBtn() { return '<button type="button" class="btn sm" data-act="pLaser">' + icon('link', 16) + (LAS ? 'Далекомір: ' + esc(LAS.name) : 'Далекомір Bluetooth') + '</button>'; }
  function geoDlg(r, near) {
    var isNew = !r, l = curLvl(), gs = r ? VP.rects(r) : [{ w: '', l: '' }];
    var anchor = near ? S.heat.rooms.find(function (x) { return x.id === near; }) : selRoom();
    var lv = levels();
    VI.openDlg('<form><h2>' + (isNew ? 'Нова кімната' : esc(r.name)) + '</h2>' +
      '<label class="f">Назва<input name="name" value="' + esc(r ? r.name : '') + '" list="pNames" required maxlength="40" placeholder="напр. Спальня"></label><datalist id="pNames">' + NAMES.map(function (n) { return '<option value="' + n + '">'; }).join('') + '</datalist>' +
      gs.map(function (g, i) {
        return (gs.length > 1 ? '<span class="small muted" style="font-weight:800">Частина ' + (i + 1) + '</span>' : '') +
          '<div class="grid2">' + fld('Ширина (←→), м', 'w' + i, g.w === '' ? '' : String(g.w).replace('.', ','), 'text', 'inputmode="decimal" data-laser="1"' + (i === 0 ? ' required' : '') + ' placeholder="напр. 4,20"') +
          fld('Довжина (↑↓), м', 'l' + i, g.l === '' ? '' : String(g.l).replace('.', ','), 'text', 'inputmode="decimal" data-laser="1"' + (i === 0 ? ' required' : '') + ' placeholder="напр. 3,60"') + '</div>';
      }).join('') +
      laserBtn() +
      (isNew ? '<label class="f">Де поставити<select name="where">' + (anchor ? [['r', 'Праворуч від «' + anchor.name + '»'], ['b', 'Під «' + anchor.name + '»'], ['l', 'Ліворуч від «' + anchor.name + '»'], ['t', 'Над «' + anchor.name + '»']] : []).concat([['', 'Поруч з іншими (автоматично)']]).map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' : '') +
      '<div class="grid2">' + fld('Температура, °C', 't', r ? num(r.t, 20) : '', 'number', 'inputmode="numeric" placeholder="за назвою"') +
      (lv.length > 1 ? '<label class="f">Поверх<select name="level">' + lv.map(function (x) { return '<option value="' + x + '"' + ((r ? rLevel(r) : l) === x ? ' selected' : '') + '>' + esc(levelShort(x)) + '</option>'; }).join('') + '</select></label>' : '<span></span>') + '</div>' +
      '<label class="check"><input type="checkbox" name="nh"' + (r && r.nh ? ' checked' : '') + '> Без опалення (гараж, сходи, комора)</label>' +
      '<span class="hint">Ширина — зліва направо на плані, довжина — згори вниз. Внутрішні розміри, як міряє рулетка. Температура без опалення: сходи 0–6 °C, підвал +5 °C, гараж −3 °C (ČSN 06 0210).</span>' +
      (!isNew ? '<details class="card" style="padding:12px"><summary style="font-weight:800;cursor:pointer">Точне місце й форма</summary>' +
        '<div class="grid2">' + fld('Відступ зліва, м', 'x', String(gs[0].x).replace('.', ','), 'text', 'inputmode="decimal"') + fld('Відступ згори, м', 'y', String(gs[0].y).replace('.', ','), 'text', 'inputmode="decimal"') + '</div>' +
        (gs.length < 2 ? '<label class="check"><input type="checkbox" name="lshape"> Г-подібна: додати другу частину (потім задати розмір)</label>' : '<label class="check"><input type="checkbox" name="lremove"> Прибрати другу частину</label>') + '</details>' +
        slFields(r, gs) : '') +
      VI.dlgButtons(isNew ? 'Додати' : 'Зберегти', isNew ? '' : '<button type="button" class="btn danger" data-act="roomDel" data-id="' + r.id + '">Видалити</button>') + '</form>', function (fd) {
      var name = String(fd.get('name') || '').trim() || 'Кімната';
      var w0 = num(fd.get('w0'), 0), l0 = num(fd.get('l0'), 0);
      if (!(w0 >= 0.5 && w0 <= 40 && l0 >= 0.5 && l0 <= 40)) throw new Error('Розміри — від 0,5 до 40 м');
      var nhNew = !!fd.get('nh') && !(r && r.nh);
      var t = String(fd.get('t')).trim() === '' || (nhNew && num(fd.get('t'), 20) >= 18) ? (fd.get('nh') ? nhT(name) : tFor(name)) : num(fd.get('t'), 20);
      var lev = lv.length > 1 ? num(fd.get('level'), l) : l;
      if (isNew) {
        var where = fd.get('where') || '', pos = VP.placeNext(S.heat.rooms, lev, w0, l0, where ? anchor : null, where || null);
        r = { id: uid(), name: name, h: 2.6, t: t, rads: 1, level: lev, fx: {}, floor: false, ext: {}, op: [], g: [{ x: pos.x, y: pos.y, w: r2(w0), l: r2(l0) }] };
        S.heat.rooms.push(r);
      } else {
        r.name = name; r.t = t;
        var g = r.g;
        g[0].w = r2(w0); g[0].l = r2(l0);
        var nx = num(fd.get('x'), g[0].x), ny = num(fd.get('y'), g[0].y), dx = nx - g[0].x, dy = ny - g[0].y;
        if (dx || dy) g.forEach(function (q) { q.x = r2(q.x + dx); q.y = r2(q.y + dy); });
        if (g[1]) { var w1 = num(fd.get('w1'), g[1].w), l1 = num(fd.get('l1'), g[1].l); if (w1 >= 0.3 && l1 >= 0.3) { g[1].w = r2(w1); g[1].l = r2(l1); } }
        if (fd.get('lshape') && !g[1]) g.push({ x: r2(g[0].x), y: r2(g[0].y + g[0].l), w: r2(Math.max(1, g[0].w / 2)), l: 1.5 });
        if (fd.get('lremove') && g[1]) { g.splice(1); r.op = (r.op || []).filter(function (o) { return String(o.k).charAt(0) === '0'; }); Object.keys(r.ext || {}).forEach(function (k) { if (k.charAt(0) !== '0') delete r.ext[k]; }); }
        r.level = lev;
        fitOps(r);
        slRead(r, fd, gs);
      }
      r.nh = !!fd.get('nh');
      syncArea(r); SEL = r.id; P().lvl = lev; VAR_RES = null;
      save(); draw();
    });
  }
  // mansard: the knee wall (nadezdívka, колінна стіна), the slope of the roof and which walls are under the slope
  function slFields(r, gs) {
    var sl = r.sl || {}, on = sl.s || [], SW = { t: 'верхня', r: 'права', b: 'нижня', l: 'ліва' };
    return '<details class="card" style="padding:12px"' + (on.length ? ' open' : '') + '><summary style="font-weight:800;cursor:pointer">Мансарда: скоси стелі</summary>' +
      '<span class="hint">Позначте стіни, над якими стеля йде скосом. Під скосом залишається лише колінна стіна; скіс рахується як дах, об’єм кімнати менший.</span>' +
      gs.map(function (g, i) {
        return '<div class="sl-sides">' + (gs.length > 1 ? '<span class="small muted" style="width:100%">Частина ' + (i + 1) + '</span>' : '') + ['t', 'r', 'b', 'l'].map(function (sd) {
          return '<label class="check"><input type="checkbox" name="sl_' + i + sd + '"' + (on.indexOf(i + sd) >= 0 ? ' checked' : '') + '> ' + SW[sd] + '</label>';
        }).join('') + '</div>';
      }).join('') +
      '<div class="grid2">' + fld('Колінна стіна (до скосу), м', 'slk', String(num(sl.k, 1.2)).replace('.', ','), 'text', 'inputmode="decimal" data-laser="1"') + fld('Нахил даху, °', 'sla', num(sl.a, 45), 'number', 'min="10" max="75" inputmode="numeric"') + '</div>' +
      '<span class="hint">Світла висота кімнати (у «Опалення, прилади») — висота пласкої частини стелі.</span></details>';
  }
  function slRead(r, fd, gs) {
    var s = [];
    gs.forEach(function (g, i) { ['t', 'r', 'b', 'l'].forEach(function (sd) { if (fd.get('sl_' + i + sd)) s.push(i + sd); }); });
    if (!s.length) { delete r.sl; return; }
    r.sl = { k: Math.max(0, Math.min(num(r.h, 2.6), num(fd.get('slk'), 1.2))), a: Math.max(10, Math.min(75, num(fd.get('sla'), 45))), s: s };
  }
  // openings must stay on their walls after a resize
  function fitOps(r) {
    var gs = VP.rects(r);
    r.op = (r.op || []).filter(function (o) {
      var g = gs[Number(String(o.k).charAt(0))];
      if (!g) return false;
      var sd = VP.side(g, String(o.k).charAt(1)), len = sd.b - sd.a;
      o.w = r2(Math.min(num(o.w, 1), len));
      o.pos = r2(Math.max(0, Math.min(num(o.pos, 0), len - o.w)));
      return o.w > 0.2;
    });
  }
  var SIDE_UA = { t: 'верхня', r: 'права', b: 'нижня', l: 'ліва' };
  function opDlg(r, op) {
    var g = VP.rects(r)[Number(String(op.k).charAt(0))], sd = VP.side(g, String(op.k).charAt(1)), len = r2(sd.b - sd.a);
    var cls = (r.ext && r.ext[op.k]) || 'out', oth = VP.opOther(r, op, S.heat.rooms), t0 = op.t || 'win';
    var inner = !!oth && t0 === 'door';   // a door between rooms: stored in the room it opens into
    VI.openDlg('<form><h2>' + (inner ? 'Двері між кімнатами' : esc(OPT[t0]) + ' · ' + esc(r.name)) + '</h2>' +
      '<span class="small muted">' + (inner ? '«' + esc(r.name) + '» ↔ «' + esc(oth.room.name) + '» · стіна ' + d2(len) + ' м'
        : 'Стіна ' + SIDE_UA[String(op.k).charAt(1)] + ', ' + d2(len) + ' м · за нею: ' + (oth ? 'кімната «' + esc(oth.room.name) + '»' : esc((VP.EXT[cls] || VP.EXT.out).ua.toLowerCase()))) + '</span>' +
      (inner ? '<input type="hidden" name="t" value="door"><label class="f">Відчиняються в<select name="into"><option value="">«' + esc(r.name) + '»</option><option value="1">«' + esc(oth.room.name) + '»</option></select></label>'
        : '<label class="f">Що це<select name="t">' + Object.keys(OPT).map(function (k) { return '<option value="' + k + '"' + (t0 === k ? ' selected' : '') + '>' + OPT[k] + '</option>'; }).join('') + '</select></label>') +
      '<div class="grid3">' + fld('Ширина, м', 'w', String(op.w).replace('.', ','), 'text', 'inputmode="decimal" data-laser="1" required') + fld('Висота, м', 'h', String(op.h).replace('.', ','), 'text', 'inputmode="decimal" data-laser="1" required') + fld('Від кута, м', 'pos', String(op.pos).replace('.', ','), 'text', 'inputmode="decimal" data-laser="1"') + '</div>' +
      laserBtn() +
      (t0 === 'door' || t0 === 'bdoor' ? '<label class="li"><input type="checkbox" name="hr"' + (op.hr ? ' checked' : '') + ' style="width:22px;height:22px"><span class="grow">Петлі з другого боку</span></label>' : '') +
      '<span class="hint">«Від кута» — від ' + (sd.o === 'h' ? 'лівого' : 'верхнього') + ' кута кімнати до краю отвору. ' +
        (inner ? 'Ширина — як у дверей: 60, 70, 80 чи 90 см. Двері між кімнатами йдуть у тепловтрати обох кімнат, у розстановку радіаторів і в шви стяжки теплої підлоги.' : 'Розмір — світлий отвір у стіні (як вікно в каталозі).') + '</span>' +
      VI.dlgButtons('Зберегти', '<button type="button" class="btn danger" data-act="pOpDel" data-id="' + r.id + '" data-op="' + op.id + '">Видалити</button>') + '</form>', function (fd) {
      var w = num(fd.get('w'), op.w), h = num(fd.get('h'), op.h), pos = num(fd.get('pos'), op.pos);
      if (!(w >= 0.3 && w <= len + 0.01 && h >= 0.3 && h <= 4)) throw new Error('Ширина — від 0,3 до ' + d2(len) + ' м, висота — від 0,3 до 4 м');
      op.t = fd.get('t') || t0; op.w = r2(w); op.h = r2(h); op.pos = r2(Math.max(0, Math.min(pos, len - w)));
      if ((op.t === 'door' || op.t === 'bdoor') && fd.get('hr')) op.hr = true; else delete op.hr;
      if (inner && fd.get('into')) {
        // opens into the other room: the door moves there, on the same place of the wall (the hinge stays on its jamb)
        var len2 = oth.sd.b - oth.sd.a;
        op.k = oth.key; op.w = r2(Math.min(op.w, len2)); op.pos = r2(Math.max(0, Math.min(oth.side.a + op.pos - oth.sd.a, len2 - op.w)));
        r.op = (r.op || []).filter(function (o) { return o !== op; });
        oth.room.op = oth.room.op || [];
        oth.room.op.push(op);
      }
      save(); draw();
    });
  }
  function wallDlg(r, key) {
    var cur = (r.ext && r.ext[key]) || 'out', p = P();
    var order = p.kind === 'flat' ? ['out', 'nb', 'stair', 'nb15', 'garage', 'none'] : ['out', 'garage', 'gnd', 'stair', 'nb', 'none'];
    VI.openDlg('<form><h2>Що за стіною</h2><span class="small muted">' + esc(r.name) + ' · стіна ' + SIDE_UA[key.charAt(1)] + '</span><div class="list">' +
      order.map(function (k) { return '<label class="li"><input type="radio" name="c" value="' + k + '"' + (k === cur ? ' checked' : '') + ' style="width:22px;height:22px"><span class="grow">' + esc(VP.EXT[k].ua) + '</span></label>'; }).join('') + '</div>' +
      '<span class="hint">Сусіди — 20 °C, тепло йде лише з теплішої кімнати (ванна 24 °C). Під’їзд без опалення: 0 °C на 1-му поверсі, +3 °C на 2–4-му, +6 °C вище (ČSN 06 0210).</span>' +
      VI.dlgButtons('Зберегти') + '</form>', function (fd) {
      r.ext = r.ext || {};
      var c = fd.get('c');
      if (c === 'out') delete r.ext[key]; else r.ext[key] = c;
      save(); draw();
    });
  }
  function fxDlg(r) {
    VI.openDlg('<form><h2>Прилади · ' + esc(r.name) + '</h2><div class="list">' +
      FX.map(function (f) { return '<label class="li"><span class="grow">' + esc(f.ua) + '</span><input type="number" min="0" max="9" step="1" name="rfx_' + f.k + '" value="' + (num((r.fx || {})[f.k], 0) || '') + '" placeholder="0" style="width:76px;min-height:40px"></label>'; }).join('') + '</div>' +
      '<span class="hint">Позначка приладів стоїть там, де ви торкнулися: від неї міряються труби води й каналізації.</span>' +
      VI.dlgButtons('Зберегти') + '</form>', function (fd) {
      r.fx = {};
      FX.forEach(function (f) { var n = num(fd.get('rfx_' + f.k), 0); if (n > 0) r.fx[f.k] = Math.min(9, Math.round(n)); });
      VAR_RES = null; save(); draw();
    });
  }

  // ---- templates and helpers ----
  function applyTpl(k) {
    var t = VP.TEMPLATES.find(function (x) { return x.k === k; });
    if (!t) return;
    function go() {
      var p = P();
      S.heat.rooms = t.rooms(); S.heat.sections = [];
      p.kind = t.kind; p.wiz = true; p.view = ''; p.floors = t.floors || 1; p.basement = false; p.h = 2.9; p.lvl = 0; p.step = 'rooms';
      if (t.flat) p.flat = JSON.parse(JSON.stringify(t.flat));
      if (t.roof) p.roof = t.roof;
      p.heatSrc = t.heat || 'own';
      p.srcAt = JSON.parse(JSON.stringify(t.src)); p.wAt = JSON.parse(JSON.stringify(t.wAt)); p.sAt = JSON.parse(JSON.stringify(t.sAt)); p.src = num(t.src.l, 0);
      SEL = null; VAR_RES = null;
      save(); draw();
      VI.toast('Шаблон «' + t.ua + '» — тепер змініть розміри на свої');
    }
    if (S.heat.rooms.length) VI.confirmDlg('Замінити кімнати (' + S.heat.rooms.length + ') шаблоном «' + t.ua + '»?', 'Замінити', go);
    else go();
  }
  function copyLevel(from, to) {
    VP.onLevel(S.heat.rooms, from).forEach(function (r) {
      var c = JSON.parse(JSON.stringify(r));
      c.id = uid(); c.level = to; c.fx = {}; c.wet = null;
      // a door between rooms stays a door; an entrance or balcony door upstairs is a window
      (c.op || []).forEach(function (o, i) { var src = r.op[i]; o.id = uid(); if ((o.t === 'door' || o.t === 'bdoor') && !(o.t === 'door' && src && VP.opOther(r, src, S.heat.rooms))) o.t = 'win'; });
      S.heat.rooms.push(c);
    });
  }
  function autoWindows() {
    var n = 0, l = curLvl();
    VP.onLevel(S.heat.rooms, l).forEach(function (r) {
      if (r.nh || VP.opsOf(r).some(function (o) { return (o.t || 'win') !== 'door'; })) return;
      var ps = VP.pieces(r, S.heat.rooms).filter(function (q) { return q.kind === 'free' && ((r.ext && r.ext[q.key]) || 'out') === 'out' && q.len >= 1.4; }).sort(function (a, b) { return b.len - a.len; });
      if (!ps.length) return;
      var q = ps[0], small = /ванн|туалет|коридор|передпок|комор|гардероб|технічн|koupel|wc|záchod|chodb|předsí|komor|šatn|technick/i.test(r.name), w = small ? 0.6 : Math.min(1.5, q.len - 0.6), h = small ? 0.9 : 1.5;
      r.op = r.op || [];
      r.op.push({ id: uid(), k: q.key, pos: r2((q.a + q.b) / 2 - w / 2 - q.sa), w: r2(w), h: h, t: 'win' });
      n++;
    });
    return n;
  }
  // the wall nearest to a tap, outer or between rooms (the walls of the room the finger is in first)
  function nearestWall(m, l) {
    var best = null;
    VP.onLevel(S.heat.rooms, l).forEach(function (r) {
      VP.pieces(r, S.heat.rooms).forEach(function (q) {
        if (q.kind === 'self') return;
        var t = Math.max(q.a, Math.min(q.b, q.o === 'h' ? m.x : m.y)), d = q.o === 'h' ? Math.hypot(m.x - t, m.y - q.c) : Math.hypot(m.x - q.c, m.y - t);
        var inside = VP.inRoom(r, m);
        if (d < (inside ? 0.8 : 0.5) && (!best || d < best.d - 0.01 || (inside && !best.inside && d < best.d + 0.3))) best = { r: r, q: q, t: t, d: d, inside: inside };
      });
    });
    return best;
  }
  function opAt(m, l) {
    var hit = null;
    VP.onLevel(S.heat.rooms, l).forEach(function (r) {
      VP.opsOf(r).forEach(function (o) {
        var g = VP.rects(r)[Number(String(o.k).charAt(0))];
        if (!g) return;
        var sd = VP.side(g, String(o.k).charAt(1)), a = sd.a + num(o.pos, 0), b = a + num(o.w, 0);
        var along = sd.o === 'h' ? m.x : m.y, across = Math.abs((sd.o === 'h' ? m.y : m.x) - sd.c);
        if (along >= a - 0.15 && along <= b + 0.15 && across < 0.45) hit = { r: r, o: o };
      });
    });
    return hit;
  }

  // ---- touch / mouse on the plan ----
  function svgPt(svg, e) {
    var k = (svg.getAttribute('data-k') || '1,0,0').split(',').map(Number), rc = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    var ratio = vb && vb.width ? vb.width / rc.width : 1, px = (e.clientX - rc.left) * ratio, py = (e.clientY - rc.top) * ratio;
    return { x: (px - k[1]) / k[0], y: (py - k[2]) / k[0], px: px, py: py, ratio: ratio, s: k[0] };
  }
  function tip(svg, text, m) {
    var t = svg.querySelector('#pvTip');
    if (!t) { t = document.createElementNS('http://www.w3.org/2000/svg', 'text'); t.id = 'pvTip'; t.setAttribute('font-size', '12'); t.setAttribute('font-weight', '800'); t.setAttribute('fill', '#9A3412'); t.setAttribute('stroke', '#fff'); t.setAttribute('stroke-width', '4'); t.setAttribute('paint-order', 'stroke'); t.setAttribute('pointer-events', 'none'); svg.appendChild(t); }
    t.textContent = text; t.setAttribute('x', Math.max(8, m.px - 30)); t.setAttribute('y', Math.max(14, m.py - 18));
  }
  document.addEventListener('pointerdown', function (e) {
    var svg = e.target.closest && e.target.closest('#planCv[data-edit] svg');
    if (!svg || !onCalc() || e.button > 0) return;
    var cv = svg.parentNode, mode = cv.dataset.mode, m = svgPt(svg, e);
    var hEl = e.target.closest('[data-h]'), rEl = e.target.closest('[data-room]'), qEl = (mode === 'heat' || mode === 'fx') && e.target.closest('[data-eq]');
    DRAG = { svg: svg, mode: mode, m0: m, cx: e.clientX, cy: e.clientY, moved: false, h: hEl ? Number(hEl.dataset.h) : null, room: rEl ? rEl.dataset.room : null, id: e.pointerId };
    // a device on the plan: dragged to its new place, a tap opens it
    if (qEl) { DRAG.eq = qEl.dataset.eq; var q0 = radById(DRAG.eq) || eqById(DRAG.eq); DRAG.e0 = q0 ? { x: num(q0.x, 0), y: num(q0.y, 0) } : { x: m.x, y: m.y }; }
    if (mode === 'rooms' || DRAG.eq) {
      if (DRAG.h != null) DRAG.room = SEL;
      try { svg.setPointerCapture(e.pointerId); } catch (x) {}
      e.preventDefault();
    }
  });
  document.addEventListener('pointermove', function (e) {
    if (!DRAG || DRAG.id !== e.pointerId) return;
    var d = Math.hypot(e.clientX - DRAG.cx, e.clientY - DRAG.cy);
    if (!DRAG.moved && d < 6) return;
    DRAG.moved = true;
    if (DRAG.eq) {
      var mq = svgPt(DRAG.svg, e), sq = DRAG.m0.s, gq = DRAG.svg.querySelector('[data-eq="' + DRAG.eq + '"]');
      var to = { x: Math.round((DRAG.e0.x + mq.x - DRAG.m0.x) * 20) / 20, y: Math.round((DRAG.e0.y + mq.y - DRAG.m0.y) * 20) / 20 };
      if (gq) gq.setAttribute('transform', 'translate(' + r2((to.x - DRAG.e0.x) * sq) + ' ' + r2((to.y - DRAG.e0.y) * sq) + ')');
      DRAG.to = to;
      var rd = radById(DRAG.eq);
      if (rd) {
        // a heater goes to the nearest wall of its room: a dot shows where
        var sn = VP.radSnap(rd.r, S.heat.rooms, to), k = (DRAG.svg.getAttribute('data-k') || '1,0,0').split(',').map(Number), dot = DRAG.svg.querySelector('#pvSnap');
        if (sn) {
          if (!dot) { dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.id = 'pvSnap'; dot.setAttribute('r', '6'); dot.setAttribute('fill', '#C2410C'); dot.setAttribute('stroke', '#fff'); dot.setAttribute('stroke-width', '2'); DRAG.svg.appendChild(dot); }
          dot.setAttribute('cx', k[1] + sn.x * k[0]); dot.setAttribute('cy', k[2] + sn.y * k[0]);
          tip(DRAG.svg, sn.win ? 'під вікном' : 'біля стіни ' + d2(sn.wall) + ' м', mq);
        }
        return;
      }
      tip(DRAG.svg, roomAt({ x: to.x, y: to.y, l: curLvl() }), mq);
      return;
    }
    if (DRAG.mode !== 'rooms') return;
    var m = svgPt(DRAG.svg, e), s = DRAG.m0.s, r = DRAG.room && S.heat.rooms.find(function (x) { return x.id === DRAG.room; });
    if (DRAG.h != null && r) {
      var sz = VP.snapSize(r, S.heat.rooms, DRAG.h, m.x, m.y), g = VP.rects(r)[DRAG.h], el = DRAG.svg.querySelector('[data-room="' + r.id + '"] [data-ri="' + DRAG.h + '"]');
      if (sz && el) { el.setAttribute('width', sz.w * s); el.setAttribute('height', sz.l * s); el.setAttribute('fill', '#FFF4EC'); }
      DRAG.size = sz;
      if (sz) tip(DRAG.svg, d2(sz.w) + ' × ' + d2(sz.l) + ' м = ' + d1(sz.w * sz.l) + ' м²', m);
      return g;
    }
    if (r) {
      var mv = VP.snapMove(r, S.heat.rooms, m.x - DRAG.m0.x, m.y - DRAG.m0.y), gEl = DRAG.svg.querySelector('[data-room="' + r.id + '"]');
      if (gEl) gEl.setAttribute('transform', 'translate(' + mv.dx * s + ' ' + mv.dy * s + ')');
      DRAG.mv = mv;
      tip(DRAG.svg, (mv.sx || mv.sy ? 'прилипла · ' : '') + d2(VP.rects(r)[0].x + mv.dx) + '; ' + d2(VP.rects(r)[0].y + mv.dy) + ' м', m);
      return;
    }
    // drawing a new room on an empty place
    var x0 = Math.min(DRAG.m0.x, m.x), y0 = Math.min(DRAG.m0.y, m.y), w = Math.abs(m.x - DRAG.m0.x), l = Math.abs(m.y - DRAG.m0.y);
    var rc = DRAG.svg.querySelector('#pvNew');
    if (!rc) { rc = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); rc.id = 'pvNew'; rc.setAttribute('fill', 'rgba(194,65,12,.12)'); rc.setAttribute('stroke', '#C2410C'); rc.setAttribute('stroke-width', '2'); rc.setAttribute('stroke-dasharray', '6 4'); DRAG.svg.appendChild(rc); }
    var k = (DRAG.svg.getAttribute('data-k') || '1,0,0').split(',').map(Number);
    rc.setAttribute('x', k[1] + x0 * s); rc.setAttribute('y', k[2] + y0 * s); rc.setAttribute('width', w * s); rc.setAttribute('height', l * s);
    DRAG.rect = { x: Math.round(x0 * 20) / 20, y: Math.round(y0 * 20) / 20, w: Math.round(w * 20) / 20, l: Math.round(l * 20) / 20 };
    tip(DRAG.svg, d2(DRAG.rect.w) + ' × ' + d2(DRAG.rect.l) + ' м', m);
  });
  // the click a browser sends after a tap on the plan lands where the finger was — by then on the dialog the tap opened
  // (a button of it); it belongs to the tap, so it is swallowed
  var TAP_AT = 0;
  document.addEventListener('click', function (e) {
    var hit = TAP_AT && Date.now() - TAP_AT < 700 && e.target && e.target.closest && e.target.closest('#dlg');
    TAP_AT = 0;
    if (hit) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('pointerdown', function () { TAP_AT = 0; }, true);   // a new touch is not that click
  function endDrag(e) {
    if (!DRAG || DRAG.id !== e.pointerId) return;
    var D = DRAG; DRAG = null;
    if (!D.moved && e.type === 'pointerup') TAP_AT = Date.now();
    var p = P(), l = curLvl(), m = D.m0;
    if (e.type === 'pointercancel') { draw(); return; }
    if (D.mode === 'rooms') {
      var r = D.room && S.heat.rooms.find(function (x) { return x.id === D.room; });
      if (!D.moved) { SEL = D.room || null; draw(); return; }
      if (D.h != null && r && D.size) { var g = r.g[D.h]; g.w = D.size.w; g.l = D.size.l; fitOps(r); syncArea(r); }
      else if (r && D.mv) { r.g.forEach(function (q) { q.x = r2(q.x + D.mv.dx); q.y = r2(q.y + D.mv.dy); }); shiftPts(r, D.mv.dx, D.mv.dy); SEL = r.id; }
      else if (!r && D.rect && D.rect.w >= 0.8 && D.rect.l >= 0.8) {
        var nr = { id: uid(), name: RN('Кімната ' + (VP.onLevel(S.heat.rooms, l).length + 1)), h: 2.6, t: 20, rads: 1, level: l, fx: {}, floor: false, ext: {}, op: [], g: [{ x: r2(D.rect.x), y: r2(D.rect.y), w: r2(D.rect.w), l: r2(D.rect.l) }] };
        syncArea(nr); S.heat.rooms.push(nr); SEL = nr.id; VAR_RES = null; save(); draw(); geoDlg(nr); return;
      }
      VAR_RES = null; save(); draw();
      return;
    }
    var rd = D.eq ? radById(D.eq) : null;
    if (rd) {
      if (!D.moved) return radDlg(rd.r, rd.i);
      if (D.to) {
        var sn = VP.radSnap(rd.r, S.heat.rooms, D.to), n = Math.max(1, num(rd.r.rads, 1));
        if (sn) {
          var at0 = (Array.isArray(rd.r.radAt) ? rd.r.radAt : []).slice(0, n);
          while (at0.length <= rd.i) at0.push(null);
          at0[rd.i] = { x: sn.x, y: sn.y };
          rd.r.radAt = at0; VAR_RES = null; save();
          var pl = radPlaces(rd.r)[rd.i], other = geoRooms().find(function (x) { return x !== rd.r && rLevel(x) === l && VP.inRoom(x, D.to); });
          VI.toast(other ? 'Радіатор належить кімнаті «' + rd.r.name + '» — поставлено біля її найближчої стіни' : pl && !pl.fits ? 'Радіатор ' + Math.round(pl.want * 1000) + ' мм тут не вміщається: вільно ' + d2(pl.free) + ' м стіни' : 'Радіатор ' + (sn.win ? 'під вікном' : 'біля стіни') + ' · торкніться — розмір і тип');
        }
      }
      draw();
      return;
    }
    if (D.eq) {
      if (!D.moved) return eqDlg(D.eq);
      if (D.to) { moveEq(D.eq, { x: D.to.x, y: D.to.y, l: l }); VAR_RES = null; save(); VI.toast(eqName(eqById(D.eq) ? eqById(D.eq).k : D.eq) + ' — ' + roomAt({ x: D.to.x, y: D.to.y, l: l })); }
      draw();
      return;
    }
    if (D.moved) return;
    if (D.mode === 'open') {
      var hit = opAt(m, l);
      if (hit) return opDlg(hit.r, hit.o);
      // the nearest wall of any kind: a wall between rooms takes only a door
      var t = ['win', 'bdoor', 'door'].indexOf(p.tool) >= 0 ? p.tool : 'win', wl = nearestWall(m, l);
      if (!wl) return VI.toast('Торкніться ближче до стіни');
      if (wl.q.kind === 'room' && t !== 'door') return VI.toast(p.tool === 'wall' ? 'Це стіна між «' + wl.r.name + '» і «' + wl.q.room.name + '» — її враховано за температурами кімнат' : 'Вікно й балконні двері — лише на зовнішній стіні. Між кімнатами — інструмент «Двері»');
      if (p.tool === 'wall') return wallDlg(wl.r, wl.q.key);
      var sz = OPS[t].slice(), other = wl.q.kind === 'room' ? wl.q.room : null;
      if (t === 'win' && /ванн|туалет|комор|технічн|koupel|wc|záchod|komor|technick/i.test(wl.r.name)) sz = [0.6, 0.9];
      // a door between rooms: 80 × 197 cm, into a bathroom 70, into a toilet or a pantry 60 (the usual Czech door sizes)
      if (other) { var nm = wl.r.name + ' ' + other.name; sz = [/ванн|koupel|душ|sprch/i.test(nm) ? 0.7 : /туалет|\bwc\b|záchod|комор|spíž|гардероб|šatn/i.test(nm) ? 0.6 : 0.8, 1.97]; }
      var w = Math.min(sz[0], wl.q.len), pos = Math.max(wl.q.a, Math.min(wl.q.b - w, wl.t - w / 2)) - wl.q.sa;
      wl.r.op = wl.r.op || [];
      wl.r.op.push({ id: uid(), k: wl.q.key, pos: r2(pos), w: r2(w), h: sz[1], t: t });
      save(); draw();
      VI.toast(other ? 'Двері ' + d2(w) + ' × ' + d2(sz[1]) + ' м між «' + wl.r.name + '» і «' + other.name + '», відчиняються в «' + wl.r.name + '» · торкніться, щоб змінити' : OPT[t] + ' ' + d2(w) + ' × ' + d2(sz[1]) + ' м · торкніться, щоб змінити');
      return;
    }
    var pt = { x: r2(m.x), y: r2(m.y), l: l }, room = geoRooms().find(function (x) { return rLevel(x) === l && VP.inRoom(x, pt); });
    // a device from the palette goes where the finger is; one that stands once (per storey) moves there
    function put(k) {
      placeEq(k, pt);
      VAR_RES = null; save(); draw();
      VI.toast(eqName(k) + ' — ' + (room ? room.name : 'поза кімнатами') + (k === 'stack' ? ' (на всіх поверхах)' : '') + ' · тягніть, щоб посунути');
    }
    if (D.mode === 'heat') {
      if (p.htool === 'eq' && !central()) return put(eqKey(EQ_HEAT, p.eqk, 'mfh'));
      if (!room) return VI.toast('Торкніться всередині кімнати');
      return heatDlg(room);
    }
    if (D.mode === 'fx') {
      if (p.tool === 'eq') return put(eqKey(EQ_WATER, p.weqk, 'wat'));
      if (!room) return VI.toast('Торкніться всередині кімнати');
      room.wet = { x: pt.x, y: pt.y }; save(); draw(); return fxDlg(room);
    }
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  // ---- laser distance meter: the next measurement goes into the focused (or first empty) size field ----
  function laserValue(mm) {
    var f = document.activeElement && document.activeElement.matches && document.activeElement.matches('[data-laser]') ? document.activeElement : null;
    var all = Array.prototype.slice.call(VI.dlg.querySelectorAll('[data-laser]'));
    if (!f) f = all.find(function (x) { return !String(x.value).trim(); }) || null;
    if (!f) { VI.toast('Далекомір: ' + d2(mm) + ' м — відкрийте розміри кімнати'); return; }
    f.value = String(Math.round(mm * 100) / 100).replace('.', ',');
    f.dispatchEvent(new Event('input', { bubbles: true }));
    var nx = all[all.indexOf(f) + 1];
    if (nx) nx.focus();
    VI.toast('Записано ' + d2(mm) + ' м');
  }
  function laserConnect(el) {
    if (LAS) { LAS.stop(); LAS = null; if (el) el.textContent = 'Далекомір Bluetooth'; VI.toast('Далекомір від’єднано'); return; }
    return VP.laserConnect(laserValue).then(function (c) {
      LAS = c;
      if (el) el.textContent = 'Далекомір: ' + c.name;
      VI.toast(c.name + ' під’єднано — міряйте, значення впишеться саме');
    });
  }

  function planWizActs() {
    return Object.assign(underActs(), {
      pStep: function (el) {
        var p = P(); p.step = el.dataset.v;
        // the old tools of the fixtures step: the water inlet and the stack are devices of the palette now, the boiler is in «Опалення»
        if (p.step === 'fx') { if (p.tool === 'wat' || p.tool === 'stack') { p.weqk = p.tool; p.tool = 'eq'; } else if (p.tool !== 'eq') p.tool = 'wet'; if (p.layer !== 'sewer') p.layer = 'water'; }
        if (p.step === 'open' && ['win', 'bdoor', 'door', 'wall'].indexOf(p.tool) < 0) p.tool = 'win'; p.wiz = true; save(); draw(); window.scrollTo(0, 0); },
      pKind: function (el) { var p = P(); p.kind = el.dataset.v; if (p.kind === 'flat') { p.floors = 1; p.basement = false; } save(); draw(); },
      pTpl: function (el) { applyTpl(el.dataset.v); },
      pNew: function () { var p = P(); p.wiz = true; p.view = ''; p.step = 'rooms'; save(); draw(); geoDlg(null); },
      pList: function () { var p = P(); p.view = 'list'; save(); draw(); },
      pWiz: function () { var p = P(); p.view = ''; p.wiz = true; var loose = S.heat.rooms.filter(function (x) { return !isGeo(x); }); if (loose.length) { VP.autoLayout(loose, S.heat.rooms, 0); loose.forEach(function (r) { r.level = rLevel(r); syncArea(r); }); } p.step = loose.length ? 'rooms' : 'type'; save(); draw(); },
      pUreset: function () { P().U = JSON.parse(JSON.stringify(U_PRESET[S.heat.build] || U_PRESET.new)); save(); draw(); VI.toast('U підставлено для «' + (BUILD.find(function (b) { return b.k === S.heat.build; }) || BUILD[1]).ua + '»'); },
      pLvl: function (el) { P().lvl = Number(el.dataset.v); SEL = null; save(); draw(); },
      pTool: function (el) { P().tool = el.dataset.v; save(); draw(); },
      pHTool: function (el) { P().htool = el.dataset.v; save(); draw(); },
      pEqK: function (el) { P().eqk = el.dataset.v; save(); draw(); },
      pWEqK: function (el) { var p = P(); p.weqk = el.dataset.v; p.layer = p.weqk === 'stack' ? 'sewer' : 'water'; save(); draw(); },
      radAuto: function (el) {
        var r = S.heat.rooms.find(function (x) { return x.id === el.dataset.id; }), i = Number(el.dataset.i);
        if (!r || !Array.isArray(r.radAt)) return;
        r.radAt[i] = null;
        if (!r.radAt.some(Boolean)) delete r.radAt;
        VI.dlg.close(); VAR_RES = null; save(); draw();
      },
      pHeatRoom: function (el) { var r = S.heat.rooms.find(function (x) { return x.id === el.dataset.id; }); if (r) heatDlg(r); },
      pEqDlg: function (el) { eqDlg(el.dataset.id); },
      pEqDel: function (el) { delEq(el.dataset.id); VI.dlg.close(); VAR_RES = null; save(); draw(); },
      pAutoEq: function () { var n = autoEq(); VAR_RES = null; save(); draw(); VI.toast(n ? 'Поставлено: ' + n + ' — посуньте, якщо треба' : 'Усе потрібне вже стоїть на плані'); },
      pDraw: function (el) { P().draw = el.dataset.v; save(); draw(); },
      pSel: function (el) { SEL = el.dataset.id; draw(); var cv = document.getElementById('planCv'); if (cv) cv.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
      pGoRoom: function (el) { var r = S.heat.rooms.find(function (x) { return x.id === el.dataset.id; }); if (!r) return; var p = P(); p.step = 'rooms'; p.lvl = rLevel(r); SEL = r.id; save(); draw(); window.scrollTo(0, 0); },
      pAdd: function (el) { geoDlg(null, el.dataset.near); },
      pGeo: function (el) { var r = S.heat.rooms.find(function (x) { return x.id === el.dataset.id; }); if (r) geoDlg(r); },
      pLay: function (el) { layDlg(el.dataset.v); },
      // take an insulation variant: the construction gets the extra layer (also in its composition, if it has one)
      pInsUse: function (el) {
        var p = P(), def = INS[el.dataset.v], d = num(el.dataset.d, 0);
        if (!def || !(d > 0)) return;
        var e = def.el, u0 = uPlan()[e], u1 = 1 / (1 / u0 + d / 100 / VP.MATK[def.m][3]);
        if (p.lay && p.lay[e] && p.lay[e].length) { p.lay[e] = p.lay[e].concat([{ m: def.m, d: d }]); var u = VP.uLayers(p.lay[e], e); if (u.U) u1 = u.U; }
        p.U[e] = Math.round(u1 * 1000) / 1000;
        VAR_RES = null; save(); draw();
        VI.toast(LAY_EL[e] + ': U ' + d2(u0) + ' → ' + d2(p.U[e]) + '. Повернути — у кроці «Тип».');
      },
      pLayDel: function (el) { var p = P(); if (p.lay) delete p.lay[el.dataset.v]; VI.dlg.close(); save(); draw(); },
      pDup: function (el) {
        var r = S.heat.rooms.find(function (x) { return x.id === el.dataset.id; });
        if (!r) return;
        var c = JSON.parse(JSON.stringify(r)), g = VP.rects(r)[0], pos = VP.placeNext(S.heat.rooms, rLevel(r), g.w, g.l, r, null), dx = pos.x - g.x, dy = pos.y - g.y;
        c.id = uid(); c.name = r.name.replace(/\s\d+$/, '') + ' ' + (S.heat.rooms.filter(function (x) { return x.name.indexOf(r.name.replace(/\s\d+$/, '')) === 0; }).length + 1);
        c.g.forEach(function (q) { q.x = r2(q.x + dx); q.y = r2(q.y + dy); }); c.wet = null; c.ext = {}; shiftPts(c, dx, dy);
        (c.op || []).forEach(function (o) { o.id = uid(); });
        S.heat.rooms.push(c); SEL = c.id; VAR_RES = null; save(); draw();
      },
      pNudge: function (el) {
        var r = selRoom(); if (!r) return;
        var v = el.dataset.v.split(',').map(Number);
        r.g.forEach(function (q) { q.x = r2(q.x + v[0] * 0.05); q.y = r2(q.y + v[1] * 0.05); });
        shiftPts(r, v[0] * 0.05, v[1] * 0.05);
        save(); draw();
      },
      pCopyLvl: function (el) { copyLevel(Number(el.dataset.v), curLvl()); save(); draw(); VI.toast('Кімнати скопійовано — змініть назви й розміри'); },
      pLayout: function () { var loose = S.heat.rooms.filter(function (x) { return !isGeo(x); }); VP.autoLayout(loose, S.heat.rooms, curLvl()); loose.forEach(function (r) { r.level = curLvl(); syncArea(r); }); save(); draw(); VI.toast('Кімнати стоять за площею — посуньте й задайте точні розміри'); },
      pAutoWin: function () { var n = autoWindows(); save(); draw(); VI.toast(n ? 'Додано вікон: ' + n + ' — уточніть розміри' : 'У всіх кімнат із зовнішньою стіною вікна вже є'); },
      pOpDel: function (el) { var r = S.heat.rooms.find(function (x) { return x.id === el.dataset.id; }); if (r) r.op = (r.op || []).filter(function (o) { return o.id !== el.dataset.op; }); VI.dlg.close(); save(); draw(); },
      pLaser: function (el) { return laserConnect(el); },
      pPhoto: function () { return photoDlg(); },
      pEst: function () { applyPlan(); save(); wholeDlg(PROJ.job_id || (curQ && curQ.get('job'))); }
    });
  }

  // ======================================================================
  // PHOTO OF A PAPER PLAN under the drawing: scale by 2 points, or straightened by 4 corners (homography, plan.js)
  // The picture stays in this device's IndexedDB and, once the calculation is saved, in R2 for the whole team.
  // ======================================================================
  var UNDER = {}, UNDER_BUSY = {};
  function idb() {
    return new Promise(function (ok, no) {
      if (!window.indexedDB) return no(new Error('IndexedDB недоступна'));
      var rq = indexedDB.open('vi-plan', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('under'); };
      rq.onsuccess = function () { ok(rq.result); };
      rq.onerror = function () { no(rq.error); };
    });
  }
  function idbPut(k, v) { return idb().then(function (db) { return new Promise(function (ok, no) { var tx = db.transaction('under', 'readwrite'); tx.objectStore('under').put(v, k); tx.oncomplete = function () { ok(); }; tx.onerror = function () { no(tx.error); }; }); }); }
  function idbGet(k) { return idb().then(function (db) { return new Promise(function (ok, no) { var rq = db.transaction('under').objectStore('under').get(k); rq.onsuccess = function () { ok(rq.result || null); }; rq.onerror = function () { no(rq.error); }; }); }); }
  function dataToBlob(d) {
    var parts = String(d).split(','), bin = atob(parts[1] || ''), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg' });
  }
  function blobToData(b) { return new Promise(function (ok, no) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = function () { no(fr.error); }; fr.readAsDataURL(b); }); }
  function underOf(l) { var p = P(); return p.under && p.under[l] && p.under[l].key ? p.under[l] : null; }
  function underHref(l) { var u = underOf(l); if (!u) return null; if (!UNDER[u.key]) ensureUnder(l); return UNDER[u.key] || null; }
  function ensureUnder(l) {
    var u = underOf(l);
    if (!u || UNDER[u.key] || UNDER_BUSY[u.key]) return;
    UNDER_BUSY[u.key] = 1;
    var calcId = PROJ.id;
    idbGet('u-' + u.key).catch(function () { return null; }).then(function (data) {
      if (data || !calcId || !u.srv) return data;
      return fetch('/api/app/calcs/' + calcId + '/underlay/' + u.key, { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.blob() : null; })
        .then(function (b) { return b ? blobToData(b) : null; })
        .then(function (d) { if (d) idbPut('u-' + u.key, d).catch(function () {}); return d; });
    }).catch(function () { return null; }).then(function (data) {
      delete UNDER_BUSY[u.key];
      if (!data) return;
      UNDER[u.key] = data;
      if (PROJ.id && !u.srv) uploadUnder(u, data);
      if (onCalc() && S.mode === 'plan') draw();
    });
  }
  var UP_BUSY = {};
  function uploadUnder(u, data) {
    if (!PROJ.id || UP_BUSY[u.key]) return Promise.resolve();
    UP_BUSY[u.key] = 1;
    var fd = new FormData();
    fd.append('key', u.key); fd.append('file', dataToBlob(data), 'plan.jpg');
    return VI.api('POST', 'calcs/' + PROJ.id + '/underlay', fd, true).then(function () { u.srv = true; save(); }).catch(function () {}).then(function () { delete UP_BUSY[u.key]; });
  }
  // the calculation got its id (first save): photos taken before that go to the team storage now
  function syncUnders() {
    var p = S.plan, un = p && p.under;
    if (!un || !PROJ.id) return;
    Object.keys(un).forEach(function (l) { var u = un[l]; if (u && u.key && !u.srv && UNDER[u.key]) uploadUnder(u, UNDER[u.key]); });
  }
  function loadImg(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); ok(c);
      };
      im.onerror = function () { URL.revokeObjectURL(url); no(new Error('Не вдалося відкрити фото')); };
      im.src = url;
    });
  }
  function photoDlg() {
    var l = curLvl(), u = underOf(l);
    if (!u) return pickPhoto();
    VI.openDlg('<form><h2>Фото плану · ' + esc(levelLabel(l)) + '</h2>' +
      '<label class="f">Наскільки видно фото<select name="op">' + [[0.3, 'ледь видно'], [0.55, 'середньо'], [0.8, 'яскраво']].map(function (o) { return '<option value="' + o[0] + '"' + (Math.abs(num(u.op, 0.55) - o[0]) < 0.05 ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<span class="hint">Обведіть кімнату: проведіть пальцем по фото від кута до кута — з’явиться кімната з розмірами з масштабу. Точні цифри — потім у «Розміри». ' + (u.srv ? 'Фото збережене й видно всім у команді.' : PROJ.id ? 'Фото завантажується для команди…' : 'Фото поки лише на цьому пристрої — збережіть розрахунок, щоб воно було й на інших.') + '</span>' +
      '<div class="grid2"><button type="button" class="btn" data-act="pUnderNew">' + icon('cam', 18) + 'Інше фото</button><button type="button" class="btn danger" data-act="pUnderDel">Прибрати фото</button></div>' +
      VI.dlgButtons('Зберегти') + '</form>', function (fd) {
      u.op = num(fd.get('op'), 0.55); save(); draw();
    });
  }
  function pickPhoto() {
    var l = curLvl(), pts = [], cv = null, mode = '4';
    VI.openDlg('<form><h2>План з фото</h2>' +
      '<label class="btn block phpick">' + icon('cam', 20) + 'Сфотографувати або вибрати фото<input type="file" name="file" accept="image/*" capture="environment" hidden></label>' +
      '<div class="seg" role="group"><button type="button" class="on" data-ph="4">4 кути (рівняє перспективу)</button><button type="button" data-ph="2">2 точки</button></div>' +
      '<p class="hint" id="phHint" style="margin:0;min-height:2.8em">Фото паперового плану, PDF-скрін від архітектора або креслення з кадастру. Далі торкніться точок на фото.</p>' +
      '<div class="phx" id="phx" hidden><canvas id="phc"></canvas><svg id="phs" aria-hidden="true"></svg></div>' +
      '<button type="button" class="btn sm" id="phReset" hidden>Скинути точки</button>' +
      '<div id="phIn"></div>' +
      VI.dlgButtons('Покласти під план') + '</form>', function (fd) {
      if (!cv) throw new Error('Спершу виберіть фото');
      var need = mode === '4' ? 4 : 2;
      if (pts.length < need) throw new Error('Позначте ' + need + (need === 4 ? ' кути' : ' точки') + ' на фото');
      var key = Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4), u, data, m = 0.6;
      if (mode === '4') {
        var W = num(fd.get('pw'), 0), L = num(fd.get('pl'), 0);
        if (!(W >= 1 && W <= 60 && L >= 1 && L <= 60)) throw new Error('Розміри прямокутника — від 1 до 60 м');
        var sc = Math.min(120, 1600 / (Math.max(W, L) + 2 * m)), ow = Math.round((W + 2 * m) * sc), oh = Math.round((L + 2 * m) * sc);
        var src = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
        var dst = [{ x: m * sc, y: m * sc }, { x: (m + W) * sc, y: m * sc }, { x: (m + W) * sc, y: (m + L) * sc }, { x: m * sc, y: (m + L) * sc }];
        var out = VP.warp(src, pts, ow, oh, dst);
        if (!out) throw new Error('Кути стоять на одній лінії — позначте їх ще раз');
        var c2 = document.createElement('canvas'); c2.width = ow; c2.height = oh;
        var id = c2.getContext('2d').createImageData(ow, oh); id.data.set(out.data); c2.getContext('2d').putImageData(id, 0, 0);
        data = c2.toDataURL('image/jpeg', 0.8);
        u = { key: key, x: -m, y: -m, w: r2(W + 2 * m), h: r2(L + 2 * m), op: 0.55 };
      } else {
        var D = num(fd.get('pd'), 0), px = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (!(D >= 0.5 && D <= 100)) throw new Error('Відстань — від 0,5 до 100 м');
        if (px < 20) throw new Error('Точки заблизько — виберіть довшу стіну');
        var ppm = px / D;
        data = cv.toDataURL('image/jpeg', 0.8);
        u = { key: key, x: r2(-pts[0].x / ppm), y: r2(-pts[0].y / ppm), w: r2(cv.width / ppm), h: r2(cv.height / ppm), op: 0.55 };
      }
      var p = P();
      p.under = p.under || {};
      p.under[l] = u;
      UNDER[key] = data;
      idbPut('u-' + key, data).catch(function () {});
      if (PROJ.id) uploadUnder(u, data);
      p.step = 'rooms'; save(); draw();
      VI.toast('Фото під планом. Обводьте кімнати пальцем від кута до кута');
    });
    var f = VI.dlg.querySelector('form'), hint = f.querySelector('#phHint'), box = f.querySelector('#phx'), svg = f.querySelector('#phs'), inp = f.querySelector('#phIn'), reset = f.querySelector('#phReset');
    function paint() {
      if (!cv) return;
      var need = mode === '4' ? 4 : 2, names = mode === '4' ? ['1', '2', '3', '4'] : ['A', 'B'], r = Math.max(8, cv.width / 70);
      svg.setAttribute('viewBox', '0 0 ' + cv.width + ' ' + cv.height);
      var poly = pts.length > 1 ? '<path d="M' + pts.map(function (q) { return q.x + ' ' + q.y; }).join('L') + (pts.length === 4 && mode === '4' ? 'Z' : '') + '" fill="rgba(194,65,12,.12)" stroke="#C2410C" stroke-width="' + r / 3 + '"/>' : '';
      svg.innerHTML = poly + pts.map(function (q, i) { return '<circle cx="' + q.x + '" cy="' + q.y + '" r="' + r + '" fill="rgba(194,65,12,.25)" stroke="#C2410C" stroke-width="' + r / 3 + '"/><text x="' + (q.x + r * 1.3) + '" y="' + (q.y - r) + '" font-size="' + r * 2 + '" font-weight="800" fill="#C2410C" stroke="#fff" stroke-width="' + r / 3 + '" paint-order="stroke">' + names[i] + '</text>'; }).join('');
      hint.textContent = pts.length < need ? (mode === '4' ? ['Торкніться 1-го кута: лівий верхній кут будинку (або прямокутника з відомими розмірами).', 'Кут 2 — правий верхній.', 'Кут 3 — правий нижній.', 'Кут 4 — лівий нижній.'][pts.length] : ['Точка A — лівий верхній кут будинку.', 'Точка B — кінець стіни з відомою довжиною (кота на плані або рулетка).'][pts.length]) : 'Готово. Впишіть реальні розміри й натисніть «Покласти під план».';
      inp.innerHTML = pts.length < need ? '' : mode === '4' ? '<div class="grid2">' + fld('Ширина 1–2, м', 'pw', '', 'text', 'inputmode="decimal" data-laser="1" required') + fld('Довжина 2–3, м', 'pl', '', 'text', 'inputmode="decimal" data-laser="1" required') + '</div>' : fld('Відстань A–B, м', 'pd', '', 'text', 'inputmode="decimal" data-laser="1" required');
      reset.hidden = !pts.length;
    }
    f.querySelector('input[type=file]').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      loadImg(file).then(function (c) {
        cv = c; pts = [];
        var view = f.querySelector('#phc');
        view.width = c.width; view.height = c.height; view.getContext('2d').drawImage(c, 0, 0);
        box.hidden = false; paint();
      }).catch(function (err) { VI.toast(err.message); });
    });
    box.addEventListener('click', function (e) {
      var need = mode === '4' ? 4 : 2;
      if (!cv || pts.length >= need) return;
      var rc = box.getBoundingClientRect();
      pts.push({ x: Math.round((e.clientX - rc.left) / rc.width * cv.width), y: Math.round((e.clientY - rc.top) / rc.height * cv.height) });
      paint();
    });
    reset.addEventListener('click', function () { pts = []; paint(); });
    Array.prototype.forEach.call(f.querySelectorAll('[data-ph]'), function (b) {
      b.addEventListener('click', function () {
        mode = b.dataset.ph; pts = [];
        Array.prototype.forEach.call(f.querySelectorAll('[data-ph]'), function (x) { x.classList.toggle('on', x === b); });
        paint();
      });
    });
  }
  function underActs() {
    return {
      pUnderDel: function () { var p = P(), l = curLvl(); if (p.under) delete p.under[l]; VI.dlg.close(); save(); draw(); },
      pUnderNew: function () { pickPhoto(); }
    };
  }

  // ======================================================================
  // CZECH WORDING FOR THE CLIENT'S DOCUMENT
  // ======================================================================
  var ROOM_CZ = [['кухня + вітальн', 'Kuchyně s obývacím pokojem'], ['кухня-вітальн', 'Kuchyně s obývacím pokojem'], ['вітальня з кухн', 'Obývací pokoj s kuchyní'], ['кімната з кухн', 'Pokoj s kuchyňským koutem'],
    ['ванна з туалет', 'Koupelna s WC'], ['хол зі сход', 'Hala se schodištěm'], ['технічн', 'Technická místnost'], ['вітальн', 'Obývací pokoj'], ['спальн', 'Ložnice'], ['дитяч', 'Dětský pokoj'], ['кухн', 'Kuchyně'], ['санвузол', 'Koupelna s WC'], ['ванн', 'Koupelna'],
    ['душ', 'Sprcha'], ['коридор', 'Chodba'], ['передпок', 'Předsíň'], ['кабінет', 'Pracovna'], ['туалет', 'WC'], ['вбиральн', 'WC'], ['комор', 'Spíž'], ['котельн', 'Technická místnost'],
    ['пральн', 'Prádelna'], ['гараж', 'Garáž'], ['гардероб', 'Šatna'], ['підвал', 'Sklep'], ['горищ', 'Podkroví'], ['їдальн', 'Jídelna'], ['хол', 'Hala'], ['сход', 'Schodiště'],
    ['майстерн', 'Dílna'], ['кімнат', 'Pokoj']];
  // "Спальня 2" → "Ložnice 2"; a name already in Czech stays as it is
  function roomCz(name) {
    var s = String(name || '').trim(), low = s.toLowerCase();
    if (!/[Ѐ-ӿ]/.test(s)) return s;
    var hit = ROOM_CZ.find(function (x) { return low.indexOf(x[0]) === 0; }) || ROOM_CZ.find(function (x) { return low.indexOf(' ' + x[0]) >= 0; });
    if (!hit) return s;
    var tail = s.match(/\s(\d+|[IVX]+)$/);
    return hit[1] + (tail ? ' ' + tail[1] : '');
  }
  VI.roomCz = roomCz;
  var FX_CZ = { umyv: 'Umyvadlo', wc: 'WC (nádržkový splachovač)', bidet: 'Bidet', sprcha: 'Sprcha', vana: 'Vana', drez: 'Kuchyňský dřez', mycka: 'Myčka nádobí', pracka: 'Automatická pračka',
    vylevka: 'Výlevka', zahrada: 'Výtokový ventil (zahrada, garáž)', pisoar: 'Pisoár (tlakový splachovač)' };
  var DU_CZ = { umyvatko: 'Umývátko', umyv: 'Umyvadlo', bidet: 'Bidet', pisoar: 'Pisoár', sprcha: 'Sprcha bez zátky / vpusť', sprchaz: 'Sprchová vanička se zátkou', vana: 'Vana', drez: 'Kuchyňský dřez',
    mycka: 'Myčka nádobí', pracka: 'Automatická pračka do 6 kg', vpust50: 'Podlahová vpusť DN 50', vpust70: 'Podlahová vpusť DN 70', vylevka: 'Výlevka', wc45: 'WC, nádržka 4,5 l', wc75: 'WC, nádržka 7,5 l', wc9: 'WC, nádržka 9 l' };
  var czInt = function (n) { return Math.round(Number(n) || 0).toLocaleString('cs-CZ').replace(/[  ]/g, ' '); };
  function czT(t) { return String(t).replace('.', ',').replace('-', '−'); }   // −12 with a real minus sign
  var czKc = function (n) { return czInt(n) + ' Kč'; };
  var levelCz = function (l) { return l === -1 ? 'suterén' : (l + 1) + '. NP'; };

  // ======================================================================
  // ANNUAL HEATING COST — degree-day method (ČSN 38 3350)
  // E = 24 · ε · Φ · d · (θis − θes) / (θi − θe)  [kWh/rok],  ε = ei · et · ed
  // Klimatické údaje ČSN 38 3350 (tem = 12 / 13 / 15 °C): [θes, d]
  // ======================================================================
  var CLIMATE = [
    ['Praha', -12, [4.0, 216], [4.3, 225], [5.1, 254]], ['Brno', -12, [3.6, 222], [4.0, 232], [5.1, 263]], ['Ostrava', -15, [3.6, 219], [4.0, 229], [5.2, 260]],
    ['Plzeň', -12, [3.3, 233], [3.6, 242], [4.8, 272]], ['České Budějovice', -15, [3.4, 232], [3.8, 244], [5.1, 279]], ['Hradec Králové', -12, [3.4, 229], [3.9, 242], [5.2, 279]],
    ['Liberec', -18, [3.1, 241], [3.6, 256], [5.1, 298]], ['Olomouc', -15, [3.4, 221], [3.8, 231], [5.0, 262]], ['Ústí nad Labem', -12, [3.6, 221], [3.9, 229], [5.0, 256]],
    ['Pardubice', -12, [3.7, 224], [4.1, 234], [5.2, 265]], ['Zlín', -12, [3.6, 216], [4.0, 226], [5.1, 257]], ['Jihlava', -15, [3.0, 243], [3.5, 257], [4.8, 296]],
    ['Karlovy Vary', -15, [3.3, 240], [3.8, 254], [5.1, 293]]
  ];
  // орієнтовні ціни з DPH (12/2026) — змінюються в розрахунку або як типові для фірми
  var ENERGY = [
    ['gas', 'Природний газ', 'Zemní plyn', 2.1, 3000, 'постійні платежі за газ + сервіс котла'],
    ['el', 'Електрика, тариф для ТН (D56d / D57d)', 'Elektřina, sazba pro TČ (D56d/D57d)', 4.0, 4500, 'різниця постійних платежів за сазбу + сервіс ТН'],
    ['eld', 'Електрика, тариф для прямотопу (D45d)', 'Elektřina, sazba pro přímotop (D45d)', 4.2, 3500, 'різниця постійних платежів за сазбу'],
    ['pel', 'Пелети (≈ 8 400 Kč/т)', 'Dřevní pelety', 1.75, 2500, 'чистка котла, коминик'],
    ['wood', 'Дрова (сухі)', 'Palivové dřevo', 1.2, 2000, 'коминик, обслуговування']
  ];
  var ENK = {}; ENERGY.forEach(function (e) { ENK[e[0]] = e; });
  // k, укр., чеською, енергоносій, ККД опалення (або 'scop'), ККД гарячої води, типова інвестиція Kč
  var SYSTEMS = [
    ['gas_old', 'Старий газовий котел (атмосферний)', 'Starší plynový kotel (atmosférický)', 'gas', 0.8, 0.75, 0],
    ['gas_cond', 'Газовий конденсаційний котел', 'Plynový kondenzační kotel', 'gas', 'cond', 0.88, 95000],
    ['hp', 'Тепловий насос повітря–вода', 'Tepelné čerpadlo vzduch–voda', 'el', 'scop', 2.8, 300000],
    ['el_direct', 'Електричне опалення (прямотоп, електрокотел)', 'Elektrické přímotopné vytápění / elektrokotel', 'eld', 0.99, 0.95, 60000],
    ['pellets', 'Котел на пелети', 'Automatický kotel na pelety', 'pel', 0.88, 0.8, 190000],
    ['wood', 'Котел на дрова (зплинувальний)', 'Zplyňovací kotel na dřevo', 'wood', 0.8, 0.7, 150000]
  ];
  var SYK = {}; SYSTEMS.forEach(function (x) { SYK[x[0]] = x; });
  function costDefaults() { return { src: 'auto', loss: '', tem: '', setback: true, dhw: true, people: '', base: 'gas_old', years: 15, on: { gas_old: true, gas_cond: true, hp: true, el_direct: true }, price: {}, inv: {}, sub: {} }; }
  // not stored in the calculation until the person changes something here
  function C() {
    if (!S.cost) return costDefaults();
    var d = costDefaults();
    Object.keys(d).forEach(function (k) { if (S.cost[k] == null || (typeof d[k] === 'object' && typeof S.cost[k] !== 'object')) S.cost[k] = d[k]; });
    return S.cost;
  }
  function firmEnergy() { try { var me = VI.me(); return JSON.parse((me && me.settings && me.settings.energy) || '{}') || {}; } catch (e) { return {}; } }
  function setVal(obj, k) { var v = obj[k]; return v !== '' && v != null && isFinite(Number(v)); }
  function priceOf(carrier, part) {   // part: 'kwh' | 'fix'
    var key = carrier + '_' + part, c = C().price, f = firmEnergy(), e = ENK[carrier];
    if (setVal(c, key)) return Number(c[key]);
    if (setVal(f, key)) return Number(f[key]);
    return part === 'kwh' ? e[3] : e[4];
  }
  function autoTem() { var b = S.heat.build; return b === 'pas' || b === 'new' ? 12 : b === 'old' || b === 'vold' ? 15 : 13; }
  function scopFor(tf) {
    var m = model('tc');
    var base = tf <= 35 ? 4.0 : tf <= 45 ? 3.5 : tf <= 55 ? 3.0 : 2.5;
    if (m && m.scop_35 > 1.5 && m.scop_35 < 8) base = tf <= 35 ? m.scop_35 : tf <= 45 ? m.scop_35 * 0.87 : m.scop_35 * 0.75;
    return base;
  }
  function calcCost() {
    var K = C(), hr = calcHeat(), city = cityOf();
    var manual = K.src === 'manual' || !hr.total;
    var lossKw = manual ? num(K.loss, 0) : hr.total / 1000;
    var teUsed = city[1];
    var area = 0, tw = 0;
    S.heat.rooms.forEach(function (r) { if (r.nh) return; var a = num(r.area, 0); area += a; tw += a * num(r.t, 20); });
    var ti = area > 0 ? tw / area : 20;
    var tem = Number(K.tem) || autoTem(), col = tem === 12 ? 2 : tem === 15 ? 4 : 3;
    var tes = city[col][0], d = city[col][1], D = d * (ti - tes);
    var ei = 0.85, et = K.setback ? 0.9 : 1, ed = 1, eps = ei * et * ed;
    var qh0 = lossKw > 0 && ti > teUsed ? 24 * eps * lossKw * D / (ti - teUsed) : 0;
    var people = Math.max(0, num(K.people, 0) || num(S.boiler.people, 4));
    var qtvAll = people * 0.04 * 1.163 * 45 * 365 * 1.3, qtv = K.dhw ? qtvAll : 0;     // 40 l/os·den 55 °C, ztráty 30 % (ČSN 06 0320)
    var tf = hr.totalRad > 0 ? num(S.heat.tf, 70) : hr.totalFl > 0 ? num(S.floor.tf, 35) : num(S.heat.tf, 55);
    // real consumption: the bills of this house, else the firm's coefficient from earlier houses (if the owner set one)
    var bill = billCalc(K, qh0, qtvAll, tf, lossKw), fe = firmEnergy(), cal = null;
    if (bill && bill.ok && K.bills.apply) cal = { k: bill.k, src: 'bills' };
    else if (num(fe.calib, 0) >= 0.3 && num(fe.calib, 0) <= 2 && K.firmCal !== false) cal = { k: num(fe.calib, 1), src: 'firm', n: num(fe.calib_n, 0) };
    var qh = cal ? qh0 * cal.k : qh0;
    var rows = SYSTEMS.map(function (x) {
      var eta = etaOf(x, tf);
      var energy = qh / eta + qtv / x[5];
      var kwh = priceOf(x[3], 'kwh'), fix = priceOf(x[3], 'fix');
      var cost = energy * kwh + fix;
      var inv = setVal(K.inv, x[0]) ? Number(K.inv[x[0]]) : (x[0] === 'hp' && model('tc') && model('tc').price_czk > 0 ? model('tc').price_czk : x[6]);
      var sub = setVal(K.sub, x[0]) ? Number(K.sub[x[0]]) : 0;
      return { k: x[0], ua: x[1], cz: x[2], carrier: x[3], eta: eta, scop: x[4] === 'scop', energy: energy, kwh: kwh, fix: fix, cost: cost, inv: inv, sub: sub, on: K.on[x[0]] !== false && (K.on[x[0]] || x[0] === K.base) };
    });
    var base = rows.find(function (x) { return x.k === K.base; }) || rows[0];
    var years = Math.max(5, Math.min(30, num(K.years, 15)));
    rows.forEach(function (x) {
      x.isBase = x === base;
      var net = x.isBase ? 0 : Math.max(0, x.inv - x.sub);
      x.net = net;
      x.save = base.cost - x.cost;
      x.payback = x.isBase ? null : x.save > 0 ? net / x.save : Infinity;
      x.total = net + years * x.cost;
    });
    return { city: city, tem: tem, tes: tes, d: d, D: D, ti: ti, te: teUsed, eps: eps, et: et, lossKw: lossKw, manual: manual, qh: qh, qh0: qh0, qtv: qtv, qtvAll: qtvAll, people: people, tf: tf, rows: rows, base: base, years: years, bill: bill, cal: cal };
  }
  function etaOf(x, tf) { return x[4] === 'scop' ? scopFor(tf) : x[4] === 'cond' ? (tf <= 55 ? 0.95 : 0.9) : x[4]; }

  // ---- real consumption from the bills (vyúčtování): what the house really takes against the calculation ----
  // Energy billed → minus household electricity / gas cooker → minus hot water (the same 40 l/person as above,
  // through the hot water efficiency) → × efficiency (SCOP) of what heated = heat for heating. k = that / calculated.
  // k × design heat loss = the power the house really asks for at the design frost (the «consumption method»).
  var FUEL = {
    gas_m3: ['Газ, м³', 10.55, 'gas', 'm³', 'zemní plyn'],            // spalné teplo ≈ 10,55 kWh/m³ — as the Czech gas bills count
    gas_kwh: ['Газ, кВт·год (з vyúčtování)', 1, 'gas', 'kWh', 'zemní plyn'],
    el: ['Електрика, кВт·год', 1, 'el', 'kWh', 'elektřina'],
    pel: ['Пелети, т', 4900, 'pel', 't', 'pelety'],                // ≈ 4,9 kWh/kg (ČSN EN ISO 17225-2, A1)
    wood: ['Дрова, prm (складений м³)', 1700, 'wood', 'prm', 'palivové dřevo']   // suché smíšené dřevo, ≈ 1 700 kWh/prm
  };
  var FUEL_SYS = { gas: ['gas_old', 'gas_cond'], el: ['hp', 'el_direct'], pel: ['pellets'], wood: ['wood'] };
  function billSys(K) {
    var B = K.bills || {}, f = FUEL[B.fuel] || FUEL.gas_m3, ok = FUEL_SYS[f[2]];
    return ok.indexOf(B.sys) >= 0 ? B.sys : ok.indexOf(K.base) >= 0 ? K.base : ok[0];
  }
  function billCalc(K, qh0, qtvAll, tf, lossKw) {
    var B = K.bills;
    if (!B || !(num(B.amount, 0) > 0)) return null;
    var f = FUEL[B.fuel] || FUEL.gas_m3, sys = SYK[billSys(K)];
    var billed = num(B.amount, 0) * f[1];
    var home = f[2] === 'el' ? (setVal(B, 'home') ? num(B.home, 0) : 2500) : 0;
    var cook = f[2] === 'gas' && B.cook ? 400 : 0;
    var dhw = B.dhw !== false ? qtvAll / sys[5] : 0;
    var eta = etaOf(sys, tf), left = billed - home - cook - dhw, heat = Math.max(0, left) * eta;
    var k = qh0 > 0 ? heat / qh0 : 0;
    return { ok: heat > 0 && qh0 > 0 && k > 0.2 && k < 3, billed: billed, home: home, cook: cook, dhw: dhw, eta: eta, heat: heat, k: k, kw: k * lossKw, sys: sys, fuel: f, empty: left <= 0 };
  }
  function objWord(n) { var a = Math.abs(n) % 100, c = a % 10; return a > 10 && a < 20 ? 'об’єктів' : c === 1 ? 'об’єкт' : c > 1 && c < 5 ? 'об’єкти' : 'об’єктів'; }
  // the firm's coefficient: median of «real ÷ calculated» over every saved house with bills (owner / partner)
  function setFirmCal(k, n) {
    var e = firmEnergy();
    e.calib = k ? Math.round(Math.min(2, Math.max(0.3, k)) * 1000) / 1000 : 0;
    e.calib_n = k ? n : 0;
    return VI.api('PATCH', 'settings', { energy: e }).then(function (ns) {
      var me = VI.me(); if (me) me.settings = ns;
      VI.toast(k ? 'Коефіцієнт фірми × ' + d2(e.calib) + ' застосовано' : 'Коефіцієнт фірми вимкнено'); draw();
    });
  }
  function calFirmDlg() {
    return VI.api('GET', 'calcs/calibration').then(function (r) {
      var fe = firmEnergy(), cur = num(fe.calib, 0) >= 0.3 ? num(fe.calib, 0) : 0;
      var stop = cur ? '<button type="button" class="btn" data-calstop>Вимкнути</button>' : '';
      var rows = r.list.map(function (x) {
        return '<div class="row-between" style="gap:10px;padding:7px 0;border-bottom:1px solid var(--line,#E5E7EB)"><span style="min-width:0">' + esc(x.title || 'Розрахунок') +
          '<br><small class="muted">' + esc([x.client_name, x.job_address].filter(Boolean).join(' · ') || ('№ ' + x.id)) + '</small></span><b style="white-space:nowrap">× ' + d2(x.k) + '</b></div>';
      }).join('');
      VI.openDlg('<form><h2>Коефіцієнт фірми з фактур</h2>' +
        (r.n ? '<p class="hint" style="margin:0 0 6px">Будинки, де вписали реальне споживання: скільки беруть насправді від розрахунку.</p>' + rows +
          '<div class="dark-card" style="margin-top:10px"><div class="row-between"><span class="muted">Медіана з ' + r.n + '</span><b style="font-size:20px">× ' + d2(r.median) + '</b></div>' +
          '<div class="row-between"><span class="muted">Середнє</span><b>× ' + d2(r.mean) + '</b></div></div>' +
          '<p class="hint">Коефіцієнт змінює тільки річну вартість і окупність у розрахунках без власних фактур (у кожному його можна вимкнути). Тепловтрати й потужність котла далі за ČSN EN 12831.' + (r.n < 3 ? ' Поки мало будинків — надійніше від трьох.' : '') + '</p>'
          : '<div class="empty">Ще немає розрахунку з фактурами. Відкрийте будинок, де вже живуть, і впишіть рік споживання у «Звірка з фактурами».</div>') +
        (cur ? '<p class="small" style="margin:6px 0 0">Зараз діє × ' + d2(cur) + (num(fe.calib_n, 0) ? ' (' + num(fe.calib_n, 0) + ' ' + objWord(num(fe.calib_n, 0)) + ')' : '') + '</p>' : '') +
        (r.n ? VI.dlgButtons('Застосувати × ' + d2(Math.min(2, Math.max(0.3, r.median))), stop) : '<div class="btns">' + stop + '<button type="button" class="btn" data-close>Закрити</button></div>') + '</form>',
        function () { return setFirmCal(r.median, r.n); });
      var b = document.querySelector('#dlg [data-calstop]');
      if (b) b.onclick = function () { b.disabled = true; setFirmCal(0, 0).then(function () { var d = document.getElementById('dlg'); if (d && d.open) d.close(); }, function (e) { b.disabled = false; VI.toast(e.message); }); };
    });
  }
  function billsHtml(K, r) {
    var B = K.bills || {}, b = r.bill, f = FUEL[B.fuel] || FUEL.gas_m3, sysK = billSys(K);
    var html = '<details class="card" id="cBills" style="padding:12px"' + (num(B.amount, 0) > 0 ? ' open' : '') + '><summary style="font-weight:800;cursor:pointer">Звірка з фактурами — реальне споживання' + (b && b.ok ? ' <span class="chip">× ' + d2(b.k) + '</span>' : '') + '</summary>' +
      '<p class="small muted" style="margin:8px 0">Будинок, де вже живуть: впишіть, скільки спалили за рік (з vyúčtování, найкраще середнє за 2–3 роки). Програма порівняє з розрахунком і покаже, яку потужність будинок бере насправді.</p>' +
      '<div class="grid2"><label class="f">Що в рахунку<select data-bind="cost.bills.fuel">' + Object.keys(FUEL).map(function (k) { return '<option value="' + k + '"' + ((B.fuel || 'gas_m3') === k ? ' selected' : '') + '>' + esc(FUEL[k][0]) + '</option>'; }).join('') + '</select></label>' +
      bindInput('За рік, ' + f[3], 'cost.bills.amount', B.amount == null ? '' : B.amount, 'data-blank placeholder="напр. ' + (f[3] === 'm³' ? '1 650' : f[3] === 't' ? '4,5' : f[3] === 'prm' ? '12' : '17 000') + '"') + '</div>' +
      '<label class="f">Чим опалювали<select data-bind="cost.bills.sys">' + FUEL_SYS[f[2]].map(function (k) { return '<option value="' + k + '"' + (k === sysK ? ' selected' : '') + '>' + esc(SYK[k][1]) + '</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input type="checkbox" data-bind="cost.bills.dhw"' + (B.dhw !== false ? ' checked' : '') + '> У рахунку й гаряча вода (' + r.people + ' ос.)</label>' +
      (f[2] === 'gas' ? '<label class="check"><input type="checkbox" data-bind="cost.bills.cook"' + (B.cook ? ' checked' : '') + '> І газова плита (≈ 40 м³, 400 кВт·год за рік)</label>' : '') +
      (f[2] === 'el' ? bindInput('Відняти побут (світло, техніка), кВт·год за рік', 'cost.bills.home', setVal(B, 'home') ? B.home : '', 'data-blank placeholder="2 500"') : '');
    if (b && b.ok) {
      var pct = Math.round((b.k - 1) * 100);
      html += '<div class="dark-card" style="margin-top:8px">' +
        '<div class="row-between"><span class="muted">Тепло на опалення</span><b style="white-space:nowrap">' + czInt(b.heat) + ' кВт·год</b></div>' +
        '<span class="small muted">' + czInt(b.billed) + ' кВт·год у рахунку' + (b.home ? ' − побут ' + czInt(b.home) : '') + (b.cook ? ' − плита ' + czInt(b.cook) : '') + (b.dhw ? ' − гаряча вода ' + czInt(b.dhw) : '') + ', × ' + (b.sys[4] === 'scop' ? 'SCOP ' + d1(b.eta) : 'ККД ' + Math.round(b.eta * 100) + ' %') + '</span>' +
        '<div class="row-between"><span class="muted">За розрахунком</span><b style="white-space:nowrap">' + czInt(r.qh0) + ' кВт·год</b></div>' +
        '<div class="row-between" style="margin-top:4px"><span class="muted">Будинок бере насправді<br><small>' + (pct ? (pct > 0 ? 'більше на ' : 'менше на ') + Math.abs(pct) + ' %' : 'як за розрахунком') + '</small></span><b style="font-size:24px;white-space:nowrap">× ' + d2(b.k) + '</b></div>' +
        '<div class="row-between"><span class="muted">Потужність за споживанням</span><b style="white-space:nowrap">≈ ' + d1(b.kw) + ' кВт</b></div>' +
        '<span class="small muted">За розрахунком ČSN EN 12831: ' + d1(r.lossKw) + ' кВт на мороз ' + czT(r.te) + ' °C.</span></div>' +
        '<p class="small" style="margin:8px 0">' + (b.k < 0.7 ? 'Будинок бере помітно менше, ніж за розрахунком. Так буває: люди, техніка й сонце догрівають, частину кімнат тримають холоднішими, а сильний мороз триває кілька днів на рік. Якщо різниця дуже велика, перевірте U стін і вікон у розрахунку і чи не топили ще чимось (камін, кондиціонер).'
          : b.k <= 1.15 ? 'Розрахунок добре сходиться з реальністю.'
          : 'Будинок бере більше, ніж за розрахунком. Перевірте U, провітрювання (n), кількість людей і чи в рахунку немає ще чогось: басейн, сауна, майстерня, електромобіль.') +
        ' Котел чи тепловий насос підбирайте за розрахунком ČSN EN 12831: він рахується на мороз. Потужність за фактурами показує, чи старий котел не завеликий, і допомагає не переплатити за тепловий насос.</p>' +
        '<label class="check"><input type="checkbox" data-bind="cost.bills.apply"' + (B.apply ? ' checked' : '') + '> Рахувати вартість і окупність за реальним споживанням (× ' + d2(b.k) + ')</label>';
    } else if (b && b.empty) html += '<div class="empty">Після гарячої води' + (b.home ? ' й побуту' : '') + ' на опалення нічого не лишилося — перевірте число з рахунку чи кількість людей.</div>';
    if (VI.money()) html += '<button type="button" class="btn sm" data-act="calFirm" style="margin-top:8px">Коефіцієнт фірми з усіх фактур</button>';
    return html + '</details>';
  }
  function costHtml() {
    var K = C(), r = calcCost(), hr = calcHeat();
    var html = '<section class="card"><span class="label">Будинок</span>' +
      (hr.total ? VI.seg([['auto', 'Тепловтрати з кімнат: ' + d1(hr.total / 1000) + ' кВт'], ['manual', 'Вписати вручну']], K.src === 'manual' ? 'manual' : 'auto', 'costSrc') : '') +
      (r.manual ? bindInput('Тепловтрати будинку при морозі (кВт)', 'cost.loss', K.loss, 'placeholder="напр. 8"') : '') +
      cityField() +
      '<label class="f">Опалювальний сезон починається при<select data-bind="cost.tem"><option value="">' + autoTem() + ' °C — за типом будинку (авто)</option>' +
      [[12, '12 °C — добре утеплений'], [13, '13 °C — звичайний'], [15, '15 °C — погано утеплений']].map(function (t) { return '<option value="' + t[0] + '"' + (Number(K.tem) === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input type="checkbox" data-bind="cost.setback"' + (K.setback ? ' checked' : '') + '> Нічне зниження температури</label>' +
      '<label class="check"><input type="checkbox" data-bind="cost.dhw"' + (K.dhw ? ' checked' : '') + '> Рахувати й гарячу воду</label>' +
      (K.dhw ? bindInput('Скільки людей', 'cost.people', K.people, 'placeholder="' + num(S.boiler.people, 4) + '" data-blank') : '') + '</section>';
    if (!(r.lossKw > 0)) return html + '<div class="empty">Додайте кімнати у вкладці «Опалення» або впишіть тепловтрати — і тут буде вартість опалення за рік.</div>';
    html += '<section class="dark-card"><div class="row-between"><span class="muted">Тепло на опалення за рік</span><b class="big-num" style="font-size:22px">' + czInt(r.qh) + ' кВт·год</b></div>' +
      (r.qtv ? '<div class="row-between"><span class="muted">Гаряча вода (' + r.people + ' ос.)</span><b>' + czInt(r.qtv) + ' кВт·год</b></div>' : '') +
      '<span class="small muted">' + esc(r.city[0]) + ': ' + r.d + ' днів опалення, середня ' + r.tes.toFixed(1).replace('.', ',') + ' °C, ' + czInt(r.D) + ' градусо-днів · всередині ' + d1(r.ti) + ' °C · ε = ' + d2(r.eps) + '</span>' +
      (r.cal ? '<span class="small" style="color:#8FD6A9">Скориговано × ' + d2(r.cal.k) + (r.cal.src === 'bills' ? ' — за фактурами цього будинку' : ' — коефіцієнт фірми з фактур' + (r.cal.n ? ' (' + r.cal.n + ' ' + objWord(r.cal.n) + ')' : '')) + '; за розрахунком ' + czInt(r.qh0) + ' кВт·год</span>' : '') + '</section>' +
      (r.cal && r.cal.src === 'firm' || (K.firmCal === false && num(firmEnergy().calib, 0) >= 0.3) ? '<label class="check"><input type="checkbox" data-bind="cost.firmCal"' + (K.firmCal !== false ? ' checked' : '') + '> Коефіцієнт фірми з фактур (× ' + d2(num(firmEnergy().calib, 1)) + ')</label>' : '') +
      billsHtml(K, r);
    if (K.bills) K.bills.k = r.bill && r.bill.ok ? Math.round(r.bill.k * 1000) / 1000 : null;   // for the firm's coefficient across houses
    var list = r.rows.filter(function (x) { return x.on; }).sort(function (a, b) { return a.cost - b.cost; });
    var max = list.reduce(function (m, x) { return Math.max(m, x.cost); }, 1);
    html += '<section class="section"><span class="label">Скільки коштуватиме опалення</span><div class="list">' + list.map(function (x) {
      var pb = x.isBase ? 'зараз так опалюють' : x.payback === Infinity ? 'не окупиться' : x.payback != null ? 'окупиться за ' + d1(x.payback) + ' р.' : '';
      return '<div class="li" style="flex-direction:column;align-items:stretch;gap:6px"><div class="row-between"><span class="t">' + esc(x.ua) + '</span><b>' + czKc(x.cost) + ' / рік</b></div>' +
        '<div style="height:8px;border-radius:4px;background:var(--line2)"><div style="height:8px;border-radius:4px;width:' + Math.round(x.cost / max * 100) + '%;background:' + (x.isBase ? '#5B6470' : '#1D5FA8') + '"></div></div>' +
        '<span class="small muted">' + czInt(x.energy) + ' кВт·год × ' + d2(x.kwh) + ' Kč + ' + czKc(x.fix) + ' · ' + (x.scop ? 'SCOP ' + d1(x.eta) : 'ККД ' + Math.round(x.eta * 100) + ' %') + ' · ≈ ' + czKc(x.cost / 12) + '/міс' + (pb ? ' · <b>' + pb + '</b>' : '') + '</span></div>';
    }).join('') + '</div></section>';
    html += '<section class="card"><span class="label">Що порівнюємо</span>' +
      '<label class="f">Чим опалюють зараз (від цього рахуємо окупність)<select data-bind="cost.base">' + SYSTEMS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === K.base ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select></label>' +
      SYSTEMS.map(function (x) { return '<label class="check"><input type="checkbox" data-bind="cost.on.' + x[0] + '"' + (r.rows.find(function (y) { return y.k === x[0]; }).on ? ' checked' : '') + '> ' + esc(x[1]) + '</label>'; }).join('') +
      '<details><summary style="font-weight:800;cursor:pointer;margin:6px 0">Інвестиції й дотації, Kč</summary>' + SYSTEMS.filter(function (x) { return x[0] !== K.base; }).map(function (x) {
        return '<div class="grid2">' + bindInput(x[1] + ' — ціна', 'cost.inv.' + x[0], setVal(K.inv, x[0]) ? K.inv[x[0]] : '', 'placeholder="' + czInt(x[6]) + '" data-blank') + bindInput('дотація', 'cost.sub.' + x[0], setVal(K.sub, x[0]) ? K.sub[x[0]] : '', 'placeholder="0" data-blank') + '</div>';
      }).join('') + '<span class="hint">Ціни — типові орієнтири «під ключ»; впишіть свою пропозицію. Дотації (Nová zelená úsporám, Oprav dům po babičce) — перевірте актуальні умови на novazelenausporam.cz.</span></details></section>';
    html += '<section class="card"><span class="label">Ціни енергії з DPH</span>' + ENERGY.map(function (e) {
      return '<div class="grid2">' + bindInput(e[1] + ', Kč/кВт·год', 'cost.price.' + e[0] + '_kwh', setVal(K.price, e[0] + '_kwh') ? K.price[e[0] + '_kwh'] : '', 'placeholder="' + String(priceOf(e[0], 'kwh')).replace('.', ',') + '" data-blank') +
        bindInput('Kč/рік: ' + e[5], 'cost.price.' + e[0] + '_fix', setVal(K.price, e[0] + '_fix') ? K.price[e[0] + '_fix'] : '', 'placeholder="' + czInt(priceOf(e[0], 'fix')) + '" data-blank') + '</div>';
    }).join('') +
      '<span class="hint">Порожнє поле — типова ціна фірми (сірим). Ціни орієнтовні: найточніше — з рахунку клієнта (ціна за кВт·год разом із розподілом і DPH).</span>' +
      (VI.money() ? '<button type="button" class="btn" data-act="costFirm">Зберегти ці ціни як типові для фірми</button>' : '') + '</section>' +
      '<p class="hint">Метод градусо-днів за ČSN 38 3350 — E = 24·ε·Φ·d·(θis − θes)/(θi − θe); ε = 0,85 (нерівномірність інфільтрації) × ' + d2(r.et) + ' (нічне зниження). Тепловий насос — SCOP за температурою подачі ' + Math.round(r.tf) + ' °C' + (model('tc') && model('tc').scop_35 ? ' з даних вибраної моделі' : ' (типові значення EN 14825)') + '. Гаряча вода — 40 л на людину на добу (ČSN 06 0320) із втратами 30 %. Реальні рахунки залежать від погоди, звичок і цін — це порівняння варіантів, а не гарантія.</p>' +
      '<button type="button" class="btn primary big block" data-act="projDoc">' + icon('doc', 20) + 'Документ для клієнта (з порівнянням)</button>';
    return html;
  }

  // ======================================================================
  // PROJECTS — the calculation lives in the database, linked to a job and a client, the whole team sees it,
  // several per object. The copy on this device is the working draft; changes are saved a few seconds later.
  // ======================================================================
  var PKEY = 'vi-calc-proj';
  var PROJ = {};
  try { PROJ = JSON.parse(localStorage.getItem(PKEY)) || {}; } catch (e) { PROJ = {}; }
  var autoTimer = null, saving = null;
  function projStore() { try { localStorage.setItem(PKEY, JSON.stringify(PROJ)); } catch (e) {} }
  function dataOf() { var d = JSON.parse(JSON.stringify(S)); delete d.mode; return d; }
  function sig(d) { var s = JSON.stringify(d), h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h + ':' + s.length; }
  function linked() { return !!(PROJ.id || PROJ.job_id || PROJ.client_id); }
  function hasAny() { return S.heat.rooms.length > 0 || ['water', 'sewer', 'heat', 'floor', 'boiler'].some(hasData) || !!(S.cost && num(S.cost.loss, 0) > 0); }
  function touched() {
    PROJ.dirty = sig(dataOf()) !== PROJ.sig;
    projStore();
    if (PROJ.dirty && linked() && !PROJ.conflict) { clearTimeout(autoTimer); autoTimer = setTimeout(autosave, 2500); }
    paintStatus();
  }
  function defaultTitle() { return 'Розрахунок' + (PROJ.client_name ? ' — ' + PROJ.client_name : PROJ.job_title ? ' — ' + PROJ.job_title : ''); }
  // saves now; resolves true / false (the reason is shown in the bar), never rejects
  function autosave(mode) {
    clearTimeout(autoTimer);
    if (saving) return saving.then(function () { return PROJ.dirty || mode ? autosave(mode) : true; });
    if (!mode && (!PROJ.dirty || PROJ.conflict)) return Promise.resolve(true);
    var data = dataOf(), s = sig(data), body = { data: data }, isNew = !PROJ.id;
    if (!isNew) { body.ver = PROJ.ver; if (mode === 'overwrite') body.force = true; }
    else { body.title = PROJ.title || defaultTitle(); body.job_id = PROJ.job_id || null; body.client_id = PROJ.client_id || null; }
    PROJ.error = null; paintStatus('saving');
    saving = (isNew ? VI.api('POST', 'calcs', body) : VI.api('PATCH', 'calcs/' + PROJ.id, body)).then(function (r) {
      if (isNew) { PROJ.id = r.id; PROJ.title = body.title; PROJ.job_id = r.job_id; PROJ.client_id = r.client_id; }
      PROJ.ver = r.ver; PROJ.saved = r.updated_at; PROJ.sig = s; PROJ.conflict = null;
      PROJ.dirty = sig(dataOf()) !== s;
      if (PROJ.dirty) autoTimer = setTimeout(autosave, 2500);
      return true;
    }, function (e) {
      if (e.status === 409 && e.data && e.data.conflict) PROJ.conflict = { who: e.data.updated_by_name, at: e.data.updated_at, ver: e.data.ver };
      else if (e.status === 404 && !isNew) { PROJ = { title: PROJ.title, dirty: true }; VI.toast('Цей розрахунок видалили — він тепер лише чернетка на цьому пристрої'); }
      else { PROJ.error = e.message; autoTimer = setTimeout(autosave, 20000); }
      return false;
    }).then(function (ok) {
      saving = null; projStore();
      if (ok && isNew) syncUnders();
      if (PROJ.conflict || isNew) paintBar(); else paintStatus();
      return ok;
    });
    return saving;
  }
  function onCalc() { return location.hash.indexOf('#/vypocet') === 0; }
  function fill(s) {
    var b = blank();
    Object.keys(b).forEach(function (k) { if (s[k] == null) s[k] = b[k]; });
    if (!s.tools.exp) s.tools = b.tools;
    ['circ', 'press', 'tc', 'gas', 'rain', 'cov'].forEach(function (k) { if (!s.tools[k]) s.tools[k] = b.tools[k]; });
    return s;
  }
  function useCalc(k) {
    var mode = S.mode;
    S = fill(k.data || {}); S.mode = mode || 'plan';
    PROJ = { id: k.id, title: k.title, job_id: k.job_id, client_id: k.client_id, client_name: k.client_name, job_title: k.job_title, job_address: k.job_address, ver: k.ver, saved: k.updated_at, report_at: k.report_at, public_token: k.public_token };
    PROJ.sig = sig(dataOf()); PROJ.dirty = false;
    store(); projStore(); VAR_RES = null;
  }
  function openCalc(id) { return VI.api('GET', 'calcs/' + id).then(useCalc); }
  function newCalc(link) {
    var mode = S.mode;
    S = blank(); S.mode = mode === 'cost' || mode === 'tools' ? 'plan' : mode;
    PROJ = link || {};
    PROJ.sig = sig(dataOf()); PROJ.dirty = false;
    store(); projStore(); VAR_RES = null;
  }
  function jobLink(id) {
    return VI.api('GET', 'jobs/' + id).then(function (j) {
      return { job_id: j.id, client_id: j.client_id || null, client_name: (j.client && j.client.name) || '', job_title: j.title || '', job_address: j.address || '' };
    });
  }
  // the draft on this device is about to be replaced: offer to keep it
  function guard(next) {
    if (PROJ.id && PROJ.dirty) return autosave().then(function () { return next(); });
    if (PROJ.id || !PROJ.dirty || !hasAny()) return next();
    return new Promise(function (resolve) {
      fresh(); draw();
      VI.openDlg('<div class="in"><h2>Незбережена чернетка</h2><p style="margin:0">На цьому пристрої є розрахунок, який ще не збережено в базі. Що з ним зробити?</p>' +
        '<div class="btns"><button type="button" class="btn" data-act="gDrop">Відкинути</button><button type="button" class="btn primary" data-act="gSave">Зберегти</button></div>' +
        '<button type="button" class="btn block" data-close>Скасувати</button></div>');
      var act = VI.getAct();
      act.gDrop = function () { VI.dlg.close(); resolve(next()); };
      act.gSave = function () { saveDlg(function () { resolve(next()); }); };
    });
  }
  function fresh() { if (curQ) history.replaceState(null, '', '#/vypocet'); curQ = new URLSearchParams(''); }
  function flow(fn) { return guard(function () { return Promise.resolve(fn()).then(function () { fresh(); draw(); }); }).catch(function (e) { VI.toast(e.message); draw(); }); }
  // opened from a job: its calculations, or a new one linked to it
  function pickForJob(job) {
    return VI.api('GET', 'calcs?job=' + job).then(function (list) {
      if (!list.length) {
        if (!PROJ.id && PROJ.dirty && hasAny()) {
          draw();
          VI.openDlg('<div class="in"><h2>Розрахунок для заявки №' + job + '</h2><p style="margin:0">У цієї заявки ще немає розрахунку. На пристрої є незбережена чернетка.</p>' +
            '<div class="btns"><button type="button" class="btn" data-act="pjNew">Почати новий</button><button type="button" class="btn primary" data-act="pjLink">Привʼязати чернетку</button></div></div>');
          var act = VI.getAct();
          act.pjNew = function () { VI.dlg.close(); return jobLink(job).then(function (l) { newCalc(l); fresh(); draw(); }); };
          act.pjLink = function () { VI.dlg.close(); return jobLink(job).then(function (l) { Object.assign(PROJ, l); PROJ.sig = null; fresh(); touched(); return autosave(); }).then(function () { draw(); }); };
          return;
        }
        return flow(function () { return jobLink(job).then(newCalc); });
      }
      if (list.length === 1 && !(PROJ.dirty && !PROJ.id && hasAny())) return flow(function () { return openCalc(list[0].id); });
      draw();
      VI.openDlg('<div class="in"><h2>Розрахунки заявки №' + job + '</h2>' + VI.calcList(list).replace(/<a class="li" href="#\/vypocet\?calc=(\d+)"/g, '<a class="li" href="#/vypocet?calc=$1" data-close') +
        '<div class="btns"><button type="button" class="btn" data-close>Закрити</button><a class="btn primary" href="#/vypocet?job=' + job + '&new=1" data-close>Новий розрахунок</a></div></div>');
    });
  }
  // the server copy is newer than ours (someone else saved): take it if we changed nothing
  function refresh() {
    if (!PROJ.id || saving) return Promise.resolve();
    return VI.api('GET', 'calcs/' + PROJ.id).then(function (k) {
      if (k.ver === PROJ.ver) { PROJ.report_at = k.report_at; PROJ.public_token = k.public_token; return; }
      if (!PROJ.dirty) { useCalc(k); VI.toast('Завантажено свіжу версію: ' + (k.updated_by_name || 'хтось') + ' змінив розрахунок'); }
      else PROJ.conflict = { who: k.updated_by_name, at: k.updated_at, ver: k.ver };
      projStore(); if (onCalc()) draw();
    }, function (e) {
      if (e.status === 404) { PROJ = { title: PROJ.title, dirty: true }; projStore(); VI.toast('Цей розрахунок видалили — дані лишилися як чернетка'); if (onCalc()) draw(); }
    });
  }
  function hhmmOf(utc) { var d = new Date(String(utc || '').replace(' ', 'T') + 'Z'); return isNaN(d) ? '' : (d.toDateString() === new Date().toDateString() ? '' : d.getDate() + '.' + (d.getMonth() + 1) + '. ') + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function statusText(state) {
    if (state === 'saving') return 'Зберігаю…';
    if (PROJ.conflict) return '<span style="color:#B42318">Не збережено — розрахунок щойно змінили</span>';
    if (PROJ.error) return '<span style="color:#B42318">Не збережено: ' + esc(PROJ.error) + '</span>';
    if (!linked()) return PROJ.dirty && hasAny() ? 'Чернетка лише на цьому пристрої' : 'Новий розрахунок';
    if (!PROJ.id) return PROJ.dirty ? 'Зберігаю…' : 'Збережеться після першої зміни';
    return PROJ.dirty ? 'Є зміни — зберігаю…' : 'Збережено ' + hhmmOf(PROJ.saved);
  }
  function paintStatus(state) { var el = document.getElementById('cpStat'); if (el && onCalc()) el.innerHTML = statusText(state); }
  function paintBar() { var el = document.getElementById('cproj'); if (el && onCalc()) el.outerHTML = projBar(); }
  function projBar() {
    var sub = [PROJ.client_name, PROJ.job_id ? '№' + PROJ.job_id + (PROJ.job_title ? ' ' + PROJ.job_title : '') : ''].filter(Boolean).join(' · ');
    var html = '<section class="card" id="cproj" style="gap:8px;padding:12px 14px"><div class="row-between" style="align-items:center;gap:8px"><span class="grow" style="min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(PROJ.id || linked() ? PROJ.title || defaultTitle() : 'Чернетка') + '</b>' +
      '<span class="small muted">' + (sub ? esc(sub) + ' · ' : '') + '<span id="cpStat">' + statusText() + '</span></span></span>' +
      (PROJ.id ? '<button type="button" class="icon-btn" data-act="projEdit" aria-label="Назва, клієнт, заявка">' + icon('edit', 18) + '</button>' : '') + '</div>' +
      '<div class="chips"><button type="button" class="pill" data-act="projList">' + icon('doc', 16) + ' Проєкти</button>' +
      (!PROJ.id ? '<button type="button" class="pill" data-act="projSave">Зберегти</button>' : '') +
      '<button type="button" class="pill" data-act="projDoc">Документ' + (PROJ.report_at ? ' TZ-' + PROJ.id : '') + '</button>' +
      (planDrawn() ? '<button type="button" class="pill" data-act="projDxf">Креслення DXF</button>' : '') +
      '<button type="button" class="pill" data-act="projNew">+ Новий</button></div>';
    if (PROJ.conflict) {
      html += '<div class="card warn" style="padding:10px 12px;gap:6px"><b>' + esc(PROJ.conflict.who || 'Хтось інший') + ' змінив цей розрахунок' + (PROJ.conflict.at ? ' о ' + hhmmOf(PROJ.conflict.at) : '') + '</b>' +
        '<span class="small">Ваші зміни на цьому пристрої ще не збережено. Відкрийте свіжу версію (ваші зміни пропадуть) або збережіть свою поверх.</span>' +
        '<div class="btns"><button type="button" class="btn sm" data-act="projReload">Відкрити свіжу</button><button type="button" class="btn sm danger" data-act="projOverwrite">Зберегти мою</button></div></div>';
    }
    return html + '</section>';
  }
  // title + client + job; for a new project it creates it, for a saved one it renames / relinks
  function saveDlg(after) {
    return Promise.all([VI.api('GET', 'clients').catch(function () { return []; }), VI.api('GET', 'jobs?status=new').catch(function () { return []; }), VI.api('GET', 'jobs?status=planned').catch(function () { return []; })]).then(function (r) {
      var clients = r[0] || [], jobs = (r[1] || []).concat(r[2] || []);
      if (PROJ.job_id && !jobs.some(function (j) { return j.id === PROJ.job_id; })) jobs.unshift({ id: PROJ.job_id, title: PROJ.job_title, client_name: PROJ.client_name });
      if (PROJ.client_id && !clients.some(function (c) { return c.id === PROJ.client_id; })) clients.unshift({ id: PROJ.client_id, name: PROJ.client_name });
      VI.openDlg('<form><h2>' + (PROJ.id ? 'Розрахунок' : 'Зберегти розрахунок') + '</h2>' + fld('Назва', 'title', PROJ.title || defaultTitle(), 'text', 'required maxlength="120"') +
        '<label class="f">Заявка<select name="job_id"><option value="">— без заявки —</option>' + jobs.map(function (j) { return '<option value="' + j.id + '"' + (j.id === PROJ.job_id ? ' selected' : '') + '>№' + j.id + ' ' + esc([j.client_name, j.title].filter(Boolean).join(' · ')) + '</option>'; }).join('') + '</select></label>' +
        '<label class="f">Клієнт (якщо без заявки)<select name="client_id"><option value="">— без клієнта —</option>' + clients.map(function (c) { return '<option value="' + c.id + '"' + (c.id === PROJ.client_id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
        '<span class="hint">Розрахунок бачить уся команда. Привʼязаний до заявки — він видно в ній і в картці клієнта.</span>' +
        VI.dlgButtons(PROJ.id ? 'Зберегти' : 'Зберегти в базі', PROJ.id ? '<button type="button" class="btn danger" data-act="projDel">Видалити</button>' : '') + '</form>', function (fd) {
        var title = String(fd.get('title') || '').trim(), job = Number(fd.get('job_id')) || null, client = job ? null : Number(fd.get('client_id')) || null;
        var jobRow = jobs.find(function (j) { return j.id === job; }), cl = clients.find(function (c) { return c.id === client; });
        if (!PROJ.id) {
          return VI.api('POST', 'calcs', { title: title, job_id: job, client_id: client, data: dataOf() }).then(function (k) {
            PROJ = { id: k.id, title: title, job_id: k.job_id, client_id: k.client_id, ver: k.ver, saved: k.updated_at, job_title: jobRow ? jobRow.title : '', client_name: jobRow ? jobRow.client_name : cl ? cl.name : '' };
            PROJ.sig = sig(dataOf()); PROJ.dirty = false; projStore();
            VI.toast('Збережено в базі — бачить уся команда');
            if (after) return after(); fresh(); draw();
          });
        }
        return autosave().then(function () { return VI.api('PATCH', 'calcs/' + PROJ.id, { title: title, job_id: job, client_id: client, ver: PROJ.ver }); }).then(function (k) {
          PROJ.title = title; PROJ.ver = k.ver; PROJ.saved = k.updated_at; PROJ.job_id = k.job_id; PROJ.client_id = k.client_id;
          PROJ.job_title = jobRow ? jobRow.title : ''; PROJ.client_name = jobRow ? jobRow.client_name : cl ? cl.name : '';
          projStore(); VI.toast('Збережено'); fresh(); draw();
        });
      });
    });
  }
  function projListDlg() {
    return VI.api('GET', 'calcs').then(function (list) {
      function body(f) {
        f = (f || '').toLowerCase();
        var l = list.filter(function (k) { return !f || [k.title, k.client_name, k.job_title, k.job_address].join(' ').toLowerCase().indexOf(f) >= 0; });
        return l.length ? VI.calcList(l).replace(/<a class="li" href="#\/vypocet\?calc=(\d+)"/g, '<a class="li" href="#/vypocet?calc=$1" data-close') : '<div class="empty">Нічого не знайдено</div>';
      }
      VI.openDlg('<div class="in"><h2>Розрахунки</h2>' + (list.length > 5 ? '<input type="search" id="cpq" placeholder="Пошук: назва, клієнт, адреса" autocomplete="off">' : '') +
        '<div class="pick" id="cpl">' + (list.length ? body('') : '<div class="empty">Ще немає збережених розрахунків</div>') + '</div>' +
        '<div class="btns"><button type="button" class="btn" data-close>Закрити</button><button type="button" class="btn primary" data-act="projNew">+ Новий</button></div></div>');
      var q = document.getElementById('cpq');
      if (q) q.oninput = function () { document.getElementById('cpl').innerHTML = body(q.value); };
    });
  }
  function projActs() {
    return {
      projList: function () { return projListDlg(); },
      projSave: function () { return saveDlg(); },
      projEdit: function () { return saveDlg(); },
      projNew: function () { if (VI.dlg.open) VI.dlg.close(); return flow(function () { newCalc({}); }); },
      projDel: function () {
        VI.confirmDlg('Видалити розрахунок «' + (PROJ.title || '') + '»? Посилання на документ для клієнта перестане працювати.', 'Видалити', function () {
          return VI.api('DELETE', 'calcs/' + PROJ.id).then(function () { newCalc({}); VI.toast('Розрахунок видалено'); fresh(); draw(); });
        });
      },
      projReload: function () { var id = PROJ.id; PROJ.conflict = null; PROJ.dirty = false; return openCalc(id).then(function () { VI.toast('Відкрито свіжу версію'); draw(); }); },
      projOverwrite: function () { PROJ.conflict = null; return autosave('overwrite').then(function (ok) { if (ok) VI.toast('Вашу версію збережено'); draw(); }); },
      projDoc: function () { return reportDlg(); },
      projDxf: function () { return dxfExport(); },
      costSrc: function (el) { if (!S.cost) S.cost = costDefaults(); C().src = el.dataset.v; save(); draw(); },
      costFirm: function () {
        var o = {};
        Object.keys(C().price).forEach(function (k) { if (setVal(C().price, k)) o[k] = Number(C().price[k]); });
        var merged = Object.assign(firmEnergy(), o);
        return VI.api('PATCH', 'settings', { energy: merged }).then(function (ns) { var me = VI.me(); if (me) me.settings = ns; C().price = {}; save(); VI.toast('Ціни збережено як типові для фірми'); draw(); });
      },
      calFirm: function () { return calFirmDlg(); }
    };
  }

  // ======================================================================
  // DOCUMENT «Technická zpráva – výpočet» — Czech, from the results; stored as a snapshot on the server
  // ======================================================================
  var NORMS_CZ = {
    loss: ['ČSN EN 12831-1 Energetická náročnost budov – Metoda výpočtu tepelného výkonu – Část 1: Tepelný výkon pro vytápění', 'ČSN 73 0540-2 Tepelná ochrana budov – Část 2: Požadavky'],
    heat: ['ČSN EN 442-2 Otopná tělesa – Část 2: Zkušební metody a hodnocení', 'ČSN 06 0310 Tepelné soustavy v budovách – Projektování a montáž'],
    floor: ['ČSN EN 1264 Zabudované vytápěcí a chladicí systémy s vodou jako teplonosnou látkou', 'ČSN EN 1264-4 Zabudované vodní velkoplošné otopné a chladicí soustavy – Část 4: Instalace'],
    ins: ['ČSN EN ISO 6946 Stavební prvky a stavební konstrukce – Tepelný odpor a součinitel prostupu tepla – Výpočtová metoda', 'ČSN EN ISO 13370 Tepelné chování budov – Přenos tepla zeminou – Výpočtové metody', 'ČSN 73 0540-2 Tepelná ochrana budov – Část 2: Požadavky', 'ČSN 38 3350 Zásobování teplem – Všeobecné zásady (denostupňová metoda)'],
    exp: ['ČSN 06 0830 Tepelné soustavy v budovách – Zabezpečovací zařízení'],
    water: ['ČSN 75 5455 Výpočet vnitřních vodovodů', 'ČSN EN 806-3 Vnitřní vodovod pro rozvod vody určené k lidské spotřebě – Část 3: Dimenzování potrubí – Zjednodušená metoda', 'Vyhláška č. 193/2007 Sb. (izolace rozvodů tepla a teplé vody)'],
    sewer: ['ČSN EN 12056-2 Vnitřní kanalizace – Gravitační systémy – Část 2: Odvádění splaškových odpadních vod – Navrhování a výpočet', 'ČSN 75 6760 Vnitřní kanalizace'],
    boiler: ['ČSN 06 0320 Tepelné soustavy v budovách – Příprava teplé vody – Navrhování a projektování'],
    cost: ['ČSN 38 3350 Zásobování teplem – Všeobecné zásady (denostupňová metoda)', 'ČSN EN 14825 Tepelná čerpadla – Sezónní topný faktor (SCOP)'],
    tc: ['ČSN EN 14825 Tepelná čerpadla – Sezónní topný faktor (SCOP)', 'ČSN EN 15316-4-2 Energetická náročnost budov – Soustavy tepelných čerpadel (metoda teplotních tříd)', 'ČSN 38 3350 Zásobování teplem – Všeobecné zásady (denostupňová metoda)', 'Cenové rozhodnutí ERÚ – podmínky distribuční sazby D57d'],
    gas: ['TPG 704 01 Odběrná plynová zařízení a spotřebiče na plynná paliva v budovách', 'ČSN EN 1775 Zásobování plynem – Plynovody v budovách', 'Vyhláška č. 34/2016 Sb. o čištění, kontrole a revizi spalinové cesty'],
    rain: ['ČSN 75 9010 Vsakovací zařízení srážkových vod', 'TNV 75 9011 Hospodaření se srážkovými vodami', 'ČSN EN 16941-1 Zařízení pro využití nepitné vody na místě – Část 1: Využití srážkové vody', 'ČSN EN 1717 Ochrana proti znečištění pitné vody', 'Vyhláška č. 501/2006 Sb. o obecných požadavcích na využívání území'],
    cov: ['ČSN EN 12566-3 Malé čistírny odpadních vod do 50 EO – Domovní čistírny', 'ČSN 75 6402 Čistírny odpadních vod do 500 ekvivalentních obyvatel', 'ČSN 75 6081 Žumpy', 'Nařízení vlády č. 401/2015 Sb. a č. 57/2016 Sb. (emisní limity)', 'Zákon č. 254/2001 Sb. o vodách']
  };
  var HEAT_INPUT_CZ = { simple: 'hlavní potrubí s odbočkami k tělesům', manifold: 'rozdělovač – každé těleso samostatným potrubím', sections: 'větvený rozvod po úsecích (T-kusy)' };
  function reportParts() {
    var hr = calcHeat(), list = [];
    if (hr.rooms.length) list.push(['loss', 'Тепловтрати по кімнатах', true]);
    if (hr.totalRad > 0 || hr.totalEl > 0) list.push(['heat', 'Опалення: радіатори, труби, вирівнювання клапанів', true]);
    if (hr.totalFl > 0) list.push(['floor', 'Тепла підлога', true]);
    if (hr.totalRad > 0 && expNeed()) list.push(['exp', 'Розширювальний бак опалення', true]);
    if (hasData('water')) list.push(['water', 'Водопровід', true]);
    if (hasData('sewer')) list.push(['sewer', 'Каналізація', true]);
    if (hr.rooms.length || model('bojler') || S.mode === 'boiler') list.push(['boiler', 'Гаряча вода (бойлер)', hasData('boiler') || S.mode === 'boiler']);
    if (calcCost().lossKw > 0) list.push(['cost', 'Вартість опалення за рік і окупність', S.mode === 'cost' || !!S.cost]);
    var iv = planDrawn() ? insVariants() : null;
    if (iv && iv.list.some(function (x) { return x.rows.length; })) list.push(['ins', 'Варіанти утеплення: кВт, гроші за рік, окупність', iv.list.some(function (x) { return x.rows.some(function (r) { return r.inv > 0; }); })]);
    var seen = (S.tools && S.tools.seen) || {};
    if ((hr.total > 0 || num(S.tools.tc.loss, 0) > 0) && (seen.tc || model('tcModel'))) list.push(['tc', 'Тепловий насос: бівалентність, тариф D57d', !!seen.tc]);
    if (gasCalc()) list.push(['gas', 'Газопровід і відвід спалин', true]);
    if (rainCalc()) list.push(['rain', 'Дощова вода: бак і відведення в ґрунт', true]);
    if (seen.cov) list.push(['cov', 'Стоки без каналізації: ЧОВ, септик, вигрібна яма', true]);
    var anyFx = S.heat.rooms.some(function (r) { return Object.keys(roomFx(r)).length; });
    if (planDrawn()) {
      list.push(['plan_heat', 'Креслення: план поверхів з опаленням', hr.totalRad > 0 || hr.totalFl > 0]);
      if (anyFx) list.push(['plan_water', 'Креслення: вода й каналізація на плані', true]);
      if (anyFx) list.push(['axo', 'Аксонометрія води й каналізації', true]);
    } else if (hr.rooms.length && S.plan && levels().length) {
      if (hr.totalRad > 0 || hr.totalFl > 0) list.push(['svg_heat', 'Схема опалення', true]);
      if (anyFx) list.push(['svg_water', 'Схема водопроводу', false]);
    }
    if (['water', 'sewer', 'heat', 'floor'].some(hasData)) list.push(['mat', 'Специфікація матеріалу (без цін)', false]);
    return list;
  }
  function svgUrl(svg) {
    if (!/<svg[\s>]/.test(svg)) return null;
    if (svg.indexOf('xmlns=') < 0) svg = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
  }
  function svgData(layer) { return svgUrl(planSvg({ cz: true, layer: layer })); }
  // the plan is drawn from sizes: the document gets real floor plans (no photo underlay) and the axonometry
  function planDrawn() { return wizOn() && geoRooms().length > 0; }
  function planDocImages(sel) {
    var RT = planRoutes(), out = [], names = {}, p = P(), one = p.kind === 'flat' && levels().length === 1;
    S.heat.rooms.forEach(function (r) { names[r.id] = roomCz(r.name); });
    // the legend lists what is drawn: the kinds of heaters in the rooms, the source and the devices placed on the plan
    var hk = {}, placed = {};
    geoRooms().forEach(function (r) { hk[heatKind(r)] = 1; });
    eqAll().forEach(function (e) { placed[e.k] = 1; });
    var LEG = {
      heat: [['supply', 'přívod otopné vody'], ['return', 'zpátečka'], ['rad', 'otopné těleso (typ-výška×délka)']]
        .concat(hk.ladder ? [['ladder', 'koupelnový žebřík']] : [], hk.conv ? [['conv', 'konvektor']] : [], hk.el ? [['el', 'elektrické těleso (bez napojení na ÚT)']] : [], hk.floor || hk.both ? [['fh', 'podlahové topení']] : [])
        .concat(central() ? [] : [['boiler', 'zdroj tepla – ' + VP.SRC[srcKind()].cz.toLowerCase() + ' (' + srcLab(true) + ')']])
        .concat(['mfh', 'mff', 'tank', 'buf', 'exp', 'hs', 'hpo'].filter(function (k) { return placed[k]; }).map(function (k) { return ['eq:' + k, VP.EQ[k].cz.toLowerCase() + ' (' + VP.EQ[k].lab[1] + ')']; }))
        .concat([['out', 'obvodová stěna'], ['nb', 'stěna k sousedům / nevytápěnému']]),
      water: [['cold', 'studená voda'], ['hot', 'teplá voda'], ['sewer', 'kanalizace (spád ke stoupačce)'], ['stack', 'stoupačka DN 110'], ['meter', 'vodoměr'], ['fx', 'zařizovací předměty']]
        .concat(['flt', 'prv', 'mfw', 'tank'].filter(function (k) { return placed[k]; }).map(function (k) { return ['eq:' + k, VP.EQ[k].cz.toLowerCase() + ' (' + VP.EQ[k].lab[1] + ')']; }))
    };
    var foot = 'Světlé rozměry v mm. Trasy potrubí jsou schematické – přesné vedení se upřesní při montáži.';
    levels().forEach(function (l) {
      if (!VP.onLevel(S.heat.rooms, l).length) return;
      var where = one ? 'bytu' : l === -1 ? 'suterénu' : (l + 1) + '. NP';
      if (sel.indexOf('plan_heat') >= 0) {
        var th = 'Půdorys ' + where + ' – vytápění';
        out.push({ svg: svgUrl(VP.drawPlan(S.heat.rooms, Object.assign({ level: l, width: 760, doc: true, cz: true, ctx: planCtx(), names: names, legend: LEG.heat, foot: foot }, overlay(l, 'heat', RT, true, true)))), title: th });
      }
      if (sel.indexOf('plan_water') >= 0) {
        var w = overlay(l, 'water', RT, true), k = overlay(l, 'sewer', RT, true);
        if (!w.lines.length && !k.lines.length) return;
        var tw = 'Půdorys ' + where + ' – vodovod a kanalizace';
        out.push({ svg: svgUrl(VP.drawPlan(S.heat.rooms, { level: l, width: 760, doc: true, cz: true, ctx: planCtx(), names: names, legend: LEG.water, foot: foot, lines: k.lines.concat(w.lines), marks: k.marks.concat(w.marks), hatch: {} })), title: tw });
      }
    });
    if (sel.indexOf('axo') >= 0 && (RT.water.length || RT.sewer.length)) out.push({ svg: svgUrl(isoSvg(RT, true, 760, '', 70)), title: 'Axonometrie – vodovod a kanalizace (schéma, bez měřítka)' });
    return out.filter(function (x) { return x.svg; });
  }
  // ---- floor plans as DXF (AutoCAD R12) for the designer: one plan per storey and system, side by side, with layers ----
  function dxfSheets() {
    var RT = planRoutes(), p = P(), one = p.kind === 'flat' && levels().length === 1, hr = calcHeat(), heat = hr.totalRad > 0 || hr.totalFl > 0, out = [];
    levels().forEach(function (l) {
      if (!VP.onLevel(S.heat.rooms, l).length) return;
      var where = one ? 'bytu' : l === -1 ? 'suterénu' : (l + 1) + '. NP', n = out.length;
      if (heat) { var h = overlay(l, 'heat', RT, true, true); out.push({ level: l, title: 'Půdorys ' + where + ' – vytápění', lines: h.lines, marks: h.marks, hatch: h.hatch }); }
      var w = overlay(l, 'water', RT, true), k = overlay(l, 'sewer', RT, true);
      if (w.lines.length || k.lines.length) out.push({ level: l, title: 'Půdorys ' + where + ' – vodovod a kanalizace', lines: k.lines.concat(w.lines), marks: k.marks.concat(w.marks) });
      if (out.length === n) out.push({ level: l, title: 'Půdorys ' + where, lines: [], marks: [] });
    });
    return out;
  }
  function dxfExport() {
    if (!planDrawn()) throw new Error('Спершу намалюйте план з розмірів — вкладка «План будинку»');
    var names = {}, me = VI.me() || {}, st = me.settings || {}, d = new Date();
    S.heat.rooms.forEach(function (r) { names[r.id] = roomCz(r.name); });
    var txt = VP.toDxf(S.heat.rooms, dxfSheets(), { names: names, ctx: planCtx(), stamp: { firm: st.firm || 'Váš Instalatér', object: [PROJ.client_name, PROJ.job_address].filter(Boolean).join(', ') || PROJ.title || '', date: d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear(), author: (me.user && me.user.name) || st.owner_name || '', number: PROJ.id ? 'TZ-' + PROJ.id : '' } });
    // Назва файлу лише латиницею: CAD-програми й Windows з чеською локаллю не завжди беруть кирилицю.
    var TR = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia', ы: 'y', э: 'e', ё: 'e', ъ: '' };
    var base = String(PROJ.title || defaultTitle() || 'pudorys').replace(/[А-ЯЁЄІЇҐа-яёєіїґ]/g, function (c) { var l = c.toLowerCase(), t = TR[l] || ''; return c === l ? t : t.charAt(0).toUpperCase() + t.slice(1); }).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'pudorys';
    var url = URL.createObjectURL(new Blob([txt], { type: 'application/dxf' })), a = document.createElement('a');
    a.href = url; a.download = base + '.dxf'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
    VI.toast('Креслення DXF збережено: шари стін, труб, приладів і розмірів');
  }
  function fxCountsAll() {
    var W = S.water, out = {};
    if (W.input === 'manifold') (W.lines || []).forEach(function (l) { if (FXK[l.fx]) out[l.fx] = (out[l.fx] || 0) + 1; });
    else if (W.input === 'sections') W.sections.forEach(function (s) { Object.keys(s.fx || {}).forEach(function (k) { if (FXK[k] && num(s.fx[k], 0) > 0) out[k] = (out[k] || 0) + num(s.fx[k], 0); }); });
    else Object.keys(W.simple.fx).forEach(function (k) { if (FXK[k] && W.simple.fx[k] > 0) out[k] = W.simple.fx[k]; });
    return out;
  }
  function pipeCz(m, sz) { return m.cz + ' ' + dimName(m, sz); }
  // ---- numbered pipe sections for the document (as in TechCON: úsek, Q, flow, pipe, L, v, R, Δp) ----
  function lcFirst(t) { t = String(t || ''); return /^\p{Lu}{2}/u.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); }   // «WC» stays
  function secCz(name) {
    var t = String(name || '');
    if (t === 'Від котла до 1-го трійника') return 'Zdroj tepla – 1. odbočka';
    if (t === 'Від лічильника до 1-го трійника') return 'Vodoměr – 1. odbočka';
    var m = t.match(/^Стояк → (.+)$/);
    if (m) { var l = m[1] === 'Підвал' ? -1 : parseInt(m[1], 10) - 1; return 'Stoupačka → ' + (isFinite(l) ? levelCz(l) : m[1]); }
    m = t.match(/^До: (.+)$/);
    if (m) return 'Odbočka – ' + roomCz(m[1]);
    return roomCz(t);
  }
  function heatSecTable(hr) {
    var H = S.heat, m = MAT[H.mat] || MAT.multi, rows = [], n = 0, K = 2 * 1.3;
    function row(name, w, ql, sz, L, v, r) { n++; rows.push([String(n), name, czInt(w), czInt(ql * 3600), dimName(m, sz), d1(L), d2(v), czInt(r), d2(r * L * K / 1000)]); }
    if (H.input === 'simple' && hr.main && hr.branches) {
      row('Zdroj tepla – hlavní rozvod', hr.totalRad, hr.qAll, hr.main.sz, hr.Lmain, hr.vMain, hr.rMain);
      hr.branches.forEach(function (b) { row('Připojení tělesa – ' + roomCz(b.name) + (b.n > 1 ? ' (' + b.n + ' tělesa, údaje na 1)' : ''), b.w, b.ql, b.sz, b.len, b.v, b.r); });
    } else if (H.input === 'manifold' && hr.groups) {
      hr.groups.forEach(function (g) {
        row('Zdroj tepla – rozdělovač' + (hr.per ? ' (' + levelCz(num(g.g, 0)) + ')' : ''), g.w, g.q, g.main.sz, g.L, g.v, g.r);
        hr.branches.filter(function (b) { return b.g === g.g; }).forEach(function (b) { row('Rozdělovač – ' + roomCz(b.name) + (b.n > 1 ? ' (' + b.n + ' tělesa, údaje na 1)' : ''), b.w, b.ql, b.sz, b.len, b.v, b.r); });
      });
    } else if (hr.info) {
      H.sections.forEach(function (sc) { var i = hr.info[sc.id]; if (i && i.w > 0) row(secCz(sc.name), i.w, i.ql, i.sz, num(sc.length, 0), i.v, i.r); });
    }
    return rows.length ? { caption: 'Dimenzování otopné soustavy po úsecích (Δp = R·L·2 pro přívod a zpátečku + 30 % místní odpory)', head: ['Úsek', 'Popis', 'Q W', 'Průtok l/h', 'Potrubí', 'L m', 'v m/s', 'R Pa/m', 'Δp kPa'],
      num: [true, false, true, true, false, true, true, true, true], rows: rows } : null;
  }
  function waterSecTable() {
    var W = S.water, M = waterMats(), rows = [], n = 0;
    function row(name, q, mat, sz, L, t) { n++; var v = vel(q, idOf(sz)), r = rPerM(q, idOf(sz), t, mat.eps); rows.push([String(n), name, d2(q), dimName(mat, sz), d1(L), d2(v), czInt(r), d2(r * L * 1.3 / 1000)]); }
    if (W.input === 'sections' && W.sections.length) {
      var rs = calcWaterSections();
      W.sections.forEach(function (sc) {
        var i = rs.info[sc.id]; if (!i || !(i.qC > 0)) return;
        row(secCz(sc.name) + ' – SV', i.qC, M.cold, i.c, num(sc.length, 0), 10);
        if (i.h && i.qH > 0) row(secCz(sc.name) + ' – TV', i.qH, M.hot, i.h, num(sc.length, 0), 55);
      });
    } else if (W.input === 'manifold') {
      var rm = calcWaterManifold();
      (rm.groups || []).forEach(function (g) {
        var lab = 'Vodoměr – rozdělovač' + (rm.per ? ' (' + levelCz(num(g.g, 0)) + ')' : '');
        row(lab + ' – SV', g.qC, M.cold, g.c.sz, g.L, 10);
        if (g.h) row(lab + ' – TV', g.qH, M.hot, g.h.sz, g.L, 55);
      });
      (rm.rows || []).forEach(function (x) {
        var lab = 'Rozdělovač – ' + (x.l.name ? roomCz(x.l.name) + ', ' + lcFirst(FX_CZ[x.l.fx] || x.f.ua) : FX_CZ[x.l.fx] || x.f.ua);
        row(lab + ' – SV', x.f.qa, M.cold, x.c, num(x.l.len, 5), 10);
        if (x.h) row(lab + ' – TV', x.f.qa, M.hot, x.h, num(x.l.len, 5), 55);
      });
    } else {
      var sm = calcWaterSimple();
      if (sm.mainC) {
        row('Hlavní rozvod – SV', sm.qC, M.cold, sm.mainC.sz, num(W.simple.main, 10), 10);
        if (sm.mainH) row('Hlavní rozvod – TV', sm.qH, M.hot, sm.mainH.sz, num(W.simple.main, 10), 55);
      }
    }
    return rows.length ? { caption: 'Dimenzování vodovodu po úsecích (SV – studená, TV – teplá voda; Δp = R·L + 30 % místní odpory)', head: ['Úsek', 'Popis', 'QD l/s', 'Potrubí', 'L m', 'v m/s', 'R Pa/m', 'Δp kPa'],
      num: [true, false, true, false, true, true, true, true], rows: rows } : null;
  }
  // compositions of the constructions from layers (ČSN EN ISO 6946) vs requirements of ČSN 73 0540-2
  function layTables() {
    var p = P(), out = [];
    Object.keys(LAY_EL).forEach(function (k) {
      var u = layU(k); if (!u) return;
      var rows = u.rows.map(function (x) { return [x.cz, d1(x.d * 100), String(Math.round(x.lam * 1000) / 1000).replace('.', ','), d2(x.R)]; });
      rows.unshift(['Odpor při přestupu tepla Rsi', '', '', d2(u.Rsi)]);
      rows.push(['Odpor při přestupu tepla Rse', '', '', d2(u.Rse)]);
      out.push({ caption: 'Skladba: ' + LAY_CZ[k] + ' – U = ' + d2(u.U) + ' W/(m²·K), požadavek UN = ' + d2(VP.UN[k][0]) + ', doporučeno ' + d2(VP.UN[k][1]) + (u.U <= VP.UN[k][0] + 1e-9 ? ' – vyhovuje' : ' – nevyhovuje požadavku'),
        head: ['Vrstva (od interiéru)', 'd cm', 'λ W/(m·K)', 'R m²K/W'], num: [false, true, true, true], rows: rows, foot: ['Celkem RT', '', '', d2(u.R)] });
    });
    return out;
  }
  function hotWaitTable() {
    var w = hotWait();
    if (!w.length) return null;
    return { caption: 'Doba dodávky teplé vody k výtokům bez cirkulace (objem potrubí ÷ jmenovitý výtok QA)', head: ['Výtok', 'Délka TV m', 'Objem l', 'Doba s', 'Hodnocení'], num: [false, true, true, true, false],
      rows: w.map(function (r) { return [(r.name ? roomCz(r.name) + ' – ' + lcFirst(r.cz) : r.cz) + (r.n > 1 ? ' (' + r.n + '×)' : ''), d1(r.len), d1(r.V), String(Math.round(r.t)), r.bad ? 'nad ' + WAIT_T + ' s – doporučena cirkulace' : r.big ? 'nad ' + WAIT_V + ' l' : 'vyhovuje']; }) };
  }

  function buildReport(sel, meta) {
    var on = function (k) { return sel.indexOf(k) >= 0; };
    var hr = calcHeat(), H = S.heat, mH = MAT[H.mat] || MAT.multi;
    if ((on('heat') || on('svg_heat')) && num(H.tf, 70) <= num(H.tr, 55)) throw new Error('У «Опаленні» подача має бути вища за зворот (зараз ' + num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C) — виправте, тоді складіть документ');
    var sections = [], norms = [], scope = [], basis = ['Údaje o objektu (plochy, výšky, konstrukce, zařizovací předměty) zjištěné na místě nebo sdělené objednatelem.'];
    var addNorms = function (k) { (NORMS_CZ[k] || []).forEach(function (n) { if (norms.indexOf(n) < 0) norms.push(n); }); };
    var detail = hr.rooms.some(function (x) { return isDetail(x.r); }), quick = hr.rooms.some(function (x) { return !isDetail(x.r); });

    if (on('loss')) {
      scope.push('Tepelné ztráty místností a objektu'); addNorms('loss');
      basis.push('Výpočtová venkovní teplota θe = ' + czT(tOut()) + ' °C (' + cityOf()[0] + ', ČSN 38 3350 / ČSN EN 12831-1, národní příloha); vnitřní teploty podle účelu místností.');
      var area = 0, rows = hr.rooms.map(function (x) {
        var a = num(x.r.area, 0); area += a;
        var how = x.mode === 'only' ? 'podlahové topení' : x.mode === 'both' ? 'podlahové topení + těleso' : x.el > 0 ? 'elektrické těleso' : x.rad > 0 ? 'otopné těleso' : '—';
        return [roomCz(x.r.name), levelCz(rLevel(x.r)), d1(a), String(num(x.r.t, 20)).replace('.', ','), czInt(x.q), a > 0 ? czInt(x.q / a) : '—', how, isGeo(x.r) ? 'z půdorysu' : isDetail(x.r) ? 'podrobně' : 'měrná ztráta'];
      });
      var sec = {
        h: 'Tepelné ztráty objektu',
        p: ['Tepelný výkon pro vytápění je stanoven pro každou místnost jako součet ztráty prostupem tepla konstrukcemi, ztráty tepelnými vazbami a ztráty větráním. ' +
          (quick ? 'U místností bez zadaných konstrukcí je ztráta stanovena orientačně z měrné tepelné ztráty podle typu a stavu budovy (W/m²), přepočtené na výšku místnosti a rozdíl teplot.' : '')],
        kv: [['Výpočtová venkovní teplota θe', czT(tOut()) + ' °C (' + cityOf()[0] + ')'], ['Tepelné ztráty celkem', d1(hr.total / 1000) + ' kW'], ['Vytápěná plocha', d1(area) + ' m²'], ['Průměrná měrná ztráta', area > 0 ? czInt(hr.total / area) + ' W/m²' : '—'],
          ['Doporučený výkon zdroje tepla', d1(hr.boilerKw) + ' kW (ztráty + 10 % rezerva' + (hr.totalEl > 0 ? ', bez elektrických těles' : '') + ')']],
        tables: [{ caption: 'Tepelné ztráty po místnostech', head: ['Místnost', 'Podlaží', 'Plocha m²', 'θi °C', 'Ztráta W', 'W/m²', 'Vytápění', 'Metoda'], rows: rows, num: [false, false, true, true, true, true, false, false],
          foot: ['Celkem', '', d1(area), '', czInt(hr.total), area > 0 ? czInt(hr.total / area) : '', '', ''] }]
      };
      if (hr.rooms.some(function (x) { return isGeo(x.r); })) {
        var uu = uPlan();
        sec.kv.push(['Součinitele prostupu tepla U', 'stěny ' + d2(uu.wall) + ' · okna ' + d2(uu.win) + ' · dveře ' + d2(uu.door) + ' · strop / střecha ' + d2(uu.roof) + ' · podlaha ' + d2(uu.floor) + ' · stěny k sousedům a nevytápěným prostorům ' + d2(uu.inner) + ' W/(m²·K)']);
        sec.p.push('Plochy stěn, oken, dveří, stropů a podlah jsou odečteny z půdorysu; konstrukce sousedící s vytápěným bytem počítají s 20 °C, s nevytápěnými prostory s teplotou podle ČSN 06 0210 (schodiště, sklep, garáž, půda).');
        var gf = geoRooms().some(function (r) { var q = VP.loss(r, planCtx()); return q.gnd && q.gnd.fg2 != null; }) && VP.gndFloor(20, uu.floor, planCtx());
        if (gf && gf.fg2 != null) sec.kv.push(['Podlaha na zemině (ČSN EN 12831, ČSN EN ISO 13370)', 'fg1 = 1,45 · fg2 = ' + d2(gf.fg2) + ' (θm,e = ' + d1(gf.tm) + ' °C) · Gw = 1,0 · Uequiv = ' + d2(gf.ue) + ' W/(m²·K) pro B′ = ' + d1(gf.B) + ' m (plocha ' + czInt(gf.A) + ' m², obvod ' + d1(gf.P) + ' m)']);
        if (wallT() > 0) sec.kv.push(['Rozměry konstrukcí', 'vnější (ČSN 73 0540-4, ČSN EN ISO 13789), tloušťka obvodových stěn ' + czInt(wallT()) + ' cm, vnitřních 15 cm']);
        var slr = geoRooms().filter(function (r) { return VP.slopeOf(r); });
        if (slr.length) sec.p.push('Podkrovní místnosti se šikmým stropem (' + slr.map(function (r) { var q = VP.slopeOf(r); return roomCz(r.name) + ': nadezdívka ' + d2(q.hk) + ' m, sklon ' + czInt(q.a) + '°'; }).join('; ') + ') – šikminy jsou započteny jako střecha, pod šikminou jen nadezdívka, objem místnosti zmenšen.');
      }
      if (hr.rooms.some(function (x) { return isDetail(x.r); })) {
        var vc = ventCfg(), vOwn = hr.rooms.some(function (x) { return isDetail(x.r) && VP.nOwn(x.r) != null; });
        sec.kv.push(['Větrání (ČSN EN 12831-1)', (vc.k === 'hrv' ?
          'nucené se zpětným získáváním tepla – η = ' + czInt(vc.eta * 100) + ' %, teplota přiváděného vzduchu θrec = ' + d1(tRec()) + ' °C; přívod do obytných místností 0,5 h⁻¹, odvod z koupelny 50 m³/h a z WC 25 m³/h (převod vzduchu z okolních místností o 20 °C); infiltrace obálkou n50 = ' + d1(vc.n50) + ' h⁻¹ · fqv = 0,05' :
          'přirozené – zjednodušená metoda: nmin = 0,5 h⁻¹ v obytných a pobytových místnostech, 0 h⁻¹ v pomocných místnostech bez oken; koupelna a WC bez okna – převod vzduchu z okolních místností o 20 °C (50 / 25 m³/h)') +
          (vOwn ? '; u vybraných místností zadaná intenzita větrání' : '')]);
      }
      if (detail) {
        sec.kv.push(['Přirážka na tepelné vazby ΔUtb', String(tbU()).replace('.', ',') + ' W/(m²·K)']);
        sec.tables.push({ caption: 'Rozpis ztrát podrobně zadaných místností (W)', head: ['Místnost', 'Stěny', 'Okna', 'Střecha / strop', 'Podlaha', 'Tepelné vazby', 'Větrání', 'Celkem'], num: [false, true, true, true, true, true, true, true],
          rows: hr.rooms.filter(function (x) { return isDetail(x.r); }).map(function (x) { var p = roomLossParts(x.r); return [roomCz(x.r.name), czInt(p.wall), czInt(p.win), czInt(p.roof), czInt(p.floor), czInt(p.bridges), czInt(p.air), czInt(p.total)]; }) });
      }
      if (quick) {
        var b = BUILD.find(function (x) { return x.k === H.build; }) || BUILD[1];
        sec.kv.push(['Měrná ztráta (orientační metoda)', b.w + ' W/m² při 20 °C a výšce 2,6 m']);
      }
      sections.push(sec);
      var rc = refCalc(hr);
      if (rc.dev != null) {
        var srcCz = rc.src || 'jiný výpočet';
        sections.push({
          h: 'Porovnání s jiným výpočtem',
          p: ['Pro kontrolu byly tepelné ztráty porovnány s výpočtem stejného objektu (' + srcCz + '). Odchylka do ±10 % je u výpočtů podle ČSN EN 12831 obvyklá – vychází z rozdílných vstupů (výpočtová teplota, vnější / vnitřní rozměry, tepelné vazby, výměna vzduchu, podlaha na zemině), nikoli z chyby metody.'],
          kv: [['Celkem tento výpočet / ' + srcCz, czInt(rc.our) + ' W / ' + czInt(rc.their) + ' W (' + (rc.dev > 0 ? '+' : rc.dev < 0 ? '−' : '') + d1(Math.abs(rc.dev * 100)) + ' %)']].concat(rc.got ? [['Místnosti v toleranci ±10 %', rc.ok + ' z ' + rc.got]] : []),
          tables: rc.got ? [{ caption: 'Tepelné ztráty místností ve W: tento výpočet a ' + srcCz, head: ['Místnost', 'Tento', srcCz, 'Rozdíl'], num: [false, true, true, true],
            rows: rc.rows.filter(function (x) { return x.their; }).map(function (x) { return [roomCz(x.r.name), czInt(x.our), czInt(x.their), (x.dev > 0 ? '+' : x.dev < 0 ? '−' : '') + d1(Math.abs(x.dev * 100)) + ' %']; }),
            foot: ['Celkem', czInt(rc.our), czInt(rc.their), (rc.dev > 0 ? '+' : rc.dev < 0 ? '−' : '') + d1(Math.abs(rc.dev * 100)) + ' %'] }] : [],
          warn: rc.far ? ['Místnosti s odchylkou nad 20 % (' + rc.rows.filter(function (x) { return x.their && Math.abs(x.dev) > 0.2; }).map(function (x) { return roomCz(x.r.name); }).join(', ') + ') – ověřit vstupní údaje obou výpočtů.'] : []
        });
      }
      var lts = hr.rooms.some(function (x) { return isGeo(x.r); }) ? layTables() : [];
      if (lts.length) sections.push({ h: 'Skladby konstrukcí', p: ['Součinitel prostupu tepla U = 1 / (Rsi + Σ d/λ + Rse) podle ČSN EN ISO 6946; návrhové hodnoty λ podle ČSN 73 0540-3 a technických listů výrobců. Požadované a doporučené hodnoty UN podle ČSN 73 0540-2.'], tables: lts });
    }

    if (on('heat')) {
      scope.push('Otopná tělesa a otopná soustava'); addNorms('heat');
      var heaters = hr.rooms.filter(function (x) { return x.ht && (x.rad > 0 || x.el > 0); });
      var hs = {
        h: 'Otopná tělesa a otopná soustava',
        p: ['Výkon otopných těles je přepočten z jmenovitého výkonu při 75/65/20 °C na skutečné teploty soustavy podle ČSN EN 442-2: Φ = Φn·(ΔTln/ΔTn)^n, s logaritmickým teplotním rozdílem ΔTln a exponentem n = 1,3 (u žebříků podle výrobce).'],
        kv: [['Teplotní spád', num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C'], ['Výkon těles celkem', d1(hr.totalRad / 1000) + ' kW'], ['Způsob rozvodu', HEAT_INPUT_CZ[H.input] || HEAT_INPUT_CZ.simple],
          ['Materiál potrubí', mH.cz], ['Průtok otopné vody', d2(hr.flowM3h) + ' m³/h'], ['Dopravní výška čerpadla', '≈ ' + d1(hr.pumpKpa / 9.81) + ' m (' + Math.round(hr.pumpKpa) + ' kPa) bez odporu zdroje tepla'],
          ['Dimenzování potrubí', 'rychlost do ' + d1(num(H.vmax, 0.5)) + ' m/s, tlaková ztráta třením do ' + RMAX + ' Pa/m']],
        tables: [{ caption: 'Otopná tělesa', head: ['Místnost', 'Potřeba W', 'Těleso', 'Ks', 'Výkon při ' + num(H.tf, 70) + '/' + num(H.tr, 55) + ' °C, W'], num: [false, true, false, true, true],
          rows: heaters.map(function (x) { return [roomCz(x.r.name), czInt(x.rad || x.el), x.ht.cz || '—', String(x.n), x.ht.give ? czInt(x.ht.give * x.n) : '—']; }) }],
        warn: []
      };
      if (hr.totalEl > 0) hs.kv.push(['Elektrická tělesa (mimo zdroj)', d1(hr.totalEl / 1000) + ' kW']);
      var kt = model('kotel'), pm = model('pump');
      if (kt) hs.kv.push(['Zdroj tepla', kt.name]);
      if (pm) hs.kv.push(['Oběhové čerpadlo', pm.name]);
      var bal = balanceRows(hr);
      if (bal.length) {
        var vk = H.valve || 'ran', v = VALVES[vk], maxL = bal.reduce(function (m, x) { return Math.max(m, x.loss); }, 0);
        hs.tables.push({ caption: 'Hydraulické vyvážení – přednastavení ventilů (' + v.ua + ')', head: ['Místnost / větev', 'Průtok l/h', 'Δp na ventilu kPa', 'kv', 'Nastavení'], num: [false, true, true, true, true],
          rows: bal.map(function (x) { var dp = maxL - x.loss + DP_VALVE, kvNeed = x.ql * 3.6 / Math.sqrt(dp / 100000), ps = presetFor(v, kvNeed); return [roomCz(x.name), czInt(x.ql * 3600), d1(dp / 1000), d2(kvNeed), ps.s]; }) });
        hs.p.push('Přednastavení termostatických ventilů je určeno pro tlakový rozdíl ' + d1(DP_VALVE / 1000) + ' kPa na nejvzdálenějším tělese; hodnoty kv podle technických listů výrobce (xp = 2 K).');
      }
      var hst = heatSecTable(hr);
      if (hst) hs.tables.push(hst);
      if (hr.rooms.some(function (x) { return x.ht && x.ht.ok === false; })) hs.warn.push('Některá tělesa nepokryjí celou potřebu místnosti – doporučeno větší těleso, další těleso nebo podlahové topení.');
      if (num(H.tf, 70) <= 55 && hr.totalRad > 0) hs.p.push('Nízkoteplotní provoz (do 55 °C) je vhodný pro kondenzační kotel i tepelné čerpadlo.');
      sections.push(hs);
    }

    if (on('floor')) {
      scope.push('Podlahové vytápění'); addNorms('floor');
      var fr = calcFloor(), F = S.floor, fp = FPIPE[F.pipe] || FPIPE.pexa17;
      var fkv = [['Teplotní spád (návrh)', num(F.tf, 35) + '/' + num(F.tr, 30) + ' °C']];
      if (fr.tvMin) fkv.push(['Nejnižší teplota přívodu pro tyto místnosti', d1(fr.tvMin) + ' °C (nejnáročnější místnost při rozteči 100 mm)']);
      fkv.push(['Společná teplota zpátečky', d1(fr.tr) + ' °C'], ['Trubka', fp[1]], ['Výkon podlahového topení', d1(fr.totalQ / 1000) + ' kW']);
      if (fr.totalQd > 0) fkv.push(['Tepelný tok dolů (ztráta)', d1(fr.totalQd / 1000) + ' kW']);
      fkv.push(['Počet okruhů', String(fr.loops)], ['Délka trubek celkem', czInt(fr.totalPipe) + ' m'], ['Průtok celkem', czInt(fr.flowLs * 3600) + ' l/h'],
        ['Dopravní výška čerpadla', '≈ ' + d1(fr.pumpKpa / 9.81) + ' m'], ['Směšování', fr.mix ? 'ano – směšovací sestava (zdroj má vyšší teplotu)' : 'není potřeba']);
      var spOf = {};
      fr.rows.forEach(function (x) { spOf[x.r.id] = x.sp[0]; });
      var ftab = [{ caption: 'Místnosti s podlahovým topením (ČSN EN 1264-2, -3)', head: ['Místnost', 'Výkon W', 'q W/m²', 'Krytina R m²K/W', 'Rozteč mm', 'θ podlahy °C', 'σ K', 'Průtok l/min', 'Okruhy'], num: [false, true, true, true, true, true, true, true, true],
        rows: fr.rows.map(function (x) { return [roomCz(x.r.name), czInt(x.Q), czInt(x.q), d2(x.cov.R), String(x.sp[0]), d1(x.tf), d1(x.sig), d2(x.ls * 60), String(x.loops)]; }) }];
      (fr.groups || []).forEach(function (g) {
        var lv = g.g === 'all' || fr.groups.length === 1 ? '' : (Number(g.g) === -1 ? 'suterén' : (Number(g.g) + 1) + '. NP');
        ftab.push({ caption: 'Okruhy a vyvážení' + (lv ? ' – rozdělovač ' + lv : ' na rozdělovači'), head: ['Okruh', 'Místnost', 'Rozteč mm', 'Délka m', 'Průtok l/min', 'Δp kPa', 'Škrcení kPa', 'kv m³/h'], num: [true, false, true, true, true, true, true, true],
          rows: g.lp.map(function (l) { return [String(l.no), roomCz(l.r.name), String(spOf[l.r.id] || '—'), czInt(l.len), d2(l.ls * 60), d1(l.kpa), l.kv ? d1(l.thr) : '0', l.kv ? d2(l.kv) : 'otevřen']; }) });
      });
      sections.push({
        h: 'Podlahové vytápění',
        p: ['Tepelný tok podlahy podle ČSN EN 1264-2 (systém typu A – trubky v potěru, 45 mm potěru nad trubkou): q = KH·ΔθH, KH = B·aB·aT^mT·aD^mD (B = 6,7 W/(m²·K), mT = 1 − T/0,075, mD = 250·(D − 0,020)), kde ΔθH je logaritmický teplotní rozdíl mezi vodou a místností. Mezní tepelný tok qG z mezní křivky pro povrchovou teplotu 29 °C v pobytových místnostech a 33 °C v koupelnách; aktivní plocha 85 % podlahy.',
          'Tepelný odpor podlahové krytiny Rλ,B (obvyklé hodnoty): dlažba 0,02, parkety 0,10, koberec 0,15 m²K/W, laminát a vinyl orientačně 0,07 m²K/W; bez zadané krytiny podle ČSN EN 1264 0,10 m²K/W (koupelny 0), nejvýš 0,15 m²K/W.',
          'Teplota přívodu podle ČSN EN 1264-3 je dána nejnáročnější místností při ochlazení vody σ = ' + d1(fr.sd || 5) + ' K; v ostatních místnostech se průtok určuje z jejich tepelného toku: m = AF·(q + qu)/(σ·cw), kde qu = (q·Ro + θi − θu)/Ru je tepelný tok dolů (odpor konstrukce pod izolací orientačně 0,27 m²K/W).',
          'Okruhy do 100 m a do 25 kPa (tření + 30 % místní odpory), délka okruhu včetně přívodu od rozdělovače; jsou-li místnosti zakresleny v půdorysu, délky jsou odečteny z výkresu pokládky. Okruh s největší tlakovou ztrátou je zcela otevřen, ostatní jsou přiškrceny na vypočtený průtok (průtokoměry rozdělovače); kv = V̇/√Δp (V̇ v m³/h, Δp v bar).'],
        kv: fkv,
        tables: ftab.concat([{ caption: 'Tepelná izolace pod otopnými trubkami (ČSN EN 1264-4, tab. 1)', head: ['Místnost', 'Pod podlahou', 'Požadováno R m²K/W', 'Systémová deska', 'Stávající izolace pod deskou', 'Doplnit', 'Celkem R m²K/W'], num: [false, false, true, true, true, false, true],
            rows: fr.rows.map(function (x) { var n = x.ins; return [roomCz(x.r.name), FH_BELOW_CZ[n.k], d2(n.rmin), d2(n.rb), n.rl > 0 ? d2(n.rl) : '—', n.mm ? 'EPS 150 S ' + n.mm + ' mm' : '—', d2(n.have)]; }) }]),
        warn: fr.rows.filter(function (x) { return !x.ok; }).map(function (x) {
          return roomCz(x.r.name) + (x.q > x.qG + 0.5 ? ': podlaha sama nepokryje ztrátu ani při rozteči 100 mm (mezní povrchová teplota) – doplnit otopné těleso.'
            : ': při přívodu ' + d1(num(F.tf, 35)) + ' °C podlaha nepokryje ztrátu – zvýšit přívod' + (x.tvNeed ? ' na ' + d1(Math.ceil(x.tvNeed * 2) / 2) + ' °C' : '') + ' nebo doplnit otopné těleso.');
        })
      });
      sections[sections.length - 1].p.push('Tepelný odpor izolace pod otopnými trubkami podle ČSN EN 1264-4: nejméně 0,75 m²K/W nad vytápěným prostorem, 1,25 m²K/W nad nevytápěným nebo občas vytápěným prostorem a na zemině (hladina podzemní vody níže než 5 m), ' +
        d2(VP.r1264('out', tOut())) + ' m²K/W nad venkovním vzduchem (θe = ' + czT(tOut()) + ' °C). Chybějící odpor je doplněn deskami EPS 150 S (λ = 0,035 W/(m·K)).');
    }

    if (on('exp')) {
      addNorms('exp');
      var E = S.tools.exp, vo = num(E.vo, 0) || heatWaterVolume(), need = expNeed(), pd = num(E.h, 5) * 0.0981 + 0.2;
      sections.push({
        h: 'Expanzní nádoba otopné soustavy',
        p: ['Objem expanzní nádoby Ve = 1,3·Vo·n·(ph + 1)/(ph − pd) podle ČSN 06 0830.'],
        kv: [['Objem vody v soustavě Vo', '≈ ' + czInt(vo) + ' l' + (num(E.vo, 0) ? '' : ' (odhad z potrubí a těles)')], ['Nejvyšší teplota vody', num(E.tmax, 80) + ' °C'], ['Statická výška', d1(num(E.h, 5)) + ' m'],
          ['Otevírací přetlak pojistného ventilu', d1(num(E.pmax, 2.5)) + ' bar'], ['Plnicí přetlak plynu v nádobě', d1(pd) + ' bar'], ['Potřebný objem nádoby', '≥ ' + d1(need) + ' l']]
      });
    }

    if (on('water')) {
      scope.push('Vnitřní vodovod'); addNorms('water');
      var W = S.water, M = waterMats(), wr = W.input === 'manifold' ? calcWaterManifold() : W.input === 'sections' ? calcWaterSections() : calcWaterSimple(), fx = fxCountsAll();
      var ws = {
        h: 'Vnitřní vodovod',
        p: ['Výpočtový průtok pro obytné budovy QD = √(Σ QA²·n) podle ČSN 75 5455; potrubí dimenzováno na rychlost do ' + d1(num(W.vmax, 2)) + ' m/s (ČSN EN 806-3), tlakové ztráty Darcy–Weisbach + 30 % místní odpory.'],
        kv: [['Výpočtový průtok – studená voda', d2(wr.qC || 0) + ' l/s'], ['Výpočtový průtok – teplá voda', d2(wr.qH || 0) + ' l/s']],
        tables: [{ caption: 'Zařizovací předměty a jmenovité výtoky (ČSN 75 5455)', head: ['Zařizovací předmět', 'Počet', 'QA l/s', 'Teplá voda', 'Min. přetlak kPa'], num: [false, true, true, false, true],
          rows: Object.keys(fx).map(function (k) { var f = FXK[k]; return [FX_CZ[k] || f.ua, String(fx[k]), d2(f.qa), f.hot ? 'ano' : 'ne', String(f.pmin)]; }) }],
        warn: []
      };
      if (wr.mainC) ws.kv.push(['Hlavní potrubí – studená', pipeCz(M.cold, wr.mainC.sz) + (wr.vMainC ? ', v = ' + d2(wr.vMainC) + ' m/s' : '')]);
      if (wr.mainH) ws.kv.push(['Hlavní potrubí – teplá', pipeCz(M.hot, wr.mainH.sz) + (wr.vMainH ? ', v = ' + d2(wr.vMainH) + ' m/s' : '')]);
      if (W.input === 'manifold') ws.kv.push(['Způsob rozvodu', 'rozdělovač – každý výtok samostatným potrubím']);
      if (wr.need) {
        ws.kv.push(['Přetlak ve vodovodu (vstup)', d1(num(W.p, 3)) + ' bar'], ['Potřebný přetlak pro nejvzdálenější výtok', '≈ ' + d1(wr.need / 100) + ' bar']);
        if (wr.need > wr.avail) ws.warn.push('Přetlak ve vodovodu nestačí pro nejvzdálenější výtok – doporučena domácí vodárna / posilovací stanice nebo větší dimenze potrubí.');
      }
      if (num(W.p, 3) > 5) ws.warn.push('Přetlak na vstupu je vyšší než 5 bar – doporučen redukční ventil za vodoměrem (ČSN EN 806-2).');
      var wst = waterSecTable(), hwt = hotWaitTable();
      if (wst) ws.tables.push(wst);
      if (hwt) {
        ws.tables.push(hwt);
        var nb = hotWait().filter(function (r) { return r.bad; }).length;
        ws.p.push('Doba dodávky teplé vody: ČSN EN 806-2 požaduje teplou vodu u výtoku do ≈ ' + WAIT_T + ' s po plném otevření; doporučený objem teplé vody v potrubí bez cirkulace do ' + WAIT_V + ' l (pravidlo 3 litrů).');
        if (nb) ws.warn.push(nb + ' výtok(y) s dobou dodávky teplé vody nad ' + WAIT_T + ' s – doporučena cirkulace teplé vody nebo bližší ohřívač.');
      }
      sections.push(ws);
    }

    if (on('sewer')) {
      scope.push('Vnitřní kanalizace'); addNorms('sewer');
      var sr = calcSewer(), SW = S.sewer;
      var ss = {
        h: 'Vnitřní kanalizace',
        p: ['Splaškové odpadní vody, systém I podle ČSN EN 12056-2: Qww = K·√ΣDU; je-li výsledek menší než největší výpočtový odtok jednoho předmětu, platí tento odtok.'],
        kv: [['Součinitel odtoku K', String(num(SW.k, 0.5)).replace('.', ',')], ['Součet výpočtových odtoků ΣDU', d2(sr.sum || 0) + ' l/s'], ['Průtok splaškových vod Qww', d2(sr.q || 0) + ' l/s'],
          ['Odpadní potrubí (stoupačka)', sr.stack ? htName(sr.stack) : '—'], ['Svodné potrubí', sr.svod ? kgName(sr.svod) + ', sklon ' + String(sr.slope).replace('.', ',') + ' %' + (sr.svodQ ? ' (kapacita ' + d1(sr.svodQ) + ' l/s)' : '') : '—'],
          ['Větrání', SW.roofVent ? 'hlavní větrací potrubí nad střechu' : 'přivzdušňovací ventil']],
        tables: [{ caption: 'Zařizovací předměty a připojovací potrubí', head: ['Zařizovací předmět', 'Počet', 'DU l/s', 'Připojovací potrubí', 'Min. sklon %', 'Max. délka m'], num: [false, true, true, false, true, true],
          rows: sr.rows.map(function (x) { return [DU_CZ[x.d.k] || x.d.ua, String(x.n), d1(x.d.du), x.conn ? htName(x.conn.dn) : '—', x.conn ? String(x.conn.slope) : '—', x.conn ? String(x.conn.len) : '—']; }) }],
        warn: []
      };
      if (sr.qr) ss.kv.push(['Dešťová voda ze střechy', d2(sr.qr) + ' l/s' + (sr.rainDn ? ' – odpad DN ' + sr.rainDn : '')]);
      if (sr.warn && sr.warn.length) ss.warn.push('Svodné potrubí: kapacita nestačí – zvětšit sklon nebo dimenzi.');
      sections.push(ss);
    }

    if (on('boiler')) {
      scope.push('Příprava teplé vody'); addNorms('boiler');
      var br = calcBoiler(), B = S.boiler, bm = model('bojler');
      sections.push({
        h: 'Příprava teplé vody',
        p: ['Potřeba teplé vody 55 °C pro obytné budovy 40–50 l na osobu a den (ČSN 06 0320); špička: sprcha ≈ 25 l, vana ≈ 80 l.'],
        kv: [['Počet osob', String(Math.max(1, num(B.people, 4)))], ['Denní potřeba teplé vody 55 °C', br.dailyLow + '–' + br.daily + ' l'], ['Špičková potřeba', br.peak + ' l'],
          ['Ohřev', B.heat === 'night' ? 'elektřina, nízký tarif (zásobník musí pokrýt celodenní potřebu)' : 'od zdroje tepla (rychlý dohřev)'], ['Navržený objem zásobníku', br.size + ' l' + (bm ? ' – ' + bm.name : '')],
          ['Teplo na ohřev zásobníku', d1(br.kwh) + ' kWh'], B.heat === 'night' ? ['Příkon pro ohřev za 8 h', '≥ ' + d1(br.kwNight) + ' kW'] : ['Výkon pro dohřev za 1,5 h', '≈ ' + d1(br.kwFast) + ' kW']]
      });
    }

    if (on('cost')) {
      scope.push('Roční náklady na vytápění a přípravu teplé vody (orientační)'); addNorms('cost');
      var cr = calcCost(), list = cr.rows.filter(function (x) { return x.on; }).sort(function (a, b) { return a.cost - b.cost; });
      sections.push({
        h: 'Roční náklady na vytápění (orientační)',
        p: ['Potřeba tepla pro vytápění podle denostupňové metody ČSN 38 3350: E = 24·ε·Φ·d·(θis − θes)/(θi − θe), ε = 0,85 (nesoučasnost infiltrace) × ' + d2(cr.et) + ' (vliv útlumu). Ceny energií včetně DPH a distribuce, stálé platby a servis za rok.' +
          (cr.qtv ? ' Teplá voda: 40 l/os. a den, ohřev z 10 na 55 °C, ztráty 30 %.' : '')],
        kv: [['Lokalita', cr.city[0] + ' (θe = ' + czT(cr.te) + ' °C)'], ['Otopné období', cr.d + ' dní, θes = ' + cr.tes.toFixed(1).replace('.', ',') + ' °C (tem = ' + cr.tem + ' °C)'], ['Denostupně D', czInt(cr.D) + ' K·den'],
          ['Tepelná ztráta', d1(cr.lossKw) + ' kW'], ['Potřeba tepla – vytápění', czInt(cr.qh) + ' kWh/rok' + (cr.cal ? ' (výpočet ' + czInt(cr.qh0) + ' kWh × ' + d2(cr.cal.k) + (cr.cal.src === 'bills' ? ' podle skutečné spotřeby)' : ' – koeficient firmy ze skutečných spotřeb)') : '')], cr.qtv ? ['Potřeba tepla – teplá voda', czInt(cr.qtv) + ' kWh/rok (' + cr.people + ' os.)'] : null].concat(cr.bill && cr.bill.ok ? [
            ['Skutečná spotřeba (vyúčtování)', Number(C().bills.amount).toLocaleString('cs-CZ', { maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, ' ') + ' ' + cr.bill.fuel[3] + '/rok – ' + cr.bill.fuel[4] + ', ' + czInt(cr.bill.billed) + ' kWh'],
            ['Z toho na vytápění', czInt(cr.bill.heat) + ' kWh/rok (' + [cr.bill.home ? 'bez domácnosti ' + czInt(cr.bill.home) + ' kWh' : '', cr.bill.cook ? 'bez vaření ' + czInt(cr.bill.cook) + ' kWh' : '', cr.bill.dhw ? 'bez teplé vody ' + czInt(cr.bill.dhw) + ' kWh' : '', (cr.bill.sys[4] === 'scop' ? 'SCOP ' + d1(cr.bill.eta) : 'účinnost ' + Math.round(cr.bill.eta * 100) + ' %')].filter(Boolean).join(', ') + ')'],
            ['Skutečnost / výpočet', '× ' + d2(cr.bill.k) + ' – výkon odpovídající spotřebě ≈ ' + d1(cr.bill.kw) + ' kW (výpočet ČSN EN 12831: ' + d1(cr.lossKw) + ' kW)']] : []).filter(Boolean),
        tables: [{ caption: 'Porovnání zdrojů tepla (cenová úroveň ' + new Date().toLocaleDateString('cs-CZ', { month: 'numeric', year: 'numeric' }).replace(/\s/g, '') + ')', head: ['Zdroj tepla', 'Účinnost / SCOP', 'Energie kWh/rok', 'Cena Kč/kWh', 'Stálé platby Kč', 'Náklady Kč/rok', 'Investice Kč', 'Návratnost'],
          num: [false, true, true, true, true, true, true, true],
          rows: list.map(function (x) {
            return [x.cz + (x.isBase ? ' (stávající)' : ''), x.scop ? 'SCOP ' + d1(x.eta) : Math.round(x.eta * 100) + ' %', czInt(x.energy), d2(x.kwh), czInt(x.fix), czInt(x.cost), x.isBase ? '—' : czInt(x.net) + (x.sub ? ' (po dotaci)' : ''),
              x.isBase ? '—' : x.payback === Infinity ? 'nevrátí se' : d1(x.payback) + ' let'];
          }) }],
        warn: ['Odhad je orientační: skutečná spotřeba závisí na počasí, režimu vytápění a chování uživatelů; ceny energií se mění.'].concat(cr.bill && cr.bill.ok ? ['Zdroj tepla se dimenzuje podle tepelné ztráty ČSN EN 12831 (výpočtová venkovní teplota), ne podle spotřeby; skutečná spotřeba slouží ke kontrole výpočtu a k reálnějšímu odhadu nákladů.'] : [])
      });
    }

    [['tc', 'Tepelné čerpadlo – bivalence a sazba D57d', tcReport], ['gas', 'Plynovod a odvod spalin', gasReport], ['rain', 'Hospodaření se srážkovými vodami', rainReport], ['cov', 'Odpadní vody bez kanalizace', covReport]].forEach(function (x) {
      if (!on(x[0])) return;
      var sc = x[2]();
      if (!sc) return;
      scope.push(x[1]); addNorms(x[0]); sections.push(sc);
    });

    var images = planDrawn() ? planDocImages(sel) : [];
    if (images.length) basis.push('Půdorys sestavený z rozměrů naměřených na místě (světlé rozměry místností, okna a dveře); plochy ochlazovaných konstrukcí a délky potrubí odečteny z půdorysu. Teploty nevytápěných prostor podle ČSN 06 0210.');
    if (on('ins')) {
      var iv = insVariants();
      if (iv) {
        scope.push('Varianty zateplení obálky budovy (orientační)'); addNorms('ins');
        var irows = [], yrsCz = function (y) { if (y == null) return '—'; if (!isFinite(y)) return 'nenávratné'; if (y > 40) return 'přes 40 let'; if (y < 1) return 'méně než rok'; var n = Math.round(y); return '≈ ' + n + (n === 1 ? ' rok' : n <= 4 ? ' roky' : ' let'); };
        iv.list.forEach(function (x) {
          var def = INS[x.k];
          var name = def.cz + ', ' + czInt(x.A) + ' m²';
          if (!x.rows.length) irows.push([name, 'již na doporučené úrovni', d2(x.u0), '—', '—', '—', '—']);
          x.rows.forEach(function (r) {
            irows.push([name, '+ ' + r.d + ' cm ' + def.mat + ' (λ ' + x.lam.toFixed(3).replace('.', ',') + ')', d2(x.u0) + ' → ' + d2(r.u1), d1(r.dq / 1000) + ' kW (' + Math.round(r.dq / iv.q0 * 100) + ' %)',
              r.kc > 0 ? czKc(Math.round(r.kc / 100) * 100) : '—', r.inv > 0 ? czKc(Math.round(r.inv / 1000) * 1000) : '—', yrsCz(r.pb)]);
          });
        });
        var ikv = [['Tepelná ztráta objektu dnes', d1(iv.q0 / 1000) + ' kW']];
        if (iv.all) ikv.push(['Vše najednou (' + iv.all.parts.map(function (o) { return INS[o.k].cz.toLowerCase() + ' +' + o.d + ' cm'; }).join(', ') + ')',
          d1(iv.all.q1 / 1000) + ' kW (−' + Math.round(iv.all.dq / iv.q0 * 100) + ' %)' + (iv.all.kc > 0 ? ', úspora ≈ ' + czKc(Math.round(iv.all.kc / 100) * 100) + '/rok' : '') + (iv.all.pb != null ? ', návratnost ' + yrsCz(iv.all.pb) : '')]);
        sections.push({
          h: 'Varianty zateplení (orientační)',
          p: ['Přidaná vrstva tepelné izolace: U = 1 / (1/U0 + d/λ) podle ČSN EN ISO 6946. Tepelné ztráty jsou pro každou variantu přepočteny na půdorysu (podlaha na zemině podle ČSN EN ISO 13370); roční potřeba tepla denostupňovou metodou ČSN 38 3350' +
            (iv.base ? ' při současném způsobu vytápění (' + iv.base.cz + ', ' + d2(iv.base.kwh) + ' Kč/kWh).' : '.'),
            'Investice podle ceny za m² včetně práce zadané zhotovitelem zateplení, bez dotací. Požadované a doporučené hodnoty U podle ČSN 73 0540-2: stěna 0,30 / 0,25, střecha a strop pod půdou 0,24 / 0,16, podlaha 0,45 / 0,30 W/(m²·K).'],
          kv: ikv,
          tables: [{ caption: 'Varianty po konstrukcích', head: ['Konstrukce', 'Opatření', 'U W/(m²·K)', 'Snížení ztráty', 'Úspora za rok', 'Investice', 'Návratnost'], num: [false, false, false, true, true, true, false], rows: irows }]
        });
      }
    }

    if (on('svg_heat')) { var s1 = svgData('heat'); if (s1) images.push({ svg: s1, caption: 'vytápění' }); }
    if (on('svg_water')) { var s2 = svgData('water'); if (s2) images.push({ svg: s2, caption: 'vodovod' }); }

    if (on('mat')) {
      var all = new Bag();
      ['water', 'sewer', 'heat', 'floor'].forEach(function (m) { if (hasData(m)) bagFor(m).list().forEach(function (it) { all.add(it.name, it.name_cz, it.unit, it.qty, it.group); }); });
      var UN = { 'шт': 'ks', 'м': 'm', 'м²': 'm²', 'м³': 'm³', 'компл': 'sada' };
      sections.push({ h: 'Specifikace materiálu (orientační)', p: ['Množství z výpočtu včetně prořezu; přesná specifikace se upřesní při montáži.'],
        tables: [{ head: ['Položka', 'Množství', 'MJ'], num: [false, true, false], rows: all.list().map(function (it) { return [it.name_cz || it.name, it.unit === 'м' ? String(Math.ceil(it.qty)) : String(Math.round(it.qty * 10) / 10).replace('.', ','), UN[it.unit] || it.unit]; }) }] });
    }
    return {
      title: 'Technická zpráva – výpočet', subject: meta.subject, object: { name: meta.name, address: meta.address }, author: meta.author, cert: meta.cert,
      scope: scope, basis: basis, sections: sections, norms: norms, images: images
    };
  }
  function reportDlg() {
    if (!PROJ.id) return saveDlg(function () { return reportDlg().then(function () { return 'keep'; }); });
    var parts = reportParts();
    if (!parts.length) throw new Error('Ще немає результатів для документа — заповніть хоча б один розділ');
    var me = VI.me() || {}, st = me.settings || {};
    return Promise.all([autosave(), PROJ.client_id ? VI.api('GET', 'clients/' + PROJ.client_id).catch(function () { return null; }) : Promise.resolve(null)]).then(function (r) {
      var cl = r[1] || {};
      var has = function (k) { return parts.some(function (p) { return p[0] === k; }); };
      var subject = [hasData('heat') || S.heat.rooms.length ? 'vytápění' : '', has('tc') ? 'tepelné čerpadlo' : '', has('gas') ? 'plynovod' : '', hasData('water') ? 'vodovod' : '', hasData('sewer') ? 'kanalizace' : '',
        has('rain') ? 'srážkové vody' : '', has('cov') ? 'odpadní vody' : ''].filter(Boolean).join(', ');
      VI.openDlg('<form><h2>Technická zpráva – výpočet</h2><p class="hint" style="margin:0">Документ чеською для клієнта й проєктанта. Позначте, що в нього піде.</p>' +
        parts.map(function (p) { return '<label class="check"><input type="checkbox" name="part" value="' + p[0] + '"' + (p[2] ? ' checked' : '') + '> ' + esc(p[1]) + '</label>'; }).join('') +
        fld('Předmět (чеською)', 'subject', 'Výpočet – ' + (subject || 'vnitřní instalace') + (PROJ.job_address || cl.address ? ', ' + (PROJ.job_address || cl.address) : ''), 'text', 'maxlength="240"') +
        '<div class="grid2">' + fld('Objednatel', 'name', cl.name || PROJ.client_name || '', 'text', 'maxlength="140"') + fld('Adresa objektu', 'address', PROJ.job_address || cl.address || '', 'text', 'maxlength="240"') + '</div>' +
        '<div class="grid2">' + fld('Zpracoval', 'author', (me.user && me.user.name) || st.owner_name || '', 'text', 'maxlength="120"') + fld('Oprávnění / osvědčení', 'cert', st.tech_cert || '', 'text', 'maxlength="200"') + '</div>' +
        '<span class="hint">Документ — технічний розрахунок фірми для клієнта й проєктанта; він не замінює проєктну документацію авторизованої особи (ČKAIT) — це написано в самому документі.</span>' +
        VI.dlgButtons(PROJ.report_at ? 'Оновити документ' : 'Скласти документ') + '</form>', function (fd) {
        var sel = fd.getAll('part');
        if (!sel.length) throw new Error('Позначте хоча б один розділ');
        var rep = buildReport(sel, { subject: fd.get('subject'), name: fd.get('name'), address: fd.get('address'), author: fd.get('author'), cert: fd.get('cert') });
        return VI.api('POST', 'calcs/' + PROJ.id + '/report', { report: rep }).then(function (x) {
          PROJ.report_at = x.report_at; PROJ.public_token = x.public_token; projStore();
          var link = location.origin + '/api/app/public/vypocet/' + x.public_token;
          draw();
          VI.shareDlg('Документ ' + x.number + ' готовий', 'Dobrý den, posíláme technický výpočet ' + x.number + ' k Vaší zakázce:', link, link, cl.phone || '');
          return 'keep';
        });
      });
    });
  }

  // ---- work for the estimate from the results (norm-hours, see norms.js) ----
  function pipeM(bag) { return bag.list().reduce(function (s, it) { return s + (it.group === 'pipe' && it.unit === 'м' ? it.qty : 0); }, 0); }
  function sumVals(o) { return Object.keys(o || {}).reduce(function (s, k) { return s + (num(o[k], 0) > 0 ? num(o[k], 0) : 0); }, 0); }
  function opsFor(mode) {
    var ops = [];
    if (mode === 'plan') { ['water', 'sewer', 'heat', 'floor'].forEach(function (m) { if (hasData(m)) ops = ops.concat(opsFor(m)); }); return ops; }
    if (!hasData(mode)) return ops;
    if (mode === 'water') {
      var nfx = sumVals(fxCountsAll());
      ops.push(['water_pipe', pipeM(bagFor('water'))], ['fx_water', nfx], ['test_water', 1]);
      if (S.water.input === 'manifold') ops.push(['manifold', Math.max(1, (calcWaterManifold().groups || []).length)]);
    } else if (mode === 'sewer') {
      ops.push(['sewer_pipe', pipeM(bagFor('sewer'))], ['fx_sewer', sumVals(S.sewer.fx)]);
    } else if (mode === 'heat') {
      var r = calcHeat(), rads = 0, water = 0;
      r.rooms.forEach(function (x) { if (x.rad > 0) { rads += x.n; water += x.n; } else if (x.el > 0) rads += x.n; });
      ops.push(['heat_pipe', pipeM(bagFor('heat'))], ['rad_mount', rads], ['balance', water]);
      if (water) ops.push(['fill_heat', 1], ['test_heat', 1]);
      if (S.heat.input === 'manifold' && water) ops.push(['manifold', Math.max(1, (r.groups || []).length)]);
      if (model('pump')) ops.push(['pump', 1]);
    } else if (mode === 'floor') {
      var f = calcFloor(), area = f.rows.reduce(function (s, x) { return s + num(x.r.area, 0); }, 0);
      ops.push(['floor_m2', area], ['floor_loop', f.loops], ['manifold', 1]);
      if (f.mix) ops.push(['mix_group', 1]);
      if (!hasData('heat') || calcHeat().totalRad <= 0) ops.push(['fill_heat', 1], ['test_heat', 1]);
    } else if (mode === 'boiler') {
      ops.push([S.boiler.heat === 'night' ? 'bojler_el' : 'bojler_ind', 1], ['pojist_set', 1], ['exp_tv', 1]);
    }
    return ops;
  }

  var pendingBag = null, pendingOps = null;
  // ---------- main view ----------
  var curQ = null;
  function draw() {
    var jobId = PROJ.job_id || (curQ && curQ.get('job'));
    var html = VI.top('Розрахунок', jobId ? '#/job/' + jobId : '#/more', 'Вода · каналізація · опалення · підлога · бойлер · вартість') + projBar() +
      '<div class="chips" role="group" aria-label="Що рахуємо">' + [['plan', 'План будинку'], ['water', 'Вода'], ['sewer', 'Каналізація'], ['heat', 'Опалення'], ['floor', 'Тепла підлога'], ['boiler', 'Бойлер'], ['cost', 'Вартість за рік'], ['tools', 'Ще: бак, ізоляція…']].map(function (m) {
        return '<button type="button" class="pill' + (S.mode === m[0] ? ' on' : '') + '" data-act="mode" data-v="' + m[0] + '">' + m[1] + '</button>';
      }).join('') + '</div>';
    // a tab that fails to draw must not lock the whole calculator: the error stays in that tab, the other tabs open
    try { html += ({ plan: planHtml, water: waterPage, sewer: sewerHtml, heat: heatHtml, floor: floorHtml, boiler: boilerHtml, cost: costHtml, tools: toolsHtml }[S.mode] || waterPage)(); }
    catch (err) {
      if (window.console) console.error(err);
      html += '<div class="empty" role="alert"><b>Ця вкладка не відкрилась</b><br>' + esc(err && err.message || String(err)) + '<br><br>Дані розрахунку збережені — відкрийте іншу вкладку вище.</div>';
    }
    if (S.mode !== 'cost') html += '<button type="button" class="btn dark big block" data-act="whole">' + icon('calc', 20) + 'Весь об’єкт у кошторис (матеріали й роботи)</button>';
    var y = window.scrollY, fold = {};   // a card opened or closed by hand stays so after the redraw
    Array.prototype.forEach.call(VI.app.querySelectorAll('details[id]'), function (d) { fold[d.id] = d.open; });
    VI.app.innerHTML = VI.page(html);
    Object.keys(fold).forEach(function (id) { var d = document.getElementById(id); if (d && d.tagName === 'DETAILS') d.open = fold[id]; });
    window.scrollTo(0, y);
    VI.setAct(Object.assign(modelActs(), planActs(), projActs(), {
      mode: function (el) { S.mode = el.dataset.v; save(); draw(); },
      // floor heating: the lowest supply for its rooms (the cooling stays), a room's covering / spacing / laying
      fTv: function (el) { var F = S.floor, sd = Math.max(1, num(F.tf, 35) - num(F.tr, 30)), v = num(el.dataset.v, 35); F.tf = v; F.tr = r1(v - sd); VAR_RES = null; save(); draw(); },
      fRoom: function (el) { var r = S.heat.rooms[num(el.dataset.i, -1)]; if (r) floorRoomDlg(r); },
      winput: function (el) { S.water.input = el.dataset.v; save(); draw(); },
      hinput: function (el) { S.heat.input = el.dataset.v; save(); draw(); },
      cnt: function (el) { var v = Math.max(0, (getPath(el.dataset.path) || 0) + Number(el.dataset.v)); setPath(el.dataset.path, v); save(); draw(); },
      wAdd: function () { sectionDlg('water'); },
      wEdit: function (el) { sectionDlg('water', S.water.sections.find(function (s) { return s.id === el.dataset.id; })); },
      hAdd: function () { sectionDlg('heat'); },
      hEdit: function (el) { sectionDlg('heat', S.heat.sections.find(function (s) { return s.id === el.dataset.id; })); },
      secDel: function (el) {
        var list = el.dataset.kind === 'water' ? S.water.sections : S.heat.sections, id = el.dataset.id;
        var s = list.find(function (x) { return x.id === id; });
        list.forEach(function (x) { if (x.parent === id) x.parent = s.parent; });   // children move up
        list.splice(list.indexOf(s), 1);
        VI.dlg.close(); save(); draw();
      },
      wClear: function () { VI.confirmDlg('Видалити всі ділянки водопроводу?', 'Видалити', function () { S.water.sections = []; save(); draw(); }); },
      wExample: function () { waterExample(); save(); draw(); },
      mfAdd: function () { S.water.lines = S.water.lines || []; S.water.lines.push({ fx: 'umyv', len: 5 }); save(); draw(); },
      mfDel: function (el) { S.water.lines.splice(Number(el.dataset.i), 1); save(); draw(); },
      mfExample: function () {
        S.water.lines = [{ fx: 'umyv', len: 6 }, { fx: 'wc', len: 5 }, { fx: 'vana', len: 7 }, { fx: 'pracka', len: 4 }, { fx: 'drez', len: 9 }, { fx: 'mycka', len: 9 }];
        S.water.mfMain = 4; save(); draw();
      },
      hExample: function () { heatExample(); save(); draw(); },
      roomAdd: function () { roomDlg(); },
      roomEdit: function (el) { roomDlg(S.heat.rooms.find(function (r) { return r.id === el.dataset.id; })); },
      roomDel: function (el) {
        S.heat.rooms = S.heat.rooms.filter(function (r) { return r.id !== el.dataset.id; });
        S.heat.sections.forEach(function (s) { s.rads = (s.rads || []).filter(function (x) { return x !== el.dataset.id; }); });
        VI.dlg.close(); save(); draw();
      },
      toEstimate: function () { return toEstimate(jobId); },
      boilerEst: function () { return toEstimate(jobId); },
      ttab: function (el) { S.tools.tab = el.dataset.v; S.tools.seen = S.tools.seen || {}; S.tools.seen[el.dataset.v] = 1; save(); draw(); },
      toolsTab: function (el) { S.mode = 'tools'; S.tools.tab = el.dataset.v; S.tools.seen = S.tools.seen || {}; S.tools.seen[el.dataset.v] = 1; save(); draw(); window.scrollTo(0, 0); },
      gasApp: function (el) { gasAppDlg(el.dataset.id || null); },
      gasDel: function (el) { var G = gasState(); G.apps = G.apps.filter(function (a) { return a.id !== el.dataset.id; }); VI.dlg.close(); save(); draw(); },
      rainAdd: function () { var R = rainState(); if (R.surf.length < 6) R.surf.push({ k: 'paved', a: '' }); save(); draw(); },
      rainDel: function (el) { var R = rainState(); R.surf.splice(Number(el.dataset.i), 1); if (!R.surf.length) R.surf.push({ k: 'tile', a: '' }); save(); draw(); },
      balProto: function () { return balanceProto(); },
      zatopProto: function () { return zatopProto(); },
      tcSub: function () { if (!S.cost) S.cost = costDefaults(); S.cost.sub = S.cost.sub || {}; S.cost.sub.hp = 150000; S.cost.on = S.cost.on || {}; S.cost.on.hp = true; save(); draw(); VI.toast('Дотацію 150 000 Kč враховано в «Вартість опалення»'); },
      toJob: function (el) { VI.dlg.close(); var b = pendingBag, o = pendingOps; pendingBag = null; pendingOps = null; return toEstimate(el.dataset.id, b, o || []); },
      whole: function () { wholeDlg(jobId); },
    }));
  }

  // inputs with data-bind update the state on change
  document.addEventListener('change', function (e) {
    var el = e.target.closest('[data-bind]');
    if (!el || location.hash.indexOf('#/vypocet') !== 0) return;
    var path = el.dataset.bind, v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.tagName === 'SELECT' || el.type === 'radio') v = el.value;
    else if (el.hasAttribute('data-text')) v = String(el.value).trim().slice(0, 80);
    else if (el.hasAttribute('data-blank') && !String(el.value).trim()) v = '';
    else v = num(el.value, getPath(path));
    if (path.indexOf('cost.') === 0 && !S.cost) S.cost = costDefaults();
    setPath(path, v);
    // a new type of building brings its typical U values into the plan (they can be corrected again afterwards)
    if (path === 'heat.build' && S.plan) { S.plan.U = JSON.parse(JSON.stringify(U_PRESET[v] || U_PRESET.new)); delete S.plan.lay; }
    if (path.indexOf('plan.U.') === 0 && S.plan && S.plan.lay) delete S.plan.lay[path.slice(7)];
    save(); draw();
  });

  // #/vypocet?calc=ID — open a saved calculation; ?job=ID — the job's calculation(s); &new=1 — a new one for the job
  window.VI_CALC = function (q) {
    curQ = q;
    if (q.get('mode')) S.mode = q.get('mode');
    var calcId = Number(q.get('calc')) || 0, job = Number(q.get('job')) || 0;
    if (calcId && calcId !== PROJ.id) return flow(function () { return openCalc(calcId); });
    if (job && q.get('new')) return flow(function () { return jobLink(job).then(newCalc); });
    if (job && PROJ.job_id !== job) return pickForJob(job).catch(function (e) { VI.toast(e.message); draw(); });
    if (calcId || job) fresh();
    draw();
    if (PROJ.id) refresh(); else if (PROJ.dirty && linked()) autosave();
    return Promise.resolve();
  };
  // for tests
  window.VI_CALC_TEST = { heatHtml: heatHtml, floorHtml: floorHtml, qd: qd, pick: pick, MAT: MAT, vel: vel, rPerM: rPerM, calcBoiler: calcBoiler, nominal: nominal, lmtd: lmtd, calcCost: calcCost, roomCz: roomCz, opsFor: opsFor,
    buildReport: buildReport, state: function () { return S; }, proj: function () { return PROJ; }, calcHeat: calcHeat, refCalc: refCalc, FUEL: FUEL,
    heatRooms: function () { return calcHeat().rooms.map(function (x) { return { id: x.r.id, name: x.r.name, q: x.q }; }); },
    en1264: { KH: enKH, limit: enLimit, dh: enDh, sig: enSig, dv: enDv, fcov: fcov }, calcFloor: calcFloor, screed: { split: fieldSplit, of: screedOf },
    vent: { cfg: ventCfg, room: roomAir, loss: roomLossParts, tFor: tFor },
    heaters: { pick: pickHeater, room: roomHeater, places: radPlaces, checks: function () { return planChecks(planRoutes()); },
      docPlans: function () { return planDocImages(['plan_heat']).map(function (x) { return x.svg; }); }, dxfSheets: function () { return dxfSheets(); } } };
})();
