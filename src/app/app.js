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

  var DAYS = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  var DAYS_FULL = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];
  var MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
  var MONTHS_NOM = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
  var STATUS = { 'new': 'Нова', planned: 'Заплановано', done: 'Виконано', paid: 'Оплачено', cancel: 'Скасовано' };
  var ROLE = { owner: 'Власник', partner: 'Партнер', master: 'Майстер' };

  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseYmd(s) { var p = String(s).slice(0, 10).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function monday(d) { var x = new Date(d); var wd = (x.getDay() + 6) % 7; return addDays(x, -wd); }
  function timeOf(s) { return s && s.length >= 16 ? s.slice(11, 16) : ''; }
  function dayLabel(s) { var d = parseYmd(s); return DAYS_FULL[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  function shortDate(s) { if (!s) return ''; var d = parseYmd(s); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear(); }
  function czWhen(s) { if (!s) return ''; var d = parseYmd(s); return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear() + (timeOf(s) ? ', ' + timeOf(s) : ''); }
  function phoneIntl(p) { var d = String(p || '').replace(/\D/g, ''); if (d.length === 9) d = '420' + d; return d; }
  function money() { return ME && (ME.user.role === 'owner' || ME.user.role === 'partner'); }
  function worker(id) { return (ME.team || []).find(function (u) { return u.id === id; }); }
  function firm() { return (ME && ME.settings && ME.settings.firm) || 'Váš Instalatér'; }
  function mapsUrl(addr) { return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(addr || ''); }
  function go(h) { if (location.hash === h) render(); else location.hash = h; }
  function desk() { return window.matchMedia('(min-width: 1024px)').matches; }   // same breakpoint as app.css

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
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'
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
        if (!r.ok) throw new Error((j && j.error) || ('Помилка ' + r.status));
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
    var tools = [['#/vypocet', 'calc', 'Розрахунок'], ['#/karta', 'pin', 'Карта'], ['#/servis', 'bell', 'Сервіс']];
    if (money()) tools.push(['#/zvit', 'chart', 'Звіт']);
    tools.push(['#/dovidnyk', 'book', 'Довідник'], ['#/katalog', 'doc', 'Прайс'], ['#/komanda', 'users', 'Команда']);
    var link = function (href, ic, label, on, cls) {
      return '<a href="' + href + '" class="' + (cls || '') + (on ? ' on' : '') + '"' + (on ? ' aria-current="page"' : '') + '>' + icon(ic) + label + '</a>';
    };
    tabbar.innerHTML =
      '<div class="sb-brand"><div class="logo">' + icon('drop') + '</div><div><b>' + esc(firm()) + '</b><span>' + esc(ME.user.name) + '</span></div></div>' +
      '<a class="sb-new" href="#/job/new">' + icon('plus', 20) + 'Нова заявка</a>' +
      t.map(function (x) { return link(x[1], x[2], x[3], x[0] === tab, x[0] === 'more' ? 't-more' : ''); }).join('') +
      '<div class="sb-extra"><span class="sb-label">Інструменти</span>' + tools.map(function (x) { return link(x[0], x[1], x[2], path === x[0]); }).join('') + '</div>' +
      link('#/settings', 'gear', 'Налаштування', path === '#/settings', 'sb-set');
  }

  // ---------- dialogs ----------
  function openDlg(html, onSubmit) {
    dlg.innerHTML = html;
    if (!dlg.open) dlg.showModal();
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
    openDlg('<div class="in"><h2>' + esc(title) + '</h2><div class="bubble">' + esc(full) + '</div>' +
      '<div class="grid2">' +
      '<a class="btn" href="sms:' + (ph ? '+' + ph : '') + '?body=' + encodeURIComponent(full) + '">' + icon('send', 18) + 'SMS</a>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent(full) + '">' + icon('wa', 18) + 'WhatsApp</a>' +
      (view ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(view) + '">' + icon('doc', 18) + 'Переглянути</a>' : '') +
      '<button type="button" class="btn" data-act="copyText" data-text="' + esc(full) + '">' + icon('copy', 18) + 'Копіювати</button>' +
      (navigator.share ? '<button type="button" class="btn" data-act="shareText" data-text="' + esc(full) + '">' + icon('link', 18) + 'Поділитись</button>' : '') +
      '</div><button type="button" class="btn dark" data-close>Готово</button></div>');
  }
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
    if (fn) { e.preventDefault(); Promise.resolve(fn(a, e)).catch(function (err) { toast(err.message); }); }
  });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });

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
    r.lang = 'uk-UA';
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
    onway: function (l) {
      return { cz: 'Dobrý den, jsem na cestě, budu u Vás asi za 20 minut. ' + firm(),
        ua: 'Добрий день! Я вже їду, буду приблизно за 20 хвилин. ' + firm(),
        en: 'Hello, I am on my way and will be there in about 20 minutes. ' + firm() }[l];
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
    service: function (l, what) {
      return { cz: 'Dobrý den, blíží se termín pravidelného servisu (' + what + '). Můžeme se domluvit na termínu? ' + firm(),
        ua: 'Добрий день! Наближається час планового обслуговування (' + what + '). Домовимось про зручний час? ' + firm(),
        en: 'Hello, it is time for regular service (' + what + '). Shall we arrange a date? ' + firm() }[l];
    }
  };

  // ======================================================================
  // SCREENS
  // ======================================================================

  // ---------- login / register ----------
  function authShell(inner) {
    return '<div class="auth-hero"><div class="logo">' + icon('drop', 32) + '</div><b style="font-size:24px">Váš Instalatér</b><span class="muted" style="color:#C9CFD6">Заявки, кошториси й рахунки в одному місці</span></div>' + page(inner, 'nonav');
  }

  function viewLogin() {
    return api('GET', 'auth/state').then(function (st) {
      if (st.loggedIn) { go('#/'); return; }
      if (!st.hasUsers) { go('#/register'); return; }
      ACT = {};
      app.innerHTML = authShell(
        '<form id="f" class="section">' +
        fld('Телефон або e-mail', 'login', '', 'text', 'autocomplete="username" required') +
        fld('Пароль', 'password', '', 'password', 'autocomplete="current-password" required') +
        '<p class="err" id="e"></p><button class="btn primary big block">Увійти</button>' +
        '<p class="hint">Колега отримує посилання для реєстрації від власника (Ще → Команда).</p></form>');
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
      ACT = {};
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
        (owner ? '' : '<a class="btn block" href="#/login">Вже є акаунт — увійти</a>') + '</form>');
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
  function jobRow(j, showDate) {
    var w = j.worker_id && worker(j.worker_id);
    return '<a class="li" href="#/job/' + j.id + '"><span class="bar" style="background:' + (j.status === 'new' ? 'var(--accent)' : w ? w.color : 'var(--line)') + '"></span>' +
      '<span class="time">' + (timeOf(j.start_at) || '—') + '</span><span class="grow"><span class="t">' + esc(j.title || 'Виклик') + '</span>' +
      '<span class="s">' + esc([j.client_name, j.address].filter(Boolean).join(' · ')) + (showDate && j.start_at ? ' · ' + shortDate(j.start_at) : '') + (w ? ' · ' + esc(w.name) : '') + '</span></span>' +
      (j.status !== 'planned' ? chip(j.status) : '') + icon('right', 18, '#5B6470') + '</a>';
  }

  function freshCard(j) {
    return '<a class="card alert" style="text-decoration:none;color:inherit" href="#/job/' + j.id + '"><div class="row-between"><b style="font-size:16px">' + esc(j.client_name || 'Клієнт') + '</b>' +
      (j.urgent ? '<span class="chip new">ТЕРМІНОВО</span>' : '<span class="chip new">' + (j.source === 'web' ? 'З САЙТУ' : 'НОВА') + '</span>') + '</div>' +
      '<div><div>' + esc(j.title || '') + '</div><div class="small muted">' + esc(j.address || '') + (j.client_photos ? ' · ' + j.client_photos + ' фото' : '') + '</div></div></a>';
  }

  function viewHome() {
    return api('GET', 'dashboard?date=' + ymd(new Date())).then(function (d) {
      var u = ME.user, now = new Date(), h = now.getHours();
      var hello = h < 11 ? 'Доброго ранку' : h < 18 ? 'Добрий день' : 'Добрий вечір';
      var planned = d.today.filter(function (j) { return j.status === 'planned'; });
      var first = planned[0];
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
      var html = '<header class="top m-only"><div class="brand grow"><div class="logo">' + icon('drop') + '</div><div><b>' + esc(firm()) + '</b><div class="sub">' + esc(DAYS_FULL[now.getDay()].replace(/^./, function (c) { return c.toUpperCase(); }) + ', ' + now.getDate() + ' ' + MONTHS[now.getMonth()]) + '</div></div></div>' +
        '<a class="icon-btn" href="#/settings" aria-label="Налаштування">' + icon('gear', 20) + '</a></header>' +
        '<section class="section" style="gap:6px"><span class="label d-only">' + esc(DAYS_FULL[now.getDay()] + ', ' + now.getDate() + ' ' + MONTHS[now.getMonth()]) + '</span><h1 style="font-size:28px">' + hello + ', ' + esc(u.name.split(' ')[0]) + '</h1>' +
        '<p class="muted" style="margin:0">' + (d.today.length ? 'Сьогодні викликів: ' + d.today.length + (first ? ', перший о ' + timeOf(first.start_at) : '') : 'На сьогодні викликів немає') + '</p></section>';

      var main = '';
      if (d.fresh.length) {
        main += '<section class="section"' + o(3) + '><h2>Нові заявки <span class="chip new">' + d.fresh.length + '</span></h2><div class="cards">' + d.fresh.slice(0, desk() ? 4 : 3).map(freshCard).join('') + '</div>' +
          (d.fresh.length > (desk() ? 4 : 3) ? '<a class="btn" href="#/zayavky">Усі нові заявки</a>' : '') + '</section>';
      }
      main += '<section class="section"' + o(4) + '><div class="row-between"><h2>Сьогодні</h2><a href="#/zayavky" style="font-weight:700;text-decoration:none">Календар</a></div>';
      if (first) {
        main += '<article class="card"><div class="row-between"><span style="font-weight:800;font-size:20px">' + timeOf(first.start_at) + '</span>' + (first.urgent ? '<span class="chip new">ТЕРМІНОВО</span>' : '') + '</div>' +
          '<div><a href="#/klient/' + first.client_id + '" style="font-weight:800;font-size:16px;color:var(--ink);text-decoration:none">' + esc(first.client_name || '') + '</a><div class="small muted">' + esc(first.address || '') + '</div></div>' +
          '<div>' + esc(first.title || '') + '</div><div class="btns">' +
          '<a class="btn sm" target="_blank" rel="noopener" href="' + mapsUrl(first.address) + '">' + icon('pin', 18) + 'Маршрут</a>' +
          (first.client_phone ? '<a class="btn sm" href="tel:+' + phoneIntl(first.client_phone) + '">' + icon('phone', 18) + 'Дзвінок</a>' : '') +
          '<a class="btn sm dark" href="#/job/' + first.id + '">Почати</a></div></article>';
      }
      var rest = d.today.filter(function (j) { return j !== first; });
      if (rest.length) main += '<div class="list">' + rest.map(function (j) { return jobRow(j); }).join('') + '</div>';
      if (!d.today.length) main += '<div class="empty">Вільний день. Нові заявки з сайту зʼявляться тут.</div>';
      main += '</section>';

      var side = '<section class="card"' + o(1) + '><div class="row-between" style="align-items:center;gap:12px"><span><b>Сьогодні ще є вільний час</b><br><span class="small muted">' +
        (d.today_free ? 'На сайті видно «Dnes ještě přijedeme». Вимкнеться саме опівночі.' : 'Увімкніть — і на сайті зʼявиться «Dnes ještě přijedeme»') + '</span></span>' +
        '<button type="button" class="switch" role="switch" aria-checked="' + !!d.today_free + '" aria-label="Сьогодні ще є вільний час" data-act="todayFree"></button></div></section>' +
        '<section class="grid2"' + o(2) + '>' +
        '<a class="tile accent" href="#/job/new">' + icon('plus', 24) + 'Нова заявка</a>' +
        '<a class="tile" href="#/job/new?then=estimate">' + icon('calc', 24, '#1D5FA8') + 'Кошторис</a>' +
        '<a class="tile" href="' + (first ? '#/job/' + first.id + '/akt' : '#/zayavky') + '">' + icon('doc', 24, '#1D5FA8') + 'Акт / рахунок</a>' +
        '<a class="tile" href="#/sklad">' + icon('box', 24, '#1D5FA8') + 'Склад</a></section>';
      if (d.low.length) {
        side += '<a class="banner"' + o(5) + ' href="#/sklad">' + icon('alert', 22, '#1D5FA8') + '<span style="flex:1;font-size:14px"><b>Докупити:</b> ' + esc(d.low.map(function (s) { return s.name; }).join(', ')) + '</span>' + icon('right', 18, '#5B6470') + '</a>';
      }
      side += '<section class="grid4"' + o(6) + '>' +
        '<a class="tool" href="#/karta">' + icon('pin', 22, '#1D5FA8') + 'Карта</a>' +
        '<a class="tool" href="#/servis">' + icon('bell', 22, '#1D5FA8') + 'Сервіс' + (d.due ? '<span class="badge">' + d.due + '</span>' : '') + '</a>' +
        (money() ? '<a class="tool" href="#/zvit">' + icon('chart', 22, '#1D5FA8') + 'Звіт</a>' : '<a class="tool" href="#/komanda">' + icon('users', 22, '#1D5FA8') + 'Команда</a>') +
        '<a class="tool" href="#/dovidnyk">' + icon('book', 22, '#1D5FA8') + 'Довідник</a></section>';

      html += '<div class="dash"><div class="col">' + main + '</div><div class="col side">' + side + '</div></div>';
      app.innerHTML = page(html, 'wide');
    });
  }

  // ---------- requests & calendar ----------
  var selDate = ymd(new Date());

  function viewZayavky() {
    var sel = parseYmd(selDate), mon = monday(sel), end = addDays(mon, 7);
    return Promise.all([api('GET', 'jobs?from=' + ymd(mon) + '&to=' + ymd(end)), api('GET', 'jobs?status=new')]).then(function (r) {
      var jobs = r[0], fresh = r[1], today = ymd(new Date());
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
      // Computer: the whole week as seven columns (phone keeps the day strip + one day's list)
      var board = '';
      for (var k = 0; k < 7; k++) {
        var dd = addDays(mon, k), ds = ymd(dd);
        var list = jobs.filter(function (j) { return (j.start_at || '').slice(0, 10) === ds; })
          .sort(function (x, y) { return String(x.start_at).localeCompare(String(y.start_at)); });
        board += '<div class="wk-col' + (ds === today ? ' today' : '') + (ds === selDate ? ' sel' : '') + '"><div class="wk-h"><span><small>' + DAYS[dd.getDay()] + '</small><b>' + dd.getDate() + '</b></span>' +
          '<button type="button" class="wk-add" data-act="newOn" data-d="' + ds + '" aria-label="Нова заявка на ' + esc(dayLabel(ds)) + '">' + icon('plus', 16) + '</button></div>' +
          (list.length ? list.map(function (j) {
            var w = j.worker_id && worker(j.worker_id);
            return '<a class="wk-job' + (j.status === 'cancel' ? ' cancel' : '') + '" href="#/job/' + j.id + '" style="border-left-color:' + (w ? w.color : 'var(--line)') + '"><span class="wk-t"><b>' + (timeOf(j.start_at) || '—') + '</b>' + (j.status !== 'planned' ? chip(j.status) : j.urgent ? '<span class="chip new">!</span>' : '') + '</span>' +
              '<span class="wk-title">' + esc(j.title || 'Виклик') + '</span><span class="wk-s">' + esc(j.client_name || '') + '</span></a>';
          }).join('') : '<span class="wk-free">вільно</span>') + '</div>';
      }
      var html = '<header class="top"><h1 class="grow">Заявки</h1><a class="btn primary" href="#/job/new">' + icon('plus', 18) + 'Нова</a></header>' +
        '<section class="section"><div class="row-between wk-nav"><button type="button" class="icon-btn" data-act="week" data-v="-1" aria-label="Попередній тиждень">' + icon('back', 20) + '</button>' +
        '<button type="button" class="btn sm" data-act="today">' + MONTHS_NOM[sel.getMonth()] + ' ' + sel.getFullYear() + '</button>' +
        '<button type="button" class="icon-btn" data-act="week" data-v="1" aria-label="Наступний тиждень">' + icon('right', 20) + '</button></div><div class="week wk-alt">' + days + '</div></section>';
      if (fresh.length) html += '<section class="section"><h2>Нові заявки <span class="chip new">' + fresh.length + '</span></h2><div class="cards">' + fresh.map(freshCard).join('') + '</div></section>';
      html += '<section class="section wk-alt"><h2>' + (selDate === today ? 'Сьогодні, ' : '') + dayLabel(selDate) + '</h2>' +
        (dayJobs.length ? '<div class="list">' + dayJobs.map(function (j) { return jobRow(j); }).join('') + '</div>' : '<div class="empty">Вільний день — можна записувати клієнтів</div>') + '</section>' +
        '<section class="wk" aria-label="Тиждень">' + board + '</section>';
      app.innerHTML = page(html, 'wide');
    });
  }

  // ---------- new job ----------
  function workerSelect(cur) {
    return '<label class="f">Хто їде<select name="worker_id"><option value="">— ще не вирішено —</option>' + ME.team.map(function (u) {
      return '<option value="' + u.id + '"' + (u.id === cur ? ' selected' : '') + '>' + esc(u.name) + '</option>';
    }).join('') + '</select></label>';
  }

  function viewJobNew(q) {
    var then = q.get('then'), clientId = q.get('client');
    return (clientId ? api('GET', 'clients/' + clientId) : Promise.resolve(null)).then(function (c) {
      ACT = {};
      app.innerHTML = page(top(then === 'estimate' ? 'Новий кошторис' : 'Нова заявка', 'javascript:history.back()') +
        '<form id="f" class="section">' +
        (c ? '<input type="hidden" name="client_id" value="' + c.id + '"><div class="card"><b>' + esc(c.name) + '</b><span class="small muted">' + esc([c.phone, c.address].filter(Boolean).join(' · ')) + '</span></div>' :
          '<div class="grid2">' + fld('Імʼя клієнта', 'client_name', '', 'text', 'required') + fld('Телефон', 'client_phone', '', 'tel', 'placeholder="+420"') + '</div>') +
        fld('Адреса', 'address', c ? c.address : '', 'text', 'placeholder="Вулиця, номер, Praha"') +
        fld('Що сталося', 'title', '', 'text', 'required placeholder="Напр.: тече змішувач"') +
        fld('Подробиці', 'description', '', 'textarea', 'id="desc" rows="3"') + micBtn('#desc') +
        '<div class="grid2">' + fld('Дата', 'date', then === 'estimate' ? '' : selDate, 'date') + fld('Час', 'time', '', 'time') + '</div>' +
        workerSelect(ME.user.role === 'master' ? ME.user.id : null) +
        '<label class="check"><input type="checkbox" name="urgent"> Терміново</label>' +
        '<p class="err" id="e"></p><button class="btn primary big block">' + (then === 'estimate' ? 'Далі — кошторис' : 'Зберегти заявку') + '</button></form>');
      $('#f').onsubmit = function (e) {
        e.preventDefault();
        var fd = new FormData(e.target), b = {};
        fd.forEach(function (v, k) { b[k] = v; });
        b.urgent = !!fd.get('urgent');
        if (b.date && b.time) b.start_at = b.date + 'T' + b.time;
        else if (b.date) b.start_at = b.date + 'T08:00';
        api('POST', 'jobs', b).then(function (r) {
          location.replace('#/job/' + r.id + (then === 'estimate' ? '/estimate' : ''));
        }).catch(function (err) { $('#e').textContent = err.message; });
      };
    });
  }

  // ---------- job detail ----------
  var smsTpl = 'accepted';

  function viewJob(q, id) {
    return api('GET', 'jobs/' + id).then(function (j) {
      var c = j.client || {}, l = lang(c);
      var d = j.start_at ? j.start_at.slice(0, 10) : '', t = timeOf(j.start_at);
      var total = j.work_total + j.mat_total;
      function msgText() { return smsTpl === 'onway' ? MSG.onway(l) : smsTpl === 'remind' ? MSG.remind(l, j.start_at) : MSG.accepted(l, j.start_at || (d ? d + 'T' + (t || '08:00') : '')); }

      ACT = {
        tpl: function (el) { smsTpl = el.dataset.v; viewJob(q, id); },
        schedule: function () {
          var f = $('#sched'), date = f.date.value, time = f.time.value || '08:00';
          if (!date) throw new Error('Вкажіть дату');
          return api('PATCH', 'jobs/' + id, { start_at: date + 'T' + time, worker_id: f.worker_id.value || null }).then(function () { toast('Записано'); selDate = date; viewJob(q, id); });
        },
        saveVoice: function () { return api('PATCH', 'jobs/' + id, { voice_note: $('#vn').value }).then(function () { toast('Нотатку збережено'); }); },
        cancel: function () { confirmDlg('Скасувати цей виклик?', 'Скасувати виклик', function () { return api('PATCH', 'jobs/' + id, { status: 'cancel' }).then(function () { viewJob(q, id); }); }); },
        restore: function () { return api('PATCH', 'jobs/' + id, { status: j.start_at ? 'planned' : 'new' }).then(function () { viewJob(q, id); }); },
        del: function () { confirmDlg('Видалити заявку назавжди разом із фото?', 'Видалити', function () { return api('DELETE', 'jobs/' + id).then(function () { go('#/zayavky'); }); }); },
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
            '<label class="check"><input type="checkbox" name="urgent"' + (j.urgent ? ' checked' : '') + '> Терміново</label>' + dlgButtons() + '</form>', function (fd) {
            return api('PATCH', 'jobs/' + id, { title: fd.get('title'), address: fd.get('address'), description: fd.get('description'), urgent: !!fd.get('urgent') }).then(function () { viewJob(q, id); });
          });
        }
      };

      var clientPhotos = j.photos.filter(function (p) { return p.kind === 'client'; });
      var html = top(c.name || 'Заявка', '#/zayavky', [j.address, '№ ' + j.id].filter(Boolean).join(' · '), '<button type="button" class="icon-btn" data-act="edit" aria-label="Змінити">' + icon('edit', 20) + '</button>') +
        '<div class="chips">' + chip(j.status) + (j.urgent ? '<span class="chip new">ТЕРМІНОВО</span>' : '') + (j.source === 'web' ? '<span class="chip">З сайту</span>' : '') + (total ? '<span class="chip">' + kc(total) + '</span>' : '') + '</div>' +
        '<div class="grid3">' +
        (c.phone ? '<a class="btn" href="tel:+' + phoneIntl(c.phone) + '">' + icon('phone', 18) + 'Дзвінок</a>' : '<span></span>') +
        '<a class="btn" target="_blank" rel="noopener" href="' + mapsUrl(j.address || c.address) + '">' + icon('pin', 18) + 'Маршрут</a>' +
        (c.id ? '<a class="btn" href="#/klient/' + c.id + '">' + icon('users', 18) + 'Клієнт</a>' : '<span></span>') + '</div>' +
        '<section class="card"><span class="label">Що сталося</span><b style="font-size:16px">' + esc(j.title || '') + '</b>' +
        (j.description ? '<p style="margin:0;white-space:pre-line">' + esc(j.description) + '</p>' : '') +
        (clientPhotos.length ? photoGrid(j.photos, 'client', j.id, false, false) : '') + '</section>';

      if (j.status === 'new' || j.status === 'planned') {
        html += '<section class="card"><span class="label">Записати</span><form id="sched" class="section" onsubmit="return false"><div class="grid2">' +
          fld('Дата', 'date', d || selDate, 'date') + fld('Час', 'time', t, 'time') + '</div>' + workerSelect(j.worker_id) +
          '<button type="button" class="btn dark" data-act="schedule">' + (j.start_at ? 'Змінити час' : 'Записати') + '</button></form></section>';
      }

      if (c.phone && (j.status === 'new' || j.status === 'planned')) {
        html += '<section class="section"><span class="label">SMS клієнту</span><div class="chips">' +
          [['accepted', 'Прийнято'], ['onway', 'Їду'], ['remind', 'Нагадування']].map(function (x) { return '<button type="button" class="pill' + (smsTpl === x[0] ? ' on' : '') + '" data-act="tpl" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') +
          '</div><div class="bubble">' + esc(msgText()) + '</div>' + smsLinks(c.phone, msgText()) +
          '<span class="hint">Мова повідомлення — як у клієнта (' + ({ cz: 'чеська', ua: 'українська', en: 'англійська' })[l] + '). Змінити можна в картці клієнта.</span></section>';
      }

      html += '<section class="section"><span class="label">Моя нотатка</span><textarea id="vn" rows="3" placeholder="Напр.: взяти новий бачок Geberit">' + esc(j.voice_note || '') + '</textarea>' +
        '<div class="btns">' + micBtn('#vn', 'Голосом') + '<button type="button" class="btn" data-act="saveVoice">Зберегти</button></div></section>';

      html += workBlock(j);

      if (j.status !== 'cancel') {
        html += '<section class="section"><div class="grid2"><a class="btn big" href="#/job/' + j.id + '/estimate">' + icon('calc', 20) + 'Кошторис</a>' +
          '<a class="btn big primary" href="#/job/' + j.id + '/akt">' + icon('doc', 20) + (j.status === 'done' || j.status === 'paid' ? 'Акт' : 'Завершити') + '</a></div>' +
          (j.status === 'done' || j.status === 'paid' ? '<a class="btn big dark block" href="#/job/' + j.id + '/pay">' + (j.status === 'paid' ? 'Оплачено ✓' : 'До оплати') + '</a>' : '') + '</section>';
        html += '<button type="button" class="btn danger" data-act="cancel">Скасувати виклик</button>';
      } else {
        html += '<div class="btns"><button type="button" class="btn" data-act="restore">Відновити</button>' + (money() ? '<button type="button" class="btn danger" data-act="del">Видалити</button>' : '') + '</div>';
      }
      app.innerHTML = page(html);
    });
  }

  // ---------- time, costs, protocols on a job ----------
  var COST_KIND = { fuel: 'Бензин / дорога', parking: 'Паркування', mat: 'Матеріал (куплений)', tool: 'Інструмент / оренда', other: 'Інше' };
  function minutesOf(tl) { return (tl || []).reduce(function (s, x) { var e = x.end ? Date.parse(x.end) : Date.now(); return s + Math.max(0, (e - Date.parse(x.start)) / 60000); }, 0); }
  function hm(min) { var h = Math.floor(min / 60), m = Math.round(min % 60); return h + ' год ' + pad(m) + ' хв'; }
  function workBlock(j) {
    var tl = j.time_log || [], running = tl.some(function (x) { return !x.end; }), min = minutesOf(tl);
    var html = '<section class="card"><div class="row-between" style="align-items:center"><span class="label" style="margin:0">Час на обʼєкті</span><b style="font-size:18px">' + hm(min) + '</b></div>' +
      '<div class="btns">' + (running ? '<button type="button" class="btn primary" data-act="tStop">■ Зупинити</button>' : '<button type="button" class="btn dark" data-act="tStart">▶ Почати роботу</button>') +
      '<button type="button" class="btn" data-act="tAdd">Додати вручну</button></div>' +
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
    html += '<section class="section"><div class="row-between"><span class="label">Протоколи tlakové zkoušky</span><a class="btn sm" href="#/job/' + j.id + '/protokol/new">' + icon('plus', 16) + 'Новий</a></div>' +
      (ps.length ? '<div class="list">' + ps.map(function (x) {
        return '<a class="li" href="#/job/' + j.id + '/protokol/' + x.id + '"><span class="grow"><span class="t">' + (x.kind === 'heat' ? 'Опалення' : 'Вода') + (x.system ? ' — ' + esc(x.system) : '') + '</span><span class="s">' + shortDate(x.date) + ' · ' + n1(x.p_test) + ' бар</span></span>' +
          '<span class="chip ' + (x.result === 'ok' ? 'done' : 'new') + '">' + (x.result === 'ok' ? 'пройдено' : x.result === 'bad' ? 'не пройшла' : 'чернетка') + '</span></a>';
      }).join('') + '</div>' : '<span class="hint">Перед тим як закрити стіни чи залити стяжку: тиснемо систему й записуємо протокол для клієнта.</span>') + '</section>';
    return html;
  }
  function n1(v) { return v == null || v === '' ? '—' : String(v).replace('.', ','); }
  // presets: values from manufacturer protocols for plastic / multilayer pipes; editable on site
  var PROTO_PRESET = {
    w806: { kind: 'water', ua: 'Вода — пластик/металопластик (ČSN EN 806-4)', test: function (pw) { return 11; }, steps: [['Zkouška těsnosti', 30, 0, 1], ['Zkouška sníženým tlakem', 120, 0, 0.5]] },
    w1988: { kind: 'water', ua: 'Вода — попередня + головна (DIN 1988-2)', test: function (pw) { return pw + 5; }, steps: [['Předběžná zkouška', 60, 0.6, 1], ['Hlavní zkouška', 120, 0.2, 1]] },
    heat: { kind: 'heat', ua: 'Опалення / тепла підлога (ČSN EN 14336)', test: function (pw) { return Math.max(Math.round(pw * 1.3 * 10) / 10, pw + 1); }, steps: [['Tlaková zkouška', 120, 0.2, 1]] }
  };
  function viewProtokol(q, id, pid) {
    return api('GET', 'jobs/' + id).then(function (j) {
      var list = j.protocols || [], isNew = pid === 'new';
      var s = ME.settings || {};
      var p = isNew ? null : list.find(function (x) { return x.id === pid; });
      if (!isNew && !p) { app.innerHTML = page(top('Протокол', '#/job/' + id) + '<div class="empty">Протокол не знайдено.</div>'); return; }
      if (!p) {
        var pre = PROTO_PRESET[q.get('preset') || 'w806'] || PROTO_PRESET.w806, pw = pre.kind === 'heat' ? 1.5 : 6;
        p = { id: Math.random().toString(36).slice(2, 10), preset: q.get('preset') || 'w806', kind: pre.kind, date: ymd(new Date()), system: pre.kind === 'heat' ? 'otopná soustava' : 'studená a teplá voda', material: pre.kind === 'heat' ? 'vícevrstvé PE-X/Al/PE' : 'PPR PN20', medium: 'voda',
          p_work: pw, p_test: pre.test(pw), t_water: 15, t_air: 18, tech: ME.user.name, tech_cert: s.tech_cert || '', client_name: (j.client || {}).name || '',
          steps: pre.steps.map(function (x) { var pt = Math.round(pre.test(pw) * x[3] * 10) / 10; return { name: x[0], min: x[1], max_drop: x[2], p_start: pt, p_end: '' }; }), result: '' };
      }
      var padT, padC;
      function collect() {
        var f = $('#pf'), o = JSON.parse(JSON.stringify(p));
        ['date', 'system', 'material', 'parts', 'medium', 'p_work', 'p_test', 't_water', 't_air', 'note', 'tech', 'tech_cert', 'client_name'].forEach(function (k) { if (f[k]) o[k] = f[k].value; });
        o.steps = o.steps.map(function (x, i) { return { name: f['s' + i + 'n'].value, min: f['s' + i + 'm'].value, p_start: f['s' + i + 'a'].value, p_end: f['s' + i + 'b'].value, max_drop: f['s' + i + 'd'].value }; });
        var all = o.steps.every(function (x) { return x.p_end !== '' && x.p_start !== ''; });
        var pass = o.steps.every(function (x) { return Number(String(x.p_start).replace(',', '.')) - Number(String(x.p_end).replace(',', '.')) <= Number(String(x.max_drop).replace(',', '.')) + 1e-9; });
        o.leak = f.leak.checked ? '1' : '';
        o.result = !all ? '' : pass && !f.leak.checked ? 'ok' : 'bad';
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
        save: function () { var o = collect(); return saveP(o).then(function () { toast(o.result === 'ok' ? 'Збережено — випробування пройдено' : o.result === 'bad' ? 'Збережено — випробування не пройдено' : 'Чернетку збережено'); go('#/job/' + id + '/protokol/' + o.id); }); },
        share: function () {
          var o = collect();
          return saveP(o).then(function () { return api('POST', 'jobs/' + id + '/share'); }).then(function (r) {
            var link = location.origin + '/api/app/public/protokol/' + r.public_token + '/' + o.id;
            var l = lang(j.client), txt = { cz: 'Dobrý den, posíláme protokol o tlakové zkoušce: ' + link + ' ' + firm(), ua: 'Добрий день! Протокол випробування тиском (tlaková zkouška): ' + link + ' ' + firm(), en: 'Hello, here is the pressure test report: ' + link + ' ' + firm() }[l];
            shareDlg('Протокол клієнту', txt, null, link, (j.client || {}).phone);
          });
        },
        del: function () { confirmDlg('Видалити протокол?', 'Видалити', function () { return api('PATCH', 'jobs/' + id, { protocols: list.filter(function (x) { return x.id !== pid; }) }).then(function () { go('#/job/' + id); }); }); },
        clrT: function () { padT && padT.clear(); }, clrC: function () { padC && padC.clear(); }
      };
      var html = top(p.kind === 'heat' ? 'Протокол — опалення' : 'Протокол — вода', '#/job/' + id, ((j.client || {}).name || '') + ' · ' + (j.address || ''));
      if (isNew) html += '<div class="chips">' + Object.keys(PROTO_PRESET).map(function (k) { return '<button type="button" class="pill' + (p.preset === k ? ' on' : '') + '" data-act="preset" data-v="' + k + '">' + PROTO_PRESET[k].ua + '</button>'; }).join('') + '</div>';
      html += '<form id="pf" class="section" onsubmit="return false">' +
        '<section class="card"><span class="label">Що тиснемо</span><div class="grid2">' + fld('Дата', 'date', p.date, 'date') + fld('Середовище', 'medium', p.medium) + '</div>' +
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
        fld('Примітка', 'note', p.note || '', 'textarea') +
        '<section class="card"><span class="label">Підписи</span><div class="grid2">' + fld('Випробування провів', 'tech', p.tech) + fld('Посвідчення / č. osvědčení', 'tech_cert', p.tech_cert || '') + '</div>' +
        '<div class="sign-box" id="sgT"><canvas></canvas><span class="hint">Ваш підпис' + (p.sign_tech ? ' (уже є)' : '') + '</span><button type="button" class="btn sm" data-act="clrT">Очистити</button></div>' +
        fld('Клієнт', 'client_name', p.client_name) +
        '<div class="sign-box" id="sgC"><canvas></canvas><span class="hint">Підпис клієнта' + (p.sign_client ? ' (уже є)' : '') + '</span><button type="button" class="btn sm" data-act="clrC">Очистити</button></div></section>' +
        (p.result ? '<div class="empty" style="' + (p.result === 'ok' ? 'background:#F2FAF5;border-color:#2F7D4F' : '') + '"><b>' + (p.result === 'ok' ? '✓ Випробування пройдено' : '⚠ Випробування не пройдено') + '</b></div>' : '') +
        '<div class="grid2"><button type="button" class="btn dark big" data-act="save">Зберегти</button><button type="button" class="btn primary big" data-act="share">' + icon('send', 20) + 'Клієнту</button></div>' +
        (!isNew ? '<button type="button" class="btn danger" data-act="del">Видалити протокол</button>' : '') +
        '<p class="hint">Протокол для клієнта — чеською, з вашим логотипом і підписами; клієнт може роздрукувати або зберегти PDF. Значення етапів — типові з протоколів виробників труб; перевірте вимоги виробника вашої системи.</p></form>';
      app.innerHTML = page(html);
      padT = signaturePad($('#sgT')); padC = signaturePad($('#sgC'));
    });
  }

  // ---------- estimate ----------
  function viewEstimate(q, id) {
    return Promise.all([api('GET', 'jobs/' + id), api('GET', 'catalog'), api('GET', 'stock')]).then(function (r) {
      var j = r[0], catalog = r[1], stock = r[2];
      var items = j.items.slice();
      var dirty = false;

      function sum(kind) { return items.reduce(function (s, i) { return s + (i.kind === kind ? Math.round(i.price * i.qty) : 0); }, 0); }
      function save() { return api('PATCH', 'jobs/' + id, { items: items }).then(function () { dirty = false; }); }
      function rowHtml(i, idx) {
        return '<div class="li"><span class="grow"><span class="t">' + esc(i.name) + '</span><button type="button" class="price-btn" data-act="price" data-i="' + idx + '">' + esc(i.unit) + ' · ' + kc(i.price) + '</button></span>' +
          '<span class="qty"><button type="button" aria-label="Менше" data-act="dec" data-i="' + idx + '">−</button><span>' + String(i.qty).replace('.', ',') + '</span><button type="button" aria-label="Більше" data-act="inc" data-i="' + idx + '">+</button></span></div>';
      }
      function draw() {
        var works = [], mats = [];
        items.forEach(function (i, idx) { (i.kind === 'mat' ? mats : works).push(rowHtml(i, idx)); });
        var ws = sum('work'), ms = sum('mat');
        app.innerHTML = page(top('Кошторис', '#/job/' + id, [(j.client && j.client.name), j.address].filter(Boolean).join(' · ')) +
          '<section class="section"><span class="label">Роботи</span><div class="list">' + (works.join('') || '<div class="li muted">Ще нічого не додано</div>') +
          '<button type="button" class="btn block" style="border:0;border-top:1px solid var(--line2);border-radius:0" data-act="addWork">' + icon('plus', 18) + 'Додати роботу</button></div></section>' +
          '<section class="section"><span class="label">Матеріали</span><div class="list">' + (mats.join('') || '<div class="li muted">Без матеріалів</div>') +
          '<button type="button" class="btn block" style="border:0;border-top:1px solid var(--line2);border-radius:0" data-act="addMat">' + icon('plus', 18) + 'Додати матеріал</button></div></section>' +
          '<section class="dark-card"><div class="row-between muted"><span>Роботи</span><span>' + kc(ws) + '</span></div><div class="row-between muted"><span>Матеріали</span><span>' + kc(ms) + '</span></div>' +
          '<div class="row-between" style="border-top:1px solid #34404D;padding-top:10px"><span style="font-weight:700">Разом</span><span class="big-num">' + kc(ws + ms) + '</span></div>' +
          '<div class="btns"><button type="button" class="btn" style="background:transparent;color:#fff;border-color:#45515E" data-act="save">Зберегти</button>' +
          '<button type="button" class="btn primary" data-act="send">Rozpočet клієнту</button></div></section>' +
          '<a class="btn big block" href="#/vypocet?job=' + id + '">' + icon('calc', 20) + 'Розрахувати труби й матеріал</a>' +
          '<a class="hint" href="#/katalog" style="text-align:center">Ціни й список робіт — у розділі «Прайс»</a>');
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
        addMat: function () { addFromList('mat'); },
        save: function () { return save().then(function () { toast('Кошторис збережено'); }); },
        send: function () {
          if (!items.length) throw new Error('Кошторис порожній');
          return save().then(function () { return api('POST', 'jobs/' + id + '/share'); }).then(function (r) {
            var link = location.origin + '/api/app/public/rozpocet/' + r.public_token;
            var text = MSG.estimate(lang(j.client), sum('work') + sum('mat'), link);
            openDlg('<div class="in"><h2>Rozpočet клієнту</h2><div class="bubble">' + esc(text) + '</div>' +
              (j.client && j.client.phone ? smsLinks(j.client.phone, text) : '<div class="btns"><a class="btn" href="sms:?body=' + encodeURIComponent(text) + '">SMS</a><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(text) + '">WhatsApp</a></div>') +
              '<div class="btns"><button type="button" class="btn" data-act="copyText" data-text="' + esc(link) + '">' + icon('copy', 18) + 'Копіювати</button><a class="btn" target="_blank" rel="noopener" href="' + esc(link) + '">' + icon('doc', 18) + 'Відкрити PDF</a></div>' +
              '<button class="btn dark" data-close>Готово</button></div>');
          });
        }
      };
      window.onbeforeunload = function () { return dirty ? 'unsaved' : undefined; };
      draw();
    });
  }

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
        openDlg('<div class="in"><h2>Надіслати клієнту</h2><div class="bubble">' + esc(text + ' ' + url) + '</div>' +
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
  var payMethod = 'qr';

  function viewPay(q, id) {
    return api('GET', 'jobs/' + id).then(function (j) {
      var s = ME.settings || {}, total = j.work_total + j.mat_total, c = j.client || {};
      var paid = j.status === 'paid';
      ACT = {
        m: function (el) { payMethod = el.dataset.v; viewPay(q, id); },
        paid: function () { return api('POST', 'jobs/' + id + '/paid', { method: payMethod }).then(function () { toast('Оплату записано'); viewPay(q, id); }); },
        undo: function () { return api('POST', 'jobs/' + id + '/paid', { undo: true }).then(function () { viewPay(q, id); }); }
      };
      var body = '';
      if (payMethod === 'qr') {
        body = !(total > 0) ? '<div class="empty">Сума 0 Kč — спершу заповніть <a href="#/job/' + id + '/estimate">кошторис</a>, тоді зʼявиться QR.</div>'
          : s.iban ? '<div class="qr" role="img" aria-label="QR платба">' + qrSvg(spayd(s.iban, total, j.invoice_no, 'Faktura ' + (j.invoice_no || j.id))) + '</div><p style="margin:0;text-align:center;font-weight:700;color:var(--blue)">Клієнт сканує банківським додатком</p>'
          : (money() ? '<div class="empty">Щоб показувати QR, впишіть номер рахунку (IBAN) у <a href="#/settings">Налаштуваннях</a>.</div>' : '<div class="empty">Власник ще не вписав номер рахунку для QR-оплати.</div>');
      } else if (payMethod === 'cash') body = '<p class="muted" style="text-align:center;margin:0">Готівка: отримайте гроші й позначте нижче.</p>';
      else if (payMethod === 'card') body = '<p class="muted" style="text-align:center;margin:0">Картка: оплата через ваш термінал. Після оплати позначте нижче.</p>';
      else body = '<p class="muted" style="text-align:center;margin:0">Переказ: клієнт платить за реквізитами з фактури (посилання в SMS).</p>';

      var html = top('Оплата', '#/job/' + id, (c.name || '') + (j.invoice_no ? ' · faktura ' + j.invoice_no : '')) +
        seg([['qr', 'QR'], ['cash', 'Готівка'], ['card', 'Картка'], ['transfer', 'Переказ']], payMethod, 'm') +
        '<section class="card" style="align-items:center;text-align:center"><span class="muted">До сплати</span><span style="font-weight:800;font-size:40px">' + kc(total) + '</span>' + body +
        (paid ? '<button type="button" class="btn block" style="background:var(--green-soft);color:var(--green-ink);border-color:var(--green)" data-act="undo">✓ Оплачено — скасувати позначку</button>'
          : '<button type="button" class="btn dark big block" data-act="paid">Позначити як оплачено</button>') + '</section>';
      if (paid) {
        if (s.review_link) {
          var t = MSG.review(lang(c), s.review_link);
          html += '<section class="card alert"><div style="display:flex;gap:8px;align-items:center">' + icon('star', 22, '#B7791F') + '<b style="font-size:16px">Попросити відгук у Google</b></div><div class="bubble">' + esc(t) + '</div>' + (c.phone ? smsLinks(c.phone, t) : '') + '</section>';
        } else if (money()) {
          html += '<div class="empty">Додайте посилання на відгуки Google у <a href="#/settings">Налаштуваннях</a> — і тут зʼявиться кнопка «Попросити відгук».</div>';
        }
        html += '<a class="btn big block" href="#/">На головну</a>';
      }
      app.innerHTML = page(html);
    });
  }

  // ---------- clients ----------
  function viewClients(q) {
    var term = q.get('q') || '';
    return api('GET', 'clients?q=' + encodeURIComponent(term)).then(function (list) {
      ACT = {
        open: function (el) { go(el.dataset.h); },
        add: function () {
          openDlg('<form><h2>Новий клієнт</h2>' + fld('Імʼя', 'name', '', 'text', 'required') + fld('Телефон', 'phone', '', 'tel', 'placeholder="+420"') + fld('E-mail', 'email', '', 'email') + fld('Адреса', 'address', '') + dlgButtons() + '</form>', function (fd) {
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
    return api('GET', 'clients/' + id).then(function (c) {
      var today = ymd(new Date());
      ACT = {
        edit: function () {
          openDlg('<form><h2>Клієнт</h2>' + fld('Імʼя', 'name', c.name, 'text', 'required') + fld('Телефон', 'phone', c.phone, 'tel') + fld('E-mail', 'email', c.email, 'email') + fld('Адреса', 'address', c.address) +
            fld('Нотатка (поверх, код домофону…)', 'note', c.note, 'textarea') +
            '<label class="f">Мова SMS<select name="lang">' + [['cz', 'Чеська'], ['ua', 'Українська'], ['en', 'Англійська']].map(function (x) { return '<option value="' + x[0] + '"' + (c.lang === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
            dlgButtons() + '</form>', function (fd) {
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
        }).join('') + '</div>' : '<div class="empty">Ще не було викликів</div>') + '</section>';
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

  // ---------- more ----------
  function viewMore() {
    ACT = {};
    var items = [['#/karta', 'pin', 'Карта: хто куди їде'], ['#/servis', 'bell', 'Нагадування про сервіс']];
    if (money()) items.push(['#/zvit', 'chart', 'Звіт за місяць']);
    items.unshift(['#/vypocet', 'calc', 'Розрахунок: вода, каналізація, опалення']);
    items.push(['#/dovidnyk', 'book', 'Довідник'], ['#/katalog', 'calc', 'Прайс (роботи й матеріали)'], ['#/komanda', 'users', 'Команда'], ['#/settings', 'gear', 'Налаштування']);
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
      var route = addrs.length ? 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(addrs[addrs.length - 1]) + (addrs.length > 1 ? '&waypoints=' + encodeURIComponent(addrs.slice(0, -1).slice(0, 9).join('|')) : '') : '';
      var who = [['all', 'Всі']].concat(ME.team.map(function (u) { return [u.id, u.name.split(' ')[0]]; }));
      if (jobs.some(function (j) { return !j.worker_id; })) who.push(['none', 'Без майстра']);
      var html = top('Хто куди їде', '#/more', dayLabel(mapDate)) +
        '<div class="row-between"><button type="button" class="icon-btn" data-act="day" data-v="-1" aria-label="Попередній день">' + icon('back', 20) + '</button><b>' + shortDate(mapDate) + '</b><button type="button" class="icon-btn" data-act="day" data-v="1" aria-label="Наступний день">' + icon('right', 20) + '</button></div>' +
        seg(who, mapWho, 'who') +
        (shown.length ? '<div class="list">' + shown.map(function (j, i) {
          var w = j.worker_id && worker(j.worker_id);
          return '<div class="li"><span style="width:30px;height:30px;flex:none;border-radius:50%;background:' + (w ? w.color : '#9AA1A9') + ';color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">' + (i + 1) + '</span>' +
            '<a class="grow" href="#/job/' + j.id + '" style="color:inherit;text-decoration:none"><span class="t">' + timeOf(j.start_at) + ' · ' + esc(j.title || '') + '</span><span class="s">' + esc(j.address || '—') + ' · ' + esc(w ? w.name : 'без майстра') + '</span></a>' +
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
    return api('GET', 'reminders').then(function (list) {
      var today = ymd(new Date());
      ACT = {
        done: function (el) { if (dlg.open) dlg.close(); return api('POST', 'equipment/' + el.dataset.id + '/reminded').then(function (r) { toast(r.next_service ? 'Наступне нагадування: ' + shortDate(r.next_service) : 'Готово'); viewServis(); }); },
        sms: function (el) {
          var e = list.find(function (x) { return x.id === Number(el.dataset.id); });
          var t = MSG.service(e.client_lang || 'cz', e.name);
          openDlg('<div class="in"><h2>' + esc(e.client_name) + '</h2><div class="bubble">' + esc(t) + '</div>' + smsLinks(e.client_phone, t) +
            '<button type="button" class="btn dark" data-act="done" data-id="' + e.id + '">Позначити: нагадав</button></div>');
        }
      };
      app.innerHTML = page(top('Сервіс', '#/more', 'Повторні замовлення без реклами') +
        (list.length ? '<div class="list">' + list.map(function (e) {
          var late = e.next_service < today;
          return '<div class="li"><span class="grow"><span class="t">' + esc(e.name) + '</span><span class="s"><a href="#/klient/' + e.client_id + '" style="color:inherit">' + esc(e.client_name) + '</a> · <b style="color:' + (late ? '#B42318' : 'var(--blue)') + '">' + shortDate(e.next_service) + '</b>' + (e.reminded_at ? ' · нагадано ' + shortDate(e.reminded_at) : '') + '</span></span>' +
            (e.client_phone ? '<button type="button" class="btn sm primary" data-act="sms" data-id="' + e.id + '">Нагадати</button>' : '<button type="button" class="btn sm" data-act="done" data-id="' + e.id + '">Готово</button>') + '</div>';
        }).join('') + '</div>' : '<div class="empty">Найближчі 30 днів нікому не треба нагадувати.</div>') +
        '<p class="hint">Як це працює: у картці клієнта додайте обладнання (бойлер, котел, фільтр) і вкажіть, як часто його обслуговувати. За місяць до терміну клієнт зʼявиться тут.</p>');
    });
  }

  // ---------- monthly report ----------
  var repMonth = new Date().toISOString().slice(0, 7);
  function viewZvit() {
    if (!money()) { app.innerHTML = page(top('Звіт', '#/more') + '<div class="empty">Звіт бачить лише власник.</div>'); return Promise.resolve(); }
    return api('GET', 'report?month=' + repMonth).then(function (r) {
      var y = Number(repMonth.slice(0, 4)), m = Number(repMonth.slice(5, 7));
      ACT = {
        mon: function (el) { var d = new Date(y, m - 1 + Number(el.dataset.v), 15); repMonth = d.getFullYear() + '-' + pad(d.getMonth() + 1); viewZvit(); },
        csv: function () {
          var rows = [['Faktura', 'Datum', 'Zakázka', 'Práce Kč', 'Materiál Kč', 'Celkem Kč', 'Zaplaceno']].concat(r.rows.map(function (x) {
            return [x.invoice_no || '', x.day || '', x.title || '', x.work_total, x.mat_total, x.work_total + x.mat_total, x.paid_at ? 'ano' : 'ne'];
          }));
          var csv = '﻿' + rows.map(function (row) { return row.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
          var a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
          a.download = 'vas-instalater-' + repMonth + '.csv';
          a.click();
        }
      };
      var max = Math.max.apply(null, r.weeks.concat([1]));
      app.innerHTML = page(top('Звіт', '#/more') +
        '<div class="row-between card" style="flex-direction:row;padding:4px;align-items:center"><button type="button" class="icon-btn" style="border:0" data-act="mon" data-v="-1" aria-label="Попередній місяць">' + icon('back', 20) + '</button><b>' + MONTHS_NOM[m - 1] + ' ' + y + '</b><button type="button" class="icon-btn" style="border:0" data-act="mon" data-v="1" aria-label="Наступний місяць">' + icon('right', 20) + '</button></div>' +
        '<section class="dark-card"><span class="muted">Чистими (дохід − матеріали − витрати)</span><span style="font-weight:800;font-size:36px">' + kc(r.net) + '</span>' +
        '<div class="grid3"><span><span class="small muted">Дохід</span><br><b>' + kc(r.income) + '</b></span><span><span class="small muted">Матеріали</span><br><b>' + kc(r.mat) + '</b></span><span><span class="small muted">Викликів</span><br><b>' + r.jobs + '</b></span></div>' +
        '<div class="grid3"><span><span class="small muted">Витрати</span><br><b>' + kc(r.costs || 0) + '</b></span><span><span class="small muted">Годин</span><br><b>' + String(r.hours || 0).replace('.', ',') + '</b></span><span><span class="small muted">За годину</span><br><b>' + (r.perHour != null ? kc(r.perHour) : '—') + '</b></span></div>' +
        (r.unpaid ? '<span class="small" style="color:#FDBA8C">Ще не оплачено: ' + kc(r.unpaid) + '</span>' : '') + '</section>' +
        '<section class="card"><span class="label">Дохід по тижнях</span><div class="bars" role="img" aria-label="Дохід по тижнях: ' + r.weeks.join(', ') + ' Kč">' + r.weeks.map(function (v, i) {
          return '<div><span>' + (v ? Math.round(v / 100) / 10 + 'k' : '') + '</span><span class="b" style="height:' + Math.round(v / max * 110) + 'px"></span><span class="muted">Т' + (i + 1) + '</span></div>';
        }).join('') + '</div></section>' +
        (r.costBy && Object.keys(r.costBy).length ? '<section class="section"><span class="label">Витрати</span><div class="list">' + Object.keys(r.costBy).map(function (k) { return '<div class="li"><span class="grow">' + esc(COST_KIND[k] || k) + '</span><b>' + kc(r.costBy[k]) + '</b></div>'; }).join('') + '</div></section>' : '') +
        (r.top.length ? '<section class="section"><span class="label">Найбільше заробили на</span><div class="list">' + r.top.map(function (t) { return '<div class="li"><span class="grow">' + esc(t.name) + '</span><b>' + kc(t.sum) + '</b></div>'; }).join('') + '</div></section>' : '') +
        '<button type="button" class="btn big block" data-act="csv">' + icon('doc', 20) + 'Вивантажити для бухгалтера (Excel)</button>' +
        '<p class="hint">Рахуються виконані й оплачені роботи за місяць. Години — з кнопки «Почати роботу» в заявці, витрати — з «Витрати по заявці». Файл відкривається в Excel.</p>');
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
    return api('GET', 'team').then(function (t) {
      var owner = ME.user.role === 'owner';
      function shareInvite(tok, name, phone) {
        var link = inviteLink(tok);
        var text = 'Привіт' + (name ? ', ' + name : '') + '! Запрошую в програму ' + firm() + ': ' + link;
        openDlg('<div class="in"><h2>Запрошення</h2><div class="qr" role="img" aria-label="QR-код запрошення">' + qrSvg(link) + '</div><p class="hint" style="text-align:center">Колега сканує QR камерою телефона</p>' +
          '<div class="bubble">' + esc(text) + '</div>' + (phone ? smsLinks(phone, text) : '<div class="btns"><a class="btn" href="sms:?body=' + encodeURIComponent(text) + '">SMS</a><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(text) + '">WhatsApp</a></div>') +
          '<button type="button" class="btn" data-act="copyText" data-text="' + esc(link) + '">' + icon('copy', 18) + 'Копіювати посилання</button><button class="btn dark" data-close>Готово</button></div>');
      }
      ACT = {
        invite: function () {
          openDlg('<form><h2>Запросити колегу</h2>' + fld('Імʼя', 'name', '') + fld('Телефон', 'phone', '', 'tel', 'placeholder="+420"') +
            '<span class="label">Роль</span><label class="check"><input type="radio" name="role" value="master" checked> Майстер — свої виклики, акти, склад. Без грошей і звітів</label>' +
            '<label class="check"><input type="radio" name="role" value="partner"> Партнер — бачить усе, як власник</label>' + dlgButtons('Створити запрошення') + '</form>', function (fd) {
            return api('POST', 'team/invite', { name: fd.get('name'), phone: fd.get('phone'), role: fd.get('role') }).then(function (r) {
              shareInvite(r.token, fd.get('name'), fd.get('phone'));
              return 'keep';
            });
          });
        },
        share: function (el) { var i = t.invites.find(function (x) { return x.token === el.dataset.t; }); shareInvite(i.token, i.name, i.phone); },
        delInv: function (el) { return api('DELETE', 'team/invite/' + el.dataset.t).then(function () { viewKomanda(); }); },
        user: function (el) {
          var u = t.users.find(function (x) { return x.id === Number(el.dataset.id); });
          if (!owner || u.id === ME.user.id) return;
          openDlg('<form><h2>' + esc(u.name) + '</h2><label class="f">Роль<select name="role"><option value="master"' + (u.role === 'master' ? ' selected' : '') + '>Майстер</option><option value="partner"' + (u.role === 'partner' ? ' selected' : '') + '>Партнер</option></select></label>' +
            '<label class="f">Колір на карті<input type="color" name="color" value="' + esc(u.color) + '" style="padding:4px"></label>' +
            dlgButtons('Зберегти', '<button type="button" class="btn danger" data-act="rmUser" data-id="' + u.id + '">Прибрати</button>') + '</form>', function (fd) {
            return api('PATCH', 'team/' + u.id, { role: fd.get('role'), color: fd.get('color') }).then(function () { ME = null; viewKomanda(); });
          });
        },
        rmUser: function (el) { confirmDlg('Прибрати цю людину з команди? Її виклики стануть «без майстра».', 'Прибрати', function () { return api('DELETE', 'team/' + el.dataset.id).then(function () { return refreshMe(); }).then(function () { viewKomanda(); }); }); }
      };
      app.innerHTML = page(top('Команда', '#/more', 'Одна база на всіх — заявки бачать усі') +
        '<div class="list">' + t.users.map(function (u) {
          return '<button type="button" class="li" style="width:100%;border:0;border-bottom:1px solid var(--line2);background:#fff;text-align:left" data-act="user" data-id="' + u.id + '"><span style="width:42px;height:42px;flex:none;border-radius:50%;background:' + esc(u.color) + ';color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">' + esc(u.name[0] || '?') + '</span>' +
            '<span class="grow"><span class="t">' + esc(u.name) + (u.id === ME.user.id ? ' (ви)' : '') + '</span><span class="s">' + ROLE[u.role] + (u.phone ? ' · ' + esc(u.phone) : '') + '</span></span></button>';
        }).join('') + t.invites.map(function (i) {
          return '<div class="li"><span style="width:42px;height:42px;flex:none;border-radius:50%;background:var(--blue-soft);color:var(--blue);display:flex;align-items:center;justify-content:center;font-weight:800">?</span><span class="grow"><span class="t">' + esc(i.name || 'Запрошення') + '</span><span class="s" style="color:var(--accent-ink);font-weight:700">' + ROLE[i.role] + ' · чекає</span></span>' +
            '<button type="button" class="btn sm" data-act="share" data-t="' + esc(i.token) + '">Надіслати</button><button type="button" class="icon-btn" style="border:0" data-act="delInv" data-t="' + esc(i.token) + '" aria-label="Скасувати запрошення">' + icon('trash', 18) + '</button></div>';
        }).join('') + '</div>' +
        (owner ? '<button type="button" class="btn primary big block" data-act="invite">' + icon('plus', 20) + 'Запросити колегу</button><p class="hint">Колега відкриє посилання, задасть пароль — і одразу бачить свої виклики.</p>' : ''));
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
        testPush: function () { return api('POST', 'push/test').then(function (r) { toast(r.sent ? 'Надіслано — зачекайте кілька секунд' : 'Немає підписаних телефонів'); }); },
        install: function () { if (installPrompt) { installPrompt.prompt(); installPrompt = null; } },
        pass: function () {
          openDlg('<form><h2>Новий пароль</h2>' + fld('Пароль (мін. 6 символів)', 'password', '', 'password', 'required minlength="6" autocomplete="new-password"') + dlgButtons() + '</form>', function (fd) {
            return api('POST', 'auth/password', { password: fd.get('password') }).then(function () { toast('Пароль змінено'); });
          });
        },
        logout: function () { return api('POST', 'auth/logout').then(function () { ME = null; go('#/login'); }); },
        logoDel: function () { return api('PATCH', 'settings', { logo: '' }).then(function (ns) { ME.settings = ns; viewSettings(); }); },
        brand: function () { return api('PATCH', 'settings', { brand: $('#brandIn').value }).then(function (ns) { ME.settings = ns; toast('Колір збережено'); }); }
      };
      var html = top('Налаштування', '#/more', ME.user.name + ' · ' + ROLE[ME.user.role]);
      html += '<section class="card"><div class="row-between" style="align-items:center"><span><b>Сповіщення на телефон</b><br><span class="small muted">' +
        (push === 'unsupported' ? 'Цей браузер не підтримує. Встановіть програму на головний екран у Chrome.' : 'Нова заявка з сайту, передані виклики') + '</span></span>' +
        (push !== 'unsupported' ? '<button type="button" class="switch" role="switch" aria-checked="' + (push === 'on') + '" aria-label="Сповіщення" data-act="push"></button>' : '') + '</div>' +
        (push === 'on' ? '<button type="button" class="btn sm" data-act="testPush">Перевірити сповіщення</button>' : '') + '</section>';
      if (installPrompt) html += '<button type="button" class="btn primary big block" data-act="install">' + icon('plus', 20) + 'Встановити на телефон</button>';
      if (s) {
        html += '<form id="sf" class="section"><span class="label">Дані фірми (для фактур і QR)</span>' +
          fld('Назва фірми', 'firm', s.firm) + fld('Імʼя та прізвище', 'owner_name', s.owner_name) +
          '<div class="grid2">' + fld('IČO', 'ico', s.ico, 'text', 'inputmode="numeric"') + fld('Гарантія, міс.', 'warranty', s.warranty, 'number', 'inputmode="numeric"') + '</div>' +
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
          ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'].map(function (n, i) { return '<label class="check"><input type="checkbox" name="bday" value="' + (i + 1) + '"' + (bDays.indexOf(String(i + 1)) >= 0 ? ' checked' : '') + '> ' + n + '</label>'; }).join('') + '</div>' +
          fld('Часові вікна (години)', 'booking_windows', s.booking_windows == null ? '8-10, 10-12, 13-15, 15-17' : s.booking_windows, 'text', 'placeholder="8-10, 10-12, 13-15, 15-17"') +
          '<div class="grid2">' + fld('Днів наперед', 'booking_ahead', s.booking_ahead || '7', 'number', 'inputmode="numeric" min="1" max="30"') +
          fld('Заявок на одне вікно', 'booking_capacity', s.booking_capacity || '1', 'number', 'inputmode="numeric" min="1" max="10"') + '</div>' +
          fld('Мінімум годин до початку вікна', 'booking_lead', s.booking_lead == null ? '2' : s.booking_lead, 'number', 'inputmode="numeric" min="0" max="48"') +
          '<span class="hint">Вікно зайняте, якщо в календарі вже є виклик у цей час, тож плануйте виклики в програмі. Час із сайту — це побажання клієнта: заявка приходить як нова, і час ви підтверджуєте дзвінком.</span>' +
          '<p class="err" id="be"></p><button class="btn dark big">Зберегти запис</button></form>';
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
    [/^#\/dovidnyk$/, viewDovidnyk, { tab: 'more' }],
    [/^#\/katalog$/, viewKatalog, { tab: 'more' }],
    [/^#\/komanda$/, viewKomanda, { tab: 'more' }],
    [/^#\/settings$/, viewSettings, { tab: 'more' }],
    [/^#\/vypocet$/, function (q) { return window.VI_CALC(q); }, { tab: 'more' }]
  ];

  function refreshMe() { return api('GET', 'me').then(function (m) { ME = m; }); }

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

  // Shared helpers for calc.js (calculator screen)
  window.VI = {
    api: api, esc: esc, kc: kc, icon: icon, page: page, top: top, fld: fld, seg: seg, toast: toast, go: go,
    openDlg: openDlg, dlgButtons: dlgButtons, confirmDlg: confirmDlg, shareDlg: shareDlg, dlg: dlg, app: app,
    setAct: function (a) { ACT = a; }, me: function () { return ME; }, money: money, shortDate: shortDate, timeOf: timeOf
  };

  window.addEventListener('hashchange', render);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installPrompt = e; });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(function () {});
  render();
})();
