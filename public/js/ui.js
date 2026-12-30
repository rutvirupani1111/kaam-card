// Shared by the app and the public pages: language and t(), a safe element builder (text is always text,
// never HTML), money and date words, the API call, toasts, read aloud and voice input.
(function () {
  'use strict';
  var C = window.KC_CORE;
  var LANGS = ['en', 'hi', 'gu', 'mr'];
  var HTML_LANG = { en: 'en-IN', hi: 'hi', gu: 'gu', mr: 'mr' };
  var SPEECH_LANG = { en: 'en-IN', hi: 'hi-IN', gu: 'gu-IN', mr: 'mr-IN' };
  var lang = 'hi';
  try {
    var saved = localStorage.getItem('kc_lang');
    if (LANGS.indexOf(saved) >= 0) lang = saved;
    else {
      var nav = String(navigator.language || '').slice(0, 2);
      if (LANGS.indexOf(nav) >= 0) lang = nav;
    }
  } catch (e) { /* storage blocked */ }

  var dict = null;
  function D() {
    if (!dict) {
      dict = {};
      var parts = [window.KC_PUBLIC || {}, window.KC_APP || {}];
      for (var i = 0; i < parts.length; i++) for (var k in parts[i]) dict[k] = parts[i][k];
    }
    return dict;
  }
  function has(key) { return !!D()[key]; }
  // t('days', { n: 2 }) uses days_many; n === 1 uses days_one. Missing language falls back to English.
  function t(key, vars, forLang) {
    var d = D();
    var l = forLang || lang;
    if (vars && vars.n !== undefined) {
      var one = Number(vars.n) === 1;
      if (d[key + (one ? '_one' : '_many')]) key = key + (one ? '_one' : '_many');
    }
    var row = d[key];
    var s = row ? (row[LANGS.indexOf(l)] || row[0]) : key;
    if (vars) s = s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] === undefined || vars[k] === null ? '' : String(vars[k]); });
    return s;
  }
  function setLang(next, save) {
    if (LANGS.indexOf(next) < 0) return;
    lang = next;
    if (save !== false) { try { localStorage.setItem('kc_lang', next); } catch (e) { /* ignore */ } }
    document.documentElement.lang = HTML_LANG[next];
  }
  document.documentElement.lang = HTML_LANG[lang];

  // ---------- elements ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        // CSP allows no inline style attributes, so styles go through the CSSOM.
        else if (k === 'style') String(v).split(';').forEach(function (d) { var i = d.indexOf(':'); if (i > 0) el.style.setProperty(d.slice(0, i).trim(), d.slice(i + 1).trim()); });
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, ch) {
    if (ch === null || ch === undefined || ch === false) return;
    if (Array.isArray(ch)) { for (var i = 0; i < ch.length; i++) add(el, ch[i]); return; }
    el.appendChild(ch instanceof Node ? ch : document.createTextNode(String(ch)));
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function icon(name, cls) {
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    var u = document.createElementNS(SVGNS, 'use');
    u.setAttribute('href', '/img/icons.svg?v=2#' + name);
    s.appendChild(u);
    return s;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  // ---------- words for money, dates and work ----------
  var money = function (p) { return C.rupees(p); };
  function dateText(ymd, forLang) {
    if (!ymd) return '';
    return Number(ymd.slice(8, 10)) + ' ' + t('mon_' + Number(ymd.slice(5, 7)), null, forLang);
  }
  function rangeText(from, to, forLang) {
    if (!to || from === to) return dateText(from, forLang);
    if (from.slice(0, 7) === to.slice(0, 7)) return t('range_same_month', { a: Number(from.slice(8, 10)), b: dateText(to, forLang) }, forLang);
    return t('range', { a: dateText(from, forLang), b: dateText(to, forLang) }, forLang);
  }
  function monthText(key, forLang) { return t('month_' + Number(key.slice(5, 7)), null, forLang) + ' ' + key.slice(0, 4); }
  function timeText(ms, forLang) {
    if (!ms) return '';
    var d = new Date(ms + 19800000).toISOString();
    return dateText(d.slice(0, 10), forLang) + ' ' + d.slice(0, 4) + ', ' + d.slice(11, 16);
  }
  function qtyText(unit, qty, forLang) {
    var n = Number(qty) || 0;
    if (unit === 'job') return t('fixed_job', null, forLang);
    if (unit === 'month') return t('months_pay', { n: n === 1 ? 1 : C.qtyText(n) }, forLang);
    if (unit !== 'hour' && n === 0.5) return t('half_day', null, forLang);
    return t(unit === 'hour' ? 'hours' : 'days', { n: n === 1 ? 1 : C.qtyText(n) }, forLang);
  }
  // A name in its own script gets its own lang, so a screen reader reads a Hindi name in a Hindi voice.
  function nameLang(name) {
    var s = String(name || '');
    if (/[\u0A80-\u0AFF]/.test(s)) return 'gu';
    if (/[\u0900-\u097F]/.test(s)) return lang === 'mr' ? 'mr' : 'hi';
    if (/[A-Za-z]/.test(s) && lang !== 'en') return 'en';
    return null;
  }
  function nameEl(name, tag, cls) { return h(tag || 'span', { lang: nameLang(name), class: cls || null }, name); }
  function workText(type, other, forLang) {
    if (type === 'other' && other) return other;
    return t('work_' + (type || 'other'), null, forLang);
  }

  // ---------- API ----------
  function ApiErr(status, body) {
    var e = new Error((body && body.message) || 'error');
    e.status = status;
    e.code = (body && body.code) || 'server';
    e.wait = body && body.wait;
    e.field = body && body.field;
    e.reason = body && body.reason;
    e.extra = body || {};
    return e;
  }
  function request(method, path, body, token, opts) {
    var headers = { 'x-kaam': '1' };
    if (body) headers['content-type'] = 'application/json';
    if (token) headers.authorization = 'Bearer ' + token;
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, (opts && opts.timeout) || 25000) : null;
    return fetch(path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (timer) clearTimeout(timer);
        var ct = res.headers.get('content-type') || '';
        if (!res.ok) {
          return (ct.indexOf('json') >= 0 ? res.json() : Promise.resolve({})).then(function (j) { throw ApiErr(res.status, j && j.error); });
        }
        if (ct.indexOf('json') >= 0) return res.json();
        return res.blob().then(function (b) { return { blob: b, name: (res.headers.get('content-disposition') || '').replace(/^.*filename="([^"]+)".*$/, '$1') }; });
      }, function () {
        if (timer) clearTimeout(timer);
        var e = new Error('offline');
        e.offline = true;
        e.code = 'offline';
        // Stopped by our own timer: the network is there but slow.
        if (ctrl && ctrl.signal.aborted && navigator.onLine) { e.slow = true; e.code = 'slow_net'; }
        throw e;
      });
  }
  function api(path, body, token, opts) { return request('POST', path, body || {}, token, opts); }
  function apiGet(path, token) { return request('GET', path, null, token); }
  // The server's own sentences are English and meant for logs. People only ever see our strings, picked
  // by the error code and, for a bad field, by the field and the reason it was refused.
  var REASON_KEY = { required: 'err_r_required', long: 'err_r_long', choice: 'err_r_choice', date: 'err_r_date', pin: 'err_field_pin', weak_pin: 'err_weak_pin', phone: 'err_field_phone' };
  function invalidText(field, reason) {
    if (field && reason && has('err_' + field + '_' + reason)) return t('err_' + field + '_' + reason);
    if (REASON_KEY[reason] && has(REASON_KEY[reason])) return t(REASON_KEY[reason]);
    if (field && has('err_field_' + field)) return t('err_field_' + field);
    if (reason === 'number' && has('err_r_number')) return t('err_r_number');
    return t('err_invalid');
  }
  function errText(e) {
    if (!e) return t('err_server');
    if (e.busy && has('err_storage_busy')) return t('err_storage_busy');
    if (e.storageSlow && has('err_storage_slow')) return t('err_storage_slow');
    if (e.slow) return t('err_slow_net');
    if (e.offline) return t('err_offline');
    if (e.code === 'too_many' && e.extra && e.extra.what && has('err_too_many_' + e.extra.what)) return t('err_too_many_' + e.extra.what);
    if (e.status === 429 && e.code === 'slow_down') return t('err_slow_down', { n: Math.max(1, Math.ceil((e.wait || 60) / 60)) });
    if (e.code === 'ask_wait') return t('err_ask_wait', { n: e.extra.hours || 24 });
    if (e.code === 'invalid') return invalidText(e.field, e.reason || (e.extra && e.extra.reason));
    if (has('err_' + e.code)) return t('err_' + e.code);
    return t('err_server');
  }

  // ---------- toast ----------
  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 4000);
  }

  // ---------- read aloud and voice input ----------
  function voiceFor(l) {
    if (!window.speechSynthesis) return null;
    var want = SPEECH_LANG[l || lang].toLowerCase();
    var vs = window.speechSynthesis.getVoices() || [];
    for (var i = 0; i < vs.length; i++) if (String(vs[i].lang).toLowerCase().replace('_', '-') === want) return vs[i];
    for (var j = 0; j < vs.length; j++) if (String(vs[j].lang).toLowerCase().slice(0, 2) === want.slice(0, 2)) return vs[j];
    return null;
  }
  function canSpeak() { return !!voiceFor(lang); }
  function speak(text) {
    var v = voiceFor(lang);
    if (!v) return;
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text.replace(/\u20b9/g, ' ' + t('rupees') + ' '));
    u.voice = v;
    u.lang = SPEECH_LANG[lang];
    window.speechSynthesis.speak(u);
  }
  if (window.speechSynthesis && window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = function () { document.dispatchEvent(new Event('kc-voices')); };
  }
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  // A mic button that fills the field for review. It never saves anything by itself.
  function micButton(input) {
    if (!SR || !navigator.onLine) return null;
    var btn = h('button', { type: 'button', class: 'mic', 'aria-label': t('voice_input') }, icon('mic'));
    var rec = null;
    btn.addEventListener('click', function () {
      if (rec) { rec.stop(); return; }
      try {
        rec = new SR();
        rec.lang = SPEECH_LANG[lang];
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        btn.classList.add('on');
        btn.setAttribute('aria-label', t('voice_stop'));
        rec.onresult = function (ev) {
          var said = ev.results[0][0].transcript || '';
          var max = Number(input.getAttribute('maxlength')) || 500;
          input.value = (input.value ? input.value + ' ' : '') + said;
          input.value = input.value.slice(0, max);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        rec.onend = rec.onerror = function () {
          rec = null;
          btn.classList.remove('on');
          btn.setAttribute('aria-label', t('voice_input'));
          input.focus();
        };
        rec.start();
      } catch (e) { rec = null; btn.classList.remove('on'); }
    });
    return btn;
  }

  // A random id for this browser, kept in localStorage. The server stores only a hash of it.
  function browserId() {
    try {
      var b = localStorage.getItem('kc_b');
      if (!b) {
        var a = new Uint8Array(16);
        crypto.getRandomValues(a);
        b = Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
        localStorage.setItem('kc_b', b);
      }
      return b;
    } catch (e) { return ''; }
  }

  function qrNode(text, label) {
    var wrap = h('div', { class: 'qr', role: 'img', 'aria-label': label || '' });
    if (!window.KC_QR) return wrap;
    var q = window.KC_QR.path(text);
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 ' + q.n + ' ' + q.n);
    s.setAttribute('shape-rendering', 'crispEdges');
    s.setAttribute('aria-hidden', 'true');
    var bg = document.createElementNS(SVGNS, 'rect');
    bg.setAttribute('width', q.n); bg.setAttribute('height', q.n); bg.setAttribute('fill', '#fff');
    var p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', q.d); p.setAttribute('fill', '#000');
    s.appendChild(bg); s.appendChild(p);
    wrap.appendChild(s);
    return wrap;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = h('textarea', { class: 'sr', readonly: true });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy'));
    });
  }

  function langRow(onPick, cls) {
    var names = { hi: 'हिंदी', gu: 'ગુજરાતી', mr: 'मराठी', en: 'English' };
    var row = h('div', { class: 'langrow' + (cls ? ' ' + cls : ''), role: 'group', 'aria-label': t('language') });
    ['hi', 'gu', 'mr', 'en'].forEach(function (l) {
      row.appendChild(h('button', { type: 'button', lang: HTML_LANG[l], class: 'langbtn', 'aria-pressed': l === lang ? 'true' : 'false', onclick: function () { onPick(l); } }, names[l]));
    });
    return row;
  }

  window.KC = {
    LANGS: LANGS, HTML_LANG: HTML_LANG, SPEECH_LANG: SPEECH_LANG,
    t: t, has: has, setLang: setLang, lang: function () { return lang; },
    h: h, icon: icon, clear: clear, money: money, dateText: dateText, rangeText: rangeText, monthText: monthText, timeText: timeText,
    qtyText: qtyText, workText: workText, api: api, apiGet: apiGet, errText: errText, toast: toast, nameEl: nameEl, nameLang: nameLang,
    canSpeak: canSpeak, speak: speak, micButton: micButton, browserId: browserId, qrNode: qrNode, copyText: copyText, langRow: langRow,
  };
})();
