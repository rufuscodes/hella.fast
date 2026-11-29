import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { CONFIG } from './config.mjs';

const scryptAsync = promisify(crypto.scrypt);

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self' ws: wss:",
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-DNS-Prefetch-Control': 'off',
  'X-Permitted-Cross-Domain-Policies': 'none'
});

export function applySecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(k, v);
  }
  if (CONFIG.SECURE_COOKIES) {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, CONFIG.SCRYPT_KEYLEN, {
    N: CONFIG.SCRYPT_N,
    r: CONFIG.SCRYPT_R,
    p: CONFIG.SCRYPT_P
  });
  return `scrypt$${CONFIG.SCRYPT_N}$${CONFIG.SCRYPT_R}$${CONFIG.SCRYPT_P}$${salt.toString('base64')}$${Buffer.from(derived).toString('base64')}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number.parseInt(parts[1], 10);
  const r = Number.parseInt(parts[2], 10);
  const p = Number.parseInt(parts[3], 10);
  if (
    !Number.isFinite(N) || N < 1024 || N > 131072 || (N & (N - 1)) !== 0 ||
    !Number.isFinite(r) || r < 1 || r > 16 ||
    !Number.isFinite(p) || p < 1 || p > 4
  ) {
    return false;
  }

  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (salt.length < 8 || expected.length < 16 || expected.length > 128) return false;

  const actual = Buffer.from(await scryptAsync(password, salt, expected.length, { N, r, p }));
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function generateRoomCode() {
  // Unambiguous uppercase alphanumeric (no O/0/I/1/L)
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

export function generateId(prefix = '') {
  const id = crypto.randomBytes(12).toString('base64url');
  return prefix ? `${prefix}_${id}` : id;
}

export function parseCookies(cookieHeader) {
  const map = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return map;
  const pairs = cookieHeader.split(';');
  for (let i = 0; i < pairs.length && i < 64; i++) {
    const idx = pairs[i].indexOf('=');
    if (idx === -1) continue;
    const key = pairs[i].slice(0, idx).trim();
    const val = pairs[i].slice(idx + 1).trim();
    if (key && key.length <= 64 && val.length <= 512) {
      map[key] = val;
    }
  }
  return map;
}

export function buildSessionCookie(token, maxAgeSeconds) {
  const parts = [
    `${CONFIG.SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (CONFIG.SECURE_COOKIES) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie() {
  const parts = [
    `${CONFIG.SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0'
  ];
  if (CONFIG.SECURE_COOKIES) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

const HOST_HEADER_RE = /^[a-zA-Z0-9.\-:[\]]{1,255}$/;

export function safeParseRequestUrl(req) {
  const host = req.headers.host || 'localhost';
  if (typeof host !== 'string' || !HOST_HEADER_RE.test(host)) {
    return null;
  }
  const rawUrl = req.url || '/';
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048 || rawUrl.includes('\0')) {
    return null;
  }
  try {
    return new URL(rawUrl, `http://${host}`);
  } catch {
    return null;
  }
}

export function getClientIp(req) {
  if (CONFIG.TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length > 0) {
      // Take the rightmost entry appended by our trusted reverse proxy (immune to client XFF spoofing)
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1].slice(0, 64);
      }
    }
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function verifyCsrfAndOrigin(req) {
  const method = req.method || 'GET';
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  // Require custom X-Requested-With header (browsers block cross-site custom headers without CORS)
  if (req.headers['x-requested-with'] !== 'hella.fast') {
    return false;
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const parsed = new URL(origin);
      if (parsed.host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function verifyWebSocketOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin) return true; // Non-browser clients / tests
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

// Strict input validators
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const HANDLE_RE = /^[a-zA-Z0-9_\-\s]{2,22}$/;
const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;

export function validateUsername(username) {
  if (typeof username !== 'string') return { ok: false, error: 'Username is required.' };
  const trimmed = username.trim();
  if (!USERNAME_RE.test(trimmed)) {
    return { ok: false, error: 'Username must be 3-20 characters (letters, numbers, underscore).' };
  }
  return { ok: true, value: trimmed };
}

export function validatePassword(password) {
  if (typeof password !== 'string') return { ok: false, error: 'Password is required.' };
  if (password.length < 10) {
    return { ok: false, error: 'Password must be at least 10 characters long.' };
  }
  if (password.length > 128) {
    return { ok: false, error: 'Password must be 128 characters or fewer.' };
  }
  return { ok: true, value: password };
}

export function sanitizeHandle(handle) {
  if (typeof handle !== 'string') return null;
  const cleaned = handle.replace(/[\r\n\t<>"]/g, '').trim().slice(0, 22);
  if (!HANDLE_RE.test(cleaned)) return null;
  return cleaned;
}

export function validateRoomCode(code) {
  if (typeof code !== 'string') return null;
  const upper = code.trim().toUpperCase();
  return ROOM_CODE_RE.test(upper) ? upper : null;
}

export function validateDeviceClass(deviceClass) {
  return deviceClass === 'mobile' ? 'mobile' : 'desktop';
}

export class SlidingWindowLimiter {
  constructor({ maxBuckets = 10000 } = {}) {
    this.buckets = new Map();
    this.maxBuckets = maxBuckets;
    this.cleanupTimer = setInterval(() => this.prune(), 60_000);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  check(key, limit, windowMs) {
    const now = Date.now();
    let entry = this.buckets.get(key);
    if (!entry) {
      if (this.buckets.size >= this.maxBuckets) {
        this.prune();
      }
      if (this.buckets.size >= this.maxBuckets) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) this.buckets.delete(oldestKey);
      }
      entry = { timestamps: [], windowMs };
      this.buckets.set(key, entry);
    }
    const cutoff = now - windowMs;
    const list = entry.timestamps;
    let firstValid = 0;
    while (firstValid < list.length && list[firstValid] <= cutoff) {
      firstValid++;
    }
    if (firstValid > 0) {
      list.splice(0, firstValid);
    }
    if (list.length >= limit) {
      return { allowed: false, retryAfterMs: Math.max(100, list[0] + windowMs - now) };
    }
    list.push(now);
    return { allowed: true, remaining: limit - list.length };
  }

  prune() {
    const now = Date.now();
    for (const [key, entry] of this.buckets) {
      const cutoff = now - entry.windowMs;
      if (entry.timestamps.length === 0 || entry.timestamps[entry.timestamps.length - 1] <= cutoff) {
        this.buckets.delete(key);
      }
    }
  }

  destroy() {
    clearInterval(this.cleanupTimer);
    this.buckets.clear();
  }
}
