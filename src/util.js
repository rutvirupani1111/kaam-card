// Small helpers shared by the Worker and the Store. Copied from pahunch, with pin() and paise() added.
// Hashing uses node:crypto so it runs synchronously inside a Durable Object transaction.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const LANGS = ['hi', 'gu', 'mr', 'en'];

// ---------- ids and tokens ----------

const B32 = 'abcdefghjkmnpqrstuvwxyz23456789'; // 31 symbols with no 0/o, 1/l/i look-alikes

export function randomId(prefix, length = 15) {
  const bytes = randomBytes(length);
  let out = prefix;
  for (let i = 0; i < length; i++) out += B32[bytes[i] % B32.length];
  return out;
}

export function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32) {
  return b64url(randomBytes(bytes));
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Recovery code: 16 digits in 4 groups, like 4821-0937-5562-1048 (about 53 bits). Digits only, so it is
// easy to write down and type on a number pad. Restore also needs the PIN, or a 7-day wait anyone signed
// in can stop, and wrong tries are limited. Codes made before (letters and digits) still work.
export function recoveryCode() {
  let s = '';
  while (s.replace(/-/g, '').length < 16) {
    const b = randomBytes(1)[0];
    if (b >= 250) continue; // keep the digits even
    s += String(b % 10);
    if (s.replace(/-/g, '').length % 4 === 0 && s.replace(/-/g, '').length < 16) s += '-';
  }
  return s;
}

// Short code read off a screen or a slip, like K7QM-2XPA (8 characters, 40 bits).
export function shortCode() {
  const bytes = randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) {
    s += CODE_ALPHABET[bytes[i] % 32];
    if (i === 3) s += '-';
  }
  return s;
}

export function normaliseRecovery(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL1]/g, 'L').slice(0, 32);
}

export function sha256hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function hmacHex(key, value) {
  return createHmac('sha256', key).update(String(value)).digest('hex');
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

// ---------- text validation ----------

// Control characters and bidi overrides are removed. ZWJ and ZWNJ stay: Hindi and Gujarati need them.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function charCount(s) {
  let n = 0;
  for (const _ of s) n++; // code points, so a Hindi letter with a matra counts as written
  return n;
}

// Returns the cleaned string, or throws a 400 with the field name and limits.
export function text(value, field, { min = 0, max, lines = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') throw badInput(field, 'type');
  let s = value.normalize('NFC').replace(CONTROL, '').replace(/\r\n?/g, '\n');
  s = lines ? s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (!/[^\s\u200B-\u200D\u2060\u00AD\u034F]/.test(s)) s = '';
  const n = charCount(s);
  if (n < min) throw badInput(field, min <= 1 ? 'required' : 'short', { min, max });
  if (max !== undefined && n > max) throw badInput(field, 'long', { min, max });
  return s;
}

export function oneOf(value, field, list, fallback) {
  if ((value === undefined || value === null || value === '') && fallback !== undefined) return fallback;
  if (!list.includes(value)) throw badInput(field, 'choice');
  return value;
}

export function int(value, field, min, max) {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && /^-?\d{1,12}$/.test(value.trim()) ? Number(value.trim()) : NaN);
  if (!Number.isInteger(n) || n < min || n > max) throw badInput(field, 'number', { min, max });
  return n;
}

export function bool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  return value === true || value === 'true' || value === '1' || value === 1;
}

// Indian mobile or landline, kept as typed digits with an optional leading +.
export function phone(value, field = 'phone', required = false) {
  const raw = text(value, field, { max: 20 });
  if (!raw) {
    if (required) throw badInput(field, 'required');
    return '';
  }
  // The same check the phone runs (KC_CORE.cleanPhone), so a number the phone takes is never refused here.
  const s = globalThis.KC_CORE ? globalThis.KC_CORE.cleanPhone(raw) : raw.replace(/[\s().-]/g, '');
  if (!s || !/^\+?\d{8,15}$/.test(s)) throw badInput(field, 'phone');
  return s;
}

export function ymd(value, field = 'date') {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw badInput(field, 'date');
  const d = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw badInput(field, 'date');
  return value;
}

// 4 to 6 digits, not all the same digit, not a straight run up or down (1234, 4321).
export function pin(value, field = 'pin') {
  const s = typeof value === 'string' ? value : (typeof value === 'number' ? String(value) : '');
  if (!/^\d{4,6}$/.test(s)) throw badInput(field, 'pin');
  return s;
}

export function weakPin(s) {
  if (/^(\d)\1+$/.test(s)) return true;
  let up = true, down = true;
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    if (d !== 1) up = false;
    if (d !== -1) down = false;
  }
  return up || down;
}

export function newPin(value, field = 'pin') {
  const s = pin(value, field);
  if (weakPin(s)) throw badInput(field, 'weak_pin');
  return s;
}

// Money is integer paise. max is in paise too.
export function paise(value, field, max, min = 0) {
  return int(value, field, min, max);
}

// ---------- errors ----------

export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const FIELD_MESSAGES = {
  required: (f) => `Please fill in ${f}.`,
  short: (f, x) => `${f} needs at least ${x.min} characters.`,
  long: (f, x) => `${f} can have up to ${x.max} characters.`,
  type: (f) => `${f} is not in the right form.`,
  choice: (f) => `Pick one of the options for ${f}.`,
  number: (f, x) => `${f} must be a number from ${x.min} to ${x.max}.`,
  phone: () => 'Enter a phone number with 10 digits, like 98200 12345.',
  date: () => 'Enter a real date.',
  pin: () => 'The PIN has 4 to 6 digits.',
  weak_pin: () => 'Pick a PIN that is harder to guess.',
};

export function badInput(field, reason, limits = {}) {
  const msg = (FIELD_MESSAGES[reason] || FIELD_MESSAGES.type)(field, limits);
  return new ApiError(400, 'invalid', msg, { field, reason, ...limits });
}

export function deviceLabel(ua) {
  ua = String(ua || '');
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  if (/iPhone|Android.*Mobile/i.test(ua)) return 'phone';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'computer';
  return 'phone';
}

// CSV cell that a spreadsheet never runs as a formula.
export function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
