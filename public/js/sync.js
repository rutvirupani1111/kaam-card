// The outbox and the sync loop. Every change is saved on the phone first, then sent in order with one
// POST /api/sync per profile (up to 100 changes in, everything new out). A refused change is marked on its
// record and never blocks the rest. A change held back by a limit stays here and goes again later.
// Retries back off: 5 s, 15 s, 60 s, then every 5 minutes. A first full download comes in pages.
(function () {
  'use strict';
  var KC = window.KC;
  var BACKOFF = [5000, 15000, 60000, 300000];
  var S = { db: null, profiles: function () { return []; }, onApplied: function () {}, onState: function () {}, onProfile: function () {} };
  var timer = null, running = false, again = false, fails = 0;
  var state = { name: 'idle', reason: '' };

  function setState(name, reason) {
    state = { name: name, reason: reason || '' };
    S.onState(state);
  }
  function randomOpId() {
    var a = new Uint8Array(12);
    crypto.getRandomValues(a);
    return 'o' + Array.prototype.map.call(a, function (x) { return ('0' + x.toString(36)).slice(-2); }).join('').slice(0, 20);
  }

  function queue(prof, type, data, extra) {
    var item = { pid: prof.id, opId: randomOpId(), type: type, data: data, at: Date.now(), createdAt: Date.now() };
    if (extra && extra.baseVersion) item.data.baseVersion = extra.baseVersion;
    return S.db.addOutbox(item).then(function () {
      schedule(2000);
      if (!navigator.onLine) setState('offline');
      return item;
    });
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(runAll, delay === undefined ? 2000 : delay);
  }

  function runAll() {
    if (running) { again = true; return Promise.resolve(); }
    running = true;
    var list = S.profiles().filter(function (p) { return p.token && !p.signedOut; });
    var chain = Promise.resolve();
    var anyFail = null;
    list.forEach(function (p) {
      chain = chain.then(function () { return runOne(p); }).catch(function (e) { anyFail = e; });
    });
    return chain.then(function () {
      running = false;
      if (anyFail) {
        if ((anyFail.offline && !anyFail.slow) || !navigator.onLine) setState('offline');
        else setState('failed', KC.errText(anyFail));
        schedule(BACKOFF[Math.min(fails, BACKOFF.length - 1)]);
        fails++;
      } else {
        fails = 0;
        pendingCount().then(function (n) {
          if (n) schedule(60000);
        });
      }
      if (again) { again = false; schedule(500); }
    });
  }

  function pendingCount(pid) {
    var list = pid ? [pid] : S.profiles().map(function (p) { return p.id; });
    return Promise.all(list.map(function (id) { return S.db.outbox(id); })).then(function (all) {
      return all.reduce(function (n, x) { return n + x.length; }, 0);
    });
  }

  function runOne(prof) {
    return S.db.outbox(prof.id).then(function (items) {
      if (!navigator.onLine) {
        if (items.length) { var e = new Error('offline'); e.offline = true; throw e; }
        return;
      }
      return round(prof, items.slice(0, 100), 0);
    });
  }

  function round(prof, items, depth) {
    setState('sending');
    return Promise.all([S.db.meta(prof.id, 'cursor'), S.db.meta(prof.id, 'fullNext')]).then(function (m) {
      var cursor = m[0], fullAfter = m[1];
      var ops = items.map(function (o) { return { opId: o.opId, type: o.type, at: o.at, data: o.data }; });
      // The sample does not tie this browser to the sample people, so a visitor can confirm a sample link here.
      var body = { cursor: fullAfter ? 0 : (cursor || 0), ops: ops };
      if (fullAfter) body.fullAfter = fullAfter;
      if (!prof.demo) body.browserId = KC.browserId();
      // A slow network gets a full minute before it counts as failed.
      return KC.api('/api/sync', body, prof.token, { timeout: 60000 }).then(function (res) {
        return apply(prof, items, res, !!fullAfter).then(function (out) {
          if (out.held) {
            var e = new Error('held');
            e.status = 429; e.code = out.held.code || 'slow_down'; e.wait = out.held.wait; e.extra = out.held;
            throw e;
          }
          setState('saved');
          setTimeout(function () { if (state.name === 'saved') setState('idle'); }, 3000);
          if (res.more || items.length === 100) {
            if (depth >= 20) { schedule(1000); return; }
            return S.db.outbox(prof.id).then(function (next) { return round(prof, next.slice(0, 100), depth + 1); });
          }
        });
      }, function (e) {
        if (e.status === 401 && e.code === 'signed_out') {
          prof.signedOut = true;
          return S.db.put('profiles', prof).then(function () { S.onProfile(prof); });
        }
        throw e;
      });
    });
  }

  var STORE_FOR = { 'payer.save': 'payers', 'crew.save': 'crews', 'member.save': 'members', 'crew_payment.save': 'crewPayments' };
  function apply(prof, sent, res, wasPage) {
    var db = S.db;
    var failed = [];
    var held = null;
    var attFixed = [];
    var byOp = {};
    (res.results || []).forEach(function (r) { if (r && r.opId) byOp[r.opId] = r; });
    return db.tx(['outbox'], 'readwrite', function (tx) {
      var ob = tx.objectStore('outbox');
      sent.forEach(function (o) {
        var r = byOp[o.opId];
        if (!r) return;
        // Held back by a limit: keep it to send again. No result at all: the server stopped before it.
        if (!r.ok && r.error && r.error.retry) { if (!held) held = r.error; return; }
        if (!r.ok) failed.push({ op: o, error: r.error || {} });
        if (r.ok && o.type === 'attendance.set' && r.rejected && r.rejected.length) attFixed = attFixed.concat(r.rejected.map(function (c) { c.crewId = o.data.crewId; return c; }));
        ob.delete(o.seq);
      });
    }).then(function () { return db.outbox(prof.id); }).then(function (left) {
      var pending = {};
      left.forEach(function (o) {
        if (o.data && o.data.id) pending[o.data.id] = true;
        if (o.type === 'attendance.set' && o.data && o.data.cells) o.data.cells.forEach(function (c) { pending[c.memberId + '|' + c.day] = true; });
      });
      var ch = res.changes || {};
      var jobs = [];
      // A full download stamps every row it brings with one mark; when the last page is in, rows without
      // that mark are gone from the server and leave this phone too.
      var isFull = ch.full || ch.fullPart;
      var genP = !isFull ? Promise.resolve(0) : (wasPage ? db.meta(prof.id, 'fullGen') : Promise.resolve(Date.now()).then(function (g) { return db.setMeta(prof.id, 'fullGen', g).then(function () { return g; }); }));
      var gen = 0;
      var put = function (store, list) {
        var rows = (list || []).filter(function (x) { return !pending[x.id]; }).map(function (x) { x.pid = prof.id; if (gen) x.fullGen = gen; return x; });
        if (rows.length) jobs.push(db.putMany(store, rows));
      };
      var STORES = ['records', 'payers', 'crews', 'members', 'attendance', 'crewPayments'];
      var full = genP.then(function (g) {
        gen = g || 0;
        if (!ch.full) return;
        // Rows from earlier pages already carry the mark; this page's rows are counted as kept here.
        return Promise.all(STORES.map(function (s) {
          return db.allFor(s, prof.id).then(function (local) {
            var keep = {};
            (ch[s] || []).forEach(function (x) { keep[x.id] = true; });
            var gone = local.filter(function (x) { return !keep[x.id] && x.fullGen !== gen && !pending[x.id] && !x.localOnly; });
            if (gone.length) return db.tx([s], 'readwrite', function (tx) { gone.forEach(function (x) { tx.objectStore(s).delete([prof.id, x.id]); }); });
          });
        }));
      });
      return full.then(function () {
        put('records', ch.records);
        put('payers', ch.payers);
        put('crews', ch.crews);
        put('members', ch.members);
        put('attendance', ch.attendance);
        put('crewPayments', ch.crewPayments);
        var map = { record: 'records', payer: 'payers', crew: 'crews', member: 'members', att: 'attendance', cpay: 'crewPayments' };
        (ch.removed || []).forEach(function (r) { if (map[r.entity]) jobs.push(db.del(map[r.entity], [prof.id, r.id])); });
        failed.forEach(function (f) {
          var id = f.op.data && f.op.data.id;
          if (!id) return;
          var store = /^record\./.test(f.op.type) ? 'records' : STORE_FOR[f.op.type] || null;
          if (!store) return;
          jobs.push(db.get(store, [prof.id, id]).then(function (row) {
            if (!row) return;
            row.localError = { code: f.error.code, field: f.error.field, reason: f.error.reason, message: f.error.message, what: f.error.what };
            if (f.op.type === 'record.create') row.localOnly = true;
            return db.put(store, row);
          }));
        });
        // Marks the server did not take: show the server's value here too.
        attFixed.forEach(function (c) {
          var id = c.memberId + '|' + c.day;
          if (pending[id]) return;
          if (c.value === null || c.value === undefined) jobs.push(db.del('attendance', [prof.id, id]));
          else jobs.push(db.put('attendance', { pid: prof.id, id: id, crewId: c.crewId, memberId: c.memberId, day: c.day, value: c.value, ot: c.ot || 0, t: c.t }));
        });
        return Promise.all(jobs);
      }).then(function () {
        var me = (ch.people || [])[0];
        var changed = false;
        if (me) { prof.person = me; prof.name = me.name; changed = true; }
        if (ch.card !== undefined) { prof.card = ch.card; changed = true; }
        if (res.pinChangedAt && prof.pinChangedAt && res.pinChangedAt > prof.pinChangedAt) { prof.pinStale = true; changed = true; }
        if (res.pinChangedAt && !prof.pinChangedAt) { prof.pinChangedAt = res.pinChangedAt; changed = true; }
        // A new recovery code was made on another phone: the code kept here no longer works.
        if (res.recoveryChangedAt) {
          if (prof.recoveryAt && res.recoveryChangedAt > prof.recoveryAt) { prof.recovery = null; prof.recoveryStale = true; changed = true; }
          if (prof.recoveryAt !== res.recoveryChangedAt) { prof.recoveryAt = res.recoveryChangedAt; changed = true; }
        }
        var rp = res.restorePending || null;
        if (JSON.stringify(rp) !== JSON.stringify(prof.restorePending || null)) { prof.restorePending = rp; changed = true; }
        prof.lastSync = Date.now();
        var saveCursor;
        if (ch.fullPart) {
          // More pages to come: keep the first page's cursor for when the last page is in.
          saveCursor = Promise.all([db.setMeta(prof.id, 'fullNext', res.fullNext), wasPage ? null : db.setMeta(prof.id, 'fullCursor', res.cursor || 0)]);
        } else if (ch.full && wasPage) {
          saveCursor = db.meta(prof.id, 'fullCursor').then(function (fc) { return Promise.all([db.setMeta(prof.id, 'cursor', fc || res.cursor || 0), db.setMeta(prof.id, 'fullNext', null)]); });
        } else saveCursor = db.setMeta(prof.id, 'cursor', res.cursor || 0);
        return db.put('profiles', prof).then(function () { return saveCursor; }).then(function () {
          if (changed) S.onProfile(prof);
          S.onApplied(prof, { failed: failed, attFixed: attFixed.length, held: held });
          return { held: held };
        });
      });
    });
  }

  function init(opts) {
    for (var k in opts) S[k] = opts[k];
    window.addEventListener('online', function () { setState('sending'); schedule(300); });
    window.addEventListener('offline', function () { pendingCount().then(function (n) { if (n) setState('offline'); }); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') schedule(500); });
    setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      pendingCount().then(function (n) { if (n) schedule(100); });
    }, 60000);
  }

  window.KC_SYNC = { init: init, queue: queue, now: function () { return runAll(); }, schedule: schedule, pendingCount: pendingCount, state: function () { return state; } };
})();
