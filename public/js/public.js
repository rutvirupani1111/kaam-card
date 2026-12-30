// The small public pages: landing (/), payer confirm (/c), payer copy (/r) and work card (/card).
// No app shell, no service worker, no account. Tokens come from the URL fragment, are removed from the
// address bar at once, and are only ever sent in a POST body.
(function () {
  'use strict';
  var KC = window.KC, C = window.KC_CORE;
  var h = KC.h, t = KC.t;
  var page = document.body.getAttribute('data-page');
  var root = document.getElementById('page');

  function langFromBrowser() {
    var n = String(navigator.language || '').slice(0, 2);
    return ['hi', 'gu', 'mr'].indexOf(n) >= 0 ? n : null;
  }
  function header(onLang) {
    return h('header', { class: 'pub-top' }, h('a', { class: 'brand', href: '/' }, h('img', { src: '/img/logo.svg', alt: '', width: '28', height: '28' }), h('span', null, t('product_name'))), KC.langRow(onLang));
  }
  function takeToken(key) {
    var tok = location.hash.replace(/^#/, '');
    if (tok) {
      try { sessionStorage.setItem(key, tok); } catch (e) { /* ignore */ }
      history.replaceState(null, '', location.pathname);
    } else {
      try { tok = sessionStorage.getItem(key) || ''; } catch (e) { tok = ''; }
    }
    return tok;
  }
  function stateBox(title, text, action) {
    return h('div', { class: 'state' }, h('h1', { tabindex: '-1' }, title), text ? h('p', null, text) : null, action || null);
  }
  function retryButton(fn) { return h('button', { type: 'button', class: 'btn', onclick: fn }, t('try_again')); }
  // A dead link still says what Kaam Card is and how to start a record.
  function aboutLinks() {
    return h('div', { class: 'stack' }, h('p', null, t('what_is')), h('a', { class: 'btn ghost', href: '/' }, t('about_link')), h('a', { class: 'btn ghost', href: '/app#/start' }, t('start')));
  }
  function errState(e, retry) {
    if (e.offline) return stateBox(t('pub_offline_title'), t('pub_offline_text'), retryButton(retry));
    if (e.status === 429) return stateBox(t('pub_slow_title'), KC.errText(e));
    if (e.code === 'card_bad') return stateBox(t('card_bad_title'), t('card_bad_text'), aboutLinks());
    if (e.status >= 500) return stateBox(t('err_server'), null, retryButton(retry));
    return stateBox(t('bad_link_title'), t('bad_link_text'), aboutLinks());
  }
  function show(nodes) {
    KC.clear(root);
    [].concat(nodes).forEach(function (n) { if (n) root.appendChild(n); });
    var h1 = root.querySelector('h1');
    if (h1 && document.activeElement === document.body) h1.focus();
  }
  function loading() { show([h('div', { class: 'sk-wrap', 'aria-busy': 'true' }, h('div', { class: 'sk line' }), h('div', { class: 'sk block' }), h('p', { class: 'muted' }, t('opening')))]); }
  function methodText(m) { return m ? t('method_' + m) : ''; }

  // One record in plain words, the same on the confirm page and the payer copy.
  function recordCard(item, workerName) {
    var d = item.data;
    var card = h('div', { class: 'rec-card' });
    if (item.kind === 'payment') {
      card.appendChild(h('p', { class: 'rec-line' }, t(d.pay_kind === 'advance' ? 'c_payment_advance' : 'c_payment_payment', { amount: KC.money(d.amount), method: methodText(d.method), date: KC.dateText(d.date_from) })));
      card.appendChild(h('div', { class: 'figs two' }, fig(t('c_amount'), KC.money(d.amount))));
    } else {
      var head = t(d.place ? 'c_head_place' : 'c_head', { qty: KC.qtyText(d.unit, d.qty), dates: KC.rangeText(d.date_from, d.date_to), place: d.place, work: KC.workText(d.work_type, d.work_other) });
      card.appendChild(h('p', { class: 'rec-line' }, head));
      var due = d.earned - d.paid;
      card.appendChild(h('div', { class: 'figs' },
        d.unit === 'job' ? null : fig(t(d.unit === 'hour' ? 'c_rate_hour' : d.unit === 'month' ? 'c_rate_month' : 'c_rate_day'), KC.money(d.rate)),
        d.leave ? fig(t('c_leave'), String(d.leave)) : null,
        d.ot_hours ? fig(t('c_ot'), KC.qtyText('hour', d.ot_hours), KC.money(d.ot_rate) + ' ' + t('c_per_hour')) : null,
        fig(t('c_earned'), KC.money(d.earned)),
        fig(t('c_paid'), KC.money(d.paid), d.paid ? methodText(d.method) : null),
        fig(t('c_due'), KC.money(due > 0 ? due : 0))));
      card.appendChild(h('p', { class: 'sr' }, due > 0 ? t('c_still_due', { amount: KC.money(due) }) : t('c_paid_full')));
    }
    if (item.code) card.appendChild(h('p', { class: 'code small muted' }, t('record_code'), ': ', h('span', { class: 'mono' }, item.code)));
    return card;
  }
  function fig(label, value, sub) {
    return h('div', { class: 'fig' }, h('div', { class: 'fig-l' }, label), h('div', { class: 'fig-v num' }, value), sub ? h('div', { class: 'fig-s' }, sub) : null);
  }
  function answerText(a, reason, fix) {
    if (a === 'yes') return t('ans_yes');
    if (a === 'days_only') return t('ans_days_only');
    var out = t('ans_no') + (reason ? ': ' + t('reason_' + reason) : '');
    if (fix !== null && fix !== undefined) {
      if (reason === 'days') out += ' \u00b7 ' + t('fix_days', { value: KC.qtyText('day', fix) });
      else if (reason === 'rate') out += ' \u00b7 ' + t('fix_rate', { value: KC.money(fix) });
      else if (reason === 'payment') out += ' \u00b7 ' + t('fix_payment', { value: KC.money(fix) });
    }
    return out;
  }

  // ---------- landing ----------
  function landing() {
    function draw() {
      document.title = t('product_name');
      show([
        header(function (l) { KC.setLang(l); draw(); }),
        h('main', { id: 'main', class: 'land' },
          h('h1', { tabindex: '-1' }, t('land_h1')),
          h('p', { class: 'lead' }, t('land_lead')),
          h('div', { class: 'cta' },
            h('a', { class: 'btn main', href: '/app#/start' }, t('start')),
            h('a', { class: 'btn ghost', href: '/app#/demo' }, t('see_sample'))),
          sampleCard(),
          h('div', { class: 'blocks' },
            block('w-mason', t('land_for_workers'), t('land_for_workers_text')),
            block('crew', t('land_for_contractors'), t('land_for_contractors_text')),
            block('home', t('land_for_households'), t('land_for_households_text'))),
          h('ul', { class: 'facts' }, ['fact_free', 'fact_no_install', 'fact_offline', 'fact_langs'].map(function (k) { return h('li', null, KC.icon('check', 's'), t(k)); }))),
        h('footer', { class: 'pub-foot' }, h('p', null, t('not_official_doc')), h('p', null, h('a', { href: 'https://github.com/rutvirupani1111/kaam-card' }, t('source_code')))),
      ]);
    }
    function block(ic, title, text) { return h('section', { class: 'block' }, KC.icon(ic, 'l'), h('h2', null, title), h('p', null, text)); }
    // What a work card looks like, drawn from made-up numbers and marked as a sample.
    function sampleCard() {
      if (!window.KC_CARD) return null;
      var cur = C.todayIndia().slice(0, 7);
      var bars = [];
      var days = [18, 22, 24, 20, 23, 25];
      for (var i = 5; i >= 0; i--) bars.push({ month: C.addMonths(cur, -i), conf: days[5 - i] - (i === 0 ? 4 : 0), own: i === 0 ? 4 : 0 });
      var s = { name: t('land_sample_name'), workType: 'mason', period: '12m', daysTotal: 132, daysConfirmed: 128, monthsWorked: 6, payerCount: 3, hireAgain: 2, bars: bars, hours: 0, jobs: 0, monthly: 0, showSelf: true, empty: false,
        payers: [{ name: t('land_sample_payer'), type: 'contractor', months: 5, how: 'crew' }] };
      return h('section', { class: 'land-card', 'aria-label': t('land_card_label') }, h('h2', null, t('land_card_label')), window.KC_CARD.render(s, { demo: true }));
    }
    draw();
  }

  // ---------- confirm ----------
  function confirmPage() {
    var token = takeToken('kc_c');
    var browserLang = langFromBrowser();
    var data = null, answered = null, wrongMode = false, choices = {}, notes = {}, fixes = {}, payerName = '', undoTimer = null, hireDone = false;
    // The undo secret survives a refresh for its 2 minutes.
    try { var saved = JSON.parse(sessionStorage.getItem('kc_undo') || 'null'); if (saved && saved.until > Date.now() && saved.token === token) answered = saved.answered; } catch (e) { answered = null; }
    if (browserLang) KC.setLang(browserLang, false);
    function setLang(l) { KC.setLang(l); draw(); }
    function load() {
      if (!token) { show([header(setLang), stateBox(t('bad_link_title'), t('bad_link_text'), aboutLinks())]); return; }
      loading();
      KC.api('/api/confirm/view', { token: token, browserId: KC.browserId() }).then(function (d) {
        data = d;
        if (!browserLang && !localStorage.getItem('kc_lang')) KC.setLang(d.lang, false);
        // The name box starts empty: the receipt should carry the payer's own words, not the worker's.
        payerName = '';
        draw();
      }, function (e) { show([header(setLang), errState(e, load)]); });
    }
    function draw() {
      if (!data) return load();
      var d = data;
      var name = d.worker.name;
      var nodes = [header(setLang)];
      if (d.demo) nodes.push(h('p', { class: 'sample' }, t('sample_strip'), ' ', backToSample()));
      document.title = t('c_title', { name: name });
      if (d.status === 'expired') { nodes.push(stateBox(t('c_expired_title'), t('c_expired', { name: name }))); return show(nodes); }
      var main = h('main', { id: 'main', class: 'confirm' });
      nodes.push(main);
      main.appendChild(h('div', { class: 'who' }, KC.icon('w-' + (d.worker.workType || 'other'), 'l'), h('h1', { tabindex: '-1' }, t('c_asked', { name: name }))));
      var live = d.items.filter(function (i) { return !i.changed; });
      var changedCount = d.items.length - live.length;
      if (d.status === 'open' && !live.length) {
        main.appendChild(h('p', { class: 'note bad' }, t('c_all_changed', { name: name })));
        return show(nodes);
      }
      if (answered && d.status === 'answered') return drawThanks(main, nodes);
      if (answered && d.status !== 'answered') { answered = null; try { sessionStorage.removeItem('kc_undo'); } catch (e) { /* ignore */ } }
      if (d.own) {
        main.appendChild(h('p', { class: 'note' }, t('c_own_link', { payer: d.payerName })));
      }
      d.items.forEach(function (it) {
        if (it.changed) { main.appendChild(h('p', { class: 'note' }, t('c_changed', { name: name }))); return; }
        var card = recordCard(it, name);
        if (d.status === 'answered' && it.answer) card.appendChild(h('p', { class: 'stamp-line' }, answerText(it.answer, it.reason, it.fix)));
        if (wrongMode && d.status === 'open' && !d.own) card.appendChild(wrongChoices(it));
        main.appendChild(card);
      });
      if (live.length > 1) {
        var tot = live.reduce(function (a, i) {
          if (i.kind === 'payment') { a.paid += i.data.amount; } else { a.earned += i.data.earned; a.paid += i.data.paid; }
          return a;
        }, { earned: 0, paid: 0 });
        main.appendChild(h('div', { class: 'total figs' }, fig(t('c_total_earned'), KC.money(tot.earned)), fig(t('c_total_paid'), KC.money(tot.paid)), fig(t('c_due'), KC.money(Math.max(0, tot.earned - tot.paid)))));
      }
      if (d.status === 'answered') {
        main.appendChild(h('p', { class: 'note ok' }, t('c_answered_on', { date: KC.timeText(d.answeredAt) })));
        if (d.receiptToken) main.appendChild(h('a', { class: 'btn', href: '/r#' + d.receiptToken }, t('keep_copy')));
        return show(nodes);
      }
      if (d.own) return show(nodes);
      // Two lines for someone who got this link out of the blue. The second names the button on screen:
      // Yes on the first view, Send once they say something is wrong.
      main.appendChild(h('div', { class: 'note trust' }, h('div', null, h('p', null, t('c_trust_what')), h('p', null, t(wrongMode ? 'c_trust_send' : 'c_trust_yes', { name: name })), h('a', { href: '/', target: '_blank', rel: 'noopener' }, t('about_link')))));
      var nameInput = h('input', { id: 'pname', type: 'text', maxlength: '60', autocomplete: 'name', placeholder: d.payerName || '', value: payerName, oninput: function (e) { payerName = e.target.value; } });
      main.appendChild(h('div', { class: 'field' }, h('label', { for: 'pname' }, t('c_your_name', { name: name })), nameInput));
      var err = h('p', { class: 'err', role: 'alert' });
      if (!wrongMode) {
        main.appendChild(h('div', { class: 'answer-btns' },
          h('button', { type: 'button', class: 'btn main big', onclick: function (e) { send(live.map(function (i) { return { recordId: i.id, answer: 'yes' }; }), e.currentTarget, err); } }, KC.icon('check'), t('c_yes')),
          h('button', { type: 'button', class: 'btn ghost', onclick: function () { wrongMode = true; draw(); } }, t('c_wrong'))));
      } else {
        main.appendChild(h('div', { class: 'answer-btns' },
          h('button', { type: 'button', class: 'btn main', onclick: function (e) {
            // Every record needs a choice; nothing is picked for the payer.
            var missing = live.filter(function (i) { return !choices[i.id]; })[0];
            if (missing) { err.textContent = t('c_pick_each'); var f = document.querySelector('input[name="ch-' + missing.id + '"]'); if (f) f.focus(); return; }
            var bad = null;
            var items = live.map(function (i) {
              var c = choices[i.id];
              var it = { recordId: i.id, answer: c === 'yes' ? 'yes' : c === 'days_only' ? 'days_only' : 'no', note: notes[i.id] || '' };
              if (it.answer === 'no') it.reason = c;
              var raw = fixes[i.id];
              if (it.answer === 'no' && raw && ['days', 'rate', 'payment'].indexOf(c) >= 0) {
                var v = c === 'days' ? C.toNumber(raw) : C.toPaise(raw);
                if (isNaN(v) || v < 0 || (c === 'days' && Math.abs(v * 2 - Math.round(v * 2)) > 1e-9)) bad = bad || i.id; else it.fix = c === 'days' ? Math.round(v * 2) / 2 : v;
              }
              return it;
            });
            if (bad) { err.textContent = t('c_fix_bad'); var fi = document.getElementById('fix-' + bad); if (fi) fi.focus(); return; }
            send(items, e.currentTarget, err);
          } }, t('send')),
          h('button', { type: 'button', class: 'btn ghost', onclick: function () { wrongMode = false; draw(); } }, t('back'))));
      }
      main.appendChild(err);
      main.appendChild(h('p', { class: 'stop' }, h('button', { type: 'button', class: 'linkbtn small', onclick: stopLinks }, t('c_stop', { name: name }))));
      show(nodes);
    }
    function wrongChoices(it) {
      var fs = h('fieldset', { class: 'choices' }, h('legend', null, t('c_what_wrong')));
      var opts = it.kind === 'payment' ? ['yes', 'payment', 'unknown_person'] : ['yes', 'days', 'rate', 'payment', 'days_only', 'unknown_person'];
      // With days, rate or money paid, a box for the right number.
      var fixId = 'fix-' + it.id;
      var fixLabel = h('label', { for: fixId });
      var fixIn = h('input', { id: fixId, type: 'text', inputmode: 'decimal', maxlength: '9', value: fixes[it.id] || '', oninput: function (e) { fixes[it.id] = e.target.value; } });
      var fixBox = h('div', { class: 'field fix' }, fixLabel, fixIn);
      function drawFix() {
        var c = choices[it.id];
        fixBox.hidden = ['days', 'rate', 'payment'].indexOf(c) < 0;
        fixLabel.textContent = c === 'days' ? t('c_fix_days') : c === 'rate' ? t(it.data.unit === 'hour' ? 'c_fix_rate_hour' : it.data.unit === 'month' ? 'c_fix_rate_month' : 'c_fix_rate') : t('c_fix_payment');
        fixIn.setAttribute('inputmode', c === 'days' ? 'decimal' : 'numeric');
      }
      opts.forEach(function (o) {
        var id = 'ch-' + it.id + '-' + o;
        fs.appendChild(h('label', { class: 'choice', for: id }, h('input', { type: 'radio', id: id, name: 'ch-' + it.id, value: o, checked: choices[it.id] === o, onchange: function () { choices[it.id] = o; drawFix(); } }), h('span', null, o === 'yes' ? t('c_this_right') : t('reason_' + o))));
      });
      fs.appendChild(fixBox);
      drawFix();
      var nid = 'note-' + it.id;
      var ta = h('textarea', { id: nid, maxlength: '300', rows: '2', oninput: function (e) { notes[it.id] = e.target.value; } });
      ta.value = notes[it.id] || '';
      fs.appendChild(h('div', { class: 'field' }, h('label', { for: nid }, t('c_note')), h('div', { class: 'with-mic' }, ta, KC.micButton(ta))));
      return fs;
    }
    function send(items, btn, err) {
      btn.disabled = true;
      err.textContent = '';
      KC.api('/api/confirm/answer', { token: token, browserId: KC.browserId(), payerName: payerName, items: items }).then(function (r) {
        answered = { receiptToken: r.receiptToken, undo: r.undo, until: r.undoUntil || Date.now() + 120000, items: items };
        try { sessionStorage.setItem('kc_undo', JSON.stringify({ token: token, until: answered.until, answered: answered })); } catch (e) { /* ignore */ }
        data.status = 'answered';
        draw();
      }, function (e) {
        btn.disabled = false;
        if (e.code === 'answered' || e.code === 'expired' || e.code === 'all_changed') { data = null; load(); return; }
        err.textContent = KC.errText(e);
      });
    }
    function drawThanks(main, nodes) {
      var name = data.worker.name;
      main.appendChild(h('p', { class: 'note ok big' }, KC.icon('check'), t('c_thanks', { name: name })));
      var left = Math.max(0, Math.round((answered.until - Date.now()) / 1000));
      if (left > 0 && answered.undo) {
        var undoBtn = h('button', { type: 'button', class: 'btn ghost', onclick: function () {
          undoBtn.disabled = true;
          KC.api('/api/confirm/undo', { token: token, undo: answered.undo }).then(function () { answered = null; hireDone = false; try { sessionStorage.removeItem('kc_undo'); } catch (e) { /* ignore */ } clearInterval(undoTimer); data = null; load(); }, function (e) { undoBtn.disabled = false; KC.toast(KC.errText(e)); });
        } }, t('undo'));
        var cd = h('span', { class: 'muted small' });
        var tick = function () {
          var s = Math.max(0, Math.round((answered.until - Date.now()) / 1000));
          cd.textContent = t('undo_left', { n: Math.ceil(s / 60) });
          if (!s) { clearInterval(undoTimer); undoBtn.remove(); cd.remove(); }
        };
        clearInterval(undoTimer);
        undoTimer = setInterval(tick, 1000);
        tick();
        main.appendChild(h('div', { class: 'row' }, undoBtn, cd));
      }
      if (!hireDone && answered.items.some(function (i) { return i.answer !== 'no' || i.reason !== 'unknown_person'; })) {
        main.appendChild(h('div', { class: 'hire' }, h('p', null, t('c_hire_q', { name: name })),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn', onclick: function () { hireDone = true; KC.api('/api/confirm/hire-again', { receiptToken: answered.receiptToken }).then(function () { KC.toast(t('c_hire_thanks')); }, function () {}); draw(); } }, t('yes')),
            h('button', { type: 'button', class: 'btn ghost', onclick: function () { hireDone = true; draw(); } }, t('skip')))));
      }
      main.appendChild(h('a', { class: 'btn main', href: '/r#' + answered.receiptToken }, t('keep_copy')));
      main.appendChild(h('p', { class: 'small crew-cta' }, h('a', { href: '/app#/start?as=employer' }, t('c_crew_cta'))));
      show(nodes);
    }
    function stopLinks() {
      var name = data.worker.name;
      if (!window.confirm(t('c_stop_q', { name: name }))) return;
      KC.api('/api/confirm/stop', { token: token }).then(function () { KC.toast(t('c_stopped', { name: name })); }, function (e) { KC.toast(KC.errText(e)); });
    }
    load();
  }

  function backToSample() {
    var demo = false;
    try { demo = localStorage.getItem('kc_demo') === '1'; } catch (e) { demo = false; }
    return demo ? h('a', { href: '/app#/home' }, t('back_to_sample')) : null;
  }

  // ---------- payer copy ----------
  function receiptPage() {
    var token = takeToken('kc_r');
    var data = null;
    function setLang(l) { KC.setLang(l); draw(); }
    function load() {
      if (!token) { show([header(setLang), stateBox(t('bad_link_title'), t('bad_link_text'))]); return; }
      loading();
      KC.api('/api/receipt/view', { token: token }).then(function (d) { data = d; draw(); }, function (e) { show([header(setLang), errState(e, load)]); });
    }
    function draw() {
      var d = data;
      document.title = t('r_title');
      var main = h('main', { id: 'main', class: 'receipt' },
        h('h1', { tabindex: '-1' }, t('r_title')),
        h('p', null, t('r_lead', { name: d.worker.name, payer: d.payerName, date: KC.timeText(d.answeredAt) })));
      d.items.forEach(function (it) {
        var c = recordCard(it);
        c.appendChild(h('p', { class: 'stamp-line' }, answerText(it.answer, it.reason, it.fix)));
        if (it.note) c.appendChild(h('p', { class: 'small' }, t('c_note'), ': ', it.note));
        main.appendChild(c);
      });
      main.appendChild(h('p', { class: 'small muted' }, t('r_codes_help')));
      main.appendChild(h('button', { type: 'button', class: 'btn main noprint', onclick: function () { window.print(); } }, KC.icon('print'), t('print')));
      main.appendChild(h('p', { class: 'small muted' }, t('not_official_doc')));
      show([header(setLang), d.demo ? h('p', { class: 'sample' }, t('sample_strip')) : null, main]);
    }
    load();
  }

  // ---------- work card ----------
  function cardPage() {
    var token = takeToken('kc_k');
    var data = null;
    function setLang(l) { KC.setLang(l); draw(); }
    function load() {
      if (!token) { show([header(setLang), stateBox(t('card_bad_title'), t('card_bad_text'))]); return; }
      loading();
      KC.api('/api/card/view', { token: token }).then(function (d) { data = d; draw(); }, function (e) { show([header(setLang), errState(e, load)]); });
    }
    function draw() {
      document.title = t('card_page_title');
      var url = location.origin + '/card#' + token;
      var actions = h('div', { class: 'row wrap noprint' },
        h('button', { type: 'button', class: 'btn', onclick: function () { window.print(); } }, KC.icon('print'), t('print')),
        KC.canSpeak() ? h('button', { type: 'button', class: 'btn ghost', onclick: function () { KC.speak(window.KC_CARD.spoken(data)); } }, KC.icon('speaker'), t('read_aloud')) : null);
      show([header(setLang), h('main', { id: 'main', class: 'cardpage' }, window.KC_CARD.render(data, { url: url, demo: data.demo }), actions)]);
    }
    document.addEventListener('kc-voices', function () { if (data) draw(); });
    load();
  }

  if (page === 'landing') landing();
  else if (page === 'confirm') confirmPage();
  else if (page === 'receipt') receiptPage();
  else if (page === 'card') cardPage();
})();
