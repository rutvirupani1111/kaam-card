// Draws a work card from its summary (made by KC_CORE.cardSummary). Used by the public /card page,
// the card preview in the app, and the card printed from the phone.
(function () {
  'use strict';
  var KC = window.KC, C = window.KC_CORE;
  var h = KC.h, t = KC.t;

  function box(label, value, sub) {
    return h('div', { class: 'fig' }, h('div', { class: 'fig-l' }, label), h('div', { class: 'fig-v num' }, value), sub ? h('div', { class: 'fig-s' }, sub) : null);
  }

  function bars(list) {
    var max = 1;
    list.forEach(function (b) { max = Math.max(max, b.conf + b.own); });
    var wrap = h('div', { class: 'bars' + (list.length > 12 ? ' many' : ''), role: 'list', 'aria-label': t('card_bars_label') });
    list.forEach(function (b) {
      var total = b.conf + b.own;
      var label = KC.monthText(b.month) + ': ' + t('days', { n: total === 1 ? 1 : C.qtyText(total) }) + (b.own ? ', ' + t('card_own_n', { n: C.qtyText(b.own) }) : '');
      var col = h('div', { class: 'bar', role: 'listitem', 'aria-label': label },
        h('div', { class: 'bar-stack', 'aria-hidden': 'true' },
          b.own ? h('div', { class: 'bar-own', style: 'height:' + Math.round((b.own / max) * 100) + '%' }) : null,
          b.conf ? h('div', { class: 'bar-conf', style: 'height:' + Math.round((b.conf / max) * 100) + '%' }) : null),
        h('div', { class: 'bar-n num', 'aria-hidden': 'true' }, total ? C.qtyText(total) : ''),
        h('div', { class: 'bar-m', 'aria-hidden': 'true' }, t('mon_' + Number(b.month.slice(5, 7)))));
      wrap.appendChild(col);
    });
    // With more months than fit, open on the latest ones (where the work is), not the oldest.
    setTimeout(function () { wrap.scrollLeft = wrap.scrollWidth; }, 0);
    return wrap;
  }

  // s: summary; opts: { url, note, demo }
  function render(s, opts) {
    opts = opts || {};
    var out = h('article', { class: 'workcard' });
    if (opts.demo) out.appendChild(h('p', { class: 'sample' }, t('sample_strip')));
    out.appendChild(h('header', { class: 'wc-head' },
      h('div', { class: 'wc-work' }, KC.icon('w-' + (s.workType || 'other'), 'l'), h('span', null, KC.workText(s.workType, s.workOther))),
      h('h1', { class: 'wc-name', tabindex: '-1' }, s.name),
      s.place ? h('p', { class: 'muted' }, s.place) : null));
    if (s.empty) {
      out.appendChild(h('p', { class: 'empty-line' }, t('card_empty')));
    } else {
      var figs = h('div', { class: 'figs' },
        box(t('card_days_worked'), C.qtyText(s.daysTotal), t(s.period === 'all' ? 'card_all_time' : 'card_last_12')),
        box(t('card_months'), String(s.monthsWorked)),
        box(t('card_confirmed'), t('card_x_of_y', { x: C.qtyText(s.daysConfirmed), y: C.qtyText(s.daysTotal) })),
        box(t('card_payers'), String(s.payerCount)),
        s.hireAgain !== undefined ? box(t('card_hire_again'), String(s.hireAgain)) : null);
      out.appendChild(figs);
      // Only the parts there are: never "and 0 fixed jobs".
      var also = [];
      if (s.hours) also.push(t('hours', { n: s.hours === 1 ? 1 : C.qtyText(s.hours) }));
      if (s.jobs) also.push(t('jobs', { n: s.jobs }));
      if (s.monthly) also.push(t('months_pay', { n: s.monthly === 1 ? 1 : C.qtyText(s.monthly) }));
      if (also.length) out.appendChild(h('p', null, t('card_also_list', { list: also.join(', ') })));
      out.appendChild(h('section', { class: 'wc-sec' },
        h('h2', null, t('card_by_month')),
        bars(s.bars),
        h('p', { class: 'legend' },
          h('span', { class: 'litem' }, h('span', { class: 'lkey key-conf', 'aria-hidden': 'true' }), t('card_key_conf')),
          s.showSelf ? h('span', { class: 'litem' }, h('span', { class: 'lkey key-own', 'aria-hidden': 'true' }), t('card_key_own')) : null)));
      if (s.payers && s.payers.length) {
        var ul = h('ul', { class: 'ruled' });
        s.payers.forEach(function (p) {
          var how = p.how === 'crew' ? t('card_how_crew') : p.how === 'link' ? t('card_how_link') : t('card_how_own');
          ul.appendChild(h('li', null, t('card_payer_line', { name: p.name || t('card_payer_unnamed'), type: t('type_' + (p.type || 'other')), months: t('months', { n: p.months }), how: how })));
        });
        out.appendChild(h('section', { class: 'wc-sec' }, h('h2', null, t('card_payers')), ul));
      }
      if (s.earnings) {
        out.appendChild(h('section', { class: 'wc-sec figs two' },
          box(t('card_earned_total'), KC.money(s.earnings.total)),
          s.earnings.avgDay ? box(t('card_avg_day'), KC.money(s.earnings.avgDay)) : null));
      }
    }
    out.appendChild(h('aside', { class: 'notice' }, h('h2', null, t('card_notice_title')), h('p', null, t('card_notice'))));
    var foot = h('div', { class: 'wc-foot' });
    if (s.updatedAt) foot.appendChild(h('p', { class: 'muted small' }, t('card_updated', { date: KC.timeText(s.updatedAt).split(',')[0] })));
    if (opts.note) foot.appendChild(h('p', { class: 'small' }, opts.note));
    if (opts.url) foot.appendChild(h('div', { class: 'wc-qr' }, KC.qrNode(opts.url, t('card_qr_label')), h('p', { class: 'small' }, t('card_scan'))));
    out.appendChild(foot);
    return out;
  }

  // Words for read aloud.
  function spoken(s) {
    if (s.empty) return s.name + '. ' + t('card_empty');
    return [s.name + ', ' + KC.workText(s.workType, s.workOther),
      t('card_days_worked') + ': ' + C.qtyText(s.daysTotal),
      t('card_confirmed') + ': ' + t('card_x_of_y', { x: C.qtyText(s.daysConfirmed), y: C.qtyText(s.daysTotal) }),
      t('card_months') + ': ' + s.monthsWorked,
      t('card_payers') + ': ' + s.payerCount].join('. ');
  }

  window.KC_CARD = { render: render, spoken: spoken };
})();
