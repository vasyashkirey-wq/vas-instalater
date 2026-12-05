/* Váš Instalatér — нормо-години, ставка й шаблони кошторису («кошторис за 2 хвилини»).
   Робота = норма часу (людино-години на одиницю) × ставка за годину × коефіцієнт фірми.
   Коефіцієнт підбирається з реального часу «На місці» (Налаштування → Нормо-години → Звірити).
   Норму можна змінити для кожної операції; Kč-позиції (ревізії субпідрядників) — фіксована ціна. */
(function () {
  'use strict';
  var VI = window.VI;
  var esc = VI.esc, kc = VI.kc, fld = VI.fld;

  // k, група, укр. назва, чеська назва (у фактуру й rozpočet), одиниця, h — людино-години на одиницю, або kc — фіксована ціна
  var OPS = [
    ['demont_fx', 'Демонтаж', 'Демонтаж старого санприладу', 'Demontáž zařizovacího předmětu', 'шт', 0.75],
    ['demont_pipe', 'Демонтаж', 'Демонтаж старих труб', 'Demontáž stávajícího potrubí', 'м', 0.15],
    ['rad_demont', 'Демонтаж', 'Демонтаж радіатора', 'Demontáž otopného tělesa', 'шт', 0.5],
    ['drazka', 'Будівельні', 'Штроба під трубу з зашпаруванням', 'Drážka ve zdi pro potrubí vč. zapravení', 'м', 0.5],
    ['water_pipe', 'Труби', 'Монтаж водопроводу з фітингами', 'Montáž potrubí vodovodu vč. tvarovek', 'м', 0.35],
    ['heat_pipe', 'Труби', 'Монтаж труб опалення з фітингами', 'Montáž potrubí ústředního topení vč. tvarovek', 'м', 0.35],
    ['sewer_pipe', 'Труби', 'Монтаж каналізаційної труби', 'Montáž odpadního potrubí', 'м', 0.4],
    ['fx_water', 'Підключення', 'Вивід води до приладу (водорозетка)', 'Vývod vody pro zařizovací předmět', 'шт', 0.6],
    ['fx_sewer', 'Підключення', 'Відвід каналізації від приладу', 'Připojovací odpadní potrubí zařizovacího předmětu', 'шт', 0.5],
    ['wc_wall', 'Сантехніка', 'Монтаж інсталяції й підвісного унітазу', 'Montáž předstěnového systému a závěsného WC', 'шт', 4],
    ['wc_floor', 'Сантехніка', 'Монтаж унітазу-компакту', 'Montáž WC kombi', 'шт', 1.5],
    ['umyv', 'Сантехніка', 'Монтаж умивальника із сифоном і змішувачем', 'Montáž umyvadla vč. sifonu a baterie', 'шт', 1.5],
    ['vana', 'Сантехніка', 'Монтаж ванни із сифоном і змішувачем', 'Montáž vany vč. sifonu a baterie', 'шт', 3],
    ['sprcha_kout', 'Сантехніка', 'Монтаж душового кута з піддоном', 'Montáž sprchového koutu s vaničkou', 'шт', 4],
    ['zlab', 'Сантехніка', 'Монтаж душового трапу / жолоба', 'Montáž sprchového žlabu / podlahové vpusti', 'шт', 2.5],
    ['sprcha_set', 'Сантехніка', 'Монтаж душового набору / прихованого змішувача', 'Montáž sprchového setu / podomítkové baterie', 'шт', 2],
    ['pracka', 'Сантехніка', 'Підключення пральної машини', 'Připojení pračky', 'шт', 0.5],
    ['drez', 'Сантехніка', 'Монтаж кухонної мийки й змішувача', 'Montáž kuchyňského dřezu a baterie', 'шт', 1.5],
    ['zebrik', 'Опалення', 'Монтаж рушникосушки', 'Montáž koupelnového otopného žebříku', 'шт', 1.5],
    ['rad_mount', 'Опалення', 'Монтаж радіатора з клапанами', 'Montáž otopného tělesa vč. armatur', 'шт', 2],
    ['trv_head', 'Опалення', 'Встановлення термоголовки', 'Montáž termostatické hlavice', 'шт', 0.2],
    ['balance', 'Опалення', 'Гідравлічне балансування (на радіатор)', 'Hydraulické vyvážení soustavy (na těleso)', 'шт', 0.25],
    ['manifold', 'Опалення', 'Монтаж колектора з шафою', 'Montáž rozdělovače vč. skříně', 'шт', 3],
    ['floor_m2', 'Опалення', 'Укладання теплої підлоги (ізоляція, труба)', 'Pokládka podlahového topení (izolace, trubka)', 'м²', 0.25],
    ['floor_loop', 'Опалення', 'Підключення контуру теплої підлоги', 'Napojení okruhu podlahového topení', 'шт', 0.5],
    ['mix_group', 'Опалення', 'Монтаж змішувального вузла', 'Montáž směšovací sestavy', 'шт', 2],
    ['pump', 'Опалення', 'Монтаж циркуляційного насоса', 'Montáž oběhového čerpadla', 'шт', 1],
    ['exp_heat', 'Опалення', 'Монтаж розширювального бака опалення', 'Montáž expanzní nádoby ÚT', 'шт', 0.75],
    ['bojler_demont', 'Бойлер', 'Демонтаж старого бойлера', 'Demontáž stávajícího ohřívače vody', 'шт', 1],
    ['bojler_el', 'Бойлер', 'Монтаж електричного бойлера', 'Montáž elektrického ohřívače vody', 'шт', 2.5],
    ['bojler_ind', 'Бойлер', 'Монтаж непрямого бойлера з підключенням до котла', 'Montáž nepřímotopného ohřívače vč. napojení na zdroj tepla', 'шт', 5],
    ['pojist_set', 'Бойлер', 'Монтаж запобіжної групи бойлера', 'Montáž pojistné sestavy ohřívače', 'компл', 0.5],
    ['exp_tv', 'Бойлер', 'Монтаж розширювального бака ГВП', 'Montáž expanzní nádoby pro TV', 'шт', 0.75],
    ['kotel_demont', 'Котел', 'Демонтаж старого котла', 'Demontáž stávajícího kotle', 'шт', 2],
    ['kotel_gas', 'Котел', 'Монтаж газового конденсаційного котла', 'Montáž plynového kondenzačního kotle', 'шт', 6],
    ['kotel_el', 'Котел', 'Монтаж електрокотла', 'Montáž elektrokotle', 'шт', 4],
    ['flue_coax', 'Котел', 'Коаксіальний димохід через стіну', 'Montáž koaxiálního odkouření stěnou', 'компл', 2.5],
    ['flue_liner', 'Котел', 'Вкладка в комин для конденсаційного котла', 'Vložkování komínu pro kondenzační kotel', 'компл', 6],
    ['condensate', 'Котел', 'Відвід конденсату в каналізацію', 'Odvod kondenzátu do kanalizace', 'компл', 1],
    ['gas_connect', 'Котел', 'Підключення котла до газу', 'Připojení kotle na plynovod', 'компл', 1.5],
    ['flush_heat', 'Котел', 'Промивання системи опалення', 'Proplach otopné soustavy', 'компл', 3],
    ['filter_mag', 'Котел', 'Монтаж магнітного фільтра', 'Montáž magnetického filtru', 'шт', 0.75],
    ['regulator', 'Котел', 'Монтаж кімнатного терморегулятора', 'Montáž prostorového termostatu', 'шт', 0.75],
    ['fill_heat', 'Котел', 'Наповнення й відповітрювання системи', 'Napuštění a odvzdušnění otopné soustavy', 'компл', 1],
    ['startup', 'Котел', 'Пуск і налаштування регулювання', 'Uvedení do provozu, nastavení regulace', 'компл', 1.5],
    ['test_water', 'Випробування', 'Тискове випробування водопроводу з протоколом', 'Tlaková zkouška vodovodu vč. protokolu', 'компл', 1.5],
    ['test_heat', 'Випробування', 'Тискове випробування опалення з протоколом', 'Tlaková zkouška otopné soustavy vč. protokolu', 'компл', 1.5],
    ['odvoz', 'Інше', 'Вивезення й утилізація старого обладнання', 'Odvoz a ekologická likvidace starého zařízení', 'компл', 1],
    ['rev_gas', 'Субпідряд', 'Ревізія газового обладнання (особа з допуском TIČR)', 'Výchozí revize plynového zařízení (revizní technik TIČR)', 'компл', null, 2500],
    ['rev_flue', 'Субпідряд', 'Ревізія димоходу (коминик)', 'Revize spalinové cesty (kominík)', 'компл', null, 1500]
  ].map(function (a) { return { k: a[0], g: a[1], ua: a[2], cz: a[3], unit: a[4], h: a[5], kc: a[6] || null }; });
  var OPK = {}; OPS.forEach(function (o) { OPK[o.k] = o; });
  var DEFAULT_RATE = 700;

  // ---- settings ----
  function S() { var me = VI.me(); return (me && me.settings) || {}; }
  function overrides() { try { return JSON.parse(S().norms || '{}') || {}; } catch (e) { return {}; } }
  function rate() { var r = Number(S().hour_rate); return r > 0 ? r : DEFAULT_RATE; }
  function coef() { var k = Number(S().norm_k); return k >= 0.5 && k <= 2 ? k : 1; }
  function hours(k) { var o = OPK[k], v = overrides()[k]; return o.kc ? null : (v != null && v >= 0 ? Number(v) : o.h); }
  function flat(k) { var o = OPK[k], v = overrides()[k]; return v != null && v >= 0 ? Number(v) : o.kc; }
  var ceil10 = function (x) { return Math.ceil(x / 10) * 10; };
  // one estimate line for an operation: price per unit from norm-hours, norm_h kept for calibration
  function workItem(k, qty) {
    var o = OPK[k];
    if (!o || !(qty > 0)) return null;
    var q = o.unit === 'м' || o.unit === 'м²' ? Math.ceil(qty) : Math.round(qty * 100) / 100;
    if (o.kc) return { kind: 'work', name: o.ua, name_cz: o.cz, unit: o.unit, qty: q, price: flat(k) };
    var h = hours(k);
    return { kind: 'work', name: o.ua, name_cz: o.cz, unit: o.unit, qty: q, price: ceil10(h * rate() * coef()), norm_h: h };
  }
  function works(ops) { return ops.map(function (x) { return workItem(x[0], x[1]); }).filter(Boolean); }
  function merge(list, add) {
    add.forEach(function (it) {
      var ex = list.find(function (x) { return x.kind === it.kind && x.name === it.name && x.unit === it.unit; });
      // a set (pressure test, filling, disposal) is done once per object: two sections asking for it are still one
      if (ex) { ex.qty = it.unit === 'компл' ? Math.max(ex.qty, it.qty) : Math.round((ex.qty + it.qty) * 100) / 100; if (it.norm_h && !ex.norm_h) ex.norm_h = it.norm_h; } else list.push(it);
    });
    return list;
  }

  // ---- supplier names differ from ours ("PPR trubka PN20 20x3,4 mm" vs "Trubka PPR PN20 20×3,4"): match by tokens ----
  var NOISE = { mm: 1, ks: 1, m: 1, bm: 1, cena: 1, za: 1, 'с': 1 };
  function toks(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/\b(pn|dn)\s+(\d)/g, '$1$2').replace(/(\d)\s*[x×*]\s*(\d)/g, '$1x$2').replace(/(\d),(\d)/g, '$1.$2').replace(/°/g, '')
      .split(/[^a-z0-9.Ѐ-ӿ]+/).filter(function (w) { return w && !NOISE[w]; });
  }
  function match(list, it) {
    var exact = list.find(function (c) { return c.name === it.name || (c.name_cz && (c.name_cz === it.name_cz || c.name_cz === it.name)); });
    if (exact) return exact;
    var T = toks(it.name_cz || it.name); if (T.length < 2) return null;
    var nums = T.filter(function (w) { return /\d/.test(w); }), best = null, bs = 0;
    list.forEach(function (c) {
      var C = toks(c.name_cz || c.name), set = {};
      C.forEach(function (w) { set[w] = 1; });
      if (!nums.every(function (w) { return set[w]; })) return;
      var hit = T.filter(function (w) { return set[w]; }).length / T.length;
      if (hit >= 0.75 && (hit > bs || (hit === bs && best && C.length < toks(best.name_cz || best.name).length))) { best = c; bs = hit; }
    });
    return best;
  }
  // material line with the price from the stock or the price list (0 = the plumber fills it in)
  function matItem(ua, cz, unit, qty, catalog, stock) {
    if (!(qty > 0)) return null;
    var it = { name: ua, name_cz: cz };
    var st = match((stock || []).filter(function (s) { return s.price; }), it) || (stock || []).find(function (s) { return s.name === ua; });
    var c = match((catalog || []).filter(function (s) { return s.kind === 'mat' && s.price; }), it);
    return { kind: 'mat', name: ua, name_cz: cz, unit: unit, qty: unit === 'м' ? Math.ceil(qty) : Math.round(qty * 100) / 100, price: (st && st.price) || (c && c.price) || 0, stock_id: st ? st.id : null };
  }

  // ---- templates: a few answers → the whole estimate ----
  // build(p) returns { ops: [[op, qty]], mats: [[ua, cz, unit, qty]], notes: [] }
  var TEMPLATES = [
    {
      k: 'bath', ua: 'Ванна під ключ (сантехніка)', sub: 'Демонтаж, нові труби, прилади, випробування',
      fields: [
        ['demont', 'check', 'Демонтаж старої ванної', true],
        ['wc', 'select', 'Унітаз', 'wall', [['wall', 'Підвісний з інсталяцією'], ['floor', 'Компакт'], ['none', 'Без унітазу']]],
        ['wash', 'select', 'Купання', 'kout', [['vana', 'Ванна'], ['kout', 'Душовий кут з піддоном'], ['zlab', 'Душ із трапом / жолобом'], ['both', 'Ванна і душ'], ['none', 'Нічого']]],
        ['umyv', 'select', 'Умивальників', '1', [['0', '0'], ['1', '1'], ['2', '2']]],
        ['pracka', 'check', 'Підключення пральки', true],
        ['zebrik', 'check', 'Рушникосушка (опалення)', true],
        ['water_m', 'number', 'Нових труб води (холодна + гаряча), м', 14],
        ['sewer_m', 'number', 'Нової каналізації, м', 6],
        ['drazky', 'check', 'Труби в штробах (штроблення)', true],
        ['ours', 'check', 'Санфаянс і змішувачі купуємо ми (інакше — клієнт)', false]
      ],
      build: function (p) {
        var wc = p.wc !== 'none', vana = p.wash === 'vana' || p.wash === 'both', kout = p.wash === 'kout' || p.wash === 'both', zlab = p.wash === 'zlab', umyv = Number(p.umyv) || 0;
        var shower = kout || zlab;
        var water = umyv + (wc ? 1 : 0) + (vana ? 1 : 0) + (shower ? 1 : 0) + (p.pracka ? 1 : 0);
        var drains = umyv + (wc ? 1 : 0) + (vana ? 1 : 0) + (shower ? 1 : 0) + (p.pracka ? 1 : 0);
        var ops = [];
        if (p.demont) ops.push(['demont_fx', Math.max(2, water)], ['demont_pipe', Math.round(p.water_m * 0.6)]);
        if (p.drazky) ops.push(['drazka', Math.round((p.water_m + p.sewer_m) * 0.6)]);
        ops.push(['water_pipe', p.water_m], ['sewer_pipe', p.sewer_m], ['fx_water', water], ['fx_sewer', drains]);
        if (p.wc === 'wall') ops.push(['wc_wall', 1]); else if (p.wc === 'floor') ops.push(['wc_floor', 1]);
        if (umyv) ops.push(['umyv', umyv]);
        if (vana) ops.push(['vana', 1]);
        if (kout) ops.push(['sprcha_kout', 1]);
        if (zlab) ops.push(['zlab', 1]);
        if (shower) ops.push(['sprcha_set', 1]);
        if (p.pracka) ops.push(['pracka', 1]);
        if (p.zebrik) ops.push(['zebrik', 1]);
        ops.push(['test_water', 1]);
        if (p.demont) ops.push(['odvoz', 1]);
        var mats = [
          ['Труба PPR PN20 20×3,4', 'Trubka PPR PN20 20×3,4', 'м', p.water_m],
          ['Ізоляція для труби 20', 'Izolace návleková 20', 'м', Math.ceil(p.water_m / 2)],
          ['Кутовий вентиль ½″×⅜″', 'Rohový ventil ½″×⅜″', 'шт', umyv * 2 + (wc ? 1 : 0)],
          ['Вентиль для пральки ½″×¾″', 'Pračkový ventil ½″×¾″', 'шт', p.pracka ? 1 : 0],
          ['Труба HT DN50', 'Trubka HT DN50', 'м', Math.ceil(p.sewer_m * (wc ? 0.6 : 1))],
          ['Труба HT DN110', 'Trubka HT DN110', 'м', wc ? Math.ceil(p.sewer_m * 0.4) : 0],
          ['Сифон для умивальника', 'Umyvadlový sifon', 'шт', umyv],
          ['Сифон для ванни', 'Vanový sifon', 'шт', vana ? 1 : 0],
          ['Сифон для пральки', 'Pračkový sifon', 'шт', p.pracka ? 1 : 0]
        ];
        if (p.ours) {
          if (p.wc === 'wall') mats.push(['Інсталяційна система для підвісного WC з кнопкою', 'Předstěnový instalační systém pro závěsné WC vč. tlačítka', 'шт', 1], ['Унітаз підвісний із сидінням', 'Závěsné WC vč. sedátka', 'шт', 1]);
          if (p.wc === 'floor') mats.push(['Унітаз-компакт', 'WC kombi', 'шт', 1]);
          if (umyv) mats.push(['Умивальник', 'Umyvadlo', 'шт', umyv], ['Змішувач для умивальника', 'Umyvadlová baterie', 'шт', umyv]);
          if (vana) mats.push(['Ванна', 'Vana', 'шт', 1], ['Змішувач для ванни', 'Vanová baterie', 'шт', 1]);
          if (kout) mats.push(['Душовий кут із піддоном', 'Sprchový kout s vaničkou', 'шт', 1]);
          if (zlab) mats.push(['Душовий жолоб', 'Sprchový žlab', 'шт', 1]);
          if (shower) mats.push(['Душовий набір / змішувач', 'Sprchová sestava / baterie', 'шт', 1]);
          if (p.zebrik) mats.push(['Рушникосушка', 'Koupelnový otopný žebřík', 'шт', 1]);
        }
        return { ops: ops, mats: mats, notes: p.ours ? [] : ['Санфаянс і змішувачі купує клієнт — у кошторисі лише монтаж і матеріал для підключення.'] };
      }
    },
    {
      k: 'bojler', ua: 'Заміна бойлера', sub: 'Демонтаж, новий бойлер, запобіжна група, бак ГВП',
      fields: [
        ['type', 'select', 'Новий бойлер', 'el', [['el', 'Електричний'], ['ind', 'Непрямий (від котла)']]],
        ['size', 'select', 'Об’єм', '120', [['80', '80 л'], ['100', '100 л'], ['120', '120 л'], ['160', '160 л'], ['200', '200 л']]],
        ['demont', 'check', 'Демонтаж і вивезення старого', true],
        ['exp', 'check', 'Розширювальний бак ГВП', true],
        ['ours', 'check', 'Бойлер купуємо ми', true]
      ],
      build: function (p) {
        var el = p.type === 'el', ops = [];
        if (p.demont) ops.push(['bojler_demont', 1]);
        ops.push([el ? 'bojler_el' : 'bojler_ind', 1], ['pojist_set', 1]);
        if (p.exp) ops.push(['exp_tv', 1]);
        if (p.demont) ops.push(['odvoz', 1]);
        var mats = [
          ['Запобіжний клапан для бойлера', 'Pojistný ventil k bojleru', 'шт', 1],
          ['Гнучкий шланг ¾″', 'Flexi hadice ¾″', 'шт', el ? 2 : 4],
          ['Кульовий кран ¾″', 'Kulový ventil ¾″', 'шт', el ? 2 : 4],
          ['Розширювальний бак для ГВП', 'Expanzní nádoba pro TV', 'шт', p.exp ? 1 : 0]
        ];
        if (p.ours) mats.unshift(el ? ['Бойлер електричний ' + p.size + ' л', 'Elektrický ohřívač vody ' + p.size + ' l', 'шт', 1] : ['Бойлер непрямий ' + p.size + ' л', 'Nepřímotopný ohřívač vody ' + p.size + ' l', 'шт', 1]);
        return { ops: ops, mats: mats, notes: el ? ['Електричний бойлер підключаємо до готової розетки / вимикача; нову лінію робить електрик.'] : [] };
      }
    },
    {
      k: 'kotel', ua: 'Заміна котла', sub: 'Демонтаж, новий котел, димохід, промивання, пуск',
      fields: [
        ['type', 'select', 'Новий котел', 'gas', [['gas', 'Газовий конденсаційний'], ['el', 'Електрокотел']]],
        ['flue', 'select', 'Димохід (для газового)', 'coax', [['coax', 'Коаксіальний через стіну'], ['liner', 'Вкладка в комин'], ['keep', 'Залишаємо наявний']]],
        ['demont', 'check', 'Демонтаж і вивезення старого', true],
        ['flush', 'check', 'Промивання системи й магнітний фільтр', true],
        ['regulator', 'check', 'Кімнатний терморегулятор', true],
        ['heads', 'number', 'Нових термоголовок на радіатори, шт', 0],
        ['ours', 'check', 'Котел купуємо ми', true]
      ],
      build: function (p) {
        var gas = p.type === 'gas', ops = [], heads = Math.max(0, Math.round(p.heads) || 0);
        if (p.demont) ops.push(['kotel_demont', 1]);
        ops.push([gas ? 'kotel_gas' : 'kotel_el', 1]);
        if (gas) {
          if (p.flue === 'coax') ops.push(['flue_coax', 1]); else if (p.flue === 'liner') ops.push(['flue_liner', 1]);
          ops.push(['condensate', 1], ['gas_connect', 1]);
        }
        if (p.flush) ops.push(['flush_heat', 1], ['filter_mag', 1]);
        if (p.regulator) ops.push(['regulator', 1]);
        if (heads) ops.push(['trv_head', heads]);
        ops.push(['fill_heat', 1], ['test_heat', 1], ['startup', 1]);
        if (p.demont) ops.push(['odvoz', 1]);
        if (gas) ops.push(['rev_gas', 1]);
        if (gas && p.flue !== 'keep') ops.push(['rev_flue', 1]);
        var mats = [
          ['Кульовий кран 1″', 'Kulový ventil 1″', 'шт', 4],
          ['Газовий кульовий кран ½″', 'Kulový kohout plynový ½″', 'шт', gas ? 1 : 0],
          ['Магнітний фільтр', 'Magnetický filtr', 'шт', p.flush ? 1 : 0],
          ['Інгібітор для системи опалення', 'Inhibitor pro otopné soustavy', 'шт', p.flush ? 1 : 0],
          ['Кімнатний терморегулятор', 'Prostorový termostat', 'шт', p.regulator ? 1 : 0],
          ['Термоголовка', 'Termostatická hlavice', 'шт', heads],
          ['Коаксіальний димохід 60/100, комплект', 'Koaxiální odkouření 60/100, sada', 'компл', gas && p.flue === 'coax' ? 1 : 0],
          ['Комінна вкладка для конденсаційного котла, комплект', 'Komínová vložka pro kondenzační kotel, sada', 'компл', gas && p.flue === 'liner' ? 1 : 0]
        ];
        if (p.ours) mats.unshift(gas ? ['Котел газовий конденсаційний', 'Plynový kondenzační kotel', 'шт', 1] : ['Електрокотел', 'Elektrokotel', 'шт', 1]);
        var notes = gas ? ['Газ: підключення котла й вихідну ревізію виконує особа з допуском TIČR — ревізію додано окремою позицією.', 'Новий або змінений димохід перевіряє коминик (revize spalinové cesty) до пуску котла.'] : ['Електрокотел потребує окремої лінії й дозволеної потужності — це робить електрик.'];
        return { ops: ops, mats: mats, notes: notes };
      }
    }
  ];

  function values(t, f) {
    var p = {};
    t.fields.forEach(function (x) {
      var el = f.elements[x[0]];
      p[x[0]] = x[1] === 'check' ? el.checked : x[1] === 'number' ? Math.max(0, Number(String(el.value).replace(',', '.')) || 0) : el.value;
    });
    return p;
  }
  function fieldHtml(x) {
    if (x[1] === 'check') return '<label class="check"><input type="checkbox" name="' + x[0] + '"' + (x[3] ? ' checked' : '') + '> ' + esc(x[2]) + '</label>';
    if (x[1] === 'select') return '<label class="f">' + esc(x[2]) + '<select name="' + x[0] + '">' + x[4].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === x[3] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
    return fld(x[2], x[0], x[3], 'number', 'inputmode="decimal" step="any" min="0"');
  }
  function lines(t, p, catalog, stock) {
    var b = t.build(p);
    var w = works(b.ops);
    var m = b.mats.map(function (x) { return matItem(x[0], x[1], x[2], x[3], catalog, stock); }).filter(Boolean);
    return { works: w, mats: m, notes: b.notes || [] };
  }
  var hrs = function (n) { return String(Math.round(n * 10) / 10).replace('.', ','); };
  function previewHtml(L) {
    var h = L.works.reduce(function (s, i) { return s + (i.norm_h || 0) * i.qty; }, 0);
    var ws = L.works.reduce(function (s, i) { return s + Math.round(i.price * i.qty); }, 0), ms = L.mats.reduce(function (s, i) { return s + Math.round(i.price * i.qty); }, 0);
    var noPrice = L.mats.filter(function (i) { return !i.price; }).length;
    var row = function (i) { return '<div class="row-between small"><span>' + esc(i.name) + ' <span class="muted">× ' + String(i.qty).replace('.', ',') + ' ' + esc(i.unit) + '</span></span><b>' + (i.price ? kc(Math.round(i.price * i.qty)) : '<span class="muted">ціна?</span>') + '</b></div>'; };
    return '<span class="label">Роботи · ' + hrs(h) + ' нормо-год × ' + kc(rate()) + (coef() !== 1 ? ' × ' + String(coef()).replace('.', ',') : '') + '</span>' + L.works.map(row).join('') +
      (L.mats.length ? '<span class="label" style="margin-top:10px">Матеріали</span>' + L.mats.map(row).join('') : '') +
      '<div class="row-between" style="border-top:1px solid var(--line2);margin-top:8px;padding-top:8px"><b>Разом</b><b>' + kc(ws + ms) + '</b></div>' +
      (noPrice ? '<p class="hint" style="margin:6px 0 0">' + noPrice + ' матеріал(и) без ціни: їх немає в Прайсі чи на Складі — впишіть ціну в кошторисі.</p>' : '') +
      L.notes.map(function (n) { return '<p class="hint" style="margin:6px 0 0">' + esc(n) + '</p>'; }).join('');
  }

  // Estimate screen: pick a template → answer a few questions → lines go into the estimate
  function templateDlg(catalog, stock, onAdd) {
    VI.openDlg('<div class="in"><h2>Кошторис за шаблоном</h2><p class="hint" style="margin:0 0 6px">Роботи рахуються за нормо-годинами (' + kc(rate()) + '/год' + (coef() !== 1 ? ', коефіцієнт ' + String(coef()).replace('.', ',') : '') + '). Ставку й норми змінює власник у Налаштуваннях.</p>' +
      '<div class="list">' + TEMPLATES.map(function (t) {
        return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="tplPick" data-k="' + t.k + '"><span class="grow"><span class="t">' + esc(t.ua) + '</span><span class="s">' + esc(t.sub) + '</span></span></button>';
      }).join('') + '</div><button type="button" class="btn block" data-close style="margin-top:12px">Скасувати</button></div>');
    var act = VI.getAct();
    act.tplPick = function (el) {
      var t = TEMPLATES.find(function (x) { return x.k === el.dataset.k; });
      VI.openDlg('<form id="tplF"><h2>' + esc(t.ua) + '</h2>' + t.fields.map(fieldHtml).join('') + '<div id="tplPrev" class="card" style="margin-top:10px;padding:12px"></div>' + VI.dlgButtons('Додати в кошторис') + '</form>', function (fd, f) {
        var L = lines(t, values(t, f), catalog, stock);
        if (!L.works.length && !L.mats.length) throw new Error('Нічого додавати');
        return onAdd(L.works.concat(L.mats));
      });
      var f = document.getElementById('tplF');
      var upd = function () { document.getElementById('tplPrev').innerHTML = previewHtml(lines(t, values(t, f), catalog, stock)); };
      f.addEventListener('input', upd); f.addEventListener('change', upd); upd();
    };
  }

  // Settings: the norm table (hours per operation, Kč for subcontractors)
  function normsDlg(onSave) {
    var o = overrides(), groups = [];
    OPS.forEach(function (x) { if (groups.indexOf(x.g) < 0) groups.push(x.g); });
    VI.openDlg('<form><h2>Нормо-години</h2><p class="hint" style="margin:0 0 8px">Скільки людино-годин іде на одиницю роботи. Ціна роботи = норма × ставка × коефіцієнт. Порожнє поле — типова норма.</p>' +
      groups.map(function (g) {
        return '<span class="label" style="margin-top:10px">' + esc(g) + '</span>' + OPS.filter(function (x) { return x.g === g; }).map(function (x) {
          var unit = x.kc ? 'Kč' : 'год / ' + x.unit;
          return '<label class="f" style="display:grid;grid-template-columns:1fr 92px;align-items:center;gap:8px;margin:4px 0"><span class="small">' + esc(x.ua) + ' <span class="muted">(' + unit + ', типово ' + String(x.kc || x.h).replace('.', ',') + ')</span></span>' +
            '<input name="' + x.k + '" type="number" step="any" min="0" inputmode="decimal" value="' + (o[x.k] != null ? o[x.k] : '') + '" placeholder="' + String(x.kc || x.h) + '"></label>';
        }).join('');
      }).join('') + VI.dlgButtons('Зберегти норми') + '</form>', function (fd) {
      var out = {};
      OPS.forEach(function (x) { var v = String(fd.get(x.k) || '').replace(',', '.').trim(); if (v !== '' && isFinite(Number(v)) && Number(v) >= 0) out[x.k] = Number(v); });
      return onSave(out);
    });
  }

  // Settings: planned norm-hours against the real time measured on site
  function calibrationDlg(onApply) {
    return VI.api('GET', 'norms/calibration').then(function (r) {
      var rows = r.jobs.slice(0, 20).map(function (j) {
        return '<div class="row-between small"><a href="#/job/' + j.id + '" data-close>№' + j.id + ' ' + esc(j.title || 'Виклик') + '</a><span>' + hrs(j.planned) + ' → ' + hrs(j.actual) + ' год · <b>' + String(j.ratio).replace('.', ',') + '</b></span></div>';
      }).join('');
      VI.openDlg('<div class="in"><h2>Норми проти реального часу</h2>' +
        (r.count ? '<p class="hint" style="margin:0 0 8px">Заявки за останній рік, де кошторис рахувався за нормами, а час на місці записано таймером. Число справа — у скільки разів реально довше (більше 1) чи швидше (менше 1).</p>' + rows +
          '<div class="row-between" style="border-top:1px solid var(--line2);margin-top:8px;padding-top:8px"><span>Медіана з ' + r.count + ' заявок</span><b>' + String(r.median).replace('.', ',') + '</b></div>' +
          '<div class="row-between"><span>Зараз у налаштуваннях</span><b>' + String(r.norm_k).replace('.', ',') + '</b></div>' +
          (r.count < 5 ? '<p class="hint">Поки мало даних — краще дочекатися хоча б 5 заявок.</p>' : '') +
          '<div class="btns"><button type="button" class="btn" data-close>Закрити</button><button type="button" class="btn primary" data-act="calApply" data-v="' + r.suggest + '">Поставити коефіцієнт ' + String(r.suggest).replace('.', ',') + '</button></div>'
          : '<p>Ще немає з чим звіряти. Потрібні виконані заявки, де:</p><ul class="warn-list"><li>роботи додано з шаблону або з розрахунку (за нормо-годинами);</li><li>на місці вмикали таймер «Почати роботу».</li></ul><button type="button" class="btn dark block" data-close>Зрозуміло</button>') + '</div>');
      VI.getAct().calApply = function (el) { return onApply(Number(el.dataset.v)); };
    });
  }

  window.VI_NORMS = {
    OPS: OPS, TEMPLATES: TEMPLATES, rate: rate, coef: coef, hours: hours, workItem: workItem, works: works, merge: merge,
    match: match, matItem: matItem, lines: lines, templateDlg: templateDlg, normsDlg: normsDlg, calibrationDlg: calibrationDlg, DEFAULT_RATE: DEFAULT_RATE
  };
})();
