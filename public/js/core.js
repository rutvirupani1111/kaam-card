// Rules shared by the phone and the server: money, dates, record checks, status, totals and the work card.
// One file so both sides always agree. No DOM, no network. Loaded as a plain script in the browser and
// imported for its side effect by the Worker; it sets globalThis.KC_CORE.
(function (root) {
  'use strict';
  var C = {};

  C.WORK_TYPES = ['mason', 'helper', 'painter', 'carpenter', 'house_help', 'cook', 'farm', 'loading', 'driver', 'other'];
  C.PAYER_TYPES = ['contractor', 'household', 'shop', 'farm', 'other'];
  C.EMPLOYER_TYPES = ['contractor', 'household', 'shop', 'farm'];
  C.UNITS = ['day', 'hour', 'job'];
  C.MAX_RATE = 10000000;      // Rs 1,00,000 in paise
  C.MAX_AMOUNT = 100000000;   // Rs 10,00,000 in paise
  C.MAX_EARNED = 1000000000;  // Rs 1,00,00,000, a sanity cap on days x rate
  C.MIN_DATE = '2000-01-01';
  C.ID_RE = /^[a-z][a-z2-9]{15}$/;
  C.CONFIRMED = { confirmed: true, days_confirmed: true, payer_added: true };
  C.OWN = { self: true, waiting: true };

  // ---------- dates (calendar dates as YYYY-MM-DD, India time) ----------

  C.isYmd = function (s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  };
  C.todayIndia = function (now) {
    return new Date((now === undefined ? Date.now() : now) + 19800000).toISOString().slice(0, 10);
  };
  C.addDays = function (ymd, n) {
    var d = new Date(ymd + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  C.daysBetween = function (a, b) {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  };
  C.daysInRange = function (from, to) { return C.daysBetween(from, to) + 1; };
  // Monday of the week that holds this date.
  C.weekStart = function (ymd) {
    var dow = (new Date(ymd + 'T00:00:00Z').getUTCDay() + 6) % 7;
    return C.addDays(ymd, -dow);
  };
  C.weekDays = function (start) {
    var out = [];
    for (var i = 0; i < 7; i++) out.push(C.addDays(start, i));
    return out;
  };
  C.monthKey = function (ymd) { return ymd.slice(0, 7); };
  C.addMonths = function (key, n) {
    var y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7)) - 1 + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  };
  C.overlaps = function (a1, a2, b1, b2) { return a1 <= b2 && b1 <= a2; };

  // ---------- money (integer paise everywhere) ----------

  // "1,200" or "1200.50" in rupees to paise. NaN when it is not a plain amount.
  C.toPaise = function (input) {
    if (typeof input === 'number') return isFinite(input) ? Math.round(input * 100) : NaN;
    var s = String(input === undefined || input === null ? '' : input).replace(/[,\s\u20b9]/g, '');
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return NaN;
    var parts = s.split('.');
    return Number(parts[0]) * 100 + (parts[1] ? Number((parts[1] + '0').slice(0, 2)) : 0);
  };
  // Indian grouping with Latin digits: 100000 -> 1,00,000.
  C.groupIndian = function (n) {
    var s = String(Math.abs(Math.trunc(n)));
    if (s.length > 3) {
      var last = s.slice(-3), rest = s.slice(0, -3);
      rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
      s = rest + ',' + last;
    }
    return (n < 0 ? '-' : '') + s;
  };
  C.rupees = function (paise, plain) {
    var p = Math.round(Number(paise) || 0);
    var neg = p < 0;
    p = Math.abs(p);
    var whole = Math.floor(p / 100), part = p % 100;
    var s = C.groupIndian(whole) + (part ? '.' + (part < 10 ? '0' : '') + part : '');
    return (neg ? '-' : '') + (plain ? '' : '\u20b9') + s;
  };
  // Earned = round(quantity x rate) for days and hours; the amount itself for a fixed job.
  C.earned = function (unit, qty, rate) {
    if (unit === 'job') return Math.round(rate);
    return Math.round(Number(qty) * Number(rate));
  };
  // 1.5 -> "1½" for day counts.
  C.qtyText = function (q) {
    q = Number(q) || 0;
    var whole = Math.floor(q), half = Math.abs(q - whole - 0.5) < 1e-9;
    if (half) return (whole ? String(whole) : '') + '\u00bd';
    return String(Math.round(q * 100) / 100);
  };

  // ---------- canonical JSON (sorted keys, no spaces) so a record's hash is stable ----------

  C.canon = function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
      .map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  };

  C.recordCode = function (hash) {
    var h = String(hash || '').slice(0, 8).toUpperCase();
    return h.length === 8 ? h.slice(0, 4) + '-' + h.slice(4) : '';
  };

  C.maskPhone = function (p) {
    var s = String(p || '').replace(/\D/g, '');
    if (s.length < 5) return '';
    return s.slice(0, 2) + new Array(s.length - 3).join('x') + s.slice(-2);
  };

  // "Suresh Jadhav" -> "Suresh J."
  C.shortName = function (name) {
    var parts = String(name || '').trim().split(/\s+/);
    if (parts.length < 2) return parts[0] || '';
    var last = Array.from ? Array.from(parts[parts.length - 1]) : parts[parts.length - 1].split('');
    return parts[0] + ' ' + last[0] + '.';
  };

  // ---------- record checks ----------

  function str(v, max) {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') return null;
    var s = v.trim();
    return (Array.from ? Array.from(s).length : s.length) > max ? null : s;
  }
  function fail(field, reason) { return { ok: false, field: field, reason: reason }; }
  function isInt(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n; }

  // Returns { ok: true, data } with exactly the canonical fields and earned worked out here, or
  // { ok: false, field, reason }. The server runs the same check; the phone uses it before saving.
  C.checkRecord = function (kind, d, today) {
    d = d || {};
    var tomorrow = C.addDays(today, 1);
    if (typeof d.payer_id !== 'string' || !C.ID_RE.test(d.payer_id)) return fail('payer_id', 'required');
    var note = str(d.note, 500);
    if (note === null) return fail('note', 'long');
    if (kind === 'payment') {
      if (!C.isYmd(d.date_from)) return fail('date_from', 'date');
      if (d.date_from < C.MIN_DATE) return fail('date_from', 'too_old');
      if (d.date_from > tomorrow) return fail('date_from', 'future');
      if (!isInt(d.amount) || d.amount < 100) return fail('amount', 'required');
      if (d.amount > C.MAX_AMOUNT) return fail('amount', 'too_big');
      var pk = d.pay_kind === 'advance' ? 'advance' : 'payment';
      return { ok: true, data: {
        payer_id: d.payer_id, date_from: d.date_from, date_to: d.date_from, amount: d.amount,
        method: d.method === 'upi' ? 'upi' : 'cash', pay_kind: pk, note: note,
      } };
    }
    if (kind !== 'work') return fail('kind', 'choice');
    var wt = C.WORK_TYPES.indexOf(d.work_type) >= 0 ? d.work_type : 'other';
    var other = wt === 'other' ? str(d.work_other, 40) : '';
    if (other === null) return fail('work_other', 'long');
    if (!C.isYmd(d.date_from)) return fail('date_from', 'date');
    if (!C.isYmd(d.date_to)) return fail('date_to', 'date');
    if (d.date_from < C.MIN_DATE) return fail('date_from', 'too_old');
    if (d.date_to < d.date_from) return fail('date_to', 'before_start');
    if (d.date_to > tomorrow) return fail('date_to', 'future');
    if (C.daysInRange(d.date_from, d.date_to) > 366) return fail('date_to', 'range_long');
    var unit = C.UNITS.indexOf(d.unit) >= 0 ? d.unit : null;
    if (!unit) return fail('unit', 'choice');
    var qty = Number(d.qty);
    var span = C.daysInRange(d.date_from, d.date_to);
    if (unit === 'job') qty = 1;
    else {
      if (!isFinite(qty) || qty <= 0) return fail('qty', 'zero');
      if (Math.abs(qty * 2 - Math.round(qty * 2)) > 1e-9) return fail('qty', 'half_steps');
      if (unit === 'day' && qty > span) return fail('qty', 'more_than_range');
      if (unit === 'hour' && qty > span * 24) return fail('qty', 'more_than_range');
    }
    var rate = d.rate;
    if (!isInt(rate) || rate < 0) return fail('rate', 'required');
    if (unit === 'job' ? rate > C.MAX_AMOUNT : rate > C.MAX_RATE) return fail('rate', 'too_big');
    if (unit === 'job' && rate < 100) return fail('rate', 'required');
    var earned = C.earned(unit, qty, rate);
    if (earned > C.MAX_EARNED) return fail('qty', 'too_big');
    var paid = d.paid === undefined || d.paid === null ? 0 : d.paid;
    if (!isInt(paid) || paid < 0) return fail('paid', 'required');
    if (paid > earned) return fail('paid', 'more_than_earned');
    var place = str(d.place, 60);
    if (place === null) return fail('place', 'long');
    return { ok: true, data: {
      payer_id: d.payer_id, work_type: wt, work_other: other, date_from: d.date_from, date_to: d.date_to,
      unit: unit, qty: qty, rate: rate, earned: earned, paid: paid,
      method: paid > 0 ? (d.method === 'upi' ? 'upi' : 'cash') : null, place: place, note: note,
    } };
  };

  // ---------- status ----------

  // From the current version and the answer for that exact version.
  C.statusFrom = function (s) {
    if (s.removed) return 'removed';
    if (s.author === 'employer') return s.answer === 'yes' ? 'confirmed' : s.answer === 'no' ? 'disputed' : 'payer_added';
    if (s.answer === 'yes') return 'confirmed';
    if (s.answer === 'days_only') return 'days_confirmed';
    if (s.answer === 'no') return 'disputed';
    return s.open ? 'waiting' : 'self';
  };

  // What an edit does. Only the side that made a record may change it. An edit based on an older
  // version (another phone changed it first) is still kept, and marks a conflict to choose from.
  C.editPlan = function (p) {
    if (p.recordAuthor !== p.side) return { error: 'not_yours' };
    var base = Number(p.baseVersion);
    if (!isInt(base) || base < 1 || base > p.current) return { error: 'bad_version' };
    return { version: p.current + 1, conflict: base < p.current ? p.current : null };
  };

  // Last write wins per attendance cell, by the phone's time; on a tie the later arrival wins.
  C.cellWins = function (existingTime, incomingTime) {
    return existingTime === undefined || existingTime === null || incomingTime >= existingTime;
  };

  // ---------- totals ----------

  // Money due per payer. Removed records do not count; records the other side disputes show apart.
  C.balances = function (records) {
    var by = {};
    function row(pid) { return by[pid] || (by[pid] = { earned: 0, paid: 0, due: 0, disputed: 0, unconfirmed: 0, count: 0 }); }
    for (var i = 0; i < records.length; i++) {
      var r = records[i], d = r.data || {};
      if (r.status === 'removed') continue;
      var b = row(r.payerId);
      b.count++;
      if (r.status === 'disputed') { if (r.kind === 'work') b.disputed += (d.earned || 0) - (d.paid || 0); continue; }
      if (r.kind === 'work') { b.earned += d.earned || 0; b.paid += d.paid || 0; }
      else b.paid += d.amount || 0;
      if (r.status === 'self' || r.status === 'waiting') b.unconfirmed++;
    }
    var total = 0, people = 0, advance = 0;
    Object.keys(by).forEach(function (k) {
      var b = by[k];
      b.due = b.earned - b.paid;
      if (b.due > 0) { total += b.due; people++; } else if (b.due < 0) advance -= b.due;
    });
    return { byPayer: by, totalDue: total, people: people, advance: advance };
  };

  // Days, earned and received for one month (a record belongs to the month it starts in).
  C.monthTotals = function (records, key) {
    var t = { days: 0, hours: 0, jobs: 0, earned: 0, received: 0, count: 0 };
    for (var i = 0; i < records.length; i++) {
      var r = records[i], d = r.data || {};
      if (r.status === 'removed' || r.status === 'disputed' || !d.date_from || d.date_from.slice(0, 7) !== key) continue;
      t.count++;
      if (r.kind === 'work') {
        if (d.unit === 'day') t.days += d.qty; else if (d.unit === 'hour') t.hours += d.qty; else t.jobs++;
        t.earned += d.earned || 0;
        t.received += d.paid || 0;
      } else t.received += d.amount || 0;
    }
    return t;
  };

  // Days of work already on one date, across all payers. A range spreads its days evenly.
  C.dayLoad = function (records, date, skipId) {
    var n = 0, who = [];
    for (var i = 0; i < records.length; i++) {
      var r = records[i], d = r.data || {};
      if (r.id === skipId || r.kind !== 'work' || r.status === 'removed' || d.unit !== 'day') continue;
      if (date < d.date_from || date > d.date_to) continue;
      n += d.qty / C.daysInRange(d.date_from, d.date_to);
      who.push(r);
    }
    return { days: n, records: who };
  };

  // Work for the same payer with overlapping dates.
  C.findDuplicate = function (records, payerId, from, to, skipId) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i], d = r.data || {};
      if (r.id === skipId || r.kind !== 'work' || r.status === 'removed' || r.payerId !== payerId) continue;
      if (C.overlaps(from, to, d.date_from, d.date_to)) return r;
    }
    return null;
  };

  C.DIFF_FIELDS = ['payer_id', 'work_type', 'work_other', 'date_from', 'date_to', 'unit', 'qty', 'rate', 'earned', 'paid', 'method', 'amount', 'pay_kind', 'place', 'note'];
  C.diff = function (a, b) {
    var out = [];
    a = a || {}; b = b || {};
    C.DIFF_FIELDS.forEach(function (f) {
      var x = a[f] === undefined ? null : a[f], y = b[f] === undefined ? null : b[f];
      if (x !== y && !(x === '' && y === null) && !(x === null && y === '')) out.push({ field: f, from: x, to: y });
    });
    return out;
  };

  // ---------- crew sheet ----------

  // One person's week from their attendance cells (values 0, 0.5, 1) and payments.
  C.weekSummary = function (values, payments, dayRate) {
    var days = 0;
    for (var i = 0; i < values.length; i++) if (typeof values[i] === 'number') days += values[i];
    var paid = 0;
    for (var j = 0; j < payments.length; j++) if (!payments[j].removed) paid += payments[j].amount;
    return { days: days, earned: Math.round(days * dayRate), paid: paid };
  };
  // Has the sheet changed since this week was shared?
  C.sharedChanged = function (sharedData, summary, dayRate) {
    if (!sharedData) return false;
    return sharedData.qty !== summary.days || sharedData.rate !== dayRate || sharedData.paid !== Math.min(summary.paid, summary.earned);
  };

  // ---------- work card ----------

  C.cardSettings = function (s) {
    s = s || {};
    return {
      fullName: s.fullName === true,
      showSelf: s.showSelf !== false,
      earnings: s.earnings === true,
      payerNames: s.payerNames !== false,
      hireAgain: s.hireAgain !== false,
      period: s.period === 'all' ? 'all' : '12m',
    };
  };

  // What the public card shows. records: [{ kind, status, author, payerId, data }]; payers: { id: { name, type, hireAgain } }.
  // Disputed and removed records are left out with no mention. No phone, note or payer id leaves here.
  C.cardSummary = function (person, records, payers, settings, today) {
    var s = C.cardSettings(settings);
    var start = s.period === 'all' ? '0000-00-00' : C.addDays(today, -364);
    var t = { daysConfirmed: 0, daysOwn: 0, hours: 0, jobs: 0, earned: 0, dayEarned: 0, dayQty: 0 };
    var months = {}, per = {}, firstMonth = null;
    for (var i = 0; i < records.length; i++) {
      var r = records[i], d = r.data || {};
      if (r.kind !== 'work' || !d.date_from || d.date_from < start || d.date_from > today) continue;
      var conf = !!C.CONFIRMED[r.status], own = !!C.OWN[r.status];
      if (!conf && !(own && s.showSelf)) continue;
      var mk = d.date_from.slice(0, 7);
      if (!firstMonth || mk < firstMonth) firstMonth = mk;
      var m = months[mk] || (months[mk] = { conf: 0, own: 0, any: false });
      m.any = true;
      if (d.unit === 'day') {
        if (conf) { t.daysConfirmed += d.qty; m.conf += d.qty; } else { t.daysOwn += d.qty; m.own += d.qty; }
        t.dayEarned += d.earned || 0;
        t.dayQty += d.qty;
      } else if (d.unit === 'hour') t.hours += d.qty;
      else t.jobs++;
      t.earned += d.earned || 0;
      var p = per[r.payerId] || (per[r.payerId] = { months: {}, how: 'own' });
      p.months[mk] = true;
      if (conf) {
        var how = r.author === 'employer' ? 'crew' : 'link';
        if (p.how === 'own' || how === 'crew') p.how = how;
      }
    }
    var cur = today.slice(0, 7);
    var from = s.period === 'all' ? (firstMonth && firstMonth < C.addMonths(cur, -23) ? C.addMonths(cur, -23) : (firstMonth || cur)) : C.addMonths(cur, -11);
    var bars = [];
    for (var k = from; k <= cur; k = C.addMonths(k, 1)) {
      var mm = months[k] || { conf: 0, own: 0 };
      bars.push({ month: k, conf: mm.conf, own: mm.own });
    }
    var monthsWorked = Object.keys(months).length;
    var payerList = Object.keys(per).map(function (pid) {
      var py = payers[pid] || {};
      return { name: C.shortName(py.name || ''), type: py.type || '', months: Object.keys(per[pid].months).length, how: per[pid].how };
    }).sort(function (a, b) { return b.months - a.months; });
    var hire = 0;
    Object.keys(payers).forEach(function (pid) { if (payers[pid].hireAgain) hire++; });
    var name = String(person.name || '').trim();
    var out = {
      name: s.fullName ? name : C.shortName(name),
      workType: person.workType || 'other',
      workOther: person.workOther || '',
      period: s.period,
      daysTotal: t.daysConfirmed + t.daysOwn,
      daysConfirmed: t.daysConfirmed,
      monthsWorked: monthsWorked,
      payerCount: payerList.length,
      bars: bars,
      hours: t.hours,
      jobs: t.jobs,
      showSelf: s.showSelf,
      empty: monthsWorked === 0,
    };
    if (s.hireAgain) out.hireAgain = hire;
    if (s.payerNames) out.payers = payerList;
    if (s.earnings) out.earnings = { total: t.earned, avgDay: t.dayQty ? Math.round(t.dayEarned / t.dayQty) : 0 };
    return out;
  };

  root.KC_CORE = C;
})(typeof globalThis !== 'undefined' ? globalThis : this);
