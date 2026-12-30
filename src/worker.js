// Kaam Card API on Cloudflare Workers (free plan). Static pages come from public/; only /api/* runs this file.
export { Store } from './store.js';
export { Limiter } from './limiter.js';
export { Hasher } from './hasher.js';

// The main module may export only handlers and Durable Object classes, so this stays unexported.
const APP_VERSION = '1.1.0';
const MAX_BODY = 256 * 1024;

const API_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...API_HEADERS, ...headers } });
}

const notFound = () => new ApiError(404, 'not_found', 'We could not find this.');
const forbidden = (msg = 'You do not have access to this.') => new ApiError(403, 'forbidden', msg);

function slowDown(wait) {
  const mins = Math.max(1, Math.ceil(wait / 60));
  return new ApiError(429, 'slow_down', `Too many tries. Please wait ${mins} minute${mins === 1 ? '' : 's'} and try again.`, { wait });
}

function store(env) {
  return env.STORE.get(env.STORE.idFromName('main'));
}

// ---------- flood guard ----------

// Limits count an IPv6 address by its /64 network: one phone or home line gets a whole /64, so counting
// single addresses would let one person rotate through millions of them.
function ipPrefix(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : (tail ? tail.split(':') : []);
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '') || '0').join(':') + '::/64';
}

// First a local count in this Worker instance (free, catches a burst that lands on one machine), then
// the shared count in a Limiter Durable Object. If the Limiter cannot be reached the request goes on:
// a guard must not take the app down.
const LOCAL_WINDOW_MS = 10000;
const LOCAL_MAX = 150;
const localHits = new Map();
function localFlood(key) {
  const now = Date.now();
  let e = localHits.get(key);
  if (!e || now - e.start > LOCAL_WINDOW_MS) {
    if (localHits.size > 5000) for (const [k, v] of localHits) if (now - v.start > LOCAL_WINDOW_MS) localHits.delete(k);
    e = { start: now, n: 0 };
    localHits.set(key, e);
  }
  e.n++;
  return e.n > LOCAL_MAX;
}

let floodWarned = false;
async function flood(request, env) {
  const key = ipPrefix(request.headers.get('cf-connecting-ip') || '0.0.0.0');
  if (localFlood(key)) throw slowDown(Math.ceil(LOCAL_WINDOW_MS / 1000));
  const ns = env.LIMITER;
  if (!ns) return;
  let res;
  try {
    res = await ns.get(ns.idFromName('l' + (key.charCodeAt(key.length - 1) % 8))).fetch('https://limiter/', { method: 'POST', headers: { 'x-key': key } });
  } catch (err) {
    if (!floodWarned) { floodWarned = true; console.error('flood guard unreachable', err && err.message); }
    return;
  }
  if (res.status === 429) throw slowDown(Number(res.headers.get('retry-after')) || 60);
}

// ---------- routes ----------

// Public, so it says only that the app and its database answer. Schema and size stay in the logs.
async function health(request, env) {
  await store(env).health();
  return json({ ok: true, version: APP_VERSION });
}

async function readBody(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) throw new ApiError(413, 'too_big', 'This is too big to send.');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ApiError(413, 'too_big', 'This is too big to send.');
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    throw new ApiError(400, 'invalid', 'Bad request.');
  }
}

function bearer(request) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{20,100})$/);
  return m ? m[1] : null;
}

// Every route is one Store call. The Store checks the token, the limits and the input.
function toStore(name) {
  return async (request, env) => {
    const body = request.method === 'GET' ? {} : await readBody(request);
    const url = new URL(request.url);
    const res = await store(env).api(name, {
      body, token: bearer(request), ip: ipPrefix(request.headers.get('cf-connecting-ip') || '0.0.0.0'),
      ua: request.headers.get('user-agent') || '', origin: env.APP_ORIGIN, query: Object.fromEntries(url.searchParams),
    });
    if (res.error) {
      const headers = res.status === 429 && res.error.wait ? { 'Retry-After': String(res.error.wait) } : {};
      return json({ error: res.error }, res.status, headers);
    }
    if (res.body && res.body.file) {
      const f = res.body.file;
      return new Response(f.body, { status: 200, headers: { ...API_HEADERS, 'Content-Type': f.type, 'Content-Disposition': `attachment; filename="${f.name}"` } });
    }
    return json(res.body, res.status || 200);
  };
}

const ROUTES = [
  ['GET', /^\/api\/health$/, health],
  ['POST', /^\/api\/account$/, toStore('account')],
  ['POST', /^\/api\/account\/delete$/, toStore('accountDelete')],
  ['POST', /^\/api\/pin\/check$/, toStore('pinCheck')],
  ['POST', /^\/api\/pin\/change$/, toStore('pinChange')],
  ['POST', /^\/api\/recovery\/new$/, toStore('recoveryNew')],
  ['GET', /^\/api\/devices$/, toStore('devices')],
  ['POST', /^\/api\/devices\/remove$/, toStore('devicesRemove')],
  ['POST', /^\/api\/devices\/signout-others$/, toStore('devicesSignOutOthers')],
  ['POST', /^\/api\/device\/code$/, toStore('deviceCode')],
  ['POST', /^\/api\/device\/link$/, toStore('deviceLink')],
  ['POST', /^\/api\/restore$/, toStore('restore')],
  ['POST', /^\/api\/restore\/slow$/, toStore('restoreSlow')],
  ['POST', /^\/api\/restore\/slow\/finish$/, toStore('restoreSlowFinish')],
  ['POST', /^\/api\/restore\/stop$/, toStore('restoreStop')],
  ['POST', /^\/api\/sync$/, toStore('sync')],
  ['POST', /^\/api\/confirm\/ask$/, toStore('confirmAsk')],
  ['POST', /^\/api\/confirm\/cancel$/, toStore('confirmCancel')],
  ['POST', /^\/api\/confirm\/view$/, toStore('confirmView')],
  ['POST', /^\/api\/confirm\/answer$/, toStore('confirmAnswer')],
  ['POST', /^\/api\/confirm\/undo$/, toStore('confirmUndo')],
  ['POST', /^\/api\/confirm\/hire-again$/, toStore('confirmHireAgain')],
  ['POST', /^\/api\/confirm\/stop$/, toStore('confirmStop')],
  ['POST', /^\/api\/receipt\/view$/, toStore('receiptView')],
  ['POST', /^\/api\/card$/, toStore('card')],
  ['POST', /^\/api\/card\/stop$/, toStore('cardStop')],
  ['POST', /^\/api\/card\/view$/, toStore('cardView')],
  ['POST', /^\/api\/crew\/invite$/, toStore('crewInvite')],
  ['POST', /^\/api\/crew\/join$/, toStore('crewJoin')],
  ['POST', /^\/api\/claim\/code$/, toStore('claimCode')],
  ['POST', /^\/api\/claim$/, toStore('claim')],
  ['GET', /^\/api\/export$/, toStore('exportData')],
  ['POST', /^\/api\/demo\/start$/, toStore('demoStart')],
  ['POST', /^\/api\/demo\/leave$/, toStore('demoLeave')],
  ['POST', /^\/api\/demo\/links$/, toStore('demoLinks')],
  ['POST', /^\/api\/links$/, toStore('links')],
];

function errorResponse(err) {
  if (err instanceof ApiError) {
    const headers = err.status === 429 && err.extra.wait ? { 'Retry-After': String(err.extra.wait) } : {};
    return json({ error: { code: err.code, message: err.message, ...err.extra } }, err.status, headers);
  }
  console.error('unexpected', err && (err.stack || err.message));
  return json({ error: { code: 'server', message: 'Something went wrong on our side. Please try again.' } }, 500);
}

// The 404 page is a file in public/, so asking for it by name would answer 200 and tell crawlers and
// link checkers the address is real. wrangler.jsonc sends these paths here so they answer 404.
const NOT_FOUND_PAGE = new Set(['/404', '/404/', '/404.html']);
async function notFoundPage(request, env) {
  const page = await env.ASSETS.fetch(new Request(new URL('/404', request.url)));
  const headers = new Headers(page.headers);
  headers.delete('etag');
  return new Response(request.method === 'HEAD' ? null : page.body, { status: 404, statusText: 'Not Found', headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (NOT_FOUND_PAGE.has(path)) return notFoundPage(request, env);
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      await flood(request, env);
      const method = request.method === 'HEAD' ? 'GET' : request.method;
      if (method !== 'GET') {
        // Changes only from our own pages: the custom header forces a CORS preflight that we never allow.
        const site = request.headers.get('sec-fetch-site');
        const origin = request.headers.get('origin');
        if (request.headers.get('x-kaam') !== '1' || (site && site !== 'same-origin' && site !== 'none') || (origin && origin !== env.APP_ORIGIN)) {
          throw forbidden('This request did not come from Kaam Card.');
        }
      }
      let pathMatched = false;
      for (const [m, re, fn] of ROUTES) {
        const match = path.match(re);
        if (!match) continue;
        pathMatched = true;
        if (m !== method) continue;
        return await fn(request, env, match.slice(1));
      }
      throw pathMatched ? new ApiError(405, 'method', 'Not allowed.') : notFound();
    } catch (err) {
      return errorResponse(err);
    }
  },
};
