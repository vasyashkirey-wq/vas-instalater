// Váš Instalatér — form sending.
// Each request goes to email (Web3Forms, if a key is set) and to /api/lead on Cloudflare,
// which saves it in the staff app (with photos) and sends it to Telegram if set up. It counts as sent if either works.
(function () {
  function post(url, data) {
    return fetch(url, { method: 'POST', headers: { 'Accept': 'application/json' }, body: data })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.success) throw new Error(); return j; }); });
  }

  // Photos from a phone are huge: shrink each to max 1600 px JPEG before sending.
  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\//.test(file.type) || !window.createImageBitmap) return resolve(file);
      createImageBitmap(file).then(function (img) {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) { resolve(b ? new File([b], 'foto.jpg', { type: 'image/jpeg' }) : file); }, 'image/jpeg', 0.82);
      }).catch(function () { resolve(file); });
    });
  }

  // Where the visitor came from, sent with the request (the app shows it in the report «Звідки клієнти»).
  // Nothing is stored on the device: ad parameters (utm_*, gclid…) stay in the address and are passed on to the
  // links of this site; the other site the visitor came from is read once. Only the name of a click id is sent.
  var AD = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'sznclid', 'msclkid'];
  var CLICK = AD.slice(5);
  var visit = {}, carry = [];
  try {
    var qs = new URLSearchParams(location.search);
    AD.forEach(function (k) {
      var v = qs.get(k);
      if (!v) return;
      carry.push([k, v.slice(0, 200)]);
      if (CLICK.indexOf(k) >= 0) { if (!visit.click) visit.click = k; }
      else visit[k.slice(4)] = v.slice(0, 100);
    });
    if (document.referrer) {
      var rh = new URL(document.referrer).hostname;
      if (rh && rh !== location.hostname) visit.ref = rh;
    }
    if (carry.length) {
      document.querySelectorAll('a[href^="/"]').forEach(function (a) {
        var u = new URL(a.getAttribute('href'), location.origin);
        if (/^\/(app|api|assets|uploads|img)\//.test(u.pathname) || /\.[a-z0-9]{2,4}$/i.test(u.pathname)) return;
        carry.forEach(function (p) { if (!u.searchParams.has(p[0])) u.searchParams.set(p[0], p[1]); });
        a.setAttribute('href', u.pathname + u.search + u.hash);
      });
    }
  } catch (err) { /* very old browser: the request goes without its source */ }

  // Show "3 photos chosen" under the photo button
  document.querySelectorAll('form.js-form input[name=fotky]').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var out = inp.closest('form').querySelector('.photo-count');
      if (out) out.textContent = inp.files.length ? (out.dataset.label || '') + ' ' + Math.min(inp.files.length, 5) : '';
    });
  });

  document.querySelectorAll('form.js-form').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var status = form.querySelector('.form-status');
      var btn = form.querySelector('button[type=submit]');
      var key = form.querySelector('input[name=access_key]').value;
      var fileInput = form.querySelector('input[name=fotky]');
      var files = fileInput ? Array.prototype.slice.call(fileInput.files, 0, 5) : [];

      btn.disabled = true;
      status.className = 'form-status';
      status.textContent = form.dataset.sending;

      Promise.all([Promise.all(files.map(shrink)), captchaToken(form)]).then(function (r) {
        var small = r[0];
        var data = new FormData(form);
        data.delete('fotky');
        small.forEach(function (f) { data.append('fotky', f, 'foto.jpg'); });
        Object.keys(visit).forEach(function (k) { data.append('src_' + k, visit[k]); });
        // Email copy (Web3Forms) goes without files — the free plan does not accept them.
        var mail = new FormData(form);
        mail.delete('fotky');
        mail.delete('termin');
        mail.delete('cf-turnstile-response');
        if (files.length) mail.append('fotky', files.length + ' foto');
        var jobs = [post('/api/lead', data)];
        if (key) jobs.push(post('https://api.web3forms.com/submit', mail));
        return Promise.allSettled(jobs);
      }).then(function (results) {
        var ok = results.some(function (r) { return r.status === 'fulfilled'; });
        var lead = results[0].status === 'fulfilled' ? results[0].value : null;
        if (ok) {
          form.reset();
          if (form.termReset) form.termReset(true);
          var pc = form.querySelector('.photo-count');
          if (pc) pc.textContent = '';
          status.className = 'form-status ok';
          status.textContent = lead && lead.slot === 'taken' ? form.dataset.taken : lead && lead.slot === 'booked' ? form.dataset.booked : form.dataset.ok;
          if (window.umami) window.umami.track('lead-sent');
        } else {
          status.className = 'form-status err';
          status.textContent = form.dataset.err;
        }
        btn.disabled = false;
        // Each anti-spam token works once: get a fresh one for the next request
        var w = form.querySelector('.cf-turnstile');
        if (w && window.turnstile) { try { window.turnstile.reset(w); } catch (err) { /* widget not ready */ } }
      });
    });
  });

  // Cloudflare Turnstile puts its token into the form; usually it is ready before the visitor
  // finishes typing. If not, wait for it a few seconds (the server rejects requests without it).
  function captchaToken(form) {
    if (!form.querySelector('.cf-turnstile')) return Promise.resolve();
    return new Promise(function (resolve) {
      var tries = 0;
      (function check() {
        var t = form.querySelector('input[name="cf-turnstile-response"]');
        if ((t && t.value) || tries++ > 40) return resolve();
        setTimeout(check, 200);
      })();
    });
  }

  // Online booking and the «Dnes ještě přijedeme» badge. Data: /api/slots (from the staff app's calendar).
  // Without JavaScript or when booking is off, the form simply has no time picker.
  var pickers = document.querySelectorAll('[data-term]');
  var badges = document.querySelectorAll('[data-today]');
  if (pickers.length || badges.length) loadSlots();

  function loadSlots() {
    return fetch('/api/slots', { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d) return;
        badges.forEach(function (b) { b.hidden = !d.today_free; });
        var days = (d.days || []).filter(function (day) { return day.windows.some(function (w) { return w.free; }); });
        var on = !!(d.booking && days.length);
        document.querySelectorAll('[data-pick]').forEach(function (a) { a.hidden = !on; });
        pickers.forEach(function (fs) { fs.hidden = !on; if (on) setupPicker(fs, days, d.today); });
      })
      .catch(function () { /* booking is optional: the form works without it */ });
  }

  function setupPicker(fs, days, today) {
    var ds = fs.dataset, loc = ds.locale || 'cs-CZ';
    var dayBox = fs.querySelector('.term-days'), winBox = fs.querySelector('.term-wins');
    var form = fs.closest('form');
    var inStart = fs.querySelector('input[name=termin]'), inText = fs.querySelector('input[name=termin_text]');
    var tomorrow = (function () { var t = new Date(today + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); })();
    var fmt = function (date, opts) { return new Intl.DateTimeFormat(loc, Object.assign({ timeZone: 'UTC' }, opts)).format(new Date(date + 'T12:00:00Z')); };
    var cap = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
    var dayName = function (date) { return date === today ? ds.today : date === tomorrow ? ds.tomorrow : cap(fmt(date, { weekday: 'short' }).replace(/\.$/, '')); };
    var dayDate = function (date) { return fmt(date, { day: 'numeric', month: 'numeric' }); };
    var chosen = null;

    function btn(top, small, checked, disabled) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'slot'; b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', checked ? 'true' : 'false');
      b.innerHTML = '<span class="t"></span>' + (small ? '<small></small>' : '');
      b.querySelector('.t').textContent = top;
      if (small) b.querySelector('small').textContent = small;
      if (disabled) b.disabled = true;
      return b;
    }
    function mark(box, b) { box.querySelectorAll('.slot').forEach(function (x) { x.setAttribute('aria-checked', x === b ? 'true' : 'false'); }); }
    function set(day, w) {
      chosen = day && w ? { date: day.date, start: w.start } : null;
      inStart.value = chosen ? day.date + 'T' + w.start : '';
      inText.value = chosen ? dayName(day.date) + ' ' + dayDate(day.date) + ', ' + w.label : '';
    }
    function showWindows(day) {
      winBox.innerHTML = '';
      if (!day) return;
      day.windows.forEach(function (w) {
        var b = btn(w.label, w.free ? '' : ds.full, false, !w.free);
        b.addEventListener('click', function () { mark(winBox, b); set(day, w); });
        winBox.appendChild(b);
      });
    }
    function render() {
      dayBox.innerHTML = ''; winBox.innerHTML = '';
      var any = btn(ds.any, '', true, false);
      any.addEventListener('click', function () { mark(dayBox, any); set(null); showWindows(null); });
      dayBox.appendChild(any);
      days.forEach(function (day) {
        var b = btn(dayName(day.date), dayDate(day.date), false, false);
        b.addEventListener('click', function () { mark(dayBox, b); set(null); showWindows(day); });
        dayBox.appendChild(b);
      });
      set(null);
    }
    render();
    // After a successful request: start again, with fresh availability
    form.termReset = function (reload) { render(); if (reload) loadSlots(); };
  }

  var y = document.getElementById('year');
  if (y) y.textContent = new Date().getFullYear();
})();

// Photo viewer for «Realizace»: tap a photo to see it large, ‹ › or arrow keys to move between photos.
(function () {
  var dlg = document.getElementById('lightbox');
  var items = Array.prototype.slice.call(document.querySelectorAll('[data-zoom]'));
  if (!dlg || !items.length || typeof dlg.showModal !== 'function') return;
  var img = dlg.querySelector('img');
  var cap = dlg.querySelector('figcaption');
  var cur = 0;

  // The largest version the site generated for this photo (WebP if available)
  function largest(btn) {
    var best = '', bestW = 0;
    var sources = btn.querySelectorAll('source[type="image/webp"], img');
    for (var i = 0; i < sources.length && !best; i++) {
      (sources[i].getAttribute('srcset') || '').split(',').forEach(function (c) {
        var p = c.trim().split(/\s+/), w = parseInt(p[1], 10) || 0;
        if (p[0] && w >= bestW) { best = p[0]; bestW = w; }
      });
    }
    var el = btn.querySelector('img');
    return best || el.currentSrc || el.src;
  }

  function show(i) {
    cur = (i + items.length) % items.length;
    img.src = largest(items[cur]);
    img.alt = items[cur].querySelector('img').alt;
    cap.textContent = items[cur].getAttribute('data-caption') || '';
  }

  if (items.length < 2) dlg.querySelectorAll('.lb-prev, .lb-next').forEach(function (b) { b.hidden = true; });
  items.forEach(function (btn, i) {
    btn.addEventListener('click', function () { show(i); dlg.showModal(); });
  });
  dlg.addEventListener('click', function (e) {
    var act = e.target.getAttribute && e.target.getAttribute('data-lb');
    if (act === 'close' || e.target === dlg) dlg.close();
    else if (act === 'prev') show(cur - 1);
    else if (act === 'next') show(cur + 1);
  });
  dlg.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') show(cur - 1);
    if (e.key === 'ArrowRight') show(cur + 1);
  });
  dlg.addEventListener('close', function () { img.removeAttribute('src'); });
})();
