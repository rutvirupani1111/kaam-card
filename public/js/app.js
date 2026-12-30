// Kaam Card app: router and screens. Data lives on the phone (IndexedDB) and is sent to the server by
// sync.js. Every screen has one main action at the bottom. All words come from the strings files.
(function () {
  'use strict';
  var KC = window.KC, C = window.KC_CORE, SYNC = window.KC_SYNC;
  var h = KC.h, t = KC.t, icon = KC.icon;
  var WORKS = ['mason', 'helper', 'painter', 'carpenter', 'house_help', 'cook', 'farm', 'loading', 'driver'];
  var LOCK_MS = 5 * 60000;

  var S = {
    db: null, ready: false, demo: false, profiles: [], prof: null, unlocked: {},
    recs: [], payers: [], crews: [], members: [], att: [], cpays: [],
    homeMonth: null, filter: 'all', payerFilter: '', listLimit: 100, week: null, showArchived: false,
    sync: { name: 'idle' }, offlineClosed: false, onb: null, onbPin: null, el: {}, sheetOpen: null, attQueue: {},
  };

  // ---------- small helpers ----------
  function today() { return C.todayIndia(); }
  function newId(prefix) {
    var a = new Uint8Array(15);
    crypto.getRandomValues(a);
    var B = 'abcdefghjkmnpqrstuvwxyz23456789';
    var s = prefix;
    for (var i = 0; i < 15; i++) s += B[a[i] % B.length];
    return s;
  }
  function q(sel, root) { return (root || document).querySelector(sel); }
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  function payerName(id) { var p = findPayer(id); return p ? p.name : t('unknown_payer'); }
  function findPayer(id) { for (var i = 0; i < S.payers.length; i++) if (S.payers[i].id === id) return S.payers[i]; return null; }
  function findRec(id) { for (var i = 0; i < S.recs.length; i++) if (S.recs[i].id === id) return S.recs[i]; return null; }
  function findCrew(id) { for (var i = 0; i < S.crews.length; i++) if (S.crews[i].id === id) return S.crews[i]; return null; }
  function findMember(id) { for (var i = 0; i < S.members.length; i++) if (S.members[i].id === id) return S.members[i]; return null; }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }
  function isHousehold() { return !!(S.prof && S.prof.kind === 'employer' && S.prof.person && S.prof.person.employerType === 'household'); }
  var nm = function (name) { return KC.nameEl(name); };
  function btn(label, onclick, cls, ic, attrs) {
    var a = { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: onclick };
    if (attrs) for (var k in attrs) a[k] = attrs[k];
    return h('button', a, ic ? icon(ic) : null, label);
  }
  function linkBtn(label, href, cls, ic) { return h('a', { class: 'btn' + (cls ? ' ' + cls : ''), href: href }, ic ? icon(ic) : null, label); }
  function field(id, label, input, help, extra) {
    return h('div', { class: 'field' }, h('label', { for: id }, label), extra ? h('div', { class: 'with-mic' }, input, extra) : input,
      help ? h('p', { class: 'help', id: id + '-help' }, help) : null, h('p', { class: 'err', id: id + '-err', role: 'alert' }));
  }
  function setErr(id, msg) {
    var e = document.getElementById(id + '-err');
    var inp = document.getElementById(id);
    if (e) e.textContent = msg || '';
    if (inp) {
      if (msg) { inp.setAttribute('aria-invalid', 'true'); inp.setAttribute('aria-describedby', id + '-err'); inp.focus(); }
      else { inp.removeAttribute('aria-invalid'); }
    }
  }
  function radios(name, options, value, onchange, cls) {
    var fs = h('div', { class: 'chips ' + (cls || ''), role: 'radiogroup' });
    options.forEach(function (o) {
      var id = name + '-' + o.value;
      fs.appendChild(h('label', { class: 'chip' + (o.icon ? ' tile' : '') + (o.value === value ? ' on' : ''), for: id },
        h('input', { type: 'radio', name: name, id: id, value: o.value, checked: o.value === value, onchange: function (e) {
          var labels = fs.querySelectorAll('.chip');
          for (var i = 0; i < labels.length; i++) labels[i].classList.toggle('on', labels[i] === e.target.parentNode);
          onchange(o.value);
        } }),
        o.icon ? icon(o.icon, 'l') : null, h('span', null, o.label)));
    });
    return fs;
  }
  function markChip(name, value) {
    var inp = document.getElementById(name + '-' + value);
    if (!inp) return;
    var fs = inp.closest('.chips');
    var labels = fs ? fs.querySelectorAll('.chip') : [];
    for (var i = 0; i < labels.length; i++) labels[i].classList.toggle('on', labels[i] === inp.parentNode);
  }
  function group(legend, content, id) { return h('fieldset', { class: 'group', id: id || null }, h('legend', null, legend), content); }
  function stamp(status, big) {
    var map = { self: 'clock-dash', waiting: 'clock', confirmed: 'check', days_confirmed: 'check', payer_added: 'building', disputed: 'x', removed: 'trash' };
    var label = status === 'disputed' && S.prof && S.prof.kind === 'worker' ? null : null;
    return h('span', { class: 'stamp st-' + status + (big ? ' big' : '') }, icon(map[status] || 'clock'), h('span', null, label || t('st_' + status)));
  }
  function recStatusLabel(r) {
    // The contractor sees his own records from his side: waiting for the worker, agreed, or said no.
    if (S.prof && S.prof.kind === 'employer' && r.author === 'employer') {
      var w = firstName(r.workerName) || t('person');
      if (r.status === 'payer_added') return t('st_emp_waiting', { name: w });
      if (r.status === 'confirmed') return t('st_emp_agreed', { name: w });
      if (r.status === 'disputed') return t('st_emp_disputed', { name: w });
    }
    if (r.status === 'disputed') {
      var a = lastAnswer(r);
      return a && a.side === 'worker' ? t('st_disputed_you') : t('st_disputed');
    }
    return t('st_' + r.status);
  }
  function stampFor(r, big) {
    var s = stamp(r.status, big);
    s.lastChild.textContent = recStatusLabel(r);
    return s;
  }
  function lastAnswer(r) {
    var list = (r.answers || []).filter(function (a) { return a.v === r.version; });
    return list[list.length - 1] || null;
  }
  function liveRecs() { return S.recs.filter(function (r) { return r.status !== 'removed'; }); }

  // ---------- local PIN lock (PBKDF2, 100,000 rounds) ----------
  function b64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))); }
  function unb64(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function hashPin(pin, saltB64) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']).then(function (key) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: 100000 }, key, 256);
    }).then(b64);
  }
  function newPinHash(pin) {
    var salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    var s = b64(salt);
    return hashPin(pin, s).then(function (hash) { return { pinHash: hash, pinSalt: s }; });
  }
  function weakPin(s) {
    if (/^(\d)\1+$/.test(s)) return true;
    var up = true, down = true;
    for (var i = 1; i < s.length; i++) { var d = s.charCodeAt(i) - s.charCodeAt(i - 1); if (d !== 1) up = false; if (d !== -1) down = false; }
    return up || down;
  }
  function lastActive(pid) { return Number(localStorage.getItem('kc_act_' + pid) || 0); }
  function touchActive() { if (S.prof && S.unlocked[S.prof.id]) localStorage.setItem('kc_act_' + S.prof.id, String(Date.now())); }
  function needsLock(p) {
    if (!p.pinHash) return false;
    if (S.unlocked[p.id]) return false;
    var mode = (p.settings && p.settings.lockMode) || '5min';
    if (mode === '5min' && Date.now() - lastActive(p.id) < LOCK_MS) { S.unlocked[p.id] = true; return false; }
    return true;
  }
  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); touchActive(); return; }
    if (!S.prof || !S.prof.pinHash) return;
    var mode = (S.prof.settings && S.prof.settings.lockMode) || '5min';
    var away = Date.now() - hiddenAt;
    if ((mode === 'always' && away > 10000) || away > LOCK_MS) { S.unlocked = {}; route(); }
  });
  setInterval(touchActive, 30000);

  // ---------- data ----------
  function loadProfiles() {
    return S.db.all('profiles').then(function (list) {
      S.profiles = list.sort(function (a, b) { return a.createdAt - b.createdAt; });
      if (S.prof) S.prof = S.profiles.filter(function (p) { return p.id === S.prof.id; })[0] || null;
      return S.profiles;
    });
  }
  function loadData() {
    if (!S.prof) return Promise.resolve();
    var pid = S.prof.id;
    return Promise.all(['records', 'payers', 'crews', 'members', 'attendance', 'crewPayments'].map(function (s) { return S.db.allFor(s, pid); })).then(function (r) {
      if (!S.prof || S.prof.id !== pid) return;
      S.recs = r[0].sort(function (a, b) { return (b.data.date_from || '').localeCompare(a.data.date_from || '') || b.createdAt - a.createdAt; });
      S.payers = r[1];
      S.crews = r[2];
      S.members = r[3].sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      S.att = r[4];
      S.cpays = r[5];
    });
  }
  function saveProfile(p) { return S.db.put('profiles', p).then(loadProfiles); }
  // Opening another person's profile on a shared phone always asks for that person's PIN.
  function switchTo(p, next) {
    if (S.prof) touchActive();
    localStorage.removeItem('kc_act_' + p.id);
    S.unlocked = {};
    return selectProfile(p).then(function () { go(next || homeFor(p)); });
  }
  // A language picked while no profile is open (the busy screen, Get started, opening a record) is kept
  // here, so the profile that opens next takes it instead of putting its own old language back.
  var LANG_PICK = 'kc_lang_pick';
  function pickedLang() {
    var l = null;
    try { l = localStorage.getItem(LANG_PICK); } catch (e) { l = null; }
    return KC.LANGS.indexOf(l) >= 0 ? l : null;
  }
  function setPickedLang(l) {
    try { if (l) localStorage.setItem(LANG_PICK, l); else localStorage.removeItem(LANG_PICK); } catch (e) { /* storage blocked */ }
  }
  // The language is part of the person on the server too, so opening the record again with the recovery
  // code or on a new phone comes back in it. It goes through the outbox like any other change.
  function saveLang(p, l) {
    p.lang = l;
    p.langSaved = l;
    return saveProfile(p).then(function () { return SYNC.queue(p, 'person.lang', { lang: l }); });
  }
  function pickLang(l) {
    KC.setLang(l);
    if (!S.prof) { setPickedLang(l); return Promise.resolve(); }
    setPickedLang(null);
    return saveLang(S.prof, l);
  }
  function selectProfile(p) {
    S.prof = p;
    localStorage.setItem('kc_last_' + (S.demo ? 'demo' : 'main'), p.id);
    var picked = pickedLang();
    var saved = Promise.resolve();
    if (picked) {
      setPickedLang(null);
      if (picked !== KC.lang()) KC.setLang(picked);
      if (p.lang !== picked) saved = saveLang(p, picked);
    } else {
      if (p.lang && p.lang !== KC.lang()) KC.setLang(p.lang);
      // A profile from before the language was kept on the server sends its language once.
      if (p.lang && !p.langSaved && p.person && p.person.lang && p.person.lang !== p.lang) saved = saveLang(p, p.lang);
    }
    return saved.then(loadData);
  }
  function queue(type, data, extra) { return SYNC.queue(S.prof, type, data, extra); }

  // Saves a record on the phone at once and queues it for the server. A record the server never took
  // (localOnly) is sent as new again, since there is nothing on the server to edit; removing one only
  // removes it from this phone.
  function saveRecordLocal(rec, op, base) {
    rec.pid = S.prof.id;
    var wasLocal = !!rec.localOnly;
    delete rec.localError;
    delete rec.localOnly;
    if (wasLocal && op === 'record.remove') return S.db.del('records', [S.prof.id, rec.id]).then(loadData);
    if (wasLocal) op = 'record.create';
    return S.db.put('records', rec).then(function () {
      if (op === 'record.create') return queue(op, { id: rec.id, kind: rec.kind, data: rec.data });
      if (op === 'record.edit') return queue(op, { id: rec.id, data: rec.data }, { baseVersion: base });
      return queue(op, { id: rec.id, baseVersion: base });
    }).then(loadData);
  }
  function addLocalVersion(rec, data, removed) {
    rec.versions = (rec.versions || []).slice();
    rec.version = (rec.version || 0) + 1;
    rec.versions.push({ v: rec.version, data: data, removed: !!removed, author: rec.author, mine: true, byMe: true, byName: '', code: '', at: Date.now(), pending: true });
    rec.data = data;
    rec.removed = !!removed;
    rec.status = removed ? 'removed' : (rec.author === 'worker' ? 'self' : 'payer_added');
    rec.ask = null;
    rec.updatedAt = Date.now();
  }

  // ---------- sync events ----------
  function onSyncState(st) {
    S.sync = st;
    renderChip();
  }
  function onSynced(prof, info) {
    if (!S.prof || prof.id !== S.prof.id) return;
    info = info || {};
    // Crew changes the server refused or changed are said out loud, never dropped quietly.
    var crewFail = (info.failed || []).filter(function (f) { return /^(crew|member|attendance|crew_payment)/.test(f.op.type); })[0];
    if (crewFail) KC.toast(t('not_saved') + ': ' + KC.errText({ code: crewFail.error.code, field: crewFail.error.field, extra: crewFail.error }));
    else if (info.attFixed) KC.toast(t('att_fixed', { n: info.attFixed }));
    loadData().then(function () {
      var r = currentRoute();
      // Lists refresh in place; forms being filled in are left alone.
      if (/^\/(home|records|r\/|payers|payer\/|card|crews|crew\/|member\/|links)/.test(r.path) && !S.sheetOpen && !document.activeElement.matches('input, textarea, select')) route(true);
    });
  }
  function onProfileChanged(p) {
    loadProfiles().then(function () {
      if (S.prof && p.id === S.prof.id) { S.prof = findProfile(p.id); renderBanners(); }
    });
  }
  function findProfile(id) { return S.profiles.filter(function (p) { return p.id === id; })[0] || null; }

  // ---------- shell ----------
  function shell() {
    var app = document.getElementById('app');
    KC.clear(app);
    S.el.back = h('a', { class: 'iconbtn back', href: '#/home', 'aria-label': t('back') }, icon('back'));
    S.el.title = h('h1', { class: 'title', tabindex: '-1' });
    S.el.langBtn = h('button', { type: 'button', class: 'langpick', onclick: langSheet });
    // Only an icon in the top bar, so the page title keeps its room. Words for a failure go in a banner.
    S.el.chip = h('button', { type: 'button', class: 'syncchip', onclick: chipTap });
    S.el.top = h('header', { class: 'top' }, S.el.back, S.el.title, h('div', { class: 'spacer' }), S.el.chip, S.el.langBtn);
    S.el.demo = h('div', { class: 'demostrip' });
    S.el.banners = h('div', { class: 'banners' });
    // The loading lines stay until the first screen is drawn.
    S.el.main = h('main', { id: 'main', class: 'screen' }, h('div', { class: 'sk-wrap', 'aria-busy': 'true' }, h('div', { class: 'sk line' }), h('div', { class: 'sk block' }), h('p', { class: 'muted' }, t('loading'))));
    S.el.action = h('div', { class: 'actionbar' });
    S.el.nav = h('nav', { class: 'bottomnav', 'aria-label': t('nav_label') });
    S.el.toast = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    S.el.skip = h('a', { class: 'skip', href: '#main', onclick: function (e) { e.preventDefault(); S.el.main.focus(); } }, t('skip_link'));
    app.appendChild(S.el.skip);
    [S.el.top, S.el.demo, S.el.banners, S.el.main, S.el.action, S.el.nav, S.el.toast].forEach(function (x) { app.appendChild(x); });
    S.el.main.setAttribute('tabindex', '-1');
  }
  var LANG_SHORT = { hi: 'हि', gu: 'ગુ', mr: 'म', en: 'En' };
  function renderTop(scr) {
    // The frame is built once, but the language can change under it (switching person, opening a profile
    // saved in another language), so its words are set again on every screen.
    S.el.skip.textContent = t('skip_link');
    S.el.nav.setAttribute('aria-label', t('nav_label'));
    S.el.title.textContent = scr.title || t('product_name');
    document.title = (scr.title ? scr.title + ' - ' : '') + t('product_name');
    S.el.back.hidden = !scr.back;
    if (scr.back) S.el.back.setAttribute('href', typeof scr.back === 'string' ? scr.back : '#/home');
    S.el.back.setAttribute('aria-label', t('back'));
    S.el.langBtn.textContent = LANG_SHORT[KC.lang()];
    S.el.langBtn.setAttribute('aria-label', t('language') + ': ' + t('lang_name_' + KC.lang()));
    renderChip();
  }
  function renderChip() {
    var c = S.el.chip;
    if (!c) return;
    var st = S.sync.name;
    c.hidden = st === 'idle' || !S.prof;
    c.className = 'syncchip ' + st;
    KC.clear(c);
    var map = { offline: ['cloud-off', 'sync_offline'], sending: ['cloud', 'sync_sending'], saved: ['check', 'sync_saved'], failed: ['alert', 'sync_failed'] };
    var m = map[st];
    if (m) { c.appendChild(icon(m[0], 's')); c.setAttribute('aria-label', t(m[1])); c.setAttribute('title', t(m[1])); }
    if (S.el.banners) renderBanners();
  }
  function chipTap() {
    if (S.sync.name !== 'failed' && S.sync.name !== 'offline') return;
    openSheet(t('sync_failed'), function (body, close) {
      body.appendChild(h('p', null, S.sync.name === 'offline' ? t('offline_strip') : (S.sync.reason || t('err_server'))));
      body.appendChild(btn(t('try_now'), function () { close(); SYNC.now(); }, 'main'));
    });
  }
  function renderNav(kind) {
    var n = S.el.nav;
    KC.clear(n);
    n.hidden = !kind;
    if (!kind) return;
    var items = kind === 'worker'
      ? [['#/home', 'home', 'nav_home'], ['#/records', 'list', 'nav_records'], ['#/card', 'card', 'nav_card'], ['#/more', 'more', 'nav_more']]
      : [['#/crews', isHousehold() ? 'home' : 'crew', isHousehold() ? 'nav_workers' : 'nav_crews'], ['#/more', 'more', 'nav_more']];
    var path = currentRoute().path;
    items.forEach(function (it) {
      var active = ('#' + path).indexOf(it[0]) === 0 || (it[0] === '#/records' && /^\/r\//.test(path)) || (it[0] === '#/crews' && /^\/(crew|member)/.test(path));
      n.appendChild(h('a', { href: it[0], class: active ? 'on' : '', 'aria-current': active ? 'page' : null }, icon(it[1]), h('span', null, t(it[2]))));
    });
  }
  function renderDemoStrip() {
    var d = S.el.demo;
    KC.clear(d);
    d.hidden = !S.demo;
    if (!S.demo) return;
    d.appendChild(h('p', null, h('strong', null, t('sample_strip'))));
    d.appendChild(h('div', { class: 'row' },
      h('button', { type: 'button', class: 'linkbtn', onclick: switchPersonSheet }, t('demo_switch')),
      h('button', { type: 'button', class: 'linkbtn', onclick: leaveDemo }, t('demo_leave'))));
  }
  function renderBanners() {
    var b = S.el.banners;
    KC.clear(b);
    if (!navigator.onLine && !S.offlineClosed && S.prof) {
      b.appendChild(h('div', { class: 'banner info' }, icon('cloud-off'), h('p', null, t('offline_strip')),
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('close'), onclick: function () { S.offlineClosed = true; renderBanners(); } }, icon('x'))));
    }
    var p = S.prof;
    if (!p) return;
    if (S.sync.name === 'failed' && !p.signedOut) {
      b.appendChild(h('div', { class: 'banner warn', role: 'alert' }, icon('alert'), h('p', null, t('sync_failed') + '. ' + (S.sync.reason || '')),
        btn(t('try_now'), function () { SYNC.now(); }, 'small')));
    }
    if (p.signedOut) {
      b.appendChild(h('div', { class: 'banner bad' }, icon('alert'), h('p', null, t('signed_out_banner')), linkBtn(t('restore_open'), '#/restore', 'small')));
    }
    if (p.restorePending && !p.signedOut) {
      b.appendChild(h('div', { class: 'banner bad' }, icon('alert'), h('p', null, t('restore_pending_banner')), btn(t('restore_stop'), stopRestore, 'small')));
    }
  }
  function stopRestore() {
    serverPinSheet(t('restore_stop'), function (pin) {
      return KC.api('/api/restore/stop', { pin: pin }, S.prof.token).then(function () {
        S.prof.restorePending = null;
        return saveProfile(S.prof).then(function () { renderBanners(); KC.toast(t('restore_stopped')); });
      });
    });
  }

  // screen = { title, back, body, main, nav, wide }
  function render(scr, keepScroll) {
    renderTop(scr);
    renderDemoStrip();
    renderBanners();
    var m = S.el.main;
    var y = window.scrollY;
    KC.clear(m);
    m.className = 'screen' + (scr.cls ? ' ' + scr.cls : '');
    [].concat(scr.body || []).forEach(function (x) { if (x) m.appendChild(x); });
    KC.clear(S.el.action);
    S.el.action.hidden = !scr.main;
    if (scr.main) [].concat(scr.main).forEach(function (x) { if (x) S.el.action.appendChild(x); });
    renderNav(scr.nav || null);
    document.body.classList.toggle('has-action', !!scr.main);
    document.body.classList.toggle('has-nav', !!scr.nav);
    if (keepScroll) window.scrollTo(0, y);
    else {
      window.scrollTo(0, 0);
      S.el.title.focus({ preventScroll: true });
    }
  }

  // ---------- sheets ----------
  function openSheet(title, build, opts) {
    var opener = document.activeElement;
    var overlay = h('div', { class: 'overlay' });
    var body = h('div', { class: 'sheet-body' });
    var close = function () {
      overlay.remove();
      S.sheetOpen = null;
      document.removeEventListener('keydown', onKey);
      if (opener && opener.focus && document.body.contains(opener)) opener.focus();
      if (opts && opts.onClose) opts.onClose();
    };
    var titleId = 'sh-' + Math.random().toString(36).slice(2);
    var sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div', { class: 'sheet-head' }, h('h2', { id: titleId, tabindex: '-1' }, title), h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('close'), onclick: close }, icon('x'))),
      body);
    overlay.appendChild(sheet);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    var onKey = function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        var f = sheet.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), textarea, select');
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    S.sheetOpen = close;
    build(body, close);
    var hd = q('#' + titleId);
    if (hd) hd.focus();
    return close;
  }
  function confirmSheet(title, text, yes, no) {
    return new Promise(function (resolve) {
      var done = false;
      openSheet(title, function (body, close) {
        if (text) body.appendChild(h('p', null, text));
        body.appendChild(h('div', { class: 'stack' },
          btn(yes, function () { done = true; close(); resolve(true); }, 'main'),
          btn(no, function () { done = true; close(); resolve(false); }, 'ghost')));
      }, { onClose: function () { if (!done) resolve(false); } });
    });
  }
  // Asks for the PIN and lets the server check it (for sensitive actions).
  function serverPinSheet(title, action) {
    if (S.demo) { KC.toast(t('err_demo_blocked')); return; }
    if (!navigator.onLine) { KC.toast(t('need_internet')); return; }
    openSheet(title, function (body, close) {
      var err = h('p', { class: 'err', role: 'alert' });
      body.appendChild(pinPad({
        label: t('pin_enter'),
        onDone: function (pin, reset) {
          err.textContent = '';
          action(pin).then(function () { close(); }, function (e) { err.textContent = KC.errText(e); reset(); });
        },
      }));
      body.appendChild(err);
    });
  }
  function langSheet() {
    openSheet(t('language'), function (body, close) {
      body.appendChild(KC.langRow(function (l) {
        pickLang(l);
        close();
        shell();
        route();
      }));
    });
  }

  // Number pad for the PIN: 64 px keys, dots, typing works too.
  function pinPad(opts) {
    var val = '';
    var max = opts.max || 6;
    var dots = h('div', { class: 'dots', 'aria-hidden': 'true' });
    var live = h('p', { class: 'sr', 'aria-live': 'polite' });
    var okBtn = h('button', { type: 'button', class: 'key ok', 'aria-label': t('pin_done'), disabled: true }, icon('check'));
    function draw() {
      KC.clear(dots);
      for (var i = 0; i < Math.max(4, val.length); i++) dots.appendChild(h('span', { class: i < val.length ? 'on' : '' }));
      live.textContent = t('pin_count', { n: val.length });
      okBtn.disabled = val.length < 4;
    }
    function reset() { val = ''; draw(); }
    function press(d) {
      if (opts.locked && opts.locked()) return;
      if (d === 'del') val = val.slice(0, -1);
      else if (val.length < max) val += d;
      draw();
      if (val.length === max) finish();
    }
    function finish() {
      if (val.length < 4) return;
      var v = val;
      opts.onDone(v, reset);
    }
    okBtn.addEventListener('click', finish);
    var pad = h('div', { class: 'pad' });
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(function (d) { pad.appendChild(h('button', { type: 'button', class: 'key', onclick: function () { press(d); } }, d)); });
    pad.appendChild(h('button', { type: 'button', class: 'key', 'aria-label': t('pin_delete'), onclick: function () { press('del'); } }, icon('backspace')));
    pad.appendChild(h('button', { type: 'button', class: 'key', onclick: function () { press('0'); } }, '0'));
    pad.appendChild(okBtn);
    var wrap = h('div', { class: 'pinpad', tabindex: '0', 'aria-label': opts.label },
      h('p', { class: 'pin-label' }, opts.label), dots, live, pad);
    wrap.addEventListener('keydown', function (e) {
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); press('del'); }
      else if (e.key === 'Enter') { e.preventDefault(); finish(); }
    });
    draw();
    return wrap;
  }

  // ---------- router ----------
  function currentRoute() {
    var hs = location.hash.replace(/^#/, '') || '/';
    var i = hs.indexOf('?');
    var path = i >= 0 ? hs.slice(0, i) : hs;
    var query = {};
    if (i >= 0) hs.slice(i + 1).split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
    return { path: path, query: query };
  }
  var ROUTES = [
    [/^\/start$/, scrStart, { open: true }],
    [/^\/demo$/, scrDemo, { open: true }],
    [/^\/link(?:\/([A-Za-z0-9_-]+))?$/, scrLink, { open: true }],
    [/^\/restore$/, scrRestore, { open: true }],
    [/^\/who$/, scrWho, { open: true }],
    [/^\/pin$/, scrPin, { open: true }],
    [/^\/join\/([A-Za-z0-9-]+)$/, scrJoin, { open: true }],
    [/^\/claim(?:\/([A-Za-z0-9-]+))?$/, scrClaim, { open: true }],
    [/^\/recovery$/, scrRecovery, {}],
    [/^\/install$/, scrInstall, {}],
    [/^\/phones-check$/, scrPhonesCheck, {}],
    [/^\/print\/recovery$/, scrPrintRecovery, {}],
    [/^\/home$/, scrHome, { kind: 'worker' }],
    [/^\/add(?:\/([a-z0-9]+))?$/, scrAdd, { kind: 'worker' }],
    [/^\/pay(?:\/([a-z0-9]+))?$/, scrPay, { kind: 'worker' }],
    [/^\/records$/, scrRecords, { kind: 'worker' }],
    [/^\/r\/([a-z0-9]+)$/, scrRecord, {}],
    [/^\/payers$/, scrPayers, { kind: 'worker' }],
    [/^\/payer\/([a-z0-9]+)$/, scrPayer, { kind: 'worker' }],
    [/^\/card$/, scrCard, { kind: 'worker' }],
    [/^\/more$/, scrMore, {}],
    [/^\/phones$/, scrPhones, {}],
    [/^\/crews$/, scrCrews, { kind: 'employer' }],
    [/^\/crew-new()$/, scrCrewEdit, { kind: 'employer' }],
    [/^\/crew\/([a-z0-9]+)\/edit$/, scrCrewEdit, { kind: 'employer' }],
    [/^\/crew\/([a-z0-9]+)$/, scrCrew, { kind: 'employer' }],
    [/^\/member-new\/([a-z0-9]+)$/, scrMemberEdit, { kind: 'employer' }],
    [/^\/member\/([a-z0-9]+)\/([a-z0-9]+)\/edit$/, scrMemberEdit, { kind: 'employer' }],
    [/^\/member\/([a-z0-9]+)\/([a-z0-9]+)$/, scrMember, { kind: 'employer' }],
    [/^\/slip\/([a-z0-9]+)\/([a-z0-9]+)\/([0-9-]+)$/, scrSlip, { kind: 'employer' }],
    [/^\/links$/, scrLinks, { kind: 'employer' }],
  ];
  function homeFor(p) { return p && p.kind === 'employer' ? '#/crews' : '#/home'; }
  var routeQueued = false;
  function route(keepScroll) {
    var r = currentRoute();
    // Nothing is decided before the saved profiles are read: with an empty list every address would send a
    // returning person to "Get started". The sample keeps its own store, so it starts without waiting for
    // the real one, which another tab may be holding.
    if (!S.ready && !(r.path === '/demo' && !S.demo)) {
      if (!routeQueued) { routeQueued = true; openStore().then(function () { routeQueued = false; route(); }, function (e) { routeQueued = false; storageFailed(e); }); }
      return;
    }
    if (S.sheetOpen && keepScroll !== true) S.sheetOpen();
    document.body.classList.remove('printing');
    var match = null, fn = null, opts = null;
    for (var i = 0; i < ROUTES.length; i++) {
      var m = r.path.match(ROUTES[i][0]);
      if (m) { match = m.slice(1); fn = ROUTES[i][1]; opts = ROUTES[i][2]; break; }
    }
    if (!fn) {
      if (!S.profiles.length) return go('#/start');
      if (S.profiles.length > 1 && !S.prof) return go('#/who');
      if (!S.prof) { selectProfile(S.profiles[0]).then(function () { go(homeFor(S.prof)); }); return; }
      return go(homeFor(S.prof));
    }
    if (!opts.open) {
      if (!S.profiles.length) return go('#/start');
      if (!S.prof) {
        var lastId = localStorage.getItem('kc_last_' + (S.demo ? 'demo' : 'main'));
        var last = findProfile(lastId);
        if (S.profiles.length === 1 || (last && S.demo)) { selectProfile(last || S.profiles[0]).then(function () { route(); }); return; }
        return go('#/who?next=' + encodeURIComponent(r.path));
      }
      if (needsLock(S.prof)) return go('#/pin?next=' + encodeURIComponent(r.path));
      if (S.prof.recoveryPending && r.path !== '/recovery' && r.path !== '/print/recovery') return go('#/recovery');
      if (opts.kind && S.prof.kind !== opts.kind) return go(homeFor(S.prof));
    }
    touchActive();
    var scr = fn.apply(null, match.concat([r.query]));
    if (scr && scr.then) scr.then(function (s) { if (s) render(s, keepScroll === true); });
    else if (scr) render(scr, keepScroll === true);
  }

  // ---------- onboarding ----------
  function onbSave() { try { localStorage.setItem('kc_onb', JSON.stringify(S.onb)); } catch (e) { /* ignore */ } }
  function scrStart(query) {
    if (!S.onb) {
      try { S.onb = JSON.parse(localStorage.getItem('kc_onb') || 'null'); } catch (e) { S.onb = null; }
      if (!S.onb) S.onb = { step: 'lang' };
      if (query.as === 'employer') { S.onb.kind = 'employer'; }
      if (S.onb.step === 'pin2' || (S.onb.step === 'create' && !S.onbPin)) S.onb.step = 'pin';
    }
    var o = S.onb;
    var back = S.profiles.length ? homeFor(S.prof || S.profiles[0]) : null;
    var stepBack = function (to) { return btn(t('back'), function () { o.step = to; onbSave(); route(); }, 'ghost'); };
    if (o.step === 'lang') {
      return { title: t('onb_title'), back: back, body: [
        h('p', { class: 'lead' }, t('onb_lang')),
        // Adding a second person leaves the open profile's language alone; with none open the pick is kept.
        KC.langRow(function (l) { KC.setLang(l); if (!S.prof) setPickedLang(l); o.lang = l; o.step = o.kind === 'employer' ? 'details' : 'kind'; onbSave(); shell(); route(); }, 'big'),
        h('p', { class: 'small muted' }, t('onb_lang_later')),
        h('p', null, h('a', { href: '#/restore' }, t('onb_have_record'))),
      ] };
    }
    if (o.step === 'kind') {
      return { title: t('onb_title'), body: [
        h('div', { class: 'tiles two' },
          h('button', { type: 'button', class: 'tile big', onclick: function () { o.kind = 'worker'; o.step = 'details'; onbSave(); route(); } }, icon('w-mason', 'xl'), h('span', null, t('onb_worker'))),
          h('button', { type: 'button', class: 'tile big', onclick: function () { o.kind = 'employer'; o.step = 'details'; onbSave(); route(); } }, icon('crew', 'xl'), h('span', null, t('onb_employer')))),
        stepBack('lang'),
      ] };
    }
    if (o.step === 'details') {
      var name = h('input', { id: 'f-name', type: 'text', maxlength: '60', autocomplete: 'name', value: o.name || '', oninput: function (e) { o.name = e.target.value; onbSave(); } });
      var body = [field('f-name', t('your_name'), name, null, KC.micButton(name))];
      if (o.kind === 'worker') {
        var other = h('input', { id: 'f-other', type: 'text', maxlength: '40', value: o.workOther || '', oninput: function (e) { o.workOther = e.target.value; onbSave(); } });
        var otherWrap = field('f-other', t('work_other_label'), other);
        otherWrap.hidden = o.workType !== 'other';
        body.push(group(t('main_work'), radios('wt', WORKS.concat(['other']).map(function (w) { return { value: w, label: t('work_' + w), icon: 'w-' + w }; }), o.workType, function (v) { o.workType = v; otherWrap.hidden = v !== 'other'; onbSave(); }, 'tiles3'), 'f-work'));
        body.push(otherWrap);
        var phone = h('input', { id: 'f-phone', type: 'tel', inputmode: 'tel', maxlength: '15', autocomplete: 'tel', value: o.phone || '', oninput: function (e) { o.phone = e.target.value; onbSave(); } });
        body.push(field('f-phone', t('your_phone_optional'), phone, t('your_phone_help')));
      } else {
        // Nothing is picked for them: a household that taps Continue must not become a contractor.
        body.push(group(t('employer_type'), radios('et', ['contractor', 'household', 'shop', 'farm'].map(function (v) { return { value: v, label: t('type_' + v), icon: 'p-' + v }; }), o.employerType || '', function (v) { o.employerType = v; onbSave(); }, 'tiles2'), 'f-etype'));
      }
      body.push(stepBack(o.kind === 'employer' && query.as === 'employer' ? 'lang' : 'kind'));
      return { title: t(o.kind === 'worker' ? 'onb_worker' : 'onb_employer'), body: body, main: btn(t('continue'), function () {
        var n = (o.name || '').trim();
        if (n.length < 2) return setErr('f-name', t('err_name_short'));
        setErr('f-name', '');
        if (o.kind === 'worker' && !o.workType) { KC.toast(t('err_pick_work')); var f = q('#f-work input'); if (f) f.focus(); return; }
        if (o.phone && !C.cleanPhone(o.phone)) return setErr('f-phone', t('err_field_phone'));
        if (o.kind === 'employer' && !o.employerType) { KC.toast(t('err_pick_type')); var et = q('#f-etype input'); if (et) et.focus(); return; }
        o.step = 'pin'; onbSave(); route();
      }, 'main') };
    }
    if (o.step === 'pin' || o.step === 'pin2') {
      var err = h('p', { class: 'err', role: 'alert' }, o.pinErr ? t(o.pinErr) : '');
      return { title: t('onb_pin_title'), body: [
        h('p', null, t('onb_pin_help')),
        pinPad({ label: o.step === 'pin' ? t('onb_pin_pick') : t('onb_pin_again'), onDone: function (pin, reset) {
          if (o.step === 'pin') {
            if (weakPin(pin)) { o.pinErr = 'err_weak_pin'; reset(); route(); return; }
            S.onbPin = pin; o.pinErr = null; o.step = 'pin2'; onbSave(); route();
          } else {
            if (pin !== S.onbPin) { S.onbPin = null; o.pinErr = 'err_pin_mismatch'; o.step = 'pin'; onbSave(); route(); return; }
            o.pinErr = null; o.step = 'create'; onbSave(); route();
          }
        } }),
        err, stepBack('details'),
      ] };
    }
    if (o.step === 'create') {
      var box = h('div', { class: 'stack' });
      var tryCreate = function () {
        KC.clear(box);
        if (!navigator.onLine) {
          box.appendChild(h('p', { class: 'note' }, icon('cloud-off'), t('onb_offline')));
          window.addEventListener('online', function once() { window.removeEventListener('online', once); if (S.onb && S.onb.step === 'create') tryCreate(); });
          return;
        }
        box.appendChild(h('p', { class: 'muted' }, t('onb_creating')));
        var body2 = { kind: o.kind, name: o.name, lang: KC.lang(), pin: S.onbPin, workType: o.workType, workOther: o.workOther, employerType: o.employerType, phone: o.phone, browserId: KC.browserId() };
        Promise.all([KC.api('/api/account', body2), newPinHash(S.onbPin)]).then(function (res) {
          var r = res[0];
          var prof = {
            id: r.person.id, kind: r.person.kind, name: r.person.name, lang: r.person.lang || KC.lang(), langSaved: r.person.lang, token: r.token, deviceId: r.deviceId,
            pinHash: res[1].pinHash, pinSalt: res[1].pinSalt, recovery: r.recoveryCode, recoveryPending: true, recoveryAt: r.person.recoveryChangedAt || null,
            settings: { lockMode: '5min' }, person: r.person, pinChangedAt: r.person.pinChangedAt, createdAt: Date.now(), offerInstall: true,
          };
          S.onb = null; S.onbPin = null;
          localStorage.removeItem('kc_onb');
          S.unlocked[prof.id] = true;
          return saveProfile(prof).then(function () { return selectProfile(findProfile(prof.id)); }).then(function () { SYNC.now(); go('#/recovery'); });
        }, function (e) {
          KC.clear(box);
          if (e.offline) return tryCreate();
          if (e.code === 'invalid' && e.field === 'name') { o.step = 'details'; onbSave(); route(); KC.toast(KC.errText(e)); return; }
          box.appendChild(h('p', { class: 'err' }, KC.errText(e)));
          box.appendChild(btn(t('try_again'), tryCreate, 'main'));
        });
      };
      setTimeout(tryCreate, 0);
      return { title: t('onb_title'), body: [box] };
    }
    o.step = 'lang';
    return scrStart(query);
  }

  function afterRecovery(p) {
    if (p.otherPhones) return go('#/phones-check');
    if (p.offerInstall && !isInstalled()) return go('#/install');
    var pend = null;
    try { pend = JSON.parse(localStorage.getItem('kc_pending') || 'null'); } catch (e) { pend = null; }
    if (pend && p.kind === 'worker') { localStorage.removeItem('kc_pending'); return go(pend.type === 'join' ? '#/join/' + pend.code : '#/claim/' + pend.code); }
    go(homeFor(p));
  }
  function scrRecovery() {
    var p = S.prof;
    if (!p.recovery) { p.recoveryPending = false; saveProfile(p); return go(homeFor(p)); }
    var digits = p.recovery.replace(/[^0-9A-Za-z]/g, '');
    return { title: t('recovery_title'), body: [
      h('p', null, t('recovery_help')),
      h('p', { class: 'reccode mono', 'aria-label': digits.split('').join(' ') }, p.recovery),
      linkBtn(t('print'), '#/print/recovery', 'main', 'print'),
      h('p', { class: 'small' }, t('recovery_lost_both')),
      h('section', { class: 'box' }, h('h2', null, t('recovery_trusted')), h('p', { class: 'small' }, t('recovery_trusted_help')),
        h('a', { class: 'btn ghost', href: waLink('', t('recovery_trusted_msg', { name: p.name, code: p.recovery })), target: '_blank', rel: 'noopener' }, icon('whatsapp'), t('send_whatsapp'))),
    ], main: btn(t('recovery_wrote'), function () {
      p.recoveryPending = false;
      saveProfile(p).then(function () { afterRecovery(p); });
    }, 'main') };
  }

  // ---------- add to home screen ----------
  var installEvent = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvent = e; });
  function isInstalled() { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function scrInstall() {
    var p = S.prof;
    var done = function () { p.offerInstall = false; saveProfile(p).then(function () { afterRecovery(p); }); };
    var body = [h('p', { class: 'lead' }, t('install_help'))];
    if (installEvent) {
      body.push(btn(t('install_btn'), function () {
        installEvent.prompt();
        installEvent.userChoice.then(function () { installEvent = null; done(); }, done);
      }, 'main', 'plus'));
    } else {
      body.push(h('figure', { class: 'install-pic' }, h('img', { src: '/img/install-steps.svg', alt: t('install_pic_alt'), width: '320', height: '200' }),
        h('figcaption', null, t('install_steps'))));
    }
    return { title: t('install_title'), body: body, main: btn(t(installEvent ? 'install_later' : 'install_done'), done, installEvent ? 'ghost' : 'main') };
  }

  // ---------- after opening the record on a new phone ----------
  function scrPhonesCheck() {
    var p = S.prof;
    var signOut = true;
    return { title: t('phones'), body: [
      h('p', { class: 'lead' }, t('phones_check_text', { n: p.otherPhones || 0 })),
      h('div', { class: 'switch-row' }, h('label', { for: 'so-all' }, h('span', { class: 'sw-l' }, t('phones_signout_all')), h('span', { class: 'help' }, t('phones_signout_help'))),
        h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: 'so-all', checked: true, onchange: function (e) { signOut = e.target.checked; } })),
    ], main: btn(t('continue'), function (e) {
      var b = e.currentTarget;
      var finish = function () { p.otherPhones = 0; saveProfile(p).then(function () { afterRecovery(p); }); };
      if (!signOut) return finish();
      b.disabled = true;
      KC.api('/api/devices/signout-others', {}, p.token).then(function (r) { KC.toast(t('phones_signed_out', { n: r.signedOut })); finish(); }, function (er) { b.disabled = false; KC.toast(KC.errText(er)); });
    }, 'main') };
  }

  function scrPrintRecovery() {
    var p = S.prof;
    document.body.classList.add('printing');
    setTimeout(function () { window.print(); }, 300);
    return { title: t('recovery_title'), back: p.recoveryPending ? '#/recovery' : '#/more', body: [
      h('div', { class: 'printpage' },
        h('h2', null, t('product_name')),
        h('p', null, t('print_name'), ': ', h('strong', null, p.name)),
        h('p', { class: 'reccode mono' }, p.recovery || ''),
        h('p', null, t('print_date'), ': ', KC.dateText(today()) + ' ' + today().slice(0, 4)),
        h('p', null, t('recovery_print_text'))),
      btn(t('print'), function () { window.print(); }, 'noprint', 'print'),
    ] };
  }

  // ---------- profile picker and lock ----------
  function scrWho(query) {
    if (!S.profiles.length) return go('#/start');
    var list = h('div', { class: 'tiles two' });
    S.profiles.forEach(function (p) {
      list.appendChild(h('button', { type: 'button', class: 'tile big', onclick: function () {
        if (S.prof && S.prof.id === p.id && S.unlocked[p.id]) { go(query.next ? '#' + query.next : homeFor(p)); return; }
        switchTo(p, query.next ? '#' + query.next : null);
      } }, icon(p.kind === 'employer' ? 'crew' : 'w-' + ((p.person && p.person.workType) || 'other'), 'xl'), h('span', null, p.name)));
    });
    var body = [h('p', null, t('who_help')), list];
    if (S.profiles.length < 6 && !S.demo) body.push(linkBtn(t('who_add'), '#/start', 'ghost', 'plus'));
    return { title: t('who_title'), body: body };
  }

  function failState(pid) {
    try { return JSON.parse(localStorage.getItem('kc_fail_' + pid) || '{"n":0,"until":0}'); } catch (e) { return { n: 0, until: 0 }; }
  }
  function scrPin(query) {
    var p = S.prof;
    if (!p) return go('#/who');
    if (!needsLock(p)) return go(query.next ? '#' + query.next : homeFor(p));
    var err = h('p', { class: 'err', role: 'alert' });
    var wait = h('p', { class: 'note', 'aria-live': 'polite' });
    var timer = null;
    function tick() {
      var f = failState(p.id);
      var left = Math.ceil((f.until - Date.now()) / 1000);
      if (left > 0) { wait.hidden = false; wait.textContent = t('pin_wait', { n: Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2) }); }
      else { wait.hidden = true; clearInterval(timer); timer = null; }
    }
    var pad = pinPad({
      label: t('pin_enter'),
      locked: function () { return failState(p.id).until > Date.now(); },
      onDone: function (pin, reset) {
        var check = p.pinStale && navigator.onLine
          ? KC.api('/api/pin/check', { pin: pin }, p.token).then(function () { return newPinHash(pin).then(function (hp) { p.pinHash = hp.pinHash; p.pinSalt = hp.pinSalt; p.pinStale = false; p.pinChangedAt = Date.now(); return saveProfile(p).then(function () { return true; }); }); }, function (e) { if (e.code === 'wrong_pin') return false; throw e; })
          : hashPin(pin, p.pinSalt).then(function (hsh) { return hsh === p.pinHash; });
        check.then(function (ok) {
          if (ok) {
            localStorage.removeItem('kc_fail_' + p.id);
            S.unlocked[p.id] = true;
            touchActive();
            go(query.next ? '#' + query.next : homeFor(p));
            return;
          }
          var f = failState(p.id);
          f.n++;
          if (f.n >= 10) f.until = Date.now() + 15 * 60000; else if (f.n >= 5 && f.n % 5 === 0) f.until = Date.now() + 60000;
          localStorage.setItem('kc_fail_' + p.id, JSON.stringify(f));
          err.textContent = t('pin_wrong');
          reset();
          if (!timer) { timer = setInterval(tick, 1000); tick(); }
        }, function (e) { err.textContent = KC.errText(e); reset(); });
      },
    });
    tick();
    if (failState(p.id).until > Date.now()) timer = setInterval(tick, 1000);
    var body = [h('p', { class: 'center big' }, p.name), p.pinStale ? h('p', { class: 'note' }, t('pin_changed_elsewhere')) : null, pad, err, wait,
      h('p', { class: 'center' }, h('a', { href: '#/restore' }, t('pin_forgot')))];
    if (S.profiles.length > 1) body.push(h('p', { class: 'center' }, h('a', { href: '#/who' }, t('who_switch'))));
    return { title: t('pin_title'), body: body };
  }

  // ---------- worker home ----------
  function scrHome() {
    var recs = S.recs;
    var body = [];
    if (!recs.length) {
      return { title: t('nav_home'), nav: 'worker', body: [
        h('div', { class: 'empty' }, h('h2', null, t('home_empty_title')), h('p', null, t('home_empty_text')),
          S.demo ? null : h('p', null, h('a', { href: '#/demo' }, t('see_sample_first')))),
      ], main: linkBtn(t('add_work'), '#/add', 'main', 'plus') };
    }
    var bal = C.balances(recs);
    if (bal.totalDue > 0) {
      var top = Object.keys(bal.byPayer).filter(function (k) { return bal.byPayer[k].due > 0; }).sort(function (a, b) { return bal.byPayer[b].due - bal.byPayer[a].due; });
      var band = h('section', { class: 'dueband', 'aria-labelledby': 'due-h' },
        h('p', { id: 'due-h', class: 'due-l' }, t('due_to_you')),
        h('p', { class: 'due-v num' }, KC.money(bal.totalDue)),
        h('p', { class: 'due-s' }, t('from_people', { n: bal.people })));
      var ul = h('ul', { class: 'due-list' });
      top.slice(0, 3).forEach(function (pid) {
        ul.appendChild(h('li', null, h('a', { href: '#/payer/' + pid }, KC.nameEl(payerName(pid)), h('span', { class: 'num' }, KC.money(bal.byPayer[pid].due)), icon('chev', 's'))));
      });
      band.appendChild(ul);
      if (top.length > 3) band.appendChild(h('a', { href: '#/payers', class: 'see-all' }, t('see_all')));
      body.push(band);
    }
    if (bal.advance > 0) body.push(h('p', { class: 'note' }, t('advance_not_worked', { amount: KC.money(bal.advance) })));
    var mk = S.homeMonth || today().slice(0, 7);
    var mt = C.monthTotals(recs, mk, today());
    body.push(h('section', { class: 'box month', 'aria-label': t('this_month') },
      h('div', { class: 'month-head' },
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('prev_month'), onclick: function () { S.homeMonth = C.addMonths(mk, -1); route(true); } }, icon('back')),
        h('h2', null, KC.monthText(mk)),
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('next_month'), disabled: mk >= today().slice(0, 7), onclick: function () { S.homeMonth = C.addMonths(mk, 1); route(true); } }, icon('chev'))),
      h('dl', { class: 'figs three' },
        figure(t('days_worked'), C.qtyText(mt.days)),
        figure(t('earned'), KC.money(mt.earned)),
        figure(t('received'), KC.money(mt.received)))));
    var waiting = recs.filter(function (r) { return r.status === 'waiting'; });
    if (waiting.length) body.push(h('a', { class: 'notice-row', href: '#/records?f=waiting' }, icon('clock'), h('span', null, t('home_waiting', { n: waiting.length })), icon('chev', 's')));
    var needs = recs.filter(function (r) { return r.status === 'payer_added'; });
    needs.slice(0, 3).forEach(function (r) {
      var changed = (r.answers || []).some(function (a) { return a.side === 'worker' && a.v < r.version; });
      body.push(h('a', { class: 'notice-row warn', href: '#/r/' + r.id }, icon('building'), h('span', null, t(changed ? 'home_needs_changed' : 'home_needs', { name: payerName(r.payerId), what: r.kind === 'work' ? KC.qtyText(r.data.unit, r.data.qty) : KC.money(r.data.amount) })), icon('chev', 's')));
    });
    var conflicts = recs.filter(function (r) { return r.conflictVersion; });
    if (conflicts.length) body.push(h('a', { class: 'notice-row bad', href: '#/r/' + conflicts[0].id }, icon('alert'), h('span', null, t('home_conflict', { n: conflicts.length })), icon('chev', 's')));
    var failed = recs.filter(function (r) { return r.localError; });
    if (failed.length) body.push(h('a', { class: 'notice-row bad', href: '#/r/' + failed[0].id }, icon('alert'), h('span', null, t('home_not_saved', { n: failed.length })), icon('chev', 's')));
    var oldBox = h('div');
    body.push(oldBox);
    S.db.outbox(S.prof.id).then(function (items) {
      var old = items.filter(function (i) { return Date.now() - i.createdAt > 86400000; });
      if (old.length) oldBox.appendChild(h('p', { class: 'note warn' }, icon('cloud-off'), t('home_unsent_old', { n: old.length })));
    });
    if (KC.canSpeak()) {
      body.push(btn(t('read_aloud'), function () {
        var words = [];
        if (bal.totalDue > 0) words.push(t('due_to_you') + ' ' + KC.money(bal.totalDue) + ', ' + t('from_people', { n: bal.people }));
        words.push(KC.monthText(mk) + '. ' + t('days_worked') + ' ' + C.qtyText(mt.days) + '. ' + t('earned') + ' ' + KC.money(mt.earned) + '. ' + t('received') + ' ' + KC.money(mt.received));
        KC.speak(words.join('. '));
      }, 'ghost', 'speaker'));
    }
    body.push(h('a', { class: 'blocklink', href: '#/payers' }, t('see_payers'), icon('chev', 's')));
    // Both actions in one row, so the fixed bar takes less of a small screen.
    return { title: t('nav_home'), nav: 'worker', body: body, main: h('div', { class: 'actrow' }, linkBtn(t('add_work'), '#/add', 'main', 'plus'), linkBtn(t('add_payment'), '#/pay', 'ghost', 'rupee')) };
  }
  // words: the value is a name, place or note, not an amount or a count.
  function figure(label, value, words) { return h('div', { class: 'fig' }, h('dt', { class: 'fig-l' }, label), h('dd', { class: words ? 'fig-v words' : 'fig-v num' }, value)); }

  // ---------- add work ----------
  function recentPayers() {
    var last = {};
    S.recs.forEach(function (r) { var d = r.updatedAt || r.createdAt || 0; if (!last[r.payerId] || last[r.payerId] < d) last[r.payerId] = d; });
    return S.payers.slice().sort(function (a, b) { return (last[b.id] || b.createdAt || 0) - (last[a.id] || a.createdAt || 0); });
  }
  function lastFor(payerId, unit) {
    for (var i = 0; i < S.recs.length; i++) {
      var r = S.recs[i];
      if (r.payerId === payerId && r.kind === 'work' && (!unit || r.data.unit === unit)) return r.data;
    }
    return null;
  }
  function payerPicker(f, onPick, legend) {
    var wrap = h('div');
    var newBox = h('div', { class: 'stack newpayer' });
    var list = recentPayers().slice(0, 6);
    var opts = list.map(function (p) { return { value: p.id, label: p.name }; });
    opts.push({ value: '_new', label: t('new_person') });
    var name = h('input', { id: 'f-pname', type: 'text', maxlength: '60', value: f.newName || '', oninput: function (e) { f.newName = e.target.value; } });
    var phone = h('input', { id: 'f-pphone', type: 'tel', inputmode: 'tel', maxlength: '15', value: f.newPhone || '', oninput: function (e) { f.newPhone = e.target.value; } });
    newBox.appendChild(field('f-pname', t('payer_name'), name, null, KC.micButton(name)));
    newBox.appendChild(group(t('payer_type_optional'), radios('ptype', ['contractor', 'household', 'shop', 'farm', 'other'].map(function (v) { return { value: v, label: t('type_' + v) }; }), f.newType || '', function (v) { f.newType = v; })));
    newBox.appendChild(field('f-pphone', t('payer_phone_optional'), phone, t('payer_phone_help')));
    newBox.hidden = f.payerId !== '_new';
    wrap.appendChild(group(legend || t('work_for'), radios('payer', opts, f.payerId, function (v) { f.payerId = v; newBox.hidden = v !== '_new'; if (v === '_new') name.focus(); onPick(v); }, 'payers'), 'f-payer'));
    wrap.appendChild(h('p', { class: 'err', id: 'f-payer-err', role: 'alert' }));
    wrap.appendChild(newBox);
    return wrap;
  }
  function ensurePayer(f) {
    if (f.payerId !== '_new') return Promise.resolve(f.payerId);
    var id = newId('p');
    var p = { pid: S.prof.id, id: id, name: f.newName.trim(), type: f.newType || 'other', phone: C.cleanPhone(f.newPhone) || '', place: '', createdAt: Date.now(), updatedAt: Date.now() };
    return S.db.put('payers', p).then(function () { return queue('payer.save', { id: id, name: p.name, type: p.type, phone: p.phone, place: '' }); }).then(function () { S.payers.push(p); return id; });
  }
  function checkNewPayer(f) {
    if (!f.payerId) { setErr('f-payer', t('err_pick_payer')); var r = q('#f-payer input'); if (r) r.focus(); return false; }
    setErr('f-payer', '');
    if (f.payerId === '_new') {
      if (!(f.newName || '').trim()) { setErr('f-pname', t('err_payer_name')); return false; }
      if (f.newPhone && !C.cleanPhone(f.newPhone)) { setErr('f-pphone', t('err_field_phone')); return false; }
    }
    return true;
  }
  function errFor(field, reason) {
    var k = 'err_' + field + '_' + reason;
    if (KC.has(k)) return t(k);
    if (KC.has('err_r_' + reason)) return t('err_r_' + reason);
    return t('err_check_field');
  }

  function scrAdd(editId, query) {
    var rec = editId ? findRec(editId) : null;
    if (editId && (!rec || rec.kind !== 'work' || rec.author !== 'worker')) return notFoundScreen();
    var d = rec ? rec.data : {};
    var tdy = today();
    var f = {
      payerId: rec ? rec.payerId : (query.payer || ''), workType: d.work_type || (S.prof.person && S.prof.person.workType) || 'mason', workOther: d.work_other || (S.prof.person && S.prof.person.workOther) || '',
      when: rec ? (d.date_from === tdy && d.date_to === tdy ? 'today' : (d.date_from === C.addDays(tdy, -1) && d.date_to === d.date_from ? 'yesterday' : 'pick')) : 'today',
      from: d.date_from || tdy, to: d.date_to || tdy, unit: d.unit || 'day', qty: d.qty || 1, rate: d.rate ? String(d.rate / 100) : '',
      money: rec ? (d.paid === 0 ? 'none' : d.paid >= d.earned ? 'full' : 'part') : 'none', paidStr: d.paid ? String(d.paid / 100) : '', method: d.method || 'cash',
      place: d.place || '', note: d.note || '', rateTouched: !!rec,
      leave: d.leave ? String(d.leave) : '', otHours: d.ot_hours ? String(d.ot_hours) : '', otRate: d.ot_rate ? String(d.ot_rate / 100) : '', otOpen: !!d.ot_hours,
    };
    var earnedOut = h('output', { class: 'earned num', 'aria-live': 'polite', for: 'f-qty f-rate' });
    var qtyIn = h('input', { id: 'f-qty', type: 'text', inputmode: 'decimal', value: String(f.qty), oninput: function (e) { f.qty = e.target.value; update(); } });
    var leaveIn = h('input', { id: 'f-leave', type: 'text', inputmode: 'numeric', maxlength: '3', value: f.leave, oninput: function (e) { f.leave = e.target.value; update(); } });
    var leaveBox = field('f-leave', t('leave_days'), leaveIn, t('leave_help'));
    var otHoursIn = h('input', { id: 'f-othours', type: 'text', inputmode: 'decimal', maxlength: '5', value: f.otHours, oninput: function (e) { f.otHours = e.target.value; update(); } });
    var otRateIn = h('input', { id: 'f-otrate', type: 'text', inputmode: 'numeric', maxlength: '7', value: f.otRate, oninput: function (e) { f.otRate = e.target.value; f.otRateTouched = true; update(); } });
    var otFields = h('div', { class: 'row two' }, field('f-othours', t('ot_hours'), otHoursIn), field('f-otrate', t('ot_rate'), h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), otRateIn)));
    otFields.hidden = !f.otOpen;
    var otToggle = h('button', { type: 'button', class: 'linkbtn', 'aria-expanded': f.otOpen ? 'true' : 'false', onclick: function () {
      f.otOpen = !f.otOpen; otFields.hidden = !f.otOpen; otToggle.setAttribute('aria-expanded', f.otOpen ? 'true' : 'false');
      if (f.otOpen && !f.otRate && !isNaN(rateP()) && rateP() > 0) { f.otRate = String(Math.round(rateP() / 8) / 100); otRateIn.value = f.otRate; }
      if (f.otOpen) otHoursIn.focus();
      update();
    } }, icon('plus', 's'), t('ot_add'));
    var otBox = h('div', { class: 'otbox' }, otToggle, otFields);
    var rateIn = h('input', { id: 'f-rate', type: 'text', inputmode: 'numeric', maxlength: '9', value: f.rate, oninput: function (e) { f.rate = e.target.value; f.rateTouched = true; update(); } });
    var rateBy = {};
    var paidIn = h('input', { id: 'f-paid', type: 'text', inputmode: 'numeric', maxlength: '9', value: f.paidStr, oninput: function (e) { f.paidStr = e.target.value; } });
    var placeIn = h('input', { id: 'f-place', type: 'text', maxlength: '60', value: f.place, oninput: function (e) { f.place = e.target.value; } });
    var noteIn = h('textarea', { id: 'f-note', maxlength: '500', rows: '2', oninput: function (e) { f.note = e.target.value; } });
    noteIn.value = f.note;
    var fromIn = h('input', { id: 'f-from', type: 'date', value: f.from, max: C.addDays(tdy, 1), min: '2000-01-01', onchange: function (e) { f.from = e.target.value; if (f.to < f.from) { f.to = f.from; toIn.value = f.to; } autoQty(); update(); } });
    var toIn = h('input', { id: 'f-to', type: 'date', value: f.to, max: C.addDays(tdy, 1), min: '2000-01-01', onchange: function (e) { f.to = e.target.value; autoQty(); update(); } });
    var pickBox = h('div', { class: 'row two' }, field('f-from', t('from_date'), fromIn), field('f-to', t('to_date'), toIn));
    pickBox.hidden = f.when !== 'pick';
    var rateLabel = h('label', { for: 'f-rate' });
    var stepper = h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'stepbtn', 'aria-label': t('less'), onclick: function () { step(-0.5); } }, icon('minus')),
      qtyIn,
      h('button', { type: 'button', class: 'stepbtn', 'aria-label': t('more_qty'), onclick: function () { step(0.5); } }, icon('plus')));
    var qtyLabel = h('label', { for: 'f-qty' });
    var qtyField = h('div', { class: 'field' }, qtyLabel, stepper, h('p', { class: 'err', id: 'f-qty-err', role: 'alert' }));
    var partBox = field('f-paid', t('how_much_got'), h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), paidIn));
    var methodBox = group(t('paid_how'), radios('method', [{ value: 'cash', label: t('method_cash'), icon: 'm-cash' }, { value: 'upi', label: t('method_upi'), icon: 'm-upi' }], f.method, function (v) { f.method = v; }, 'tiles2'));
    var workShow = h('div', { class: 'row between' });
    var workGrid = h('div');
    workGrid.hidden = true;
    var otherIn = h('input', { id: 'f-wother', type: 'text', maxlength: '40', value: f.workOther, oninput: function (e) { f.workOther = e.target.value; drawWork(); } });
    function drawWork() {
      KC.clear(workShow);
      workShow.appendChild(h('span', { class: 'chip static' }, icon('w-' + f.workType), KC.workText(f.workType, f.workOther)));
      workShow.appendChild(h('button', { type: 'button', class: 'linkbtn', 'aria-expanded': workGrid.hidden ? 'false' : 'true', onclick: function () { workGrid.hidden = !workGrid.hidden; drawWork(); } }, t('change')));
    }
    workGrid.appendChild(radios('wtype', WORKS.concat(['other']).map(function (w) { return { value: w, label: t('work_' + w), icon: 'w-' + w }; }), f.workType, function (v) { f.workType = v; otherWrap.hidden = v !== 'other'; drawWork(); }, 'tiles3'));
    var otherWrap = field('f-wother', t('work_other_label'), otherIn);
    otherWrap.hidden = f.workType !== 'other';
    workGrid.appendChild(otherWrap);
    drawWork();

    function autoQty() {
      if (f.unit !== 'day' || f.when !== 'pick' || !C.isYmd(f.from) || !C.isYmd(f.to) || f.to < f.from) return;
      f.qty = C.daysInRange(f.from, f.to);
      qtyIn.value = String(f.qty);
    }
    function step(dlt) {
      var v = C.toNumber(f.qty) || 0;
      v = Math.max(0.5, Math.round((v + dlt) * 2) / 2);
      f.qty = v;
      qtyIn.value = String(v);
      update();
    }
    function dates() {
      if (f.when === 'today') return [tdy, tdy];
      if (f.when === 'yesterday') { var y = C.addDays(tdy, -1); return [y, y]; }
      return [f.from, f.to];
    }
    function rateP() { return C.toPaise(f.rate === '' ? '0' : f.rate); }
    function preview() {
      var dt = dates();
      var data = { payer_id: 'p' + 'a'.repeat(15), work_type: f.workType, work_other: f.workOther, date_from: dt[0], date_to: dt[1], unit: f.unit, qty: f.unit === 'job' ? 1 : C.toNumber(f.qty), rate: rateP(), paid: 0 };
      if (f.unit === 'month' && f.leave !== '') data.leave = C.toNumber(f.leave);
      if (f.unit === 'day' && f.otOpen && f.otHours !== '') { data.ot_hours = C.toNumber(f.otHours); data.ot_rate = C.toPaise(f.otRate || 'x'); }
      return data;
    }
    function update() {
      rateLabel.textContent = t(f.unit === 'hour' ? 'rate_hour' : f.unit === 'job' ? 'rate_job' : f.unit === 'month' ? 'rate_month' : 'rate_day');
      qtyLabel.textContent = t(f.unit === 'hour' ? 'how_many_hours' : f.unit === 'month' ? 'how_many_months' : 'how_many_days');
      qtyField.hidden = f.unit === 'job';
      leaveBox.hidden = f.unit !== 'month';
      otBox.hidden = f.unit !== 'day';
      var res = C.checkRecord('work', preview(), tdy);
      earnedOut.textContent = res.ok ? KC.money(res.data.earned) : (isNaN(rateP()) ? '' : KC.money(C.earned(f.unit, C.toNumber(f.qty) || 0, rateP())));
      partBox.hidden = f.money !== 'part';
      methodBox.hidden = f.money === 'none';
    }
    function prefill(pid) {
      if (pid === '_new' || f.rateTouched) return;
      var last = lastFor(pid, f.unit) || lastFor(pid);
      if (last) {
        if (last.unit === f.unit) { f.rate = String(last.rate / 100); rateIn.value = f.rate; }
        if (!f.place && last.place) { f.place = last.place; placeIn.value = f.place; }
        update();
      }
    }
    if (f.payerId && !rec) prefill(f.payerId);

    var body = [
      payerPicker(f, prefill),
      group(t('work'), h('div', null, workShow, workGrid)),
      group(t('when'), h('div', null, radios('when', [{ value: 'today', label: t('today'), icon: 'd-today' }, { value: 'yesterday', label: t('yesterday'), icon: 'd-yesterday' }, { value: 'pick', label: t('pick_dates'), icon: 'd-pick' }], f.when, function (v) { f.when = v; pickBox.hidden = v !== 'pick'; autoQty(); update(); }, 'tiles3'), pickBox)),
      group(t('how_long'), h('div', null, radios('unit', [{ value: 'day', label: t('unit_day'), icon: 'u-day' }, { value: 'hour', label: t('unit_hour'), icon: 'u-hour' }, { value: 'month', label: t('unit_month'), icon: 'u-month' }, { value: 'job', label: t('unit_job'), icon: 'u-job' }], f.unit, function (v) {
        // A rate belongs to its unit: 500 a day is not 500 a month. The new unit gets what was typed for it
        // earlier in this form, else this payer's last rate for it, else an empty box.
        rateBy[f.unit] = { rate: f.rate, touched: f.rateTouched };
        f.unit = v;
        var kept = rateBy[v];
        var lastRate = !kept && f.payerId && f.payerId !== '_new' ? lastFor(f.payerId, v) : null;
        f.rate = kept ? kept.rate : lastRate ? String(lastRate.rate / 100) : '';
        f.rateTouched = kept ? kept.touched : false;
        rateIn.value = f.rate;
        setErr('f-rate', '');
        if (v === 'month' && !rec && f.when !== 'pick') { f.when = 'pick'; f.from = tdy.slice(0, 8) + '01'; f.to = tdy; fromIn.value = f.from; toIn.value = f.to; pickBox.hidden = false; var wp = q('#when-pick'); if (wp) wp.checked = true; markChip('when', 'pick'); }
        if (v === 'month') { f.qty = 1; qtyIn.value = '1'; }
        update();
      }, 'tiles4'), qtyField, leaveBox, otBox)),
      h('div', { class: 'field' }, rateLabel, h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), rateIn), h('p', { class: 'err', id: 'f-rate-err', role: 'alert' })),
      h('div', { class: 'earned-box' }, h('span', { class: 'fig-l' }, t('earned')), earnedOut),
      group(t('money'), h('div', null, radios('money', [{ value: 'full', label: t('paid_full'), icon: 'm-full' }, { value: 'part', label: t('paid_part'), icon: 'm-part' }, { value: 'none', label: t('paid_none'), icon: 'm-none' }], f.money, function (v) { f.money = v; update(); if (v === 'part') paidIn.focus(); }, 'tiles3'), partBox, methodBox)),
      field('f-place', t('place_optional'), placeIn),
      field('f-note', t('note_optional'), noteIn, null, KC.micButton(noteIn)),
    ];
    if (rec && rec.status === 'removed') body.unshift(h('p', { class: 'note' }, t('editing_removed')));
    update();
    var saving = false;
    var saveBtn = btn(t('save'), function () { save(); }, 'main', 'check');
    function save(skipWarn) {
      if (saving) return;
      if (!checkNewPayer(f)) return;
      var dt = dates();
      var rp = rateP();
      var qn = C.toNumber(f.qty);
      if (isNaN(rp)) return setErr('f-rate', t('err_r_number'));
      if (f.unit !== 'job' && (isNaN(qn) || qn <= 0)) return setErr('f-qty', t('err_r_zero'));
      var data = preview();
      data.payer_id = f.payerId === '_new' ? 'p' + 'a'.repeat(15) : f.payerId;
      if (data.leave !== undefined && isNaN(data.leave)) return setErr('f-leave', t('err_r_number'));
      if (data.ot_hours !== undefined && (isNaN(data.ot_hours) || isNaN(data.ot_rate))) return setErr(isNaN(data.ot_hours) ? 'f-othours' : 'f-otrate', t('err_r_number'));
      var pre = C.checkRecord('work', data, tdy);
      var earned = pre.ok ? pre.data.earned : C.earned(f.unit, qn || 1, rp);
      var paid = f.money === 'full' ? earned : f.money === 'part' ? C.toPaise(f.paidStr || 'x') : 0;
      if (f.money === 'part' && (isNaN(paid) || paid <= 0)) return setErr('f-paid', t('err_part_amount'));
      data.paid = paid; data.method = f.method; data.place = f.place; data.note = f.note;
      var res = C.checkRecord('work', data, tdy);
      if (!res.ok) {
        var map = { date_from: f.when === 'pick' ? 'f-from' : 'f-from', date_to: 'f-to', qty: 'f-qty', rate: 'f-rate', paid: f.money === 'part' ? 'f-paid' : 'f-rate', note: 'f-note', place: 'f-place', work_other: 'f-wother', leave: 'f-leave', ot_hours: 'f-othours', ot_rate: 'f-otrate' };
        if ((res.field === 'date_from' || res.field === 'date_to') && f.when !== 'pick') { f.when = 'pick'; pickBox.hidden = false; q('#when-pick').checked = true; markChip('when', 'pick'); }
        return setErr(map[res.field] || 'f-rate', errFor(res.field, res.reason));
      }
      ['f-qty', 'f-rate', 'f-paid', 'f-from', 'f-to', 'f-leave', 'f-othours', 'f-otrate'].forEach(function (id) { setErr(id, ''); });
      if (!skipWarn && f.payerId !== '_new') {
        var dup = C.findDuplicate(S.recs, f.payerId, dt[0], dt[1], rec && rec.id, f.unit);
        if (dup) {
          return dupSheet(t('warn_dup', { name: payerName(f.payerId), date: KC.rangeText(dup.data.date_from, dup.data.date_to) }), dup, function () { save(true); });
        }
      }
      if (!skipWarn && f.unit === 'day') {
        var span = C.daysInRange(dt[0], dt[1]);
        var per = res.data.qty / span;
        for (var dd = dt[0]; dd <= dt[1]; dd = C.addDays(dd, 1)) {
          var load = C.dayLoad(S.recs, dd, rec && rec.id);
          if (load.days + per > 1.5) {
            var other = load.records[0];
            return dupSheet(t('warn_busy', { days: KC.qtyText('day', Math.round(load.days * 2) / 2), date: KC.dateText(dd), name: payerName(other.payerId) }), null, function () { save(true); });
          }
        }
      }
      saving = true;
      saveBtn.disabled = true;
      ensurePayer(f).then(function (pid) {
        res.data.payer_id = pid;
        var data2 = C.checkRecord('work', res.data, tdy).data;
        if (rec) {
          if (['confirmed', 'days_confirmed'].indexOf(rec.status) >= 0 && !skipWarn) {
            saving = false; saveBtn.disabled = false;
            return confirmSheet(t('edit_confirmed_title'), t('edit_confirmed_text', { name: payerName(rec.payerId) }), t('change_it'), t('keep_it')).then(function (yes) { if (yes) { saving = true; doEdit(data2); } });
          }
          return doEdit(data2);
        }
        var r = { id: newId('r'), kind: 'work', author: 'worker', payerId: pid, version: 0, status: 'self', data: data2, versions: [], answers: [], asks: 0, createdAt: Date.now() };
        addLocalVersion(r, data2);
        return saveRecordLocal(r, 'record.create').then(afterSave);
      }).catch(function (e) { saving = false; saveBtn.disabled = false; KC.toast(KC.errText(e)); });
    }
    function doEdit(data2) {
      var base = rec.version;
      if (rec.versions && rec.versions.length && rec.versions[rec.versions.length - 1].pending) base = rec.version;
      addLocalVersion(rec, data2);
      return saveRecordLocal(rec, 'record.edit', base).then(afterSave);
    }
    function afterSave() {
      if (!navigator.storage || !navigator.storage.persist || localStorage.getItem('kc_persist')) { /* asked already */ } else { navigator.storage.persist(); localStorage.setItem('kc_persist', '1'); }
      KC.toast(navigator.onLine ? t('saved') : t('saved_offline'));
      history.length > 1 && !query.payer ? history.back() : go(rec ? '#/r/' + rec.id : '#/home');
    }
    return { title: rec ? t('edit_work') : t('add_work'), back: rec ? '#/r/' + rec.id : '#/home', body: body, main: saveBtn, cls: 'form' };
  }

  function dupSheet(text, other, onAnyway) {
    openSheet(t('warn_title'), function (body, close) {
      body.appendChild(h('p', null, text));
      body.appendChild(h('div', { class: 'stack' },
        btn(t('add_anyway'), function () { close(); onAnyway(); }, 'main'),
        other ? btn(t('open_other'), function () { close(); go('#/r/' + other.id); }, 'ghost') : btn(t('back'), close, 'ghost')));
    });
  }

  // ---------- add payment ----------
  function scrPay(editId, query) {
    var rec = editId ? findRec(editId) : null;
    if (editId && (!rec || rec.kind !== 'payment' || rec.author !== 'worker')) return notFoundScreen();
    var d = rec ? rec.data : {};
    var tdy = today();
    var f = { payerId: rec ? rec.payerId : (query.payer || ''), date: d.date_from || tdy, amount: d.amount ? String(d.amount / 100) : '', method: d.method || 'cash', kind: d.pay_kind || 'payment', note: d.note || '' };
    f.when = f.date === tdy ? 'today' : f.date === C.addDays(tdy, -1) ? 'yesterday' : 'pick';
    var dateIn = h('input', { id: 'f-date', type: 'date', value: f.date, max: C.addDays(tdy, 1), min: '2000-01-01', onchange: function (e) { f.date = e.target.value; } });
    var dateBox = field('f-date', t('date'), dateIn);
    dateBox.hidden = f.when !== 'pick';
    var amtIn = h('input', { id: 'f-amount', type: 'text', inputmode: 'numeric', maxlength: '9', value: f.amount, oninput: function (e) { f.amount = e.target.value; } });
    var noteIn = h('textarea', { id: 'f-note', maxlength: '500', rows: '2', oninput: function (e) { f.note = e.target.value; } });
    noteIn.value = f.note;
    var saving = false;
    var saveBtn = btn(t('save'), function () {
      if (saving || !checkNewPayer(f)) return;
      var amt = C.toPaise(f.amount || 'x');
      if (isNaN(amt) || amt < 100) return setErr('f-amount', t('err_amount'));
      var day = f.when === 'today' ? tdy : f.when === 'yesterday' ? C.addDays(tdy, -1) : f.date;
      var data = { payer_id: f.payerId === '_new' ? 'p' + 'a'.repeat(15) : f.payerId, date_from: day, amount: amt, method: f.method, pay_kind: f.kind, note: f.note };
      var res = C.checkRecord('payment', data, tdy);
      if (!res.ok) return setErr(res.field === 'amount' ? 'f-amount' : res.field === 'note' ? 'f-note' : 'f-date', errFor(res.field, res.reason));
      saving = true; saveBtn.disabled = true;
      ensurePayer(f).then(function (pid) {
        res.data.payer_id = pid;
        if (rec) { var base = rec.version; addLocalVersion(rec, res.data); return saveRecordLocal(rec, 'record.edit', base); }
        var r = { id: newId('r'), kind: 'payment', author: 'worker', payerId: pid, version: 0, status: 'self', data: res.data, versions: [], answers: [], asks: 0, createdAt: Date.now() };
        addLocalVersion(r, res.data);
        return saveRecordLocal(r, 'record.create');
      }).then(function () {
        KC.toast(navigator.onLine ? t('saved') : t('saved_offline'));
        go(rec ? '#/r/' + rec.id : '#/home');
      }).catch(function (e) { saving = false; saveBtn.disabled = false; KC.toast(KC.errText(e)); });
    }, 'main', 'check');
    return { title: rec ? t('edit_payment') : t('add_payment'), back: rec ? '#/r/' + rec.id : '#/home', cls: 'form', body: [
      payerPicker(f, function () {}, t('who_paid')),
      group(t('when'), h('div', null, radios('when', [{ value: 'today', label: t('today'), icon: 'd-today' }, { value: 'yesterday', label: t('yesterday'), icon: 'd-yesterday' }, { value: 'pick', label: t('pick_date'), icon: 'd-pick' }], f.when, function (v) { f.when = v; dateBox.hidden = v !== 'pick'; }, 'tiles3'), dateBox)),
      field('f-amount', t('amount'), h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), amtIn)),
      group(t('paid_how'), radios('method', [{ value: 'cash', label: t('method_cash'), icon: 'm-cash' }, { value: 'upi', label: t('method_upi'), icon: 'm-upi' }], f.method, function (v) { f.method = v; }, 'tiles2')),
      group(t('payment_kind'), radios('pkind', [{ value: 'advance', label: t('pk_advance') }, { value: 'payment', label: t('pk_payment') }], f.kind, function (v) { f.kind = v; })),
      field('f-note', t('note_optional'), noteIn, null, KC.micButton(noteIn)),
    ], main: saveBtn };
  }

  // ---------- records ----------
  function recRow(r) {
    var d = r.data;
    var what = r.kind === 'work' ? KC.qtyText(d.unit, d.qty) : t(d.pay_kind === 'advance' ? 'pk_advance' : 'pk_payment');
    var amount = r.kind === 'work' ? KC.money(d.earned) : KC.money(d.amount);
    return h('li', null, h('a', { href: '#/r/' + r.id, class: 'recrow' },
      h('span', { class: 'rr-date' }, KC.rangeText(d.date_from, d.date_to)),
      h('span', { class: 'rr-main' }, icon(r.kind === 'work' ? 'w-' + (d.work_type || 'other') : 'rupee', 's'), KC.nameEl(S.prof.kind === 'employer' ? (r.workerName || '') : payerName(r.payerId), 'span', 'rr-who'), h('span', { class: 'rr-what' }, what)),
      h('span', { class: 'rr-amt num' }, amount),
      h('span', { class: 'rr-st' }, stampFor(r), r.localError ? h('span', { class: 'stamp st-disputed' }, icon('alert'), t('not_saved')) : null)));
  }
  function scrRecords(query) {
    if (query.f) S.filter = query.f;
    var filters = [['all', 'f_all'], ['self', 'f_self'], ['waiting', 'f_waiting'], ['confirmed', 'f_confirmed'], ['payments', 'f_payments'], ['needs', 'f_needs'], ['removed', 'f_removed']];
    var list = S.recs.filter(function (r) {
      if (S.payerFilter && r.payerId !== S.payerFilter) return false;
      switch (S.filter) {
        case 'self': return r.status === 'self';
        case 'waiting': return r.status === 'waiting';
        case 'confirmed': return r.status === 'confirmed' || r.status === 'days_confirmed';
        case 'payments': return r.kind === 'payment' && r.status !== 'removed';
        case 'needs': return r.status === 'payer_added';
        case 'removed': return r.status === 'removed';
        default: return r.status !== 'removed';
      }
    });
    var body = [];
    body.push(h('div', { class: 'chips scroll', role: 'group', 'aria-label': t('filter') }, filters.map(function (fl) {
      return h('button', { type: 'button', class: 'chip' + (S.filter === fl[0] ? ' on' : ''), 'aria-pressed': S.filter === fl[0] ? 'true' : 'false', onclick: function () { S.filter = fl[0]; S.listLimit = 100; location.hash = '#/records'; route(true); } }, t(fl[1]));
    })));
    if (S.payers.length > 1) {
      var sel = h('select', { id: 'f-payerfilter', onchange: function (e) { S.payerFilter = e.target.value; route(true); } }, h('option', { value: '' }, t('all_payers')), S.payers.map(function (p) { return h('option', { value: p.id, selected: p.id === S.payerFilter }, p.name); }));
      body.push(h('div', { class: 'field inline' }, h('label', { for: 'f-payerfilter' }, t('payer')), sel));
    }
    if (!S.recs.length) {
      body.push(h('div', { class: 'empty' }, h('h2', null, t('records_empty')), linkBtn(t('add_work'), '#/add', 'main', 'plus')));
      return { title: t('nav_records'), nav: 'worker', body: body };
    }
    if (!list.length) {
      body.push(h('div', { class: 'empty' }, h('p', null, t('records_none_match')), btn(t('show_all'), function () { S.filter = 'all'; S.payerFilter = ''; location.hash = '#/records'; route(true); })));
      return { title: t('nav_records'), nav: 'worker', body: body, main: linkBtn(t('add_work'), '#/add', 'main', 'plus') };
    }
    var shown = list.slice(0, S.listLimit);
    var tdy = today();
    var months = {};
    var order = [];
    // Each record sits under the month it counts in (C.recordMonth), the same month Home and the card use,
    // so a week from 30 Nov to 6 Dec is listed and counted under December. Newest month first.
    shown.forEach(function (r) { var k = C.recordMonth(r.data, tdy); if (!months[k]) { months[k] = []; order.push(k); } months[k].push(r); });
    order.sort().reverse();
    order.forEach(function (k) {
      var mt = C.monthTotals(list, k, tdy);
      body.push(h('section', { class: 'monthgroup' },
        h('h2', { class: 'mg-head' }, h('span', null, KC.monthText(k)), h('span', { class: 'mg-tot small' }, t('month_totals', { days: t('days', { n: mt.days === 1 ? 1 : C.qtyText(mt.days) }), earned: KC.money(mt.earned), received: KC.money(mt.received) }))),
        h('ul', { class: 'ruled recs' }, months[k].map(recRow))));
    });
    if (list.length > S.listLimit) body.push(btn(t('show_more'), function () { S.listLimit += 100; route(true); }, 'ghost'));
    return { title: t('nav_records'), nav: 'worker', body: body, main: linkBtn(t('add_work'), '#/add', 'main', 'plus') };
  }

  function fieldValue(fieldName, v, rec) {
    if (v === null || v === undefined || v === '') return t('empty_value');
    if (['rate', 'earned', 'paid', 'amount'].indexOf(fieldName) >= 0) return KC.money(v);
    if (fieldName === 'date_from' || fieldName === 'date_to') return KC.dateText(v);
    if (fieldName === 'payer_id') return payerName(v);
    if (fieldName === 'unit') return t('unit_' + v);
    if (fieldName === 'work_type') return t('work_' + v);
    if (fieldName === 'method') return t('method_' + v);
    if (fieldName === 'pay_kind') return t('pk_' + v);
    if (fieldName === 'qty' || fieldName === 'ot_hours') return C.qtyText(v);
    if (fieldName === 'ot_rate') return KC.money(v);
    return String(v);
  }
  function detailRows(r) {
    var d = r.data;
    var rows = [];
    var add = function (label, val, words) { rows.push(figure(label, val, words)); };
    if (S.prof.kind === 'worker') add(r.kind === 'payment' ? t('who_paid') : t('work_for'), payerName(r.payerId), true); else add(t('person'), r.workerName || '', true);
    if (r.kind === 'work') {
      add(t('work'), KC.workText(d.work_type, d.work_other), true);
      add(t('dates'), KC.rangeText(d.date_from, d.date_to));
      add(t('how_long'), KC.qtyText(d.unit, d.qty));
      if (d.unit !== 'job') add(t(d.unit === 'hour' ? 'rate_hour' : d.unit === 'month' ? 'rate_month' : 'rate_day'), KC.money(d.rate));
      if (d.leave) add(t('leave_days'), String(d.leave));
      if (d.ot_hours) add(t('ot_short'), t('ot_line', { hours: KC.qtyText('hour', d.ot_hours), rate: KC.money(d.ot_rate) }));
      add(t('earned'), KC.money(d.earned));
      add(t('received'), KC.money(d.paid) + (d.paid ? ' (' + t('method_' + (d.method || 'cash')) + ')' : ''));
      add(t('due'), KC.money(Math.max(0, d.earned - d.paid)));
      if (d.place) add(t('place'), d.place, true);
    } else {
      add(t('date'), KC.dateText(d.date_from));
      add(t('amount'), KC.money(d.amount));
      add(t('payment_kind'), t('pk_' + d.pay_kind));
      add(t('paid_how'), t('method_' + d.method));
    }
    if (d.note) add(t('note'), d.note, true);
    return h('dl', { class: 'figs details' }, rows);
  }
  function meaning(r) {
    var a = lastAnswer(r);
    var who = S.prof.kind === 'worker' ? firstName(payerName(r.payerId)) : firstName(r.workerName);
    switch (r.status) {
      case 'confirmed': return r.author === 'employer' ? t('mean_confirmed_crew') : t('mean_confirmed', { name: (a && a.payerName) || who, date: a ? KC.timeText(a.at).split(',')[0] : '' });
      case 'days_confirmed': return t('mean_days_confirmed', { name: who });
      case 'waiting': return t('mean_waiting', { name: who, date: r.ask ? KC.timeText(r.ask.at).split(',')[0] : '' });
      case 'payer_added': return S.prof.kind === 'worker' ? t('mean_payer_added', { name: who }) : t('mean_shared_waiting', { name: who });
      case 'disputed': return a && a.side === 'worker' ? (S.prof.kind === 'worker' ? t('mean_disputed_you') : t('mean_disputed_worker', { name: who, reason: t('wreason_' + (a.reason || 'other')) })) : t('mean_disputed', { name: (a && a.payerName) || who, reason: a && a.reason ? t('reason_' + a.reason) : '' }) + fixText(a);
      case 'removed': return t('mean_removed');
      default: return t('mean_self');
    }
  }
  // "Days should be 5" when the payer gave the right number with their answer.
  function fixText(a) {
    if (!a || a.fix === null || a.fix === undefined || !a.reason) return '';
    if (a.reason === 'days') return ' \u00b7 ' + t('fix_days', { value: KC.qtyText('day', a.fix) });
    if (a.reason === 'rate') return ' \u00b7 ' + t('fix_rate', { value: KC.money(a.fix) });
    if (a.reason === 'payment') return ' \u00b7 ' + t('fix_payment', { value: KC.money(a.fix) });
    return '';
  }
  function historySection(r) {
    var items = [];
    (r.versions || []).forEach(function (v, i) {
      var prev = i ? r.versions[i - 1] : null;
      var what;
      if (!prev) what = t('h_added');
      else if (v.removed && !prev.removed) what = t('h_removed');
      else if (!v.removed && prev.removed) what = t('h_restored');
      else {
        var diffs = C.diff(prev.data, v.data).filter(function (x) { return x.field !== 'earned' || true; });
        what = diffs.length ? diffs.map(function (x) { return t('field_' + x.field) + ': ' + fieldValue(x.field, x.from, r) + ' \u2192 ' + fieldValue(x.field, x.to, r); }).join('; ') : t('h_same');
      }
      var who = v.byMe ? t('by_you') : v.author === 'employer' ? t('by_crew', { name: v.byName }) : (v.byName || t('by_you'));
      items.push({ at: v.at, node: h('li', null,
        h('p', { class: 'h-top' }, h('strong', null, KC.timeText(v.at)), ' \u00b7 ', who, v.mine && r.conflictVersion ? ' (' + t('this_phone') + ')' : ''),
        h('p', null, what),
        h('p', { class: 'small muted' }, t('record_code'), ': ', v.code ? h('span', { class: 'mono' }, v.code) : t('not_sent_yet'))) });
    });
    (r.answers || []).forEach(function (a) {
      var who = a.side === 'payer' ? (a.payerName || payerName(r.payerId)) : (S.prof.kind === 'worker' ? t('by_you') : (r.workerName || ''));
      var txt = a.answer === 'yes' ? t('ans_yes') : a.answer === 'days_only' ? t('ans_days_only') : t('ans_no') + (a.reason ? ': ' + t((a.side === 'worker' ? 'wreason_' : 'reason_') + a.reason) : '') + fixText(a);
      items.push({ at: a.at, node: h('li', { class: 'h-ans' },
        h('p', { class: 'h-top' }, h('strong', null, KC.timeText(a.at)), ' \u00b7 ', who),
        h('p', null, txt, a.note ? ' \u201c' + a.note + '\u201d' : ''),
        h('p', { class: 'small muted' }, t('version_n', { n: a.v }))) });
    });
    items.sort(function (a, b) { return b.at - a.at; });
    return h('section', { class: 'history' }, h('h2', null, t('history')), h('ol', { class: 'ruled' }, items.map(function (i) { return i.node; })));
  }
  function conflictView(r) {
    var mine = null, other = null;
    var cur = r.versions[r.versions.length - 1];
    var raced = r.versions.filter(function (v) { return v.v === r.conflictVersion; })[0];
    if (!cur || !raced) return null;
    if (raced.mine && !cur.mine) { mine = raced; other = cur; } else { mine = cur; other = raced; }
    var diffs = C.diff(mine.data, other.data).map(function (x) { return x.field; });
    var col = function (title, v) {
      var rows = [];
      if (v.removed) rows.push(h('p', { class: 'stamp st-removed' }, icon('trash'), t('st_removed')));
      ['date_from', 'date_to', 'qty', 'rate', 'paid', 'amount', 'place', 'note'].forEach(function (fld) {
        if (v.data[fld] === undefined) return;
        var changed = diffs.indexOf(fld) >= 0;
        rows.push(h('div', { class: 'cf-row' + (changed ? ' changed' : '') }, h('span', { class: 'fig-l' }, t('field_' + fld)), h('span', null, fieldValue(fld, v.data[fld], r)), changed ? h('span', { class: 'tag' }, t('changed')) : null));
      });
      return h('div', { class: 'cf-col' }, h('h3', null, title), rows,
        btn(t(v === mine ? 'keep_this' : 'keep_other'), function () {
          var base = r.version;
          var keepData = v.data;
          addLocalVersion(r, keepData, v.removed);
          r.conflictVersion = null;
          r.pid = S.prof.id;
          S.db.put('records', r).then(function () { return queue('record.resolve', { id: r.id, keep: v.v, baseVersion: base }); }).then(loadData).then(function () { KC.toast(t('saved')); route(); });
        }, v === mine ? 'main' : ''));
    };
    var removedCase = raced.removed || cur.removed;
    return h('section', { class: 'conflict' }, h('h2', null, removedCase ? t('conflict_removed') : t('conflict_title')),
      h('div', { class: 'cf-cols' }, col(t('this_phone'), mine), col(t('other_phone'), other)));
  }

  function scrRecord(id) {
    var r = findRec(id);
    if (!r) return notFoundScreen();
    var isWorker = S.prof.kind === 'worker';
    var mineToEdit = (isWorker && r.author === 'worker') || (!isWorker && r.author === 'employer');
    var body = [h('div', { class: 'rec-head' }, stampFor(r, true), h('p', null, meaning(r)))];
    if (r.flagged && isWorker && r.status === 'confirmed') body.push(h('p', { class: 'note' }, icon('alert'), t('flagged_note')));
    if (r.localError) {
      // When the payer itself was not saved, show the payer's own problem and a way to fix it.
      var py = r.localError.field === 'payer_id' ? findPayer(r.payerId) : null;
      var why = py && py.localError ? KC.errText({ code: py.localError.code, field: py.localError.field, extra: py.localError }) : KC.errText({ code: r.localError.code, field: r.localError.field, extra: r.localError });
      var box = h('div', { class: 'note bad' }, icon('alert'), h('div', null, h('p', null, t('not_saved') + ': ' + why),
        py && py.localError ? btn(t('fix_payer', { name: py.name }), function () { payerEditSheet(py); }, 'small') : null,
        r.localOnly && !(py && py.localError) ? btn(t('try_again'), function () { saveRecordLocal(r, 'record.create').then(function () { SYNC.now(); route(); }); }, 'small') : null));
      body.push(box);
    }
    if (r.conflictVersion && mineToEdit) body.push(conflictView(r));
    if (isWorker && r.author === 'employer' && r.status === 'payer_added') {
      var answeredOld = (r.answers || []).filter(function (a) { return a.side === 'worker' && a.v < r.version; }).pop();
      if (answeredOld) {
        var oldV = r.versions.filter(function (v) { return v.v === answeredOld.v; })[0];
        if (oldV) {
          var diffs = C.diff(oldV.data, r.data);
          body.push(h('div', { class: 'note warn' }, h('p', null, t('crew_changed_week', { name: payerName(r.payerId) })),
            h('ul', null, diffs.map(function (x) { return h('li', null, t('field_' + x.field) + ': ' + fieldValue(x.field, x.from, r) + ' \u2192 ' + fieldValue(x.field, x.to, r)); }))));
        }
      }
    }
    body.push(detailRows(r));
    var main = null;
    if (isWorker && r.author === 'worker' && r.status !== 'removed') {
      var payer = findPayer(r.payerId);
      var canAsk = (r.status === 'self' || r.status === 'waiting') && payer && !payer.linksStopped;
      var acts = h('div', { class: 'row wrap' });
      if (r.ask) {
        acts.appendChild(btn(t('cancel_link'), function () {
          if (!navigator.onLine) return KC.toast(t('need_internet'));
          KC.api('/api/confirm/cancel', { requestId: r.ask.requestId }, S.prof.token).then(function () { r.ask = null; r.status = 'self'; return S.db.put('records', r); }).then(function () { SYNC.now(); route(); KC.toast(t('link_cancelled')); }, function (e) { KC.toast(KC.errText(e)); });
        }, 'ghost'));
      }
      acts.appendChild(linkBtn(t('edit'), (r.kind === 'work' ? '#/add/' : '#/pay/') + r.id, 'ghost', 'edit'));
      acts.appendChild(btn(t('remove'), function () {
        confirmSheet(t('remove_title'), t('remove_text'), t('remove'), t('keep_it')).then(function (yes) {
          if (!yes) return;
          var base = r.version;
          addLocalVersion(r, r.data, true);
          saveRecordLocal(r, 'record.remove', base).then(function () { KC.toast(t('removed_toast')); go('#/records'); });
        });
      }, 'ghost', 'trash'));
      body.push(acts);
      if (payer && payer.linksStopped) body.push(h('p', { class: 'note' }, t('links_stopped', { name: payer.name })));
      if (canAsk) {
        var askedRecently = r.lastAskAt && Date.now() - r.lastAskAt < 86400000;
        if (r.asks >= 3) body.push(h('p', { class: 'small muted' }, t('ask_limit_reached')));
        else if (askedRecently && r.ask) main = btn(t('ask_again_wait', { n: Math.ceil((r.lastAskAt + 86400000 - Date.now()) / 3600000) }), function () { askSheet(payer, [r], true); }, 'main', 'share');
        else main = btn(t(r.ask ? 'ask_again' : 'ask_to_confirm', { name: firstName(payer.name) }), function () { askSheet(payer, [r]); }, 'main', 'share');
      }
    } else if (isWorker && r.status === 'removed' && r.author === 'worker') {
      main = btn(t('put_back'), function () {
        var base = r.version;
        addLocalVersion(r, r.data, false);
        saveRecordLocal(r, 'record.restore', base).then(function () { KC.toast(t('saved')); route(); });
      }, 'main');
    } else if (isWorker && r.author === 'employer' && (r.status === 'payer_added' || r.status === 'confirmed' || r.status === 'disputed')) {
      var answerOp = function (answer, reason, note) {
        r.answers = (r.answers || []).concat([{ v: r.version, side: 'worker', answer: answer, reason: reason || null, note: note || '', at: Date.now() }]);
        r.status = answer === 'yes' ? 'confirmed' : 'disputed';
        r.pid = S.prof.id;
        return S.db.put('records', r).then(function () { return queue('record.answer', { id: r.id, version: r.version, answer: answer, reason: reason, note: note }); }).then(loadData).then(function () { KC.toast(navigator.onLine ? t('saved') : t('saved_offline')); route(); });
      };
      if (r.status === 'payer_added') {
        main = [btn(t('this_is_right'), function () { answerOp('yes'); }, 'main', 'check'),
          h('button', { type: 'button', class: 'textbtn', onclick: function () { notRightSheet(answerOp); } }, t('not_right'))];
      }
    }
    if (!isWorker && r.status === 'disputed') {
      var la = lastAnswer(r);
      if (la && la.note) body.push(h('p', { class: 'note bad' }, '\u201c' + la.note + '\u201d'));
    }
    body.push(historySection(r));
    var back = isWorker ? '#/records' : (r.crewId ? '#/crew/' + r.crewId : '#/crews');
    return { title: r.kind === 'work' ? t('record_work') : t('record_payment'), back: back, body: body, main: main };
  }
  function notRightSheet(answerOp) {
    openSheet(t('not_right'), function (body, close) {
      var reason = 'days', note = '';
      body.appendChild(group(t('what_is_wrong'), radios('wr', ['days', 'rate', 'payment', 'other'].map(function (v) { return { value: v, label: t('wreason_' + v) }; }), reason, function (v) { reason = v; })));
      var ta = h('textarea', { id: 'f-wnote', maxlength: '300', rows: '2', oninput: function (e) { note = e.target.value; } });
      body.appendChild(field('f-wnote', t('note_optional'), ta, null, KC.micButton(ta)));
      body.appendChild(btn(t('send'), function () { close(); answerOp('no', reason, note); }, 'main'));
    });
  }
  function notFoundScreen() {
    return { title: t('not_found'), back: S.prof ? homeFor(S.prof) : '#/', body: [h('p', null, t('not_found_text'))] };
  }

  // ---------- ask to confirm ----------
  function askMessage(recs, url, lang) {
    var L = lang;
    var lines = [t('msg_hello', null, L)];
    var earned = 0, paid = 0;
    recs.forEach(function (r) {
      var d = r.data;
      if (r.kind === 'work') {
        earned += d.earned; paid += d.paid;
        var rateWords = d.unit === 'job' ? t('msg_rate_job', null, L) : t(d.unit === 'hour' ? 'msg_rate_hour' : d.unit === 'month' ? 'msg_rate_month' : 'msg_rate_day', { rate: KC.money(d.rate) }, L);
        lines.push(t('msg_work', { qty: KC.qtyText(d.unit, d.qty, L), dates: KC.rangeText(d.date_from, d.date_to, L), rate: rateWords, earned: KC.money(d.earned), paid: KC.money(d.paid), due: KC.money(Math.max(0, d.earned - d.paid)) }, L));
      } else {
        paid += d.amount;
        lines.push(t('msg_payment', { amount: KC.money(d.amount), date: KC.dateText(d.date_from, L) }, L));
      }
    });
    if (recs.length > 1) lines.push(t('msg_total', { earned: KC.money(earned), paid: KC.money(paid), due: KC.money(Math.max(0, earned - paid)) }, L));
    lines.push(t('msg_check', { url: url || '\u2026' }, L));
    return lines.join('\n');
  }
  function eligibleForAsk(r) {
    if (r.author !== 'worker' || (r.status !== 'self' && r.status !== 'waiting')) return false;
    if ((r.asks || 0) >= 3) return false;
    if (r.lastAskAt && Date.now() - r.lastAskAt < 86400000) return false;
    return true;
  }
  function waLink(phone, text) {
    var digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 10) digits = '91' + digits;
    return 'https://wa.me/' + (digits.length >= 11 ? digits : '') + '?text=' + encodeURIComponent(text);
  }
  function askSheet(payer, recs, viewOnly) {
    var list = viewOnly ? recs : recs.filter(eligibleForAsk).slice(0, 20);
    var existing = recs[0] && recs[0].ask && recs.every(function (r) { return r.ask && r.ask.requestId === recs[0].ask.requestId; }) ? recs[0].ask.url : null;
    if (!list.length && !existing) { KC.toast(t('ask_none')); return; }
    if (viewOnly) list = recs;
    var lang = S.prof.lang || KC.lang();
    var url = existing;
    openSheet(t('ask_title', { name: firstName(payer.name) }), function (body, close) {
      var msgBox = h('pre', { class: 'msgbox', 'aria-live': 'polite' });
      var err = h('p', { class: 'err', role: 'alert' });
      var qrBox = h('div');
      function draw() { msgBox.textContent = askMessage(list, url, lang); }
      body.appendChild(h('ul', { class: 'ruled small' }, list.map(function (r) { return h('li', null, KC.rangeText(r.data.date_from, r.data.date_to) + ' \u00b7 ' + (r.kind === 'work' ? KC.qtyText(r.data.unit, r.data.qty) + ' \u00b7 ' + KC.money(r.data.earned) : KC.money(r.data.amount))); })));
      body.appendChild(group(t('message_language'), radios('mlang', ['hi', 'gu', 'mr', 'en'].map(function (l) { return { value: l, label: t('lang_name_' + l) }; }), lang, function (v) { lang = v; draw(); })));
      body.appendChild(msgBox);
      draw();
      var inflight = null;
      var btns = [];
      function busy(on) {
        btns.forEach(function (b) { b.disabled = on; });
        working.hidden = !on;
      }
      function getLink() {
        if (url) return Promise.resolve(url);
        // A second tap while the link is being made waits for the same link.
        if (inflight) return inflight;
        if (!navigator.onLine) {
          var qd = JSON.parse(localStorage.getItem('kc_askq') || '[]');
          qd.push({ pid: S.prof.id, payerId: payer.id, recordIds: list.map(function (r) { return r.id; }), lang: lang });
          localStorage.setItem('kc_askq', JSON.stringify(qd));
          err.textContent = t('ask_offline');
          return Promise.reject(null);
        }
        err.textContent = '';
        busy(true);
        inflight = SYNC.now().then(function () {
          return KC.api('/api/confirm/ask', { payerId: payer.id, recordIds: list.map(function (r) { return r.id; }), lang: lang }, S.prof.token);
        }).then(function (res) {
          url = res.url;
          inflight = null;
          busy(false);
          draw();
          list.forEach(function (r) { r.ask = { requestId: res.requestId, at: Date.now(), url: url }; r.status = 'waiting'; r.asks = (r.asks || 0) + 1; r.lastAskAt = Date.now(); r.pid = S.prof.id; S.db.put('records', r); });
          SYNC.schedule(500);
          return url;
        }, function (e) {
          inflight = null;
          busy(false);
          err.textContent = KC.errText(e);
          err.scrollIntoView({ block: 'nearest' });
          throw null;
        });
        return inflight;
      }
      var working = h('p', { class: 'note', role: 'status', hidden: true }, h('span', { class: 'spin', 'aria-hidden': 'true' }), t('making_link'));
      body.appendChild(err);
      body.appendChild(working);
      body.appendChild(h('div', { class: 'stack' },
        btn(t('send_whatsapp'), function () {
          getLink().then(function (u) {
            var text = askMessage(list, u, lang);
            if (!payer.phone && navigator.share) { navigator.share({ text: text }).catch(function () {}); return; }
            var w = window.open(waLink(payer.phone, text), '_blank', 'noopener');
            if (!w) location.href = waLink(payer.phone, text);
          }).catch(function () {});
        }, 'main', 'whatsapp'),
        btn(t('copy_link'), function () {
          getLink().then(function (u) { return KC.copyText(askMessage(list, u, lang)).then(function () { KC.toast(t('copied')); }); }).catch(function () {});
        }, 'ghost', 'copy'),
        btn(t('show_qr'), function () {
          getLink().then(function (u) { KC.clear(qrBox); qrBox.appendChild(KC.qrNode(u, t('qr_for_payer'))); qrBox.appendChild(h('p', { class: 'small center' }, t('qr_for_payer'))); }).catch(function () {});
        }, 'ghost', 'qr')));
      btns = Array.prototype.slice.call(body.querySelectorAll('.stack .btn'));
      body.appendChild(qrBox);
    }, { onClose: function () { route(true); } });
  }
  function drainAskQueue() {
    var qd;
    try { qd = JSON.parse(localStorage.getItem('kc_askq') || '[]'); } catch (e) { qd = []; }
    if (!qd.length || !S.prof) return;
    var mine = qd.filter(function (x) { return x.pid === S.prof.id; });
    localStorage.setItem('kc_askq', JSON.stringify(qd.filter(function (x) { return x.pid !== S.prof.id; })));
    if (!mine.length) return;
    var item = mine[mine.length - 1];
    SYNC.now().then(loadData).then(function () {
      var payer = findPayer(item.payerId);
      var recs = item.recordIds.map(findRec).filter(Boolean);
      if (!payer || !recs.length) return;
      KC.toast(t('link_ready'));
      askSheet(payer, recs);
    });
  }

  // ---------- payers ----------
  function scrPayers() {
    var bal = C.balances(S.recs);
    var list = S.payers.slice().sort(function (a, b) { return ((bal.byPayer[b.id] || {}).due || 0) - ((bal.byPayer[a.id] || {}).due || 0); });
    if (!list.length) return { title: t('payers'), back: '#/home', nav: 'worker', body: [h('div', { class: 'empty' }, h('p', null, t('payers_empty')))], main: linkBtn(t('add_work'), '#/add', 'main', 'plus') };
    return { title: t('payers'), back: '#/home', nav: 'worker', body: [h('ul', { class: 'ruled' }, list.map(function (p) {
      var b = bal.byPayer[p.id] || { due: 0, unconfirmed: 0 };
      return h('li', null, h('a', { class: 'recrow', href: '#/payer/' + p.id },
        h('span', { class: 'rr-main' }, icon('p-' + (p.type || 'other'), 's'), KC.nameEl(p.name, 'span', 'rr-who'), b.unconfirmed ? h('span', { class: 'rr-what' }, t('n_not_confirmed', { n: b.unconfirmed })) : null, p.localError ? h('span', { class: 'stamp st-disputed' }, icon('alert'), t('not_saved')) : null),
        h('span', { class: 'rr-amt num' }, b.due < 0 ? t('advance_short', { amount: KC.money(-b.due) }) : KC.money(b.due))));
    }))] };
  }
  function scrPayer(id) {
    var p = findPayer(id);
    if (!p) return notFoundScreen();
    var recs = S.recs.filter(function (r) { return r.payerId === id; });
    var b = C.balances(recs).byPayer[id] || { earned: 0, paid: 0, due: 0, disputed: 0 };
    var body = [
      h('div', { class: 'row' }, icon('p-' + (p.type || 'other'), 'l'), h('div', null, h('p', { class: 'big' }, p.name), h('p', { class: 'muted' }, t('type_' + (p.type || 'other')), p.place ? ' \u00b7 ' + p.place : ''))),
      p.phone ? h('p', null, icon('phone', 's'), ' ', h('a', { href: 'tel:' + p.phone }, p.phone)) : null,
      h('dl', { class: 'figs three' }, figure(t('earned'), KC.money(b.earned)), figure(t('received'), KC.money(b.paid)), figure(b.due < 0 ? t('advance') : t('due'), KC.money(Math.abs(b.due)))),
      b.due < 0 ? h('p', { class: 'note' }, t('advance_not_worked', { amount: KC.money(-b.due) })) : null,
      b.disputed ? h('p', { class: 'note bad' }, t('disputed_amount', { amount: KC.money(b.disputed), name: firstName(p.name) })) : null,
      p.linksStopped ? h('p', { class: 'note' }, t('links_stopped', { name: p.name })) : null,
      p.localError ? h('p', { class: 'note bad' }, icon('alert'), t('not_saved') + ': ' + KC.errText({ code: p.localError.code, field: p.localError.field, extra: p.localError })) : null,
      h('div', { class: 'row wrap' }, btn(t('edit'), function () { payerEditSheet(p); }, 'ghost', 'edit'), linkBtn(t('add_work'), '#/add?payer=' + id, 'ghost', 'plus'), linkBtn(t('add_payment'), '#/pay?payer=' + id, 'ghost', 'rupee')),
      recs.length ? h('ul', { class: 'ruled recs' }, recs.filter(function (r) { return r.status !== 'removed'; }).map(recRow)) : h('p', { class: 'muted' }, t('records_empty')),
    ];
    var askable = recs.filter(eligibleForAsk);
    var main = !p.linksStopped && askable.length ? btn(t('ask_all', { n: Math.min(20, askable.length) }), function () { askSheet(p, askable); }, 'main', 'share') : null;
    return { title: p.name, back: '#/payers', body: body, main: main };
  }
  function payerEditSheet(p) {
    openSheet(t('edit'), function (body, close) {
      var f = { name: p.name, type: p.type || 'other', phone: p.phone || '', place: p.place || '' };
      var name = h('input', { id: 'e-name', type: 'text', maxlength: '60', value: f.name, oninput: function (e) { f.name = e.target.value; } });
      var phone = h('input', { id: 'e-phone', type: 'tel', inputmode: 'tel', maxlength: '15', value: f.phone, oninput: function (e) { f.phone = e.target.value; } });
      var place = h('input', { id: 'e-place', type: 'text', maxlength: '60', value: f.place, oninput: function (e) { f.place = e.target.value; } });
      body.appendChild(field('e-name', t('payer_name'), name));
      body.appendChild(group(t('payer_type'), radios('etype', ['contractor', 'household', 'shop', 'farm', 'other'].map(function (v) { return { value: v, label: t('type_' + v) }; }), f.type, function (v) { f.type = v; })));
      body.appendChild(field('e-phone', t('payer_phone_optional'), phone, t('payer_phone_help')));
      body.appendChild(field('e-place', t('place_optional'), place));
      body.appendChild(btn(t('save'), function () {
        if (!f.name.trim()) return setErr('e-name', t('err_payer_name'));
        if (f.phone && !C.cleanPhone(f.phone)) return setErr('e-phone', t('err_field_phone'));
        p.name = f.name.trim(); p.type = f.type; p.phone = C.cleanPhone(f.phone) || ''; p.place = f.place.trim(); p.updatedAt = Date.now(); p.pid = S.prof.id;
        var hadError = !!p.localError;
        delete p.localError;
        S.db.put('payers', p).then(function () { return queue('payer.save', { id: p.id, name: p.name, type: p.type, phone: p.phone, place: p.place }); }).then(function () {
          // Records that failed only because this payer was not saved go again after it.
          if (!hadError) return;
          return Promise.all(S.recs.filter(function (r) { return r.localOnly && r.payerId === p.id; }).map(function (r) { return saveRecordLocal(r, 'record.create'); }));
        }).then(loadData).then(function () { close(); KC.toast(t('saved')); route(); });
      }, 'main'));
    });
  }

  // ---------- work card ----------
  function localCardSummary(settings) {
    var payers = {};
    S.payers.forEach(function (p) { payers[p.id] = { name: p.name, type: p.type, hireAgain: p.hireAgain }; });
    var person = S.prof.person || {};
    var s = C.cardSummary({ name: S.prof.name, workType: person.workType, workOther: person.workOther }, S.recs.filter(function (r) { return !r.localOnly; }), payers, settings, today());
    s.updatedAt = S.recs.reduce(function (m, r) { return Math.max(m, r.updatedAt || 0); }, 0) || Date.now();
    return s;
  }
  function scrCard() {
    var p = S.prof;
    var card = p.card || { active: false };
    var settings = C.cardSettings(p.cardSettings || card.settings || {});
    var body = [];
    var preview = h('div', { class: 'preview' });
    function drawPreview() { KC.clear(preview); preview.appendChild(window.KC_CARD.render(localCardSummary(settings), { demo: S.demo })); }
    function sw(key, label, help) {
      var id = 'cs-' + key;
      return h('div', { class: 'switch-row' },
        h('label', { for: id }, h('span', { class: 'sw-l' }, label), h('span', { class: 'help' }, help)),
        h('input', { type: 'checkbox', role: 'switch', id: id, class: 'switch', checked: settings[key], onchange: function (e) { settings[key] = e.target.checked; persist(); } }));
    }
    function persist() {
      p.cardSettings = settings;
      saveProfile(p);
      drawPreview();
      if (card.active && navigator.onLine) KC.api('/api/card', { settings: settings }, p.token).catch(function () {});
    }
    // The card itself first; what it shows is one tap away.
    body.push(preview);
    drawPreview();
    body.push(h('details', { class: 'box settings' }, h('summary', null, t('card_change')),
      sw('fullName', t('cs_full_name'), t('cs_full_name_help')),
      sw('showSelf', t('cs_self'), t('cs_self_help')),
      sw('earnings', t('cs_earnings'), t('cs_earnings_help')),
      sw('payerNames', t('cs_payers'), t('cs_payers_help')),
      sw('hireAgain', t('cs_hire'), t('cs_hire_help')),
      group(t('cs_period'), radios('period', [{ value: '12m', label: t('card_last_12') }, { value: 'all', label: t('card_all_time') }], settings.period, function (v) { settings.period = v; persist(); }))));
    var acts = h('div', { class: 'stack' });
    var main;
    if (card.active && card.url) {
      main = btn(t('share_card'), function () { shareCardSheet(card.url); }, 'main', 'share');
      acts.appendChild(btn(t('show_qr'), function () { openSheet(t('show_qr'), function (b) { b.appendChild(KC.qrNode(card.url, t('card_qr_label'))); }); }, 'ghost', 'qr'));
      acts.appendChild(btn(t('print_card'), function () { printCard(card.url, settings); }, 'ghost', 'print'));
      acts.appendChild(btn(t('stop_card'), function () {
        confirmSheet(t('stop_card'), t('stop_card_text'), t('stop_card'), t('keep_it')).then(function (yes) {
          if (!yes) return;
          if (!navigator.onLine) return KC.toast(t('need_internet'));
          KC.api('/api/card/stop', {}, p.token).then(function () { p.card = { active: false }; return saveProfile(p); }).then(function () { KC.toast(t('card_stopped')); route(); }, function (e) { KC.toast(KC.errText(e)); });
        });
      }, 'ghost', 'x'));
    } else {
      if (!navigator.onLine) body.push(h('p', { class: 'note' }, t('card_offline')));
      main = btn(t('make_card'), function (e) {
        if (!navigator.onLine) return KC.toast(t('card_offline'));
        e.currentTarget.disabled = true;
        SYNC.now().then(function () { return KC.api('/api/card', { settings: settings }, p.token); }).then(function (res) {
          p.card = { active: true, url: res.url, settings: settings, createdAt: Date.now() };
          return saveProfile(p);
        }).then(function () { KC.toast(t('card_made')); route(); }, function (er) { KC.toast(KC.errText(er)); route(); });
      }, 'main', 'card');
      acts.appendChild(btn(t('print_card'), function () { printCard(null, settings); }, 'ghost', 'print'));
    }
    body.push(acts);
    return { title: t('nav_card'), nav: 'worker', body: body, main: main };
  }
  function shareCardSheet(url) {
    openSheet(t('share_card'), function (body) {
      var text = t('card_share_msg', { url: url });
      body.appendChild(h('div', { class: 'stack' },
        h('a', { class: 'btn main', href: waLink('', text), target: '_blank', rel: 'noopener' }, icon('whatsapp'), t('send_whatsapp')),
        navigator.share ? btn(t('share_other'), function () { navigator.share({ text: text }).catch(function () {}); }, 'ghost', 'share') : null,
        btn(t('copy_link'), function () { KC.copyText(url).then(function () { KC.toast(t('copied')); }); }, 'ghost', 'copy')));
    });
  }
  function printCard(url, settings) {
    var s = localCardSummary(settings);
    var holder = h('div', { class: 'print-only' }, window.KC_CARD.render(s, { url: url, note: url ? null : t('card_printed_phone'), demo: S.demo }));
    document.body.appendChild(holder);
    document.body.classList.add('printing-card');
    var done = function () { holder.remove(); document.body.classList.remove('printing-card'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(function () { window.print(); setTimeout(done, 1000); }, 50);
  }

  // ---------- more ----------
  function scrMore() {
    var p = S.prof;
    var body = [];
    body.push(h('section', { class: 'box' }, h('h2', null, t('language')), KC.langRow(function (l) { pickLang(l).then(function () { shell(); route(); }); })));
    var lockMode = (p.settings && p.settings.lockMode) || '5min';
    body.push(h('section', { class: 'box' }, h('h2', null, t('pin')),
      group(t('lock_mode'), radios('lock', [{ value: 'always', label: t('lock_always') }, { value: '5min', label: t('lock_5min') }], lockMode, function (v) { p.settings = p.settings || {}; p.settings.lockMode = v; saveProfile(p); })),
      btn(t('pin_change'), pinChangeSheet, 'ghost', 'lock')));
    body.push(h('section', { class: 'box' }, h('h2', null, t('recovery_code')),
      h('p', { class: 'small' }, t('recovery_more_help')),
      h('div', { class: 'row wrap' },
        btn(t('recovery_show'), function () {
          localPinCheck(function () {
            openSheet(t('recovery_code'), function (b) {
              b.appendChild(h('p', { class: p.recovery ? 'reccode mono' : 'note warn' }, p.recovery || t(p.recoveryStale ? 'recovery_changed_elsewhere' : 'recovery_not_here')));
              if (p.recovery) b.appendChild(linkBtn(t('print'), '#/print/recovery', '', 'print'));
            });
          });
        }, 'ghost'),
        btn(t('recovery_new'), function () {
          serverPinSheet(t('recovery_new'), function (pin) {
            return KC.api('/api/recovery/new', { pin: pin }, p.token).then(function (r) { p.recovery = r.recoveryCode; p.recoveryAt = r.recoveryChangedAt || p.recoveryAt; p.recoveryStale = false; p.recoveryPending = true; return saveProfile(p); }).then(function () { go('#/recovery'); });
          });
        }, 'ghost'))));
    body.push(h('section', { class: 'box' }, h('h2', null, t('phones')), h('p', { class: 'small' }, t('phones_help')), linkBtn(t('phones_manage'), '#/phones', 'ghost', 'phone')));
    var others = S.profiles.filter(function (x) { return x.id !== p.id; });
    body.push(h('section', { class: 'box' }, h('h2', null, t('profiles_here')),
      h('ul', { class: 'ruled' }, S.profiles.map(function (x) {
        return h('li', { class: 'row between' }, h('span', null, x.name, x.id === p.id ? ' (' + t('this_profile') + ')' : ''),
          x.id !== p.id ? btn(t('switch'), function () { switchTo(x); }, 'small ghost') : null);
      })),
      S.demo ? null : h('div', { class: 'row wrap' },
        S.profiles.length < 6 ? linkBtn(t('who_add'), '#/start', 'ghost', 'plus') : null,
        btn(t('remove_from_phone'), function () {
          confirmSheet(t('remove_from_phone'), t('remove_from_phone_text', { name: p.name }), t('remove_from_phone'), t('keep_it')).then(function (yes) {
            if (!yes) return;
            S.db.dropProfile(p.id).then(loadProfiles).then(function () { S.prof = null; go(others.length ? '#/who' : '#/start'); });
          });
        }, 'ghost'))));
    body.push(h('section', { class: 'box' }, h('h2', null, t('download_data')), h('div', { class: 'row wrap' },
      btn(t('download_csv'), function () { download('csv'); }, 'ghost', 'download'),
      btn(t('download_json'), function () { download('json'); }, 'ghost', 'download'))));
    if (!isInstalled()) body.push(h('section', { class: 'box' }, h('h2', null, t('install_title')), h('p', { class: 'small' }, t('install_help')), linkBtn(t('install_title'), '#/install', 'ghost', 'plus')));
    body.push(h('section', { class: 'box' }, h('h2', null, t('delete_account')), h('p', { class: 'small' }, t('delete_text')),
      btn(t('delete_account'), function () {
        serverPinSheet(t('delete_account'), function (pin) {
          return KC.api('/api/account/delete', { pin: pin }, p.token).then(function () { return S.db.dropProfile(p.id); }).then(loadProfiles).then(function () { S.prof = null; KC.toast(t('deleted')); go(S.profiles.length ? '#/who' : '#/start'); });
        });
      }, 'danger', 'trash')));
    body.push(h('section', { class: 'box' }, h('h2', null, t('about')), h('p', null, t('about_text')), h('p', { class: 'small' }, t('card_notice'))));
    if (p.kind === 'employer') body.unshift(linkBtn(t('links_for_you'), '#/links', 'ghost', 'share'));
    return { title: t('nav_more'), nav: p.kind, body: body };
  }
  function localPinCheck(then) {
    var p = S.prof;
    if (!p.pinHash) return then();
    openSheet(t('pin_enter'), function (body, close) {
      var err = h('p', { class: 'err', role: 'alert' });
      body.appendChild(pinPad({ label: t('pin_enter'), onDone: function (pin, reset) {
        hashPin(pin, p.pinSalt).then(function (hs) { if (hs === p.pinHash) { close(); then(); } else { err.textContent = t('pin_wrong'); reset(); } });
      } }));
      body.appendChild(err);
    });
  }
  function pinChangeSheet() {
    if (S.demo) return KC.toast(t('err_demo_blocked'));
    if (!navigator.onLine) return KC.toast(t('need_internet'));
    var p = S.prof;
    var cur = null, next = null;
    openSheet(t('pin_change'), function (body, close) {
      var err = h('p', { class: 'err', role: 'alert' });
      var holder = h('div');
      function stepCur() {
        KC.clear(holder);
        holder.appendChild(pinPad({ label: t('pin_current'), onDone: function (pin) { cur = pin; stepNew(); } }));
      }
      function stepNew() {
        KC.clear(holder);
        holder.appendChild(pinPad({ label: t('onb_pin_pick'), onDone: function (pin, reset) { if (weakPin(pin)) { err.textContent = t('err_weak_pin'); reset(); return; } err.textContent = ''; next = pin; stepAgain(); } }));
      }
      function stepAgain() {
        KC.clear(holder);
        holder.appendChild(pinPad({ label: t('onb_pin_again'), onDone: function (pin) {
          if (pin !== next) { err.textContent = t('err_pin_mismatch'); stepNew(); return; }
          KC.api('/api/pin/change', { pin: cur, newPin: next }, p.token).then(function (r) {
            return newPinHash(next).then(function (hp) { p.pinHash = hp.pinHash; p.pinSalt = hp.pinSalt; p.pinChangedAt = r.pinChangedAt; p.pinStale = false; return saveProfile(p); });
          }).then(function () { close(); KC.toast(t('pin_changed')); }, function (e) { err.textContent = KC.errText(e); stepCur(); });
        } }));
      }
      body.appendChild(holder);
      body.appendChild(err);
      stepCur();
    });
  }
  function download(format) {
    if (S.demo) return KC.toast(t('err_demo_blocked'));
    if (!navigator.onLine) return KC.toast(t('need_internet'));
    SYNC.now().then(function () { return KC.apiGet('/api/export?format=' + format, S.prof.token); }).then(function (res) {
      var a = h('a', { href: URL.createObjectURL(res.blob), download: res.name || ('kaam-card.' + format) });
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }, function (e) { KC.toast(KC.errText(e)); });
  }

  // ---------- phones ----------
  function scrPhones() {
    var p = S.prof;
    var box = h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('loading')));
    var codeBox = h('div');
    function load() {
      if (!navigator.onLine) { KC.clear(box); box.appendChild(h('p', { class: 'note' }, t('need_internet'))); return; }
      KC.apiGet('/api/devices', p.token).then(function (r) {
        KC.clear(box);
        box.appendChild(h('ul', { class: 'ruled' }, r.devices.map(function (d) {
          return h('li', { class: 'row between' }, h('div', null, h('p', null, icon(d.label === 'computer' ? 'computer' : 'phone', 's'), ' ', t('device_' + d.label), d.current ? ' (' + t('this_phone') + ')' : ''),
            h('p', { class: 'small muted' }, t('device_added', { date: KC.timeText(d.createdAt).split(',')[0] }), d.lastSeenAt ? ' \u00b7 ' + t('device_seen', { date: KC.timeText(d.lastSeenAt).split(',')[0] }) : '')),
          d.current ? null : btn(t('remove'), function () {
            confirmSheet(t('remove'), t('device_remove_text'), t('remove'), t('keep_it')).then(function (yes) {
              if (yes) KC.api('/api/devices/remove', { id: d.id }, p.token).then(load, function (e) { KC.toast(KC.errText(e)); });
            });
          }, 'small ghost'));
        })));
      }, function (e) { KC.clear(box); box.appendChild(h('p', { class: 'err' }, KC.errText(e))); });
    }
    load();
    var main = btn(t('add_phone'), function () {
      if (S.demo) return KC.toast(t('err_demo_blocked'));
      if (!navigator.onLine) return KC.toast(t('need_internet'));
      KC.api('/api/device/code', {}, p.token).then(function (r) {
        KC.clear(codeBox);
        var cd = h('p', { class: 'muted', 'aria-live': 'polite' });
        var iv = setInterval(function () {
          var left = Math.round((r.expiresAt - Date.now()) / 1000);
          if (left <= 0 || !document.body.contains(cd)) { clearInterval(iv); cd.textContent = t('code_expired_short'); return; }
          cd.textContent = t('code_left', { n: Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2) });
        }, 1000);
        codeBox.appendChild(h('section', { class: 'box center' }, h('h2', null, t('add_phone')), h('p', null, t('add_phone_help')), KC.qrNode(r.url, t('add_phone')),
          h('p', null, t('or_type_code')), h('p', { class: 'reccode mono' }, r.shortCode), cd));
      }, function (e) { KC.toast(KC.errText(e)); });
    }, 'main', 'plus');
    return { title: t('phones'), back: '#/more', body: [box, codeBox], main: main };
  }

  // Phone B: open the record that is on another phone.
  function scrLink(code) {
    var f = { short: '' };
    var err = h('p', { class: 'err', role: 'alert' });
    var input = h('input', { id: 'f-code', type: 'text', maxlength: '9', autocomplete: 'off', autocapitalize: 'characters', class: 'mono', oninput: function (e) { f.short = e.target.value; } });
    var body = [h('p', null, t('link_help'))];
    if (!code) body.push(field('f-code', t('short_code'), input));
    body.push(pinPad({ label: t('pin_enter'), onDone: function (pin, reset) {
      if (!code && f.short.replace(/[^A-Za-z0-9]/g, '').length < 8) { setErr('f-code', t('err_code_short')); reset(); return; }
      err.textContent = '';
      KC.api('/api/device/link', code ? { code: code, pin: pin } : { shortCode: f.short, pin: pin }).then(function (r) {
        return newPinHash(pin).then(function (hp) {
          var prof = { id: r.person.id, kind: r.person.kind, name: r.person.name, lang: r.person.lang || KC.lang(), langSaved: r.person.lang, token: r.token, deviceId: r.deviceId, pinHash: hp.pinHash, pinSalt: hp.pinSalt, recovery: null, settings: { lockMode: '5min' }, person: r.person, pinChangedAt: r.person.pinChangedAt, createdAt: Date.now() };
          S.unlocked[prof.id] = true;
          return saveProfile(prof).then(function () { return selectProfile(findProfile(prof.id)); });
        });
      }).then(function () { return SYNC.now(); }).then(loadData).then(function () { KC.toast(t('phone_added')); go(homeFor(S.prof)); }, function (e) { err.textContent = KC.errText(e); reset(); });
    } }));
    body.push(err);
    return { title: t('link_title'), back: S.profiles.length ? '#/who' : '#/start', body: body };
  }

  // ---------- restore ----------
  function scrRestore() {
    var f = { code: '', mode: 'normal' };
    var holder = h('div', { class: 'stack' });
    var err = h('p', { class: 'err', role: 'alert' });
    function codeField() {
      var input = h('input', { id: 'f-rcode', type: 'text', maxlength: '24', autocomplete: 'off', autocapitalize: 'characters', class: 'mono', value: f.code, oninput: function (e) { f.code = e.target.value; } });
      return field('f-rcode', t('recovery_code'), input, t('recovery_format'));
    }
    function okCode() { if (C.latinDigits(f.code).replace(/[^A-Za-z0-9]/g, '').length !== 16) { setErr('f-rcode', t('err_recovery_format')); return false; } setErr('f-rcode', ''); f.code = C.latinDigits(f.code); return true; }
    function finishProfile(r, pin) {
      return newPinHash(pin).then(function (hp) {
        var prof = { id: r.person.id, kind: r.person.kind, name: r.person.name, lang: r.person.lang || KC.lang(), langSaved: r.person.lang, token: r.token, deviceId: r.deviceId, pinHash: hp.pinHash, pinSalt: hp.pinSalt, recovery: r.recoveryCode, recoveryPending: true, recoveryAt: r.person.recoveryChangedAt || null, otherPhones: r.otherPhones || 0, offerInstall: true, settings: { lockMode: '5min' }, person: r.person, pinChangedAt: r.person.pinChangedAt, createdAt: Date.now() };
        S.unlocked[prof.id] = true;
        var old = findProfile(prof.id);
        return (old ? S.db.dropProfile(old.id) : Promise.resolve()).then(function () { return saveProfile(prof); }).then(function () { return selectProfile(findProfile(prof.id)); });
      }).then(function () { return SYNC.now(); }).then(loadData).then(function () { go('#/recovery'); });
    }
    function draw() {
      KC.clear(holder);
      if (f.mode === 'normal') {
        holder.appendChild(h('p', null, t('restore_help')));
        holder.appendChild(codeField());
        holder.appendChild(pinPad({ label: t('pin_enter'), onDone: function (pin, reset) {
          if (!okCode()) { reset(); return; }
          err.textContent = '';
          KC.api('/api/restore', { recoveryCode: f.code, pin: pin }).then(function (r) { return finishProfile(r, pin); }, function (e) { err.textContent = KC.errText(e); reset(); });
        } }));
        holder.appendChild(h('p', null, h('button', { type: 'button', class: 'linkbtn', onclick: function () { f.mode = 'slow'; draw(); } }, t('restore_forgot_pin'))));
      } else if (f.mode === 'slow') {
        holder.appendChild(h('p', null, t('slow_help')));
        holder.appendChild(codeField());
        holder.appendChild(btn(t('slow_start'), function () {
          if (!okCode()) return;
          KC.api('/api/restore/slow', { recoveryCode: f.code }).then(function (r) { f.readyAt = r.readyAt; f.mode = 'slowwait'; draw(); }, function (e) { err.textContent = KC.errText(e); });
        }, 'main'));
        holder.appendChild(h('p', null, h('button', { type: 'button', class: 'linkbtn', onclick: function () { f.mode = 'finish'; draw(); } }, t('slow_finish_link'))));
        holder.appendChild(h('p', { class: 'small' }, t('recovery_lost_both')));
      } else if (f.mode === 'slowwait') {
        holder.appendChild(h('p', { class: 'note' }, t('slow_started', { date: KC.timeText(f.readyAt) })));
        holder.appendChild(btn(t('slow_finish_link'), function () { f.mode = 'finish'; draw(); }, 'ghost'));
      } else {
        var np = null;
        holder.appendChild(h('p', null, t('slow_finish_help')));
        holder.appendChild(codeField());
        var padBox = h('div');
        var stepPick = function () {
          KC.clear(padBox);
          padBox.appendChild(pinPad({ label: t('onb_pin_pick'), onDone: function (pin, reset) { if (weakPin(pin)) { err.textContent = t('err_weak_pin'); reset(); return; } np = pin; err.textContent = ''; stepAgain(); } }));
        };
        var stepAgain = function () {
          KC.clear(padBox);
          padBox.appendChild(pinPad({ label: t('onb_pin_again'), onDone: function (pin) {
            if (pin !== np) { err.textContent = t('err_pin_mismatch'); stepPick(); return; }
            if (!okCode()) { stepPick(); return; }
            KC.api('/api/restore/slow/finish', { recoveryCode: f.code, newPin: np }).then(function (r) { return finishProfile(r, np); }, function (e) {
              err.textContent = e.code === 'not_ready' ? t('slow_not_ready', { date: KC.timeText(e.extra.readyAt) }) : KC.errText(e);
              stepPick();
            });
          } }));
        };
        stepPick();
        holder.appendChild(padBox);
      }
    }
    draw();
    return { title: t('restore_title'), back: S.profiles.length ? '#/who' : '#/start', body: [holder, err] };
  }

  // ---------- join a crew, take a kept record ----------
  function pendingTo(type, code) {
    localStorage.setItem('kc_pending', JSON.stringify({ type: type, code: code }));
    S.onb = { step: 'lang', kind: 'worker' };
    return go('#/start');
  }
  function workerProfiles() { return S.profiles.filter(function (p) { return p.kind === 'worker'; }); }
  function scrJoin(code) {
    if (!workerProfiles().length) return { title: t('join_title'), body: [h('p', null, t('join_need_account')), linkBtn(t('start'), '#/start', 'main')], main: btn(t('start'), function () { pendingTo('join', code); }, 'main') };
    if (!S.prof || S.prof.kind !== 'worker') { var w = workerProfiles()[0]; return selectProfile(w).then(function () { route(); }); }
    if (needsLock(S.prof)) return go('#/pin?next=' + encodeURIComponent('/join/' + code));
    var box = h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('loading')));
    KC.api('/api/crew/join', { code: code }, S.prof.token).then(function (r) {
      KC.clear(box);
      box.appendChild(h('p', { class: 'note ok' }, icon('check'), t('joined', { crew: r.crew.name, name: r.crew.owner })));
      SYNC.now();
    }, function (e) { KC.clear(box); box.appendChild(h('p', { class: 'err' }, KC.errText(e))); });
    return { title: t('join_title'), back: '#/home', body: [box], main: linkBtn(t('nav_home'), '#/home', 'main') };
  }
  function scrClaim(code) {
    if (!workerProfiles().length) return { title: t('claim_title'), body: [h('p', null, t('claim_need_account'))], main: btn(t('start'), function () { pendingTo('claim', code || ''); }, 'main') };
    if (!S.prof || S.prof.kind !== 'worker') { var w = workerProfiles()[0]; return selectProfile(w).then(function () { route(); }); }
    if (needsLock(S.prof)) return go('#/pin?next=' + encodeURIComponent('/claim' + (code ? '/' + code : '')));
    var f = { code: code || '' };
    var box = h('div', { class: 'stack' });
    var input = h('input', { id: 'f-claim', type: 'text', maxlength: '9', class: 'mono', autocapitalize: 'characters', value: f.code, oninput: function (e) { f.code = e.target.value; } });
    box.appendChild(h('p', null, t('claim_help')));
    box.appendChild(field('f-claim', t('short_code'), input));
    var res = h('div');
    box.appendChild(res);
    return { title: t('claim_title'), back: '#/home', body: [box], main: btn(t('claim_btn'), function () {
      if (f.code.replace(/[^A-Za-z0-9]/g, '').length < 8) return setErr('f-claim', t('err_code_short'));
      KC.api('/api/claim', { code: f.code }, S.prof.token).then(function (r) {
        KC.clear(res);
        res.appendChild(h('p', { class: 'note ok' }, icon('check'), t('claimed', { n: r.moved })));
        SYNC.now();
      }, function (e) { setErr('f-claim', KC.errText(e)); });
    }, 'main') };
  }

  // ---------- employer ----------
  // One week for one person at the rate in force that week. upTo leaves out days after it (sharing stops at today).
  function weekRate(m, ws) { return C.rateOn(m.rates, ws, m.dayRate); }
  function memberWeek(m, ws, upTo) {
    var days = C.weekDays(ws);
    var last = upTo && upTo < days[6] ? upTo : days[6];
    var cells = [];
    days.forEach(function (d) { var a = attOf(m.id, d); if (a && d <= last) cells.push({ value: a.value, ot: a.ot || 0 }); });
    var pays = S.cpays.filter(function (p) { return p.memberId === m.id && p.day >= ws && p.day <= last && !p.removed; });
    return C.weekSummary(cells, pays, weekRate(m, ws), m.otRate);
  }
  function attOf(mid, day) {
    for (var i = 0; i < S.att.length; i++) if (S.att[i].memberId === mid && S.att[i].day === day) return S.att[i];
    return null;
  }
  // Totals up to a day (all time when upTo is empty), each week at its own rate.
  function memberTotals(m, upTo) {
    var weeks = {};
    S.att.forEach(function (a) {
      if (a.memberId !== m.id || (upTo && a.day > upTo)) return;
      var ws = C.weekStart(a.day);
      var w = weeks[ws] || (weeks[ws] = { days: 0, ot: 0 });
      w.days += a.value; w.ot += a.ot || 0;
    });
    var days = 0, earned = 0;
    Object.keys(weeks).forEach(function (ws) {
      var r = weekRate(m, ws);
      days += weeks[ws].days;
      earned += Math.round(weeks[ws].days * r) + Math.round(weeks[ws].ot * C.otRateFor(r, m.otRate));
    });
    var paid = 0;
    S.cpays.forEach(function (p) { if (p.memberId === m.id && !p.removed && (!upTo || p.day <= upTo)) paid += p.amount; });
    return { days: days, earned: earned, paid: paid, due: earned - paid };
  }
  function sharedRec(m, ws) {
    for (var i = 0; i < S.recs.length; i++) { var r = S.recs[i]; if (r.memberId === m.id && r.weekStart === ws && r.kind === 'work') return r; }
    return null;
  }
  // A household's home: the people they pay and the links waiting for their answer.
  function scrHousehold() {
    var body = [];
    var linksBox = h('div');
    body.push(linksBox);
    if (navigator.onLine) {
      KC.api('/api/links', {}, S.prof.token).then(function (r) {
        var open = r.links.filter(function (l) { return l.status === 'open'; });
        if (!open.length) return;
        linksBox.appendChild(h('section', { class: 'box' }, h('h2', null, t('links_waiting', { n: open.length })),
          h('ul', { class: 'ruled' }, open.map(function (l) { return h('li', null, h('a', { class: 'recrow', href: l.url }, h('span', { class: 'rr-main' }, icon('share', 's'), KC.nameEl(l.workerName, 'span', 'rr-who'), h('span', { class: 'rr-what' }, t('records_n', { n: l.count }))), h('span', { class: 'rr-amt' }, icon('chev', 's')))); }))));
      }, function () {});
    }
    var ms = S.members.filter(function (m) { return !m.left; });
    if (!ms.length) {
      body.push(h('div', { class: 'empty' }, h('h2', null, t('house_empty_title')), h('p', null, t('house_empty_text'))));
    } else {
      body.push(h('ul', { class: 'ruled' }, ms.map(function (m) {
        var tot = memberTotals(m);
        return h('li', null, h('a', { class: 'recrow', href: '#/member/' + m.crewId + '/' + m.id },
          h('span', { class: 'rr-main' }, icon('w-' + m.workType, 's'), KC.nameEl(m.name, 'span', 'rr-who'), h('span', { class: 'rr-what' }, KC.workText(m.workType))),
          h('span', { class: 'rr-amt num' }, tot.due > 0 ? KC.money(tot.due) : '')));
      })));
      var crewsWith = S.crews.filter(function (c) { return !c.archived && ms.some(function (m) { return m.crewId === c.id; }); });
      crewsWith.forEach(function (c) { body.push(linkBtn(t('house_mark_days'), '#/crew/' + c.id, 'ghost', 'check')); });
    }
    body.push(linkBtn(t('links_for_you'), '#/links', 'ghost', 'share'));
    return { title: t('nav_workers'), nav: 'employer', body: body, main: btn(t('add_worker'), function () {
      var c = S.crews.filter(function (x) { return !x.archived; })[0];
      if (c) return go('#/member-new/' + c.id);
      var cid = newId('c');
      saveCrew(cid, t('house_crew_name'), '', false).then(function () { go('#/member-new/' + cid); });
    }, 'main', 'plus') };
  }
  function scrCrews() {
    if (isHousehold()) return scrHousehold();
    var crews = S.crews.filter(function (c) { return S.showArchived || !c.archived; });
    var body = [];
    var owe = 0;
    S.members.forEach(function (m) { if (!m.left) owe += Math.max(0, memberTotals(m).due); });
    if (!S.crews.length) {
      body.push(h('div', { class: 'empty' }, h('h2', null, t('crews_empty_title')), h('p', null, t('crews_empty_text'))));
      return { title: t('nav_crews'), nav: 'employer', body: body, main: linkBtn(t('make_crew'), '#/crew-new', 'main', 'plus') };
    }
    body.push(h('section', { class: 'dueband' }, h('p', { class: 'due-l' }, t('you_owe')), h('p', { class: 'due-v num' }, KC.money(owe))));
    body.push(h('ul', { class: 'ruled' }, crews.map(function (c) {
      var ms = S.members.filter(function (m) { return m.crewId === c.id && !m.left; });
      var o = ms.reduce(function (s, m) { return s + Math.max(0, memberTotals(m).due); }, 0);
      return h('li', null, h('a', { class: 'recrow', href: '#/crew/' + c.id },
        h('span', { class: 'rr-main' }, icon('crew', 's'), h('span', { class: 'rr-who' }, c.name), h('span', { class: 'rr-what' }, (c.place ? c.place + ' \u00b7 ' : '') + t('people_n', { n: ms.length }) + (c.archived ? ' \u00b7 ' + t('archived') : ''))),
        h('span', { class: 'rr-amt num' }, KC.money(o))));
    })));
    if (S.crews.some(function (c) { return c.archived; })) body.push(btn(S.showArchived ? t('hide_archived') : t('show_archived'), function () { S.showArchived = !S.showArchived; route(true); }, 'ghost small'));
    return { title: t('nav_crews'), nav: 'employer', body: body, main: linkBtn(t('make_crew'), '#/crew-new', 'main', 'plus') };
  }
  function scrCrewEdit(id) {
    var c = id ? findCrew(id) : null;
    if (id && !c) return notFoundScreen();
    var f = { name: c ? c.name : '', place: c ? c.place : '' };
    var name = h('input', { id: 'f-cname', type: 'text', maxlength: '60', value: f.name, oninput: function (e) { f.name = e.target.value; } });
    var place = h('input', { id: 'f-cplace', type: 'text', maxlength: '60', value: f.place, oninput: function (e) { f.place = e.target.value; } });
    var body = [field('f-cname', t('crew_name'), name, t('crew_name_help'), KC.micButton(name)), field('f-cplace', t('place_optional'), place)];
    if (c) {
      body.push(btn(c.archived ? t('unarchive') : t('archive'), function () {
        saveCrew(c.id, f.name || c.name, f.place, !c.archived).then(function () { KC.toast(t('saved')); go('#/crews'); });
      }, 'ghost', 'archive'));
      body.push(h('p', { class: 'small muted' }, t('archive_help')));
    }
    return { title: c ? t('crew_settings') : t('make_crew'), back: c ? '#/crew/' + c.id : '#/crews', cls: 'form', body: body, main: btn(t('save'), function () {
      if (!f.name.trim()) return setErr('f-cname', t('err_crew_name'));
      var cid = c ? c.id : newId('c');
      saveCrew(cid, f.name.trim(), f.place.trim(), c ? c.archived : false).then(function () { go(c ? '#/crew/' + cid : '#/member-new/' + cid); });
    }, 'main', 'check') };
  }
  function saveCrew(id, name, place, archived) {
    var c = { pid: S.prof.id, id: id, name: name, place: place || '', archived: !!archived, createdAt: (findCrew(id) || {}).createdAt || Date.now() };
    return S.db.put('crews', c).then(function () { return queue('crew.save', { id: id, name: name, place: place || '', archived: !!archived }); }).then(loadData);
  }
  function scrMemberEdit(crewId, memberId) {
    var c = findCrew(crewId);
    if (!c) return notFoundScreen();
    var m = memberId ? findMember(memberId) : null;
    var thisWs = C.weekStart(today());
    var f = { name: m ? m.name : '', workType: m ? m.workType : (isHousehold() ? 'house_help' : 'helper'), rate: m ? String(m.dayRate / 100) : '', phone: m ? m.phone : '', from: thisWs, otRate: m && m.otRate ? String(m.otRate / 100) : '' };
    var name = h('input', { id: 'f-mname', type: 'text', maxlength: '60', value: f.name, oninput: function (e) { f.name = e.target.value; } });
    var rate = h('input', { id: 'f-mrate', type: 'text', inputmode: 'numeric', maxlength: '7', value: f.rate, oninput: function (e) { f.rate = e.target.value; } });
    var phone = h('input', { id: 'f-mphone', type: 'tel', inputmode: 'tel', maxlength: '20', value: f.phone, oninput: function (e) { f.phone = e.target.value; } });
    var otRate = h('input', { id: 'f-motrate', type: 'text', inputmode: 'numeric', maxlength: '7', value: f.otRate, oninput: function (e) { f.otRate = e.target.value; } });
    // Changing the rate of someone already on the sheet: from this week or from next week. Weeks before keep their rate.
    var fromBox = m ? group(t('rate_from'), radios('rfrom', [{ value: thisWs, label: t('rate_from_this', { date: KC.dateText(thisWs) }) }, { value: C.addDays(thisWs, 7), label: t('rate_from_next', { date: KC.dateText(C.addDays(thisWs, 7)) }) }], f.from, function (v) { f.from = v; })) : null;
    if (fromBox) fromBox.hidden = true;
    rate.addEventListener('input', function () { if (fromBox) fromBox.hidden = C.toPaise(f.rate || 'x') === m.dayRate; });
    var added = h('ul', { class: 'ruled small' });
    if (!m) S.members.filter(function (x) { return x.crewId === crewId && !x.left; }).forEach(function (x) { added.appendChild(h('li', null, x.name + ' \u00b7 ' + KC.money(x.dayRate))); });
    function save(another) {
      if (!f.name.trim()) return setErr('f-mname', t('err_person_name'));
      var rp = C.toPaise(f.rate || 'x');
      if (isNaN(rp) || rp < 0 || rp > C.MAX_RATE) return setErr('f-mrate', t('err_day_rate'));
      var orp = f.otRate ? C.toPaise(f.otRate) : 0;
      if (isNaN(orp) || (orp && orp < 100) || orp > C.MAX_RATE) return setErr('f-motrate', t('err_r_number'));
      if (f.phone && !C.cleanPhone(f.phone)) return setErr('f-mphone', t('err_field_phone'));
      var id = m ? m.id : newId('m');
      // The same rate history the server keeps: the new rate from the week picked, earlier weeks unchanged.
      var rates = m && m.rates && m.rates.length ? m.rates.slice() : [{ from: '2000-01-03', rate: m ? m.dayRate : rp }];
      if (m && C.rateOn(rates, f.from, m.dayRate) !== rp) { rates = rates.filter(function (x) { return x.from < f.from; }); rates.push({ from: f.from, rate: rp }); }
      var row = { pid: S.prof.id, id: id, crewId: crewId, name: f.name.trim(), workType: f.workType, dayRate: C.rateOn(rates, thisWs, rp), rates: rates, otRate: orp, phone: C.cleanPhone(f.phone) || '', hireAgain: m ? m.hireAgain : false, hasApp: m ? m.hasApp : false, left: false, joinedAt: m ? m.joinedAt : Date.now() };
      S.db.put('members', row).then(function () { return queue('member.save', { id: id, crewId: crewId, name: row.name, workType: row.workType, dayRate: rp, rateFrom: m ? f.from : undefined, otRate: orp || null, phone: row.phone, hireAgain: row.hireAgain }); }).then(loadData).then(function () {
        KC.toast(t('saved'));
        if (another) { f.name = ''; f.phone = ''; route(); } else go('#/crew/' + crewId);
      });
    }
    return { title: m ? t('edit_person') : t('add_person'), back: m ? '#/member/' + crewId + '/' + m.id : '#/crew/' + crewId, cls: 'form', body: [
      m ? null : h('p', null, t('add_person_help')),
      field('f-mname', t('person_name'), name, null, KC.micButton(name)),
      group(t('work'), radios('mwt', WORKS.concat(['other']).map(function (w) { return { value: w, label: t('work_' + w), icon: 'w-' + w }; }), f.workType, function (v) { f.workType = v; }, 'tiles3')),
      field('f-mrate', t('rate_day'), h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), rate)),
      fromBox,
      field('f-motrate', t('ot_rate_optional'), h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), otRate), t('ot_rate_help')),
      field('f-mphone', t('phone_optional'), phone, t('member_phone_help')),
      m ? null : btn(t('save_add_another'), function () { save(true); }, 'ghost', 'plus'),
      m ? null : added,
    ], main: btn(t('save'), function () { save(false); }, 'main', 'check') };
  }

  var DOW = ['dow_1', 'dow_2', 'dow_3', 'dow_4', 'dow_5', 'dow_6', 'dow_7'];
  var CYCLE = [null, 1, 0.5, 0];
  // A tick, a half and a cross, with a key above the sheet, instead of letters.
  function cellContent(a) {
    var v = a ? a.value : null;
    var out = [];
    if (v === 1) out.push(icon('check', 's'));
    else if (v === 0.5) out.push(h('span', null, '\u00bd'));
    else if (v === 0) out.push(icon('x', 's'));
    if (a && a.ot) out.push(h('span', { class: 'ot' }, '+' + C.qtyText(a.ot)));
    return out;
  }
  function cellWord(v) { return v === 1 ? t('mark_full') : v === 0.5 ? t('mark_half') : v === 0 ? t('mark_absent') : t('mark_none'); }
  function setCell(crewId, m, day, v, ot) {
    var a = attOf(m.id, day);
    if (v === null) { if (a) { S.att.splice(S.att.indexOf(a), 1); S.db.del('attendance', [S.prof.id, a.id]); } }
    else {
      if (!a) { a = { pid: S.prof.id, id: m.id + '|' + day, crewId: crewId, memberId: m.id, day: day, value: v, ot: 0, t: Date.now() }; S.att.push(a); }
      a.value = v; a.t = Date.now();
      if (ot !== undefined) a.ot = ot;
      if (v === 0) a.ot = 0;
      S.db.put('attendance', a);
    }
    var qd = S.attQueue[crewId] || (S.attQueue[crewId] = { cells: {}, timer: null });
    qd.cells[m.id + '|' + day] = { memberId: m.id, day: day, value: v, ot: a && v !== null ? a.ot || 0 : 0 };
    clearTimeout(qd.timer);
    qd.timer = setTimeout(function () { flushAtt(crewId); }, 1200);
  }
  function flushAtt(crewId) {
    var qd = S.attQueue[crewId];
    if (!qd) return;
    var cells = Object.keys(qd.cells).map(function (k) { return qd.cells[k]; });
    qd.cells = {};
    clearTimeout(qd.timer);
    if (cells.length) queue('attendance.set', { crewId: crewId, cells: cells });
  }
  window.addEventListener('pagehide', function () { Object.keys(S.attQueue).forEach(flushAtt); });

  function scrCrew(id) {
    var c = findCrew(id);
    if (!c) return notFoundScreen();
    var tdy = today();
    var ws = S.week && S.week.crew === id ? S.week.ws : C.weekStart(tdy);
    var days = C.weekDays(ws);
    var ms = S.members.filter(function (m) { return m.crewId === id && !m.left; });
    var body = [];
    body.push(h('div', { class: 'row between' }, h('p', { class: 'muted' }, c.place || ''), h('a', { href: '#/crew/' + id + '/edit', class: 'linkbtn' }, t('crew_settings'))));
    if (!ms.length) {
      body.push(h('div', { class: 'empty' }, h('h2', null, t('crew_no_people')), h('p', null, t('crew_no_people_text'))));
      return { title: c.name, back: '#/crews', body: body, main: linkBtn(t('add_person'), '#/member-new/' + id, 'main', 'plus') };
    }
    body.push(h('div', { class: 'month-head' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('prev_week'), onclick: function () { S.week = { crew: id, ws: C.addDays(ws, -7) }; route(true); } }, icon('back')),
      h('h2', null, KC.rangeText(days[0], days[6])),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('next_week'), disabled: ws >= C.weekStart(tdy), onclick: function () { S.week = { crew: id, ws: C.addDays(ws, 7) }; route(true); } }, icon('chev'))));
    var tools = h('div', { class: 'row wrap' });
    if (days.indexOf(tdy) >= 0) tools.appendChild(btn(t('mark_all_present'), function () { ms.forEach(function (m) { setCell(id, m, tdy, 1); }); route(true); }, 'ghost', 'check'));
    // Overtime mode: a tap on a day asks for extra hours instead of changing the mark.
    tools.appendChild(btn(S.otMode ? t('ot_mode_off') : t('ot_mode_on'), function () { S.otMode = !S.otMode; route(true); }, S.otMode ? 'small on' : 'ghost', 'u-hour', { 'aria-pressed': S.otMode ? 'true' : 'false' }));
    body.push(tools);
    body.push(h('p', { class: 'legend' }, icon('check', 's'), t('mark_full'), ' ', h('span', { class: 'lk' }, '\u00bd'), t('mark_half'), ' ', icon('x', 's'), t('mark_absent'), ' ', h('span', { class: 'lk' }, '+2'), t('ot_key')));
    var table = h('table', { class: 'grid' });
    var head = h('tr', null, h('th', { scope: 'col', class: 'namecol' }, t('person')));
    days.forEach(function (d, i) { head.appendChild(h('th', { scope: 'col', class: d === tdy ? 'today' : '' }, h('span', null, t(DOW[i])), h('span', { class: 'num' }, String(Number(d.slice(8, 10)))))); });
    table.appendChild(h('thead', null, head));
    var tb = h('tbody');
    var changedAny = false, sharedAny = false;
    var weekEnd = days[6] < tdy ? days[6] : tdy;
    ms.forEach(function (m) {
      var sum = memberWeek(m, ws);
      var shared = sharedRec(m, ws);
      // Compared the way it is shared: days up to today, at that week's rate.
      var changed = shared && shared.status !== 'removed' && C.sharedChanged(shared.data, memberWeek(m, ws, tdy), weekRate(m, ws));
      // What this person is owed up to the end of this week, counting earlier weeks too.
      var owed = memberTotals(m, weekEnd).due;
      if (shared) sharedAny = true;
      if (changed) changedAny = true;
      var disputed = shared && shared.status === 'disputed';
      var la = disputed ? lastAnswer(shared) : null;
      var nameCell = h('th', { scope: 'row', class: 'namecol' + (disputed ? ' disputed' : '') },
        h('a', { href: '#/member/' + id + '/' + m.id, lang: KC.nameLang(m.name) }, m.name),
        h('span', { class: 'sub num' }, KC.qtyText('day', sum.days)),
        h('span', { class: 'sub num' }, owed >= 0 ? t('due_amount', { amount: KC.money(owed) }) : t('advance_short', { amount: KC.money(-owed) })),
        m.localError ? h('span', { class: 'mark-bad' }, icon('alert', 's'), t('not_saved')) : null,
        disputed ? h('span', { class: 'mark-bad' }, icon('x', 's'), t('crew_disputed', { name: firstName(m.name), reason: t('wreason_' + ((la && la.reason) || 'other')) })) : null,
        changed ? h('span', { class: 'mark-warn' }, icon('alert', 's'), t('changed_after_share')) : null,
        !m.hasApp ? h('span', { class: 'sub' }, t('no_phone_short')) : null);
      var tr = h('tr', null, nameCell);
      days.forEach(function (d, i) {
        var a = attOf(m.id, d);
        var v = a ? a.value : null;
        var word = cellWord(v) + (a && a.ot ? ', ' + t('ot_cell_word', { hours: KC.qtyText('hour', a.ot) }) : '');
        var cell = h('button', { type: 'button', class: 'cell v' + String(v).replace('.', ''), 'aria-label': t('cell_label', { name: m.name, day: t(DOW[i]) + ' ' + KC.dateText(d), value: word }), disabled: d > C.addDays(tdy, 1),
          onclick: function () {
            if (S.otMode) { otSheet(id, m, d); return; }
            var cur = attOf(m.id, d);
            var next = CYCLE[(CYCLE.indexOf(cur ? cur.value : null) + 1) % CYCLE.length];
            setCell(id, m, d, next);
            route(true);
            var again = document.querySelector('[data-cell="' + m.id + d + '"]');
            if (again) again.focus();
          } }, cellContent(a));
        cell.setAttribute('data-cell', m.id + d);
        tr.appendChild(h('td', { class: d === tdy ? 'today' : '' }, cell));
      });
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    var gw = h('div', { class: 'gridwrap', role: 'region', 'aria-label': t('attendance'), tabindex: '0' }, table);
    body.push(gw);
    // On a narrow screen, scroll the grid so today's column is in view.
    setTimeout(function () {
      var th = gw.querySelector('thead th.today');
      if (th && th.offsetLeft + th.offsetWidth > gw.clientWidth) gw.scrollLeft = th.offsetLeft - gw.clientWidth + th.offsetWidth + 8;
    }, 0);
    body.push(h('p', { class: 'small muted' }, t('grid_help')));
    if (changedAny) body.push(h('p', { class: 'note warn' }, icon('alert'), t('changed_after_share_long')));
    else if (sharedAny) body.push(h('p', { class: 'note ok' }, icon('check'), t('week_shared')));
    var slips = ms.filter(function (m) { return !m.hasApp && (memberWeek(m, ws).days > 0 || sharedRec(m, ws)); });
    if (sharedAny && slips.length) {
      body.push(h('section', { class: 'box' }, h('h2', null, t('slips_title')), h('p', { class: 'small' }, t('slips_help')),
        h('ul', { class: 'ruled' }, slips.map(function (m) { return h('li', null, h('a', { href: '#/slip/' + id + '/' + m.id + '/' + ws }, icon('print', 's'), ' ', m.name)); }))));
    }
    body.push(h('div', { class: 'row wrap' }, btn(t('pay_week'), function () { payWeekSheet(id, ms, weekEnd); }, 'ghost', 'rupee'), linkBtn(t('add_person'), '#/member-new/' + id, 'ghost', 'plus')));
    var main = btn(t('share_week'), function () {
      flushAtt(id);
      queue('crew.share_week', { crewId: id, weekStart: ws }).then(function () {
        KC.toast(navigator.onLine ? t('sharing') : t('share_queued'));
        SYNC.now().then(loadData).then(function () { route(true); });
      });
    }, 'main', 'share');
    return { title: c.name, back: '#/crews', body: body, main: main, cls: 'wide' };
  }

  function otSheet(crewId, m, day) {
    var a = attOf(m.id, day);
    openSheet(t('ot_title', { name: m.name, day: KC.dateText(day) }), function (body, close) {
      var val = String(a && a.ot ? a.ot : '');
      var inp = h('input', { id: 'f-ot', type: 'text', inputmode: 'decimal', maxlength: '4', value: val, oninput: function (e) { val = e.target.value; } });
      body.appendChild(field('f-ot', t('ot_hours'), inp, t('ot_cell_help', { rate: KC.money(C.otRateFor(weekRate(m, C.weekStart(day)), m.otRate)) })));
      body.appendChild(btn(t('save'), function () {
        var n = val.trim() === '' ? 0 : C.toNumber(val);
        if (isNaN(n) || n < 0 || n > 16 || Math.abs(n * 2 - Math.round(n * 2)) > 1e-9) return setErr('f-ot', t('err_r_half_steps'));
        var cur = attOf(m.id, day);
        // Overtime needs the day marked; an empty or absent day becomes a full day.
        var v = cur && cur.value > 0 ? cur.value : 1;
        setCell(crewId, m, day, n ? v : (cur ? cur.value : null), n);
        close();
        route(true);
      }, 'main', 'check'));
    });
  }
  // Pay everyone in one go: each person's amount owed up to this week, ready to save together.
  function payWeekSheet(crewId, ms, weekEnd) {
    var rows = ms.map(function (m) { var o = memberTotals(m, weekEnd).due; return { m: m, on: o > 0, amount: o > 0 ? String(o / 100) : '' }; });
    openSheet(t('pay_week'), function (body, close) {
      var f = { method: 'cash' };
      body.appendChild(h('p', { class: 'small' }, t('pay_week_help', { date: KC.dateText(weekEnd) })));
      var list = h('ul', { class: 'ruled paylist' });
      rows.forEach(function (r, i) {
        var cid = 'pw-' + i;
        var amt = h('input', { id: cid + '-a', type: 'text', inputmode: 'numeric', maxlength: '9', value: r.amount, 'aria-label': t('amount') + ': ' + r.m.name, oninput: function (e) { r.amount = e.target.value; } });
        list.appendChild(h('li', { class: 'payrow' },
          h('label', { class: 'choice', for: cid }, h('input', { type: 'checkbox', id: cid, checked: r.on, onchange: function (e) { r.on = e.target.checked; } }), KC.nameEl(r.m.name)),
          h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), amt)));
      });
      body.appendChild(list);
      body.appendChild(group(t('paid_how'), radios('pwm', [{ value: 'cash', label: t('method_cash'), icon: 'm-cash' }, { value: 'upi', label: t('method_upi'), icon: 'm-upi' }], f.method, function (v) { f.method = v; }, 'tiles2')));
      var err = h('p', { class: 'err', role: 'alert' });
      body.appendChild(err);
      body.appendChild(btn(t('pay_week_save'), function (e) {
        var picked = rows.filter(function (r) { return r.on; });
        if (!picked.length) { err.textContent = t('pay_week_none'); return; }
        for (var i = 0; i < picked.length; i++) {
          var a = C.toPaise(picked[i].amount || 'x');
          if (isNaN(a) || a < 100 || a > C.MAX_AMOUNT) { err.textContent = t('err_amount') + ' (' + picked[i].m.name + ')'; return; }
          picked[i].paise = a;
        }
        e.currentTarget.disabled = true;
        var day = today();
        var jobs = picked.map(function (r) {
          var id = newId('q');
          var row = { pid: S.prof.id, id: id, crewId: crewId, memberId: r.m.id, day: day, amount: r.paise, method: f.method, kind: 'payment', note: '', removed: false, updatedAt: Date.now() };
          return S.db.put('crewPayments', row).then(function () { return queue('crew_payment.save', { id: id, crewId: crewId, memberId: r.m.id, day: day, amount: r.paise, method: f.method, kind: 'payment', note: '' }); });
        });
        Promise.all(jobs).then(loadData).then(function () { close(); KC.toast(t('pay_week_done', { n: picked.length })); route(true); });
      }, 'main', 'check'));
    });
  }
  function scrMember(crewId, memberId) {
    var c = findCrew(crewId), m = findMember(memberId);
    if (!c || !m) return notFoundScreen();
    var tot = memberTotals(m);
    var pays = S.cpays.filter(function (p) { return p.memberId === m.id && !p.removed; }).sort(function (a, b) { return b.day.localeCompare(a.day); });
    var weeks = S.recs.filter(function (r) { return r.memberId === m.id && r.kind === 'work'; }).sort(function (a, b) { return b.weekStart.localeCompare(a.weekStart); });
    var body = [
      h('div', { class: 'row' }, icon('w-' + m.workType, 'l'), h('div', null, h('p', { class: 'big' }, m.name), h('p', { class: 'muted' }, KC.workText(m.workType), ' \u00b7 ', t('per_day', { amount: KC.money(m.dayRate) })))),
      m.phone ? h('p', null, icon('phone', 's'), ' ', h('a', { href: 'tel:' + m.phone }, m.phone)) : null,
      h('p', { class: 'note' }, m.hasApp ? t('has_app') : t('no_phone_long')),
      m.localError ? h('p', { class: 'note bad' }, icon('alert'), t('not_saved') + ': ' + KC.errText({ code: m.localError.code, field: m.localError.field, extra: m.localError })) : null,
      h('dl', { class: 'figs three' }, figure(t('days_worked'), C.qtyText(tot.days)), figure(t('earned'), KC.money(tot.earned)), figure(tot.due < 0 ? t('advance') : t('due'), KC.money(Math.abs(tot.due)))),
      h('div', { class: 'switch-row' }, h('label', { for: 'm-hire' }, h('span', { class: 'sw-l' }, t('hire_again_switch')), h('span', { class: 'help' }, t('hire_again_help'))),
        h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: 'm-hire', checked: m.hireAgain, onchange: function (e) {
          m.hireAgain = e.target.checked; m.pid = S.prof.id;
          S.db.put('members', m).then(function () { return queue('member.save', { id: m.id, crewId: crewId, name: m.name, workType: m.workType, dayRate: m.dayRate, otRate: m.otRate || null, phone: m.phone, hireAgain: m.hireAgain }); });
        } })),
      h('div', { class: 'row wrap' },
        linkBtn(t('edit'), '#/member/' + crewId + '/' + m.id + '/edit', 'ghost', 'edit'),
        linkBtn(t('print_slip'), '#/slip/' + crewId + '/' + m.id + '/' + C.weekStart(today()), 'ghost', 'print'),
        btn(t('send_invite'), function () { codeSheet('/api/crew/invite', m, 'invite'); }, 'ghost', 'share'),
        !m.hasApp ? btn(t('hand_over'), function () { codeSheet('/api/claim/code', m, 'claim'); }, 'ghost', 'key') : null,
        btn(t('remove_from_crew'), function () {
          confirmSheet(t('remove_from_crew'), t('remove_from_crew_text', { name: m.name }), t('remove'), t('keep_it')).then(function (yes) {
            if (!yes) return;
            m.left = true; m.pid = S.prof.id;
            S.db.put('members', m).then(function () { return queue('member.save', { id: m.id, crewId: crewId, name: m.name, workType: m.workType, dayRate: m.dayRate, otRate: m.otRate || null, phone: m.phone, hireAgain: m.hireAgain, left: true }); }).then(loadData).then(function () { go('#/crew/' + crewId); });
          });
        }, 'ghost', 'trash')),
      h('h2', { class: 'section-h' }, t('payments')),
      pays.length ? h('ul', { class: 'ruled' }, pays.map(function (p) {
        return h('li', { class: 'row between' }, h('span', null, KC.dateText(p.day), ' \u00b7 ', t('pk_' + p.kind), ' \u00b7 ', t('method_' + p.method)), h('span', { class: 'num' }, KC.money(p.amount)),
          btn(t('remove'), function () {
            p.removed = true; p.pid = S.prof.id;
            S.db.put('crewPayments', p).then(function () { return queue('crew_payment.save', { id: p.id, crewId: crewId, memberId: m.id, day: p.day, amount: p.amount, method: p.method, kind: p.kind, note: p.note, removed: true }); }).then(loadData).then(function () { route(true); });
          }, 'small ghost', null, { 'aria-label': t('remove') + ' ' + KC.money(p.amount) }));
      })) : h('p', { class: 'muted' }, t('no_payments')),
      weeks.length ? h('h2', { class: 'section-h' }, t('shared_weeks')) : null,
      weeks.length ? h('ul', { class: 'ruled recs' }, weeks.map(recRow)) : null,
    ];
    return { title: m.name, back: '#/crew/' + crewId, body: body, main: btn(t('pay'), function () { paySheet(crewId, m); }, 'main', 'rupee') };
  }
  function codeSheet(path, m, kind) {
    if (!navigator.onLine) return KC.toast(t('need_internet'));
    KC.api(path, { memberId: m.id }, S.prof.token).then(function (r) {
      openSheet(kind === 'invite' ? t('send_invite') : t('hand_over'), function (body) {
        var text = t(kind === 'invite' ? 'invite_msg' : 'claim_msg', { name: S.prof.name, url: r.url, code: r.code });
        body.appendChild(h('p', null, t(kind === 'invite' ? 'invite_help' : 'claim_code_help', { name: m.name })));
        body.appendChild(h('p', { class: 'reccode mono' }, r.code));
        body.appendChild(KC.qrNode(r.url, r.code));
        body.appendChild(h('p', { class: 'small muted' }, t('code_valid_until', { date: KC.timeText(r.expiresAt) })));
        body.appendChild(h('div', { class: 'stack' },
          h('a', { class: 'btn main', href: waLink(m.phone, text), target: '_blank', rel: 'noopener' }, icon('whatsapp'), t('send_whatsapp')),
          btn(t('copy_link'), function () { KC.copyText(text).then(function () { KC.toast(t('copied')); }); }, 'ghost', 'copy')));
      });
    }, function (e) { KC.toast(KC.errText(e)); });
  }
  function paySheet(crewId, m) {
    openSheet(t('pay_title', { name: m.name }), function (body, close) {
      var f = { amount: '', day: today(), method: 'cash', kind: 'payment' };
      var amt = h('input', { id: 'p-amount', type: 'text', inputmode: 'numeric', maxlength: '9', oninput: function (e) { f.amount = e.target.value; } });
      var day = h('input', { id: 'p-day', type: 'date', value: f.day, max: C.addDays(today(), 1), onchange: function (e) { f.day = e.target.value; } });
      body.appendChild(field('p-amount', t('amount'), h('div', { class: 'rupee' }, h('span', { 'aria-hidden': 'true' }, '\u20b9'), amt)));
      body.appendChild(field('p-day', t('date'), day));
      body.appendChild(group(t('paid_how'), radios('pm', [{ value: 'cash', label: t('method_cash') }, { value: 'upi', label: t('method_upi') }], f.method, function (v) { f.method = v; })));
      body.appendChild(group(t('payment_kind'), radios('pk', [{ value: 'advance', label: t('pk_advance') }, { value: 'payment', label: t('pk_payment') }], f.kind, function (v) { f.kind = v; })));
      body.appendChild(btn(t('save'), function () {
        var a = C.toPaise(f.amount || 'x');
        if (isNaN(a) || a < 100 || a > C.MAX_AMOUNT) return setErr('p-amount', t('err_amount'));
        if (!C.isYmd(f.day)) return setErr('p-day', t('err_r_date'));
        var id = newId('q');
        var row = { pid: S.prof.id, id: id, crewId: crewId, memberId: m.id, day: f.day, amount: a, method: f.method, kind: f.kind, note: '', removed: false, updatedAt: Date.now() };
        S.db.put('crewPayments', row).then(function () { return queue('crew_payment.save', { id: id, crewId: crewId, memberId: m.id, day: f.day, amount: a, method: f.method, kind: f.kind, note: '' }); }).then(loadData).then(function () { close(); KC.toast(navigator.onLine ? t('saved') : t('saved_offline')); route(true); });
      }, 'main', 'check'));
    });
  }
  function scrSlip(crewId, memberId, ws) {
    var c = findCrew(crewId), m = findMember(memberId);
    if (!c || !m || !C.isYmd(ws)) return notFoundScreen();
    var days = C.weekDays(ws);
    var sum = memberWeek(m, ws);
    var rows = days.map(function (d, i) { var a = attOf(m.id, d); return h('tr', null, h('td', null, t(DOW[i]) + ' ' + KC.dateText(d)), h('td', null, cellWord(a ? a.value : null) + (a && a.ot ? ' + ' + KC.qtyText('hour', a.ot) : ''))); });
    return { title: t('slip_title'), back: '#/member/' + crewId + '/' + memberId, body: [
      h('div', { class: 'printpage slip' },
        h('h2', null, t('slip_title')),
        h('p', null, h('strong', null, m.name), ' \u00b7 ', KC.workText(m.workType), m.phone ? ' \u00b7 ' + C.maskPhone(m.phone) : ''),
        h('p', null, c.name, ' \u00b7 ', KC.rangeText(days[0], days[6])),
        h('table', { class: 'sliptable' }, h('tbody', null, rows)),
        h('dl', { class: 'figs' }, figure(t('days_worked'), C.qtyText(sum.days)), figure(t('rate_day'), KC.money(weekRate(m, ws))), sum.otHours ? figure(t('ot_short'), KC.qtyText('hour', sum.otHours)) : null, figure(t('earned'), KC.money(sum.earned)), figure(t('received'), KC.money(sum.paid)), figure(t('due'), KC.money(Math.max(0, sum.earned - sum.paid)))),
        h('p', null, t('slip_contractor', { name: S.prof.name })),
        h('p', { class: 'stamp st-payer_added' }, icon('building'), t('slip_kept'))),
      btn(t('print'), function () { window.print(); }, 'main noprint', 'print'),
    ] };
  }

  // Links sent to this employer by workers linked to them through a sheet.
  function scrLinks() {
    var box = h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('loading')));
    KC.api('/api/links', {}, S.prof.token).then(function (r) {
      KC.clear(box);
      if (!r.links.length) { box.appendChild(h('p', null, t('links_none'))); return; }
      box.appendChild(h('ul', { class: 'ruled' }, r.links.map(function (l) {
        return h('li', null, h('a', { class: 'recrow', href: l.url },
          h('span', { class: 'rr-main' }, icon('share', 's'), h('span', { class: 'rr-who' }, l.workerName), h('span', { class: 'rr-what' }, t('records_n', { n: l.count }) + ' \u00b7 ' + KC.timeText(l.createdAt).split(',')[0])),
          h('span', { class: 'rr-st' }, h('span', { class: 'stamp ' + (l.status === 'answered' ? 'st-confirmed' : 'st-waiting') }, icon(l.status === 'answered' ? 'check' : 'clock'), t(l.status === 'answered' ? 'link_answered' : 'link_open')))));
      })));
    }, function (e) { KC.clear(box); box.appendChild(h('p', { class: 'err' }, KC.errText(e))); });
    return { title: t('links_for_you'), back: '#/crews', nav: 'employer', body: [h('p', null, t('links_help')), box] };
  }

  // ---------- demo ----------
  function scrDemo() {
    if (S.demo && S.profiles.length) return go(homeFor(S.prof || S.profiles[0]));
    var box = h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('demo_starting')));
    function start() {
      KC.api('/api/demo/start', { lang: KC.lang() }).then(function (r) {
        localStorage.setItem('kc_demo', '1');
        var db = new window.KC_DB.Db('kaam-card-demo');
        var now = Date.now();
        var list = ['worker', 'contractor', 'household'].map(function (k, i) {
          var p = r.people[k];
          return { id: p.id, kind: p.kind, name: p.name, lang: p.lang || KC.lang(), langSaved: p.lang, token: r.tokens[k], deviceId: r.deviceIds[k], pinHash: null, settings: { lockMode: '5min' }, person: p, createdAt: now + i, demo: true };
        });
        return db.putMany('profiles', list).then(function () { localStorage.setItem('kc_last_demo', list[0].id); location.replace('/app#/home'); location.reload(); });
      }, function (e) {
        KC.clear(box);
        box.appendChild(h('p', { class: 'err' }, KC.errText(e)));
        box.appendChild(btn(t('try_again'), start, 'main'));
      });
    }
    start();
    return { title: t('demo_title'), body: [box] };
  }
  function switchPersonSheet() {
    openSheet(t('demo_switch'), function (body, close) {
      body.appendChild(h('div', { class: 'stack' }, S.profiles.map(function (p) {
        var role = p.person && p.person.demoRole;
        return btn(p.name + ' (' + t('role_' + role) + ')', function () { close(); selectProfile(p).then(function () { go(homeFor(p)); }); }, p.id === (S.prof && S.prof.id) ? 'main' : 'ghost', p.kind === 'employer' ? (role === 'household' ? 'home' : 'crew') : 'w-mason');
      })));
    });
  }
  function leaveDemo() {
    var tok = (S.profiles[0] || {}).token;
    var finish = function () {
      localStorage.removeItem('kc_demo');
      localStorage.removeItem('kc_last_demo');
      // The address changes without a hashchange: a route now would open the sample store again before
      // the reload and leave it behind empty.
      S.db.destroy().then(function () { history.replaceState(null, '', '/app#/'); location.reload(); });
    };
    if (tok && navigator.onLine) KC.api('/api/demo/leave', {}, tok).then(finish, finish); else finish();
  }

  // ---------- boot ----------
  // Opens the phone store, reads the saved profiles and picks the last one used. Every route waits for
  // this. db.js reports back after a set wait instead of hanging; a slow first open (a cold phone making
  // the store while the app's files download) gets a second wait on the same open before anything is said.
  // A failed open is not kept, so the next route, a language change or Try again opens it fresh.
  var storeOpening = null;
  function openStore() {
    if (storeOpening) return storeOpening;
    if (!S.db) {
      S.db = new window.KC_DB.Db(S.demo ? 'kaam-card-demo' : 'kaam-card');
      SYNC.init({ db: S.db, profiles: function () { return S.profiles; }, onApplied: onSynced, onState: onSyncState, onProfile: onProfileChanged });
    }
    var opening = loadProfiles().catch(function (e) {
      if (e && (e.busy || e.storageSlow)) return loadProfiles();
      throw e;
    }).then(function () {
      var lastId = localStorage.getItem('kc_last_' + (S.demo ? 'demo' : 'main'));
      var last = findProfile(lastId) || (S.profiles.length === 1 ? S.profiles[0] : null);
      return last ? selectProfile(last) : null;
    }).then(function () {
      S.ready = true;
      SYNC.schedule(600);
      if (navigator.onLine) drainAskQueue();
    });
    storeOpening = opening;
    opening.catch(function () { if (storeOpening === opening) storeOpening = null; });
    // The service worker downloads every app file when it installs. On a first visit that waits until the
    // store is open, so the two do not slow each other down on a cheap phone. A browser that already has
    // the worker still checks it for updates on every visit.
    opening.then(registerWorker, function () {});
    return opening;
  }
  var workerAsked = false;
  function registerWorker() {
    if (workerAsked) return;
    workerAsked = true;
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(function () {});
  }
  // Phone storage did not open: say why and offer a way out, never a blank page. It is drawn as a full
  // screen, so the top bar gets its title and language button and loses the Back arrow. Changing the
  // language comes back here through route(), which opens the store again and draws this in the new
  // words if it still fails.
  function storageFailed(e) {
    var key = e && e.busy ? 'err_storage_busy' : e && e.storageSlow ? 'err_storage_slow' : 'err_storage';
    render({ body: h('div', { class: 'state stack' },
      h('p', { class: 'err', role: 'alert' }, t(key)),
      btn(t('try_again'), function (ev) {
        ev.currentTarget.disabled = true;
        // An open that never answered can only be cleared by loading the page again. Anything else is
        // tried again here, and picks up an open that finished in the meantime.
        if (S.db && window.KC_DB.stuck && window.KC_DB.stuck(S.db.name)) location.reload();
        else route();
      }, 'main')) });
    // Switch person and Leave sample both need the store that just failed.
    S.el.demo.hidden = true;
  }
  function boot() {
    S.demo = localStorage.getItem('kc_demo') === '1';
    shell();
    route();
    window.addEventListener('hashchange', function () { route(); });
    window.addEventListener('online', function () { S.offlineClosed = false; renderBanners(); if (S.ready) drainAskQueue(); });
    window.addEventListener('offline', function () { S.offlineClosed = false; renderBanners(); });
    document.addEventListener('kc-voices', function () { var r = currentRoute(); if (S.ready && r.path === '/home') route(true); });
    // Starting the sample does not open the store (it reloads into one that does), so it asks here.
    if (currentRoute().path === '/demo' && !S.demo) registerWorker();
  }
  boot();
})();
