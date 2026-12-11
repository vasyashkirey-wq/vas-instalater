/* Váš Instalatér — мова програми: українська або čeština (кожен працівник обирає свою).
   The code keeps one language (Ukrainian). In Czech, everything the app shows — screens, dialogs, toasts,
   placeholders, hints, server messages — is translated on the screen from the dictionary /app/lang-cs.js
   (Ukrainian piece → Czech). The pieces are the string literals of the code, so a sentence glued together
   from parts and numbers is translated part by part. Nothing in the logic or in the stored data changes.
   VI_I18N.t(text) translates one string; VI_I18N.set('cs' | 'uk') switches and reloads. */
(function () {
  'use strict';
  var KEY = 'vi-lang';
  var lang = 'uk';
  try { lang = localStorage.getItem(KEY) === 'cs' ? 'cs' : 'uk'; } catch (e) { /* private mode */ }

  var CYR = /[А-Яа-яІіЇїЄєҐґ]/;
  var LET = /[0-9A-Za-zÀ-ÖØ-öø-žА-Яа-яІіЇїЄєҐґʼ'’]/;   // a word goes on (a piece must not end or start inside a word); × and ÷ are not letters
  var CODE = /[A-Za-z]/, DIG = /[0-9]/;                 // «…при W» + 55, «ринва DN» + 100: a Latin code glued to a number ends the piece
  var D = null, BY2 = {}, BY1 = {}, cache = new Map();
  var has = Object.prototype.hasOwnProperty;

  function load(dict) {
    D = dict; BY2 = {}; BY1 = {}; cache.clear();
    Object.keys(dict).forEach(function (k) {
      if (!dict[k] && dict[k] !== '') return;
      if (k.length === 1) (BY1[k] || (BY1[k] = [])).push(k);
      else { var h = k.slice(0, 2); (BY2[h] || (BY2[h] = [])).push(k); }
    });
    Object.keys(BY2).forEach(function (h) { BY2[h].sort(function (a, b) { return b.length - a.length; }); });
  }

  // every known piece starting at s[i], whole words only
  function piecesAt(s, i) {
    var out = [], lists = [BY2[s.substr(i, 2)], BY1[s[i]]];
    for (var l = 0; l < 2; l++) {
      var ks = lists[l];
      if (!ks) continue;
      for (var j = 0; j < ks.length; j++) {
        var k = ks[j], e = i + k.length;
        if (s.startsWith(k, i) && (e >= s.length || !LET.test(k[k.length - 1]) || !LET.test(s[e]) || (CODE.test(k[k.length - 1]) && DIG.test(s[e])))) out.push(k);
      }
    }
    return out;
  }

  // A sentence glued from pieces: choose the pieces that leave the fewest Ukrainian letters
  // (then the fewest pieces). A greedy longest match can swallow the start of the next piece.
  function t(s) {
    if (lang !== 'cs' || !D || s == null) return s;
    s = String(s);
    if (!CYR.test(s)) return s;
    if (cache.has(s)) return cache.get(s);
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s), out;
    if (has.call(D, m[2])) out = m[1] + D[m[2]] + m[3];
    else {
      var n = s.length, cost = new Array(n + 1), cnt = new Array(n + 1), pick = new Array(n + 1);
      cost[n] = 0; cnt[n] = 0;
      for (var i = n - 1; i >= 0; i--) {
        cost[i] = cost[i + 1] + (CYR.test(s[i]) ? 1 : 0); cnt[i] = cnt[i + 1]; pick[i] = null;
        if (i === 0 || !LET.test(s[i - 1]) || !LET.test(s[i])) {
          var ks = piecesAt(s, i);
          for (var j = 0; j < ks.length; j++) {
            var e = i + ks[j].length;
            if (cost[e] < cost[i] || (cost[e] === cost[i] && cnt[e] + 1 < cnt[i])) { cost[i] = cost[e]; cnt[i] = cnt[e] + 1; pick[i] = ks[j]; }
          }
        }
      }
      out = '';
      for (var p = 0; p < n;) {
        if (pick[p]) { out += D[pick[p]]; p += pick[p].length; } else { out += s[p]; p++; }
      }
    }
    if (cache.size > 20000) cache.clear();
    cache.set(s, out);
    return out;
  }

  // ---------- the screen ----------
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'label'];
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1 };
  function skipEl(el) { return SKIP[el.tagName] || el.isContentEditable || el.getAttribute('translate') === 'no'; }
  function fixText(n) { var v = n.data; if (CYR.test(v)) { var w = t(v); if (w !== v) n.data = w; } }
  function fixAttr(el, a) {
    var v = el.getAttribute(a);
    if (v && CYR.test(v)) { var w = t(v); if (w !== v) el.setAttribute(a, w); }
  }
  function fixEl(el) {
    for (var i = 0; i < ATTRS.length; i++) if (el.hasAttribute(ATTRS[i])) fixAttr(el, ATTRS[i]);
    if (el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) && el.hasAttribute('value')) fixAttr(el, 'value');
  }
  function inSkipped(n) {
    for (var p = n.nodeType === 1 ? n : n.parentNode; p && p.nodeType === 1; p = p.parentNode) if (skipEl(p)) return true;
    return false;
  }
  function tree(root) {
    if (!root || lang !== 'cs' || !D) return;
    if (root.nodeType === 3) { if (!inSkipped(root)) fixText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (inSkipped(root)) return; fixEl(root); }
    var w = document.createTreeWalker(root, 5 /* elements + text */, { acceptNode: function (n) { return n.nodeType === 1 && skipEl(n) ? 2 /* reject */ : 1; } });
    for (var n = w.nextNode(); n; n = w.nextNode()) { if (n.nodeType === 3) fixText(n); else fixEl(n); }
  }

  var api = window.VI_I18N = {
    lang: lang,
    t: t,
    load: function (dict) { load(dict); api.loaded = true; if (lang === 'cs' && typeof document !== 'undefined') start(); },
    tree: tree,
    // switch: kept on this phone; the app saves it to the account too (Ще → Налаштування / login screen)
    set: function (l) { try { localStorage.setItem(KEY, l === 'cs' ? 'cs' : 'uk'); } catch (e) { /* ignore */ } location.reload(); },
    plural: function (n, one, few, many) {    // Czech: 1 · 2–4 · 5 and more (21 zakázek); Ukrainian: 1, 21 · 2–4, 22–24 · the rest
      var a = Math.abs(Math.round(n));
      if (lang === 'cs') return a === 1 ? one : a >= 2 && a <= 4 ? few : many;
      var h = a % 100, b = a % 10;
      return h > 10 && h < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
    },
    locale: lang === 'cs' ? 'cs-CZ' : 'uk-UA',
    ready: null
  };

  var started = false;
  function start() {
    if (started) return;
    started = true;
    tree(document.documentElement);
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.type === 'childList') { for (var j = 0; j < r.addedNodes.length; j++) tree(r.addedNodes[j]); }
        else if (r.type === 'characterData') { if (!inSkipped(r.target)) fixText(r.target); }
        else if (r.target.nodeType === 1 && !inSkipped(r.target)) {
          if (r.attributeName === 'value') { if (r.target.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(r.target.type)) fixAttr(r.target, 'value'); }
          else fixAttr(r.target, r.attributeName);
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat(['value']) });
    // the browser's own little windows
    ['alert', 'confirm', 'prompt'].forEach(function (f) {
      var orig = window[f];
      if (typeof orig === 'function') window[f] = function (msg, def) { return orig.call(window, t(msg), def); };
    });
  }

  if (lang === 'cs' && typeof document !== 'undefined') {
    document.documentElement.lang = 'cs';
    // the dictionary comes before the first screen (the app waits for VI_I18N.ready); without it — Ukrainian
    api.ready = new Promise(function (ok) {
      var s = document.createElement('script');
      s.src = '/app/lang-cs.js';
      s.onload = s.onerror = function () { ok(); };
      setTimeout(ok, 6000);
      document.head.appendChild(s);
    });
  } else api.ready = Promise.resolve();
})();
