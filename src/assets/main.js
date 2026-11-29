// Váš Instalatér — form sending.
// Each request goes to email (Web3Forms, if a key is set) and to Telegram
// (/api/lead on Cloudflare, if the TG_* secrets are set). It counts as sent if either works.
(function () {
  function post(url, data) {
    return fetch(url, { method: 'POST', headers: { 'Accept': 'application/json' }, body: data })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.success) throw new Error(); return true; }); });
  }

  document.querySelectorAll('form.js-form').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var status = form.querySelector('.form-status');
      var btn = form.querySelector('button[type=submit]');
      var key = form.querySelector('input[name=access_key]').value;
      var data = new FormData(form);
      var jobs = [post('/api/lead', data)];
      if (key) jobs.push(post('https://api.web3forms.com/submit', data));

      btn.disabled = true;
      status.className = 'form-status';
      status.textContent = form.dataset.sending;

      Promise.allSettled(jobs).then(function (results) {
        var ok = results.some(function (r) { return r.status === 'fulfilled'; });
        if (ok) {
          form.reset();
          status.className = 'form-status ok';
          status.textContent = form.dataset.ok;
          if (window.umami) window.umami.track('lead-sent');
        } else {
          status.className = 'form-status err';
          status.textContent = form.dataset.err;
        }
        btn.disabled = false;
      });
    });
  });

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
