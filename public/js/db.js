// IndexedDB on the phone. Real profiles live in "kaam-card"; the sample lives in "kaam-card-demo",
// so leaving the sample never touches real data.
(function () {
  'use strict';
  var STORES = ['records', 'payers', 'crews', 'members', 'attendance', 'crewPayments'];
  // One open request per store, kept until it answers. A wait that runs out does not give it up: a slow
  // first open (a cold phone creating the store while the app's files download) can still finish, and the
  // next wait gets the store at once instead of starting a new open behind the old one.
  var conns = {};
  // Stores this page deleted. A late read (a sync timer, a route) must not make an empty one again.
  var deleted = {};

  function connect(name) {
    if (conns[name]) return conns[name];
    var state = { blocked: false, done: false, db: null };
    var p = new Promise(function (resolve, reject) {
      if (deleted[name]) { state.done = true; reject(new Error('deleted')); return; }
      if (!window.indexedDB) { state.done = true; reject(new Error('no indexeddb')); return; }
      var req;
      try { req = indexedDB.open(name, 1); } catch (e) { state.done = true; reject(e); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        db.createObjectStore('profiles', { keyPath: 'id' });
        STORES.forEach(function (s) { db.createObjectStore(s, { keyPath: ['pid', 'id'] }); });
        var ob = db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
        ob.createIndex('pid', 'pid');
        db.createObjectStore('meta', { keyPath: ['pid', 'key'] });
      };
      req.onsuccess = function () {
        var db = req.result;
        state.done = true;
        state.db = db;
        // Another tab needs to change or remove this database: let go of it and reload, so neither tab hangs.
        db.onversionchange = function () { db.close(); if (conns[name] === p) delete conns[name]; location.reload(); };
        resolve(db);
      };
      req.onerror = function () { state.done = true; reject(req.error); };
      // Another tab holds the store open. The open is not over: it goes on once that tab lets go, so this
      // only notes it for the words shown if the wait runs out.
      req.onblocked = function () { state.blocked = true; };
    });
    p.state = state;
    conns[name] = p;
    p.catch(function () { if (conns[name] === p) delete conns[name]; });
    return p;
  }

  // Waits up to api.wait ms for the store. Out of time: an error marked busy (another tab is holding it)
  // or storageSlow (no answer yet: a slow phone, or a tab that cannot answer). The open itself goes on.
  function open(name) {
    var c = connect(name);
    if (c.state.db) return Promise.resolve(c.state.db);
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        var e = new Error(c.state.blocked ? 'blocked' : 'slow');
        if (c.state.blocked) e.busy = true; else e.storageSlow = true;
        reject(e);
      }, api.wait);
      c.then(function (db) { clearTimeout(timer); resolve(db); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function Db(name) { this.name = name; }
  Db.prototype.tx = function (stores, mode, fn) {
    return open(this.name).then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(stores, mode);
        var out;
        tx.oncomplete = function () { resolve(out); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
        out = fn(tx);
      });
    });
  };
  function reqP(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  Db.prototype.get = function (store, key) {
    var result;
    return this.tx([store], 'readonly', function (tx) { reqP(tx.objectStore(store).get(key)).then(function (v) { result = v; }); }).then(function () { return result; });
  };
  Db.prototype.put = function (store, val) { return this.tx([store], 'readwrite', function (tx) { tx.objectStore(store).put(val); }); };
  Db.prototype.del = function (store, key) { return this.tx([store], 'readwrite', function (tx) { tx.objectStore(store).delete(key); }); };
  Db.prototype.putMany = function (store, vals) { return this.tx([store], 'readwrite', function (tx) { var s = tx.objectStore(store); vals.forEach(function (v) { s.put(v); }); }); };
  Db.prototype.all = function (store) {
    var result = [];
    return this.tx([store], 'readonly', function (tx) { reqP(tx.objectStore(store).getAll()).then(function (v) { result = v; }); }).then(function () { return result; });
  };
  // Everything of one profile in a store keyed [pid, id].
  Db.prototype.allFor = function (store, pid) {
    var result = [];
    var range = IDBKeyRange.bound([pid, ''], [pid, '\uffff']);
    return this.tx([store], 'readonly', function (tx) { reqP(tx.objectStore(store).getAll(range)).then(function (v) { result = v; }); }).then(function () { return result; });
  };
  Db.prototype.clearFor = function (store, pid) {
    var range = IDBKeyRange.bound([pid, ''], [pid, '\uffff']);
    return this.tx([store], 'readwrite', function (tx) { tx.objectStore(store).delete(range); });
  };
  Db.prototype.outbox = function (pid) {
    var result = [];
    return this.tx(['outbox'], 'readonly', function (tx) { reqP(tx.objectStore('outbox').index('pid').getAll(pid)).then(function (v) { result = v; }); })
      .then(function () { return result.sort(function (a, b) { return a.seq - b.seq; }); });
  };
  Db.prototype.addOutbox = function (item) {
    var key;
    return this.tx(['outbox'], 'readwrite', function (tx) { reqP(tx.objectStore('outbox').add(item)).then(function (k) { key = k; }); }).then(function () { return key; });
  };
  Db.prototype.meta = function (pid, key) { return this.get('meta', [pid, key]).then(function (r) { return r ? r.value : undefined; }); };
  Db.prototype.setMeta = function (pid, key, value) { return this.put('meta', { pid: pid, key: key, value: value }); };
  // Removes one profile and everything it holds from this phone (the server keeps its copy).
  Db.prototype.dropProfile = function (pid) {
    var self = this;
    return Promise.all(STORES.concat(['meta']).map(function (s) {
      if (s === 'meta') return self.tx(['meta'], 'readwrite', function (tx) { tx.objectStore('meta').delete(IDBKeyRange.bound([pid, ''], [pid, '\uffff'])); });
      return self.clearFor(s, pid);
    })).then(function () { return self.outbox(pid); }).then(function (items) {
      return self.tx(['outbox', 'profiles'], 'readwrite', function (tx) {
        items.forEach(function (i) { tx.objectStore('outbox').delete(i.seq); });
        tx.objectStore('profiles').delete(pid);
      });
    });
  };
  Db.prototype.destroy = function () {
    var name = this.name;
    var c = conns[name];
    delete conns[name];
    deleted[name] = true;
    // This tab lets go of its own copy first, so the delete does not wait for it. An open still waiting
    // is let go of when it lands; the delete runs after it either way.
    var mine = !c ? Promise.resolve(null) : Promise.race([c.catch(function () { return null; }), new Promise(function (r) { setTimeout(function () { r(null); }, api.wait); })]);
    return mine.then(function (db) {
      if (db) { db.onversionchange = null; db.close(); }
      else if (c) c.then(function (late) { late.onversionchange = null; late.close(); }, function () {});
      return new Promise(function (resolve) {
        var r = indexedDB.deleteDatabase(name);
        r.onsuccess = r.onerror = r.onblocked = function () { resolve(); };
      });
    });
  };

  // An open of this store that has had no answer at all yet.
  function stuck(name) { return !!(conns[name] && !conns[name].state.done); }

  // wait: how long one wait for the store lasts. The app waits twice before it says anything.
  var api = { Db: Db, STORES: STORES, stuck: stuck, wait: 8000 };
  window.KC_DB = api;
})();
