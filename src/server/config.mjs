import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

export const CONFIG = Object.freeze({
  HOST: process.env.HOST || '0.0.0.0',
  PORT: Number.parseInt(process.env.PORT || '4150', 10),
  NODE_ENV: process.env.NODE_ENV || 'development',
  TRUST_PROXY: process.env.TRUST_PROXY === '1',
  SECURE_COOKIES: process.env.SECURE_COOKIES === '1' || process.env.NODE_ENV === 'production',
  DB_PATH: process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'hella.fast.sqlite'),
  UPLOADS_DIR: process.env.UPLOADS_DIR || path.join(ROOT_DIR, 'data', 'uploads'),
  PUBLIC_DIR: path.join(ROOT_DIR, 'src', 'public'),
  MAX_HTTP_BODY_BYTES: 32 * 1024, // 32 KB strict cap for JSON APIs
  MAX_UPLOAD_BYTES: 2 * 1024 * 1024, // 2 MB strict cap for verified images
  MAX_TOTAL_UPLOADS: 200,
  MAX_WS_FRAME_BYTES: 8 * 1024,   // 8 KB strict cap
  MAX_WS_PER_IP: 12,
  MAX_TOTAL_WS: 2000,
  MAX_ROOMS: 500,
  MAX_SESSIONS_PER_USER: 10,
  SESSION_TTL_MS: 30 * 24 * 60 * 60 * 1000, // 30 days
  SESSION_COOKIE_NAME: 'hf_session',
  SCRYPT_N: 16384,
  SCRYPT_R: 8,
  SCRYPT_P: 1,
  SCRYPT_KEYLEN: 64,
  ADMIN_USERNAMES: (process.env.ADMIN_USERNAMES || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  ADMIN_EMAILS: (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  GOOGLE_CLIENT_ID: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  GOOGLE_CLIENT_SECRET: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
  GOOGLE_REDIRECT_URI: (process.env.GOOGLE_REDIRECT_URI || '').trim()
});
