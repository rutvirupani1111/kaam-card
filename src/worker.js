// Kaam Card API on Cloudflare Workers (free plan). Static pages come from public/; only /api/* runs this file.
export { Store } from './store.js';
export { Limiter } from './limiter.js';

// The main module may export only handlers and Durable Object classes, so this stays unexported.
const APP_VERSION = '0.1.0';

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

async function health(request, env) {
  const s = await store(env).health();
  return json({ ok: true, version: APP_VERSION, schema: s.schema });
}

const ROUTES = [
  ['GET', /^\/api\/health$/, health],
];

function errorResponse(err) {
  if (err instanceof ApiError) {
    const headers = err.status === 429 && err.extra.wait ? { 'Retry-After': String(err.extra.wait) } : {};
    return json({ error: { code: err.code, message: err.message, ...err.extra } }, err.status, headers);
  }
  console.error('unexpected', err && (err.stack || err.message));
  return json({ error: { code: 'server', message: 'Something went wrong on our side. Please try again.' } }, 500);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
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
