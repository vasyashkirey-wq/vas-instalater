/* Váš Instalatér — програма для сантехніка (PWA).
   One file, no build step. Screens are functions view*(); the router picks one by the #hash.
   Buttons use data-act="name" → handled by the current screen's ACT object. */
(function () {
  'use strict';

  // ---------- small helpers ----------
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var kc = function (n) { return Math.round(Number(n) || 0).toLocaleString('cs-CZ') + ' Kč'; };
  var app = $('#app'), tabbar = $('#tabbar'), dlg = $('#dlg'), toastEl = $('#toast');
  var ME = null;          // { user, team, settings, vapid }
  var ACT = {};           // click handlers of the current screen
  var renderId = 0;
  var installPrompt = null;

  // the language of the app (i18n.js): Ukrainian as written here, or Czech translated on the screen
  var I18N = window.VI_I18N || { lang: 'uk', t: function (x) { return x; }, ready: Promise.resolve(), set: function () {} };
  var CS = I18N.lang === 'cs';
  var DAYS = CS ? ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'] : ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  var DAYS_FULL = CS ? ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'] : ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];
  var MONTHS = CS ? ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'] : ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
  var MONTHS_NOM = CS ? ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'] : ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
  var STATUS = { 'new': 'Нова', planned: 'Заплановано', done: 'Виконано', paid: 'Оплачено', cancel: 'Скасовано' };
  var ROLE = { owner: 'Власник', partner: 'Партнер', master: 'Майстер' };

  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseYmd(s) { var p = String(s).slice(0, 10).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function monday(d) { var x = new Date(d); var wd = (x.getDay() + 6) % 7; return addDays(x, -wd); }
  function timeOf(s) { return s && s.length >= 16 ? s.slice(11, 16) : ''; }
  function dateWords(d) { return CS ? d.getDate() + '. ' + MONTHS[d.getMonth()] : d.getDate() + ' ' + MONTHS[d.getMonth()]; }   // 6. prosince · 6 грудня
  function dayLabel(s) { var d = parseYmd(s); return DAYS_FULL[d.getDay()] + (CS ? ' ' : ', ') + dateWords(d); }
  function shortDate(s) { if (!s) return ''; var d = parseYmd(s); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear(); }
  function czWhen(s) { if (!s) return ''; var d = parseYmd(s); return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear() + (timeOf(s) ? ', ' + timeOf(s) : ''); }
  function phoneIntl(p) { var d = String(p || '').replace(/\D/g, ''); if (d.length === 9) d = '420' + d; return d; }
  function money() { return ME && (ME.user.role === 'owner' || ME.user.role === 'partner'); }
  function worker(id) { return (ME.team || []).find(function (u) { return u.id === id; }); }
  function firm() { return (ME && ME.settings && ME.settings.firm) || 'Váš Instalatér'; }
  function mapsUrl(addr) { return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(addr || ''); }
  function go(h) { if (location.hash === h) render(); else location.hash = h; }
  function desk() { return window.matchMedia('(min-width: 1024px)').matches; }   // same breakpoint as app.css
  // Times the server writes itself are UTC ("2026-12-05 13:30:00" or ISO with Z); show them in this device's time.
  // Planned times (start_at "2026-12-05T14:30") are already local and are never passed here.
  function utcDate(s) { if (!s) return null; var t = String(s); if (!/(Z|[+-]\d\d:?\d\d)$/.test(t)) t = t.replace(' ', 'T') + 'Z'; var d = new Date(t); return isNaN(d) ? null : d; }
  function hhmm(s) { var d = utcDate(s); return d ? pad(d.getHours()) + ':' + pad(d.getMinutes()) : ''; }
  function whenLocal(s) {
    var d = utcDate(s); if (!d) return '';
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + (d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() : '') + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function mins(s) { return s && s.length >= 16 ? Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) : null; }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0]; }
  function plural(n, one, few, many) { if (CS) return I18N.plural(n, one, few, many); var a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many; }
  // Google Maps directions through several addresses (from where the phone is now; at most 9 stops on the way)
  function routeUrl(addrs) {
    return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(addrs[addrs.length - 1]) +
      (addrs.length > 1 ? '&waypoints=' + encodeURIComponent(addrs.slice(0, -1).slice(0, 9).join('|')) : '');
  }
  function av(name, color) { return '<span class="av" style="background:' + esc(color || '#9AA1A9') + '">' + esc((String(name || '?').trim()[0] || '?').toUpperCase()) + '</span>'; }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  // ---------- icons ----------
  var I = {
    drop: '<path d="M12 3s-6 6.6-6 11a6 6 0 0 0 12 0c0-4.4-6-11-6-11z"/>',
    home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.8.7 3 2.5 3.5 5.2"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    alert: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    send: '<path d="M4 12 20 4l-6 16-3-7z"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5M9 7h6"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c.3 2 2 3.8 4.5 4.5l1-1.3 2 .8c-.2 1.4-1.3 2-2.5 1.8-3-.5-5.7-3.2-6-6.2-.1-1.2.5-2.3 1.8-2.4l.8 2z"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1L3.2 9.4l6.1-.8z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    out: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    wallet: '<rect x="3" y="6.5" width="18" height="13.5" rx="2"/><path d="M3 10.5h18M15.5 15h2M6 6.5 15 3.5l1.5 3"/>',
    car: '<path d="M3.5 16.5V12l2.2-5.2A1.5 1.5 0 0 1 7.1 6h9.8a1.5 1.5 0 0 1 1.4.8l2.2 5.2v4.5z"/><path d="M3.5 12h17M6.5 16.5V19M17.5 16.5V19"/><circle cx="7.5" cy="14.2" r=".6"/><circle cx="16.5" cy="14.2" r=".6"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'
  };
  function icon(n, size, color) {
    return '<svg width="' + (size || 22) + '" height="' + (size || 22) + '" viewBox="0 0 24 24" fill="none" stroke="' + (color || 'currentColor') + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + I[n] + '</svg>';
  }

  // ---------- API ----------
  function api(method, path, data, isForm) {
    var opt = { method: method, headers: {}, credentials: 'same-origin' };
    if (data !== undefined) {
      if (isForm) opt.body = data;
      else { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(data); }
    }
    // Data for a screen the person has already left is dropped (never resolves), so a slow
    // answer can't paint the old screen over the new one, e.g. home over «Нова заявка»
    // tapped while home was still loading. Saving (POST/PATCH/DELETE) always finishes.
    var gen = renderId, never = function () { return new Promise(function () {}); };
    var left = function () { return method === 'GET' && path !== 'me' && gen !== renderId; };
    return fetch('/api/app/' + path, opt).catch(function () {
      if (left()) return never();
      throw new Error('Немає звʼязку з інтернетом. Спробуйте ще раз.');
    }).then(function (r) {
      if (r.headers.get('x-offline') === '1') toast('Без інтернету — показую збережене');
      return r.json().catch(function () { return null; }).then(function (j) {
        if (r.status === 401 && path.indexOf('auth/') !== 0) { ME = null; go('#/login'); throw new Error('Потрібно увійти'); }
        if (left()) return never();
        if (!r.ok) { var err = new Error((j && j.error) || ('Помилка ' + r.status)); err.status = r.status; err.data = j; throw err; }
        return j;
      });
    });
  }

  // ---------- layout helpers ----------
  function page(inner, cls) { return '<main class="page ' + (cls || '') + '">' + inner + '</main>'; }
  function top(title, back, sub, right) {
    return '<header class="top">' +
      (back ? '<a class="icon-btn" href="' + back + '" aria-label="Назад">' + icon('back', 20) + '</a>' : '') +
      '<div class="grow"><h1 style="font-size:22px">' + esc(title) + '</h1>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>' + (right || '') + '</header>';
  }
  function fld(label, name, value, type, attrs) {
    if (type === 'textarea') return '<label class="f">' + esc(label) + '<textarea name="' + name + '" ' + (attrs || '') + '>' + esc(value) + '</textarea></label>';
    return '<label class="f">' + esc(label) + '<input type="' + (type || 'text') + '" name="' + name + '" value="' + esc(value) + '" ' + (attrs || '') + '></label>';
  }
  function chip(status) { return '<span class="chip ' + status + '">' + (STATUS[status] || status) + '</span>'; }
  function seg(items, cur, act) {
    return '<div class="seg" role="group">' + items.map(function (it) {
      return '<button type="button" class="' + (String(it[0]) === String(cur) ? 'on' : '') + '" data-act="' + act + '" data-v="' + esc(it[0]) + '">' + esc(it[1]) + '</button>';
    }).join('') + '</div>';
  }

  // Phone: bottom tab bar with 5 tabs. Computer (≥1024px, see app.css): the same <nav> becomes a left
  // sidebar that also shows the brand, a "new request" button and every tool from the "Ще" screen.
  function renderTabbar(tab, path) {
    var t = [['home', '#/', 'home', 'Головна'], ['zayavky', '#/zayavky', 'cal', 'Заявки'], ['klienty', '#/klienty', 'users', 'Клієнти'], ['sklad', '#/sklad', 'box', 'Склад'], ['more', '#/more', 'more', 'Ще']];
    var tools = [['#/vypocet', 'calc', 'Розрахунок'], ['#/karta', 'pin', 'Карта'], ['#/servis', 'bell', 'Сервіс і відгуки']];
    if (money()) tools.push(['#/zvit', 'chart', 'Гроші', MONEY_PATHS], ['#/web', 'star', 'На сайті'], ['#/zhurnal', 'clock', 'Журнал і кошик', ['#/zhurnal', '#/koshyk']]);
    else tools.push(['#/kasa', 'wallet', 'Каса й заробіток', ['#/kasa', '#/zarplata']]);
    tools.push(['#/dovidnyk', 'book', 'Довідник'], ['#/katalog', 'doc', 'Прайс'], ['#/komanda', 'users', 'Команда й вихідні']);
    var link = function (href, ic, label, on, cls) {
      return '<a href="' + href + '" class="' + (cls || '') + (on ? ' on' : '') + '"' + (on ? ' aria-current="page"' : '') + '>' + icon(ic) + label + '</a>';
    };
    tabbar.innerHTML =
      '<div class="sb-brand"><div class="logo">' + icon('drop') + '</div><div><b>' + esc(firm()) + '</b><span>' + esc(ME.user.name) + '</span></div></div>' +
      '<a class="sb-new" href="#/job/new">' + icon('plus', 20) + 'Нова заявка</a>' +
      t.map(function (x) { return link(x[1], x[2], x[3], x[0] === tab, x[0] === 'more' ? 't-more' : ''); }).join('') +
      '<div class="sb-extra"><span class="sb-label">Інструменти</span>' + tools.map(function (x) { return link(x[0], x[1], x[2], (x[3] || [x[0]]).indexOf(path) >= 0); }).join('') + '</div>' +
      link('#/settings', 'gear', 'Налаштування', path === '#/settings', 'sb-set');
  }

  // ---------- dialogs ----------
  function openDlg(html, onSubmit) {
    dlg.innerHTML = html;
    if (!dlg.open) { dlg.showModal(); dlgAt = Date.now(); }
    var f = dlg.querySelector('form');
    if (f && onSubmit) {
      f.onsubmit = function (e) {
        e.preventDefault();
        var btn = f.querySelector('[type=submit]');
        if (btn) btn.disabled = true;
        Promise.resolve().then(function () { return onSubmit(new FormData(f), f); }).then(function (keep) {
          if (keep !== 'keep') dlg.close();
        }).catch(function (err) {
          var el = f.querySelector('.err') || f.appendChild(Object.assign(document.createElement('p'), { className: 'err' }));
          el.textContent = err.message;
        }).then(function () { if (btn) btn.disabled = false; });
      };
    }
  }
  function dlgButtons(okText, extra) {
    return '<div class="btns">' + (extra || '') + '<button type="button" class="btn" data-close>Скасувати</button><button type="submit" class="btn primary">' + esc(okText || 'Зберегти') + '</button></div>';
  }
  function askNumber(title, value, cb) {
    openDlg('<form>' + '<h2>' + esc(title) + '</h2>' + fld('', 'v', value, 'number', 'inputmode="decimal" step="any" autofocus') + dlgButtons('Готово') + '</form>', function (fd) { return cb(Number(String(fd.get('v')).replace(',', '.')) || 0); });
  }
  function confirmDlg(text, okText, cb) {
    openDlg('<form><p style="margin:0;font-size:16px">' + esc(text) + '</p>' + dlgButtons(okText || 'Так') + '</form>', function () { return cb(); });
  }
  function shareDlg(title, text, link, view, phone) {
    var full = text + (link ? ' ' + link : ''), ph = phone ? phoneIntl(phone) : '';
    openDlg('<div class="in"><h2>' + esc(title) + '</h2><div class="bubble" translate="no">' + esc(full) + '</div>' +
      '<div class="grid2">' +
      '<a class="btn" href="sms:' + (ph ? '+' + ph : '') + '?body=' + encodeURIComponent(full) + '">' + icon('send', 18) + 'SMS</a>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent(full) + '">' + icon('wa', 18) + 'WhatsApp</a>' +
      (view ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(view) + '">' + icon('doc', 18) + 'Переглянути</a>' : '') +
      '<button type="button" class="btn" data-act="copyText" data-text="' + esc(full) + '">' + icon('copy', 18) + 'Копіювати</button>' +
      (navigator.share ? '<button type="button" class="btn" data-act="shareText" data-text="' + esc(full) + '">' + icon('link', 18) + 'Поділитись</button>' : '') +
      '</div><button type="button" class="btn dark" data-close>Готово</button></div>');
  }
  // Warnings from the server after planning: the same person twice within 2 hours, or on a day off
  var pendingWarn = null;
  function warnDlg(list) {
    if (!list || !list.length) return;
    openDlg('<div class="in"><h2 class="h-ic">' + icon('alert', 22, '#B45309') + 'Зверніть увагу</h2><ul class="warn-list">' +
      list.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' +
      '<p class="hint" style="margin:0">Зміни збережено. Якщо так і задумано — нічого робити не треба.</p><button type="button" class="btn dark" data-close>Зрозуміло</button></div>');
  }
  function flushWarn() { if (pendingWarn) { var w = pendingWarn; pendingWarn = null; warnDlg(w); } }

  // Money screens share one sub-menu and one month (a worker sees only his own cash and pay)
  var MONEY_PATHS = ['#/zvit', '#/kasa', '#/borhy', '#/vytraty', '#/zarplata'];
  var repMonth = ymd(new Date()).slice(0, 7);
  function moneyNav(cur) {
    var items = money() ? [['#/zvit', 'Звіт'], ['#/kasa', 'Каса'], ['#/borhy', 'Борги'], ['#/vytraty', 'Витрати'], ['#/zarplata', 'Зарплата']]
      : [['#/kasa', 'Моя каса'], ['#/zarplata', 'Мій заробіток']];
    return '<nav class="subnav" aria-label="Гроші">' + items.map(function (x) {
      return '<a href="' + x[0] + '"' + (x[0] === cur ? ' class="on" aria-current="page"' : '') + '>' + x[1] + '</a>';
    }).join('') + '</nav>';
  }
  function monthBar() {
    var y = Number(repMonth.slice(0, 4)), m = Number(repMonth.slice(5, 7));
    return '<div class="row-between card" style="flex-direction:row;padding:4px;align-items:center"><button type="button" class="icon-btn" style="border:0" data-act="mon" data-v="-1" aria-label="Попередній місяць">' + icon('back', 20) + '</button>' +
      '<b>' + MONTHS_NOM[m - 1] + ' ' + y + '</b><button type="button" class="icon-btn" style="border:0" data-act="mon" data-v="1" aria-label="Наступний місяць">' + icon('right', 20) + '</button></div>';
  }
  function shiftMonth(n) { var d = new Date(Number(repMonth.slice(0, 4)), Number(repMonth.slice(5, 7)) - 1 + n, 15); repMonth = d.getFullYear() + '-' + pad(d.getMonth() + 1); }

  // send to a specific client phone
  function smsLinks(phone, text) {
    return '<div class="btns"><a class="btn" href="sms:+' + phoneIntl(phone) + '?body=' + encodeURIComponent(text) + '">' + icon('send', 18) + 'SMS</a>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/' + phoneIntl(phone) + '?text=' + encodeURIComponent(text) + '">' + icon('wa', 18) + 'WhatsApp</a></div>';
  }

  // ---------- global events ----------
  document.addEventListener('click', function (e) {
    var c = e.target.closest('[data-close]');
    if (c) { dlg.close(); return; }
    var a = e.target.closest('[data-act]');
    if (!a) return;
    var fn = ACT[a.dataset.act] || GLOBAL_ACT[a.dataset.act];
    if (fn) {
      e.preventDefault();
      var p;
      try { p = Promise.resolve(fn(a, e)); } catch (err) { p = Promise.reject(err); }   // a check that throws at once also ends in a toast
      p.catch(function (err) { toast(err.message); });
    }
  });
  // a tap on the backdrop closes the dialog — but not the click of the very tap that opened it: on a touch screen the
  // browser sends that click after the dialog is already open, at the same place (a tap on the plan opens a dialog)
  var dlgAt = 0;
  dlg.addEventListener('click', function (e) { if (e.target === dlg && Date.now() - dlgAt > 450) dlg.close(); });

  var GLOBAL_ACT = {
    copyText: function (el) {
      return navigator.clipboard.writeText(el.dataset.text).then(function () { toast('Скопійовано'); });
    },
    shareText: function (el) { return navigator.share({ text: el.dataset.text }).catch(function () {}); },
    photo: function (el) {
      openDlg('<div class="in" style="padding:0"><img class="viewer" src="' + esc(el.dataset.src) + '" alt="Фото"><div style="padding:12px"><button class="btn block" data-close>Закрити</button></div></div>');
    },
    voice: function (el) { dictate($(el.dataset.target), el); }
  };

  // ---------- photos, voice, signature ----------
  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\//.test(file.type) || !window.createImageBitmap) return resolve(file);
      createImageBitmap(file).then(function (img) {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.82);
      }).catch(function () { resolve(file); });
    });
  }
  function uploadPhotos(jobId, kind, files) {
    var list = Array.prototype.slice.call(files || [], 0, 10);
    toast('Завантажую фото…');
    return list.reduce(function (p, f) {
      return p.then(function () { return shrink(f); }).then(function (small) {
        var fd = new FormData();
        fd.append('kind', kind);
        fd.append('file', small, 'foto.jpg');
        return api('POST', 'jobs/' + jobId + '/photos', fd, true);
      });
    }, Promise.resolve());
  }
  function photoGrid(photos, kind, jobId, canAdd, canDelete) {
    var list = photos.filter(function (p) { return p.kind === kind; });
    return '<div class="photos">' + list.map(function (p) {
      return '<div class="photo"><img src="/api/app/photos/' + p.id + '" alt="Фото" loading="lazy" data-act="photo" data-src="/api/app/photos/' + p.id + '">' +
        (canDelete ? '<button type="button" aria-label="Видалити фото" data-act="delPhoto" data-id="' + p.id + '">×</button>' : '') + '</div>';
    }).join('') + (canAdd ? '<label class="add-photo">' + icon('cam') + 'Додати<input type="file" accept="image/*" multiple data-upload="' + kind + '" data-job="' + jobId + '"></label>' : '') + '</div>';
  }
  document.addEventListener('change', function (e) {
    var inp = e.target.closest('input[data-upload]');
    if (!inp || !inp.files.length) return;
    uploadPhotos(inp.dataset.job, inp.dataset.upload, inp.files).then(function () { toast('Фото збережено'); render(); }).catch(function (err) { toast(err.message); });
  });

  function dictate(target, btn) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Голосовий ввід працює в Chrome на Android'); return; }
    var r = new SR();
    r.lang = CS ? 'cs-CZ' : 'uk-UA';
    r.interimResults = false;
    r.onresult = function (e) {
      var t = e.results[0][0].transcript;
      target.value = (target.value ? target.value.trim() + ' ' : '') + t;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    };
    r.onerror = function () { toast('Не почув — спробуйте ще раз'); };
    r.onend = function () { btn.classList.remove('on'); };
    btn.classList.add('on');
    r.start();
  }
  function micBtn(targetSel, label) {
    return '<button type="button" class="btn mic" data-act="voice" data-target="' + targetSel + '">' + icon('mic') + esc(label || 'Надиктувати голосом') + '</button>';
  }

  function signaturePad(box) {
    var canvas = box.querySelector('canvas');
    var ctx = canvas.getContext('2d');
    var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1D3A5C';
    var drawing = false, pad = { dirty: false };
    function pos(e) { var b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
    canvas.addEventListener('pointerdown', function (e) { drawing = true; canvas.setPointerCapture(e.pointerId); var p = pos(e); ctx.beginPath(); ctx.moveTo(p[0], p[1]); });
    canvas.addEventListener('pointermove', function (e) { if (!drawing) return; var p = pos(e); ctx.lineTo(p[0], p[1]); ctx.stroke(); pad.dirty = true; box.querySelector('.hint').style.display = 'none'; });
    canvas.addEventListener('pointerup', function () { drawing = false; });
    pad.clear = function () { ctx.clearRect(0, 0, canvas.width, canvas.height); pad.dirty = false; box.querySelector('.hint').style.display = ''; };
    pad.blob = function () { return new Promise(function (res) { canvas.toBlob(res, 'image/png'); }); };
    pad.dataUrl = function () {
      var w = 420, h = Math.round(w * canvas.height / canvas.width), c2 = document.createElement('canvas');
      c2.width = w; c2.height = h; c2.getContext('2d').drawImage(canvas, 0, 0, w, h);
      return c2.toDataURL('image/png');
    };
    return pad;
  }

  // ---------- message templates (client language) ----------
  function lang(client) { return (client && client.lang) || 'cz'; }
  var MSG = {
    accepted: function (l, when) {
      return { cz: 'Dobrý den, Vaši objednávku jsme přijali. Termín: ' + czWhen(when) + '. ' + firm(),
        ua: 'Добрий день! Ваше замовлення прийнято. Час: ' + czWhen(when) + '. ' + firm(),
        en: 'Hello, we have received your order. Appointment: ' + czWhen(when) + '. ' + firm() }[l];
    },
    onway: function (l, eta) {
      if (eta) return { cz: 'Dobrý den, jsem na cestě, u Vás budu asi v ' + eta + '. ' + firm(),
        ua: 'Добрий день! Я вже їду, буду у Вас приблизно о ' + eta + '. ' + firm(),
        en: 'Hello, I am on my way and will be with you at about ' + eta + '. ' + firm() }[l];
      return { cz: 'Dobrý den, jsem na cestě, budu u Vás asi za 20 minut. ' + firm(),
        ua: 'Добрий день! Я вже їду, буду приблизно за 20 хвилин. ' + firm(),
        en: 'Hello, I am on my way and will be there in about 20 minutes. ' + firm() }[l];
    },
    // A polite payment reminder with the invoice link (the page has the QR payment)
    payRemind: function (l, no, total, due, link) {
      return { cz: 'Dobrý den, dovolujeme si připomenout úhradu ' + (no ? 'faktury č. ' + no : 'za provedenou práci') + ' ve výši ' + kc(total) + ' (splatnost ' + czWhen(due) + ').' +
          (link ? ' Fakturu a QR platbu najdete zde: ' + link : '') + ' Pokud jste již zaplatili, děkujeme a zprávu prosím ignorujte. ' + firm(),
        ua: 'Добрий день! Нагадуємо про оплату ' + (no ? 'рахунку (faktura) № ' + no : 'виконаної роботи') + ' на ' + kc(total) + ' (термін оплати ' + czWhen(due) + ').' +
          (link ? ' Рахунок і QR для оплати: ' + link : '') + ' Якщо Ви вже оплатили — дякуємо, просто не зважайте на це повідомлення. ' + firm(),
        en: 'Hello, a friendly reminder of the payment ' + (no ? 'of invoice no. ' + no : 'for the work done') + ', ' + kc(total) + ' (due ' + czWhen(due) + ').' +
          (link ? ' Invoice and QR payment: ' + link : '') + ' If you have already paid, thank you, and please ignore this message. ' + firm() }[l];
    },
    remind: function (l, when) {
      return { cz: 'Dobrý den, připomínáme návštěvu instalatéra: ' + czWhen(when) + '. ' + firm(),
        ua: 'Добрий день! Нагадуємо про візит сантехніка: ' + czWhen(when) + '. ' + firm(),
        en: 'Hello, a reminder of the plumber visit: ' + czWhen(when) + '. ' + firm() }[l];
    },
    estimate: function (l, total, link) {
      return { cz: 'Dobrý den, posíláme rozpočet (celkem ' + kc(total) + '): ' + link + ' ' + firm(),
        ua: 'Добрий день! Кошторис (rozpočet), разом ' + kc(total) + ': ' + link + ' ' + firm(),
        en: 'Hello, here is the estimate (rozpočet), total ' + kc(total) + ': ' + link + ' ' + firm() }[l];
    },
    offer: function (l, n, link) {
      return { cz: 'Dobrý den, posíláme nabídku ve ' + (n === 2 ? 'dvou' : 'třech') + ' variantách. Vyberte si prosím a potvrďte online: ' + link + ' ' + firm(),
        ua: 'Добрий день! Пропозиція у ' + n + ' варіантах — оберіть і підтвердьте онлайн: ' + link + ' ' + firm(),
        en: 'Hello, here is our offer in ' + n + ' variants. Please choose one and confirm online: ' + link + ' ' + firm() }[l];
    },
    act: function (l) {
      return { cz: 'Dobrý den, děkujeme! Předávací protokol a fakturu najdete zde:',
        ua: 'Добрий день, дякуємо! Акт і рахунок (faktura) тут:',
        en: 'Hello, thank you! Your handover protocol and invoice:' }[l];
    },
    review: function (l, link) {
      return { cz: 'Děkujeme za důvěru! Pokud jste byli spokojeni, budeme rádi za krátké hodnocení: ' + link,
        ua: 'Дякуємо за довіру! Якщо Вам сподобалась наша робота, будемо вдячні за короткий відгук: ' + link,
        en: 'Thank you! If you were happy with our work, we would appreciate a short review: ' + link }[l];
    },
    // The advance invoice (záloha): the link with the QR payment is added after the text
    deposit: function (l, no, amount, due) {
      return { cz: 'Dobrý den, posíláme zálohovou fakturu č. ' + no + ' na ' + kc(amount) + ' se splatností ' + czWhen(due) + ' (' + firm() + '). Údaje a QR platba:',
        ua: 'Добрий день! Надсилаємо рахунок на передоплату (zálohová faktura) № ' + no + ' на ' + kc(amount) + ', оплатити до ' + czWhen(due) + ' (' + firm() + '). Реквізити й QR для оплати:',
        en: 'Hello, here is the advance invoice (zálohová faktura) no. ' + no + ' for ' + kc(amount) + ', due ' + czWhen(due) + ' (' + firm() + '). Details and QR payment:' }[l];
    },
    credit: function (l, no, amount) {
      return { cz: 'Dobrý den, posíláme opravný doklad (dobropis) č. ' + no + ', který snižuje fakturu o ' + kc(amount) + ' (' + firm() + '):',
        ua: 'Добрий день! Надсилаємо коригувальний документ (dobropis) № ' + no + ', який зменшує рахунок на ' + kc(amount) + ' (' + firm() + '):',
        en: 'Hello, here is the credit note (dobropis) no. ' + no + ', which reduces the invoice by ' + kc(amount) + ' (' + firm() + '):' }[l];
    },
    // A review and the photos for our own website: both on the client's invoice page, with consent
    web: function (l, link) {
      return { cz: 'Děkujeme za důvěru! Budeme rádi za krátké hodnocení. Pokud souhlasíte, můžeme na našem webu ukázat i fotky této práce (bez adresy). Obojí najdete zde: ' + link,
        ua: 'Дякуємо за довіру! Будемо вдячні за короткий відгук. Якщо Ви не проти, покажемо на нашому сайті й фото цієї роботи (без адреси). Усе тут: ' + link,
        en: 'Thank you! We would appreciate a short review. If you agree, we can also show photos of this work (without the address) on our website. Both are here: ' + link }[l];
    },
    service: function (l, what) {
      return { cz: 'Dobrý den, blíží se termín pravidelného servisu (' + what + '). Můžeme se domluvit na termínu? ' + firm(),
        ua: 'Добрий день! Наближається час планового обслуговування (' + what + '). Домовимось про зручний час? ' + firm(),
        en: 'Hello, it is time for regular service (' + what + '). Shall we arrange a date? ' + firm() }[l];
    }
  };

  // ======================================================================
  // SCREENS
  // ======================================================================

  // ---------- language ----------
  // the names stay in their own language (translate="no"): a Czech worker finds «Čeština» on a Ukrainian screen
  function langSwitch() {
    return '<div class="seg lang-seg" role="group" aria-label="Мова програми / Jazyk programu" translate="no">' + [['uk', 'Українська'], ['cs', 'Čeština']].map(function (x) {
      return '<button type="button" class="' + (I18N.lang === x[0] ? 'on' : '') + '" data-act="lang" data-v="' + x[0] + '" lang="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>';
  }
  // chosen before logging in: kept on this phone and given to the account at the next login
  function pickLang(el) {
    if (el.dataset.v === I18N.lang) return;
    try { localStorage.setItem('vi-lang-picked', '1'); } catch (e) { /* ignore */ }
    I18N.set(el.dataset.v);
  }
  // the account remembers its language: the same worker gets it on any phone
  function syncLang() {
    var u = ME && ME.user, picked = null;
    if (!u) return;
    var done = function () { try { localStorage.removeItem('vi-lang-picked'); } catch (e) { /* ignore */ } };
    try { picked = localStorage.getItem('vi-lang-picked'); } catch (e) { /* ignore */ }
    // the flag goes away only when the account has the language (offline — next time)
    if (picked) { if (u.lang === I18N.lang) done(); else api('PATCH', 'me', { lang: I18N.lang }).then(function () { u.lang = I18N.lang; done(); }).catch(function () {}); return; }
    if ((u.lang === 'cs' || u.lang === 'uk') && u.lang !== I18N.lang) I18N.set(u.lang);
  }

  // ---------- login / register ----------
  function authShell(inner) {
    return '<div class="auth-hero"><div class="logo">' + icon('drop', 32) + '</div><b style="font-size:24px">Váš Instalatér</b><span class="muted" style="color:#C9CFD6">Заявки, кошториси й рахунки в одному місці</span></div>' + page(inner, 'nonav');
  }

  function viewLogin() {
    return api('GET', 'auth/state').then(function (st) {
      if (st.loggedIn) { go('#/'); return; }
      if (!st.hasUsers) { go('#/register'); return; }
      ACT = { lang: pickLang };
      app.innerHTML = authShell(
        '<form id="f" class="section">' +
        fld('Телефон або e-mail', 'login', '', 'text', 'autocomplete="username" required') +
        fld('Пароль', 'password', '', 'password', 'autocomplete="current-password" required') +
        '<p class="err" id="e"></p><button class="btn primary big block">Увійти</button>' +
        '<p class="hint">Колега отримує посилання для реєстрації від власника (Ще → Команда).</p></form>' + langSwitch());
      $('#f').onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(e.target);
        api('POST', 'auth/login', { login: fd.get('login'), password: fd.get('password') }).then(function () {
          ME = null; go('#/');
        }).catch(function (err) { $('#e').textContent = err.message; });
      };
    });
  }

  function viewRegister(q) {
    var invite = q.get('invite');
    return Promise.all([api('GET', 'auth/state'), invite ? api('GET', 'auth/invite/' + encodeURIComponent(invite)).catch(function (e) { return { error: e.message }; }) : null]).then(function (r) {
      var st = r[0], inv = r[1];
      ACT = { lang: pickLang };
      if (st.hasUsers && !invite) { go('#/login'); return; }
      if (inv && inv.error) { app.innerHTML = authShell('<div class="empty">' + esc(inv.error) + '</div><a class="btn block" href="#/login">До входу</a>'); return; }
      var owner = !st.hasUsers;
      app.innerHTML = authShell(
        '<form id="f" class="section"><h2>' + (owner ? 'Створіть акаунт власника' : 'Реєстрація: ' + esc(ROLE[inv.role])) + '</h2>' +
        fld('Імʼя', 'name', inv ? inv.name : '', 'text', 'required autocomplete="name"') +
        fld('Телефон', 'phone', inv ? inv.phone : '', 'tel', 'required placeholder="+420" autocomplete="tel"') +
        fld('E-mail (необовʼязково)', 'email', '', 'email', 'autocomplete="email"') +
        (owner ? '<div class="grid2">' + fld('Назва фірми', 'firm', 'Váš Instalatér') + fld('IČO', 'ico', '', 'text', 'inputmode="numeric" placeholder="для фактур"') + '</div>' : '') +
        (owner ? fld('Код власника (той, що ви задали в Cloudflare)', 'setup_code', '', 'text', 'required autocomplete="off" autocapitalize="off" spellcheck="false"') +
          (st.ownerCodeSet ? '' : '<p class="hint">Спершу задайте секрет OWNER_SETUP_CODE у Cloudflare: Workers &amp; Pages → vas-instalater → Settings → Variables and Secrets.</p>') : '') +
        fld('Пароль (мін. 6 символів)', 'password', '', 'password', 'required minlength="6" autocomplete="new-password"') +
        '<p class="err" id="e"></p><button class="btn primary big block">Створити акаунт</button>' +
        (owner ? '' : '<a class="btn block" href="#/login">Вже є акаунт — увійти</a>') + '</form>' + langSwitch());
      $('#f').onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(e.target), b = {};
        fd.forEach(function (v, k) { b[k] = v; });
        b.invite = invite;
        api('POST', 'auth/register', b).then(function () { ME = null; location.hash = '#/'; }).catch(function (err) { $('#e').textContent = err.message; });
      };
    });
  }

  // ---------- home ----------
  // On the way / on site (buttons on the job page)
  function progChip(j) {
    if (j.status !== 'planned' && j.status !== 'new') return '';
    if (j.arrived_at) return '<span class="chip here">на місці</span>';
    if (j.onway_at) return '<span class="chip go">їде' + (j.eta ? ' · ' + esc(j.eta) : '') + '</span>';
    return '';
  }
  // The same person twice within 2 hours, or a job on their day off (the server warns about the same when saving)
  function markClashes(jobs, absences) {
    jobs.forEach(function (j) { j._clash = ''; });
    jobs.forEach(function (j) {
      if (!j.worker_id || !j.start_at || (j.status !== 'new' && j.status !== 'planned')) return;
      var day = j.start_at.slice(0, 10), t = mins(j.start_at), w = worker(j.worker_id), who = w ? firstName(w.name) : 'Майстер';
      var o = jobs.find(function (x) { return x !== j && x.worker_id === j.worker_id && x.status !== 'cancel' && x.start_at && x.start_at.slice(0, 10) === day && Math.abs(mins(x.start_at) - t) < 120; });
      if (o) { j._clash = who + ': ще виклик о ' + timeOf(o.start_at); return; }
      var a = (absences || []).find(function (x) { return x.user_id === j.worker_id && x.date_from <= day && x.date_to >= day; });
      if (a) j._clash = who + ' цього дня не працює' + (a.note ? ' (' + a.note + ')' : '');
    });
  }
  function jobRow(j, showDate) {
    var w = j.worker_id && worker(j.worker_id);
    return '<a class="li" href="#/job/' + j.id + '"><span class="bar" style="background:' + (j.status === 'new' ? 'var(--accent)' : w ? w.color : 'var(--line)') + '"></span>' +
      '<span class="time">' + (timeOf(j.start_at) || '—') + '</span><span class="grow"><span class="t">' + esc(j.title || 'Виклик') + '</span>' +
      '<span class="s">' + esc([j.client_name, j.address].filter(Boolean).join(' · ')) + (showDate && j.start_at ? ' · ' + shortDate(j.start_at) : '') + (w ? ' · ' + esc(w.name) : '') + '</span>' +
      (j._clash ? '<span class="s warn-t">' + icon('alert', 14) + esc(j._clash) + '</span>' : '') + '</span>' +
      progChip(j) + (j.status !== 'planned' ? chip(j.status) : '') + icon('right', 18, '#5B6470') + '</a>';
  }

  function freshCard(j, drag) {
    return '<a class="card alert" style="text-decoration:none;color:inherit" href="#/job/' + j.id + '"' + (drag ? ' draggable="true" data-drag="' + j.id + '"' : '') + '><div class="row-between"><b style="font-size:16px">' + esc(j.client_name || 'Клієнт') + '</b>' +
      (j.urgent ? '<span class="chip new">ТЕРМІНОВО</span>' : '<span class="chip new">' + (j.source === 'web' ? 'З САЙТУ' : 'НОВА') + '</span>') + '</div>' +
      '<div><div>' + esc(j.title || '') + '</div><div class="small muted">' + esc(j.address || '') + (j.client_photos ? ' · ' + j.client_photos + ' фото' : '') + '</div></div></a>';
  }

  function viewHome() {
    return api('GET', 'dashboard?date=' + ymd(new Date())).then(function (d) {
      var u = ME.user, now = new Date(), h = now.getHours();
      var hello = h < 11 ? 'Доброго ранку' : h < 18 ? 'Добрий день' : 'Добрий вечір';
      var planned = d.today.filter(function (j) { return j.status === 'planned'; });
      var first = planned.find(function (j) { return j.worker_id === u.id; }) || planned[0];
      var off = d.off || [];
      ACT = {
        todayFree: function () {
          return api('POST', 'today-free', { on: !d.today_free }).then(function (r) {
            toast(r.today_free ? 'На сайті: «Dnes ještě přijedeme»' : 'Позначку на сайті прибрано'); viewHome();
          });
        }
      };
      // Phone: one column in the original order (each block carries its CSS order).
      // Computer: requests on the left, the toggle, shortcuts and tools in a side column on the right.
      var o = function (n) { return ' style="order:' + n + '"'; };
      var html = '<header class="top m-only"><div class="brand grow"><div class="logo">' + icon('drop') + '</div><div><b>' + esc(firm()) + '</b><div class="sub">' + esc(dayLabel(ymd(now)).replace(/^./, function (c) { return c.toUpperCase(); })) + '</div></div></div>' +
        '<a class="icon-btn" href="#/settings" aria-label="Налаштування">' + icon('gear', 20) + '</a></header>' +
        '<section class="section" style="gap:6px"><span class="label d-only">' + esc(dayLabel(ymd(now))) + '</span><h1 style="font-size:28px">' + hello + ', ' + esc(firstName(u.name)) + '</h1>' +
        '<p class="muted" style="margin:0">' + (d.today.length ? 'Сьогодні викликів: ' + d.today.length + (first ? ', ' + (first.worker_id === u.id ? 'ваш перший' : 'перший') + ' о ' + timeOf(first.start_at) : '') : 'На сьогодні викликів немає') + '</p>' +
        (off.length ? '<p class="small muted" style="margin:0">Сьогодні не працює: ' + esc(off.map(function (a) { return firstName(a.name) + (a.note ? ' (' + a.note + ')' : ''); }).join(', ')) + '</p>' : '') + '</section>';

      // What needs attention: cash on hand, late payments, estimates the clients confirmed
      var alerts = '';
      if (d.cash_mine > 0) {
        alerts += '<a class="banner warn" href="#/kasa">' + icon('wallet', 22) + '<span class="grow"><b>У вас готівка: ' + kc(d.cash_mine) + '</b><br><span class="small">' +
          d.cash_mine_jobs + ' ' + plural(d.cash_mine_jobs, 'оплата', 'оплати', 'оплат') + ' — здайте власнику</span></span>' + icon('right', 18) + '</a>';
      }
      if (money()) {
        var other = (d.cash_total || 0) - (d.cash_mine || 0);
        if (other > 0) alerts += '<a class="banner" href="#/kasa">' + icon('wallet', 22, '#1D5FA8') + '<span class="grow"><b>Готівка в команди: ' + kc(other) + '</b><br><span class="small muted">Ще не здана — прийміть у «Каса»</span></span>' + icon('right', 18, '#5B6470') + '</a>';
        if (d.debt && d.debt.late) {
          alerts += '<a class="banner warn" href="#/borhy">' + icon('alert', 22) + '<span class="grow"><b>Прострочені оплати: ' + kc(d.debt.late_sum) + '</b><br><span class="small">' +
            d.debt.late + ' ' + plural(d.debt.late, 'рахунок', 'рахунки', 'рахунків') + ' після терміну оплати</span></span>' + icon('right', 18) + '</a>';
        }
        if (d.showcase_new) {
          alerts += '<a class="banner ok" href="#/web">' + icon('star', 22, '#2F7D4F') + '<span class="grow"><b>Для сайту: ' + d.showcase_new + ' ' + plural(d.showcase_new, 'новий запис', 'нові записи', 'нових записів') + '</b><br><span class="small">' +
            'Клієнт дав згоду на фото або написав відгук — перегляньте й опублікуйте</span></span>' + icon('right', 18, '#5B6470') + '</a>';
        }
        (d.quotes || []).forEach(function (x) {
          alerts += '<a class="banner ok" href="#/job/' + x.id + '">' + icon('check', 22, '#2F7D4F') + '<span class="grow"><b>Клієнт підтвердив кошторис</b><br><span class="small">' +
            esc([x.client_name, x.title, kc(x.quote_accepted_total)].filter(Boolean).join(' · ')) + '</span></span>' + icon('right', 18, '#5B6470') + '</a>';
        });
      }

      var main = alerts ? '<section class="section"' + o(1) + '>' + alerts + '</section>' : '';
      if (d.fresh.length) {
        main += '<section class="section"' + o(4) + '><h2>Нові заявки <span class="chip new">' + d.fresh.length + '</span></h2><div class="cards">' + d.fresh.slice(0, desk() ? 4 : 3).map(function (j) { return freshCard(j); }).join('') + '</div>' +
          (d.fresh.length > (desk() ? 4 : 3) ? '<a class="btn" href="#/zayavky">Усі нові заявки</a>' : '') + '</section>';
      }
      main += '<section class="section"' + o(5) + '><div class="row-between"><h2>Сьогодні</h2><a href="#/zayavky" style="font-weight:700;text-decoration:none">Календар</a></div>';
      if (first) {
        main += '<article class="card"><div class="row-between"><span style="font-weight:800;font-size:20px">' + timeOf(first.start_at) + '</span><span class="chips">' + progChip(first) + (first.urgent ? '<span class="chip new">ТЕРМІНОВО</span>' : '') + '</span></div>' +
          '<div><a href="#/klient/' + first.client_id + '" style="font-weight:800;font-size:16px;color:var(--ink);text-decoration:none">' + esc(first.client_name || '') + '</a><div class="small muted">' + esc(first.address || '') + '</div></div>' +
          '<div>' + esc(first.title || '') + '</div><div class="btns">' +
          '<a class="btn sm" target="_blank" rel="noopener" href="' + mapsUrl(first.address) + '">' + icon('pin', 18) + 'Маршрут</a>' +
          (first.client_phone ? '<a class="btn sm" href="tel:+' + phoneIntl(first.client_phone) + '">' + icon('phone', 18) + 'Дзвінок</a>' : '') +
          '<a class="btn sm dark" href="#/job/' + first.id + '">Почати</a></div></article>';
      }
      var rest = d.today.filter(function (j) { return j !== first; });
      if (rest.length) main += '<div class="list">' + rest.map(function (j) { return jobRow(j); }).join('') + '</div>';
      // My day's stops in one Google Maps route
      var mine = planned.filter(function (j) { return j.worker_id === u.id && j.address && !j.arrived_at; });
      if (mine.length > 1) main += '<a class="btn" target="_blank" rel="noopener" href="' + routeUrl(mine.map(function (j) { return j.address; })) + '">' + icon('pin', 18) + 'Маршрут дня: ' + mine.length + ' ' + plural(mine.length, 'адреса', 'адреси', 'адрес') + '</a>';
      if (!d.today.length) main += '<div class="empty">Вільний день. Нові заявки з сайту зʼявляться тут.</div>';
      main += '</section>';

      var side = '<section class="card"' + o(2) + '><div class="row-between" style="align-items:center;gap:12px"><span><b>Сьогодні ще є вільний час</b><br><span class="small muted">' +
        (d.today_free ? 'На сайті видно «Dnes ještě přijedeme». Вимкнеться саме опівночі.' : 'Увімкніть — і на сайті зʼявиться «Dnes ještě přijedeme»') + '</span></span>' +
        '<button type="button" class="switch" role="switch" aria-checked="' + !!d.today_free + '" aria-label="Сьогодні ще є вільний час" data-act="todayFree"></button></div></section>' +
        '<section class="grid2"' + o(3) + '>' +
        '<a class="tile accent" href="#/job/new">' + icon('plus', 24) + 'Нова заявка</a>' +
        '<a class="tile" href="#/job/new?then=estimate">' + icon('calc', 24, '#1D5FA8') + 'Кошторис</a>' +
        '<a class="tile" href="' + (first ? '#/job/' + first.id + '/akt' : '#/zayavky') + '">' + icon('doc', 24, '#1D5FA8') + 'Акт / рахунок</a>' +
        '<a class="tile" href="#/sklad">' + icon('box', 24, '#1D5FA8') + 'Склад</a></section>';
      if (d.team_now && d.team_now.length) side += teamNow(d.team_now, o(6));
      if (d.low.length) {
        side += '<a class="banner"' + o(7) + ' href="#/sklad">' + icon('alert', 22, '#1D5FA8') + '<span style="flex:1;font-size:14px"><b>Докупити:</b> ' + esc(d.low.map(function (s) { return s.name; }).join(', ')) + '</span>' + icon('right', 18, '#5B6470') + '</a>';
      }
      side += '<section class="grid4"' + o(8) + '>' +
        '<a class="tool" href="#/karta">' + icon('pin', 22, '#1D5FA8') + 'Карта</a>' +
        '<a class="tool" href="#/servis">' + icon('bell', 22, '#1D5FA8') + 'Сервіс' + (d.due + d.reviews ? '<span class="badge">' + (d.due + d.reviews) + '</span>' : '') + '</a>' +
        (money() ? '<a class="tool" href="#/zvit">' + icon('chart', 22, '#1D5FA8') + 'Гроші</a>' : '<a class="tool" href="#/kasa">' + icon('wallet', 22, '#1D5FA8') + 'Каса</a>') +
        '<a class="tool" href="#/dovidnyk">' + icon('book', 22, '#1D5FA8') + 'Довідник</a></section>';

      html += '<div class="dash"><div class="col">' + main + '</div><div class="col side">' + side + '</div></div>';
      app.innerHTML = page(html, 'wide');
    });
  }

  // Who is where right now (owner / partner): on site, on the way, next job, free or off today
  function teamNow(list, style) {
    var nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    return '<section class="section"' + style + '><div class="row-between"><h2>Команда зараз</h2><a href="#/karta" style="font-weight:700;text-decoration:none">Карта</a></div><div class="list">' + list.map(function (p) {
      var j = p.job, txt, tag = '';
      if (p.state === 'onsite') { txt = 'На місці з ' + hhmm(j.arrived_at) + ' · ' + (j.title || 'Виклик'); tag = '<span class="chip here">на місці</span>'; }
      else if (p.state === 'onway') { txt = (j.eta ? 'Буде о ' + j.eta : 'Виїхав о ' + hhmm(j.onway_at)) + ' · ' + (j.title || 'Виклик'); tag = '<span class="chip go">їде</span>'; }
      else if (p.state === 'next') { txt = (mins(j.start_at) < nowMin ? 'За планом о ' : 'Далі о ') + timeOf(j.start_at) + ' · ' + (j.title || 'Виклик'); }
      else if (p.state === 'off') { txt = 'Не працює' + (p.off_note ? ' — ' + p.off_note : ''); tag = '<span class="chip">вихідний</span>'; }
      else txt = p.done ? 'Усе на сьогодні зробив' : 'Сьогодні викликів немає';
      var sub = [j && j.address, p.done + p.left ? 'виконано ' + p.done + ' з ' + (p.done + p.left) : ''].filter(Boolean).join(' · ');
      var inner = av(p.name, p.color) + '<span class="grow"><span class="t">' + esc(p.name) + '</span><span class="s" style="color:var(--ink)">' + esc(txt) + '</span>' + (sub ? '<span class="s">' + esc(sub) + '</span>' : '') + '</span>' + tag;
      return j ? '<a class="li" href="#/job/' + j.id + '">' + inner + '</a>' : '<div class="li">' + inner + '</div>';
    }).join('') + '</div></section>';
  }

  // ---------- requests & calendar ----------
  var selDate = ymd(new Date());

  function viewZayavky() {
    var sel = parseYmd(selDate), mon = monday(sel), end = addDays(mon, 7);
    return Promise.all([api('GET', 'jobs?from=' + ymd(mon) + '&to=' + ymd(end)), api('GET', 'jobs?status=new'),
      api('GET', 'absences?from=' + ymd(mon) + '&to=' + ymd(addDays(mon, 6))).catch(function () { return []; })]).then(function (r) {
      var jobs = r[0], fresh = r[1], abs = r[2], today = ymd(new Date());
      markClashes(jobs, abs);
      function offOn(ds) { return abs.filter(function (a) { return a.date_from <= ds && a.date_to >= ds; }); }
      ACT = {
        day: function (el) { selDate = el.dataset.d; viewZayavky(); },
        week: function (el) { selDate = ymd(addDays(sel, Number(el.dataset.v) * 7)); viewZayavky(); },
        today: function () { selDate = today; viewZayavky(); },
        newOn: function (el) { selDate = el.dataset.d; go('#/job/new'); }
      };
      var days = '';
      for (var i = 0; i < 7; i++) {
        var d = addDays(mon, i), s = ymd(d);
        var has = jobs.some(function (j) { return (j.start_at || '').slice(0, 10) === s && j.status !== 'cancel'; });
        days += '<button type="button" class="day' + (s === selDate ? ' sel' : '') + (s === today ? ' today' : '') + '" data-act="day" data-d="' + s + '"><small>' + DAYS[d.getDay()] + '</small><b>' + d.getDate() + '</b><i class="' + (has ? 'on' : '') + '"></i></button>';
      }
      var dayJobs = jobs.filter(function (j) { return (j.start_at || '').slice(0, 10) === selDate; });
      var dayOff = offOn(selDate);
      // Computer: the whole week as seven columns; a job can be dragged to another day (phone keeps the day strip + one day's list)
      var board = '';
      for (var k = 0; k < 7; k++) {
        var dd = addDays(mon, k), ds = ymd(dd);
        var list = jobs.filter(function (j) { return (j.start_at || '').slice(0, 10) === ds; })
          .sort(function (x, y) { return String(x.start_at).localeCompare(String(y.start_at)); });
        var offs = offOn(ds);
        board += '<div class="wk-col' + (ds === today ? ' today' : '') + (ds === selDate ? ' sel' : '') + '" data-d="' + ds + '"><div class="wk-h"><span><small>' + DAYS[dd.getDay()] + '</small><b>' + dd.getDate() + '</b></span>' +
          '<button type="button" class="wk-add" data-act="newOn" data-d="' + ds + '" aria-label="Нова заявка на ' + esc(dayLabel(ds)) + '">' + icon('plus', 16) + '</button></div>' +
          (offs.length ? '<div class="wk-offs">' + offs.map(function (a) { return '<span class="wk-off" title="' + esc(a.name + ' не працює' + (a.note ? ': ' + a.note : '')) + '"><i style="background:' + esc(a.color) + '"></i>' + esc(firstName(a.name)) + ' — вихідний</span>'; }).join('') + '</div>' : '') +
          (list.length ? list.map(function (j) {
            var w = j.worker_id && worker(j.worker_id), movable = j.status === 'new' || j.status === 'planned';
            return '<a class="wk-job' + (j.status === 'cancel' ? ' cancel' : '') + (j._clash ? ' clash' : '') + '" href="#/job/' + j.id + '" style="border-left-color:' + (w ? w.color : 'var(--line)') + '"' +
              (movable ? ' draggable="true" data-drag="' + j.id + '"' : ' draggable="false"') + (j._clash ? ' title="' + esc(j._clash) + '"' : '') + '>' +
              '<span class="wk-t"><b>' + (timeOf(j.start_at) || '—') + '</b>' + (j.status !== 'planned' ? chip(j.status) : j.arrived_at ? '<span class="chip here">тут</span>' : j.onway_at ? '<span class="chip go">їде</span>' : j.urgent ? '<span class="chip new">!</span>' : '') + '</span>' +
              '<span class="wk-title">' + esc(j.title || 'Виклик') + '</span><span class="wk-s">' + esc(j.client_name || '') + (w ? ' · ' + esc(firstName(w.name)) : '') + '</span>' +
              (j._clash ? '<span class="wk-clash">' + icon('alert', 12) + esc(j._clash) + '</span>' : '') + '</a>';
          }).join('') : '<span class="wk-free">вільно</span>') + '</div>';
      }
      var html = '<header class="top"><h1 class="grow">Заявки</h1><a class="btn primary" href="#/job/new">' + icon('plus', 18) + 'Нова</a></header>' +
        '<section class="section"><div class="row-between wk-nav"><button type="button" class="icon-btn" data-act="week" data-v="-1" aria-label="Попередній тиждень">' + icon('back', 20) + '</button>' +
        '<button type="button" class="btn sm" data-act="today">' + MONTHS_NOM[sel.getMonth()] + ' ' + sel.getFullYear() + '</button>' +
        '<button type="button" class="icon-btn" data-act="week" data-v="1" aria-label="Наступний тиждень">' + icon('right', 20) + '</button></div><div class="week wk-alt">' + days + '</div></section>';
      if (fresh.length) html += '<section class="section"><h2>Нові заявки <span class="chip new">' + fresh.length + '</span></h2><div class="cards">' + fresh.map(function (j) { return freshCard(j, true); }).join('') + '</div></section>';
      html += '<section class="section wk-alt"><h2>' + (selDate === today ? 'Сьогодні, ' : '') + dayLabel(selDate) + '</h2>' +
        (dayOff.length ? '<p class="small muted" style="margin:0">Не працює: ' + esc(dayOff.map(function (a) { return firstName(a.name) + (a.note ? ' (' + a.note + ')' : ''); }).join(', ')) + '</p>' : '') +
        (dayJobs.length ? '<div class="list">' + dayJobs.map(function (j) { return jobRow(j); }).join('') + '</div>' : '<div class="empty">Вільний день — можна записувати клієнтів</div>') + '</section>' +
        '<section class="wk" aria-label="Тиждень">' + board + '</section>' +
        '<p class="hint wk-hint">Перетягніть заявку на інший день — час лишиться той самий. Нову заявку зверху можна перетягнути на день: її буде записано на 8:00. Помаранчевим позначено накладки.</p>';
      app.innerHTML = page(html, 'wide');
      bindBoardDrag(jobs.concat(fresh));
    });
  }

  // Drag & drop on the week board: drop a job on a day column → same time on that day (a new request → 8:00)
  function bindBoardDrag(all) {
    var dragId = null;
    app.querySelectorAll('[data-drag]').forEach(function (el) {
      el.addEventListener('dragstart', function (e) {
        dragId = el.dataset.drag;
        e.dataTransfer.setData('text/plain', dragId);
        e.dataTransfer.effectAllowed = 'move';
        el.classList.add('dragging');
      });
      el.addEventListener('dragend', function () {
        el.classList.remove('dragging'); dragId = null;
        app.querySelectorAll('.wk-col.over').forEach(function (c) { c.classList.remove('over'); });
      });
    });
    app.querySelectorAll('.wk-col').forEach(function (col) {
      col.addEventListener('dragover', function (e) { if (!dragId) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('over'); });
      col.addEventListener('dragleave', function (e) { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', function (e) {
        e.preventDefault(); col.classList.remove('over');
        var id = Number(e.dataTransfer.getData('text/plain') || dragId); dragId = null;
        var j = all.find(function (x) { return x.id === id; }), day = col.dataset.d;
        if (!j || (j.start_at || '').slice(0, 10) === day) return;
        var t = timeOf(j.start_at) || '08:00';
        api('PATCH', 'jobs/' + id, { start_at: day + 'T' + t }).then(function (r) {
          toast('Перенесено: ' + dayLabel(day) + ', ' + t);
          return viewZayavky().then(function () { warnDlg(r.warnings); });
        }).catch(function (err) { toast(err.message); });
      });
    });
  }

  // ---------- where clients come from ----------
  // The website form fills it from the ad tags of the visit; jobs typed in by hand get it from this list
  var LEAD = { referral: 'Рекомендація', repeat: 'Постійний клієнт', google: 'Google: пошук і Мапи', google_ads: 'Реклама Google', meta: 'Facebook / Instagram',
    seznam: 'Seznam / Firmy.cz', web: 'Сайт (напряму)', offline: 'Авто, листівка, вивіска', other: 'Інше' };
  function leadSelect(cur) {
    return '<label class="f">Звідки клієнт<select name="lead_src"><option value="">— не знаю —</option>' + Object.keys(LEAD).map(function (k) {
      return '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + LEAD[k] + '</option>';
    }).join('') + '</select></label>';
  }
  // «Реклама Google · bojlery-praha»: the campaign, or the site the visitor came from
  function leadText(j) {
    if (!j.lead_src) return '';
    var i = j.lead_info || {};
    return (LEAD[j.lead_src] || j.lead_src) + (i.campaign ? ' · ' + i.campaign : i.ref ? ' · ' + i.ref : '');
  }

  // ---------- new job ----------
  function workerSelect(cur) {
    return '<label class="f">Хто їде<select name="worker_id"><option value="">— ще не вирішено —</option>' + ME.team.map(function (u) {
      return '<option value="' + u.id + '"' + (u.id === cur ? ' selected' : '') + '>' + esc(u.name) + '</option>';
    }).join('') + '</select></label>';
  }

  function viewJobNew(q) {
    var then = q.get('then'), clientId = q.get('client'), eqId = q.get('eq');
    return (clientId ? api('GET', 'clients/' + clientId) : Promise.resolve(null)).then(function (c) {
      ACT = {};
      app.innerHTML = page(top(then === 'estimate' ? 'Новий кошторис' : 'Нова заявка', 'javascript:history.back()') +
        '<form id="f" class="section">' +
        (c ? '<input type="hidden" name="client_id" value="' + c.id + '"><div class="card"><b>' + esc(c.name) + '</b><span class="small muted">' + esc([c.phone, c.address].filter(Boolean).join(' · ')) + '</span></div>' :
          '<div class="grid2">' + fld('Імʼя клієнта', 'client_name', '', 'text', 'required') + fld('Телефон', 'client_phone', '', 'tel', 'placeholder="+420"') + '</div>') +
        fld('Адреса', 'address', c ? c.address : '', 'text', 'placeholder="Вулиця, номер, Praha"') +
        fld('Що сталося', 'title', q.get('title') || '', 'text', 'required placeholder="Напр.: тече змішувач"') +
        fld('Подробиці', 'description', '', 'textarea', 'id="desc" rows="3"') + micBtn('#desc') +
        '<div class="grid2">' + fld('Дата', 'date', then === 'estimate' ? '' : selDate, 'date') + fld('Час', 'time', '', 'time') + '</div>' +
        workerSelect(ME.user.role === 'master' ? ME.user.id : null) + leadSelect(c || eqId ? 'repeat' : '') +
        '<label class="check"><input type="checkbox" name="urgent"> Терміново</label>' +
        '<p class="err" id="e"></p><button class="btn primary big block">' + (then === 'estimate' ? 'Далі — кошторис' : 'Зберегти заявку') + '</button></form>');
      $('#f').onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(e.target), b = {};
        fd.forEach(function (v, k) { b[k] = v; });
        b.urgent = !!fd.get('urgent');
        if (b.date && b.time) b.start_at = b.date + 'T' + b.time;
        else if (b.date) b.start_at = b.date + 'T08:00';
        var btn = e.target.querySelector('button.primary'); btn.disabled = true;
        api('POST', 'jobs', b).then(function (r) {
          pendingWarn = r.warnings && r.warnings.length ? r.warnings : null;
          // A job made from a service reminder: the reminder is done, the next one is planned
          return eqId ? api('POST', 'equipment/' + eqId + '/reminded').catch(function () {}).then(function () { return r; }) : r;
        }).then(function (r) {
          location.replace('#/job/' + r.id + (then === 'estimate' ? '/estimate' : ''));
        }).catch(function (err) { btn.disabled = false; $('#e').textContent = err.message; });
      };
    });
  }

  // ---------- job detail ----------
  var smsTpl = 'accepted';

  // Change log of one job (owner / partner)
  function histBlock(list) {
    if (!list || !list.length) return '';
    return '<section class="card"><details class="hist"><summary><span class="label" style="margin:0">Історія змін</span><span class="chip">' + list.length + (list.length >= 100 ? '+' : '') + '</span></summary><div class="hist-list">' +
      list.map(function (a) { return '<div class="hist-row"><span class="small muted nowrap">' + whenLocal(a.at) + '</span><span class="small"><b>' + esc(a.user_name || '—') + '</b> ' + esc(a.text) + '</span></div>'; }).join('') +
      '</div></details></section>';
  }

  function viewJob(q, id) {
    return Promise.all([api('GET', 'jobs/' + id), money() ? api('GET', 'audit?job=' + id).catch(function () { return null; }) : Promise.resolve(null), api('GET', 'calcs?job=' + id).catch(function () { return []; })]).then(function (res) {
      var j = res[0], hist = res[1] && res[1].list, calcs = res[2] || [];
      var c = j.client || {}, l = lang(c);
      var d = j.start_at ? j.start_at.slice(0, 10) : '', t = timeOf(j.start_at);
      var total = j.work_total + j.mat_total;
      var open = j.status === 'new' || j.status === 'planned';
      function msgText() { return smsTpl === 'onway' ? MSG.onway(l, j.eta) : smsTpl === 'remind' ? MSG.remind(l, j.start_at) : MSG.accepted(l, j.start_at || (d ? d + 'T' + (t || '08:00') : '')); }
      function onwayDlg(eta) {
        var txt = MSG.onway(l, eta);
        openDlg('<div class="in"><h2>Написати клієнту</h2><div class="bubble" translate="no">' + esc(txt) + '</div>' + smsLinks(c.phone, txt) + '<button type="button" class="btn dark" data-close>Готово</button></div>');
      }
      function toTrash() {
        confirmDlg('Перенести заявку в кошик? Протягом 30 днів її можна відновити (Ще → Кошик).', 'У кошик', function () {
          return api('DELETE', 'jobs/' + id).then(function () { toast('Заявку перенесено в кошик'); go('#/zayavky'); });
        });
      }

      // In the trash: read-only, restore or delete for good
      if (j.deleted_at) {
        ACT = {
          undel: function () { return api('POST', 'jobs/' + id + '/restore').then(function () { toast('Заявку відновлено'); viewJob(q, id); }); },
          purge: function () {
            confirmDlg('Видалити заявку назавжди разом із фото? Це не можна скасувати.', 'Видалити назавжди', function () {
              return api('DELETE', 'jobs/' + id + '?forever=1').then(function () { toast('Видалено назавжди'); go('#/koshyk'); });
            });
          }
        };
        var gone = utcDate(j.deleted_at); if (gone) gone.setDate(gone.getDate() + 30);
        app.innerHTML = page(top(c.name || 'Заявка', '#/koshyk', [j.address, '№ ' + j.id].filter(Boolean).join(' · ')) +
          '<section class="card warn"><b class="h-ic">' + icon('trash', 20, '#B45309') + 'Заявка в кошику</b><span class="small">Видалив ' + esc(j.deleted_by_name || '—') + ' · ' + whenLocal(j.deleted_at) +
          (gone ? '. Остаточно зникне ' + shortDate(ymd(gone)) + '.' : '') + '</span><div class="btns"><button type="button" class="btn dark" data-act="undel">Відновити</button><button type="button" class="btn danger" data-act="purge">Видалити назавжди</button></div></section>' +
          '<div class="chips">' + chip(j.status) + (total ? '<span class="chip">' + kc(total) + '</span>' : '') + (j.invoice_no ? '<span class="chip">faktura ' + esc(j.invoice_no) + '</span>' : '') + '</div>' +
          '<section class="card"><span class="label">Що сталося</span><b style="font-size:16px">' + esc(j.title || '') + '</b>' + (j.description ? '<p style="margin:0;white-space:pre-line">' + esc(j.description) + '</p>' : '') + '</section>' + histBlock(hist));
        return;
      }

      ACT = {
        tpl: function (el) { smsTpl = el.dataset.v; viewJob(q, id); },
        schedule: function () {
          var f = $('#sched'), date = f.date.value, time = f.time.value || '08:00';
          if (!date) throw new Error('Вкажіть дату');
          return api('PATCH', 'jobs/' + id, { start_at: date + 'T' + time, worker_id: f.worker_id.value || null }).then(function (r) {
            toast('Записано'); selDate = date;
            return viewJob(q, id).then(function () { warnDlg(r.warnings); });
          });
        },
        // On the way: when will I be there → the client gets the time by SMS / WhatsApp; the owner sees it on the home screen
        pGo: function () {
          var soon = function (m) { var n = new Date(Date.now() + m * 60000); n.setMinutes(Math.ceil(n.getMinutes() / 5) * 5); return pad(n.getHours()) + ':' + pad(n.getMinutes()); };
          openDlg('<form><h2>Коли будете на місці?</h2><div class="chips">' + [15, 30, 45, 60].map(function (m) { return '<button type="button" class="pill' + (m === 30 ? ' on' : '') + '" data-act="etaPick" data-m="' + m + '">за ' + m + ' хв</button>'; }).join('') + '</div>' +
            fld('Буду о', 'eta', soon(30), 'time', 'required') + dlgButtons('Їду') + '</form>', function (fd) {
            var eta = String(fd.get('eta') || '');
            return api('POST', 'jobs/' + id + '/progress', { step: 'onway', eta: eta }).then(function () {
              viewJob(q, id);
              if (c.phone) { onwayDlg(eta); return 'keep'; }
              toast('Позначено: їду, буду о ' + eta);
            });
          });
          ACT.etaPick = function (el) {
            dlg.querySelector('[name=eta]').value = soon(Number(el.dataset.m));
            dlg.querySelectorAll('.pill').forEach(function (p) { p.classList.toggle('on', p === el); });
          };
        },
        pMsg: function () { onwayDlg(j.eta); },
        pArrive: function () { return api('POST', 'jobs/' + id + '/progress', { step: 'arrived' }).then(function () { toast('На місці — час роботи пішов'); viewJob(q, id); }); },
        pReset: function () { return api('POST', 'jobs/' + id + '/progress', { step: 'reset' }).then(function () { toast('Позначку знято'); viewJob(q, id); }); },
        saveVoice: function () { return api('PATCH', 'jobs/' + id, { voice_note: $('#vn').value }).then(function () { toast('Нотатку збережено'); }); },
        cancel: function () { confirmDlg('Скасувати цей виклик?', 'Скасувати виклик', function () { return api('PATCH', 'jobs/' + id, { status: 'cancel' }).then(function () { viewJob(q, id); }); }); },
        restore: function () { return api('PATCH', 'jobs/' + id, { status: j.start_at ? 'planned' : 'new' }).then(function () { viewJob(q, id); }); },
        delPhoto: function (el) { confirmDlg('Видалити фото?', 'Видалити', function () { return api('DELETE', 'photos/' + el.dataset.id).then(function () { viewJob(q, id); }); }); },
        tStart: function () { var tl = (j.time_log || []).concat([{ start: new Date().toISOString(), who: ME.user.id }]); return api('PATCH', 'jobs/' + id, { time_log: tl }).then(function () { toast('Час пішов'); viewJob(q, id); }); },
        tStop: function () { var tl = (j.time_log || []).map(function (x) { return x.end ? x : { start: x.start, end: new Date().toISOString(), who: x.who }; }); return api('PATCH', 'jobs/' + id, { time_log: tl }).then(function () { toast('Зупинено'); viewJob(q, id); }); },
        tAdd: function () {
          openDlg('<form><h2>Додати час вручну</h2><div class="grid2">' + fld('Дата', 'date', ymd(new Date()), 'date') + fld('Годин', 'h', '', 'number', 'step="0.25" min="0.25" required inputmode="decimal"') + '</div>' + dlgButtons('Додати') + '</form>', function (fd) {
            var h = Number(String(fd.get('h')).replace(',', '.')); if (!(h > 0)) throw new Error('Вкажіть години');
            var end = new Date(fd.get('date') + 'T17:00:00'), start = new Date(end.getTime() - h * 3600000);
            return api('PATCH', 'jobs/' + id, { time_log: (j.time_log || []).concat([{ start: start.toISOString(), end: end.toISOString(), who: ME.user.id }]) }).then(function () { viewJob(q, id); });
          });
        },
        tDel: function (el) { var tl = (j.time_log || []).filter(function (x, i) { return i !== Number(el.dataset.i); }); return api('PATCH', 'jobs/' + id, { time_log: tl }).then(function () { viewJob(q, id); }); },
        // the hours on the job into the estimate at the hourly rate (rounded up to a quarter of an hour); pressed again, the same line is updated
        tBill: function () {
          var CZ = 'Práce instalatéra – hodinová sazba';
          var items = (j.items || []).slice(), ex = items.find(function (i) { return i.kind === 'work' && i.name_cz === CZ; });
          var hrs = Math.ceil(Math.round(minutesOf(j.time_log)) / 15) / 4, rate = ex ? ex.price : window.VI_NORMS.rate();
          var other = items.reduce(function (s, i) { return s + (i.kind === 'work' && i !== ex ? Math.round(i.price * i.qty) : 0); }, 0);
          openDlg('<form><h2>Час у кошторис</h2><div class="grid2">' + fld('Годин', 'h', String(hrs), 'number', 'step="0.25" min="0.25" required inputmode="decimal"') +
            fld('Ставка за годину, Kč', 'rate', String(rate), 'number', 'min="1" required inputmode="numeric"') + '</div>' +
            '<span class="hint">Фактично на обʼєкті: ' + hm(minutesOf(j.time_log)) + ' — округлено вгору до 15 хв. У фактурі: «' + CZ + '».</span>' +
            (ex ? '<span class="hint">Рядок уже є в кошторисі (' + h1(ex.qty) + ' год) — його буде оновлено.</span>' : '') +
            (other ? '<span class="hint" style="color:#B42318">У кошторисі вже є інші роботи на ' + kc(other) + ' — години додадуться до них. Якщо платить за годинами замість кошторису, приберіть ті роботи в кошторисі.</span>' : '') +
            dlgButtons('Додати в кошторис') + '</form>', function (fd) {
            var h = Number(String(fd.get('h')).replace(',', '.')), r = Math.round(Number(fd.get('rate')));
            if (!(h > 0)) throw new Error('Вкажіть години');
            if (!(r > 0)) throw new Error('Вкажіть ставку');
            h = Math.round(h * 100) / 100;
            if (ex) { ex.qty = h; ex.price = r; }
            else items.push({ kind: 'work', name: 'Робота майстра за годинами', name_cz: CZ, unit: 'год', qty: h, price: r });
            return api('PATCH', 'jobs/' + id, { items: items }).then(function () { toast('У кошторисі: ' + h1(h) + ' год × ' + kc(r)); viewJob(q, id); });
          });
        },
        cAdd: function () {
          openDlg('<form><h2>Витрата на заявку</h2><label class="f">Що<select name="kind">' + Object.keys(COST_KIND).map(function (k) { return '<option value="' + k + '">' + COST_KIND[k] + '</option>'; }).join('') + '</select></label>' +
            fld('Опис (необовʼязково)', 'name', '', 'text', 'placeholder="Напр.: фітинги в Ptáček"') + '<div class="grid2">' + fld('Сума, Kč', 'amount', '', 'number', 'required inputmode="numeric" min="1"') + fld('Дата', 'date', ymd(new Date()), 'date') + '</div>' + dlgButtons('Додати') + '</form>', function (fd) {
            var c = { kind: fd.get('kind'), name: fd.get('name'), amount: Number(fd.get('amount')), date: fd.get('date') };
            if (!(c.amount > 0)) throw new Error('Вкажіть суму');
            return api('PATCH', 'jobs/' + id, { costs: (j.costs || []).concat([c]) }).then(function () { viewJob(q, id); });
          });
        },
        cDel: function (el) { var cs = (j.costs || []).filter(function (x, i) { return i !== Number(el.dataset.i); }); return api('PATCH', 'jobs/' + id, { costs: cs }).then(function () { viewJob(q, id); }); },
        edit: function () {
          openDlg('<form><h2>Змінити заявку</h2>' + fld('Що сталося', 'title', j.title) + fld('Адреса', 'address', j.address) + fld('Подробиці', 'description', j.description, 'textarea') +
            leadSelect(j.lead_src) + '<label class="check"><input type="checkbox" name="urgent"' + (j.urgent ? ' checked' : '') + '> Терміново</label>' +
            dlgButtons('Зберегти', money() ? '<button type="button" class="btn danger" data-act="trash">' + icon('trash', 18) + 'У кошик</button>' : '') + '</form>', function (fd) {
            return api('PATCH', 'jobs/' + id, { title: fd.get('title'), address: fd.get('address'), description: fd.get('description'), urgent: !!fd.get('urgent'), lead_src: fd.get('lead_src') }).then(function () { viewJob(q, id); });
          });
        },
        trash: toTrash
      };
      Object.assign(ACT, moneyActs(j, function () { return viewJob(q, id); }));

      var clientPhotos = j.photos.filter(function (p) { return p.kind === 'client'; });
      var cashOut = j.status === 'paid' && j.paid_method === 'cash' && !j.cash_handed_at;
      var html = top(c.name || 'Заявка', '#/zayavky', [j.address, '№ ' + j.id].filter(Boolean).join(' · '), '<button type="button" class="icon-btn" data-act="edit" aria-label="Змінити">' + icon('edit', 20) + '</button>') +
        '<div class="chips">' + chip(j.status) + progChip(j) + (j.urgent ? '<span class="chip new">ТЕРМІНОВО</span>' : '') + (j.source === 'web' ? '<span class="chip">З сайту</span>' : '') +
        (j.lead_src && !(j.lead_src === 'web' && j.source === 'web') ? '<span class="chip">' + esc(leadText(j)) + '</span>' : '') + (total ? '<span class="chip">' + kc(total) + '</span>' : '') +
        (cashOut ? '<span class="chip warn">готівка в ' + esc(firstName(j.paid_by_name) || '—') + '</span>' : '') + '</div>' +
        '<div class="grid3">' +
        (c.phone ? '<a class="btn" href="tel:+' + phoneIntl(c.phone) + '">' + icon('phone', 18) + 'Дзвінок</a>' : '<span></span>') +
        '<a class="btn" target="_blank" rel="noopener" href="' + mapsUrl(j.address || c.address) + '">' + icon('pin', 18) + 'Маршрут</a>' +
        (c.id ? '<a class="btn" href="#/klient/' + c.id + '">' + icon('users', 18) + 'Клієнт</a>' : '<span></span>') + '</div>' +
        '<section class="card"><span class="label">Що сталося</span><b style="font-size:16px">' + esc(j.title || '') + '</b>' +
        (j.description ? '<p style="margin:0;white-space:pre-line">' + esc(j.description) + '</p>' : '') +
        (clientPhotos.length ? photoGrid(j.photos, 'client', j.id, false, false) : '') + '</section>';

      // The client confirmed the estimate online (name, time, signature); warn when it changed afterwards
      if (j.quote_accepted_at) {
        var changed = j.quote_accepted_total !== total;
        html += '<section class="card ' + (changed ? 'warn' : 'ok') + '"><b class="h-ic">' + icon(changed ? 'alert' : 'check', 20, changed ? '#B45309' : '#2F7D4F') + (j.quote_variant ? 'Клієнт обрав варіант «' + esc(j.quote_variant) + '»' : 'Клієнт підтвердив кошторис') + '</b>' +
          '<span class="small">' + esc(j.quote_accepted_name || '') + ' · ' + whenLocal(j.quote_accepted_at) + ' · ' + kc(j.quote_accepted_total) + '</span>' +
          (j.quote_signature ? '<img class="sig" src="' + esc(j.quote_signature) + '" alt="Підпис клієнта">' : '') +
          (changed ? '<span class="small"><b>Після підтвердження кошторис змінився: тепер ' + kc(total) + '.</b> Надішліть клієнту новий — він підтвердить ще раз.</span><a class="btn sm" style="align-self:flex-start" href="#/job/' + j.id + '/estimate">' + icon('calc', 18) + 'Кошторис</a>' : '') + '</section>';
      }

      // On the way → on site
      if (open) {
        html += '<section class="card"><div class="row-between" style="align-items:center"><span class="label" style="margin:0">Виїзд</span>' + progChip(j) + '</div>';
        if (j.arrived_at) {
          html += '<span>На місці з <b>' + hhmm(j.arrived_at) + '</b>' + (j.onway_at && j.onway_at !== j.arrived_at ? ' · виїхав о ' + hhmm(j.onway_at) : '') + '. Час роботи рахується нижче, а зупиниться сам, коли натиснете «Завершити».</span>' +
            '<button type="button" class="btn sm" style="align-self:flex-start" data-act="pReset">' + icon('undo', 16) + 'Скасувати позначку</button>';
        } else if (j.onway_at) {
          html += '<span>Виїхав о <b>' + hhmm(j.onway_at) + '</b>' + (j.eta ? ', буде о <b>' + esc(j.eta) + '</b>' : '') + '</span>' +
            '<div class="btns"><button type="button" class="btn primary" data-act="pArrive">' + icon('pin', 18) + 'Я на місці</button>' + (c.phone ? '<button type="button" class="btn" data-act="pMsg">' + icon('send', 18) + 'SMS клієнту</button>' : '') + '</div>' +
            '<button type="button" class="btn sm" style="align-self:flex-start" data-act="pReset">' + icon('undo', 16) + 'Скасувати «Їду»</button>';
        } else {
          html += '<div class="btns"><button type="button" class="btn dark" data-act="pGo">' + icon('car', 18) + 'Їду</button><button type="button" class="btn" data-act="pArrive">' + icon('pin', 18) + 'На місці</button></div>' +
            '<span class="hint">«Їду» — вкажіть, коли будете, і надішліть клієнту готове SMS. «На місці» запускає таймер роботи. Власник бачить, хто де, на головній.</span>';
        }
        html += '</section>';
      }

      if (open) {
        html += '<section class="card"><span class="label">Записати</span><form id="sched" class="section" onsubmit="return false"><div class="grid2">' +
          fld('Дата', 'date', d || selDate, 'date') + fld('Час', 'time', t, 'time') + '</div>' + workerSelect(j.worker_id) +
          '<button type="button" class="btn dark" data-act="schedule">' + (j.start_at ? 'Змінити час' : 'Записати') + '</button></form></section>';
      }

      if (c.phone && open) {
        html += '<section class="section"><span class="label">SMS клієнту</span><div class="chips">' +
          [['accepted', 'Прийнято'], ['onway', 'Їду'], ['remind', 'Нагадування']].map(function (x) { return '<button type="button" class="pill' + (smsTpl === x[0] ? ' on' : '') + '" data-act="tpl" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') +
          '</div><div class="bubble" translate="no">' + esc(msgText()) + '</div>' + smsLinks(c.phone, msgText()) +
          '<span class="hint">Мова повідомлення — як у клієнта (' + ({ cz: 'чеська', ua: 'українська', en: 'англійська' })[l] + '). Змінити можна в картці клієнта.</span></section>';
      }

      html += '<section class="section"><span class="label">Моя нотатка</span><textarea id="vn" rows="3" placeholder="Напр.: взяти новий бачок Geberit">' + esc(j.voice_note || '') + '</textarea>' +
        '<div class="btns">' + micBtn('#vn', 'Голосом') + '<button type="button" class="btn" data-act="saveVoice">Зберегти</button></div></section>';

      html += workBlock(j);
      html += '<section class="section"><div class="row-between"><span class="label">Розрахунки й технічні звіти</span><a class="btn sm" href="#/vypocet?job=' + j.id + '&new=1">' + icon('plus', 16) + 'Новий</a></div>' +
        (calcs.length ? calcList(calcs) : '<div class="hint">Труби, опалення, тепла підлога, вартість опалення за рік — розрахунок зберігається тут, і з нього складається документ для клієнта.</div>') + '</section>';

      html += moneyBlock(j) + webBlock(j);
      if (j.status !== 'cancel') {
        html += '<section class="section"><div class="grid2"><a class="btn big" href="#/job/' + j.id + '/estimate">' + icon('calc', 20) + 'Кошторис</a>' +
          '<a class="btn big primary" href="#/job/' + j.id + '/akt">' + icon('doc', 20) + (j.status === 'done' || j.status === 'paid' ? 'Акт' : 'Завершити') + '</a></div>' +
          (j.status === 'done' || j.status === 'paid' ? '<a class="btn big dark block" href="#/job/' + j.id + '/pay">' + (j.status === 'paid' ? 'Оплачено ✓' : 'До оплати') + '</a>' : '') + '</section>';
        html += '<button type="button" class="btn danger" data-act="cancel">Скасувати виклик</button>';
      } else {
        html += '<div class="btns"><button type="button" class="btn" data-act="restore">Відновити</button>' + (money() ? '<button type="button" class="btn danger" data-act="trash">' + icon('trash', 18) + 'У кошик</button>' : '') + '</div>';
      }
      html += histBlock(hist);
      app.innerHTML = page(html);
      flushWarn();
    });
  }

  // Saved calculations (Розрахунок): title, who changed it last, whether a document for the client exists
  function calcList(list) {
    return '<div class="list">' + list.map(function (k) {
      var sub = [k.job_id && k.job_title ? '№' + k.job_id + ' ' + k.job_title : '', k.client_name, (k.updated_by_name ? firstName(k.updated_by_name) + ', ' : '') + whenLocal(k.updated_at)].filter(Boolean).join(' · ');
      return '<a class="li" href="#/vypocet?calc=' + k.id + '">' + icon('calc', 20, '#1D5FA8') + '<span class="grow"><span class="t">' + esc(k.title || 'Розрахунок') + '</span><span class="s">' + esc(sub) + '</span></span>' +
        (k.report_at ? '<span class="chip done">TZ-' + k.id + '</span>' : '') + '</a>';
    }).join('') + '</div>';
  }

  // ---------- time, costs, protocols on a job ----------
  var COST_KIND = { fuel: 'Бензин / дорога', parking: 'Паркування', mat: 'Матеріал (куплений)', tool: 'Інструмент / оренда', other: 'Інше' };
  function minutesOf(tl) { return (tl || []).reduce(function (s, x) { var e = x.end ? Date.parse(x.end) : Date.now(); return s + Math.max(0, (e - Date.parse(x.start)) / 60000); }, 0); }
  function hm(min) { var h = Math.floor(min / 60), m = Math.round(min % 60); return h + ' год ' + pad(m) + ' хв'; }
  function h1(x) { return String(Math.round(x * 10) / 10).replace('.', ','); }
  // hours the estimate prices: norm-hours of its work lines × the firm's coefficient (the same as the prices are made of)
  function planHours(items) {
    var k = window.VI_NORMS.coef();
    return (items || []).reduce(function (s, i) { return s + (i.kind === 'work' && Number(i.norm_h) > 0 ? Number(i.norm_h) * (Number(i.qty) || 0) * k : 0); }, 0);
  }
  // Estimate vs the clock: how many hours the estimate counts on and how many the job really took
  function planLine(j, min) {
    var plan = planHours(j.items);
    if (!(plan > 0)) return '';
    var fact = min / 60, pct = fact > 0 ? Math.round((fact / plan - 1) * 100) : 0;
    var col = pct > 15 ? '#B42318' : pct < -10 ? 'var(--green-ink)' : '';
    var noNorm = (j.items || []).filter(function (i) { return i.kind === 'work' && !(Number(i.norm_h) > 0) && i.unit !== 'год'; }).length;
    return '<div class="row-between small" style="gap:10px"><span class="muted">У кошторисі закладено ' + h1(plan) + ' год</span>' +
      (fact > 0 ? '<b' + (col ? ' style="color:' + col + '"' : '') + '>фактично ' + h1(fact) + ' год' + (Math.abs(pct) >= 10 ? ' (' + (pct > 0 ? '+' : '') + pct + ' %)' : '') + '</b>' : '') + '</div>' +
      (noNorm ? '<span class="hint">Робіт без нормо-годин: ' + noNorm + ' — їхній час тут не враховано.</span>' : '');
  }
  function workBlock(j) {
    var tl = j.time_log || [], running = tl.some(function (x) { return !x.end; }), min = minutesOf(tl);
    var html = '<section class="card"><div class="row-between" style="align-items:center"><span class="label" style="margin:0">Час на обʼєкті</span><b style="font-size:18px">' + hm(min) + '</b></div>' +
      planLine(j, min) +
      '<div class="btns">' + (running ? '<button type="button" class="btn primary" data-act="tStop">■ Зупинити</button>' : '<button type="button" class="btn dark" data-act="tStart">▶ Почати роботу</button>') +
      '<button type="button" class="btn" data-act="tAdd">Додати вручну</button>' +
      (money() && !j.invoice_no && min >= 1 && !running ? '<button type="button" class="btn" data-act="tBill">' + icon('clock', 18) + 'Час у кошторис</button>' : '') + '</div>' +
      (tl.length ? '<div class="list">' + tl.map(function (x, i) {
        var a = new Date(x.start), e = x.end ? new Date(x.end) : null;
        return '<div class="li" style="min-height:44px"><span class="grow small">' + shortDate(ymd(a)) + ' · ' + pad(a.getHours()) + ':' + pad(a.getMinutes()) + '–' + (e ? pad(e.getHours()) + ':' + pad(e.getMinutes()) : 'зараз') + '</span><b class="small">' + hm(minutesOf([x])) + '</b>' +
          (x.end ? '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="tDel" data-i="' + i + '" aria-label="Прибрати">×</button>' : '') + '</div>';
      }).join('') + '</div>' : '') + '</section>';
    if (money()) {
      var cs = j.costs || [], sum = cs.reduce(function (s, c) { return s + c.amount; }, 0);
      html += '<section class="card"><div class="row-between" style="align-items:center"><span class="label" style="margin:0">Витрати по заявці</span><b style="font-size:18px">' + kc(sum) + '</b></div>' +
        (cs.length ? '<div class="list">' + cs.map(function (c, i) { return '<div class="li" style="min-height:44px"><span class="grow"><span class="t">' + esc(COST_KIND[c.kind] || c.kind) + '</span>' + (c.name || c.date ? '<span class="s">' + esc([c.name, c.date && shortDate(c.date)].filter(Boolean).join(' · ')) + '</span>' : '') + '</span><b>' + kc(c.amount) + '</b><button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="cDel" data-i="' + i + '" aria-label="Прибрати">×</button></div>'; }).join('') + '</div>' : '') +
        '<button type="button" class="btn" data-act="cAdd">' + icon('plus', 18) + 'Додати витрату</button>';
      var total = j.work_total + j.mat_total, mn = minutesOf(j.time_log);
      if (total) html += '<span class="small muted">Заробіток з заявки: ' + kc(total - j.mat_total - sum) + (mn > 0 ? ' · ' + kc((total - j.mat_total - sum) / (mn / 60)) + ' за годину' : '') + '</span>';
      html += '</section>';
    }
    var ps = j.protocols || [];
    html += '<section class="section"><div class="row-between"><span class="label">Протоколи (tlaková zkouška, vyvážení, zátop)</span><a class="btn sm" href="#/job/' + j.id + '/protokol/new">' + icon('plus', 16) + 'Новий</a></div>' +
      (ps.length ? '<div class="list">' + ps.map(function (x) {
        var pl = protoLine(x);
        return '<a class="li" href="#/job/' + j.id + '/protokol/' + x.id + '"><span class="grow"><span class="t">' + esc(pl.t) + '</span><span class="s">' + esc(pl.s) + '</span></span>' +
          '<span class="chip ' + pl.st[0] + '">' + pl.st[1] + '</span></a>';
      }).join('') + '</div>' : '<span class="hint">Перед тим як закрити стіни чи залити стяжку: тиснемо систему й записуємо протокол для клієнта. Після запуску опалення — протокол вирівнювання радіаторів.</span>') + '</section>';
    return html;
  }
  function n1(v) { return v == null || v === '' ? '—' : String(v).replace('.', ','); }
  // presets: values from manufacturer protocols for plastic / multilayer pipes; editable on site
  var PROTO_PRESET = {
    w806: { kind: 'water', ua: 'Вода — пластик/металопластик (ČSN EN 806-4)', test: function (pw) { return 11; }, steps: [['Zkouška těsnosti', 30, 0, 1], ['Zkouška sníženým tlakem', 120, 0, 0.5]] },
    w1988: { kind: 'water', ua: 'Вода — попередня + головна (DIN 1988-2)', test: function (pw) { return pw + 5; }, steps: [['Předběžná zkouška', 60, 0.6, 1], ['Hlavní zkouška', 120, 0.2, 1]] },
    heat: { kind: 'heat', ua: 'Опалення / тепла підлога (ČSN EN 14336)', test: function (pw) { return Math.max(Math.round(pw * 1.3 * 10) / 10, pw + 1); }, steps: [['Tlaková zkouška', 120, 0.2, 1]] },
    bal: { kind: 'balance', ua: 'Вирівнювання радіаторів і теплої підлоги (hydraulické vyvážení)' },
    zatop: { kind: 'zatop', ua: 'Перший нагрів теплої підлоги (funkční zátop, ČSN EN 1264-4)' }
  };
  var PROTO_TITLE = { water: 'Протокол — вода', heat: 'Протокол — опалення', balance: 'Протокол вирівнювання', zatop: 'Протокол — перший нагрів підлоги' };
  // the functional heating of a floor heating: ČSN EN 1264-4 — 3 days at 25 °C, then the design supply held for 4 days;
  // between them +5 °C a day, as the Wavin handbook for floor heating does it
  function zatopPlan(tmax) {
    var t = Math.max(20, Math.min(60, Number(String(tmax == null ? '' : tmax).replace(',', '.')) || 35)), base = Math.min(25, t), out = [], i, v;
    for (i = 0; i < 3; i++) out.push(base);
    for (v = base + 5; v < t; v += 5) out.push(v);
    for (i = 0; i < 4; i++) out.push(t);
    return out.map(function (x, k) { return { day: k + 1, plan: x, real: '', note: '' }; });
  }
  function ymdPlus(d, n) { var x = parseYmd(String(d || '')); if (!d || isNaN(x)) return ''; x.setDate(x.getDate() + n); return ymd(x); }
  var SCREEDS = [['cementový potěr', 'Цементна'], ['anhydritový potěr', 'Ангідритна (сульфатна)'], ['jiný potěr', 'Інша']];
  function protoLine(x) {
    var nr = (x.rows || []).length, nl = (x.loops || []).length;
    if (x.kind === 'zatop') return { t: 'Перший нагрів підлоги', s: shortDate(x.date) + ' · до ' + n1(x.t_max) + ' °C · ' + (x.days || []).length + ' дн.', st: x.result === 'ok' ? ['done', 'готово'] : ['new', 'чернетка'] };
    if (x.kind === 'balance') return { t: nl && !nr ? 'Вирівнювання теплої підлоги' : nl ? 'Вирівнювання радіаторів і підлоги' : 'Вирівнювання радіаторів', s: shortDate(x.date) + (nr || !nl ? ' · ' + nr + ' рад.' : '') + (nl ? ' · ' + nl + ' конт.' : ''), st: x.result === 'ok' ? ['done', 'готово'] : ['new', 'чернетка'] };
    return { t: (x.kind === 'heat' ? 'Опалення' : 'Вода') + (x.system ? ' — ' + x.system : ''), s: shortDate(x.date) + ' · ' + n1(x.p_test) + ' бар', st: x.result === 'ok' ? ['done', 'пройдено'] : x.result === 'bad' ? ['new', 'не пройшла'] : ['new', 'чернетка'] };
  }
  function numOr(v) { var n = Number(String(v == null ? '' : v).replace(',', '.')); return String(v == null ? '' : v).trim() !== '' && isFinite(n) ? n : ''; }
  function viewProtokol(q, id, pid) {
    return api('GET', 'jobs/' + id).then(function (j) {
      var list = j.protocols || [], isNew = pid === 'new';
      var s = ME.settings || {};
      var p = isNew ? null : list.find(function (x) { return x.id === pid; });
      if (!isNew && !p) { app.innerHTML = page(top('Протокол', '#/job/' + id) + '<div class="empty">Протокол не знайдено.</div>'); return; }
      if (!p) {
        var pk = PROTO_PRESET[q.get('preset')] ? q.get('preset') : 'w806', pre = PROTO_PRESET[pk], pw = pre.kind === 'heat' ? 1.5 : 6;
        var base = { id: Math.random().toString(36).slice(2, 10), preset: pk, kind: pre.kind, date: ymd(new Date()), tech: ME.user.name, tech_cert: s.tech_cert || '', client_name: (j.client || {}).name || '', result: '' };
        if (pre.kind === 'zatop') p = Object.assign(base, { system: 'podlahové vytápění', source: '', screed: SCREEDS[0][0], screed_date: '', start_date: ymd(new Date()), p_pour: 3, t_max: 35, days: zatopPlan(35), vent: '' });
        else if (pre.kind === 'balance') p = Object.assign(base, { system: 'otopná soustava, dvoutrubková', source: '', valve: '', dp_valve: 10, pump: '', t_flow: 55, t_return: 45, p_fill: 1.5, rows: [], loops: [] });
        else p = Object.assign(base, { system: pre.kind === 'heat' ? 'otopná soustava' : 'studená a teplá voda', material: pre.kind === 'heat' ? 'vícevrstvé PE-X/Al/PE' : 'PPR PN20', medium: 'voda',
          p_work: pw, p_test: pre.test(pw), t_water: 15, t_air: 18,
          steps: pre.steps.map(function (x) { var pt = Math.round(pre.test(pw) * x[3] * 10) / 10; return { name: x[0], min: x[1], max_drop: x[2], p_start: pt, p_end: '' }; }) });
      }
      var bal = p.kind === 'balance', zat = p.kind === 'zatop', padT, padC;
      function collect() {
        var f = $('#pf'), o = JSON.parse(JSON.stringify(p));
        (zat ? ['date', 'system', 'source', 'screed', 'screed_date', 'start_date', 'p_pour', 't_max', 'note', 'tech', 'tech_cert', 'client_name']
          : bal ? ['date', 'system', 'source', 'valve', 'dp_valve', 'pump', 't_flow', 't_return', 'p_fill', 'note', 'tech', 'tech_cert', 'client_name']
          : ['date', 'system', 'material', 'parts', 'medium', 'p_work', 'p_test', 't_water', 't_air', 'note', 'tech', 'tech_cert', 'client_name']).forEach(function (k) { if (f[k]) o[k] = f[k].value; });
        if (zat) {
          o.days = (o.days || []).map(function (x, i) { return { day: i + 1, plan: numOr(f['d' + i + 'p'].value), real: numOr(f['d' + i + 'r'].value), note: f['d' + i + 'n'].value.trim() }; });
          o.vent = f.vent.checked ? '1' : '';
          o.result = o.days.length && o.vent && o.days.every(function (x) { return x.real !== ''; }) ? 'ok' : '';
        } else if (bal) {
          o.rows = o.rows.map(function (x, i) { return { room: f['r' + i + 'n'].value, q: numOr(f['r' + i + 'q'].value), dp: x.dp, kv: x.kv, calc: f['r' + i + 'c'].value.trim(), set: f['r' + i + 's'].value.trim() }; });
          o.loops = (o.loops || []).map(function (x, i) { return { room: f['l' + i + 'n'].value, len: x.len, dp: x.dp, kv: x.kv, calc: f['l' + i + 'c'].value.trim(), set: f['l' + i + 's'].value.trim() }; });
          o.vent = f.vent.checked ? '1' : '';
          var all = o.rows.concat(o.loops);
          o.result = all.length && o.vent && all.every(function (x) { return x.set !== ''; }) ? 'ok' : '';
        } else {
          o.steps = o.steps.map(function (x, i) { return { name: f['s' + i + 'n'].value, min: f['s' + i + 'm'].value, p_start: f['s' + i + 'a'].value, p_end: f['s' + i + 'b'].value, max_drop: f['s' + i + 'd'].value }; });
          var all = o.steps.every(function (x) { return x.p_end !== '' && x.p_start !== ''; });
          var pass = o.steps.every(function (x) { return Number(String(x.p_start).replace(',', '.')) - Number(String(x.p_end).replace(',', '.')) <= Number(String(x.max_drop).replace(',', '.')) + 1e-9; });
          o.leak = f.leak.checked ? '1' : '';
          o.result = !all ? '' : pass && !f.leak.checked ? 'ok' : 'bad';
        }
        if (padT && padT.dirty) o.sign_tech = padT.dataUrl();
        if (padC && padC.dirty) o.sign_client = padC.dataUrl();
        return o;
      }
      function saveP(o) {
        var nl = list.filter(function (x) { return x.id !== o.id; }).concat([o]);
        return api('PATCH', 'jobs/' + id, { protocols: nl }).then(function () { p = o; list = nl; });
      }
      ACT = {
        preset: function (el) { go('#/job/' + id + '/protokol/new?preset=' + el.dataset.v); },
        save: function () {
          var o = collect();
          return saveP(o).then(function () {
            toast(zat ? (o.result === 'ok' ? 'Збережено — нагрів проведено' : 'Чернетку збережено') : bal ? (o.result === 'ok' ? 'Збережено — вирівнювання готове' : 'Чернетку збережено') : o.result === 'ok' ? 'Збережено — випробування пройдено' : o.result === 'bad' ? 'Збережено — випробування не пройдено' : 'Чернетку збережено');
            if (isNew) go('#/job/' + id + '/protokol/' + o.id); else render();
          });
        },
        share: function () {
          var o = collect();
          return saveP(o).then(function () { return api('POST', 'jobs/' + id + '/share'); }).then(function (r) {
            var link = location.origin + '/api/app/public/protokol/' + r.public_token + '/' + o.id;
            var l = lang(j.client), txt = zat
              ? { cz: 'Dobrý den, posíláme protokol o funkčním zátopu podlahového vytápění: ' + link + ' ' + firm(), ua: 'Добрий день! Протокол першого нагріву теплої підлоги (funkční zátop): ' + link + ' ' + firm(), en: 'Hello, here is the functional heating report of the floor heating: ' + link + ' ' + firm() }[l]
              : bal
              ? { cz: 'Dobrý den, posíláme protokol o hydraulickém vyvážení otopné soustavy: ' + link + ' ' + firm(), ua: 'Добрий день! Протокол гідравлічного вирівнювання опалення (hydraulické vyvážení): ' + link + ' ' + firm(), en: 'Hello, here is the hydraulic balancing report of your heating: ' + link + ' ' + firm() }[l]
              : { cz: 'Dobrý den, posíláme protokol o tlakové zkoušce: ' + link + ' ' + firm(), ua: 'Добрий день! Протокол випробування тиском (tlaková zkouška): ' + link + ' ' + firm(), en: 'Hello, here is the pressure test report: ' + link + ' ' + firm() }[l];
            shareDlg('Протокол клієнту', txt, null, link, (j.client || {}).phone);
          });
        },
        del: function () { confirmDlg('Видалити протокол?', 'Видалити', function () { return api('PATCH', 'jobs/' + id, { protocols: list.filter(function (x) { return x.id !== pid; }) }).then(function () { go('#/job/' + id); }); }); },
        clrT: function () { padT && padT.clear(); }, clrC: function () { padC && padC.clear(); },
        rAdd: function () { p = collect(); p.rows.push({ room: '', q: '', calc: '', set: '' }); render(); var f = $('#pf'), i = p.rows.length - 1; if (f && f['r' + i + 'n']) f['r' + i + 'n'].focus(); },
        rDel: function (el) { p = collect(); p.rows.splice(Number(el.dataset.i), 1); render(); },
        lAdd: function () { p = collect(); p.loops.push({ room: '', len: null, dp: null, kv: null, calc: '', set: '' }); render(); var f = $('#pf'), i = p.loops.length - 1; if (f && f['l' + i + 'n']) f['l' + i + 'n'].focus(); },
        lDel: function (el) { p = collect(); p.loops.splice(Number(el.dataset.i), 1); render(); },
        // a new schedule for the highest supply typed; the temperatures already measured stay by their day
        zPlan: function () { p = collect(); var old = p.days || []; p.days = zatopPlan(p.t_max).map(function (d, i) { return old[i] ? Object.assign(d, { real: old[i].real, note: old[i].note }) : d; }); render(); }
      };
      function signHtml(who) {
        return '<section class="card"><span class="label">Підписи</span><div class="grid2">' + fld(who, 'tech', p.tech) + fld('Посвідчення / č. osvědčení', 'tech_cert', p.tech_cert || '') + '</div>' +
          '<div class="sign-box" id="sgT"><canvas></canvas><span class="hint">Ваш підпис' + (p.sign_tech ? ' (уже є)' : '') + '</span><button type="button" class="btn sm" data-act="clrT">Очистити</button></div>' +
          fld('Клієнт', 'client_name', p.client_name) +
          '<div class="sign-box" id="sgC"><canvas></canvas><span class="hint">Підпис клієнта' + (p.sign_client ? ' (уже є)' : '') + '</span><button type="button" class="btn sm" data-act="clrC">Очистити</button></div></section>';
      }
      function buttonsHtml() {
        return '<div class="grid2"><button type="button" class="btn dark big" data-act="save">Зберегти</button><button type="button" class="btn primary big" data-act="share">' + icon('send', 20) + 'Клієнту</button></div>' +
          (!isNew ? '<button type="button" class="btn danger" data-act="del">Видалити протокол</button>' : '');
      }
      function balanceForm() {
        var dec = 'inputmode="decimal"', loops = p.loops || (p.loops = []), showRad = p.rows.length > 0 || !loops.length;
        var addRad = '<button type="button" class="btn block" data-act="rAdd">' + icon('plus', 18) + 'Додати радіатор</button>', addLoop = '<button type="button" class="btn block" data-act="lAdd">' + icon('plus', 18) + 'Додати контур теплої підлоги</button>';
        // the floor loops: the flow each outlet of the floor manifold gets, read on its flow meter
        var loopSec = loops.length ? '<section class="section"><span class="label">Тепла підлога — витрата на витратомірі, л/хв</span><div class="list">' + loops.map(function (x, i) {
          var off = x.set && x.calc && String(x.set).replace(',', '.') !== String(x.calc).replace(',', '.'), info = [x.len != null ? n1(x.len) + ' м' : '', x.dp != null ? 'опір ' + n1(x.dp) + ' кПа' : '', x.kv != null ? 'kv ' + n1(x.kv) : x.dp != null ? 'відкритий повністю' : ''].filter(Boolean).join(' · ');
          return '<div class="li bal-row"><div class="bal-head"><b>' + (i + 1) + '</b>' + fld('Контур / кімната (чеською)', 'l' + i + 'n', x.room) +
            '<button type="button" class="icon-btn" data-act="lDel" data-i="' + i + '" aria-label="Прибрати контур ' + (i + 1) + '">' + icon('trash', 18) + '</button></div>' +
            (info ? '<span class="small muted">' + esc(info) + '</span>' : '') +
            '<div class="grid2">' + fld('Розрахунок, л/хв', 'l' + i + 'c', x.calc || '', 'text', dec) +
            '<label class="f' + (off ? ' bal-off' : '') + '">Виставили<input type="text" name="l' + i + 's" value="' + esc(x.set || '') + '" ' + dec + ' placeholder="?"></label></div></div>';
        }).join('') + '</div>' + addLoop + (showRad ? '' : addRad) +
          '<span class="hint">«Виставили» — скільки л/хв показує поплавок витратоміра на виході колектора. Контур, де опір найбільший, відкритий повністю; решту прикручуйте, поки не покаже розрахунок.</span></section>' : '';
        return '<section class="card"><span class="label">Система</span><div class="grid2">' + fld('Дата', 'date', p.date, 'date') + fld('Тиск у системі, бар', 'p_fill', p.p_fill, 'text', dec) + '</div>' +
          fld('Система (чеською)', 'system', p.system) + fld('Джерело тепла (чеською)', 'source', p.source || '', 'text', 'placeholder="Напр.: kondenzační kotel Vaillant ecoTEC 26 kW"') +
          '<div class="grid2">' + fld('Подача, °C', 't_flow', p.t_flow, 'text', dec) + fld('Зворот, °C', 't_return', p.t_return, 'text', dec) + '</div></section>' +
          '<section class="card"><span class="label">Клапани й насос</span>' + fld('Термостатичні клапани', 'valve', p.valve || '', 'text', 'placeholder="Напр.: Danfoss RA-N 15"') +
          '<div class="grid2">' + fld('Перепад на найдальшому, кПа', 'dp_valve', p.dp_valve, 'text', dec) + fld('Насос — налаштування', 'pump', p.pump || '', 'text', 'placeholder="Δp-c, 3,0 m"') + '</div></section>' +
          (showRad ? '<section class="section"><span class="label">Радіатори — позиція вставки клапана</span>' +
          (p.rows.length ? '<div class="list">' + p.rows.map(function (x, i) {
            var off = x.set && x.calc && String(x.set).replace(',', '.') !== String(x.calc).replace(',', '.');
            return '<div class="li bal-row"><div class="bal-head"><b>' + (i + 1) + '</b>' + fld('Кімната / радіатор (чеською)', 'r' + i + 'n', x.room) +
              '<button type="button" class="icon-btn" data-act="rDel" data-i="' + i + '" aria-label="Прибрати радіатор ' + (i + 1) + '">' + icon('trash', 18) + '</button></div>' +
              '<div class="grid3">' + fld('л/год', 'r' + i + 'q', x.q == null ? '' : x.q, 'text', 'inputmode="numeric"') + fld('Розрахунок', 'r' + i + 'c', x.calc || '', 'text', dec) +
              '<label class="f' + (off ? ' bal-off' : '') + '">Виставили<input type="text" name="r' + i + 's" value="' + esc(x.set || '') + '" ' + dec + ' placeholder="?"></label></div></div>';
          }).join('') + '</div>' : '<div class="empty">Радіаторів ще немає. Найточніше — з розрахунку: <a href="#/vypocet?job=' + id + '&mode=heat">Розрахунок → Опалення</a> → «Протокол вирівнювання». Або додайте вручну.</div>') +
          addRad + (loops.length ? '' : addLoop) +
          '<span class="hint">«Виставили» — позиція, на яку реально повернули вставку клапана. Якщо інакше, ніж за розрахунком, поле підсвічується, а в протоколі для клієнта біля цього радіатора буде зірочка.</span></section>' : '') + loopSec +
          '<label class="check"><input type="checkbox" name="vent"' + (p.vent === '1' ? ' checked' : '') + '> Систему заповнено, повітря випущено, клапани й насос налаштовано</label>' +
          fld('Примітка (чеською)', 'note', p.note || '', 'textarea') + signHtml('Вирівнювання виконав') +
          (p.result === 'ok' ? '<div class="empty" style="background:#F2FAF5;border-color:#2F7D4F"><b>✓ Вирівнювання виконано</b></div>' : '') + buttonsHtml() +
          '<p class="hint">Протокол для клієнта — чеською (Protokol o hydraulickém vyvážení otopné soustavy), з таблицею клапанів і підписами. Його часто просять при дотації на заміну джерела тепла (NZÚ) і при здачі опалення.</p>';
      }
      function zatopForm() {
        var dec = 'inputmode="decimal"', days = p.days || (p.days = zatopPlan(p.t_max));
        var t0 = parseYmd(String(p.screed_date || '')), t1 = parseYmd(String(p.start_date || ''));
        var age = p.screed_date && p.start_date && !isNaN(t0) && !isNaN(t1) ? Math.round((t1 - t0) / 864e5) : null, early = age != null && /cement/.test(p.screed || '') && age < 21;
        return '<section class="card"><span class="label">Підлога</span>' + fld('Дата протоколу', 'date', p.date, 'date') + fld('Система (чеською)', 'system', p.system) +
          fld('Джерело тепла (чеською)', 'source', p.source || '', 'text', 'placeholder="Напр.: tepelné čerpadlo 8 kW"') +
          '<label class="f">Стяжка<select name="screed">' + SCREEDS.map(function (x) { return '<option value="' + x[0] + '"' + (p.screed === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
          '<div class="grid2">' + fld('Стяжку залили', 'screed_date', p.screed_date || '', 'date') + fld('Початок нагріву', 'start_date', p.start_date || '', 'date') + '</div>' +
          (age != null ? '<span class="small' + (early ? '" style="color:#B42318">Лише ' + age + ' дн. після заливки — цементну стяжку гріють не раніше ніж через 21 день (Wavin: 21–28 днів).' : ' muted">' + age + ' дн. від заливки стяжки.') + '</span>' : '') +
          '<div class="grid2">' + fld('Тиск у трубах під час заливки, бар', 'p_pour', p.p_pour, 'text', dec) + fld('Найвища подача, °C', 't_max', p.t_max, 'text', dec) + '</div>' +
          '<button type="button" class="btn sm" data-act="zPlan">Графік під цю подачу</button></section>' +
          '<section class="section"><span class="label">Температура подачі по днях, °C</span><div class="list">' + days.map(function (x, i) {
            var d = ymdPlus(p.start_date, i);
            return '<div class="li bal-row"><div class="bal-head"><b>' + (i + 1) + '</b><span class="grow small muted">' + (d ? shortDate(d) : 'день ' + (i + 1)) + '</span></div>' +
              '<div class="grid3">' + fld('План', 'd' + i + 'p', x.plan == null ? '' : x.plan, 'text', dec) + fld('Факт', 'd' + i + 'r', x.real == null ? '' : x.real, 'text', dec + ' placeholder="?"') + fld('Примітка', 'd' + i + 'n', x.note || '') + '</div></div>';
          }).join('') + '</div><span class="hint">Графік: ČSN EN 1264-4 — 3 дні подача 25 °C, потім найвища подача 4 дні; між ними щодня +5 °C (посібник Wavin). Цементну стяжку — не раніше ніж через 21–28 днів, ангідритну — за листом виробника стяжки. Під час заливки труби під тиском (Wavin: 3 бар). Перший нагрів перевіряє систему, а не сушить стяжку: вологість перед укладанням покриття міряє підлогар.</span></section>' +
          '<label class="check"><input type="checkbox" name="vent"' + (p.vent === '1' ? ' checked' : '') + '> Нагрів проведено: без протікань, усі контури гріють, тиск у нормі</label>' +
          fld('Примітка (чеською)', 'note', p.note || '', 'textarea') + signHtml('Нагрів провів') +
          (p.result === 'ok' ? '<div class="empty" style="background:#F2FAF5;border-color:#2F7D4F"><b>✓ Перший нагрів проведено</b></div>' : '') + buttonsHtml() +
          '<p class="hint">Протокол для клієнта — чеською (Protokol o funkčním zátopu podlahového vytápění), з графіком по днях і підписами. Його просить підлогар перед укладанням покриття.</p>';
      }
      function testForm() {
        return '<section class="card"><span class="label">Що тиснемо</span><div class="grid2">' + fld('Дата', 'date', p.date, 'date') + fld('Середовище', 'medium', p.medium) + '</div>' +
          fld('Система', 'system', p.system) + fld('Матеріал труб', 'material', p.material) + fld('Частина / поверх (необовʼязково)', 'parts', p.parts || '', 'text', 'placeholder="Напр.: 1. NP, koupelna"') + '</section>' +
          '<section class="card"><span class="label">Тиск</span><div class="grid2">' + fld('Робочий тиск, бар', 'p_work', p.p_work, 'text', 'inputmode="decimal"') + fld('Тиск випробування, бар', 'p_test', p.p_test, 'text', 'inputmode="decimal"') + '</div>' +
          '<div class="grid2">' + fld('Вода, °C', 't_water', p.t_water, 'text', 'inputmode="decimal"') + fld('Повітря, °C', 't_air', p.t_air, 'text', 'inputmode="decimal"') + '</div>' +
          '<span class="hint">Перед випробуванням: заповнити водою, видалити повітря, відключити запобіжні клапани й розширювальні баки. Манометр — у найнижчій точці. Зачекати, поки температура вирівняється.</span></section>' +
          p.steps.map(function (x, i) {
            return '<section class="card"><span class="label">Етап ' + (i + 1) + '</span>' + fld('Назва (чеською, для протоколу)', 's' + i + 'n', x.name) +
              '<div class="grid3">' + fld('Хвилин', 's' + i + 'm', x.min, 'text', 'inputmode="numeric"') + fld('Тиск на початку', 's' + i + 'a', x.p_start, 'text', 'inputmode="decimal"') + fld('Тиск у кінці', 's' + i + 'b', x.p_end, 'text', 'inputmode="decimal" placeholder="?"') + '</div>' +
              fld('Дозволене падіння, бар', 's' + i + 'd', x.max_drop, 'text', 'inputmode="decimal"') + '</section>';
          }).join('') +
          '<label class="check"><input type="checkbox" name="leak"' + (p.leak === '1' ? ' checked' : '') + '> Видно протікання (випробування не пройдено)</label>' +
          fld('Примітка', 'note', p.note || '', 'textarea') + signHtml('Випробування провів') +
          (p.result ? '<div class="empty" style="' + (p.result === 'ok' ? 'background:#F2FAF5;border-color:#2F7D4F' : '') + '"><b>' + (p.result === 'ok' ? '✓ Випробування пройдено' : '⚠ Випробування не пройдено') + '</b></div>' : '') + buttonsHtml() +
          '<p class="hint">Протокол для клієнта — чеською, з вашим логотипом і підписами; клієнт може роздрукувати або зберегти PDF. Значення етапів — типові з протоколів виробників труб; перевірте вимоги виробника вашої системи.</p>';
      }
      function render() {
        var y = window.scrollY;
        var html = top(PROTO_TITLE[p.kind] || 'Протокол', '#/job/' + id, ((j.client || {}).name || '') + ' · ' + (j.address || ''));
        if (isNew) html += '<div class="chips">' + Object.keys(PROTO_PRESET).map(function (k) { return '<button type="button" class="pill' + (p.preset === k ? ' on' : '') + '" data-act="preset" data-v="' + k + '">' + PROTO_PRESET[k].ua + '</button>'; }).join('') + '</div>';
        html += '<form id="pf" class="section" onsubmit="return false">' + (zat ? zatopForm() : bal ? balanceForm() : testForm()) + '</form>';
        app.innerHTML = page(html);
        window.scrollTo(0, y);
        padT = signaturePad($('#sgT')); padC = signaturePad($('#sgC'));
        // the dates of the schedule and the age of the screed follow the dates typed
        if (zat) $('#pf').addEventListener('change', function (e) { if (['start_date', 'screed_date', 'screed'].indexOf(e.target.name) >= 0) { var ts = padT && padT.dirty ? padT.dataUrl() : null, cs = padC && padC.dirty ? padC.dataUrl() : null; p = collect(); if (ts) p.sign_tech = ts; if (cs) p.sign_client = cs; render(); } });
        if (bal) $('#pf').addEventListener('input', function (e) {
          var m = /^r(\d+)[cs]$/.exec(e.target.name || ''), f = this;
          if (!m) return;
          var c = f['r' + m[1] + 'c'].value.trim().replace(',', '.'), v = f['r' + m[1] + 's'].value.trim().replace(',', '.');
          f['r' + m[1] + 's'].parentNode.classList.toggle('bal-off', !!(c && v && c !== v));
        });
      }
      render();
    });
  }

  // ---------- estimate ----------
  function viewEstimate(q, id) {
    return Promise.all([api('GET', 'jobs/' + id), api('GET', 'catalog'), api('GET', 'stock')]).then(function (r) {
      var j = r[0], catalog = r[1], stock = r[2];
      var items = j.items.slice();
      var dirty = false;
      var vars = (j.variants || []).slice();

      function sum(kind) { return items.reduce(function (s, i) { return s + (i.kind === kind ? Math.round(i.price * i.qty) : 0); }, 0); }
      function save() { return api('PATCH', 'jobs/' + id, { items: items }).then(function () { dirty = false; }); }
      function rowHtml(i, idx) {
        var nh = i.kind === 'work' && i.norm_h ? ' · ' + String(Math.round(i.norm_h * i.qty * 10) / 10).replace('.', ',') + ' нормо-год' : '';
        return '<div class="li"><span class="grow"><span class="t">' + esc(i.name) + '</span><button type="button" class="price-btn" data-act="price" data-i="' + idx + '">' + esc(i.unit) + ' · ' + (i.price ? kc(i.price) : '<span style="color:#B42318">ціна?</span>') + nh + '</button></span>' +
          '<span class="qty"><button type="button" aria-label="Менше" data-act="dec" data-i="' + idx + '">−</button><span>' + String(i.qty).replace('.', ',') + '</span><button type="button" aria-label="Більше" data-act="inc" data-i="' + idx + '">+</button></span></div>';
      }
      function draw() {
        var works = [], mats = [];
        items.forEach(function (i, idx) { (i.kind === 'mat' ? mats : works).push(rowHtml(i, idx)); });
        var ws = sum('work'), ms = sum('mat');
        app.innerHTML = page(top('Кошторис', '#/job/' + id, [(j.client && j.client.name), j.address].filter(Boolean).join(' · ')) +
          '<button type="button" class="btn primary big block" data-act="normTpl">' + icon('doc', 20) + 'Шаблон: ванна, бойлер, котел</button>' +
          '<section class="section"><span class="label">Роботи</span><div class="list">' + (works.join('') || '<div class="li muted">Ще нічого не додано</div>') +
          '<button type="button" class="btn block" style="border:0;border-top:1px solid var(--line2);border-radius:0" data-act="addWork">' + icon('plus', 18) + 'Додати роботу</button></div></section>' +
          '<section class="section"><span class="label">Матеріали</span><div class="list">' + (mats.join('') || '<div class="li muted">Без матеріалів</div>') +
          '<button type="button" class="btn block" style="border:0;border-top:1px solid var(--line2);border-radius:0" data-act="addMat">' + icon('plus', 18) + 'Додати матеріал</button></div></section>' +
          '<section class="dark-card"><div class="row-between muted"><span>Роботи</span><span>' + kc(ws) + '</span></div><div class="row-between muted"><span>Матеріали</span><span>' + kc(ms) + '</span></div>' +
          '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span style="font-weight:700">Разом</span><span class="big-num">' + kc(ws + ms) + '</span></div>' +
          '<div class="btns"><button type="button" class="btn" style="background:transparent;color:#fff;border-color:#45515E" data-act="save">Зберегти</button>' +
          '<button type="button" class="btn primary" data-act="send">' + (vars.length >= 2 ? 'Варіанти клієнту' : 'Rozpočet клієнту') + '</button></div></section>' +
          varHtml() +
          '<a class="btn big block" href="#/vypocet?job=' + id + '">' + icon('calc', 20) + 'Розрахувати труби й матеріал</a>' +
          '<a class="hint" href="#/katalog" style="text-align:center">Ціни й список робіт — у розділі «Прайс»</a>');
      }

      // ---- an offer in 2–3 variants: each a saved copy of the estimate; the client picks one on the public page ----
      function key(list) { return JSON.stringify((list || []).map(function (i) { return [i.kind, i.name, i.unit, Math.round(i.price), Number(i.qty)]; })); }
      function vTotal(v) { return v.items.reduce(function (s, i) { return s + Math.round(i.price * i.qty); }, 0); }
      function curVar() { var k = key(items); return items.length ? vars.find(function (v) { return key(v.items) === k; }) : null; }
      function saveVars(msg) {
        return api('PATCH', 'jobs/' + id, { variants: vars }).then(function () { if (msg) toast(msg); draw(); });
      }
      function varHtml() {
        var cur = curVar(), h = '<section class="section"><span class="label">Варіанти для клієнта</span>';
        if (j.quote_variant && j.quote_accepted_at) h += '<div class="empty" style="background:#F2FAF5;border-color:#2F7D4F;text-align:left"><b>Клієнт обрав «' + esc(j.quote_variant) + '»</b> · ' + kc(j.quote_accepted_total) + ' — цей варіант тепер кошторис заявки.</div>';
        if (vars.length) h += '<div class="list">' + vars.map(function (v, i) {
          return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="vRow" data-i="' + i + '"><span class="grow"><span class="t">' + 'ABC'.charAt(i) + ' · ' + esc(v.name) + '</span><span class="s">' + v.items.length + ' позицій' + (v.note ? ' · ' + esc(v.note) : '') + '</span></span>' +
            (v === cur ? '<span class="chip done">у кошторисі</span>' : '') + '<b>' + kc(vTotal(v)) + '</b></button>';
        }).join('') + '</div>';
        if (items.length && !cur && vars.length < 3) h += '<button type="button" class="btn block" data-act="vAdd">' + icon('plus', 18) + 'Зберегти цей кошторис як варіант ' + 'ABC'.charAt(vars.length) + '</button>';
        if (vars.length < 2) h += '<span class="hint">Дайте клієнту 2–3 варіанти (напр. газовий котел або тепловий насос; економ / стандарт): складіть кошторис → «Зберегти як варіант», змініть позиції → ще раз. За посиланням клієнт порівняє, обере один і підпише — обраний стане кошторисом заявки.</span>';
        else h += '<span class="hint">Клієнт отримає сторінку з ' + vars.length + ' варіантами: обере один, напише імʼя й підпише. Відкрити варіант для змін — натисніть на нього.</span>';
        return h + '</section>';
      }
      function varDlg(v, i) {
        var isNew = !v;
        openDlg('<form><h2>' + (isNew ? 'Новий варіант ' + 'ABC'.charAt(vars.length) : 'Варіант ' + 'ABC'.charAt(i)) + '</h2>' +
          fld('Назва (чеською, її бачить клієнт)', 'name', v ? v.name : '', 'text', 'required maxlength="60" list="varNames"') +
          '<datalist id="varNames"><option value="Plynový kondenzační kotel"><option value="Tepelné čerpadlo vzduch–voda"><option value="Ekonomická"><option value="Standardní"><option value="Prémiová"></datalist>' +
          fld('Що в ньому особливого (чеською, необовʼязково)', 'note', v ? v.note : '', 'textarea', 'maxlength="400" placeholder="Např.: záruka 5 let, nižší provozní náklady, dotace NZÚ"') +
          (v ? '<span class="hint">' + v.items.length + ' позицій · ' + kc(vTotal(v)) + '</span>' : '<span class="hint">Збережеться поточний кошторис: ' + items.length + ' позицій · ' + kc(sum('work') + sum('mat')) + '.</span>') +
          dlgButtons(isNew ? 'Зберегти варіант' : 'Готово', v ? '<button type="button" class="btn" data-act="vOpen" data-i="' + i + '">Відкрити в кошторисі</button>' +
            (key(v.items) !== key(items) && items.length ? '<button type="button" class="btn" data-act="vPut" data-i="' + i + '">Замінити поточним кошторисом</button>' : '') +
            '<button type="button" class="btn danger" data-act="vDel" data-i="' + i + '">Прибрати варіант</button>' : '') + '</form>', function (fd) {
          var name = String(fd.get('name') || '').trim(), note = String(fd.get('note') || '').trim();
          if (!name) throw new Error('Напишіть назву варіанта');
          if (isNew) vars.push({ id: Math.random().toString(36).slice(2, 10), name: name, note: note, items: JSON.parse(JSON.stringify(items)) });
          else { v.name = name; v.note = note; }
          return saveVars(isNew ? 'Варіант збережено' + (vars.length === 1 ? ' — змініть кошторис і збережіть наступний' : '') : 'Збережено');
        });
      }

      function addFromList(kind) {
        var src = kind === 'work' ? catalog.filter(function (c) { return c.kind === 'work'; }) : catalog.filter(function (c) { return c.kind === 'mat'; });
        var st = kind === 'mat' ? stock : [];
        function list(filter) {
          var f = (filter || '').toLowerCase();
          var a = st.filter(function (s) { return s.name.toLowerCase().indexOf(f) >= 0; }).map(function (s) {
            return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="pick" data-src="stock" data-id="' + s.id + '"><span class="grow"><span class="t">' + esc(s.name) + '</span><span class="s">Склад · ' + String(s.qty).replace('.', ',') + ' ' + esc(s.unit) + (s.price ? ' · ' + kc(s.price) : '') + '</span></span></button>';
          });
          var b = src.filter(function (c) { return c.name.toLowerCase().indexOf(f) >= 0; }).map(function (c) {
            return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="pick" data-src="cat" data-id="' + c.id + '"><span class="grow"><span class="t">' + esc(c.name) + '</span><span class="s">' + esc(c.category ? c.category + ' · ' : '') + esc(c.unit) + ' · ' + (c.price ? kc(c.price) : 'ціна не вказана') + '</span></span></button>';
          });
          return a.concat(b).join('') || '<div class="li muted">Нічого не знайдено — додайте своє нижче</div>';
        }
        openDlg('<form><h2>' + (kind === 'work' ? 'Додати роботу' : 'Додати матеріал') + '</h2>' +
          '<input type="search" id="pf" placeholder="Пошук…" autocomplete="off"><div class="pick" id="pl">' + list('') + '</div>' +
          '<span class="label">Або своє</span><div class="grid2">' + fld('Назва', 'name', '') + fld('Ціна, Kč', 'price', '', 'number', 'inputmode="numeric"') + '</div>' + fld('Чеською (для фактури)', 'name_cz', '') +
          dlgButtons('Додати своє') + '</form>', function (fd) {
          if (!fd.get('name')) throw new Error('Виберіть зі списку або впишіть назву');
          items.push({ kind: kind, name: fd.get('name'), name_cz: fd.get('name_cz') || null, unit: 'шт', price: Number(fd.get('price')) || 0, qty: 1 });
          dirty = true; draw();
        });
        $('#pf').oninput = function (e) { $('#pl').innerHTML = list(e.target.value); };
        ACT.pick = function (el) {
          var it;
          if (el.dataset.src === 'stock') {
            var s = stock.find(function (x) { return x.id === Number(el.dataset.id); });
            it = { kind: 'mat', name: s.name, name_cz: s.name_cz, unit: s.unit, price: s.price || 0, qty: 1, stock_id: s.id };
          } else {
            var c = catalog.find(function (x) { return x.id === Number(el.dataset.id); });
            it = { kind: c.kind, name: c.name, name_cz: c.name_cz, unit: c.unit, price: c.price || 0, qty: 1 };
          }
          var ex = items.find(function (i) { return i.name === it.name && i.kind === it.kind; });
          if (ex) ex.qty += 1; else items.push(it);
          dirty = true; dlg.close(); draw();
        };
      }

      ACT = {
        inc: function (el) { items[el.dataset.i].qty = Math.round((items[el.dataset.i].qty + 1) * 100) / 100; dirty = true; draw(); },
        dec: function (el) {
          var i = items[el.dataset.i];
          i.qty = Math.round((i.qty - 1) * 100) / 100;
          if (i.qty <= 0) items.splice(el.dataset.i, 1);
          dirty = true; draw();
        },
        price: function (el) {
          var it = items[el.dataset.i];
          openDlg('<form><h2>' + esc(it.name) + '</h2><div class="grid2">' + fld('Ціна за одиницю, Kč', 'price', it.price, 'number', 'inputmode="numeric"') + fld('Кількість', 'qty', it.qty, 'number', 'step="any" inputmode="decimal"') + '</div>' +
            fld('Одиниця', 'unit', it.unit) + fld('Як писати у фактурі (чеською)', 'name_cz', it.name_cz || '') + dlgButtons('Готово', '<button type="button" class="btn danger" data-act="rm" data-i="' + el.dataset.i + '">Прибрати</button>') + '</form>', function (fd) {
            it.price = Math.max(0, Number(fd.get('price')) || 0); it.qty = Math.max(0, Number(String(fd.get('qty')).replace(',', '.')) || 0); it.unit = fd.get('unit') || 'шт'; it.name_cz = fd.get('name_cz') || null;
            dirty = true; draw();
          });
        },
        rm: function (el) { items.splice(el.dataset.i, 1); dirty = true; dlg.close(); draw(); },
        addWork: function () { addFromList('work'); },
        normTpl: function () {
          window.VI_NORMS.templateDlg(catalog, stock, function (add) { window.VI_NORMS.merge(items, add); dirty = true; draw(); toast('Додано ' + add.length + ' позицій — перевірте кількість і ціни'); });
        },
        addMat: function () { addFromList('mat'); },
        save: function () { return save().then(function () { toast('Кошторис збережено'); }); },
        vAdd: function () { varDlg(null); },
        vRow: function (el) { var i = Number(el.dataset.i); varDlg(vars[i], i); },
        vOpen: function (el) {
          var v = vars[Number(el.dataset.i)];
          items = JSON.parse(JSON.stringify(v.items)); dlg.close();
          return save().then(function () { toast('У кошторисі — варіант «' + v.name + '»'); draw(); });
        },
        vPut: function (el) { var v = vars[Number(el.dataset.i)]; v.items = JSON.parse(JSON.stringify(items)); dlg.close(); return saveVars('Варіант «' + v.name + '» оновлено'); },
        vDel: function (el) { var v = vars[Number(el.dataset.i)]; dlg.close(); confirmDlg('Прибрати варіант «' + v.name + '»?', 'Прибрати', function () { vars = vars.filter(function (x) { return x !== v; }); return saveVars('Варіант прибрано'); }); },
        send: function () {
          var multi = vars.length >= 2;
          if (!items.length && !multi) throw new Error('Кошторис порожній');
          return save().then(function () { return api('POST', 'jobs/' + id + '/share'); }).then(function (r) {
            var link = location.origin + '/api/app/public/rozpocet/' + r.public_token;
            var text = multi ? MSG.offer(lang(j.client), vars.length, link) : MSG.estimate(lang(j.client), sum('work') + sum('mat'), link);
            openDlg('<div class="in"><h2>' + (multi ? 'Пропозиція у ' + vars.length + ' варіантах' : 'Rozpočet клієнту') + '</h2><div class="bubble" translate="no">' + esc(text) + '</div>' +
              (j.client && j.client.phone ? smsLinks(j.client.phone, text) : '<div class="btns"><a class="btn" href="sms:?body=' + encodeURIComponent(text) + '">SMS</a><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(text) + '">WhatsApp</a></div>') +
              '<div class="btns"><button type="button" class="btn" data-act="copyText" data-text="' + esc(link) + '">' + icon('copy', 18) + 'Копіювати</button><a class="btn" target="_blank" rel="noopener" href="' + esc(link) + '">' + icon('doc', 18) + 'Відкрити PDF</a></div>' +
              '<button class="btn dark" data-close>Готово</button></div>');
          });
        }
      };
      window.onbeforeunload = function () { return dirty ? 'unsaved' : undefined; };
      draw();
      flushWarn();
    });
  }

  // ---------- záloha and dobropis on a job ----------
  var PAY_UA = { qr: 'QR', cash: 'готівкою', card: 'карткою', transfer: 'переказом' };
  function payMethodSelect(label, withQr) {
    return '<label class="f">' + label + '<select name="method">' + (withQr ? '<option value="qr">QR-оплата</option>' : '') +
      '<option value="transfer">Переказ на рахунок</option><option value="cash">Готівка</option><option value="card">Картка</option></select></label>';
  }
  function docLink(path) { return location.origin + '/api/app/public/' + path; }

  function moneyBlock(j) {
    var mo = j.money || {}, total = j.work_total + j.mat_total, open = j.status === 'new' || j.status === 'planned', html = '';
    if (j.deposit > 0) {
      var paidD = !!j.deposit_paid_at, cashOut = paidD && j.deposit_method === 'cash' && !j.deposit_cash_handed_at;
      html += '<section class="card' + (paidD ? ' ok' : '') + '"><div class="row-between" style="align-items:center"><span class="label" style="margin:0">Záloha ' + esc(j.deposit_no || '') + '</span><b style="font-size:18px">' + kc(j.deposit) + '</b></div>' +
        (paidD ? '<span class="small">✓ Оплачено ' + (PAY_UA[j.deposit_method] || '') + ' · ' + esc(j.deposit_paid_by_name || '—') + ' · ' + whenLocal(j.deposit_paid_at) + '</span>' +
            (cashOut ? '<span class="small" style="font-weight:700;color:var(--accent-ink)">Готівка в ' + esc(firstName(j.deposit_paid_by_name) || '—') + ' — ще не здана</span>' : '') +
            '<span class="small muted">У фінальній фактурі ця сума відніметься сама.</span>'
          : '<span class="small">Оплатити до ' + shortDate(j.deposit_due) + '. Клієнт отримує zálohovou fakturu з QR; після оплати сума відніметься у фінальній фактурі.</span>') +
        '<div class="btns">' + (paidD ? '<a class="btn sm" target="_blank" rel="noopener" href="' + esc(docLink('zaloha/' + j.public_token)) + '">' + icon('doc', 16) + 'Документ</a>' +
            (j.status === 'paid' ? '' : '<button type="button" class="btn sm" data-act="depUndo">' + icon('undo', 16) + 'Скасувати оплату</button>')
          : '<button type="button" class="btn" data-act="depSend">' + icon('send', 18) + 'Надіслати</button><button type="button" class="btn" data-act="depQr">QR</button>' +
            '<button type="button" class="btn dark" data-act="depPaid">Оплачено</button>') + '</div>' +
        (paidD ? '' : '<button type="button" class="btn sm" style="align-self:flex-start" data-act="depEdit">' + icon('edit', 16) + 'Змінити суму або скасувати</button>') + '</section>';
    } else if (open && total > 0) {
      html += '<section class="card"><div class="row-between" style="align-items:center;gap:12px"><span><b>Záloha (передоплата)</b><br><span class="small muted">На матеріал чи велику роботу: клієнт платить частину наперед за QR, у фінальній фактурі вона віднімається</span></span>' +
        '<button type="button" class="btn sm" data-act="depEdit">' + icon('plus', 16) + 'Виставити</button></div></section>';
    }
    if (money() && j.invoice_no) {
      var cr = j.credits || [];
      html += '<section class="card"><div class="row-between" style="align-items:center"><span class="label" style="margin:0">Dobropis до фактури</span>' +
        '<button type="button" class="btn sm" data-act="crAdd">' + icon('plus', 16) + 'Dobropis</button></div>' +
        (cr.length ? '<div class="list">' + cr.map(function (c) {
          return '<div class="li" style="padding:10px 4px 10px 12px;gap:4px"><span class="grow"><span class="t">' + esc(c.no) + ' <b class="nowrap">−' + kc(c.amount) + '</b></span><span class="s">' + esc(c.reason || '') + ' · ' + whenLocal(c.created_at) +
            (c.refund_at ? ' · повернуто ' + kc(c.refund_amount) + ' ' + (PAY_UA[c.refund_method] || '') : '') + '</span></span>' +
            '<a class="icon-btn" style="border:0;min-width:36px" target="_blank" rel="noopener" href="' + esc(docLink('dobropis/' + j.public_token + '/' + c.id)) + '" aria-label="Документ">' + icon('doc', 18) + '</a>' +
            '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="crSend" data-id="' + c.id + '" aria-label="Надіслати клієнту">' + icon('send', 18) + '</button>' +
            (c.refund_at ? '' : '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="crDel" data-id="' + c.id + '" aria-label="Анулювати">×</button>') + '</div>';
        }).join('') + '</div>' + '<span class="small muted">Фактура ' + kc(mo.total) + ' → після dobropisu ' + kc(mo.total - mo.credits) + '</span>'
          : '<span class="hint">Знижка після фактури, не зроблена частина роботи, повернений матеріал — оформіть dobropis: фактура зменшиться, а якщо клієнт уже заплатив, програма нагадає повернути різницю.</span>') +
        (mo.refund > 0 ? '<div class="banner warn">' + icon('alert', 22) + '<span class="grow"><b>Повернути клієнту ' + kc(mo.refund) + '</b><br><span class="small">Клієнт заплатив більше, ніж фактура після dobropisu</span></span></div>' +
          '<button type="button" class="btn dark" data-act="refund">' + icon('check', 18) + 'Я повернув ' + kc(mo.refund) + '</button>' : '') +
        (cr.some(function (c) { return c.refund_at; }) ? '<button type="button" class="btn sm" style="align-self:flex-start" data-act="refundUndo">' + icon('undo', 16) + 'Скасувати позначку повернення</button>' : '') +
        '</section>';
    }
    return html;
  }

  function moneyActs(j, reload) {
    var total = j.work_total + j.mat_total, c = j.client || {}, l = lang(c);
    function credit(id) { return (j.credits || []).find(function (x) { return x.id === Number(id); }); }
    function sendDeposit(x) { var link = docLink('zaloha/' + x.public_token); shareDlg('Záloha клієнту', MSG.deposit(l, x.deposit_no, x.deposit, x.deposit_due), link, link, c.phone); }
    function sendCredit(tok, x) { var link = docLink('dobropis/' + tok + '/' + x.id); shareDlg('Dobropis клієнту', MSG.credit(l, x.no, x.amount), link, link, c.phone); }
    return {
      depEdit: function () {
        var pick = total > 0 ? '<div class="chips">' + [30, 50].map(function (p) {
          var v = Math.round(total * p / 100);
          return '<button type="button" class="pill" data-act="depPct" data-v="' + v + '">' + p + ' % · ' + kc(v) + '</button>';
        }).join('') + '</div>' : '';
        openDlg('<form><h2>' + (j.deposit ? 'Záloha ' + esc(j.deposit_no || '') : 'Záloha (передоплата)') + '</h2>' + pick +
          '<div class="grid2">' + fld('Сума, Kč', 'amount', j.deposit || '', 'number', 'required inputmode="numeric" min="1"' + (total ? ' max="' + total + '"' : '')) +
          fld('Оплатити до', 'due', j.deposit_due || ymd(addDays(new Date(), 7)), 'date') + '</div>' +
          '<p class="hint" style="margin:0">Zálohová faktura — не податковий документ. Податковий документ — фінальна фактура після роботи, у якій záloha віднімається.' + (total ? ' Не більше за кошторис (' + kc(total) + ').' : '') + '</p>' +
          dlgButtons(j.deposit ? 'Зберегти' : 'Виставити', j.deposit ? '<button type="button" class="btn danger" data-act="depCancel">Скасувати zálohu</button>' : '') + '</form>', function (fd) {
          var a = Math.round(Number(fd.get('amount')));
          if (!(a > 0)) throw new Error('Вкажіть суму');
          return api('POST', 'jobs/' + j.id + '/deposit', { amount: a, due: fd.get('due') }).then(function (r) {
            return reload().then(function () { sendDeposit({ public_token: r.public_token, deposit_no: r.deposit_no, deposit: r.deposit, deposit_due: r.deposit_due }); return 'keep'; });
          });
        });
      },
      depPct: function (el) { dlg.querySelector('[name=amount]').value = el.dataset.v; },
      depCancel: function () {
        confirmDlg('Скасувати zálohu ' + (j.deposit_no || '') + ' на ' + kc(j.deposit) + '? Клієнт її ще не оплатив.', 'Скасувати zálohu', function () {
          return api('POST', 'jobs/' + j.id + '/deposit', { amount: 0 }).then(function () { toast('Zálohu скасовано'); reload(); });
        });
      },
      depSend: function () { sendDeposit(j); },
      depQr: function () {
        var s = ME.settings || {};
        if (!s.iban) throw new Error(money() ? 'Впишіть IBAN у Налаштуваннях — тоді буде QR' : 'Власник ще не вписав номер рахунку для QR-оплати');
        openDlg('<div class="in"><h2>Záloha ' + esc(j.deposit_no || '') + ' · ' + kc(j.deposit) + '</h2><div class="qr" role="img" aria-label="QR platba">' +
          qrSvg(spayd(s.iban, j.deposit, '9' + String(j.deposit_no || '').replace(/\D/g, ''), 'Zaloha ' + (j.deposit_no || ''))) + '</div>' +
          '<p style="margin:0;text-align:center;font-weight:700;color:var(--blue)">Клієнт сканує банківським додатком</p><button type="button" class="btn dark" data-close>Готово</button></div>');
      },
      depPaid: function () {
        openDlg('<form><h2>Záloha ' + esc(j.deposit_no || '') + ' оплачена</h2><b style="font-size:24px">' + kc(j.deposit) + '</b>' + payMethodSelect('Як заплатив клієнт', true) +
          '<p class="hint" style="margin:0">Готівка лишається у вас «на руках», доки власник не прийме її в «Каса».</p>' + dlgButtons('Оплачено') + '</form>', function (fd) {
          return api('POST', 'jobs/' + j.id + '/deposit/paid', { method: fd.get('method') }).then(function () { toast('Оплату zálohy записано'); reload(); });
        });
      },
      depUndo: function () {
        confirmDlg('Скасувати позначку оплати zálohy ' + (j.deposit_no || '') + '?', 'Скасувати', function () {
          return api('POST', 'jobs/' + j.id + '/deposit/paid', { undo: true }).then(function () { reload(); });
        });
      },
      crAdd: function () {
        var mo = j.money || {}, left = mo.total - mo.credits;
        openDlg('<form><h2>Dobropis до фактури ' + esc(j.invoice_no || '') + '</h2>' +
          fld('На скільки зменшити, Kč', 'amount', '', 'number', 'required inputmode="numeric" min="1" max="' + left + '"') +
          fld('Причина (буде в документі, краще чеською)', 'reason', '', 'text', 'required minlength="3" maxlength="300" placeholder="Sleva za zpoždění"') +
          '<p class="hint" style="margin:0">Фактура ' + kc(mo.total) + (mo.credits ? ', уже зменшена на ' + kc(mo.credits) : '') + '. Dobropis отримає свій номер і окреме посилання для клієнта; сама фактура не змінюється.</p>' +
          dlgButtons('Виставити') + '</form>', function (fd) {
          var a = Math.round(Number(fd.get('amount')));
          return api('POST', 'jobs/' + j.id + '/credits', { amount: a, reason: fd.get('reason') }).then(function (r) {
            toast('Dobropis ' + r.no + (r.refund ? ' · повернути клієнту ' + kc(r.refund) : ''));
            return reload().then(function () { sendCredit(r.public_token, { id: r.id, no: r.no, amount: a }); return 'keep'; });
          });
        });
      },
      crSend: function (el) { sendCredit(j.public_token, credit(el.dataset.id)); },
      crDel: function (el) {
        var x = credit(el.dataset.id);
        confirmDlg('Анулювати dobropis ' + x.no + ' на ' + kc(x.amount) + '? Він зникне з фактури клієнта.', 'Анулювати', function () {
          return api('DELETE', 'credits/' + x.id).then(function () { toast('Dobropis анульовано'); reload(); });
        });
      },
      refund: function () {
        openDlg('<form><h2>Повернули клієнту</h2><b style="font-size:24px">' + kc(j.money.refund) + '</b>' + payMethodSelect('Як повернули', false) + dlgButtons('Повернув') + '</form>', function (fd) {
          return api('POST', 'jobs/' + j.id + '/refund', { method: fd.get('method') }).then(function (r) { toast('Записано: повернуто ' + kc(r.amount)); reload(); });
        });
      },
      refundUndo: function () {
        confirmDlg('Скасувати позначку, що гроші повернуто клієнту?', 'Скасувати', function () {
          return api('POST', 'jobs/' + j.id + '/refund', { undo: true }).then(function () { reload(); });
        });
      }
    };
  }

  // What the client allowed for our website on this job (owner / partner)
  function webBlock(j) {
    if (!money() || !(j.showcase || []).length) return '';
    var ST = { new: 'чекає вашого рішення', published: 'на сайті', hidden: 'не показується' };
    return '<a class="banner" href="#/web">' + icon('star', 22, '#B7791F') + '<span class="grow"><b>Для сайту</b><br><span class="small">' + j.showcase.map(function (x) {
      return (x.kind === 'work' ? 'Фото роботи' : 'Відгук ' + stars(x.stars)) + ': ' + (x.consent_at ? ST[x.status] || x.status : 'без згоди клієнта');
    }).join(' · ') + '</span></span>' + icon('right', 18, '#5B6470') + '</a>';
  }
  function stars(n) { n = Math.max(0, Math.min(5, n || 0)); return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n); }

  // ---------- act / finish ----------
  function viewAkt(q, id) {
    return api('GET', 'jobs/' + id).then(function (j) {
      var total = j.work_total + j.mat_total;
      var finished = j.status === 'done' || j.status === 'paid';
      var warranty = (ME.settings && ME.settings.warranty) || '';
      var noteDefault = j.note || (warranty ? 'Záruka na práci ' + warranty + ' měsíců.' : '');
      var hasSign = j.photos.some(function (p) { return p.kind === 'sign'; });
      var link = j.public_token ? location.origin + '/api/app/public/akt/' + j.public_token : '';
      var pad;
      var step = !j.photos.some(function (p) { return p.kind === 'before' || p.kind === 'after'; }) ? 0 : !j.items.length ? 1 : finished ? 3 : 2;

      ACT = {
        delPhoto: function (el) { return api('DELETE', 'photos/' + el.dataset.id).then(function () { viewAkt(q, id); }); },
        clearSign: function () { pad.clear(); },
        finish: function (el) {
          if (!j.items.length) throw new Error('Спершу заповніть кошторис — що зроблено і скільки коштує');
          el.disabled = true;
          return api('PATCH', 'jobs/' + id, { note: $('#note').value }).then(function () {
            if (pad && pad.dirty) return pad.blob().then(function (b) { var fd = new FormData(); fd.append('kind', 'sign'); fd.append('file', b, 'sign.png'); return api('POST', 'jobs/' + id + '/photos', fd, true); });
          }).then(function () { return api('POST', 'jobs/' + id + '/finish'); }).then(function (r) {
            var url = location.origin + '/api/app/public/akt/' + r.public_token;
            toast('Готово! Рахунок № ' + r.invoice_no);
            viewAkt(q, id).then(function () { sendAct(url); });
          }).catch(function (err) { el.disabled = false; throw err; });
        },
        send: function () { sendAct(link); }
      };
      function sendAct(url) {
        var text = MSG.act(lang(j.client));
        var c = j.client || {};
        openDlg('<div class="in"><h2>Надіслати клієнту</h2><div class="bubble" translate="no">' + esc(text + ' ' + url) + '</div>' +
          (c.phone ? smsLinks(c.phone, text + ' ' + url) : '') +
          '<div class="btns"><button type="button" class="btn" data-act="copyText" data-text="' + esc(url) + '">' + icon('copy', 18) + 'Копіювати</button><a class="btn" target="_blank" rel="noopener" href="' + esc(url) + '">' + icon('doc', 18) + 'Відкрити</a></div>' +
          '<a class="btn primary big" href="#/job/' + id + '/pay" data-close>До оплати</a></div>');
      }

      var steps = ['Фото', 'Роботи', 'Підпис', 'Надіслати'].map(function (s, i) { return '<li class="' + (i < step ? 'done' : i === step ? 'cur' : '') + '">' + s + '</li>'; }).join('');
      var html = top(finished ? 'Акт і рахунок' : 'Завершення роботи', '#/job/' + id, [(j.client && j.client.name), j.invoice_no ? 'faktura ' + j.invoice_no : ''].filter(Boolean).join(' · ')) +
        '<ol class="steps" aria-label="Кроки">' + steps + '</ol>' +
        '<section class="section"><span class="label">Фото до</span>' + photoGrid(j.photos, 'before', j.id, true, true) + '</section>' +
        '<section class="section"><span class="label">Фото після</span>' + photoGrid(j.photos, 'after', j.id, true, true) + '</section>' +
        '<section class="list">' + (j.items.filter(function (i) { return i.qty > 0; }).map(function (i) {
          return '<div class="li">' + icon('check', 20, '#2F7D4F') + '<span class="grow"><span>' + esc(i.name) + '</span><span class="s">' + String(i.qty).replace('.', ',') + ' ' + esc(i.unit) + '</span></span><span class="muted">' + kc(i.price * i.qty) + '</span></div>';
        }).join('') || '<div class="li muted">Кошторис порожній</div>') +
        '<div class="li" style="background:#F7F8F5"><span class="grow"><b>Разом</b></span><b style="font-size:22px">' + kc(total) + '</b></div>' +
        '<a class="li" href="#/job/' + id + '/estimate" style="color:var(--blue);font-weight:700">' + icon('edit', 18) + 'Змінити кошторис</a></section>' +
        '<label class="f">Примітка в акті (бачить клієнт, краще чеською)<input id="note" value="' + esc(noteDefault) + '" placeholder="Záruka na práci 24 měsíců."></label>';
      if (!finished) {
        html += '<section class="section"><span class="label">Підпис клієнта</span><div class="sign-box" id="sign"><canvas></canvas><span class="hint">Підпишіть пальцем' + (hasSign ? ' (підпис уже є — можна замінити)' : '') + '</span><button type="button" class="btn sm" data-act="clearSign">Очистити</button></div></section>' +
          '<button type="button" class="btn primary big block" data-act="finish">' + icon('send', 20) + 'Завершити і надіслати клієнту</button>';
      } else {
        html += '<div class="grid2"><button type="button" class="btn big" data-act="send">' + icon('send', 20) + 'Надіслати ще раз</button><a class="btn big" target="_blank" rel="noopener" href="' + esc(link) + '">' + icon('doc', 20) + 'Відкрити</a></div>' +
          '<a class="btn primary big block" href="#/job/' + id + '/pay">' + (j.status === 'paid' ? 'Оплачено ✓' : 'До оплати') + '</a>';
      }
      app.innerHTML = page(html);
      if (!finished) pad = signaturePad($('#sign'));
    });
  }

  // ---------- payment ----------
  function spayd(iban, amount, vs, msg) {
    var ascii = String(msg || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .,-]/g, '').slice(0, 60);
    return 'SPD*1.0*ACC:' + iban + '*AM:' + Number(amount).toFixed(2) + '*CC:CZK' + (vs ? '*X-VS:' + String(vs).replace(/\D/g, '').slice(0, 10) : '') + (ascii ? '*MSG:' + ascii : '');
  }
  function qrSvg(text) {
    if (!window.qrcode) return '';
    var q = qrcode(0, 'M'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }
  var payMethod = 'qr', revTpl = 'web';

  function viewPay(q, id) {
    return api('GET', 'jobs/' + id).then(function (j) {
      var s = ME.settings || {}, total = j.work_total + j.mat_total, c = j.client || {};
      var paid = j.status === 'paid', mo = j.money || { due: total };
      // What the client pays now: the invoice minus a paid záloha and dobropisy
      var toPay = paid ? (j.paid_amount != null ? j.paid_amount : total) : mo.due;
      ACT = {
        m: function (el) { payMethod = el.dataset.v; viewPay(q, id); },
        rev: function (el) { revTpl = el.dataset.v; viewPay(q, id); },
        paid: function () { return api('POST', 'jobs/' + id + '/paid', { method: payMethod }).then(function () { toast('Оплату записано'); viewPay(q, id); }); },
        undo: function () { return api('POST', 'jobs/' + id + '/paid', { undo: true }).then(function () { viewPay(q, id); }); },
        asked: function () { return api('POST', 'jobs/' + id + '/review-asked').then(function () { toast('Записано: відгук попрошено'); viewPay(q, id); }); }
      };
      var body = '';
      if (paid) body = '';   // no QR once paid: a second payment by mistake is worse than an extra tap
      else if (payMethod === 'qr') {
        body = !(total > 0) ? '<div class="empty">Сума 0 Kč — спершу заповніть <a href="#/job/' + id + '/estimate">кошторис</a>, тоді зʼявиться QR.</div>'
          : !(toPay > 0) ? '<div class="empty">Фактуру вже покрито zálohou' + (mo.credits ? ' і dobropisem' : '') + ' — лишилось позначити оплату.</div>'
          : s.iban ? '<div class="qr" role="img" aria-label="QR платба">' + qrSvg(spayd(s.iban, toPay, j.invoice_no, 'Faktura ' + (j.invoice_no || j.id))) + '</div><p style="margin:0;text-align:center;font-weight:700;color:var(--blue)">Клієнт сканує банківським додатком</p>'
          : (money() ? '<div class="empty">Щоб показувати QR, впишіть номер рахунку (IBAN) у <a href="#/settings">Налаштуваннях</a>.</div>' : '<div class="empty">Власник ще не вписав номер рахунку для QR-оплати.</div>');
      } else if (payMethod === 'cash') body = '<p class="muted" style="text-align:center;margin:0">Готівка: отримайте гроші й позначте нижче.</p>';
      else if (payMethod === 'card') body = '<p class="muted" style="text-align:center;margin:0">Картка: оплата через ваш термінал. Після оплати позначте нижче.</p>';
      else body = '<p class="muted" style="text-align:center;margin:0">Переказ: клієнт платить за реквізитами з фактури (посилання в SMS).</p>';

      var html = top('Оплата', '#/job/' + id, (c.name || '') + (j.invoice_no ? ' · faktura ' + j.invoice_no : '')) +
        seg([['qr', 'QR'], ['cash', 'Готівка'], ['card', 'Картка'], ['transfer', 'Переказ']], payMethod, 'm') +
        '<section class="card" style="align-items:center;text-align:center"><span class="muted">' + (paid ? 'Оплачено' : 'До сплати') + '</span><span style="font-weight:800;font-size:40px">' + kc(toPay) + '</span>' +
        (mo.deposit || mo.credits ? '<span class="small muted">Фактура ' + kc(total) + (mo.credits ? ' − dobropis ' + kc(mo.credits) : '') + (mo.deposit ? ' − záloha ' + kc(mo.deposit) : '') + '</span>' : '') + body +
        (paid ? '<button type="button" class="btn block" style="background:var(--green-soft);color:var(--green-ink);border-color:var(--green)" data-act="undo">✓ Оплачено — скасувати позначку</button>'
          : '<button type="button" class="btn dark big block" data-act="paid">Позначити як оплачено</button>') +
        (paid ? '<span class="small muted">Оплату записав ' + esc(j.paid_by_name || '—') + ' · ' + whenLocal(j.paid_at) + ' · ' + (PAY_UA[j.paid_method] || '') + '</span>' : '') +
        (paid && j.paid_method === 'cash' ? '<span class="small" style="font-weight:700;color:' + (j.cash_handed_at ? 'var(--green-ink)' : 'var(--accent-ink)') + '">' +
          (j.cash_handed_at ? '✓ Готівка в касі' + (j.cash_handed_at !== j.paid_at ? ' (здано ' + whenLocal(j.cash_handed_at) + ')' : '')
            : j.paid_by === ME.user.id ? 'Готівка у вас — здайте власнику (Гроші → Каса)' : 'Готівка в ' + esc(firstName(j.paid_by_name)) + ' — ще не здана') + '</span>' : '') + '</section>';
      if (!paid && j.deposit > 0 && !j.deposit_paid_at) html += '<p class="hint">Záloha ' + esc(j.deposit_no || '') + ' не оплачена, тому у фактурі її не віднімаємо: клієнт платить усю суму.</p>';
      if (mo.refund > 0) html += '<a class="banner warn" href="#/job/' + id + '">' + icon('alert', 22) + '<span class="grow"><b>Повернути клієнту ' + kc(mo.refund) + '</b><br><span class="small">Після dobropisu клієнт заплатив більше — позначте повернення в заявці</span></span>' + icon('right', 18) + '</a>';
      if (paid) {
        // Google (more people see it) or our own website (a review and the photos of the work, with consent)
        var tpl = s.review_link ? revTpl : 'web';
        var t = tpl === 'google' ? MSG.review(lang(c), s.review_link) : MSG.web(lang(c), docLink('akt/' + j.public_token) + '#hodnoceni');
        html += '<section class="card alert"><div style="display:flex;gap:8px;align-items:center">' + icon('star', 22, '#B7791F') + '<b style="font-size:16px">Попросити відгук</b></div>' +
          (s.review_link ? seg([['web', 'Відгук і фото на наш сайт'], ['google', 'Відгук у Google']], tpl, 'rev') : '') +
          (j.review_asked_at ? '<span class="small" style="color:var(--green-ink);font-weight:700">✓ Відгук попрошено ' + whenLocal(j.review_asked_at) + '</span>' : '') +
          '<div class="bubble" translate="no">' + esc(t) + '</div>' + (c.phone ? smsLinks(c.phone, t) : '') +
          '<span class="hint">' + (tpl === 'web' ? 'Клієнт пише відгук і дозволяє показати фото на сторінці свого акту. На сайт усе йде лише після вашої перевірки (Ще → На сайті).' : 'Відгуки в Google бачать усі, хто шукає сантехніка поруч.') + '</span>' +
          (j.review_asked_at ? '' : '<button type="button" class="btn" data-act="asked">' + icon('check', 18) + 'Я попросив</button>') + '</section>';
        if (!s.review_link && money()) html += '<p class="hint">Додайте посилання на відгуки Google у <a href="#/settings">Налаштуваннях</a> — тоді тут можна буде попросити й відгук у Google.</p>';
        html += '<a class="btn big block" href="#/">На головну</a>';
      }
      app.innerHTML = page(html);
    });
  }

  // ---------- clients ----------
  // IČO: 8 digits, the last one a check digit (the same check as shared/firm-id.js); '' when it is not a valid IČO
  function icoOk(v) {
    var d = String(v || '').replace(/\s+/g, '');
    if (!/^\d{1,8}$/.test(d)) return '';
    while (d.length < 8) d = '0' + d;
    var sum = 0;
    for (var i = 0; i < 7; i++) sum += Number(d[i]) * (8 - i);
    return (11 - sum % 11) % 10 === Number(d[7]) ? d : '';
  }
  // The client form: a person, or a firm found in ARES by its IČO (name, seat and DIČ for the invoice)
  function clientForm(title, c, more) {
    c = c || {};
    return '<form><h2>' + esc(title) + '</h2>' + fld('Імʼя або назва фірми', 'name', c.name || '', 'text', 'required') + fld('Телефон', 'phone', c.phone || '', 'tel', 'placeholder="+420"') +
      fld('E-mail', 'email', c.email || '', 'email') + fld('Адреса', 'address', c.address || '') +
      '<div class="ares"><span class="label">Фірма — для фактури</span><div class="grid2">' + fld('IČO', 'ico', c.ico || '', 'text', 'inputmode="numeric" autocomplete="off" maxlength="10" placeholder="12345678"') +
      fld('DIČ', 'dic', c.dic || '', 'text', 'autocomplete="off" maxlength="14" placeholder="CZ12345678"') + '</div>' +
      '<button type="button" class="btn sm" data-act="ares">' + icon('search', 16) + 'Знайти фірму за IČO</button><p class="hint" data-ares-msg hidden></p></div>' +
      fld('Нотатка (поверх, код домофону…)', 'note', c.note || '', 'textarea') + (more || '') + dlgButtons() + '</form>';
  }
  // «Знайти фірму за IČO»: name, seat and DIČ from ARES; a different name or address typed before goes to the note
  function aresFill(btn) {
    var f = btn.form, msg = f.querySelector('[data-ares-msg]');
    var ico = icoOk(f.ico.value);
    var say = function (text, bad) { msg.hidden = false; msg.textContent = text; msg.style.color = bad ? '#B42318' : ''; };
    if (!ico) { say(f.ico.value.trim() ? 'IČO має 8 цифр, і остання з них контрольна — перевірте, чи немає помилки' : 'Впишіть IČO фірми', true); f.ico.focus(); return; }
    btn.disabled = true;
    say('Шукаю в ARES…');
    return api('GET', 'ares?ico=' + ico).then(function (d) {
      var keep = [];
      if (f.name.value.trim() && f.name.value.trim() !== d.name) keep.push(f.name.value.trim());
      if (d.address && f.address.value.trim() && f.address.value.trim() !== d.address) keep.push(f.address.value.trim());
      if (keep.length) f.note.value = (f.note.value.trim() ? f.note.value.trim() + '\n' : '') + keep.join(' · ');
      f.ico.value = d.ico; f.name.value = d.name;
      if (d.address) f.address.value = d.address;
      f.dic.value = d.dic || '';
      say(d.closed ? 'Увага: за ARES фірма не діє з ' + shortDate(d.closed) + '.' : d.name + ' · ' + (d.vat ? 'платник DPH' : 'не платник DPH') + (keep.length ? ' · те, що було вписано раніше, — у нотатці' : ''), !!d.closed);
    }).catch(function (err) { say(err.message, true); }).then(function () { btn.disabled = false; });
  }

  function viewClients(q) {
    var term = q.get('q') || '';
    return api('GET', 'clients?q=' + encodeURIComponent(term)).then(function (list) {
      ACT = {
        open: function (el) { go(el.dataset.h); },
        ares: aresFill,
        add: function () {
          openDlg(clientForm('Новий клієнт'), function (fd) {
            var b = {}; fd.forEach(function (v, k) { b[k] = v; });
            return api('POST', 'clients', b).then(function (r) { location.hash = '#/klient/' + r.id; });
          });
        }
      };
      app.innerHTML = page('<header class="top"><h1 class="grow">Клієнти</h1><button type="button" class="btn primary" data-act="add">' + icon('plus', 18) + 'Новий</button></header>' +
        '<form id="sf" class="search" role="search"><input type="search" name="q" value="' + esc(term) + '" placeholder="Імʼя, телефон або адреса" aria-label="Пошук клієнта"></form>' +
        (list.length ? '<div class="list m-only">' + list.map(function (c) {
          return '<a class="li" href="#/klient/' + c.id + '"><span class="grow"><span class="t">' + esc(c.name) + '</span><span class="s">' + esc([c.phone, c.address].filter(Boolean).join(' · ')) + '</span></span><span class="chip">' + c.jobs_count + '</span>' + icon('right', 18, '#5B6470') + '</a>';
        }).join('') + '</div>' +
          // Computer: a table (the whole row opens the client; the name stays a real link for the keyboard)
          '<table class="tbl rows d-only"><thead><tr><th>Клієнт</th><th>Телефон</th><th>Адреса</th><th style="text-align:right">Викликів</th></tr></thead><tbody>' + list.map(function (c) {
            return '<tr data-act="open" data-h="#/klient/' + c.id + '"><td><a href="#/klient/' + c.id + '">' + esc(c.name) + '</a></td><td class="nowrap">' + esc(c.phone || '') + '</td><td class="muted">' + esc(c.address || '') + '</td><td style="text-align:right"><span class="chip">' + c.jobs_count + '</span></td></tr>';
          }).join('') + '</tbody></table>' : '<div class="empty">' + (term ? 'Нікого не знайдено' : 'Клієнти зʼявляться самі з заявок на сайті') + '</div>'), 'wide');
      var f = $('#sf'), t;
      f.q.oninput = function () { clearTimeout(t); t = setTimeout(function () { history.replaceState(null, '', '#/klienty?q=' + encodeURIComponent(f.q.value)); viewClients(new URLSearchParams('q=' + encodeURIComponent(f.q.value))).then(function () { var i = $('#sf').q; i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 350); };
      f.onsubmit = function (e) { e.preventDefault(); };
    });
  }

  function viewClient(q, id) {
    return Promise.all([api('GET', 'clients/' + id), api('GET', 'calcs?client=' + id).catch(function () { return []; })]).then(function (r) {
      var c = r[0], calcs = r[1] || [];
      var today = ymd(new Date());
      ACT = {
        ares: aresFill,
        edit: function () {
          openDlg(clientForm('Клієнт', c,
            '<label class="f">Мова SMS<select name="lang">' + [['cz', 'Чеська'], ['ua', 'Українська'], ['en', 'Англійська']].map(function (x) { return '<option value="' + x[0] + '"' + (c.lang === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>'), function (fd) {
            var b = {}; fd.forEach(function (v, k) { b[k] = v; });
            return api('PATCH', 'clients/' + id, b).then(function () { viewClient(q, id); });
          });
        },
        addEq: function () {
          openDlg('<form><h2>Що стоїть у клієнта</h2>' + fld('Обладнання', 'name', '', 'text', 'required placeholder="Бойлер 80 л"') +
            '<div class="grid2">' + fld('Встановлено', 'installed_at', today, 'date') + fld('Гарантія до', 'warranty_until', '', 'date') + '</div>' +
            fld('Нагадувати про сервіс кожні … місяців', 'service_every_months', '', 'number', 'inputmode="numeric" placeholder="порожньо — не нагадувати"') + dlgButtons() + '</form>', function (fd) {
            var b = {}; fd.forEach(function (v, k) { b[k] = v; });
            return api('POST', 'clients/' + id + '/equipment', b).then(function () { viewClient(q, id); });
          });
        },
        delEq: function (el) { confirmDlg('Прибрати це обладнання?', 'Прибрати', function () { return api('DELETE', 'equipment/' + el.dataset.id).then(function () { viewClient(q, id); }); }); }
      };
      var initials = c.name.split(/\s+/).map(function (w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
      var html = '<a class="icon-btn" href="#/klienty" aria-label="Назад">' + icon('back', 20) + '</a>' +
        '<section style="display:flex;align-items:center;gap:14px"><div style="width:60px;height:60px;border-radius:18px;background:var(--blue-soft);color:var(--blue);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:22px;flex:none">' + esc(initials) + '</div>' +
        '<div class="grow" style="flex:1"><h1 style="font-size:24px">' + esc(c.name) + '</h1><span class="muted">Викликів: ' + c.jobs.length + '</span></div><button type="button" class="icon-btn" data-act="edit" aria-label="Змінити">' + icon('edit', 20) + '</button></section>' +
        '<section class="list">' +
        (c.phone ? '<a class="li" href="tel:+' + phoneIntl(c.phone) + '">' + icon('phone', 20, '#5B6470') + '<span class="grow">' + esc(c.phone) + '</span></a>' : '') +
        (c.address ? '<a class="li" target="_blank" rel="noopener" href="' + mapsUrl(c.address) + '">' + icon('pin', 20, '#5B6470') + '<span class="grow"><span>' + esc(c.address) + '</span>' + (c.note ? '<span class="s">' + esc(c.note) + '</span>' : '') + '</span></a>' : '') +
        (c.email ? '<a class="li" href="mailto:' + esc(c.email) + '">' + icon('send', 20, '#5B6470') + '<span class="grow">' + esc(c.email) + '</span></a>' : '') +
        (c.ico || c.dic ? '<div class="li">' + icon('doc', 20, '#5B6470') + '<span class="grow">' + esc([c.ico ? 'IČO ' + c.ico : '', c.dic ? 'DIČ ' + c.dic : ''].filter(Boolean).join(' · ')) + '</span></div>' : '') +
        (!c.phone && !c.address && !c.email ? '<div class="li muted">Контакти не вказані</div>' : '') + '</section>' +
        '<div class="grid3">' + (c.phone ? '<a class="btn" href="tel:+' + phoneIntl(c.phone) + '">Дзвінок</a>' : '<span></span>') +
        (c.address ? '<a class="btn" target="_blank" rel="noopener" href="' + mapsUrl(c.address) + '">Маршрут</a>' : '<span></span>') +
        '<a class="btn primary" href="#/job/new?client=' + c.id + '">Виклик</a></div>' +
        '<section class="section"><div class="row-between"><span class="label">Що в нього стоїть</span><button type="button" class="btn sm" data-act="addEq">' + icon('plus', 16) + 'Додати</button></div>' +
        (c.equipment.length ? '<div class="grid2">' + c.equipment.map(function (e) {
          var wOk = e.warranty_until && e.warranty_until >= today;
          return '<div class="card" style="gap:4px;padding:12px 14px"><div class="row-between"><b style="font-size:14px">' + esc(e.name) + '</b><button type="button" class="price-btn" data-act="delEq" data-id="' + e.id + '" aria-label="Прибрати">×</button></div>' +
            (e.warranty_until ? '<span class="small" style="font-weight:700;color:' + (wOk ? 'var(--green)' : 'var(--muted)') + '">Гарантія до ' + shortDate(e.warranty_until) + '</span>' : '') +
            (e.next_service ? '<span class="small" style="color:var(--blue);font-weight:700">Сервіс: ' + shortDate(e.next_service) + '</span>' : '') + '</div>';
        }).join('') + '</div>' : '<div class="hint">Додайте бойлер, котел, фільтр — програма нагадає про гарантію і сервіс.</div>') + '</section>' +
        '<section class="section"><span class="label">Історія</span>' + (c.jobs.length ? '<div class="list">' + c.jobs.map(function (j) {
          return '<a class="li" href="#/job/' + j.id + '"><span class="grow"><span class="t">' + esc(j.title || 'Виклик') + '</span><span class="s">' + shortDate(j.start_at || j.created_at) + '</span></span>' + (money() && j.total ? '<b>' + kc(j.total) + '</b>' : '') + chip(j.status) + '</a>';
        }).join('') + '</div>' : '<div class="empty">Ще не було викликів</div>') + '</section>' +
        (calcs.length ? '<section class="section"><span class="label">Розрахунки</span>' + calcList(calcs) + '</section>' : '');
      app.innerHTML = page(html);
    });
  }

  // ---------- stock ----------
  var stockPlace = 'car', stockTerm = '';
  function viewSklad() {
    return api('GET', 'stock').then(function (all) {
      function editDlg(s) {
        s = s || { name: '', unit: 'шт', qty: 0, min_qty: 0, place: stockPlace, price: 0 };
        openDlg('<form><h2>' + (s.id ? 'Позиція' : 'Нова позиція') + '</h2>' + fld('Назва', 'name', s.name, 'text', 'required') + fld('Чеською (для фактури)', 'name_cz', s.name_cz || '') +
          '<div class="grid2">' + fld('Скільки є', 'qty', s.qty, 'number', 'step="any" inputmode="decimal"') + fld('Одиниця', 'unit', s.unit) + '</div>' +
          '<div class="grid2">' + fld('Мінімум (нагадати)', 'min_qty', s.min_qty, 'number', 'step="any" inputmode="decimal"') + fld('Ціна для клієнта, Kč', 'price', s.price, 'number', 'inputmode="numeric"') + '</div>' +
          '<label class="f">Де лежить<select name="place"><option value="car"' + (s.place === 'car' ? ' selected' : '') + '>У машині</option><option value="store"' + (s.place === 'store' ? ' selected' : '') + '>На складі</option></select></label>' +
          dlgButtons('Зберегти', s.id ? '<button type="button" class="btn danger" data-act="delStock" data-id="' + s.id + '">Видалити</button>' : '') + '</form>', function (fd) {
          var b = {}; fd.forEach(function (v, k) { b[k] = v; });
          return (s.id ? api('PATCH', 'stock/' + s.id, b) : api('POST', 'stock', b)).then(function () { viewSklad(); });
        });
      }
      ACT = {
        place: function (el) { stockPlace = el.dataset.v; viewSklad(); },
        add: function () { editDlg(); },
        edit: function (el) { editDlg(all.find(function (s) { return s.id === Number(el.dataset.id); })); },
        delStock: function (el) { return api('DELETE', 'stock/' + el.dataset.id).then(function () { dlg.close(); viewSklad(); }); },
        d: function (el) { return api('PATCH', 'stock/' + el.dataset.id, { delta: Number(el.dataset.v) }).then(function () { viewSklad(); }); },
        shop: function () {
          var low = all.filter(function (s) { return s.qty <= s.min_qty; });
          shareDlg('Список покупок', 'Купити:\n' + low.map(function (s) { return '• ' + s.name + ' — ' + Math.max(1, Math.ceil(s.min_qty * 2 - s.qty)) + ' ' + s.unit; }).join('\n'));
        }
      };
      var low = all.filter(function (s) { return s.qty <= s.min_qty && s.min_qty > 0; });
      var list = all.filter(function (s) { return s.place === stockPlace && s.name.toLowerCase().indexOf(stockTerm.toLowerCase()) >= 0; });
      var html = '<header class="top"><h1 class="grow">Склад</h1><button type="button" class="btn primary" data-act="add">' + icon('plus', 18) + 'Додати</button></header>' +
        '<div class="toolbar"><input type="search" id="st" value="' + esc(stockTerm) + '" placeholder="Пошук: змішувач, фітинг…" aria-label="Пошук матеріалу">' +
        seg([['car', 'У машині'], ['store', 'На складі']], stockPlace, 'place') + '</div>';
      if (low.length) {
        html += '<section class="card" style="background:var(--accent-soft);border-color:#F4B48A;color:#7C2D12"><b style="display:flex;gap:8px;align-items:center">' + icon('alert', 20) + 'Закінчується — ' + low.length + '</b>' +
          '<span class="small">' + esc(low.map(function (s) { return s.name; }).join(', ')) + '</span><button type="button" class="btn sm dark" style="align-self:flex-start" data-act="shop">Список покупок</button></section>';
      }
      html += list.length ? '<div class="list cols">' + list.map(function (s) {
        var max = Math.max(s.min_qty * 2, s.qty, 1), isLow = s.qty <= s.min_qty && s.min_qty > 0;
        return '<div class="li"><button type="button" class="grow" style="border:0;background:none;text-align:left;padding:0;gap:6px" data-act="edit" data-id="' + s.id + '"><span class="row-between"><span class="t">' + esc(s.name) + '</span><b style="color:' + (isLow ? '#B42318' : 'var(--ink)') + '">' + String(s.qty).replace('.', ',') + ' ' + esc(s.unit) + '</b></span>' +
          '<span class="meter"><span class="' + (isLow ? 'low' : '') + '" style="width:' + Math.round(Math.min(1, s.qty / max) * 100) + '%"></span></span></button>' +
          '<span class="qty"><button type="button" aria-label="Мінус один" data-act="d" data-v="-1" data-id="' + s.id + '">−</button><button type="button" aria-label="Плюс один" data-act="d" data-v="1" data-id="' + s.id + '">+</button></span></div>';
      }).join('') + '</div>' : '<div class="empty">' + (all.length ? 'Нічого не знайдено' : 'Додайте, що возите в машині й тримаєте на складі. Матеріали з кошторису списуються самі, коли завершуєте роботу.') + '</div>';
      app.innerHTML = page(html, 'wide');
      var st = $('#st'), t;
      st.oninput = function () { clearTimeout(t); t = setTimeout(function () { stockTerm = st.value; viewSklad().then(function () { var i = $('#st'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
    });
  }

  // ---------- our website: photos of works and reviews, only with the client's consent ----------
  var SC_ST = { new: ['new', 'чекає'], published: ['done', 'на сайті'], hidden: ['', 'приховано'] };
  function viewWeb() {
    if (!money()) { app.innerHTML = page(top('На сайті', '#/more') + '<div class="empty">Публікувати на сайті може лише власник або партнер.</div>'); return Promise.resolve(); }
    return api('GET', 'showcase').then(function (list) {
      function byId(id) { return list.find(function (x) { return x.id === Number(id); }); }
      function save(x, b, msg) { return api('PATCH', 'showcase/' + x.id, b).then(function () { toast(msg); viewWeb(); }); }
      function grid(x, k, kind, optional) {
        var ph = (x.photos || []).filter(function (p) { return p.kind === kind && p.content_type === 'image/jpeg'; });
        return '<span class="label">' + (kind === 'before' ? 'Фото до (необовʼязково)' : 'Фото після') + '</span><input type="hidden" name="' + k + '" value="' + (x[k] || '') + '"><div class="pick-photos">' +
          (optional ? '<button type="button" class="pick-none' + (!x[k] ? ' on' : '') + '" data-act="pick" data-k="' + k + '" data-v="">без фото</button>' : '') +
          ph.map(function (p) { return '<button type="button" class="' + (x[k] === p.id ? 'on' : '') + '" data-act="pick" data-k="' + k + '" data-v="' + p.id + '" aria-label="Вибрати фото"><img src="/api/app/photos/' + p.id + '" alt="" loading="lazy"></button>'; }).join('') +
          (ph.length ? '' : '<span class="small muted">Немає фото — додайте їх в акті заявки</span>') + '</div>';
      }
      function workDlg(x) {
        openDlg('<form><h2>Фото роботи на сайт</h2><span class="small muted">' + esc([x.client_name, x.job_title].filter(Boolean).join(' · ')) + '</span>' +
          fld('Назва чеською (обовʼязково)', 'title_cz', x.title_cz || '', 'text', 'required maxlength="80" placeholder="Výměna baterie v koupelně"') +
          '<div class="grid2">' + fld('Українською', 'title_ua', x.title_ua || '', 'text', 'maxlength="80"') + fld('Англійською', 'title_en', x.title_en || '', 'text', 'maxlength="80"') + '</div>' +
          fld('Район (без вулиці)', 'area', x.area || '', 'text', 'maxlength="40" placeholder="Praha 5"') +
          grid(x, 'photo_after', 'after', false) + grid(x, 'photo_before', 'before', true) +
          '<p class="hint" style="margin:0">На сайті — лише назва, район і фото. Дані з камери (GPS, дату, модель телефону) програма прибирає сама. Перевірте, щоб на фото не було облич, документів чи номера будинку.</p>' +
          dlgButtons(x.status === 'published' ? 'Зберегти' : 'Опублікувати') + '</form>', function (fd) {
          var b = { title_cz: fd.get('title_cz'), title_ua: fd.get('title_ua'), title_en: fd.get('title_en'), area: fd.get('area'),
            photo_after: Number(fd.get('photo_after')) || null, photo_before: Number(fd.get('photo_before')) || null, status: 'published' };
          if (!b.photo_after) throw new Error('Виберіть фото «після»');
          return save(x, b, x.status === 'published' ? 'Збережено' : 'Опубліковано на сайті');
        });
      }
      function reviewDlg(x) {
        openDlg('<form><h2>Відгук на сайт</h2><b class="stars" aria-label="' + x.stars + ' з 5">' + stars(x.stars) + '</b><div class="bubble" translate="no">' + esc(x.text || '') + '</div>' +
          '<div class="grid2">' + fld('Підпис', 'name', x.name || '', 'text', 'required maxlength="40" placeholder="Jana N."') + fld('Район', 'area', x.area || '', 'text', 'maxlength="40" placeholder="Praha 5"') + '</div>' +
          '<p class="hint" style="margin:0">Текст іде на сайт так, як його написав клієнт: відгуки не можна правити чи показувати лише хороші. Не публікуйте тільки текст з особистими даними чи образами.</p>' +
          dlgButtons(x.status === 'published' ? 'Зберегти' : 'Опублікувати') + '</form>', function (fd) {
          return save(x, { name: fd.get('name'), area: fd.get('area'), status: 'published' }, x.status === 'published' ? 'Збережено' : 'Відгук на сайті');
        });
      }
      ACT = {
        pub: function (el) { var x = byId(el.dataset.id); if (x.kind === 'work') workDlg(x); else reviewDlg(x); },
        hide: function (el) { return save(byId(el.dataset.id), { status: 'hidden' }, 'На сайті не показується'); },
        pick: function (el) {
          dlg.querySelectorAll('[data-act=pick][data-k="' + el.dataset.k + '"]').forEach(function (b) { b.classList.toggle('on', b === el); });
          dlg.querySelector('[name=' + el.dataset.k + ']').value = el.dataset.v;
        }
      };
      function card(x) {
        var st = x.consent_at ? SC_ST[x.status] || ['', x.status] : ['', 'без згоди'];
        var body = x.kind === 'work'
          ? (x.title_cz ? '<b>' + esc(x.title_cz) + '</b>' : '<span class="small muted">Ще без назви</span>') + (x.area ? '<span class="small muted">' + esc(x.area) + '</span>' : '') +
            '<div class="photos">' + [x.photo_before, x.photo_after].filter(Boolean).map(function (id) {
              return '<div class="photo"><img src="/api/app/photos/' + id + '" alt="Фото" loading="lazy" data-act="photo" data-src="/api/app/photos/' + id + '"></div>';
            }).join('') + '</div>'
          : '<div class="bubble" translate="no">' + esc(x.text || '') + '</div><span class="small">— ' + esc(x.name || 'без підпису') + (x.area ? ', ' + esc(x.area) : '') + '</span>';
        var acts = !x.consent_at ? ''
          : x.status === 'published' ? '<button type="button" class="btn sm" data-act="pub" data-id="' + x.id + '">' + icon('edit', 16) + 'Змінити</button><button type="button" class="btn sm" data-act="hide" data-id="' + x.id + '">Прибрати з сайту</button>'
            : '<button type="button" class="btn dark" data-act="pub" data-id="' + x.id + '">Опублікувати…</button>' + (x.status === 'new' ? '<button type="button" class="btn" data-act="hide" data-id="' + x.id + '">Не публікувати</button>' : '');
        return '<section class="card"><div class="row-between" style="align-items:center"><b>' + (x.kind === 'work' ? 'Фото роботи' : 'Відгук <span class="stars">' + stars(x.stars) + '</span>') + '</b>' +
          '<span class="chip ' + st[0] + '">' + st[1] + '</span></div>' +
          '<a class="small" href="#/job/' + x.job_id + '">' + esc([x.client_name, x.job_title].filter(Boolean).join(' · ') || 'Заявка №' + x.job_id) + '</a>' + body +
          (acts ? '<div class="btns">' + acts + '</div>' : '') + '</section>';
      }
      var groups = [
        ['Чекають рішення', list.filter(function (x) { return x.consent_at && x.status === 'new'; })],
        ['На сайті', list.filter(function (x) { return x.consent_at && x.status === 'published'; })],
        ['Не показуються', list.filter(function (x) { return x.consent_at && x.status === 'hidden'; })],
        ['Без згоди на публікацію (лише для вас)', list.filter(function (x) { return !x.consent_at; })]
      ];
      var html = top('На сайті', '#/more', 'Фото робіт і відгуки — лише з дозволу клієнта', '<a class="btn sm" target="_blank" rel="noopener" href="/#realizace">' + icon('link', 16) + 'Сайт</a>');
      html += list.length ? groups.filter(function (g) { return g[1].length; }).map(function (g) {
        return '<section class="section"><span class="label">' + g[0] + ' <span class="chip">' + g[1].length + '</span></span>' + g[1].map(card).join('') + '</section>';
      }).join('') : '<div class="empty">Тут поки порожньо. Після оплати надішліть клієнту SMS «Відгук і фото на наш сайт» (екран «Оплата»): на сторінці свого акту він напише відгук і дозволить показати фото роботи.</div>';
      html += '<p class="hint">Згоду клієнт дає на сторінці свого акту й може її відкликати — тоді запис зникне з сайту одразу. Адреса на сайт не потрапляє, лише район. Відгук без згоди на публікацію бачите тільки ви.</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- more ----------
  function viewMore() {
    ACT = {};
    var items = [['#/vypocet', 'calc', 'Розрахунок: вода, каналізація, опалення'], ['#/karta', 'pin', 'Карта: хто куди їде'], ['#/servis', 'bell', 'Сервіс і відгуки']];
    if (money()) items.push(['#/zvit', 'chart', 'Гроші: звіт, каса, борги, витрати, зарплата'], ['#/web', 'star', 'На сайті: фото робіт і відгуки'], ['#/zhurnal', 'clock', 'Журнал змін'], ['#/koshyk', 'trash', 'Кошик']);
    else items.push(['#/kasa', 'wallet', 'Моя каса й заробіток']);
    items.push(['#/dovidnyk', 'book', 'Довідник'], ['#/katalog', 'calc', 'Прайс (роботи й матеріали)'], ['#/komanda', 'users', 'Команда, вихідні й відпустки'], ['#/settings', 'gear', 'Налаштування']);
    app.innerHTML = page('<h1>Ще</h1><div class="list">' + items.map(function (x) {
      return '<a class="li" href="' + x[0] + '">' + icon(x[1], 22, '#1D5FA8') + '<span class="grow t">' + x[2] + '</span>' + icon('right', 18, '#5B6470') + '</a>';
    }).join('') + '</div>');
    return Promise.resolve();
  }

  // ---------- map / who goes where ----------
  var mapDate = ymd(new Date()), mapWho = 'all';
  function viewKarta() {
    var next = ymd(addDays(parseYmd(mapDate), 1));
    return api('GET', 'jobs?from=' + mapDate + '&to=' + next).then(function (jobs) {
      jobs = jobs.filter(function (j) { return j.status !== 'cancel'; });
      var canAssign = money();
      ACT = {
        day: function (el) { mapDate = ymd(addDays(parseYmd(mapDate), Number(el.dataset.v))); viewKarta(); },
        who: function (el) { mapWho = el.dataset.v; viewKarta(); },
        swap: function (el) {
          var j = jobs.find(function (x) { return x.id === Number(el.dataset.id); });
          var ids = ME.team.map(function (u) { return u.id; });
          var nextId = canAssign ? ids[(ids.indexOf(j.worker_id) + 1) % ids.length] : ME.user.id;
          return api('PATCH', 'jobs/' + j.id, { worker_id: nextId }).then(function () { toast('Передано: ' + worker(nextId).name); viewKarta(); });
        }
      };
      var shown = jobs.filter(function (j) { return mapWho === 'all' || String(j.worker_id || 'none') === mapWho; });
      var addrs = shown.map(function (j) { return j.address; }).filter(Boolean);
      var route = addrs.length ? routeUrl(addrs) : '';
      var who = [['all', 'Всі']].concat(ME.team.map(function (u) { return [u.id, u.name.split(' ')[0]]; }));
      if (jobs.some(function (j) { return !j.worker_id; })) who.push(['none', 'Без майстра']);
      var html = top('Хто куди їде', '#/more', dayLabel(mapDate)) +
        '<div class="row-between"><button type="button" class="icon-btn" data-act="day" data-v="-1" aria-label="Попередній день">' + icon('back', 20) + '</button><b>' + shortDate(mapDate) + '</b><button type="button" class="icon-btn" data-act="day" data-v="1" aria-label="Наступний день">' + icon('right', 20) + '</button></div>' +
        seg(who, mapWho, 'who') +
        (shown.length ? '<div class="list">' + shown.map(function (j, i) {
          var w = j.worker_id && worker(j.worker_id);
          return '<div class="li"><span style="width:30px;height:30px;flex:none;border-radius:50%;background:' + (w ? w.color : '#9AA1A9') + ';color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">' + (i + 1) + '</span>' +
            '<a class="grow" href="#/job/' + j.id + '" style="color:inherit;text-decoration:none"><span class="t">' + timeOf(j.start_at) + ' · ' + esc(j.title || '') + '</span><span class="s">' + esc(j.address || '—') + ' · ' + esc(w ? w.name : 'без майстра') + '</span>' +
              (j.arrived_at ? '<span class="s" style="color:var(--green-ink);font-weight:700">На місці з ' + hhmm(j.arrived_at) + '</span>' : j.onway_at ? '<span class="s" style="color:var(--blue);font-weight:700">Їде' + (j.eta ? ', буде о ' + esc(j.eta) : '') + '</span>' : '') + '</a>' +
            '<a class="icon-btn" target="_blank" rel="noopener" href="' + mapsUrl(j.address) + '" aria-label="Маршрут">' + icon('pin', 18) + '</a>' +
            (canAssign || !j.worker_id ? '<button type="button" class="icon-btn" data-act="swap" data-id="' + j.id + '" aria-label="' + (canAssign ? 'Передати іншому' : 'Взяти собі') + '">' + icon('swap', 18) + '</button>' : '') + '</div>';
        }).join('') + '</div>' : '<div class="empty">Викликів на цей день немає</div>') +
        (route ? '<a class="btn primary big block" target="_blank" rel="noopener" href="' + route + '">' + icon('pin', 20) + 'Маршрут на весь день (Google Maps)</a>' : '') +
        '<p class="hint">' + (canAssign ? 'Кнопка ⇄ передає виклик наступному в команді — він отримає сповіщення.' : 'Кнопкою ⇄ можна взяти виклик без майстра собі.') + '</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- service reminders ----------
  function viewServis() {
    return Promise.all([api('GET', 'reminders'), api('GET', 'reviews')]).then(function (r) {
      var list = r[0], reviews = r[1], today = ymd(new Date()), link = (ME.settings || {}).review_link;
      ACT = {
        done: function (el) { if (dlg.open) dlg.close(); return api('POST', 'equipment/' + el.dataset.id + '/reminded').then(function (x) { toast(x.next_service ? 'Наступне нагадування: ' + shortDate(x.next_service) : 'Готово'); viewServis(); }); },
        sms: function (el) {
          var e = list.find(function (x) { return x.id === Number(el.dataset.id); });
          var t = MSG.service(e.client_lang || 'cz', e.name);
          openDlg('<div class="in"><h2>' + esc(e.client_name) + '</h2><div class="bubble" translate="no">' + esc(t) + '</div>' + smsLinks(e.client_phone, t) +
            '<div class="btns"><a class="btn" href="' + jobFrom(e) + '" data-close>' + icon('plus', 18) + 'Заявка</a><button type="button" class="btn dark" data-act="done" data-id="' + e.id + '">Позначити: нагадав</button></div></div>');
        },
        review: function (el) {
          var j = reviews.find(function (x) { return x.id === Number(el.dataset.id); });
          var t = MSG.review(j.client_lang || 'cz', link);
          openDlg('<div class="in"><h2>' + esc(j.client_name || 'Клієнт') + '</h2><div class="bubble" translate="no">' + esc(t) + '</div>' + (j.client_phone ? smsLinks(j.client_phone, t) : '<button type="button" class="btn" data-act="copyText" data-text="' + esc(t) + '">' + icon('copy', 18) + 'Копіювати</button>') +
            '<button type="button" class="btn dark" data-act="asked" data-id="' + j.id + '">' + icon('check', 18) + 'Я попросив</button></div>');
        },
        asked: function (el) { if (dlg.open) dlg.close(); return api('POST', 'jobs/' + el.dataset.id + '/review-asked').then(function () { toast('Записано'); viewServis(); }); },
        skip: function (el) { return api('POST', 'jobs/' + el.dataset.id + '/review-asked').then(function () { viewServis(); }); }
      };
      function jobFrom(e) { return '#/job/new?client=' + e.client_id + '&eq=' + e.id + '&title=' + encodeURIComponent('Сервіс: ' + e.name); }
      var html = top('Сервіс і відгуки', '#/more', 'Повторні замовлення й відгуки без реклами') +
        '<section class="section"><span class="label">Кому нагадати про сервіс</span>' +
        (list.length ? '<div class="list">' + list.map(function (e) {
          var late = e.next_service < today;
          return '<div class="li"><span class="grow"><span class="t">' + esc(e.name) + '</span><span class="s"><a href="#/klient/' + e.client_id + '" style="color:inherit">' + esc(e.client_name) + '</a> · <b style="color:' + (late ? '#B42318' : 'var(--blue)') + '">' + shortDate(e.next_service) + '</b>' + (e.reminded_at ? ' · нагадано ' + shortDate(e.reminded_at) : '') + '</span></span>' +
            '<a class="icon-btn" href="' + jobFrom(e) + '" title="Створити заявку на сервіс" aria-label="Створити заявку на сервіс">' + icon('plus', 18) + '</a>' +
            (e.client_phone ? '<button type="button" class="btn sm primary" data-act="sms" data-id="' + e.id + '">Нагадати</button>' : '<button type="button" class="btn sm" data-act="done" data-id="' + e.id + '">Готово</button>') + '</div>';
        }).join('') + '</div>' : '<div class="empty">Найближчі 30 днів нікому не треба нагадувати.</div>') +
        '<p class="hint">У картці клієнта додайте обладнання (бойлер, котел, фільтр) і вкажіть, як часто його обслуговувати — за місяць до терміну клієнт зʼявиться тут. «Заявка» створює виклик на сервіс і планує наступне нагадування.</p></section>' +
        '<section class="section"><div class="row-between"><span class="label">Попросити відгук у Google</span>' + (reviews.length ? '<span class="chip new">' + reviews.length + '</span>' : '') + '</div>' +
        (!link ? '<div class="empty">' + (money() ? 'Додайте посилання на відгуки Google у <a href="#/settings">Налаштуваннях</a> — і тут зʼявляться клієнти, яких варто попросити.' : 'Власник ще не додав посилання на відгуки Google.') + '</div>'
          : reviews.length ? '<div class="list">' + reviews.map(function (j) {
            return '<div class="li"><span class="grow"><span class="t">' + esc(j.client_name || 'Клієнт') + '</span><span class="s"><a href="#/job/' + j.id + '" style="color:inherit">' + esc(j.title || 'Виклик') + '</a> · оплачено ' + whenLocal(j.paid_at) + '</span></span>' +
              '<button type="button" class="btn sm primary" data-act="review" data-id="' + j.id + '">' + icon('star', 16) + 'Попросити</button>' +
              '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="skip" data-id="' + j.id + '" aria-label="Не просити" title="Не просити">×</button></div>';
          }).join('') + '</div>' : '<div class="empty">Усіх клієнтів за останні 30 днів уже попросили. Нові зʼявляться після оплати.</div>') +
        '<p class="hint">Тут — оплачені за 30 днів виклики, де ще не просили відгук. Найкраще просити в день оплати, поки клієнт задоволений.</p></section>';
      app.innerHTML = page(html);
    });
  }

  // ---------- money: monthly report ----------
  var PAY_TYPE = { none: 'Без ставки', hour: 'За годину', percent: '% від робіт' };
  function payText(p) { return p.pay_type === 'hour' ? kc(p.pay_rate) + ' за годину' : p.pay_type === 'percent' ? String(p.pay_rate).replace('.', ',') + ' % від робіт' : 'ставку не задано'; }
  function exportLinks(period, label) {
    return '<span class="small muted">' + label + '</span><div class="grid2">' +
      '<a class="btn" href="/api/app/export?kind=invoices&period=' + period + '" download>' + icon('download', 18) + 'Фактури</a>' +
      '<a class="btn" href="/api/app/export?kind=expenses&period=' + period + '" download>' + icon('download', 18) + 'Витрати</a></div>';
  }
  function viewZvit() {
    if (!money()) { go('#/kasa'); return Promise.resolve(); }
    return api('GET', 'report?month=' + repMonth).then(function (r) {
      ACT = { mon: function (el) { shiftMonth(Number(el.dataset.v)); viewZvit(); } };
      var max = Math.max.apply(null, r.weeks.concat([1]));
      var tv = r.turnover || {}, afterPay = r.net - (r.wages || 0);
      var cell = function (label, val) { return '<span><span class="small muted">' + label + '</span><br><b>' + val + '</b></span>'; };
      var html = top('Гроші', '#/more', 'Звіт за місяць') + moneyNav('#/zvit') + monthBar() +
        '<section class="dark-card"><span class="muted">Чистими (дохід − матеріали − витрати)</span><span style="font-weight:800;font-size:36px">' + kc(r.net) + '</span>' +
        '<div class="grid3">' + cell('Дохід', kc(r.income)) + cell('Матеріали', kc(r.mat)) + cell('Викликів', r.jobs) + '</div>' +
        '<div class="grid3">' + cell('Витрати по заявках', kc(r.costs || 0)) + cell('Витрати фірми', kc(r.expenses || 0)) + cell('Годин', String(r.hours || 0).replace('.', ',')) + '</div>' +
        '<div class="grid3">' + cell('Зарплата', kc(r.wages || 0)) + cell('Після зарплати', kc(afterPay)) + cell('За годину', r.perHour != null ? kc(r.perHour) : '—') + '</div>' +
        (r.credited ? '<span class="small muted">Дохід уже без dobropisů (−' + kc(r.credited) + ')</span>' : '') +
        (r.deposits && (r.deposits.month || r.deposits.open) ? '<span class="small muted">Zálohy: отримано цього місяця ' + kc(r.deposits.month) + (r.deposits.open ? ' · передоплати за ще не завершені роботи ' + kc(r.deposits.open) : '') + '</span>' : '') +
        (r.unpaid ? '<a class="small" style="color:#FDBA8C" href="#/borhy">Ще не оплачено: ' + kc(r.unpaid) + ' →</a>' : '') + '</section>' +
        '<section class="card"><span class="label">Дохід по тижнях</span><div class="bars" role="img" aria-label="Дохід по тижнях: ' + r.weeks.join(', ') + ' Kč">' + r.weeks.map(function (v, i) {
          return '<div><span>' + (v ? Math.round(v / 100) / 10 + 'k' : '') + '</span><span class="b" style="height:' + Math.round(v / max * 110) + 'px"></span><span class="muted">' + (CS ? 'T' : 'Т') + (i + 1) + '</span></div>';
        }).join('') + '</div></section>';

      // DPH: turnover of the calendar year against the limits (Czech law from 2025)
      if (!tv.payer) {
        var pct = Math.min(100, Math.round(tv.sum / tv.limit * 100)), over = tv.sum > tv.limit_now ? 2 : tv.sum > tv.limit ? 1 : 0;
        html += '<section class="card' + (over ? ' warn' : '') + '"><div class="row-between"><span class="label">Obrat для DPH, ' + tv.year + '</span><b>' + pct + ' %</b></div>' +
          '<span><b style="font-size:20px">' + kc(tv.sum) + '</b> <span class="muted">з ' + kc(tv.limit) + '</span></span>' +
          '<span class="meter big"><span class="' + (pct >= 80 ? 'low' : '') + '" style="width:' + pct + '%"></span></span>' +
          '<span class="small">' + (over === 2 ? '<b>Перевищено ' + kc(tv.limit_now) + ': ви платник DPH уже з наступного дня після перевищення.</b> Přihlášku k registraci треба подати протягом 10 робочих днів — зверніться до бухгалтера.'
            : over === 1 ? '<b>Перевищено ' + kc(tv.limit) + ': з 1 січня ' + (Number(tv.year) + 1) + ' ви платник DPH.</b> Přihlášku k registraci треба подати протягом 10 робочих днів — зверніться до бухгалтера. Якщо за цей рік обіг перейде ' + kc(tv.limit_now) + ', платником станете вже з наступного дня.'
              : 'До ліміту лишилось ' + kc(tv.limit - tv.sum) + '. Якщо обіг за рік перейде ' + kc(tv.limit) + ' — з 1 січня наступного року ви платник DPH; якщо ' + kc(tv.limit_now) + ' — уже з наступного дня.') + '</span>' +
          '<span class="hint">Рахуються фактури з програми за календарний рік (за датою виконання). Роботи поза програмою додайте самі. Якщо ви вже платник — позначте це в Налаштуваннях, і лічильник зникне.</span></section>';
      }

      if (r.team && r.team.length) {
        html += '<section class="section"><div class="row-between"><span class="label">По майстрах</span><a href="#/zarplata" style="font-weight:700;text-decoration:none">Зарплата</a></div><div class="list">' + r.team.map(function (p) {
          return '<div class="li">' + av(p.name, p.color) + '<span class="grow"><span class="t">' + esc(p.name) + '</span><span class="s">' + p.jobs + ' ' + plural(p.jobs, 'виклик', 'виклики', 'викликів') + ' · ' + String(p.hours).replace('.', ',') + ' год · роботи ' + kc(p.work) + '</span>' +
            (p.unpaid ? '<span class="s">не оплачено клієнтами: ' + kc(p.unpaid) + '</span>' : '') + '</span><span style="text-align:right"><b>' + kc(p.income) + '</b>' + (p.pay ? '<br><span class="small muted">зарплата ' + kc(p.pay) + '</span>' : '') + '</span></div>';
        }).join('') + '</div></section>';
      }
      if (r.sources && r.sources.length) {
        var allLeads = 0, adLeads = 0;
        r.sources.forEach(function (x) { allLeads += x.leads; if (x.src === 'google_ads' || x.src === 'meta') adLeads += x.leads; });
        html += '<section class="section"><span class="label">Звідки клієнти</span><div class="list">' + r.sources.map(function (x) {
          return '<div class="li"><span class="grow"><span class="t">' + esc(x.src ? LEAD[x.src] || x.src : 'Не вказано') + '</span><span class="s">' + x.leads + ' ' + plural(x.leads, 'заявка', 'заявки', 'заявок') +
            ' · виконано ' + x.done + '</span></span><b>' + kc(x.income) + '</b></div>';
        }).join('') + '</div>' +
          (r.ads ? '<span class="small">Реклама за місяць: <b>' + kc(r.ads) + '</b>' + (adLeads ? ' · ' + kc(Math.round(r.ads / adLeads)) + ' за заявку з реклами Google і Facebook/Instagram' : '') +
            (allLeads ? ' · ' + kc(Math.round(r.ads / allLeads)) + ' за будь-яку заявку' : '') + '</span>' : '') +
          '<p class="hint">Заявки — створені цього місяця; виконано й дохід — роботи цього місяця. Заявки з сайту отримують джерело самі (з міток реклами в посиланні), для дзвінків його обирають у заявці. Реклама — з «Витрати» → «Реклама».</p></section>';
      }
      if (r.expBy && Object.keys(r.expBy).length) {
        html += '<section class="section"><div class="row-between"><span class="label">Витрати фірми</span><a href="#/vytraty" style="font-weight:700;text-decoration:none">Усі витрати</a></div><div class="list">' +
          Object.keys(r.expBy).sort(function (a, b) { return r.expBy[b] - r.expBy[a]; }).map(function (k) { return '<div class="li"><span class="grow">' + esc(EXP_CAT[k] || k) + '</span><b>' + kc(r.expBy[k]) + '</b></div>'; }).join('') + '</div></section>';
      }
      if (r.costBy && Object.keys(r.costBy).length) html += '<section class="section"><span class="label">Витрати по заявках</span><div class="list">' + Object.keys(r.costBy).map(function (k) { return '<div class="li"><span class="grow">' + esc(COST_KIND[k] || k) + '</span><b>' + kc(r.costBy[k]) + '</b></div>'; }).join('') + '</div></section>';
      if (r.top.length) html += '<section class="section"><span class="label">Найбільше заробили на</span><div class="list">' + r.top.map(function (t) { return '<div class="li"><span class="grow">' + esc(t.name) + '</span><b>' + kc(t.sum) + '</b></div>'; }).join('') + '</div></section>';
      html += '<section class="section"><span class="label">Для бухгалтера (Excel)</span>' +
        exportLinks(repMonth, 'За ' + MONTHS_NOM[Number(repMonth.slice(5, 7)) - 1].toLowerCase() + ' ' + repMonth.slice(0, 4)) + exportLinks(repMonth.slice(0, 4), 'За весь ' + repMonth.slice(0, 4) + ' рік') +
        '<p class="hint">Фактури — за датою виставлення, з терміном і способом оплати. Витрати — фірми й по заявках разом. Файли відкриваються в Excel.</p></section>' +
        '<p class="hint">Рахуються виконані й оплачені роботи за місяць. Години — з кнопок «На місці» / «Почати роботу» в заявці, витрати по заявці — з «Витрати по заявці», витрати фірми — з «Витрати», зарплата — за ставками з «Команда».</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- money: cash on hand ----------
  function viewKasa() {
    return api('GET', 'cash').then(function (r) {
      var m = money();
      ACT = {
        take: function (el) {
          var p = r.people.find(function (x) { return String(x.user_id || 0) === el.dataset.u; });
          confirmDlg('Прийняти від ' + p.name + ' готівку ' + kc(p.amount) + ' (' + p.jobs.length + ' ' + plural(p.jobs.length, 'оплата', 'оплати', 'оплат') + ')?', 'Прийняв ' + kc(p.amount), function () {
            return api('POST', 'cash/handover', { user_id: p.user_id }).then(function (x) { toast('Прийнято ' + kc(x.amount)); viewKasa(); });
          });
        }
      };
      var html = top(m ? 'Каса' : 'Моя каса', '#/more', m ? 'Готівка, яку ще не здали' : 'Готівка від клієнтів у вас на руках') + moneyNav('#/kasa') +
        '<section class="dark-card"><span class="muted">' + (m ? 'Готівка на руках у команди' : 'У вас на руках') + '</span><span style="font-weight:800;font-size:36px">' + kc(r.total) + '</span></section>';
      if (r.people.length) {
        html += r.people.map(function (p) {
          return '<section class="card"><div class="who">' + av(p.name, p.color) + '<span class="grow"><b>' + esc(p.name) + '</b><br><span class="small muted">' + p.jobs.length + ' ' + plural(p.jobs.length, 'оплата', 'оплати', 'оплат') + ' готівкою</span></span><b style="font-size:20px">' + kc(p.amount) + '</b></div>' +
            '<div class="list">' + p.jobs.map(function (j) {
              return '<a class="li" href="#/job/' + j.id + '"><span class="grow"><span class="t">' + esc(j.client_name || 'Клієнт') + '</span><span class="s">' + esc(j.title || 'Виклик') + (j.deposit ? ' · záloha ' + esc(j.deposit_no || '') : j.invoice_no ? ' · faktura ' + esc(j.invoice_no) : '') + ' · ' + whenLocal(j.paid_at) + '</span></span><b>' + kc(j.amount) + '</b></a>';
            }).join('') + '</div>' +
            (m ? '<button type="button" class="btn dark" data-act="take" data-u="' + (p.user_id || 0) + '">' + icon('check', 18) + 'Прийняти ' + kc(p.amount) + '</button>' : '') + '</section>';
        }).join('');
      } else html += '<div class="empty">' + (m ? 'Уся готівка здана — у команди на руках нічого немає.' : 'Готівки на руках немає.') + '</div>';
      if (m && r.history.length) {
        html += '<section class="section"><span class="label">Останні передачі</span><div class="list">' + r.history.map(function (h) {
          return '<div class="li"><span class="grow"><span class="small">' + esc(h.text) + '</span><span class="s">' + whenLocal(h.at) + ' · ' + esc(h.user_name || '') + '</span></span></div>';
        }).join('') + '</div></section>';
      }
      html += '<p class="hint">' + (m ? 'Оплата готівкою, яку позначив майстер, лишається в нього «на руках», доки ви не натиснете «Прийняти». Готівка, яку взяв власник, одразу в касі.'
        : 'Коли віддасте гроші власнику, він позначить це в програмі — і сума тут обнулиться.') + '</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- money: who owes ----------
  function viewBorhy() {
    if (!money()) { go('#/kasa'); return Promise.resolve(); }
    return api('GET', 'debtors').then(function (r) {
      ACT = {
        remind: function (el) {
          var j = r.list.find(function (x) { return x.id === Number(el.dataset.id); });
          var link = j.public_token ? location.origin + '/api/app/public/akt/' + j.public_token : '';
          var t = MSG.payRemind(j.client_lang || 'cz', j.invoice_no, j.total, j.due, link);
          var subj = (j.client_lang === 'ua' ? 'Нагадування про оплату' : j.client_lang === 'en' ? 'Payment reminder' : 'Připomínka úhrady') + (j.invoice_no ? ' — faktura ' + j.invoice_no : '');
          openDlg('<div class="in"><h2>Нагадати про оплату</h2><span class="small muted">' + esc(j.client_name || 'Клієнт') + ' · ' + kc(j.total) + '</span><div class="bubble" translate="no">' + esc(t) + '</div>' +
            (j.client_phone ? smsLinks(j.client_phone, t) : '') +
            '<div class="btns">' + (j.client_email ? '<a class="btn" href="mailto:' + esc(j.client_email) + '?subject=' + encodeURIComponent(subj) + '&body=' + encodeURIComponent(t) + '">' + icon('send', 18) + 'E-mail</a>' : '') +
            '<button type="button" class="btn" data-act="copyText" data-text="' + esc(t) + '">' + icon('copy', 18) + 'Копіювати</button></div>' +
            '<button type="button" class="btn dark" data-act="reminded" data-id="' + j.id + '">' + icon('check', 18) + 'Я нагадав</button></div>');
        },
        reminded: function (el) { return api('POST', 'jobs/' + el.dataset.id + '/pay-reminded').then(function () { if (dlg.open) dlg.close(); toast('Записано'); viewBorhy(); }); }
      };
      var html = top('Борги', '#/more', 'Виконано, але ще не оплачено') + moneyNav('#/borhy') +
        '<section class="dark-card"><span class="muted">Мають заплатити</span><span style="font-weight:800;font-size:36px">' + kc(r.total) + '</span>' +
        (r.late ? '<span style="color:#FDBA8C;font-weight:700">З них прострочено: ' + kc(r.late) + '</span>' : '<span class="muted small">Прострочених немає</span>') + '</section>';
      if (r.refunds && r.refunds.length) {
        html += '<section class="section"><span class="label">Повернути клієнтам (після dobropisu)</span><div class="list">' + r.refunds.map(function (j) {
          return '<a class="li" href="#/job/' + j.id + '">' + icon('alert', 20, '#B45309') + '<span class="grow"><span class="t">' + esc(j.client_name || 'Клієнт') + '</span><span class="s">' + esc(j.title || 'Виклик') + (j.invoice_no ? ' · faktura ' + esc(j.invoice_no) : '') + '</span></span><b>' + kc(j.refund) + '</b></a>';
        }).join('') + '</div></section>';
      }
      html += r.list.length ? r.list.map(function (j) {
        return '<section class="card' + (j.late_days ? ' warn' : '') + '"><div class="row-between"><a href="#/job/' + j.id + '" style="color:var(--ink);text-decoration:none"><b style="font-size:16px">' + esc(j.client_name || 'Клієнт') + '</b></a><b style="font-size:18px">' + kc(j.total) + '</b></div>' +
          '<span class="small muted">' + esc(j.title || 'Виклик') + (j.invoice_no ? ' · faktura ' + esc(j.invoice_no) : '') + ' · виконано ' + shortDate(ymd(utcDate(j.done_at) || new Date())) + '</span>' +
          (j.deposit || j.credited ? '<span class="small muted">Фактура ' + kc(j.invoice_total) + (j.credited ? ' − dobropis ' + kc(j.credited) : '') + (j.deposit ? ' − záloha ' + kc(j.deposit) : '') + '</span>' : '') +
          '<div class="chips">' + (j.late_days ? '<span class="chip late">прострочено ' + j.late_days + ' ' + plural(j.late_days, 'день', 'дні', 'днів') + '</span>' : '<span class="chip">оплатити до ' + shortDate(j.due) + '</span>') +
          (j.pay_reminders ? '<span class="chip">нагадано ' + j.pay_reminders + '× · ' + whenLocal(j.pay_reminded_at) + '</span>' : '') + '</div>' +
          '<div class="btns"><button type="button" class="btn" data-act="remind" data-id="' + j.id + '">' + icon('send', 18) + 'Нагадати</button><a class="btn dark" href="#/job/' + j.id + '/pay">Оплачено</a></div></section>';
      }).join('') : '<div class="empty">Усі виконані роботи оплачені.</div>';
      html += '<p class="hint">Термін оплати — ' + r.due_days + ' ' + plural(r.due_days, 'день', 'дні', 'днів') + ' після акту (змінюється в Налаштуваннях і друкується у фактурі). У нагадуванні — посилання на фактуру з QR-оплатою.</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- money: company expenses outside jobs ----------
  var EXP_CAT = { fuel: 'Пальне', car: 'Авто: сервіс, шини, STK', tool: 'Інструмент', material: 'Матеріал на склад', phone: 'Телефон, інтернет', insurance: 'Страхування', social: 'Соц. і мед. страхування', rent: 'Оренда', ads: 'Реклама', accounting: 'Бухгалтер', other: 'Інше' };
  function viewVytraty() {
    if (!money()) { go('#/kasa'); return Promise.resolve(); }
    return api('GET', 'expenses?month=' + repMonth).then(function (r) {
      var cats = r.categories || EXP_CAT, thisMonth = repMonth === ymd(new Date()).slice(0, 7);
      var regular = (r.prev && r.prev.list) || [];
      var hasRegular = r.list.some(function (e) { return regular.some(function (p) { return p.category === e.category; }); });
      ACT = {
        mon: function (el) { shiftMonth(Number(el.dataset.v)); viewVytraty(); },
        add: function () {
          openDlg('<form><h2>Витрата фірми</h2><label class="f">Що<select name="category">' + Object.keys(cats).map(function (k) { return '<option value="' + k + '">' + esc(cats[k]) + '</option>'; }).join('') + '</select></label>' +
            '<div class="grid2">' + fld('Сума, Kč', 'amount', '', 'number', 'required inputmode="numeric" min="1"') + fld('Дата', 'day', thisMonth ? ymd(new Date()) : repMonth + '-01', 'date', 'required') + '</div>' +
            fld('Примітка (необовʼязково)', 'note', '', 'text', 'placeholder="Напр.: Shell, повний бак"') + dlgButtons('Додати') + '</form>', function (fd) {
            var b = { category: fd.get('category'), amount: Number(fd.get('amount')), day: fd.get('day'), note: fd.get('note') };
            if (!(b.amount > 0)) throw new Error('Вкажіть суму');
            return api('POST', 'expenses', b).then(function () { toast('Витрату додано'); viewVytraty(); });
          });
        },
        del: function (el) {
          var e = r.list.find(function (x) { return x.id === Number(el.dataset.id); });
          confirmDlg('Видалити витрату «' + (cats[e.category] || e.category) + '» на ' + kc(e.amount) + '?', 'Видалити', function () { return api('DELETE', 'expenses/' + e.id).then(function () { viewVytraty(); }); });
        },
        copy: function () {
          var day = thisMonth ? ymd(new Date()) : repMonth + '-01';
          return regular.reduce(function (p, e) { return p.then(function () { return api('POST', 'expenses', { category: e.category, amount: e.amount, note: e.note, day: day }); }); }, Promise.resolve())
            .then(function () { toast('Додано постійних витрат: ' + regular.length); viewVytraty(); });
        }
      };
      var html = top('Витрати фірми', '#/more', 'Пальне, страхування, інструмент…') + moneyNav('#/vytraty') + monthBar() +
        '<section class="dark-card"><span class="muted">Витрати фірми за місяць</span><span style="font-weight:800;font-size:36px">' + kc(r.total) + '</span>' +
        (Object.keys(r.byCat).length ? '<div class="chips">' + Object.keys(r.byCat).sort(function (a, b) { return r.byCat[b] - r.byCat[a]; }).map(function (k) { return '<span class="chip" style="background:#2A3642;color:#fff">' + esc(cats[k] || k) + ': ' + kc(r.byCat[k]) + '</span>'; }).join('') + '</div>' : '') + '</section>' +
        '<button type="button" class="btn primary big block" data-act="add">' + icon('plus', 20) + 'Додати витрату</button>';
      if (regular.length && !hasRegular) {
        html += '<button type="button" class="btn block" data-act="copy">' + icon('copy', 18) + 'Додати постійні з минулого місяця (' + regular.map(function (e) { return cats[e.category] || e.category; }).join(', ') + ')</button>';
      }
      html += r.list.length ? '<div class="list">' + r.list.map(function (e) {
        return '<div class="li"><span class="grow"><span class="t">' + esc(cats[e.category] || e.category) + '</span><span class="s">' + shortDate(e.day) + (e.note ? ' · ' + esc(e.note) : '') + (e.user_name ? ' · ' + esc(firstName(e.user_name)) : '') + '</span></span><b>' + kc(e.amount) + '</b>' +
          '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="del" data-id="' + e.id + '" aria-label="Видалити">×</button></div>';
      }).join('') + '</div>' : '<div class="empty">За цей місяць витрат фірми ще немає.</div>';
      html += '<p class="hint">Тут — усе, що не належить до конкретної заявки: пальне, авто, телефон, страхування, бухгалтер. Витрати під заявку (паркування, куплений матеріал) додавайте в самій заявці. Усе разом іде у звіт і в експорт для бухгалтера.</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- money: pay for the team ----------
  function viewZarplata() {
    return api('GET', 'payroll?month=' + repMonth).then(function (r) {
      var m = money();
      ACT = {
        mon: function (el) { shiftMonth(Number(el.dataset.v)); viewZarplata(); },
        pay: function (el) {
          var p = r.people.find(function (x) { return x.id === Number(el.dataset.id); });
          openDlg('<form><h2>Виплата: ' + esc(p.name) + '</h2><span class="small muted">За ' + MONTHS_NOM[Number(r.month.slice(5, 7)) - 1].toLowerCase() + ' ' + r.month.slice(0, 4) + ' · нараховано ' + kc(p.pay) + ', виплачено ' + kc(p.paid) + '</span>' +
            fld('Сума, Kč', 'amount', p.due || '', 'number', 'required inputmode="numeric" min="1"') + fld('Примітка (необовʼязково)', 'note', '', 'text', 'placeholder="Аванс, переказ на рахунок…"') + dlgButtons('Записати виплату') + '</form>', function (fd) {
            var amount = Number(fd.get('amount'));
            if (!(amount > 0)) throw new Error('Вкажіть суму');
            return api('POST', 'payouts', { user_id: p.id, month: r.month, amount: amount, note: fd.get('note') }).then(function () { toast('Виплату записано'); viewZarplata(); });
          });
        },
        delPay: function (el) { confirmDlg('Скасувати цю виплату?', 'Скасувати виплату', function () { return api('DELETE', 'payouts/' + el.dataset.id).then(function () { viewZarplata(); }); }); }
      };
      var people = r.people.filter(function (p) { return !m || p.role !== 'owner' || p.pay_type !== 'none' || p.paid; });
      var sum = function (k) { return people.reduce(function (s, p) { return s + p[k]; }, 0); };
      var html = top(m ? 'Зарплата' : 'Мій заробіток', '#/more', m ? 'Нараховано за ставками з «Команда»' : 'За вашою ставкою') + moneyNav('#/zarplata') + monthBar();
      if (m) html += '<section class="dark-card"><span class="muted">Нараховано за місяць</span><span style="font-weight:800;font-size:36px">' + kc(sum('pay')) + '</span><div class="grid2"><span><span class="small muted">Виплачено</span><br><b>' + kc(sum('paid')) + '</b></span><span><span class="small muted">Залишилось виплатити</span><br><b>' + kc(sum('due')) + '</b></span></div></section>';
      html += people.length ? people.map(function (p) {
        return '<section class="card"><div class="who">' + av(p.name, p.color) + '<span class="grow"><b>' + esc(p.name) + '</b><br><span class="small muted">' + esc(payText(p)) + '</span></span><b style="font-size:20px">' + kc(p.pay) + '</b></div>' +
          '<div class="grid3"><span><span class="small muted">Годин</span><br><b>' + String(p.hours).replace('.', ',') + '</b></span><span><span class="small muted">Викликів</span><br><b>' + p.jobs + '</b></span><span><span class="small muted">Роботи</span><br><b>' + kc(p.work) + '</b></span></div>' +
          '<div class="row-between"><span class="small">Виплачено <b>' + kc(p.paid) + '</b></span><span class="small">' + (p.due ? 'Залишок <b style="color:var(--accent-ink)">' + kc(p.due) + '</b>' : p.pay ? '<b style="color:var(--green-ink)">✓ Виплачено повністю</b>' : '') + '</span></div>' +
          (p.payouts.length ? '<div class="list">' + p.payouts.map(function (x) {
            return '<div class="li" style="min-height:44px"><span class="grow small">' + whenLocal(x.paid_at) + (x.note ? ' · ' + esc(x.note) : '') + '</span><b class="small">' + kc(x.amount) + '</b>' +
              (m ? '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="delPay" data-id="' + x.id + '" aria-label="Скасувати виплату">×</button>' : '') + '</div>';
          }).join('') + '</div>' : '') +
          (m ? (p.pay_type === 'none' ? '<a class="small" href="#/komanda">Задати ставку в «Команда» →</a>' : '') + '<button type="button" class="btn dark" data-act="pay" data-id="' + p.id + '">' + icon('wallet', 18) + 'Виплатити</button>' : '') + '</section>';
      }).join('') : '<div class="empty">Нікого немає.</div>';
      html += '<p class="hint">Години — з таймера в заявках («На місці» / «Почати роботу») за днем початку роботи. Відсоток — від робіт без матеріалу у виконаних заявках, де людина вказана як майстер.</p>';
      app.innerHTML = page(html);
    });
  }

  // ---------- change log and trash (owner / partner) ----------
  var audKind = '', audUser = '';
  function viewZhurnal() {
    if (!money()) { app.innerHTML = page(top('Журнал', '#/more') + '<div class="empty">Журнал бачить лише власник або партнер.</div>'); return Promise.resolve(); }
    var qs = 'audit?kind=' + audKind + (audUser ? '&user=' + audUser : '');
    return api('GET', qs).then(function (r) {
      var list = r.list, more = r.more;
      ACT = {
        kind: function (el) { audKind = el.dataset.v; viewZhurnal(); },
        more: function (el) {
          el.disabled = true;
          return api('GET', qs + '&before=' + list[list.length - 1].id).then(function (x) { list = list.concat(x.list); more = x.more; draw(); });
        }
      };
      function draw() {
        var today = ymd(new Date()), yest = ymd(addDays(new Date(), -1)), last = '';
        var rows = list.map(function (a) {
          var dd = utcDate(a.at), day = dd ? ymd(dd) : '', head = '';
          if (day !== last) { last = day; head = '<div class="li day-h">' + (day === today ? 'Сьогодні' : day === yest ? 'Вчора' : esc(dayLabel(day))) + '</div>'; }
          var body = '<span class="time small">' + hhmm(a.at) + '</span><span class="grow"><span>' + esc(a.text) + '</span><span class="s">' + esc(a.user_name || '—') + '</span></span>';
          return head + (a.entity === 'job' && a.entity_id ? '<a class="li" href="#/job/' + a.entity_id + '">' + body + '</a>' : a.entity === 'client' && a.entity_id ? '<a class="li" href="#/klient/' + a.entity_id + '">' + body + '</a>' : a.entity === 'calc' && a.entity_id && a.action !== 'calc.delete' ? '<a class="li" href="#/vypocet?calc=' + a.entity_id + '">' + body + '</a>' : '<div class="li">' + body + '</div>');
        }).join('');
        app.innerHTML = page(top('Журнал змін', '#/more', 'Хто, коли й що змінив', '<a class="btn sm" href="#/koshyk">' + icon('trash', 16) + 'Кошик</a>') +
          '<div class="toolbar">' + seg([['', 'Усе'], ['jobs', 'Заявки'], ['money', 'Гроші'], ['stock', 'Склад'], ['team', 'Команда']], audKind, 'kind') +
          '<select id="au" aria-label="Хто"><option value="">Усі люди</option>' + ME.team.map(function (u) { return '<option value="' + u.id + '"' + (String(u.id) === audUser ? ' selected' : '') + '>' + esc(u.name) + '</option>'; }).join('') + '</select></div>' +
          (rows ? '<div class="list">' + rows + '</div>' : '<div class="empty">Тут зʼявиться кожна зміна: заявки, оплати, каса, склад, ціни, команда.</div>') +
          (more ? '<button type="button" class="btn block" data-act="more">Показати старіші</button>' : '') +
          '<p class="hint">Журнал не можна змінити чи видалити з програми. Записи про клієнта, що підтвердив кошторис, і заявки з сайту теж тут.</p>', 'wide');
        $('#au').onchange = function (e) { audUser = e.target.value; viewZhurnal(); };
      }
      draw();
    });
  }

  function viewKoshyk() {
    if (!money()) { app.innerHTML = page(top('Кошик', '#/more') + '<div class="empty">Кошик бачить лише власник або партнер.</div>'); return Promise.resolve(); }
    return api('GET', 'trash').then(function (list) {
      ACT = {
        undel: function (el) { return api('POST', 'jobs/' + el.dataset.id + '/restore').then(function () { toast('Заявку відновлено'); viewKoshyk(); }); },
        purge: function (el) {
          confirmDlg('Видалити заявку назавжди разом із фото? Це не можна скасувати.', 'Видалити назавжди', function () {
            return api('DELETE', 'jobs/' + el.dataset.id + '?forever=1').then(function () { toast('Видалено назавжди'); viewKoshyk(); });
          });
        }
      };
      app.innerHTML = page(top('Кошик', '#/zhurnal', 'Видалені заявки зберігаються 30 днів') +
        (list.length ? list.map(function (j) {
          return '<section class="card"><div class="row-between"><a href="#/job/' + j.id + '" style="color:var(--ink);text-decoration:none"><b>' + esc(j.client_name || 'Клієнт') + ' — ' + esc(j.title || 'Виклик') + '</b></a>' + (j.total ? '<b>' + kc(j.total) + '</b>' : '') + '</div>' +
            '<span class="small muted">№ ' + j.id + (j.invoice_no ? ' · faktura ' + esc(j.invoice_no) : '') + ' · ' + (STATUS[j.status] || j.status) + ' · видалив ' + esc(j.deleted_by_name || '—') + ' ' + whenLocal(j.deleted_at) + ' · зникне ' + shortDate(ymd(utcDate(j.purge_at) || new Date())) + '</span>' +
            '<div class="btns"><button type="button" class="btn dark" data-act="undel" data-id="' + j.id + '">Відновити</button><button type="button" class="btn danger" data-act="purge" data-id="' + j.id + '">Видалити назавжди</button></div></section>';
        }).join('') : '<div class="empty">Кошик порожній.</div>') +
        '<p class="hint">Видалена заявка не видна в календарі, звітах і на сайті клієнта, але 30 днів її можна відновити разом із фото й кошторисом. Видаляти можуть лише власник і партнер.</p>');
    });
  }

  // ---------- handbook ----------
  var dovTab = 'threads';
  function viewDovidnyk() {
    return (dovTab === 'notes' ? api('GET', 'notes') : Promise.resolve([])).then(function (notes) {
      ACT = {
        tab: function (el) { dovTab = el.dataset.v; viewDovidnyk(); },
        addNote: function () { var t = $('#nt').value.trim(); if (!t) return; return api('POST', 'notes', { text: t }).then(function () { viewDovidnyk(); }); },
        delNote: function (el) { confirmDlg('Видалити нотатку?', 'Видалити', function () { return api('DELETE', 'notes/' + el.dataset.id).then(function () { viewDovidnyk(); }); }); }
      };
      var body = '';
      if (dovTab === 'threads') {
        body = '<span class="label">Трубна різьба G (BSP)</span><table class="tbl"><thead><tr><th>Розмір</th><th>Зовн. Ø, мм</th><th>Ниток / дюйм</th></tr></thead><tbody>' +
          [['G ⅛″', '9,73', '28'], ['G ¼″', '13,16', '19'], ['G ⅜″', '16,66', '19'], ['G ½″', '20,96', '14'], ['G ¾″', '26,44', '14'], ['G 1″', '33,25', '11'], ['G 1¼″', '41,91', '11'], ['G 1½″', '47,80', '11'], ['G 2″', '59,61', '11']]
            .map(function (r) { return '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('') + '</tbody></table>';
      } else if (dovTab === 'pipes') {
        body = '<span class="label">Що підходить до чого (типово)</span><table class="tbl"><thead><tr><th>Різьба</th><th>PPR, мм</th><th>Мідь, мм</th></tr></thead><tbody>' +
          [['½″', '20', '15'], ['¾″', '25', '22'], ['1″', '32', '28'], ['1¼″', '40', '35']].map(function (r) { return '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('') +
          '</tbody></table><p class="hint">Орієнтовна відповідність для перехідників. Завжди перевіряйте маркування фітинга.</p>';
      } else {
        body = '<textarea id="nt" rows="3" placeholder="Схема підключення, лайфхак, контакт постачальника…"></textarea><div class="btns">' + micBtn('#nt', 'Голосом') + '<button type="button" class="btn primary" data-act="addNote">Додати</button></div>' +
          (notes.length ? '<div class="list">' + notes.map(function (n) { return '<div class="li"><span class="grow" style="white-space:pre-line">' + esc(n.text) + '</span><button type="button" class="icon-btn" style="border:0" data-act="delNote" data-id="' + n.id + '" aria-label="Видалити">' + icon('trash', 18) + '</button></div>'; }).join('') + '</div>' : '<div class="empty">Нотаток ще немає</div>');
      }
      app.innerHTML = page(top('Довідник', '#/more') + seg([['threads', 'Різьби'], ['pipes', 'Труби'], ['notes', 'Нотатки']], dovTab, 'tab') + '<section class="section">' + body + '</section>');
    });
  }

  // ---------- price list ----------
  var katKind = 'work';
  var STARTER = {
    work: [['Виїзд по Празі', 'Výjezd po Praze'], ['Діагностика', 'Diagnostika'], ['Заміна змішувача', 'Výměna baterie'], ['Заміна сифону', 'Výměna sifonu'],
      ['Заміна унітазу', 'Výměna WC'], ['Ремонт бачка унітазу', 'Oprava splachovací nádržky'], ['Прочистка каналізації', 'Čištění odpadu'], ['Заміна бойлера', 'Výměna bojleru'],
      ['Підключення пральної машини', 'Připojení pračky'], ['Підключення посудомийки', 'Připojení myčky'], ['Заміна кульового крана', 'Výměna kulového ventilu'],
      ['Монтаж душової кабіни', 'Montáž sprchového koutu'], ['Година роботи', 'Hodina práce']],
    mat: [['Змішувач', 'Baterie'], ['Сифон', 'Sifon'], ['Шланг гнучкий ½″', 'Flexi hadice ½″'], ['Кульовий кран ½″', 'Kulový ventil ½″'], ['Ущільнювачі', 'Těsnění'],
      ['Тефлонова стрічка', 'Teflonová páska'], ['Фітинг PPR 20 мм', 'Tvarovka PPR 20 mm'], ['Труба PPR 20 мм (м)', 'Trubka PPR 20 mm'], ['Герметик сантехнічний', 'Sanitární silikon']]
  };
  function viewKatalog() {
    return api('GET', 'catalog').then(function (all) {
      function editDlg(c) {
        c = c || { kind: katKind, name: '', unit: katKind === 'work' ? 'шт' : 'шт', price: '' , category: '' };
        openDlg('<form><h2>' + (c.id ? 'Змінити' : 'Додати') + '</h2>' + fld('Назва', 'name', c.name, 'text', 'required') + fld('Чеською (так буде у фактурі)', 'name_cz', c.name_cz || '') +
          '<div class="grid2">' + fld('Ціна, Kč', 'price', c.price, 'number', 'inputmode="numeric"') + fld('Одиниця', 'unit', c.unit) + '</div>' +
          fld('Категорія (необовʼязково)', 'category', c.category, 'text', 'placeholder="Кухня, Ванна, Опалення…"') +
          dlgButtons('Зберегти', c.id ? '<button type="button" class="btn danger" data-act="del" data-id="' + c.id + '">Видалити</button>' : '') + '</form>', function (fd) {
          var b = { kind: c.kind }; fd.forEach(function (v, k) { b[k] = v; });
          return (c.id ? api('PATCH', 'catalog/' + c.id, b) : api('POST', 'catalog', b)).then(function () { viewKatalog(); });
        });
      }
      ACT = {
        kind: function (el) { katKind = el.dataset.v; viewKatalog(); },
        add: function () { editDlg(); },
        edit: function (el) { editDlg(all.find(function (c) { return c.id === Number(el.dataset.id); })); },
        del: function (el) { return api('DELETE', 'catalog/' + el.dataset.id).then(function () { dlg.close(); viewKatalog(); }); },
        imp: function () { importDlg(); },
        starter: function () {
          var list = STARTER[katKind];
          return list.reduce(function (p, n) { return p.then(function () { return api('POST', 'catalog', { kind: katKind, name: n[0], name_cz: n[1], unit: /\(м\)/.test(n[0]) ? 'м' : /Година/.test(n[0]) ? 'год' : 'шт', price: 0 }); }); }, Promise.resolve())
            .then(function () { toast('Додано — тепер впишіть свої ціни'); viewKatalog(); });
        }
      };
      var list = all.filter(function (c) { return c.kind === katKind; });
      app.innerHTML = page(top('Прайс', '#/more', 'Звідси беруться позиції для кошторису') +
        seg([['work', 'Роботи'], ['mat', 'Матеріали']], katKind, 'kind') +
        (list.length ? '<div class="list">' + list.map(function (c) {
          return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="edit" data-id="' + c.id + '"><span class="grow"><span class="t">' + esc(c.name) + '</span><span class="s">' + esc([c.name_cz, c.category].filter(Boolean).join(' · ')) + '</span></span><b style="color:' + (c.price ? 'var(--ink)' : '#B42318') + '">' + (c.price ? kc(c.price) : 'ціна?') + '</b><span class="muted small">/' + esc(c.unit) + '</span></button>';
        }).join('') + '</div>' : '<div class="empty">Список порожній.<br><br><button type="button" class="btn" data-act="starter">Додати типовий список (без цін)</button></div>') +
        '<button type="button" class="btn primary big block" data-act="add">' + icon('plus', 20) + 'Додати позицію</button>' +
        (money() ? '<button type="button" class="btn big block" data-act="imp">' + icon('doc', 20) + 'Імпорт прайсу постачальника</button>' : '') +
        '<p class="hint">Матеріали, що лежать на складі, підтягуються в кошторис зі «Склад» автоматично. Прайс постачальника (Ptáček, Siko, Hornbach…) можна завантажити файлом CSV або просто скопіювати стовпці з Excel.</p>');
    });
  }

  // supplier price list: CSV file or columns pasted from Excel → name / price / unit mapping
  function parseTable(text) {
    text = String(text || '').replace(/^\ufeff/, '');
    var first = text.split(/\r?\n/)[0] || '', d = first.indexOf('\t') >= 0 ? '\t' : (first.split(';').length >= first.split(',').length ? ';' : ',');
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
      if (ch === '"') q = true;
      else if (ch === d) { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); cell = ''; if (row.some(Boolean)) rows.push(row); row = []; }
      else cell += ch;
    }
    row.push(cell.trim()); if (row.some(Boolean)) rows.push(row);
    return rows;
  }
  function priceNum(s) { var m = String(s || '').replace(/\s|Kč|CZK|,-/gi, '').replace(/(\d)[.](?=\d{3}(\D|$))/g, '$1').replace(',', '.').match(/\d+(\.\d+)?/); return m ? Number(m[0]) : 0; }
  function importDlg() {
    openDlg('<form><h2>Імпорт прайсу</h2><label class="f">Файл CSV<input type="file" name="file" accept=".csv,.txt,text/csv"></label>' +
      fld('…або вставте стовпці з Excel', 'paste', '', 'textarea', 'rows="5" placeholder="Назва[Tab]Ціна[Tab]Од."') + dlgButtons('Далі') + '</form>', function (fd) {
      var file = fd.get('file');
      var read = file && file.size ? (file.text ? file.text() : new Response(file).text()) : Promise.resolve(fd.get('paste'));
      return read.then(function (text) {
        var rows = parseTable(text);
        if (rows.length < 1) throw new Error('Не бачу рядків — перевірте файл');
        setTimeout(function () { mapDlg(rows); }, 50);
      });
    });
  }
  function mapDlg(rows) {
    var n = Math.max.apply(null, rows.slice(0, 20).map(function (r) { return r.length; }));
    var hdr = rows[0], guess = function (re, def) { var i = hdr.findIndex(function (h) { return re.test(h); }); return i >= 0 ? i : def; };
    var cName = guess(/název|nazev|name|назва|popis|zboží/i, 0), cPrice = guess(/cena|price|ціна|kč/i, Math.min(1, n - 1)), cUnit = guess(/mj|jedn|unit|од/i, -1), cCode = guess(/kód|kod|code|číslo/i, -1);
    function sel(name, cur, opt) { return '<select name="' + name + '">' + (opt ? '<option value="-1">— немає —</option>' : '') + Array.from({ length: n }, function (_, i) { return '<option value="' + i + '"' + (i === cur ? ' selected' : '') + '>' + (i + 1) + ': ' + esc(String(hdr[i] || '').slice(0, 24)) + '</option>'; }).join('') + '</select>'; }
    openDlg('<form><h2>Які стовпці</h2><span class="small muted">Знайдено рядків: ' + rows.length + '</span>' +
      '<div class="list">' + rows.slice(0, 4).map(function (r) { return '<div class="li small" style="min-height:0">' + esc(r.slice(0, 4).join(' | ').slice(0, 90)) + '</div>'; }).join('') + '</div>' +
      '<label class="f">Назва' + sel('n', cName) + '</label><label class="f">Ціна' + sel('p', cPrice) + '</label>' +
      '<div class="grid2"><label class="f">Одиниця' + sel('u', cUnit, true) + '</label><label class="f">Код товару' + sel('c', cCode, true) + '</label></div>' +
      '<label class="check"><input type="checkbox" name="hdr"' + (priceNum(hdr[cPrice]) ? '' : ' checked') + '> Перший рядок — заголовки</label>' +
      '<label class="check"><input type="checkbox" name="add" checked> Додати в прайс нові позиції (інакше — лише оновити ціни)</label>' +
      '<label class="check"><input type="checkbox" name="vat"> Ціни з DPH, а я рахую без (поділити на 1,21)</label>' +
      fld('Націнка на матеріал, %', 'markup', '0', 'number', 'inputmode="numeric"') + dlgButtons('Імпортувати') + '</form>', function (fd) {
      var ci = Number(fd.get('n')), pi = Number(fd.get('p')), ui = Number(fd.get('u')), ki = Number(fd.get('c')), k = (1 + (Number(fd.get('markup')) || 0) / 100) / (fd.get('vat') ? 1.21 : 1);
      var items = rows.slice(fd.get('hdr') ? 1 : 0).map(function (r) {
        var name = (r[ci] || '').trim(); if (ki >= 0 && r[ki]) name = name + ' (' + r[ki].trim() + ')';
        return { name: name, name_cz: name, price: Math.round(priceNum(r[pi]) * k), unit: ui >= 0 ? ({ ks: 'шт', m: 'м', bm: 'м', kg: 'кг', l: 'л', sada: 'компл' })[String(r[ui]).toLowerCase().replace('.', '')] || r[ui] : 'шт' };
      }).filter(function (x) { return x.name && x.price > 0; });
      if (!items.length) throw new Error('Немає рядків з назвою й ціною — перевірте стовпці');
      return api('POST', 'catalog/import', { kind: 'mat', items: items, add: !!fd.get('add') }).then(function (r) {
        toast('Оновлено цін: ' + r.updated + ', додано: ' + r.added); katKind = 'mat'; viewKatalog();
      });
    });
  }

  // ---------- team ----------
  function inviteLink(t) { return location.origin + '/app/#/register?invite=' + t; }
  function viewKomanda() {
    return Promise.all([api('GET', 'team'), api('GET', 'absences').catch(function () { return []; })]).then(function (r) {
      var t = r[0], abs = r[1], owner = ME.user.role === 'owner', today = ymd(new Date());
      var soon = abs.filter(function (a) { return a.date_to >= today; });
      function shareInvite(tok, name, phone) {
        var link = inviteLink(tok);
        var text = 'Привіт' + (name ? ', ' + name : '') + '! Запрошую в програму ' + firm() + ': ' + link;
        openDlg('<div class="in"><h2>Запрошення</h2><div class="qr" role="img" aria-label="QR-код запрошення">' + qrSvg(link) + '</div><p class="hint" style="text-align:center">Колега сканує QR камерою телефона</p>' +
          '<div class="bubble" translate="no">' + esc(text) + '</div>' + (phone ? smsLinks(phone, text) : '<div class="btns"><a class="btn" href="sms:?body=' + encodeURIComponent(text) + '">SMS</a><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(text) + '">WhatsApp</a></div>') +
          '<button type="button" class="btn" data-act="copyText" data-text="' + esc(link) + '">' + icon('copy', 18) + 'Копіювати посилання</button><button class="btn dark" data-close>Готово</button></div>');
      }
      ACT = {
        invite: function () {
          openDlg('<form><h2>Запросити колегу</h2>' + fld('Імʼя', 'name', '') + fld('Телефон', 'phone', '', 'tel', 'placeholder="+420"') +
            '<span class="label">Роль</span><label class="check"><input type="radio" name="role" value="master" checked> Майстер — свої виклики, акти, склад. Без грошей і звітів</label>' +
            '<label class="check"><input type="radio" name="role" value="partner"> Партнер — бачить усе, як власник</label>' + dlgButtons('Створити запрошення') + '</form>', function (fd) {
            return api('POST', 'team/invite', { name: fd.get('name'), phone: fd.get('phone'), role: fd.get('role') }).then(function (x) {
              shareInvite(x.token, fd.get('name'), fd.get('phone'));
              return 'keep';
            });
          });
        },
        share: function (el) { var i = t.invites.find(function (x) { return x.token === el.dataset.t; }); shareInvite(i.token, i.name, i.phone); },
        delInv: function (el) { return api('DELETE', 'team/invite/' + el.dataset.t).then(function () { viewKomanda(); }); },
        user: function (el) {
          var u = t.users.find(function (x) { return x.id === Number(el.dataset.id); });
          if (!owner) return;
          var self = u.id === ME.user.id;
          openDlg('<form><h2>' + esc(u.name) + '</h2>' +
            (self ? '' : '<label class="f">Роль<select name="role"><option value="master"' + (u.role === 'master' ? ' selected' : '') + '>Майстер</option><option value="partner"' + (u.role === 'partner' ? ' selected' : '') + '>Партнер</option></select></label>') +
            '<div class="grid2"><label class="f">Оплата праці<select name="pay_type">' + Object.keys(PAY_TYPE).map(function (k) { return '<option value="' + k + '"' + (u.pay_type === k ? ' selected' : '') + '>' + PAY_TYPE[k] + '</option>'; }).join('') + '</select></label>' +
            fld('Ставка: Kč/год або %', 'pay_rate', u.pay_rate || '', 'number', 'step="any" min="0" inputmode="decimal"') + '</div>' +
            '<label class="check"><input type="checkbox" name="field"' + (u.field ? ' checked' : '') + '> Їздить на виклики</label>' +
            '<span class="hint">Від того, скільки людей їздить і хто у вихідному, залежить, скільки клієнтів сайт приймає на одне вікно онлайн-запису. Бухгалтеру чи диспетчеру зніміть галочку.</span>' +
            '<label class="f">Колір на карті<input type="color" name="color" value="' + esc(u.color) + '" style="padding:4px"></label>' +
            dlgButtons('Зберегти', self ? '' : '<button type="button" class="btn danger" data-act="rmUser" data-id="' + u.id + '">Прибрати</button>') + '</form>', function (fd) {
            var b = { color: fd.get('color'), pay_type: fd.get('pay_type'), pay_rate: fd.get('pay_rate'), field: !!fd.get('field') };
            if (!self) b.role = fd.get('role');
            if (b.pay_type === 'percent' && Number(String(b.pay_rate).replace(',', '.')) > 100) throw new Error('Відсоток — не більше 100');
            return api('PATCH', 'team/' + u.id, b).then(function () { ME = null; return refreshMe(); }).then(function () { toast('Збережено'); viewKomanda(); });
          });
        },
        rmUser: function (el) { confirmDlg('Прибрати цю людину з команди? Її виклики стануть «без майстра».', 'Прибрати', function () { return api('DELETE', 'team/' + el.dataset.id).then(function () { return refreshMe(); }).then(function () { viewKomanda(); }); }); },
        addOff: function () {
          var who = money() ? '<label class="f">Хто<select name="user_id">' + t.users.map(function (u) { return '<option value="' + u.id + '"' + (u.id === ME.user.id ? ' selected' : '') + '>' + esc(u.name) + '</option>'; }).join('') + '</select></label>' : '';
          openDlg('<form><h2>Вихідний або відпустка</h2>' + who + '<div class="grid2">' + fld('З', 'date_from', today, 'date', 'required') + fld('По (включно)', 'date_to', today, 'date', 'required') + '</div>' +
            '<div class="chips">' + ['Відпустка', 'Вихідний', 'Лікарняний'].map(function (n) { return '<button type="button" class="pill" data-act="offNote" data-v="' + n + '">' + n + '</button>'; }).join('') + '</div>' +
            fld('Примітка', 'note', '', 'text', 'placeholder="Напр.: відпустка"') + dlgButtons('Зберегти') + '</form>', function (fd) {
            var b = { user_id: fd.get('user_id') || ME.user.id, date_from: fd.get('date_from'), date_to: fd.get('date_to') || fd.get('date_from'), note: fd.get('note') };
            return api('POST', 'absences', b).then(function (x) {
              toast('Збережено');
              return viewKomanda().then(function () { if (x.warnings && x.warnings.length) { warnDlg(x.warnings); return 'keep'; } });
            });
          });
        },
        offNote: function (el) { dlg.querySelector('[name=note]').value = el.dataset.v; dlg.querySelectorAll('.pill').forEach(function (p) { p.classList.toggle('on', p === el); }); },
        delOff: function (el) { confirmDlg('Прибрати ці вихідні?', 'Прибрати', function () { return api('DELETE', 'absences/' + el.dataset.id).then(function () { viewKomanda(); }); }); }
      };
      var canEdit = function (a) { return money() || a.user_id === ME.user.id; };
      app.innerHTML = page(top('Команда', '#/more', 'Одна база на всіх — заявки бачать усі') +
        '<div class="list">' + t.users.map(function (u) {
          var extra = [ROLE[u.role], u.phone, money() && u.pay_type && u.pay_type !== 'none' ? payText(u) : '', u.field ? '' : 'не їздить на виклики'].filter(Boolean).join(' · ');
          return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left' + (owner ? '' : ';cursor:default') + '" data-act="user" data-id="' + u.id + '">' +
            '<span style="width:42px;height:42px;flex:none;border-radius:50%;background:' + esc(u.color) + ';color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">' + esc(u.name[0] || '?') + '</span>' +
            '<span class="grow"><span class="t">' + esc(u.name) + (u.id === ME.user.id ? ' (ви)' : '') + '</span><span class="s">' + esc(extra) + '</span></span>' + (owner ? icon('right', 18, '#5B6470') : '') + '</button>';
        }).join('') + t.invites.map(function (i) {
          return '<div class="li"><span style="width:42px;height:42px;flex:none;border-radius:50%;background:var(--blue-soft);color:var(--blue);display:flex;align-items:center;justify-content:center;font-weight:800">?</span><span class="grow"><span class="t">' + esc(i.name || 'Запрошення') + '</span><span class="s" style="color:var(--accent-ink);font-weight:700">' + ROLE[i.role] + ' · чекає</span></span>' +
            '<button type="button" class="btn sm" data-act="share" data-t="' + esc(i.token) + '">Надіслати</button><button type="button" class="icon-btn" style="border:0" data-act="delInv" data-t="' + esc(i.token) + '" aria-label="Скасувати запрошення">' + icon('trash', 18) + '</button></div>';
        }).join('') + '</div>' +
        (owner ? '<button type="button" class="btn primary big block" data-act="invite">' + icon('plus', 20) + 'Запросити колегу</button><p class="hint">Колега відкриє посилання, задасть пароль — і одразу бачить свої виклики. Натисніть на людину, щоб задати роль, ставку (за годину або % від робіт) і чи їздить вона на виклики.</p>' : '') +
        '<section class="section"><div class="row-between"><span class="label">Вихідні й відпустки</span><button type="button" class="btn sm" data-act="addOff">' + icon('plus', 16) + 'Додати</button></div>' +
        (soon.length ? '<div class="list">' + soon.map(function (a) {
          var now = a.date_from <= today;
          return '<div class="li"><span class="dot" style="background:' + esc(a.color) + '"></span><span class="grow"><span class="t">' + esc(a.name) + '</span><span class="s">' + shortDate(a.date_from) + (a.date_to !== a.date_from ? ' – ' + shortDate(a.date_to) : '') + (a.note ? ' · ' + esc(a.note) : '') + '</span></span>' +
            (now ? '<span class="chip warn">зараз</span>' : '') + (canEdit(a) ? '<button type="button" class="icon-btn" style="border:0;min-width:36px" data-act="delOff" data-id="' + a.id + '" aria-label="Прибрати">×</button>' : '') + '</div>';
        }).join('') + '</div>' : '<div class="empty">Ніхто не у відпустці. Додайте вихідні заздалегідь — програма попередить, якщо на ці дні є виклики, а сайт не прийме більше записів, ніж є людей.</div>') + '</section>');
    });
  }

  // ---------- settings ----------
  function b64uToU8(s) { var b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, function (c) { return c.charCodeAt(0); }); }
  function pushState() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return Promise.resolve('unsupported');
    // getRegistration() resolves even when the service worker is not running (ready would wait forever)
    return navigator.serviceWorker.getRegistration('/app/').then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; })
      .then(function (s) { return s ? 'on' : 'off'; }, function () { return 'off'; });
  }
  function viewSettings() {
    return Promise.all([money() ? api('GET', 'settings') : Promise.resolve(null), pushState()]).then(function (r) {
      var s = r[0], push = r[1];
      ACT = {
        push: function () {
          if (push === 'on') {
            return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
              return sub && api('POST', 'push/unsubscribe', { endpoint: sub.endpoint }).then(function () { return sub.unsubscribe(); });
            }).then(function () { toast('Сповіщення вимкнено'); viewSettings(); });
          }
          if (!ME.vapid) throw new Error('Сповіщення ще не налаштовані на сервері (див. README, крок «Сповіщення»)');
          return Notification.requestPermission().then(function (p) {
            if (p !== 'granted') throw new Error('Телефон не дав дозвіл на сповіщення');
            return navigator.serviceWorker.ready;
          }).then(function (reg) {
            return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToU8(ME.vapid) });
          }).then(function (sub) { return api('POST', 'push/subscribe', { endpoint: sub.endpoint }); }).then(function () {
            toast('Сповіщення увімкнено'); viewSettings();
          });
        },
        lang: function (el) {
          var l = el.dataset.v;
          if (l === I18N.lang) return;
          return api('PATCH', 'me', { lang: l }).then(function () { ME.user.lang = l; I18N.set(l); });
        },
        testPush: function () { return api('POST', 'push/test').then(function (r) { toast(r.sent ? 'Надіслано — зачекайте кілька секунд' : 'Немає підписаних телефонів'); }); },
        install: function () { if (installPrompt) { installPrompt.prompt(); installPrompt = null; } },
        pass: function () {
          openDlg('<form><h2>Новий пароль</h2>' + fld('Пароль (мін. 6 символів)', 'password', '', 'password', 'required minlength="6" autocomplete="new-password"') + dlgButtons() + '</form>', function (fd) {
            return api('POST', 'auth/password', { password: fd.get('password') }).then(function () { toast('Пароль змінено'); });
          });
        },
        logout: function () { return api('POST', 'auth/logout').then(function () { ME = null; go('#/login'); }); },
        logoDel: function () { return api('PATCH', 'settings', { logo: '' }).then(function (ns) { ME.settings = ns; viewSettings(); }); },
        brand: function () { return api('PATCH', 'settings', { brand: $('#brandIn').value }).then(function (ns) { ME.settings = ns; toast('Колір збережено'); }); },
        normsTable: function () {
          window.VI_NORMS.normsDlg(function (o) { return api('PATCH', 'settings', { norms: o }).then(function (ns) { ME.settings = ns; toast('Норми збережено'); }); });
        },
        normsCal: function () {
          return window.VI_NORMS.calibrationDlg(function (k) {
            return api('PATCH', 'settings', { norm_k: String(k) }).then(function (ns) { ME.settings = ns; dlg.close(); toast('Коефіцієнт ' + String(k).replace('.', ',') + ' збережено'); viewSettings(); });
          });
        }
      };
      var html = top('Налаштування', '#/more', ME.user.name + ' · ' + ROLE[ME.user.role]);
      html += '<section class="card"><b>Мова програми</b><span class="small muted">Для вас на всіх телефонах. Документи для клієнтів завжди чеською.</span>' + langSwitch() + '</section>';
      html += '<section class="card"><div class="row-between" style="align-items:center"><span><b>Сповіщення на телефон</b><br><span class="small muted">' +
        (push === 'unsupported' ? 'Цей браузер не підтримує. Встановіть програму на головний екран у Chrome.' : 'Нова заявка з сайту, передані виклики') + '</span></span>' +
        (push !== 'unsupported' ? '<button type="button" class="switch" role="switch" aria-checked="' + (push === 'on') + '" aria-label="Сповіщення" data-act="push"></button>' : '') + '</div>' +
        (push === 'on' ? '<button type="button" class="btn sm" data-act="testPush">Перевірити сповіщення</button>' : '') + '</section>';
      if (installPrompt) html += '<button type="button" class="btn primary big block" data-act="install">' + icon('plus', 20) + 'Встановити на телефон</button>';
      if (s) {
        html += '<form id="sf" class="section"><span class="label">Дані фірми (для фактур і QR)</span>' +
          fld('Назва фірми', 'firm', s.firm) + fld('Імʼя та прізвище', 'owner_name', s.owner_name) +
          '<div class="grid2">' + fld('IČO', 'ico', s.ico, 'text', 'inputmode="numeric"') + fld('Гарантія, міс.', 'warranty', s.warranty, 'number', 'inputmode="numeric"') + '</div>' +
          fld('Термін оплати фактури (splatnost), днів', 'due_days', s.due_days == null || s.due_days === '' ? '14' : s.due_days, 'number', 'inputmode="numeric" min="0" max="120"') +
          fld('Адреса (сідло)', 'address', s.address) +
          '<div class="grid2">' + fld('Телефон', 'phone', s.phone, 'tel') + fld('E-mail', 'email', s.email, 'email') + '</div>' +
          fld('IBAN для QR-оплати', 'iban', s.iban, 'text', 'placeholder="CZ65 0800 0000 1920 0014 5399" autocapitalize="characters"') +
          fld('Номер рахунку як показувати', 'account', s.account, 'text', 'placeholder="19-2000145399/0800"') +
          fld('Посилання на відгуки Google', 'review_link', s.review_link, 'url', 'placeholder="https://g.page/r/…/review"') +
          '<label class="check"><input type="checkbox" name="dph"' + (s.dph === '1' ? ' checked' : '') + '> Я платник DPH</label>' +
          fld('Посвідчення для випробувань тиском (tlaková zkouška), необовʼязково', 'tech_cert', s.tech_cert, 'text', 'placeholder="Напр.: osvědčení č. …"') +
          '<p class="err" id="e"></p><button class="btn dark big">Зберегти дані фірми</button></form>' +
          '<section class="card"><span class="label">Логотип і колір на документах</span>' +
          (s.logo ? '<img src="' + esc(s.logo) + '" alt="Логотип" style="max-width:200px;max-height:80px;object-fit:contain">' : '<span class="small muted">Логотипу ще немає — на rozpočet, фактурі й протоколі буде лише назва фірми.</span>') +
          '<div class="btns"><label class="btn">' + icon('cam', 18) + (s.logo ? 'Змінити логотип' : 'Додати логотип') + '<input type="file" accept="image/*" id="logoIn" hidden></label>' + (s.logo ? '<button type="button" class="btn danger" data-act="logoDel">Прибрати</button>' : '') + '</div>' +
          '<label class="f">Колір фірми<input type="color" id="brandIn" value="' + esc(s.brand || '#C2410C') + '" style="height:48px;padding:4px"></label>' +
          '<button type="button" class="btn" data-act="brand">Зберегти колір</button>' +
          '<span class="hint">Логотип зменшую до 400×160 пікселів. Колір — для заголовків і кнопок у документах для клієнта.</span></section>';
        var bDays = String(s.booking_days == null ? '1,2,3,4,5,6' : s.booking_days).split(',');
        html += '<form id="bk" class="section"><span class="label">Онлайн-запис на сайті</span>' +
          '<label class="check"><input type="checkbox" name="booking_on"' + (s.booking_on === '0' ? '' : ' checked') + '> Клієнт може вибрати час у формі на сайті</label>' +
          '<span class="small muted">Робочі дні</span><div class="wdays">' +
          DAYS.slice(1).concat(DAYS[0]).map(function (n, i) { return '<label class="check"><input type="checkbox" name="bday" value="' + (i + 1) + '"' + (bDays.indexOf(String(i + 1)) >= 0 ? ' checked' : '') + '> ' + n + '</label>'; }).join('') + '</div>' +
          fld('Часові вікна (години)', 'booking_windows', s.booking_windows == null ? '8-10, 10-12, 13-15, 15-17' : s.booking_windows, 'text', 'placeholder="8-10, 10-12, 13-15, 15-17"') +
          '<div class="grid2">' + fld('Днів наперед', 'booking_ahead', s.booking_ahead || '7', 'number', 'inputmode="numeric" min="1" max="30"') +
          fld('Заявок на одне вікно', 'booking_capacity', s.booking_capacity || '1', 'number', 'inputmode="numeric" min="1" max="10"') + '</div>' +
          '<span class="hint">Заявок на одне вікно — стільки, скільки людей їздить на виклики (двоє — поставте 2). Коли в когось вихідний (Ще → Команда), сайт сам пропонує на одне місце менше.</span>' +
          fld('Мінімум годин до початку вікна', 'booking_lead', s.booking_lead == null ? '2' : s.booking_lead, 'number', 'inputmode="numeric" min="0" max="48"') +
          '<span class="hint">Вікно зайняте, якщо в календарі вже є виклик у цей час, тож плануйте виклики в програмі. Час із сайту — це побажання клієнта: заявка приходить як нова, і час ви підтверджуєте дзвінком.</span>' +
          '<p class="err" id="be"></p><button class="btn dark big">Зберегти запис</button></form>';
        html += '<form id="nf" class="section"><span class="label">Ставка й нормо-години (кошторис за шаблоном і з розрахунку)</span>' +
          '<div class="grid2">' + fld('Ставка за годину, Kč', 'hour_rate', s.hour_rate || '', 'number', 'inputmode="numeric" min="0" placeholder="' + window.VI_NORMS.DEFAULT_RATE + '"') +
          fld('Коефіцієнт норм', 'norm_k', s.norm_k || '', 'number', 'inputmode="decimal" step="0.05" min="0.5" max="2" placeholder="1"') + '</div>' +
          '<span class="hint">Ціна роботи = нормо-години × ставка × коефіцієнт. Коефіцієнт більше 1 — ваша бригада працює довше за норму, менше 1 — швидше.</span>' +
          '<div class="btns"><button type="button" class="btn" data-act="normsTable">' + icon('edit', 18) + 'Таблиця норм</button><button type="button" class="btn" data-act="normsCal">' + icon('clock', 18) + 'Звірити з реальним часом</button></div>' +
          '<p class="err" id="ne"></p><button class="btn dark big">Зберегти ставку</button></form>';
      }
      html += '<div class="list"><a class="li" href="#/katalog">' + icon('calc', 20, '#1D5FA8') + '<span class="grow t">Прайс</span>' + icon('right', 18, '#5B6470') + '</a>' +
        '<a class="li" href="#/komanda">' + icon('users', 20, '#1D5FA8') + '<span class="grow t">Команда</span>' + icon('right', 18, '#5B6470') + '</a>' +
        (ME.user.role === 'owner' ? '<a class="li" href="/api/app/backup" download>' + icon('download', 20, '#1D5FA8') + '<span class="grow t">Завантажити резервну копію<br><span class="small muted">Усі заявки, клієнти, прайс і склад одним файлом</span></span></a>' : '') +
        '<button type="button" class="li" style="width:100%;border:0;background:#fff;text-align:left" data-act="pass">' + icon('lock', 20, '#1D5FA8') + '<span class="grow t">Змінити пароль</span></button>' +
        '<button type="button" class="li" style="width:100%;border:0;background:#fff;text-align:left;color:#B42318" data-act="logout">' + icon('out', 20) + '<span class="grow t">Вийти</span></button></div>';
      app.innerHTML = page(html);
      var li = $('#logoIn');
      if (li) li.onchange = function () {
        var file = li.files[0]; if (!file) return;
        var img = new Image(), url = URL.createObjectURL(file);
        img.onload = function () {
          var k = Math.min(1, 400 / img.width, 160 / img.height), c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var data = /png|svg|webp/.test(file.type) ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9);
          URL.revokeObjectURL(url);
          api('PATCH', 'settings', { logo: data }).then(function (ns) { ME.settings = ns; toast('Логотип збережено'); viewSettings(); }).catch(function (e) { toast(e.message); });
        };
        img.src = url;
      };
      var f = $('#sf');
      if (f) f.onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(f), b = {};
        fd.forEach(function (v, k) { b[k] = v; });
        b.dph = fd.get('dph') ? '1' : '0';
        api('PATCH', 'settings', b).then(function (ns) { ME.settings = ns; toast('Збережено'); }).catch(function (err) { $('#e').textContent = err.message; });
      };
      var nf = $('#nf');
      if (nf) nf.onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(nf);
        api('PATCH', 'settings', { hour_rate: String(fd.get('hour_rate') || '').trim(), norm_k: String(fd.get('norm_k') || '').trim().replace(',', '.') })
          .then(function (ns) { ME.settings = ns; toast('Ставку збережено'); viewSettings(); }).catch(function (err) { $('#ne').textContent = err.message; });
      };
      var bk = $('#bk');
      if (bk) bk.onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(bk);
        var b = {
          booking_on: fd.get('booking_on') ? '1' : '0',
          booking_days: fd.getAll('bday').join(','),
          booking_windows: String(fd.get('booking_windows') || '').trim(),
          booking_ahead: String(fd.get('booking_ahead') || '7'),
          booking_capacity: String(fd.get('booking_capacity') || '1'),
          booking_lead: String(fd.get('booking_lead') || '0')
        };
        if (b.booking_on === '1' && !/\d\s*[-–]\s*\d/.test(b.booking_windows)) { $('#be').textContent = 'Вкажіть вікна у форматі 8-10, 10-12'; return; }
        if (b.booking_on === '1' && !b.booking_days) { $('#be').textContent = 'Виберіть хоча б один робочий день'; return; }
        $('#be').textContent = '';
        api('PATCH', 'settings', b).then(function (ns) { ME.settings = ns; toast('Запис збережено'); }).catch(function (err) { $('#be').textContent = err.message; });
      };
    });
  }

  // ---------- router ----------
  var ROUTES = [
    [/^#\/login$/, viewLogin, { auth: false }],
    [/^#\/register$/, viewRegister, { auth: false }],
    [/^#\/?$/, viewHome, { tab: 'home' }],
    [/^#\/zayavky$/, viewZayavky, { tab: 'zayavky' }],
    [/^#\/job\/new$/, viewJobNew, { tab: 'zayavky' }],
    [/^#\/job\/(\d+)$/, viewJob, { tab: 'zayavky' }],
    [/^#\/job\/(\d+)\/estimate$/, viewEstimate, { tab: 'zayavky' }],
    [/^#\/job\/(\d+)\/akt$/, viewAkt, { tab: 'zayavky' }],
    [/^#\/job\/(\d+)\/pay$/, viewPay, { tab: 'zayavky' }],
    [/^#\/job\/(\d+)\/protokol\/(\w+)$/, viewProtokol, { tab: 'zayavky' }],
    [/^#\/klienty$/, viewClients, { tab: 'klienty' }],
    [/^#\/klient\/(\d+)$/, viewClient, { tab: 'klienty' }],
    [/^#\/sklad$/, viewSklad, { tab: 'sklad' }],
    [/^#\/more$/, viewMore, { tab: 'more' }],
    [/^#\/karta$/, viewKarta, { tab: 'more' }],
    [/^#\/servis$/, viewServis, { tab: 'more' }],
    [/^#\/zvit$/, viewZvit, { tab: 'more' }],
    [/^#\/kasa$/, viewKasa, { tab: 'more' }],
    [/^#\/borhy$/, viewBorhy, { tab: 'more' }],
    [/^#\/vytraty$/, viewVytraty, { tab: 'more' }],
    [/^#\/zarplata$/, viewZarplata, { tab: 'more' }],
    [/^#\/zhurnal$/, viewZhurnal, { tab: 'more' }],
    [/^#\/koshyk$/, viewKoshyk, { tab: 'more' }],
    [/^#\/web$/, viewWeb, { tab: 'more' }],
    [/^#\/dovidnyk$/, viewDovidnyk, { tab: 'more' }],
    [/^#\/katalog$/, viewKatalog, { tab: 'more' }],
    [/^#\/komanda$/, viewKomanda, { tab: 'more' }],
    [/^#\/settings$/, viewSettings, { tab: 'more' }],
    [/^#\/vypocet$/, function (q) { return scriptsReady().then(function () { return window.VI_CALC(q); }); }, { tab: 'more' }]
  ];

  function refreshMe() { return api('GET', 'me').then(function (m) { ME = m; syncLang(); }); }

  function render() {
    var id = ++renderId;
    window.onbeforeunload = null;
    if (dlg.open) dlg.close();
    var parts = (location.hash || '#/').split('?');
    var path = parts[0], q = new URLSearchParams(parts[1] || '');
    var r = ROUTES.find(function (x) { return x[0].test(path); }) || ROUTES[2];
    var opts = r[2] || {};
    var ready = opts.auth === false || ME ? Promise.resolve() : refreshMe();
    return ready.then(function () {
      if (id !== renderId) return;
      tabbar.hidden = opts.auth === false;
      document.body.classList.toggle('nav', opts.auth !== false);
      if (opts.auth !== false) renderTabbar(opts.tab, path);
      var m = path.match(r[0]);
      return r[1].apply(null, [q].concat(m.slice(1))).then(function () { if (id === renderId) window.scrollTo(0, 0); });
    }).catch(function (err) {
      if (id !== renderId || /Потрібно увійти/.test(err.message)) return;
      app.innerHTML = page('<div class="empty">' + esc(err.message) + '</div><button type="button" class="btn block" onclick="location.reload()">Спробувати ще раз</button>');
    });
  }

  function scriptsReady() {
    return document.readyState === 'loading' ? new Promise(function (ok) { document.addEventListener('DOMContentLoaded', ok, { once: true }); }) : Promise.resolve();
  }

  // Shared helpers for calc.js (calculator screen)
  window.VI = {
    api: api, esc: esc, kc: kc, icon: icon, page: page, top: top, fld: fld, seg: seg, toast: toast, go: go,
    openDlg: openDlg, dlgButtons: dlgButtons, confirmDlg: confirmDlg, shareDlg: shareDlg, dlg: dlg, app: app,
    setAct: function (a) { ACT = a; }, getAct: function () { return ACT; }, me: function () { return ME; }, calcList: calcList, money: money, shortDate: shortDate, timeOf: timeOf, zatopPlan: zatopPlan,
    t: I18N.t, lang: I18N.lang
  };

  window.addEventListener('hashchange', render);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installPrompt = e; });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(function () {});
  // The first screen waits for all scripts: on a slow network the login check can answer
  // before calc.js (≈ 0,5 MB) has arrived, and the calculator opened by a link would be missing.
  // In Czech it also waits for the dictionary, so the first screen is not shown in Ukrainian for a moment.
  Promise.all([scriptsReady(), I18N.ready]).then(render);
})();
