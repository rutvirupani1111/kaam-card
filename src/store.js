// All app data lives in the SQLite database built into this Durable Object. There is no outside database.
// The Worker calls api(name, request) directly (RPC). Only the Worker can reach it. A Durable Object
// handles one request at a time, so limits and counts here need no locks.
import { DurableObject } from 'cloudflare:workers';
import '../public/js/core.js';
import * as U from './util.js';
import * as T from './tokens.js';
import { seedDemo } from './demo.js';

const C = globalThis.KC_CORE;
const HOUR = 3600, DAY = 86400;
const MIN = 60000, H_MS = 3600000, D_MS = 86400000;

// Each step runs once, in order, inside a transaction. Steps only ever add things; never edit an old one.
const MIGRATIONS = [
  // 1: settings the app keeps for itself.
  `create table if not exists settings (key text primary key, value text not null)`,
  `create table spaces (id text primary key, kind text not null check (kind in ('main','demo')), ip_key text, created_at integer not null)`,
  `create table people (
    id text primary key, space text not null,
    kind text not null check (kind in ('worker','employer')),
    employer_type text, name text not null, lang text not null default 'hi',
    work_type text, work_other text, place text, phone text,
    pin_hash text, pin_changed_at integer, recovery_hash text, kept_by text, demo_role text,
    created_at integer not null, deleted_at integer)`,
  `create table devices (
    id text primary key, space text not null, person_id text not null,
    token_hash text not null unique, label text, created_at integer not null, last_seen_at integer, revoked_at integer)`,
  `create table payers (
    id text primary key, space text not null, worker_id text not null,
    name text not null, type text, phone text, place text, employer_id text,
    links_stopped_at integer, hire_again_at integer, created_at integer not null, updated_at integer not null)`,
  `create table records (
    id text primary key, space text not null, worker_id text not null, payer_id text not null,
    kind text not null check (kind in ('work','payment')),
    author text not null check (author in ('worker','employer')),
    crew_id text, week_start text, version integer not null, status text not null,
    date_from text not null, date_to text not null, unit text, qty real,
    earned integer not null default 0, paid integer not null default 0, conflict_version integer,
    created_at integer not null, updated_at integer not null)`,
  `create index records_worker on records (worker_id, date_from)`,
  `create index records_crew on records (crew_id, week_start)`,
  `create table record_versions (
    record_id text not null, version integer not null, space text not null, data text not null,
    removed integer not null default 0, author text not null, person_id text not null, device_id text,
    prev_hash text, hash text not null, client_time integer, created_at integer not null,
    primary key (record_id, version))`,
  `create table confirm_requests (
    id text primary key, space text not null, worker_id text not null, payer_id text not null,
    lang text not null, status text not null check (status in ('open','answered','cancelled','expired')),
    created_at integer not null, expires_at integer not null, answered_at integer)`,
  `create table confirm_items (request_id text not null, record_id text not null, version integer not null, primary key (request_id, record_id))`,
  `create table answers (
    id text primary key, space text not null, record_id text not null, version integer not null,
    request_id text, by_side text not null check (by_side in ('payer','worker')),
    answer text not null check (answer in ('yes','days_only','no')),
    reason text, note text, payer_name text, browser_hash text, ip_key text, signals text,
    created_at integer not null, undone_at integer)`,
  `create table cards (
    id text primary key, space text not null, worker_id text not null, token_hash text not null unique,
    settings text not null, created_at integer not null, revoked_at integer, views integer not null default 0)`,
  `create table crews (id text primary key, space text not null, owner_id text not null, name text not null, place text, created_at integer not null, archived_at integer)`,
  `create table crew_members (
    id text primary key, space text not null, crew_id text not null, person_id text not null,
    name text not null, work_type text, day_rate integer not null, phone text,
    hire_again integer not null default 0, joined_at integer not null, left_at integer)`,
  `create table attendance (
    space text not null, crew_id text not null, member_id text not null, day text not null,
    value real not null check (value in (0, 0.5, 1)), client_time integer not null, updated_at integer not null,
    primary key (member_id, day))`,
  `create table crew_payments (
    id text primary key, space text not null, crew_id text not null, member_id text not null,
    day text not null, amount integer not null, method text, kind text, note text,
    removed integer not null default 0, created_at integer not null, updated_at integer not null)`,
  `create table codes (
    id text primary key, space text not null, kind text not null check (kind in ('device','invite','claim')),
    person_id text, member_id text, code_hash text not null unique, expires_at integer not null, used_at integer, created_at integer not null)`,
  `create table restores (id text primary key, space text not null, person_id text not null, created_at integer not null, ready_at integer not null, stopped_at integer, done_at integer)`,
  `create table changes (seq integer primary key autoincrement, space text not null, person_id text not null, entity text not null, entity_id text not null, created_at integer not null)`,
  `create index changes_person on changes (person_id, seq)`,
  `create table ops (person_id text not null, op_id text not null, result text not null, created_at integer not null, primary key (person_id, op_id))`,
  `create table rate_limits (bucket text primary key, window_start integer not null, count integer not null)`,
  // Added after the spec's table list.
  `alter table records add column member_id text`,
  `alter table confirm_requests add column viewed_at integer`,
  `alter table confirm_requests add column undo_hash text`,
  `alter table confirm_requests add column undo_until integer`,
  `alter table devices add column browser_hash text`,
  `alter table people add column last_ip_key text`,
  `alter table codes add column short_hash text`,
  `create index payers_worker on payers (worker_id)`,
  `create index versions_space on record_versions (space)`,
  `create index answers_record on answers (record_id, version)`,
  `create index items_record on confirm_items (record_id)`,
  `create index members_crew on crew_members (crew_id)`,
  `create index members_person on crew_members (person_id)`,
  `create index attendance_crew on attendance (crew_id, day)`,
  `create index cpay_member on crew_payments (member_id, day)`,
  `create index people_recovery on people (recovery_hash)`,
  `create index devices_person on devices (person_id)`,
  `create index requests_worker on confirm_requests (worker_id, status)`,
  `create index cards_worker on cards (worker_id)`,
  `create index crews_owner on crews (owner_id)`,
  `create index spaces_kind on spaces (kind, created_at)`,
  // Day rates with the week they start from, so a new rate never changes weeks before it.
  `create table member_rates (member_id text not null, space text not null, from_day text not null, rate integer not null, primary key (member_id, from_day))`,
  `insert into member_rates (member_id, space, from_day, rate) select id, space, '2000-01-03', day_rate from crew_members`,
  `alter table crew_members add column ot_rate integer`,
  `alter table attendance add column ot real not null default 0`,
  // The right number a payer gives with "days, rate or payment is wrong".
  `alter table answers add column fix real`,
  `alter table answers add column hash text`,
  `alter table people add column recovery_changed_at integer`,
  `alter table confirm_requests add column hire_set integer`,
  // Sliding windows: the count of the window before this one.
  `alter table rate_limits add column prev integer not null default 0`,
];
const OLDEST_RATE = '2000-01-03';

const err = (status, code, message, extra) => new U.ApiError(status, code, message, extra);
const notFound = () => err(404, 'not_found', 'We could not find this.');
const signedOut = () => err(401, 'signed_out', 'This phone is signed out. Open your record again with your recovery code.');
const badLink = () => err(404, 'bad_link', 'This link does not work. Ask the person who sent it for a new one.');
const demoBlocked = () => err(403, 'demo_blocked', 'This is not available in the sample.');
function slowDown(wait) {
  const mins = Math.max(1, Math.ceil(wait / 60));
  return err(429, 'slow_down', `Too many tries. Please wait ${mins} minutes.`, { wait, minutes: mins });
}
const b = (v) => (v ? 1 : 0);

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.migrate();
      this.boot();
    });
  }

  migrate() {
    this.sql.exec('create table if not exists meta (key text primary key, value text not null)');
    const row = this.sql.exec(`select value from meta where key = 'schema'`).toArray()[0];
    let version = row ? Number(row.value) : 0;
    while (version < MIGRATIONS.length) {
      const next = version + 1;
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(MIGRATIONS[version]);
        this.sql.exec(`insert into meta (key, value) values ('schema', ?) on conflict (key) do update set value = excluded.value`, String(next));
      });
      version = next;
    }
    this.schema = version;
  }

  // Secrets the app makes for itself on first run. Never returned by the API.
  boot() {
    const get = (k) => (this.row('select value from settings where key = ?', k) || {}).value;
    if (!get('link_key')) this.run('insert into settings (key, value) values (?, ?)', 'link_key', T.newLinkKey());
    if (!get('ip_salt')) this.run('insert into settings (key, value) values (?, ?)', 'ip_salt', U.randomToken(32));
    this.linkKey = get('link_key');
    this.ipSalt = get('ip_salt');
    if (!this.row(`select id from spaces where id = 'main'`)) this.run(`insert into spaces (id, kind, created_at) values ('main', 'main', ?)`, Date.now());
  }

  // ---------- SQL helpers ----------
  args(a) { return a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)); }
  rows(q, ...a) { return this.sql.exec(q, ...this.args(a)).toArray(); }
  row(q, ...a) { return this.sql.exec(q, ...this.args(a)).toArray()[0] || null; }
  run(q, ...a) { this.sql.exec(q, ...this.args(a)); }
  tx(fn) { return this.ctx.storage.transactionSync(fn); }

  health() {
    return { schema: this.schema, bytes: this.sql.databaseSize };
  }

  // ---------- entry point ----------
  async api(name, req) {
    const h = HANDLERS[name];
    if (!h) return { status: 404, error: { code: 'not_found', message: 'We could not find this.' } };
    const c = {
      body: req.body && typeof req.body === 'object' ? req.body : {},
      token: typeof req.token === 'string' ? req.token : null,
      ip: String(req.ip || ''), ua: String(req.ua || ''), origin: String(req.origin || ''),
      query: req.query || {}, now: Date.now(),
    };
    c.ipKey = U.hmacHex(this.ipSalt, c.ip).slice(0, 16);
    try {
      const out = await h.call(this, c);
      if (Math.random() < 0.02) { try { this.cleanup(); } catch (e) { console.error('cleanup', e && e.message); } }
      return { status: 200, body: out };
    } catch (e) {
      if (e instanceof U.ApiError) return { status: e.status, error: { code: e.code, message: e.message, ...e.extra } };
      console.error('store error', name, e && (e.stack || e.message));
      return { status: 500, error: { code: 'server', message: 'Something went wrong on our side. Please try again.' } };
    }
  }

  // ---------- limits ----------
  // Sliding windows: the count in this window plus the share of the last window that still overlaps.
  // So 5 tries just before the hour and 5 just after count as 10. limit() counts and refuses; over()
  // only looks; hit() only counts.
  windowStart(sec, now) { return Math.floor(now / (sec * 1000)) * sec * 1000; }
  over(bucket, max, sec) {
    const now = Date.now();
    const win = sec * 1000;
    const ws = this.windowStart(sec, now);
    const r = this.row('select window_start, count, prev from rate_limits where bucket = ?', bucket + '|' + sec);
    if (!r) return 0;
    const cur = r.window_start === ws ? r.count : 0;
    const prev = r.window_start === ws ? r.prev : (r.window_start === ws - win ? r.count : 0);
    const left = 1 - (now - ws) / win;
    if (cur + prev * left < max) return 0;
    // Wait until enough of the last window has slid out, or this window ends.
    if (cur < max && prev > 0) {
      const need = (cur + prev * left - max) / prev + 0.001;
      return Math.max(1, Math.ceil((need * win) / 1000));
    }
    return Math.max(1, Math.ceil((ws + win - now) / 1000));
  }
  hit(bucket, sec, n = 1) {
    const now = Date.now();
    const win = sec * 1000;
    const ws = this.windowStart(sec, now);
    this.run(`insert into rate_limits (bucket, window_start, count, prev) values (?, ?, ?, 0)
      on conflict (bucket) do update set
        prev = case when window_start = excluded.window_start then prev when window_start = excluded.window_start - ? then count else 0 end,
        count = case when window_start = excluded.window_start then count + excluded.count else excluded.count end,
        window_start = excluded.window_start`, bucket + '|' + sec, ws, n, win);
  }
  limit(bucket, max, sec, n = 1) {
    const wait = this.over(bucket, max - n + 1, sec);
    if (wait) throw slowDown(wait);
    this.hit(bucket, sec, n);
  }
  // Writes in a demo space are capped per space and per network.
  demoWrite(a, ipKey, n = 1) {
    if (a.me.space === 'main') return;
    this.limit('demow|' + a.me.space, 500, DAY, n);
    if (ipKey) this.limit('demowip|' + ipKey, 1500, DAY, n);
  }

  // ---------- identity ----------
  auth(c, opts = {}) {
    if (!c.token || c.token.length > 100) throw signedOut();
    const d = this.row('select * from devices where token_hash = ?', U.sha256hex(c.token));
    if (!d || d.revoked_at) throw signedOut();
    const me = this.row('select * from people where id = ? and deleted_at is null', d.person_id);
    if (!me) throw signedOut();
    if (!d.last_seen_at || c.now - d.last_seen_at > D_MS) this.run('update devices set last_seen_at = ? where id = ?', c.now, d.id);
    if (opts.kind && me.kind !== opts.kind) throw err(403, 'wrong_kind', 'This is for a different kind of account.');
    if (opts.noDemo && me.space !== 'main') throw demoBlocked();
    return { me, device: d };
  }

  hasher() {
    const ns = this.env.HASHER;
    return ns.get(ns.idFromName('h' + Math.floor(Math.random() * 4)));
  }
  async hashPin(pin) {
    const r = await this.hasher().fetch('https://hasher/', { method: 'POST', body: JSON.stringify({ op: 'hash', password: pin }) });
    const j = await r.json();
    if (!j.hash) throw new Error('hasher failed');
    return j.hash;
  }
  // Checks a PIN on the server: 5 wrong an hour and 20 a day per person, then only slow restore works.
  async checkPin(person, pin) {
    const wait = this.over('pinbad|' + person.id, 5, HOUR) || this.over('pinbadd|' + person.id, 20, DAY);
    if (wait) throw slowDown(wait);
    if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) {
      throw err(400, 'wrong_pin', 'That PIN is not right.', { field: 'pin' });
    }
    const r = await this.hasher().fetch('https://hasher/', { method: 'POST', body: JSON.stringify({ op: 'verify', password: pin, hash: person.pin_hash || '' }) });
    const j = await r.json();
    if (!j.ok) {
      this.hit('pinbad|' + person.id, HOUR);
      this.hit('pinbadd|' + person.id, DAY);
      throw err(400, 'wrong_pin', 'That PIN is not right.', { field: 'pin' });
    }
  }

  newDevice(person, ua, now) {
    const token = U.randomToken(32);
    const id = U.randomId('d');
    this.run('insert into devices (id, space, person_id, token_hash, label, created_at, last_seen_at) values (?, ?, ?, ?, ?, ?, ?)',
      id, person.space, person.id, U.sha256hex(token), U.deviceLabel(ua), now, now);
    return { token, deviceId: id };
  }

  personOut(p) {
    return {
      id: p.id, kind: p.kind, name: p.name, lang: p.lang, workType: p.work_type, workOther: p.work_other || '',
      employerType: p.employer_type, place: p.place || '', phone: p.phone || '', pinChangedAt: p.pin_changed_at, recoveryChangedAt: p.recovery_changed_at || null,
      demoRole: p.demo_role || null, demo: p.space !== 'main', createdAt: p.created_at,
    };
  }

  touch(personIds, entity, id, space) {
    const now = Date.now();
    const seen = new Set();
    for (const pid of personIds) {
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      this.run('insert into changes (space, person_id, entity, entity_id, created_at) values (?, ?, ?, ?, ?)', space, pid, entity, id, now);
    }
  }

  ensureOwnerTouch(rec) {
    const ids = [rec.worker_id];
    if (rec.crew_id) {
      const crew = this.row('select owner_id from crews where id = ?', rec.crew_id);
      if (crew) ids.push(crew.owner_id);
    }
    return ids;
  }

  // ---------- records ----------
  addVersion(rec, { data, removed = false, author, personId, deviceId, clientTime }, now) {
    const prev = rec.version ? this.row('select hash from record_versions where record_id = ? and version = ?', rec.id, rec.version) : null;
    const version = (rec.version || 0) + 1;
    const json = C.canon(data);
    const prevHash = prev ? prev.hash : '';
    // The hash covers who wrote it and when, as well as what it says.
    const hash = U.sha256hex('v2|' + prevHash + '|' + version + '|' + (removed ? 1 : 0) + '|' + author + '|' + personId + '|' + now + '|' + json);
    this.run(`insert into record_versions (record_id, version, space, data, removed, author, person_id, device_id, prev_hash, hash, client_time, created_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, rec.id, version, rec.space, json, b(removed), author, personId, deviceId || null, prevHash || null, hash, clientTime || null, now);
    const isWork = rec.kind === 'work';
    this.run(`update records set version = ?, date_from = ?, date_to = ?, unit = ?, qty = ?, earned = ?, paid = ?, payer_id = ?, updated_at = ? where id = ?`,
      version, data.date_from, data.date_to, isWork ? data.unit : null, isWork ? data.qty : null,
      isWork ? data.earned : 0, isWork ? data.paid : data.amount, rec.author === 'worker' ? data.payer_id : rec.payer_id, now, rec.id);
    rec.version = version;
    return { version, hash };
  }

  // An answer is chained to the version it answers, so a changed answer no longer matches its record.
  answerHash(rec, side, answer, reason, note, payerName, fix, now) {
    const v = this.row('select hash from record_versions where record_id = ? and version = ?', rec.id, rec.version);
    return U.sha256hex('a1|' + (v ? v.hash : '') + '|' + side + '|' + answer + '|' + (reason || '') + '|' + (fix ?? '') + '|' + (note || '') + '|' + (payerName || '') + '|' + now);
  }

  refreshStatus(recordId) {
    const r = this.row('select * from records where id = ?', recordId);
    if (!r) return null;
    const v = this.row('select removed from record_versions where record_id = ? and version = ?', r.id, r.version);
    const ans = this.row(`select answer from answers where record_id = ? and version = ? and by_side = ? and undone_at is null order by created_at desc limit 1`,
      r.id, r.version, r.author === 'worker' ? 'payer' : 'worker');
    const open = r.author === 'worker' && this.row(`select 1 as x from confirm_items ci join confirm_requests cr on cr.id = ci.request_id
      where ci.record_id = ? and ci.version = ? and cr.status = 'open' and cr.expires_at > ?`, r.id, r.version, Date.now());
    const status = C.statusFrom({ removed: v && v.removed, author: r.author, answer: ans && ans.answer, open: !!open });
    if (status !== r.status) this.run('update records set status = ? where id = ?', status, r.id);
    return status;
  }

  recordOut(r, viewer) {
    const versions = this.rows('select version, data, removed, author, person_id, device_id, hash, client_time, created_at from record_versions where record_id = ? order by version', r.id);
    const names = {};
    const nameOf = (pid) => {
      if (!(pid in names)) { const p = this.row('select name from people where id = ?', pid); names[pid] = p ? p.name : ''; }
      return names[pid];
    };
    const answers = this.rows(`select version, by_side, answer, reason, note, payer_name, created_at, request_id, fix, signals from answers
      where record_id = ? and undone_at is null order by created_at`, r.id);
    const asks = this.rows(`select ci.request_id, ci.version, cr.status, cr.created_at, cr.expires_at from confirm_items ci
      join confirm_requests cr on cr.id = ci.request_id where ci.record_id = ? order by cr.created_at`, r.id);
    const curAsks = asks.filter((a) => a.version === r.version);
    const open = curAsks.find((a) => a.status === 'open' && a.expires_at > Date.now());
    const cur = versions[versions.length - 1];
    const out = {
      id: r.id, kind: r.kind, author: r.author, payerId: r.payer_id, crewId: r.crew_id, weekStart: r.week_start,
      memberId: r.member_id, version: r.version, status: r.status, conflictVersion: r.conflict_version,
      data: cur ? JSON.parse(cur.data) : {}, removed: !!(cur && cur.removed), createdAt: r.created_at, updatedAt: r.updated_at,
      versions: versions.map((v) => ({
        v: v.version, data: JSON.parse(v.data), removed: !!v.removed, author: v.author,
        mine: !!(viewer.device && v.device_id === viewer.device.id), byMe: v.person_id === viewer.me.id,
        byName: v.person_id === viewer.me.id ? '' : nameOf(v.person_id), code: C.recordCode(v.hash), at: v.created_at,
      })),
      answers: answers.map((a) => ({
        v: a.version, side: a.by_side, answer: a.answer, reason: a.reason, note: a.note || '', payerName: a.payer_name || '', at: a.created_at,
        fix: a.fix === null || a.fix === undefined ? null : a.fix, flagged: answerFlagged(a),
      })),
      asks: curAsks.length,
      lastAskAt: curAsks.length ? curAsks[curAsks.length - 1].created_at : null,
      ask: open ? { requestId: open.request_id, at: open.created_at, url: this.origin + '/c#' + T.signToken(this.linkKey, 'c', open.request_id) } : null,
    };
    // A payer answer that looks like the worker's own (same network as the worker's phone): the card counts it as added by the worker.
    out.flagged = answers.some((a) => a.version === r.version && a.by_side === 'payer' && a.answer !== 'no' && answerFlagged(a));
    if (r.worker_id !== viewer.me.id) {
      const w = this.row('select name, kept_by from people where id = ?', r.worker_id);
      out.workerName = w ? w.name : '';
    }
    return out;
  }

  payerOut(p) {
    return {
      id: p.id, name: p.name, type: p.type || '', phone: p.phone || '', place: p.place || '', isEmployer: !!p.employer_id,
      linksStopped: !!p.links_stopped_at, hireAgain: !!p.hire_again_at, createdAt: p.created_at, updatedAt: p.updated_at,
    };
  }
  crewOut(c) { return { id: c.id, name: c.name, place: c.place || '', createdAt: c.created_at, archived: !!c.archived_at }; }
  memberRates(memberId) {
    return this.rows('select from_day, rate from member_rates where member_id = ? order by from_day', memberId).map((r) => ({ from: r.from_day, rate: r.rate }));
  }
  memberOut(m) {
    const p = this.row('select kept_by, pin_hash from people where id = ?', m.person_id);
    const rates = this.memberRates(m.id);
    return {
      id: m.id, crewId: m.crew_id, name: m.name, workType: m.work_type || 'helper', phone: m.phone || '',
      dayRate: C.rateOn(rates, C.weekStart(C.todayIndia()), m.day_rate), rates, otRate: m.ot_rate || 0,
      hireAgain: !!m.hire_again, hasApp: !!(p && !p.kept_by), joinedAt: m.joined_at, left: !!m.left_at,
    };
  }
  attOut(a) { return { id: a.member_id + '|' + a.day, crewId: a.crew_id, memberId: a.member_id, day: a.day, value: a.value, ot: a.ot || 0, t: a.client_time }; }
  cpayOut(p) {
    return { id: p.id, crewId: p.crew_id, memberId: p.member_id, day: p.day, amount: p.amount, method: p.method || 'cash', kind: p.kind || 'payment', note: p.note || '', removed: !!p.removed, updatedAt: p.updated_at };
  }
  cardOut(card) {
    if (!card) return { active: false };
    return { active: true, settings: JSON.parse(card.settings), url: this.origin + '/card#' + T.signToken(this.linkKey, 'k', card.id), createdAt: card.created_at, views: card.views };
  }

  // ---------- sync pull ----------
  // A full pull comes in pages, so a phone on a slow network gets each part in time. fullAfter is where the
  // last page stopped ("<part>:<id>"); the cursor of the first page is kept by the phone until the last page.
  pull(a, cursor, fullAfter) {
    const me = a.me;
    const out = { people: [], payers: [], records: [], crews: [], members: [], attendance: [], crewPayments: [], removed: [], card: undefined };
    const minSeq = (this.row('select min(seq) as m from changes') || {}).m || 0;
    const full = !cursor || cursor < minSeq - 1 || !!fullAfter;
    let list, next, more = false;
    if (full) {
      next = (this.row('select max(seq) as m from changes') || {}).m || 0;
      const PAGE = 250;
      const crewIds = me.kind === 'employer' ? this.rows('select id from crews where owner_id = ?', me.id).map((c) => c.id) : [];
      const inCrews = crewIds.length ? `(${crewIds.map(() => '?').join(',')})` : `('')`;
      const parts = me.kind === 'worker'
        ? [['payers', 'select * from payers where worker_id = ? and id > ? order by id limit ?', [me.id], (r) => this.payerOut(r), 'id'],
          ['records', 'select * from records where worker_id = ? and id > ? order by id limit ?', [me.id], (r) => this.recordOut(r, a), 'id']]
        : [['crews', 'select * from crews where owner_id = ? and id > ? order by id limit ?', [me.id], (r) => this.crewOut(r), 'id'],
          ['members', `select * from crew_members where crew_id in ${inCrews} and id > ? order by id limit ?`, crewIds, (r) => this.memberOut(r), 'id'],
          ['attendance', `select *, member_id || '|' || day as k from attendance where crew_id in ${inCrews} and member_id || '|' || day > ? order by k limit ?`, crewIds, (r) => this.attOut(r), 'k'],
          ['crewPayments', `select * from crew_payments where crew_id in ${inCrews} and id > ? order by id limit ?`, crewIds, (r) => this.cpayOut(r), 'id'],
          ['records', `select * from records where crew_id in ${inCrews} and id > ? order by id limit ?`, crewIds, (r) => this.recordOut(r, a), 'id']];
      let startPart = 0, after = '';
      if (typeof fullAfter === 'string' && fullAfter.includes(':')) {
        const i = fullAfter.indexOf(':');
        startPart = Math.max(0, parts.findIndex((p) => p[0] === fullAfter.slice(0, i)));
        after = fullAfter.slice(i + 1);
      } else {
        out.people.push(this.personOut(me));
        if (me.kind === 'worker') out.card = this.cardOut(this.row('select * from cards where worker_id = ? and revoked_at is null', me.id));
      }
      let budget = PAGE;
      let stop = null;
      for (let pi = startPart; pi < parts.length; pi++) {
        const [name, q, args, map, key] = parts[pi];
        const rows = this.rows(q, ...args, pi === startPart ? after : '', budget + 1);
        const take = rows.slice(0, budget);
        for (const r of take) out[name].push(map(r));
        budget -= take.length;
        if (rows.length > take.length || (budget <= 0 && pi < parts.length - 1)) {
          stop = rows.length > take.length ? name + ':' + take[take.length - 1][key] : parts[pi + 1][0] + ':';
          break;
        }
      }
      if (stop) { out.fullPart = true; return { changes: out, cursor: next, more: true, fullNext: stop }; }
      out.full = true;
      return { changes: out, cursor: next, more };
    }
    list = this.rows('select seq, entity, entity_id from changes where person_id = ? and seq > ? order by seq limit 1000', me.id, cursor);
    more = list.length === 1000;
    next = list.length ? list[list.length - 1].seq : cursor;
    const seen = new Set();
    for (const ch of list) {
      const k = ch.entity + ':' + ch.entity_id;
      if (seen.has(k)) continue;
      seen.add(k);
      this.pullOne(a, ch.entity, ch.entity_id, out);
    }
    return { changes: out, cursor: next, more };
  }

  ownsCrew(crewId, personId) {
    const c = crewId && this.row('select owner_id from crews where id = ?', crewId);
    return !!(c && c.owner_id === personId);
  }

  pullOne(a, entity, id, out) {
    const me = a.me;
    const gone = () => out.removed.push({ entity, id });
    if (entity === 'person') { if (id === me.id) out.people.push(this.personOut(me)); return; }
    if (entity === 'payer') {
      const p = this.row('select * from payers where id = ?', id);
      if (p && p.worker_id === me.id) out.payers.push(this.payerOut(p)); else gone();
      return;
    }
    if (entity === 'record') {
      const r = this.row('select * from records where id = ?', id);
      if (r && (r.worker_id === me.id || this.ownsCrew(r.crew_id, me.id))) out.records.push(this.recordOut(r, a)); else gone();
      return;
    }
    if (entity === 'crew') {
      const c = this.row('select * from crews where id = ?', id);
      if (c && c.owner_id === me.id) out.crews.push(this.crewOut(c)); else gone();
      return;
    }
    if (entity === 'member') {
      const m = this.row('select * from crew_members where id = ?', id);
      if (m && this.ownsCrew(m.crew_id, me.id)) out.members.push(this.memberOut(m)); else gone();
      return;
    }
    if (entity === 'att') {
      const [mid, day] = id.split('|');
      const at = this.row('select * from attendance where member_id = ? and day = ?', mid, day);
      if (at && this.ownsCrew(at.crew_id, me.id)) out.attendance.push(this.attOut(at)); else gone();
      return;
    }
    if (entity === 'cpay') {
      const p = this.row('select * from crew_payments where id = ?', id);
      if (p && this.ownsCrew(p.crew_id, me.id)) out.crewPayments.push(this.cpayOut(p)); else gone();
      return;
    }
    if (entity === 'card') out.card = this.cardOut(this.row('select * from cards where worker_id = ? and revoked_at is null', me.id));
  }

  // ---------- ops (offline changes sent by the phone) ----------
  applyOp(a, op, ipKey) {
    const opId = typeof op.opId === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(op.opId) ? op.opId : null;
    if (!opId) return { opId: null, ok: false, error: { code: 'invalid', message: 'Bad change.' } };
    const done = this.row('select result from ops where person_id = ? and op_id = ?', a.me.id, opId);
    if (done) return JSON.parse(done.result);
    const fn = OPS[op.type];
    if (!fn) return { opId, ok: false, error: { code: 'invalid', message: 'Unknown change.' } };
    try {
      this.demoWrite(a, ipKey);
      const res = this.tx(() => {
        const r = fn.call(this, a, op.data && typeof op.data === 'object' ? op.data : {}, op);
        const result = { opId, ok: true, ...(r || {}) };
        this.run('insert into ops (person_id, op_id, result, created_at) values (?, ?, ?, ?)', a.me.id, opId, JSON.stringify(result), Date.now());
        return result;
      });
      return res;
    } catch (e) {
      if (e instanceof U.ApiError) {
        const result = { opId, ok: false, error: { code: e.code, message: e.message, ...e.extra } };
        // A refusal is final, so a retry gets the same answer. A rate limit is not stored: it can pass later,
        // and the phone keeps the change to send again.
        if (e.status === 429) result.error.retry = true;
        if (e.status !== 429) this.run('insert into ops (person_id, op_id, result, created_at) values (?, ?, ?, ?) on conflict do nothing', a.me.id, opId, JSON.stringify(result), Date.now());
        return result;
      }
      throw e;
    }
  }

  ensurePayerFor(workerId, employer, space) {
    let p = this.row('select * from payers where worker_id = ? and employer_id = ?', workerId, employer.id);
    if (p) return p;
    const now = Date.now();
    const id = U.randomId('p');
    this.run(`insert into payers (id, space, worker_id, name, type, employer_id, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)`,
      id, space, workerId, employer.name, employer.employer_type || 'contractor', employer.id, now, now);
    this.touch([workerId], 'payer', id, space);
    return this.row('select * from payers where id = ?', id);
  }

  checkData(kind, data, todayOverride) {
    const d = { ...data };
    for (const [f, max] of [['work_other', 40], ['place', 60], ['note', 500]]) if (d[f] !== undefined) d[f] = U.text(d[f], f, { max, lines: f === 'note' });
    const res = C.checkRecord(kind, d, todayOverride || C.todayIndia());
    if (!res.ok) throw err(400, 'invalid', 'Please check ' + res.field + '.', { field: res.field, reason: res.reason });
    return res.data;
  }

  // Moves everything a contractor kept for a no-phone person to the worker's own account.
  linkMember(member, worker) {
    const now = Date.now();
    const crew = this.row('select * from crews where id = ?', member.crew_id);
    const employer = this.row('select * from people where id = ?', crew.owner_id);
    const current = this.row('select * from people where id = ?', member.person_id);
    if (current && current.id === worker.id) return 0;
    if (current && !current.kept_by) throw err(409, 'already_linked', 'This person is already linked to an account.');
    const payer = this.ensurePayerFor(worker.id, employer, worker.space);
    let moved = 0;
    if (current) {
      const recs = this.rows('select id from records where worker_id = ?', current.id);
      for (const r of recs) {
        this.run('update records set worker_id = ?, payer_id = ? where id = ?', worker.id, payer.id, r.id);
        this.touch([worker.id, employer.id], 'record', r.id, worker.space);
        moved++;
      }
      if (member.hire_again) this.run('update payers set hire_again_at = coalesce(hire_again_at, ?) where id = ?', now, payer.id);
      this.run('delete from payers where worker_id = ?', current.id);
      this.run('delete from people where id = ?', current.id);
    }
    this.run('update crew_members set person_id = ? where id = ?', worker.id, member.id);
    this.touch([employer.id], 'member', member.id, worker.space);
    return moved;
  }

  // ---------- tokens on public pages ----------
  // A real link always opens. Only wrong links count, so one person trying bad links on a shared mobile
  // network does not block good links for everyone else on it.
  readTok(c, prefix, token) {
    const id = T.readToken(this.linkKey, prefix, typeof token === 'string' ? token.trim() : '');
    if (id) return id;
    const wait = this.over('badtok|' + c.ipKey, 20, HOUR);
    if (wait) throw slowDown(wait);
    this.hit('badtok|' + c.ipKey, HOUR);
    throw badLink();
  }
  badTok(c) { this.hit('badtok|' + c.ipKey, HOUR); return badLink(); }

  publicData(kind, d) {
    if (kind === 'payment') return { date_from: d.date_from, amount: d.amount, method: d.method, pay_kind: d.pay_kind };
    const out = { work_type: d.work_type, work_other: d.work_other || '', date_from: d.date_from, date_to: d.date_to, unit: d.unit, qty: d.qty, rate: d.rate, earned: d.earned, paid: d.paid, method: d.method, place: d.place || '' };
    if (d.leave) out.leave = d.leave;
    if (d.ot_hours) { out.ot_hours = d.ot_hours; out.ot_rate = d.ot_rate; }
    return out;
  }

  // ---------- cleanup, after the response on 1 request in 50 ----------
  cleanup() {
    const now = Date.now();
    const exp = this.rows(`select id from confirm_requests where status = 'open' and expires_at < ? limit 50`, now);
    for (const r of exp) {
      this.tx(() => {
        this.run(`update confirm_requests set status = 'expired' where id = ?`, r.id);
        for (const it of this.rows('select record_id from confirm_items where request_id = ?', r.id)) {
          const rec = this.row('select * from records where id = ?', it.record_id);
          if (!rec) continue;
          this.refreshStatus(rec.id);
          this.touch(this.ensureOwnerTouch(rec), 'record', rec.id, rec.space);
        }
      });
    }
    for (const s of this.rows(`select id from spaces where kind = 'demo' and created_at < ? limit 10`, now - D_MS)) this.deleteSpace(s.id);
    this.run('delete from ops where created_at < ?', now - 30 * D_MS);
    this.run('delete from rate_limits where window_start < ?', now - 2 * D_MS);
    this.run('delete from changes where created_at < ?', now - 90 * D_MS);
    this.run('delete from codes where expires_at < ?', now - 30 * D_MS);
  }

  deleteSpace(space) {
    if (space === 'main') return;
    this.tx(() => {
      this.run('delete from confirm_items where request_id in (select id from confirm_requests where space = ?)', space);
      this.run('delete from ops where person_id in (select id from people where space = ?)', space);
      for (const t of ['people', 'devices', 'payers', 'records', 'record_versions', 'confirm_requests', 'answers', 'cards', 'crews', 'crew_members', 'member_rates', 'attendance', 'crew_payments', 'codes', 'restores', 'changes']) {
        this.run(`delete from ${t} where space = ?`, space);
      }
      this.run('delete from spaces where id = ?', space);
    });
  }
}

// ---------- ops ----------
function needSide(a, kind) {
  if (a.me.kind !== kind) throw err(403, 'wrong_kind', 'This is for a different kind of account.');
}
function cleanId(id, prefix) {
  if (typeof id !== 'string' || !C.ID_RE.test(id) || id[0] !== prefix) throw err(400, 'invalid', 'Bad id.', { field: 'id' });
  return id;
}

function answerFlagged(a) { return !!(a && a.by_side === 'payer' && String(a.signals || '').split(',').includes('same_network')); }
function tooMany(what, message) { return err(400, 'too_many', message, { what }); }

const OPS = {
  // The language the person picked in the app, so a restore or a new phone opens in it.
  'person.lang'(a, d) {
    const lang = U.oneOf(d.lang, 'lang', U.LANGS);
    if (lang !== a.me.lang) {
      this.run('update people set lang = ? where id = ?', lang, a.me.id);
      this.touch([a.me.id], 'person', a.me.id, a.me.space);
    }
    return { lang };
  },

  'payer.save'(a, d) {
    needSide(a, 'worker');
    const id = cleanId(d.id, 'p');
    const name = U.text(d.name, 'name', { min: 1, max: 60 });
    const type = U.oneOf(d.type, 'type', C.PAYER_TYPES, 'other');
    const phone = U.phone(d.phone);
    const place = U.text(d.place, 'place', { max: 60 });
    const now = Date.now();
    const ex = this.row('select * from payers where id = ?', id);
    if (ex && ex.worker_id !== a.me.id) throw err(409, 'id_taken', 'Try again.');
    if (ex) this.run('update payers set name = ?, type = ?, phone = ?, place = ?, updated_at = ? where id = ?', name, type, phone, place, now, id);
    else {
      const n = this.row('select count(*) as n from payers where worker_id = ?', a.me.id).n;
      if (n >= 500) throw tooMany('payers', 'You have too many payers.');
      this.run('insert into payers (id, space, worker_id, name, type, phone, place, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, a.me.space, a.me.id, name, type, phone, place, now, now);
    }
    this.touch([a.me.id], 'payer', id, a.me.space);
    return { id };
  },

  'record.create'(a, d, op) {
    needSide(a, 'worker');
    const id = cleanId(d.id, 'r');
    const kind = U.oneOf(d.kind, 'kind', ['work', 'payment']);
    const data = this.checkData(kind, d.data || {});
    const payer = this.row('select id from payers where id = ? and worker_id = ?', data.payer_id, a.me.id);
    if (!payer) throw err(400, 'invalid', 'Pick who the work was for.', { field: 'payer_id' });
    if (this.row('select id from records where id = ?', id)) throw err(409, 'id_taken', 'Try again.');
    this.limit('rec|' + a.me.id, 300, DAY);
    this.limit('ver|' + a.me.id, 2000, DAY);
    const now = Date.now();
    this.run(`insert into records (id, space, worker_id, payer_id, kind, author, version, status, date_from, date_to, created_at, updated_at)
      values (?, ?, ?, ?, ?, 'worker', 0, 'self', ?, ?, ?, ?)`, id, a.me.space, a.me.id, data.payer_id, kind, data.date_from, data.date_to, now, now);
    const rec = { id, space: a.me.space, kind, author: 'worker', payer_id: data.payer_id, version: 0 };
    const v = this.addVersion(rec, { data, author: 'worker', personId: a.me.id, deviceId: a.device.id, clientTime: op.at }, now);
    this.touch([a.me.id], 'record', id, a.me.space);
    return { id, version: v.version };
  },

  'record.edit'(a, d, op) {
    const rec = this.row('select * from records where id = ?', d.id);
    if (!rec || (rec.worker_id !== a.me.id && !this.ownsCrew(rec.crew_id, a.me.id))) throw notFound();
    const plan = C.editPlan({ recordAuthor: rec.author, side: a.me.kind === 'worker' ? 'worker' : 'employer', current: rec.version, baseVersion: d.baseVersion });
    if (plan.error === 'not_yours') throw err(403, 'not_yours', 'Only the person who added this can change it.');
    if (plan.error) throw err(400, 'invalid', 'Bad version.');
    const data = this.checkData(rec.kind, d.data || {});
    if (rec.author === 'worker' && !this.row('select id from payers where id = ? and worker_id = ?', data.payer_id, a.me.id)) throw err(400, 'invalid', 'Pick who the work was for.', { field: 'payer_id' });
    const cur = this.row('select data, removed from record_versions where record_id = ? and version = ?', rec.id, rec.version);
    if (!plan.conflict && cur && !cur.removed && cur.data === C.canon(data)) return { id: rec.id, version: rec.version, same: true };
    this.limit('ver|' + a.me.id, 2000, DAY);
    const now = Date.now();
    this.addVersion(rec, { data, author: rec.author, personId: a.me.id, deviceId: a.device.id, clientTime: op.at }, now);
    this.run('update records set conflict_version = ? where id = ?', plan.conflict, rec.id);
    this.refreshStatus(rec.id);
    this.touch(this.ensureOwnerTouch(rec), 'record', rec.id, rec.space);
    return { id: rec.id, version: rec.version, conflict: plan.conflict };
  },

  'record.remove'(a, d, op) { return removeOrRestore.call(this, a, d, op, true); },
  'record.restore'(a, d, op) { return removeOrRestore.call(this, a, d, op, false); },

  // Only the side that wrote the record picks which version to keep.
  'record.resolve'(a, d, op) {
    const rec = this.row('select * from records where id = ?', d.id);
    if (!rec || (rec.worker_id !== a.me.id && !this.ownsCrew(rec.crew_id, a.me.id))) throw notFound();
    const side = a.me.kind === 'worker' ? 'worker' : 'employer';
    if (rec.author !== side || (side === 'worker' && rec.worker_id !== a.me.id)) throw err(403, 'not_yours', 'Only the person who added this can change it.');
    if (!rec.conflict_version) return { id: rec.id, version: rec.version, same: true };
    const keep = U.int(d.keep, 'keep', 1, rec.version);
    const v = this.row('select data, removed from record_versions where record_id = ? and version = ?', rec.id, keep);
    if (!v) throw notFound();
    const now = Date.now();
    this.limit('ver|' + a.me.id, 2000, DAY);
    this.addVersion(rec, { data: JSON.parse(v.data), removed: !!v.removed, author: rec.author, personId: a.me.id, deviceId: a.device.id, clientTime: op.at }, now);
    this.run('update records set conflict_version = null where id = ?', rec.id);
    this.refreshStatus(rec.id);
    this.touch(this.ensureOwnerTouch(rec), 'record', rec.id, rec.space);
    return { id: rec.id, version: rec.version };
  },

  // A worker answering a week a contractor shared from a crew sheet.
  'record.answer'(a, d) {
    needSide(a, 'worker');
    const rec = this.row('select * from records where id = ? and worker_id = ?', d.id, a.me.id);
    if (!rec) throw notFound();
    if (rec.author !== 'employer') throw err(403, 'not_yours', 'You added this yourself.');
    if (Number(d.version) !== rec.version) throw err(409, 'changed', 'This was changed. Look at it again.');
    const answer = U.oneOf(d.answer, 'answer', ['yes', 'no']);
    const reason = answer === 'no' ? U.oneOf(d.reason, 'reason', ['days', 'rate', 'payment', 'other'], 'other') : null;
    const note = U.text(d.note, 'note', { max: 300, lines: true });
    const now = Date.now();
    this.run('update answers set undone_at = ? where record_id = ? and version = ? and by_side = ? and undone_at is null', now, rec.id, rec.version, 'worker');
    this.run(`insert into answers (id, space, record_id, version, by_side, answer, reason, note, hash, created_at) values (?, ?, ?, ?, 'worker', ?, ?, ?, ?, ?)`,
      U.randomId('a'), rec.space, rec.id, rec.version, answer, reason, note, this.answerHash(rec, 'worker', answer, reason, note, '', null, now), now);
    const status = this.refreshStatus(rec.id);
    this.touch(this.ensureOwnerTouch(rec), 'record', rec.id, rec.space);
    return { id: rec.id, status };
  },

  'crew.save'(a, d) {
    needSide(a, 'employer');
    const id = cleanId(d.id, 'c');
    const name = U.text(d.name, 'name', { min: 1, max: 60 });
    const place = U.text(d.place, 'place', { max: 60 });
    const now = Date.now();
    const ex = this.row('select * from crews where id = ?', id);
    if (ex && ex.owner_id !== a.me.id) throw err(409, 'id_taken', 'Try again.');
    const archived = d.archived ? (ex && ex.archived_at) || now : null;
    if (ex) this.run('update crews set name = ?, place = ?, archived_at = ? where id = ?', name, place, archived, id);
    else {
      const n = this.row('select count(*) as n from crews where owner_id = ?', a.me.id).n;
      if (n >= 50) throw tooMany('crews', 'You have too many crew sheets.');
      this.run('insert into crews (id, space, owner_id, name, place, created_at, archived_at) values (?, ?, ?, ?, ?, ?, ?)', id, a.me.space, a.me.id, name, place, now, archived);
    }
    this.touch([a.me.id], 'crew', id, a.me.space);
    return { id };
  },

  'member.save'(a, d) {
    needSide(a, 'employer');
    const id = cleanId(d.id, 'm');
    const crew = this.row('select * from crews where id = ? and owner_id = ?', d.crewId, a.me.id);
    if (!crew) throw notFound();
    const name = U.text(d.name, 'name', { min: 1, max: 60 });
    const workType = U.oneOf(d.workType, 'workType', C.WORK_TYPES, 'helper');
    const dayRate = U.paise(d.dayRate, 'dayRate', C.MAX_RATE);
    const otRate = d.otRate ? U.paise(d.otRate, 'otRate', C.MAX_RATE, 100) : null;
    const phone = U.phone(d.phone);
    const hire = U.bool(d.hireAgain);
    const now = Date.now();
    const ex = this.row('select * from crew_members where id = ?', id);
    if (ex && ex.crew_id !== crew.id) throw err(409, 'id_taken', 'Try again.');
    const thisWeek = C.weekStart(C.todayIndia());
    let personId;
    if (ex) {
      personId = ex.person_id;
      // A new rate counts from the week picked (this week unless the phone says next week); older weeks keep theirs.
      let rates = this.memberRates(id);
      if (!rates.length) { this.run('insert into member_rates (member_id, space, from_day, rate) values (?, ?, ?, ?)', id, ex.space, OLDEST_RATE, ex.day_rate); rates = this.memberRates(id); }
      let from = U.ymd(d.rateFrom, 'rateFrom') || thisWeek;
      if (C.weekStart(from) !== from || from < C.addDays(thisWeek, -7) || from > C.addDays(thisWeek, 7)) from = thisWeek;
      if (C.rateOn(rates, from, ex.day_rate) !== dayRate) {
        this.run('delete from member_rates where member_id = ? and from_day >= ?', id, from);
        this.run('insert into member_rates (member_id, space, from_day, rate) values (?, ?, ?, ?)', id, ex.space, from, dayRate);
      }
      const current = C.rateOn(this.memberRates(id), thisWeek, dayRate);
      this.run('update crew_members set name = ?, work_type = ?, day_rate = ?, ot_rate = ?, phone = ?, hire_again = ?, left_at = ? where id = ?',
        name, workType, current, otRate, phone, b(hire), d.left ? (ex.left_at || now) : null, id);
      const kept = this.row('select * from people where id = ? and kept_by = ?', personId, a.me.id);
      if (kept) this.run('update people set name = ?, work_type = ? where id = ?', name, workType, personId);
    } else {
      const n = this.row('select count(*) as n from crew_members where crew_id = ?', crew.id).n;
      if (n >= 100) throw tooMany('members', 'This crew has too many people.');
      personId = U.randomId('u');
      this.run(`insert into people (id, space, kind, name, lang, work_type, kept_by, created_at) values (?, ?, 'worker', ?, ?, ?, ?, ?)`,
        personId, a.me.space, name, a.me.lang, workType, a.me.id, now);
      this.run(`insert into crew_members (id, space, crew_id, person_id, name, work_type, day_rate, ot_rate, phone, hire_again, joined_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, a.me.space, crew.id, personId, name, workType, dayRate, otRate, phone, b(hire), now);
      this.run('insert into member_rates (member_id, space, from_day, rate) values (?, ?, ?, ?)', id, a.me.space, OLDEST_RATE, dayRate);
    }
    // "Would hire again" on the person page counts on the worker's card, once per employer.
    if (!ex || !!ex.hire_again !== hire) {
      const payer = this.ensurePayerFor(personId, a.me, a.me.space);
      this.run('update payers set hire_again_at = ? where id = ?', hire ? (payer.hire_again_at || now) : null, payer.id);
      this.touch([personId], 'payer', payer.id, a.me.space);
    }
    this.touch([a.me.id], 'member', id, a.me.space);
    return { id };
  },

  'attendance.set'(a, d, op) {
    needSide(a, 'employer');
    const crew = this.row('select * from crews where id = ? and owner_id = ?', d.crewId, a.me.id);
    if (!crew) throw notFound();
    const cells = Array.isArray(d.cells) ? d.cells.slice(0, 400) : [];
    const at = Number.isFinite(op.at) ? Math.min(op.at, Date.now() + MIN) : Date.now();
    const now = Date.now();
    const today = C.todayIndia();
    const minDay = C.addDays(today, -400), maxDay = C.addDays(today, 1);
    const members = new Set(this.rows('select id from crew_members where crew_id = ?', crew.id).map((m) => m.id));
    // Each cell is counted towards the daily caps, so one account cannot fill the database.
    this.limit('cells|' + a.me.id, 3000, DAY, Math.max(1, cells.length));
    this.demoWrite(a, null, Math.max(0, cells.length - 1));
    let n = 0;
    // Cells the server did not take come back with the server's value, so the phone shows the same sheet.
    const rejected = [];
    const serverCell = (memberId, day, why) => {
      const cur = this.row('select value, ot, client_time from attendance where member_id = ? and day = ?', memberId, day);
      rejected.push({ memberId, day, why, value: cur ? cur.value : null, ot: cur ? cur.ot || 0 : 0, t: cur ? cur.client_time : null });
    };
    for (const cell of cells) {
      if (!cell || typeof cell !== 'object') continue;
      const day = typeof cell.day === 'string' && C.isYmd(cell.day) ? cell.day : null;
      if (!day) continue;
      if (!members.has(cell.memberId)) { rejected.push({ memberId: String(cell.memberId || '').slice(0, 20), day, why: 'gone', value: null, ot: 0, t: null }); continue; }
      if (day < minDay || day > maxDay) { serverCell(cell.memberId, day, 'range'); continue; }
      const ex = this.row('select client_time from attendance where member_id = ? and day = ?', cell.memberId, day);
      if (ex && !C.cellWins(ex.client_time, at)) { serverCell(cell.memberId, day, 'newer'); continue; }
      if (cell.value === null || cell.value === undefined || cell.value === '') {
        if (ex) this.run('delete from attendance where member_id = ? and day = ?', cell.memberId, day);
      } else {
        const v = Number(cell.value);
        if (![0, 0.5, 1].includes(v)) throw err(400, 'invalid', 'Bad attendance mark.');
        let ot = Number(cell.ot) || 0;
        if (ot < 0 || ot > 16 || Math.abs(ot * 2 - Math.round(ot * 2)) > 1e-9) throw err(400, 'invalid', 'Bad overtime hours.', { field: 'ot' });
        if (v === 0) ot = 0;
        this.run(`insert into attendance (space, crew_id, member_id, day, value, ot, client_time, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)
          on conflict (member_id, day) do update set value = excluded.value, ot = excluded.ot, client_time = excluded.client_time, updated_at = excluded.updated_at`,
          a.me.space, crew.id, cell.memberId, day, v, ot, at, now);
      }
      this.touch([a.me.id], 'att', cell.memberId + '|' + day, a.me.space);
      n++;
    }
    return { cells: n, rejected };
  },

  'crew_payment.save'(a, d) {
    needSide(a, 'employer');
    const id = cleanId(d.id, 'q');
    const crew = this.row('select * from crews where id = ? and owner_id = ?', d.crewId, a.me.id);
    if (!crew) throw notFound();
    const m = this.row('select id from crew_members where id = ? and crew_id = ?', d.memberId, crew.id);
    if (!m) throw notFound();
    const day = U.ymd(d.day, 'day');
    if (!day) throw U.badInput('day', 'date');
    const amount = U.paise(d.amount, 'amount', C.MAX_AMOUNT, 100);
    const method = U.oneOf(d.method, 'method', ['cash', 'upi'], 'cash');
    const kind = U.oneOf(d.kind, 'kind', ['advance', 'payment'], 'payment');
    const note = U.text(d.note, 'note', { max: 300 });
    const now = Date.now();
    const ex = this.row('select * from crew_payments where id = ?', id);
    if (ex && ex.crew_id !== crew.id) throw err(409, 'id_taken', 'Try again.');
    if (ex) this.run('update crew_payments set member_id = ?, day = ?, amount = ?, method = ?, kind = ?, note = ?, removed = ?, updated_at = ? where id = ?', m.id, day, amount, method, kind, note, b(d.removed), now, id);
    else this.run('insert into crew_payments (id, space, crew_id, member_id, day, amount, method, kind, note, removed, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, a.me.space, crew.id, m.id, day, amount, method, kind, note, b(d.removed), now, now);
    this.touch([a.me.id], 'cpay', id, a.me.space);
    return { id };
  },

  // Writes one work record per person for the week, as a new version when it changed.
  'crew.share_week'(a, d) {
    needSide(a, 'employer');
    const crew = this.row('select * from crews where id = ? and owner_id = ?', d.crewId, a.me.id);
    if (!crew) throw notFound();
    const ws = U.ymd(d.weekStart, 'weekStart');
    const today = C.todayIndia();
    if (!ws || C.weekStart(ws) !== ws || ws > C.weekStart(today)) throw U.badInput('weekStart', 'date');
    const we = C.addDays(ws, 6);
    // Only days up to today are shared; a day marked ahead waits for the next share.
    const upTo = we > today ? today : we;
    const checkToday = today > C.addDays(ws, 5) ? today : C.addDays(ws, 5);
    const now = Date.now();
    const members = this.rows('select * from crew_members where crew_id = ? and left_at is null', crew.id);
    let shared = 0;
    const slips = [];
    for (const m of members) {
      const cells = this.rows('select value, ot from attendance where member_id = ? and day between ? and ?', m.id, ws, upTo);
      const pays = this.rows('select amount, removed from crew_payments where member_id = ? and day between ? and ? and removed = 0', m.id, ws, upTo);
      // The rate in force that week, never today's rate.
      const rate = C.rateOn(this.memberRates(m.id), ws, m.day_rate);
      const sum = C.weekSummary(cells, pays, rate, m.ot_rate || 0);
      const worker = this.row('select * from people where id = ?', m.person_id);
      if (!worker) continue;
      const exWork = this.row(`select * from records where crew_id = ? and member_id = ? and week_start = ? and kind = 'work'`, crew.id, m.id, ws);
      const exPay = this.row(`select * from records where crew_id = ? and member_id = ? and week_start = ? and kind = 'payment'`, crew.id, m.id, ws);
      if (sum.days === 0 && sum.paid === 0 && !exWork && !exPay) continue;
      const payer = this.ensurePayerFor(worker.id, a.me, a.me.space);
      const onWork = Math.min(sum.paid, sum.earned);
      const extra = sum.paid - onWork;
      let changed = false;
      const put = (kind, existing, wanted) => {
        if (!existing && !wanted) return;
        if (existing) {
          const cur = this.row('select data, removed from record_versions where record_id = ? and version = ?', existing.id, existing.version);
          if (!wanted) {
            if (cur.removed) return;
            this.addVersion(existing, { data: JSON.parse(cur.data), removed: true, author: 'employer', personId: a.me.id, deviceId: a.device.id }, now);
          } else {
            if (!cur.removed && cur.data === C.canon(wanted)) return;
            this.addVersion(existing, { data: wanted, author: 'employer', personId: a.me.id, deviceId: a.device.id }, now);
          }
          this.refreshStatus(existing.id);
          this.touch([worker.id, a.me.id], 'record', existing.id, a.me.space);
          changed = true;
          return;
        }
        const id = U.randomId('r');
        this.run(`insert into records (id, space, worker_id, payer_id, kind, author, crew_id, week_start, member_id, version, status, date_from, date_to, created_at, updated_at)
          values (?, ?, ?, ?, ?, 'employer', ?, ?, ?, 0, 'payer_added', ?, ?, ?, ?)`, id, a.me.space, worker.id, payer.id, kind, crew.id, ws, m.id, wanted.date_from, wanted.date_to, now, now);
        const rec = { id, space: a.me.space, kind, author: 'employer', payer_id: payer.id, version: 0 };
        this.addVersion(rec, { data: wanted, author: 'employer', personId: a.me.id, deviceId: a.device.id }, now);
        this.refreshStatus(id);
        this.touch([worker.id, a.me.id], 'record', id, a.me.space);
        changed = true;
      };
      const workData = sum.days > 0 ? this.checkData('work', {
        payer_id: payer.id, work_type: m.work_type || 'helper', date_from: ws, date_to: we, unit: 'day', qty: sum.days,
        rate, paid: onWork, method: 'cash', place: crew.place || '', note: crew.name,
        ot_hours: sum.otHours || undefined, ot_rate: sum.otHours ? sum.otRate : undefined,
      }, checkToday) : null;
      const payData = (extra > 0 || (sum.days === 0 && sum.paid > 0)) ? this.checkData('payment', {
        payer_id: payer.id, date_from: we > checkToday ? checkToday : we, amount: sum.days === 0 ? sum.paid : extra, method: 'cash', pay_kind: 'advance', note: crew.name,
      }, checkToday) : null;
      put('work', exWork, workData);
      put('payment', exPay, payData);
      if (changed) shared++;
      if (worker.kept_by) slips.push(m.id);
    }
    this.limit('ver|' + a.me.id, 2000, DAY);
    return { shared, slips };
  },
};

function removeOrRestore(a, d, op, remove) {
  const rec = this.row('select * from records where id = ?', d.id);
  if (!rec || (rec.worker_id !== a.me.id && !this.ownsCrew(rec.crew_id, a.me.id))) throw notFound();
  const side = a.me.kind === 'worker' ? 'worker' : 'employer';
  if (rec.author !== side) throw err(403, 'not_yours', 'Only the person who added this can change it.');
  const cur = this.row('select data, removed from record_versions where record_id = ? and version = ?', rec.id, rec.version);
  if (!!cur.removed === remove) return { id: rec.id, version: rec.version, same: true };
  this.limit('ver|' + a.me.id, 2000, DAY);
  this.addVersion(rec, { data: JSON.parse(cur.data), removed: remove, author: rec.author, personId: a.me.id, deviceId: a.device.id, clientTime: op.at }, Date.now());
  if (!remove) this.run('update records set conflict_version = null where id = ?', rec.id);
  this.refreshStatus(rec.id);
  this.touch(this.ensureOwnerTouch(rec), 'record', rec.id, rec.space);
  return { id: rec.id, version: rec.version };
}

// ---------- API handlers ----------
const HANDLERS = {
  async account(c) {
    const bd = c.body;
    const kind = U.oneOf(bd.kind, 'kind', ['worker', 'employer']);
    const name = U.text(bd.name, 'name', { min: 2, max: 60 });
    const lang = U.oneOf(bd.lang, 'lang', U.LANGS, 'hi');
    const pin = U.newPin(bd.pin);
    let workType = null, workOther = '', employerType = null;
    if (kind === 'worker') {
      workType = U.oneOf(bd.workType, 'workType', C.WORK_TYPES, 'other');
      workOther = workType === 'other' ? U.text(bd.workOther, 'workOther', { max: 40 }) : '';
    } else employerType = U.oneOf(bd.employerType, 'employerType', C.EMPLOYER_TYPES, 'contractor');
    const phone = U.phone(bd.phone);
    const place = U.text(bd.place, 'place', { max: 60 });
    // Many people share one mobile network address, so the per-address cap is high and each browser
    // has its own smaller one. There is no cap for everyone together: one person could use it up.
    this.limit('acct|' + c.ipKey, 60, DAY);
    if (typeof bd.browserId === 'string' && bd.browserId.length >= 8 && bd.browserId.length <= 64) this.limit('acctb|' + U.sha256hex('b|' + bd.browserId).slice(0, 16), 6, DAY);
    const pinHash = await this.hashPin(pin);
    const rc = U.recoveryCode();
    const id = U.randomId('u');
    const now = Date.now();
    let dev;
    this.tx(() => {
      this.run(`insert into people (id, space, kind, employer_type, name, lang, work_type, work_other, place, phone, pin_hash, pin_changed_at, recovery_hash, recovery_changed_at, created_at)
        values (?, 'main', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, kind, employerType, name, lang, workType, workOther, place, phone, pinHash, now, U.sha256hex(U.normaliseRecovery(rc)), now, now);
      dev = this.newDevice({ id, space: 'main' }, c.ua, now);
      this.touch([id], 'person', id, 'main');
    });
    const p = this.row('select * from people where id = ?', id);
    return { person: this.personOut(p), token: dev.token, deviceId: dev.deviceId, recoveryCode: rc };
  },

  async pinCheck(c) {
    const a = this.auth(c);
    await this.checkPin(a.me, c.body.pin);
    return { ok: true, pinChangedAt: a.me.pin_changed_at };
  },

  async pinChange(c) {
    const a = this.auth(c, { noDemo: true });
    const next = U.newPin(c.body.newPin, 'newPin');
    if (c.body.recoveryCode) {
      const wait = this.over('rcbad|' + a.me.id, 5, DAY);
      if (wait) throw slowDown(wait);
      if (!U.safeEqual(U.sha256hex(U.normaliseRecovery(c.body.recoveryCode)), a.me.recovery_hash || '')) {
        this.hit('rcbad|' + a.me.id, DAY);
        throw err(400, 'recovery_bad', 'That recovery code is not right.', { field: 'recoveryCode' });
      }
    } else await this.checkPin(a.me, c.body.pin);
    const hash = await this.hashPin(next);
    const now = Date.now();
    this.run('update people set pin_hash = ?, pin_changed_at = ? where id = ?', hash, now, a.me.id);
    this.touch([a.me.id], 'person', a.me.id, a.me.space);
    return { ok: true, pinChangedAt: now };
  },

  async recoveryNew(c) {
    const a = this.auth(c, { noDemo: true });
    await this.checkPin(a.me, c.body.pin);
    const rc = U.recoveryCode();
    const now = Date.now();
    this.run('update people set recovery_hash = ?, recovery_changed_at = ? where id = ?', U.sha256hex(U.normaliseRecovery(rc)), now, a.me.id);
    this.touch([a.me.id], 'person', a.me.id, a.me.space);
    return { recoveryCode: rc, recoveryChangedAt: now };
  },

  async devices(c) {
    const a = this.auth(c);
    const list = this.rows('select id, label, created_at, last_seen_at from devices where person_id = ? and revoked_at is null order by created_at', a.me.id);
    return { devices: list.map((d) => ({ id: d.id, label: d.label || 'phone', createdAt: d.created_at, lastSeenAt: d.last_seen_at, current: d.id === a.device.id })) };
  },

  // After opening the record on a new phone: sign out every other phone (a lost one too).
  async devicesSignOutOthers(c) {
    const a = this.auth(c, { noDemo: true });
    const now = Date.now();
    const list = this.rows('select id from devices where person_id = ? and revoked_at is null and id != ?', a.me.id, a.device.id);
    this.run('update devices set revoked_at = ? where person_id = ? and revoked_at is null and id != ?', now, a.me.id, a.device.id);
    return { ok: true, signedOut: list.length };
  },

  async devicesRemove(c) {
    const a = this.auth(c, { noDemo: true });
    const d = this.row('select * from devices where id = ? and person_id = ? and revoked_at is null', c.body.id, a.me.id);
    if (!d) throw notFound();
    if (d.id === a.device.id) throw err(400, 'this_phone', 'You cannot remove the phone you are using.');
    this.run('update devices set revoked_at = ? where id = ?', Date.now(), d.id);
    return { ok: true };
  },

  async deviceCode(c) {
    const a = this.auth(c, { noDemo: true });
    this.limit('devcode|' + a.me.id, 10, DAY);
    const long = U.randomToken(16);
    const short = U.shortCode();
    const now = Date.now();
    const expiresAt = now + 10 * MIN;
    this.run(`insert into codes (id, space, kind, person_id, code_hash, short_hash, expires_at, created_at) values (?, ?, 'device', ?, ?, ?, ?, ?)`,
      U.randomId('k'), a.me.space, a.me.id, U.sha256hex(long), U.sha256hex(U.normaliseRecovery(short)), expiresAt, now);
    return { code: long, shortCode: short, expiresAt, url: c.origin + '/app#/link/' + long };
  },

  async deviceLink(c) {
    const wait = this.over('codebad|' + c.ipKey, 10, HOUR);
    if (wait) throw slowDown(wait);
    const bd = c.body;
    let code = null;
    if (typeof bd.code === 'string' && bd.code.length >= 16 && bd.code.length <= 40) code = this.row(`select * from codes where kind = 'device' and code_hash = ?`, U.sha256hex(bd.code));
    else if (typeof bd.shortCode === 'string') code = this.row(`select * from codes where kind = 'device' and short_hash = ?`, U.sha256hex(U.normaliseRecovery(bd.shortCode)));
    if (!code) { this.hit('codebad|' + c.ipKey, HOUR); throw err(404, 'code_bad', 'That code is not right.'); }
    if (code.used_at) throw err(410, 'code_used', 'This code was already used. Make a new one on your other phone.');
    if (code.expires_at < Date.now()) throw err(410, 'code_expired', 'This code has expired. Make a new one on your other phone.');
    const p = this.row('select * from people where id = ? and deleted_at is null', code.person_id);
    if (!p) throw err(404, 'code_bad', 'That code is not right.');
    await this.checkPin(p, bd.pin);
    const now = Date.now();
    let dev;
    this.tx(() => {
      this.run('update codes set used_at = ? where id = ?', now, code.id);
      dev = this.newDevice(p, c.ua, now);
    });
    return { person: this.personOut(p), token: dev.token, deviceId: dev.deviceId };
  },

  async restore(c) {
    this.limit('restore|' + c.ipKey, 50, DAY);
    const rh = U.sha256hex(U.normaliseRecovery(c.body.recoveryCode));
    const p = this.row(`select * from people where recovery_hash = ? and deleted_at is null and space = 'main'`, rh);
    if (!p) throw err(404, 'recovery_bad', 'That recovery code is not right.', { field: 'recoveryCode' });
    const wait = this.over('rcpin|' + rh, 5, DAY);
    if (wait) throw slowDown(wait);
    try { await this.checkPin(p, c.body.pin); } catch (e) { if (e.code === 'wrong_pin') this.hit('rcpin|' + rh, DAY); throw e; }
    const rc = U.recoveryCode();
    const now = Date.now();
    let dev;
    this.tx(() => {
      this.run('update people set recovery_hash = ?, recovery_changed_at = ? where id = ?', U.sha256hex(U.normaliseRecovery(rc)), now, p.id);
      dev = this.newDevice(p, c.ua, now);
      this.touch([p.id], 'person', p.id, p.space);
    });
    const fresh = this.row('select * from people where id = ?', p.id);
    const others = this.row('select count(*) as n from devices where person_id = ? and revoked_at is null and id != ?', p.id, dev.deviceId).n;
    return { person: this.personOut(fresh), token: dev.token, deviceId: dev.deviceId, recoveryCode: rc, otherPhones: others };
  },

  async restoreSlow(c) {
    this.limit('restore|' + c.ipKey, 50, DAY);
    const p = this.row(`select * from people where recovery_hash = ? and deleted_at is null and space = 'main'`, U.sha256hex(U.normaliseRecovery(c.body.recoveryCode)));
    if (!p) throw err(404, 'recovery_bad', 'That recovery code is not right.', { field: 'recoveryCode' });
    const ex = this.row('select * from restores where person_id = ? and stopped_at is null and done_at is null', p.id);
    if (ex) return { readyAt: ex.ready_at };
    const now = Date.now();
    const readyAt = now + 7 * D_MS;
    this.run('insert into restores (id, space, person_id, created_at, ready_at) values (?, ?, ?, ?, ?)', U.randomId('s'), p.space, p.id, now, readyAt);
    this.touch([p.id], 'person', p.id, p.space);
    return { readyAt };
  },

  async restoreSlowFinish(c) {
    this.limit('restore|' + c.ipKey, 50, DAY);
    const p = this.row(`select * from people where recovery_hash = ? and deleted_at is null and space = 'main'`, U.sha256hex(U.normaliseRecovery(c.body.recoveryCode)));
    if (!p) throw err(404, 'recovery_bad', 'That recovery code is not right.', { field: 'recoveryCode' });
    const next = U.newPin(c.body.newPin, 'newPin');
    const r = this.row('select * from restores where person_id = ? and stopped_at is null and done_at is null order by created_at desc limit 1', p.id);
    if (!r) throw err(404, 'restore_none', 'This restore was stopped from a signed-in phone.');
    if (r.ready_at > Date.now()) throw err(409, 'not_ready', 'Not ready yet.', { readyAt: r.ready_at });
    const hash = await this.hashPin(next);
    const rc = U.recoveryCode();
    const now = Date.now();
    let dev;
    this.tx(() => {
      this.run('update devices set revoked_at = ? where person_id = ? and revoked_at is null', now, p.id);
      this.run('update people set pin_hash = ?, pin_changed_at = ?, recovery_hash = ?, recovery_changed_at = ? where id = ?', hash, now, U.sha256hex(U.normaliseRecovery(rc)), now, p.id);
      this.run('update restores set done_at = ? where id = ?', now, r.id);
      dev = this.newDevice(p, c.ua, now);
      this.touch([p.id], 'person', p.id, p.space);
    });
    const fresh = this.row('select * from people where id = ?', p.id);
    return { person: this.personOut(fresh), token: dev.token, deviceId: dev.deviceId, recoveryCode: rc };
  },

  async restoreStop(c) {
    const a = this.auth(c);
    await this.checkPin(a.me, c.body.pin);
    this.run('update restores set stopped_at = ? where person_id = ? and stopped_at is null and done_at is null', Date.now(), a.me.id);
    return { ok: true };
  },

  async sync(c) {
    const a = this.auth(c);
    this.origin = c.origin;
    this.limit('sync|' + a.me.id, 600, HOUR);
    const ops = Array.isArray(c.body.ops) ? c.body.ops.slice(0, 100) : [];
    // Changes go in order. After one is held back by a limit, the rest wait too (no result), so a later
    // change to the same record is not refused for a record that is not there yet.
    const results = [];
    for (const op of ops) {
      const r = this.applyOp(a, op || {}, c.ipKey);
      results.push(r);
      if (r && r.error && r.error.retry) break;
    }
    if (a.me.last_ip_key !== c.ipKey) this.run('update people set last_ip_key = ? where id = ?', c.ipKey, a.me.id);
    if (typeof c.body.browserId === 'string' && c.body.browserId.length >= 8 && c.body.browserId.length <= 64) {
      const bh = U.sha256hex('b|' + c.body.browserId);
      if (a.device.browser_hash !== bh) this.run('update devices set browser_hash = ? where id = ?', bh, a.device.id);
    }
    const me = this.row('select * from people where id = ?', a.me.id);
    const cursor = Number.isInteger(c.body.cursor) && c.body.cursor >= 0 ? c.body.cursor : 0;
    const fullAfter = typeof c.body.fullAfter === 'string' && c.body.fullAfter.length <= 80 ? c.body.fullAfter : null;
    const pulled = this.pull({ me, device: a.device }, cursor, fullAfter);
    const rs = this.row('select ready_at from restores where person_id = ? and stopped_at is null and done_at is null', me.id);
    return {
      results, changes: pulled.changes, cursor: pulled.cursor, more: pulled.more, fullNext: pulled.fullNext || null,
      pinChangedAt: me.pin_changed_at, recoveryChangedAt: me.recovery_changed_at || null,
      restorePending: rs ? { readyAt: rs.ready_at } : null, serverTime: Date.now(),
    };
  },

  async confirmAsk(c) {
    const a = this.auth(c, { kind: 'worker' });
    this.origin = c.origin;
    const bd = c.body;
    const payer = this.row('select * from payers where id = ? and worker_id = ?', bd.payerId, a.me.id);
    if (!payer) throw notFound();
    if (payer.links_stopped_at) throw err(403, 'links_stopped', 'This person asked not to get more links.');
    // "Stop links" covers the same person saved again under the same phone or name.
    const norm = (n) => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim();
    for (const o of this.rows('select name, phone from payers where worker_id = ? and links_stopped_at is not null', a.me.id)) {
      if ((payer.phone && o.phone && o.phone.slice(-10) === payer.phone.slice(-10)) || norm(o.name) === norm(payer.name)) throw err(403, 'links_stopped', 'This person asked not to get more links.');
    }
    const ids = Array.isArray(bd.recordIds) ? [...new Set(bd.recordIds.filter((x) => typeof x === 'string'))] : [];
    if (!ids.length) throw err(400, 'invalid', 'Pick at least one record.', { field: 'recordIds' });
    if (ids.length > 20) throw tooMany('records', 'One link can hold up to 20 records.');
    const lang = U.oneOf(bd.lang, 'lang', U.LANGS, a.me.lang);
    const now = Date.now();
    const recs = ids.map((id) => {
      const r = this.row('select * from records where id = ? and worker_id = ?', id, a.me.id);
      if (!r || r.payer_id !== payer.id) throw notFound();
      if (r.author !== 'worker' || !['self', 'waiting'].includes(r.status)) throw err(400, 'cannot_ask', 'This record cannot be sent for confirming.', { recordId: id });
      const asks = this.rows(`select cr.created_at from confirm_items ci join confirm_requests cr on cr.id = ci.request_id where ci.record_id = ? and ci.version = ? order by cr.created_at desc`, r.id, r.version);
      if (asks.length >= 3) throw err(429, 'ask_limit', 'You have asked 3 times for this record.', { recordId: id });
      // Editing a record starts its 3 asks again, but not more than 6 in 30 days.
      const recent = this.row(`select count(*) as n from confirm_items ci join confirm_requests cr on cr.id = ci.request_id where ci.record_id = ? and cr.created_at > ?`, r.id, now - 30 * D_MS).n;
      if (recent >= 6) throw err(429, 'ask_limit', 'You have asked 6 times for this record this month.', { recordId: id });
      if (asks.length && now - asks[0].created_at < D_MS) {
        const wait = Math.ceil((asks[0].created_at + D_MS - now) / 1000);
        throw err(429, 'ask_wait', 'You can ask again after 24 hours.', { recordId: id, wait, hours: Math.ceil(wait / 3600) });
      }
      return r;
    });
    const openCount = this.row(`select count(*) as n from confirm_requests where worker_id = ? and status = 'open' and expires_at > ?`, a.me.id, now).n;
    if (openCount >= 50) throw err(429, 'too_many_open', 'You have 50 links waiting. Cancel some first.');
    this.demoWrite(a, c.ipKey);
    this.limit('ask|' + a.me.id, 30, DAY);
    const id = T.newTokenId();
    this.tx(() => {
      for (const r of recs) {
        for (const old of this.rows(`select ci.request_id from confirm_items ci join confirm_requests cr on cr.id = ci.request_id where ci.record_id = ? and cr.status = 'open'`, r.id)) {
          this.run('delete from confirm_items where request_id = ? and record_id = ?', old.request_id, r.id);
          if (!this.row('select 1 as x from confirm_items where request_id = ?', old.request_id)) this.run(`update confirm_requests set status = 'cancelled' where id = ?`, old.request_id);
        }
      }
      this.run(`insert into confirm_requests (id, space, worker_id, payer_id, lang, status, created_at, expires_at) values (?, ?, ?, ?, ?, 'open', ?, ?)`,
        id, a.me.space, a.me.id, payer.id, lang, now, now + 30 * D_MS);
      for (const r of recs) {
        this.run('insert into confirm_items (request_id, record_id, version) values (?, ?, ?)', id, r.id, r.version);
        this.refreshStatus(r.id);
        this.touch([a.me.id], 'record', r.id, a.me.space);
      }
    });
    return { requestId: id, url: c.origin + '/c#' + T.signToken(this.linkKey, 'c', id) };
  },

  async confirmCancel(c) {
    const a = this.auth(c, { kind: 'worker' });
    const r = this.row('select * from confirm_requests where id = ? and worker_id = ?', c.body.requestId, a.me.id);
    if (!r) throw notFound();
    if (r.status !== 'open') return { ok: true };
    this.tx(() => {
      this.run(`update confirm_requests set status = 'cancelled' where id = ?`, r.id);
      for (const it of this.rows('select record_id from confirm_items where request_id = ?', r.id)) {
        this.refreshStatus(it.record_id);
        this.touch([a.me.id], 'record', it.record_id, a.me.space);
      }
    });
    return { ok: true };
  },

  async confirmView(c) {
    this.limit('views|' + c.ipKey, 600, HOUR);
    const id = this.readTok(c, 'c', c.body.token);
    const req = this.row('select * from confirm_requests where id = ?', id);
    if (!req || req.status === 'cancelled') throw this.badTok(c);
    const worker = this.row('select * from people where id = ? and deleted_at is null', req.worker_id);
    const payer = this.row('select * from payers where id = ?', req.payer_id);
    if (!worker || !payer) throw this.badTok(c);
    const now = Date.now();
    let status = req.status;
    if (status === 'open' && req.expires_at < now) {
      status = 'expired';
      this.tx(() => {
        this.run(`update confirm_requests set status = 'expired' where id = ?`, id);
        for (const it of this.rows('select record_id from confirm_items where request_id = ?', id)) { this.refreshStatus(it.record_id); this.touch([worker.id], 'record', it.record_id, worker.space); }
      });
    }
    const base = { worker: { name: worker.name, workType: worker.work_type, workOther: worker.work_other || '' }, payerName: payer.name, lang: req.lang, status, demo: worker.space !== 'main', stopped: !!payer.links_stopped_at };
    if (status === 'expired') return { ...base, items: [] };
    if (!req.viewed_at) this.run('update confirm_requests set viewed_at = ? where id = ?', now, id);
    let own = false;
    if (typeof c.body.browserId === 'string' && c.body.browserId.length >= 8) {
      own = !!this.row('select 1 as x from devices where person_id = ? and browser_hash = ?', worker.id, U.sha256hex('b|' + c.body.browserId));
    }
    const items = [];
    const answers = this.rows('select record_id, version, answer, reason, note, fix, created_at from answers where request_id = ? and undone_at is null', id);
    for (const it of this.rows('select * from confirm_items where request_id = ?', id)) {
      const rec = this.row('select * from records where id = ?', it.record_id);
      const v = this.row('select data, removed, hash from record_versions where record_id = ? and version = ?', it.record_id, it.version);
      const ans = answers.find((x) => x.record_id === it.record_id);
      const changed = !rec || !v || (status === 'open' && (rec.version !== it.version || v.removed));
      if (changed && !ans) { items.push({ changed: true }); continue; }
      const d = JSON.parse(v.data);
      items.push({ id: it.record_id, kind: rec ? rec.kind : 'work', data: this.publicData(rec ? rec.kind : 'work', d), code: C.recordCode(v.hash), answer: ans ? ans.answer : null, reason: ans ? ans.reason : null, note: ans ? ans.note || '' : '', fix: ans ? ans.fix ?? null : null });
    }
    const out = { ...base, items, own };
    if (status === 'answered') {
      out.answeredAt = req.answered_at;
      out.receiptToken = T.signToken(this.linkKey, 'r', id);
    }
    return out;
  },

  async confirmAnswer(c) {
    const id = this.readTok(c, 'c', c.body.token);
    const req = this.row('select * from confirm_requests where id = ?', id);
    if (!req || req.status === 'cancelled') throw this.badTok(c);
    const worker = this.row('select * from people where id = ? and deleted_at is null', req.worker_id);
    if (!worker) throw this.badTok(c);
    // The worker cannot confirm their own link, from the app or from a browser one of their phones uses.
    if (c.token) {
      const d = this.row('select person_id from devices where token_hash = ? and revoked_at is null', U.sha256hex(c.token));
      if (d && d.person_id === worker.id) throw err(403, 'own_link', 'This is your own link. Send it to the person who paid you.');
    }
    const browserId = typeof c.body.browserId === 'string' && c.body.browserId.length >= 8 && c.body.browserId.length <= 64 ? c.body.browserId : '';
    const bh = browserId ? U.sha256hex('b|' + browserId) : null;
    if (bh && this.row('select 1 as x from devices where person_id = ? and browser_hash = ?', worker.id, bh)) throw err(403, 'own_link', 'This is your own link. Send it to the person who paid you.');
    if (bh) this.limit('ans|' + bh, 60, DAY);
    this.limit('ansip|' + c.ipKey, 600, DAY);
    if (worker.space !== 'main') this.limit('demow|' + worker.space, 500, DAY);
    const now = Date.now();
    if (req.status === 'answered') throw err(409, 'answered', 'This link was already answered.');
    if (req.status === 'expired' || req.expires_at < now) throw err(410, 'expired', 'This link has expired.');
    const payerName = U.text(c.body.payerName, 'payerName', { max: 60 });
    const given = Array.isArray(c.body.items) ? c.body.items : [];
    const items = this.rows('select * from confirm_items where request_id = ?', id);
    const plan = [];
    for (const it of items) {
      const rec = this.row('select * from records where id = ?', it.record_id);
      const v = rec && this.row('select removed from record_versions where record_id = ? and version = ?', rec.id, rec.version);
      if (!rec || rec.version !== it.version || (v && v.removed)) continue;
      const g = given.find((x) => x && x.recordId === it.record_id);
      if (!g) throw err(400, 'invalid', 'Answer every record.', { recordId: it.record_id });
      const answer = U.oneOf(g.answer, 'answer', rec.kind === 'payment' ? ['yes', 'no'] : ['yes', 'days_only', 'no']);
      const reason = answer === 'no' ? U.oneOf(g.reason, 'reason', rec.kind === 'payment' ? ['payment', 'unknown_person'] : ['days', 'rate', 'payment', 'unknown_person'], rec.kind === 'payment' ? 'payment' : 'days') : null;
      const note = U.text(g.note, 'note', { max: 300, lines: true });
      // The right number, when the payer gave one: days (half steps), or the rate or money paid in paise.
      let fix = null;
      if (reason && ['days', 'rate', 'payment'].includes(reason) && g.fix !== undefined && g.fix !== null && g.fix !== '') {
        const f = Number(g.fix);
        if (reason === 'days') {
          if (!Number.isFinite(f) || f < 0 || f > 400 || Math.abs(f * 2 - Math.round(f * 2)) > 1e-9) throw err(400, 'invalid', 'Enter the right number of days.', { field: 'fix', recordId: it.record_id });
          fix = Math.round(f * 2) / 2;
        } else {
          if (!Number.isInteger(f) || f < 0 || f > C.MAX_AMOUNT) throw err(400, 'invalid', 'Enter the right amount.', { field: 'fix', recordId: it.record_id });
          fix = f;
        }
      }
      plan.push({ rec, answer, reason, note, fix });
    }
    if (!plan.length) throw err(409, 'all_changed', 'These records were changed after the link was sent.');
    const signals = [];
    if (worker.last_ip_key && worker.last_ip_key === c.ipKey) signals.push('same_network');
    if (bh && !this.row('select 1 as x from answers where browser_hash = ?', bh)) signals.push('new_browser');
    if (req.viewed_at && now - req.viewed_at < 5000) signals.push('fast_answer');
    const undo = U.randomToken(18);
    this.tx(() => {
      for (const p of plan) {
        this.run(`insert into answers (id, space, record_id, version, request_id, by_side, answer, reason, note, payer_name, browser_hash, ip_key, signals, fix, hash, created_at)
          values (?, ?, ?, ?, ?, 'payer', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, U.randomId('a'), req.space, p.rec.id, p.rec.version, id, p.answer, p.reason, p.note, payerName, bh, c.ipKey, signals.join(','), p.fix,
          this.answerHash(p.rec, 'payer', p.answer, p.reason, p.note, payerName, p.fix, now), now);
      }
      this.run(`update confirm_requests set status = 'answered', answered_at = ?, undo_hash = ?, undo_until = ? where id = ?`, now, U.sha256hex(undo), now + 2 * MIN, id);
      for (const it of items) { this.refreshStatus(it.record_id); this.touch([worker.id], 'record', it.record_id, worker.space); }
    });
    return { receiptToken: T.signToken(this.linkKey, 'r', id), undo, undoUntil: now + 2 * MIN };
  },

  async confirmUndo(c) {
    const id = this.readTok(c, 'c', c.body.token);
    const req = this.row('select * from confirm_requests where id = ?', id);
    if (!req || req.status !== 'answered' || !req.undo_hash) throw err(409, 'undo_gone', 'It is too late to undo.');
    if (req.undo_until < Date.now()) throw err(409, 'undo_gone', 'It is too late to undo.');
    if (typeof c.body.undo !== 'string' || !U.safeEqual(U.sha256hex(c.body.undo), req.undo_hash)) throw err(409, 'undo_gone', 'It is too late to undo.');
    const now = Date.now();
    this.tx(() => {
      this.run('update answers set undone_at = ? where request_id = ? and undone_at is null', now, id);
      // "Would hire again" given on this link goes too.
      if (req.hire_set) {
        const p = this.row('select * from payers where id = ? and hire_again_at = ?', req.payer_id, req.hire_set);
        if (p) { this.run('update payers set hire_again_at = null, updated_at = ? where id = ?', now, p.id); this.touch([p.worker_id], 'payer', p.id, p.space); }
      }
      this.run(`update confirm_requests set status = 'open', answered_at = null, undo_hash = null, undo_until = null, hire_set = null where id = ?`, id);
      for (const it of this.rows('select record_id from confirm_items where request_id = ?', id)) { this.refreshStatus(it.record_id); this.touch([req.worker_id], 'record', it.record_id, req.space); }
    });
    return { ok: true };
  },

  async confirmHireAgain(c) {
    const id = this.readTok(c, 'r', c.body.receiptToken);
    const req = this.row(`select * from confirm_requests where id = ? and status = 'answered'`, id);
    if (!req) throw this.badTok(c);
    this.limit('hire|' + c.ipKey, 60, DAY);
    const p = this.row('select * from payers where id = ?', req.payer_id);
    if (p && !p.hire_again_at) {
      const now = Date.now();
      this.run('update payers set hire_again_at = ?, updated_at = ? where id = ?', now, now, p.id);
      this.run('update confirm_requests set hire_set = ? where id = ?', now, req.id);
      this.touch([p.worker_id], 'payer', p.id, p.space);
    }
    return { ok: true };
  },

  async confirmStop(c) {
    const id = this.readTok(c, 'c', c.body.token);
    const req = this.row('select * from confirm_requests where id = ?', id);
    if (!req || req.status === 'cancelled') throw this.badTok(c);
    const p = this.row('select * from payers where id = ?', req.payer_id);
    if (p && !p.links_stopped_at) {
      this.run('update payers set links_stopped_at = ?, updated_at = ? where id = ?', Date.now(), Date.now(), p.id);
      this.touch([p.worker_id], 'payer', p.id, p.space);
    }
    return { ok: true };
  },

  async receiptView(c) {
    this.limit('views|' + c.ipKey, 600, HOUR);
    const id = this.readTok(c, 'r', c.body.token);
    const req = this.row('select * from confirm_requests where id = ?', id);
    if (!req) throw this.badTok(c);
    const worker = this.row('select * from people where id = ? and deleted_at is null', req.worker_id);
    const payer = this.row('select * from payers where id = ?', req.payer_id);
    const answers = this.rows('select * from answers where request_id = ? and undone_at is null order by created_at', id);
    if (!worker || !payer || !answers.length) throw this.badTok(c);
    const items = [];
    for (const an of answers) {
      const rec = this.row('select kind from records where id = ?', an.record_id);
      const v = this.row('select data, hash from record_versions where record_id = ? and version = ?', an.record_id, an.version);
      if (!rec || !v) continue;
      items.push({ kind: rec.kind, data: this.publicData(rec.kind, JSON.parse(v.data)), answer: an.answer, reason: an.reason, note: an.note || '', fix: an.fix ?? null, code: C.recordCode(v.hash) });
    }
    return { worker: { name: worker.name, workType: worker.work_type, workOther: worker.work_other || '' }, payerName: answers[0].payer_name || payer.name, answeredAt: answers[0].created_at, items, demo: worker.space !== 'main', lang: req.lang };
  },

  async card(c) {
    const a = this.auth(c, { kind: 'worker' });
    this.origin = c.origin;
    const settings = C.cardSettings(c.body.settings);
    const ex = this.row('select * from cards where worker_id = ? and revoked_at is null', a.me.id);
    this.demoWrite(a, c.ipKey);
    if (ex) {
      this.run('update cards set settings = ? where id = ?', JSON.stringify(settings), ex.id);
      this.touch([a.me.id], 'card', ex.id, a.me.space);
      return { ok: true, url: this.cardOut({ ...ex, settings: JSON.stringify(settings) }).url };
    }
    this.limit('cardnew|' + a.me.id, 5, DAY);
    const id = T.newTokenId();
    const token = T.signToken(this.linkKey, 'k', id);
    this.run('insert into cards (id, space, worker_id, token_hash, settings, created_at) values (?, ?, ?, ?, ?, ?)', id, a.me.space, a.me.id, U.sha256hex(token), JSON.stringify(settings), Date.now());
    this.touch([a.me.id], 'card', id, a.me.space);
    return { url: c.origin + '/card#' + token, created: true };
  },

  async cardStop(c) {
    const a = this.auth(c, { kind: 'worker' });
    const ex = this.row('select * from cards where worker_id = ? and revoked_at is null', a.me.id);
    if (ex) {
      this.run('update cards set revoked_at = ? where id = ?', Date.now(), ex.id);
      this.touch([a.me.id], 'card', ex.id, a.me.space);
    }
    return { ok: true };
  },

  async cardView(c) {
    const id = this.readTok(c, 'k', c.body.token);
    const card = this.row('select * from cards where id = ?', id);
    if (!card || card.revoked_at) throw err(404, 'card_bad', 'This card link does not work. It may have been stopped by the worker.');
    const worker = this.row('select * from people where id = ? and deleted_at is null', card.worker_id);
    if (!worker) throw err(404, 'card_bad', 'This card link does not work. It may have been stopped by the worker.');
    this.limit('cardview|' + card.id, 300, DAY);
    this.limit('views|' + c.ipKey, 600, HOUR);
    this.run('update cards set views = views + 1 where id = ?', card.id);
    const recs = this.rows('select id, kind, status, author, payer_id, date_from, date_to, unit, qty, earned, paid, updated_at from records where worker_id = ?', worker.id);
    const payersRows = this.rows('select id, name, type, hire_again_at from payers where worker_id = ?', worker.id);
    const payers = {};
    for (const p of payersRows) payers[p.id] = { name: p.name, type: p.type, hireAgain: !!p.hire_again_at };
    const flagged = new Set(this.rows(`select a.record_id from answers a join records r on r.id = a.record_id and a.version = r.version
      where r.worker_id = ? and a.by_side = 'payer' and a.answer != 'no' and a.undone_at is null and (',' || coalesce(a.signals, '') || ',') like '%,same_network,%'`, worker.id).map((x) => x.record_id));
    const records = recs.map((r) => ({ kind: r.kind, status: r.status, author: r.author, payerId: r.payer_id, flagged: flagged.has(r.id), data: { date_from: r.date_from, date_to: r.date_to, unit: r.unit, qty: r.qty, earned: r.earned, paid: r.paid } }));
    const summary = C.cardSummary({ name: worker.name, workType: worker.work_type, workOther: worker.work_other }, records, payers, JSON.parse(card.settings), C.todayIndia());
    summary.updatedAt = recs.reduce((m, r) => Math.max(m, r.updated_at), card.created_at);
    summary.place = '';
    summary.demo = worker.space !== 'main';
    summary.lang = worker.lang;
    return summary;
  },

  async crewInvite(c) {
    const a = this.auth(c, { kind: 'employer' });
    const m = this.row('select m.* from crew_members m join crews cr on cr.id = m.crew_id where m.id = ? and cr.owner_id = ?', c.body.memberId, a.me.id);
    if (!m) throw notFound();
    this.demoWrite(a, c.ipKey);
    this.limit('invite|' + a.me.id, 50, DAY);
    const code = U.shortCode();
    const now = Date.now();
    const expiresAt = now + 7 * D_MS;
    this.run(`insert into codes (id, space, kind, person_id, member_id, code_hash, expires_at, created_at) values (?, ?, 'invite', ?, ?, ?, ?, ?)`,
      U.randomId('k'), a.me.space, a.me.id, m.id, U.sha256hex(U.normaliseRecovery(code)), expiresAt, now);
    return { code, url: c.origin + '/app#/join/' + code.replace('-', ''), expiresAt };
  },

  async crewJoin(c) { return joinOrClaim.call(this, c, 'invite'); },

  async claimCode(c) {
    const a = this.auth(c, { kind: 'employer' });
    const m = this.row('select m.* from crew_members m join crews cr on cr.id = m.crew_id where m.id = ? and cr.owner_id = ?', c.body.memberId, a.me.id);
    if (!m) throw notFound();
    const kept = this.row('select id from people where id = ? and kept_by = ?', m.person_id, a.me.id);
    if (!kept) throw err(400, 'has_app', 'This person already has the app.');
    this.demoWrite(a, c.ipKey);
    this.limit('invite|' + a.me.id, 50, DAY);
    const code = U.shortCode();
    const now = Date.now();
    const expiresAt = now + 30 * D_MS;
    this.run(`insert into codes (id, space, kind, person_id, member_id, code_hash, expires_at, created_at) values (?, ?, 'claim', ?, ?, ?, ?, ?)`,
      U.randomId('k'), a.me.space, a.me.id, m.id, U.sha256hex(U.normaliseRecovery(code)), expiresAt, now);
    return { code, url: c.origin + '/app#/claim/' + code.replace('-', ''), expiresAt };
  },

  async claim(c) { return joinOrClaim.call(this, c, 'claim'); },

  async exportData(c) {
    const a = this.auth(c, { noDemo: true });
    const format = c.query.format === 'csv' ? 'csv' : 'json';
    const me = a.me;
    const day = C.todayIndia();
    if (me.kind === 'worker') {
      const payers = this.rows('select * from payers where worker_id = ?', me.id);
      const pname = Object.fromEntries(payers.map((p) => [p.id, p.name]));
      const recs = this.rows('select * from records where worker_id = ? order by date_from', me.id);
      if (format === 'csv') {
        // month: the month the app counts the record in (C.recordMonth), so totals by month in a sheet match Home and the card.
        const head = ['date_from', 'date_to', 'kind', 'payer', 'work', 'unit', 'qty', 'rate_rupees', 'earned_rupees', 'paid_rupees', 'method', 'place', 'note', 'status', 'record_code', 'month'];
        const lines = [head.join(',')];
        for (const r of recs) {
          const v = this.row('select data, hash from record_versions where record_id = ? and version = ?', r.id, r.version);
          const d = JSON.parse(v.data);
          const rs = (p) => (p === null || p === undefined ? '' : (p / 100).toFixed(2));
          lines.push([d.date_from, d.date_to, r.kind, pname[r.payer_id] || '', d.work_type === 'other' ? d.work_other : (d.work_type || ''), d.unit || '', d.qty ?? '',
            r.kind === 'work' ? rs(d.rate) : '', r.kind === 'work' ? rs(d.earned) : '', rs(r.kind === 'work' ? d.paid : d.amount), d.method || '', d.place || '', d.note || '', r.status, C.recordCode(v.hash), C.recordMonth(d, day)].map(U.csvCell).join(','));
        }
        return { file: { name: `kaam-card-${day}.csv`, type: 'text/csv; charset=utf-8', body: '\ufeff' + lines.join('\r\n') } };
      }
      const out = {
        exportedAt: new Date().toISOString(), person: this.personOut(me),
        payers: payers.map((p) => this.payerOut(p)),
        records: recs.map((r) => ({
          id: r.id, kind: r.kind, author: r.author, payer: pname[r.payer_id] || '', status: r.status, month: C.recordMonth(r, day),
          versions: this.rows('select version, data, removed, author, hash, prev_hash, created_at from record_versions where record_id = ? order by version', r.id).map((v) => ({ ...v, data: JSON.parse(v.data), removed: !!v.removed })),
          answers: this.rows('select version, by_side, answer, reason, note, payer_name, created_at, undone_at from answers where record_id = ?', r.id),
        })),
        cards: this.rows('select settings, created_at, revoked_at, views from cards where worker_id = ?', me.id).map((k) => ({ ...k, settings: JSON.parse(k.settings) })),
      };
      return { file: { name: `kaam-card-${day}.json`, type: 'application/json; charset=utf-8', body: JSON.stringify(out, null, 2) } };
    }
    const crews = this.rows('select * from crews where owner_id = ?', me.id);
    if (format === 'csv') {
      const lines = [['crew', 'person', 'date', 'type', 'value', 'amount_rupees', 'method', 'note'].join(',')];
      for (const cr of crews) {
        const mem = Object.fromEntries(this.rows('select id, name from crew_members where crew_id = ?', cr.id).map((m) => [m.id, m.name]));
        for (const at of this.rows('select * from attendance where crew_id = ? order by day', cr.id)) lines.push([cr.name, mem[at.member_id] || '', at.day, 'attendance', at.value, '', '', ''].map(U.csvCell).join(','));
        for (const p of this.rows('select * from crew_payments where crew_id = ? and removed = 0 order by day', cr.id)) lines.push([cr.name, mem[p.member_id] || '', p.day, p.kind || 'payment', '', (p.amount / 100).toFixed(2), p.method || '', p.note || ''].map(U.csvCell).join(','));
      }
      return { file: { name: `kaam-card-crews-${day}.csv`, type: 'text/csv; charset=utf-8', body: '\ufeff' + lines.join('\r\n') } };
    }
    const out = {
      exportedAt: new Date().toISOString(), person: this.personOut(me),
      crews: crews.map((cr) => ({
        ...this.crewOut(cr),
        members: this.rows('select * from crew_members where crew_id = ?', cr.id).map((m) => this.memberOut(m)),
        attendance: this.rows('select member_id, day, value from attendance where crew_id = ?', cr.id),
        payments: this.rows('select * from crew_payments where crew_id = ?', cr.id).map((p) => this.cpayOut(p)),
      })),
    };
    return { file: { name: `kaam-card-crews-${day}.json`, type: 'application/json; charset=utf-8', body: JSON.stringify(out, null, 2) } };
  },

  async accountDelete(c) {
    const a = this.auth(c, { noDemo: true });
    await this.checkPin(a.me, c.body.pin);
    const me = a.me;
    this.tx(() => {
      const owners = [me.id];
      if (me.kind === 'employer') {
        const kept = this.rows('select id from people where kept_by = ?', me.id).map((p) => p.id);
        owners.push(...kept);
        for (const cr of this.rows('select id from crews where owner_id = ?', me.id)) {
          this.run('delete from member_rates where member_id in (select id from crew_members where crew_id = ?)', cr.id);
          this.run('delete from attendance where crew_id = ?', cr.id);
          this.run('delete from crew_payments where crew_id = ?', cr.id);
          this.run('delete from crew_members where crew_id = ?', cr.id);
          this.run('update records set crew_id = null where crew_id = ?', cr.id);
          this.run('delete from crews where id = ?', cr.id);
        }
      }
      // A worker leaving: their row on each contractor's sheet stays, kept by the contractor as a person with no phone.
      if (me.kind === 'worker') {
        for (const m of this.rows('select m.*, cr.owner_id from crew_members m join crews cr on cr.id = m.crew_id where m.person_id = ?', me.id)) {
          const kid = U.randomId('u');
          this.run(`insert into people (id, space, kind, name, lang, work_type, kept_by, created_at) values (?, ?, 'worker', ?, ?, ?, ?, ?)`, kid, m.space, m.name, me.lang, m.work_type, m.owner_id, Date.now());
          this.run('update crew_members set person_id = ? where id = ?', kid, m.id);
          this.touch([m.owner_id], 'member', m.id, m.space);
        }
      }
      for (const pid of owners) {
        for (const r of this.rows('select id from records where worker_id = ?', pid)) {
          this.run('delete from record_versions where record_id = ?', r.id);
          this.run('delete from answers where record_id = ?', r.id);
          this.run('delete from confirm_items where record_id = ?', r.id);
          this.run('delete from records where id = ?', r.id);
        }
        this.run('delete from confirm_requests where worker_id = ?', pid);
        this.run('delete from payers where worker_id = ?', pid);
        this.run('delete from cards where worker_id = ?', pid);
        this.run('delete from devices where person_id = ?', pid);
        this.run('delete from codes where person_id = ?', pid);
        this.run('delete from restores where person_id = ?', pid);
        this.run('delete from changes where person_id = ?', pid);
        this.run('delete from ops where person_id = ?', pid);
        this.run('delete from people where id = ?', pid);
      }
      // Other workers keep the records this employer shared; the payer row stays but no longer links here.
      this.run('update payers set employer_id = null where employer_id = ?', me.id);
    });
    return { ok: true };
  },

  async demoStart(c) {
    this.limit('demo|' + c.ipKey, 60, DAY);
    this.limit('demo|all', 20000, DAY);
    const lang = U.oneOf(c.body.lang, 'lang', U.LANGS, 'hi');
    const space = U.randomId('d', 12);
    const now = Date.now();
    let out;
    this.tx(() => {
      this.run(`insert into spaces (id, kind, ip_key, created_at) values (?, 'demo', ?, ?)`, space, c.ipKey, now);
      out = seedDemo(this, space, lang, now, c.ua);
    });
    const people = {};
    for (const k of Object.keys(out.people)) people[k] = this.personOut(this.row('select * from people where id = ?', out.people[k]));
    return { space, people, tokens: out.tokens, deviceIds: out.deviceIds };
  },

  async demoLeave(c) {
    const a = this.auth(c);
    if (a.me.space === 'main') throw err(400, 'not_demo', 'This is not a sample.');
    this.deleteSpace(a.me.space);
    return { ok: true };
  },

  // Links workers sent to this employer, for workers who are linked to them through a crew sheet.
  async links(c) {
    const a = this.auth(c, { kind: 'employer' });
    this.origin = c.origin;
    const list = this.rows(`select cr.* from confirm_requests cr join payers p on p.id = cr.payer_id where p.employer_id = ? and cr.space = ? and cr.status in ('open','answered') and (cr.status = 'answered' or cr.expires_at > ?) order by cr.created_at desc limit 50`, a.me.id, a.me.space, Date.now());
    return {
      links: list.map((r) => {
        const w = this.row('select name from people where id = ?', r.worker_id);
        const n = this.row('select count(*) as n from confirm_items where request_id = ?', r.id).n;
        return { url: c.origin + '/c#' + T.signToken(this.linkKey, 'c', r.id), status: r.status, workerName: w ? w.name : '', createdAt: r.created_at, answeredAt: r.answered_at, count: n };
      }),
    };
  },
};

HANDLERS.demoLinks = HANDLERS.links;

async function joinOrClaim(c, kind) {
  const a = this.auth(c, { kind: 'worker' });
  const wait = this.over('codebad|' + c.ipKey, 10, HOUR);
  if (wait) throw slowDown(wait);
  const code = this.row('select * from codes where kind = ? and code_hash = ? and space = ?', kind, U.sha256hex(U.normaliseRecovery(c.body.code)), a.me.space);
  if (!code) { this.hit('codebad|' + c.ipKey, HOUR); throw err(404, 'code_bad', 'That code is not right.'); }
  if (code.used_at) throw err(410, 'code_used', 'This code was already used.');
  if (code.expires_at < Date.now()) throw err(410, 'code_expired', 'This code has expired. Ask for a new one.');
  const m = this.row('select * from crew_members where id = ?', code.member_id);
  if (!m) throw err(404, 'code_bad', 'That code is not right.');
  const crew = this.row('select * from crews where id = ?', m.crew_id);
  // A contractor cannot join their own crew from a second profile on the same phone to confirm their own weeks.
  if (a.device.browser_hash && this.row('select 1 as x from devices where person_id = ? and browser_hash = ?', crew.owner_id, a.device.browser_hash)) {
    throw err(403, 'own_crew', 'This code is from a crew sheet on this phone. Open it on the worker\'s own phone.');
  }
  let moved = 0;
  this.tx(() => {
    moved = this.linkMember(m, a.me);
    this.run('update codes set used_at = ? where id = ?', Date.now(), code.id);
  });
  const owner = this.row('select name from people where id = ?', crew.owner_id);
  return { moved, crew: { name: crew.name, owner: owner ? owner.name : '' }, member: { name: m.name } };
}
