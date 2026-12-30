// Signed link tokens for confirm links (prefix "c"), payer copies ("r") and work cards ("k").
// token = base64url( id (9 random bytes) || first 16 bytes of HMAC-SHA256(link_key, prefix + "|" + id) )
// 25 bytes, 34 characters. Nothing about the token is stored: the server recomputes the HMAC to check it.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ID_BYTES = 9;
const MAC_BYTES = 16;
export const TOKEN_LENGTH = 34;

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) return null;
  const b = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return b;
}

function mac(key, prefix, idBytes) {
  return createHmac('sha256', Buffer.from(key, 'base64url')).update(prefix + '|' + b64urlEncode(idBytes)).digest().subarray(0, MAC_BYTES);
}

// A new random id, as the 12-character base64url string used as the row's primary key.
export function newTokenId() {
  return b64urlEncode(randomBytes(ID_BYTES));
}

export function newLinkKey() {
  return b64urlEncode(randomBytes(32));
}

export function signToken(key, prefix, id) {
  const idBytes = b64urlDecode(id);
  if (!idBytes || idBytes.length !== ID_BYTES) throw new Error('bad token id');
  return b64urlEncode(Buffer.concat([idBytes, mac(key, prefix, idBytes)]));
}

// Returns the id when the token is genuine for this prefix, else null. Constant-time compare.
export function readToken(key, prefix, token) {
  if (typeof token !== 'string' || token.length !== TOKEN_LENGTH) return null;
  const raw = b64urlDecode(token);
  if (!raw || raw.length !== ID_BYTES + MAC_BYTES) return null;
  const idBytes = raw.subarray(0, ID_BYTES);
  const given = raw.subarray(ID_BYTES);
  const want = mac(key, prefix, idBytes);
  if (!timingSafeEqual(given, want)) return null;
  // Reject non-canonical encodings so one id has exactly one token.
  if (b64urlEncode(raw) !== token) return null;
  return b64urlEncode(idBytes);
}
