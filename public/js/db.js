// IndexedDB on the phone. Real profiles live in "kaam-card"; the sample lives in "kaam-card-demo",
// so leaving the sample never touches real data.
(function () {
  'use strict';
  var STORES = ['records', 'payers', 'crews', 'members', 'attendance', 'crewPayments'];
  var dbs = {};

  function open(name) {
    if (dbs[name]) return dbs[name];
    dbs[name] = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no indexeddb')); return; }
      var req = indexedDB.open(name, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        db.createObjectStore('profiles', { keyPath: 'id' });
        STORES.forEach(function (s) { db.createObjectStore(s, { keyPath: ['pid', 'id'] }); });
        var ob = db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
        ob.createIndex('pid', 'pid');
        db.createObjectStore('meta', { keyPath: ['pid', 'key'] });
      };
      var done = false;
      // Opening can stall with no answer at all when another tab holds the database open (for example while
      // the sample is being removed). After 6 seconds the app says so instead of showing a blank page.
      var timer = setTimeout(function () { if (!done) { done = true; delete dbs[name]; var e = new Error('busy'); e.busy = true; reject(e); } }, 6000);
      req.onsuccess = function () {
        var db = req.result;
        // Another tab needs to change or remove this database: let go of it and reload, so neither tab hangs.
        db.onversionchange = function () { db.close(); delete dbs[name]; location.reload(); };
        if (done) { db.close(); return; }
        done = true; clearTimeout(timer); resolve(db);
      };
      req.onerror = function () { if (done) return; done = true; clearTimeout(timer); delete dbs[name]; reject(req.error); };
      req.onblocked = function () { if (done) return; done = true; clearTimeout(timer); delete dbs[name]; var e = new Error('blocked'); e.busy = true; reject(e); };
    });
    return dbs[name];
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
    return (dbs[name] || Promise.resolve(null)).catch(function () { return null; }).then(function (db) {
      if (db) { db.onversionchange = null; db.close(); }
      delete dbs[name];
      return new Promise(function (resolve) {
        var r = indexedDB.deleteDatabase(name);
        r.onsuccess = r.onerror = r.onblocked = function () { resolve(); };
      });
    });
  };

  window.KC_DB = { Db: Db, STORES: STORES };
})();
