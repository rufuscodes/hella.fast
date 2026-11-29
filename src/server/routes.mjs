import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CONFIG } from './config.mjs';
import {
  applySecurityHeaders,
  buildSessionCookie,
  clearSessionCookie,
  generateSessionToken,
  getClientIp,
  hashPassword,
  hashToken,
  parseCookies,
  safeParseRequestUrl,
  sanitizeHandle,
  validateDeviceClass,
  validatePassword,
  validateUsername,
  verifyCsrfAndOrigin,
  verifyPassword
} from './security.mjs';
import {
  ACADEMY_LESSONS,
  CATEGORIES,
  TEXTING_THREADS,
  generateAdaptiveDrill,
  getDailyChallenge,
  getPromptById,
  getRandomPrompt,
  getRandomTextingThread
} from './packs.mjs';
import { verifyRunMetrics } from './anticheat.mjs';
import { calculateRunPoints } from './points.mjs';
import { handleAdminRoute } from './admin-routes.mjs';
import { isValidUploadFilename } from './uploads.mjs';
import { OAUTH_STATE_COOKIE } from './oauth.mjs';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
});

// Precomputed dummy scrypt hash to prevent username-enumeration timing attacks
let DUMMY_HASH_PROMISE = null;
function getDummyHash() {
  if (!DUMMY_HASH_PROMISE) {
    DUMMY_HASH_PROMISE = hashPassword('dummy-timing-shield-hella-fast-415-510');
  }
  return DUMMY_HASH_PROMISE;
}

async function readJsonBody(req) {
  const ctype = (req.headers['content-type'] || '').toLowerCase();
  if (ctype && !ctype.startsWith('application/json')) {
    throw Object.assign(new Error('Content-Type must be application/json'), { statusCode: 415 });
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > CONFIG.MAX_HTTP_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(Object.assign(new Error('Expected JSON object'), { statusCode: 400 }));
        }
        if (
          Object.prototype.hasOwnProperty.call(parsed, '__proto__') ||
          Object.prototype.hasOwnProperty.call(parsed, 'constructor') ||
          Object.prototype.hasOwnProperty.call(parsed, 'prototype')
        ) {
          return reject(Object.assign(new Error('Forbidden object key'), { statusCode: 400 }));
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Malformed JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('Request stream error'), { statusCode: 400 })));
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  applySecurityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

export function getRequestUser(req, db) {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[CONFIG.SESSION_COOKIE_NAME];
  if (!rawToken) return { user: null, tokenHash: null };
  const tokenHash = hashToken(rawToken);
  const user = db.getSessionUser(tokenHash);
  return { user, tokenHash };
}

export function createRequestHandler({ db, roomManager, rateLimiter, uploadStore, oauthManager }) {
  const publicRoot = path.resolve(CONFIG.PUBLIC_DIR);

  return async function handleRequest(req, res) {
    applySecurityHeaders(res);

    const ip = getClientIp(req);
    const rawUrl = req.url || '/';
    if (rawUrl.includes('\0') || /(?:^|\/)(?:\.\.|%2e%2e)(?:\/|$)/i.test(rawUrl)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    const url = safeParseRequestUrl(req);
    if (!url) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // Safe uploaded image serving (/uploads/<32-hex>.<png|jpg|webp|gif>)
    if (pathname.startsWith('/uploads/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }
      const fname = pathname.slice('/uploads/'.length);
      if (!isValidUploadFilename(fname) || !uploadStore) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const asset = await uploadStore.readVerifiedUpload(fname);
      if (!asset) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': asset.mime,
        'Content-Length': asset.content.length,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cache-Control': 'public, max-age=86400, immutable'
      });
      if (method === 'HEAD') res.end();
      else res.end(asset.content);
      return;
    }

    // API Routes
    if (pathname.startsWith('/api/')) {
      if (!verifyCsrfAndOrigin(req)) {
        return sendJson(res, 403, { error: 'CSRF or Origin check failed.' });
      }

      const apiLimit = rateLimiter.check(`api:${ip}`, 140, 60_000);
      if (!apiLimit.allowed) {
        return sendJson(res, 429, { error: 'Too many requests. Chill for a moment.' });
      }

      const { user, tokenHash } = getRequestUser(req, db);
      const settings = db.getSettings();

      try {
        // Admin API routes (/api/admin/*)
        if (pathname.startsWith('/api/admin/')) {
          return await handleAdminRoute({
            req,
            res,
            pathname,
            method,
            ip,
            user,
            db,
            uploadStore,
            oauthManager,
            roomManager,
            rateLimiter,
            readJsonBody,
            sendJson
          });
        }

        // Health check
        if (method === 'GET' && pathname === '/api/health') {
          return sendJson(res, 200, {
            ok: true,
            app: 'hella.fast',
            studio: 'rufus.codes',
            uptimeSec: Math.floor(process.uptime()),
            online: roomManager.getPublicSummary()
          });
        }

        // Bootstrap payload for instant SPA startup
        if (method === 'GET' && pathname === '/api/bootstrap') {
          const daily = getDailyChallenge();
          const googleReady = Boolean(oauthManager?.isConfigured() && settings.google_oauth_enabled);
          return sendJson(res, 200, {
            user,
            career: user ? db.getUserCareer(user.id) : null,
            settings: {
              site_name: settings.site_name,
              announcement_banner: settings.announcement_banner,
              banner_image_url: settings.banner_image_url,
              maintenance_mode: settings.maintenance_mode,
              allow_guest_play: settings.allow_guest_play,
              allow_registration: settings.allow_registration,
              points_multiplier: settings.points_multiplier,
              default_sound_kit: settings.default_sound_kit,
              google_oauth_ready: googleReady
            },
            keyStats: user ? db.getUserKeyStats(user.id) : [],
            history: user ? db.getUserHistory(user.id, 15) : [],
            categories: CATEGORIES,
            lessons: ACADEMY_LESSONS,
            textingThreads: TEXTING_THREADS.map((t) => ({
              id: t.id,
              title: t.title,
              sender: t.sender,
              count: t.messages.length
            })),
            daily,
            leaderboards: db.getLeaderboards(daily.dateKey),
            online: roomManager.getPublicSummary()
          });
        }

        // Google OAuth 2.0 + PKCE start
        if (method === 'GET' && pathname === '/api/auth/google/start') {
          if (!settings.google_oauth_enabled || !oauthManager?.isConfigured()) {
            return sendJson(res, 503, { error: 'Google Sign-In is not enabled on this server.' });
          }
          const rl = rateLimiter.check(`oauth_start:${ip}`, 15, 5 * 60_000);
          if (!rl.allowed) {
            return sendJson(res, 429, { error: 'Too many sign-in attempts. Wait a moment.' });
          }
          const flow = oauthManager.createAuthorizationFlow(req);
          res.writeHead(302, {
            Location: flow.authUrl,
            'Set-Cookie': flow.stateCookie,
            'Cache-Control': 'no-store'
          });
          res.end();
          return;
        }

        // Google OAuth 2.0 + PKCE callback
        if (method === 'GET' && pathname === '/api/auth/google/callback') {
          if (!settings.google_oauth_enabled || !oauthManager?.isConfigured()) {
            res.writeHead(302, { Location: '/?auth_error=google_disabled' });
            res.end();
            return;
          }
          const cookies = parseCookies(req.headers.cookie);
          const queryState = url.searchParams.get('state') || '';
          const code = url.searchParams.get('code') || '';
          const clearState = oauthManager.clearStateCookie();

          const verifiedFlow = oauthManager.consumeState(queryState, cookies[OAUTH_STATE_COOKIE]);
          if (!verifiedFlow || !code) {
            res.writeHead(302, {
              Location: '/?auth_error=invalid_state',
              'Set-Cookie': clearState
            });
            res.end();
            return;
          }

          try {
            const profile = await oauthManager.exchangeCodeForProfile(code, verifiedFlow);
            const result = db.findOrCreateGoogleUser(profile);
            if (result.banned || !result.user) {
              res.writeHead(302, {
                Location: '/?auth_error=account_suspended',
                'Set-Cookie': clearState
              });
              res.end();
              return;
            }
            if (tokenHash) db.deleteSession(tokenHash);
            const rawSession = generateSessionToken();
            db.createSession(hashToken(rawSession), result.user.id);
            const sessionCookie = buildSessionCookie(rawSession, Math.floor(CONFIG.SESSION_TTL_MS / 1000));
            res.writeHead(302, {
              Location: '/?auth=google_ok',
              'Set-Cookie': [clearState, sessionCookie]
            });
            res.end();
            return;
          } catch {
            res.writeHead(302, {
              Location: '/?auth_error=google_failed',
              'Set-Cookie': clearState
            });
            res.end();
            return;
          }
        }

        // Auth: Register
        if (method === 'POST' && pathname === '/api/auth/register') {
          if (!settings.allow_registration) {
            return sendJson(res, 403, { error: 'New registrations are currently paused by admin.' });
          }
          const rl = rateLimiter.check(`auth_reg:${ip}`, 6, 10 * 60_000);
          if (!rl.allowed) {
            return sendJson(res, 429, { error: 'Too many signups from this IP. Try again later.' });
          }
          const body = await readJsonBody(req);
          const uCheck = validateUsername(body.username);
          if (!uCheck.ok) return sendJson(res, 400, { error: uCheck.error });
          const pCheck = validatePassword(body.password);
          if (!pCheck.ok) return sendJson(res, 400, { error: pCheck.error });

          const existing = db.findUserByUsername(uCheck.value);
          if (existing) {
            return sendJson(res, 409, { error: 'That handle is already taken on hella.fast.' });
          }

          const passwordHash = await hashPassword(pCheck.value);
          const created = db.createUser({ username: uCheck.value, passwordHash });

          if (tokenHash) db.deleteSession(tokenHash);
          const rawSession = generateSessionToken();
          db.createSession(hashToken(rawSession), created.id);
          const cookie = buildSessionCookie(rawSession, Math.floor(CONFIG.SESSION_TTL_MS / 1000));

          return sendJson(res, 201, { user: created }, { 'Set-Cookie': cookie });
        }

        // Auth: Login
        if (method === 'POST' && pathname === '/api/auth/login') {
          const rl = rateLimiter.check(`auth_login:${ip}`, 10, 5 * 60_000);
          if (!rl.allowed) {
            return sendJson(res, 429, { error: 'Too many login attempts. Wait a few minutes.' });
          }
          const body = await readJsonBody(req);
          const uCheck = validateUsername(body.username);
          const password = typeof body.password === 'string' ? body.password : '';
          if (!uCheck.ok || !password) {
            return sendJson(res, 401, { error: 'Invalid username or password.' });
          }

          const userRl = rateLimiter.check(`auth_login_user:${uCheck.value.toLowerCase()}`, 15, 15 * 60_000);
          if (!userRl.allowed) {
            return sendJson(res, 429, { error: 'Account temporarily locked due to failed logins. Wait a few minutes.' });
          }

          const row = db.findUserByUsername(uCheck.value);
          const hashToCheck = row && row.password_hash !== 'oauth_google_only'
            ? row.password_hash
            : await getDummyHash();
          const valid = await verifyPassword(password, hashToCheck);

          if (!row || row.password_hash === 'oauth_google_only' || !valid) {
            return sendJson(res, 401, { error: 'Invalid username or password.' });
          }
          if (row.is_banned) {
            return sendJson(res, 403, { error: 'This account has been suspended.' });
          }

          if (tokenHash) db.deleteSession(tokenHash);
          const rawSession = generateSessionToken();
          db.createSession(hashToken(rawSession), row.id);
          const cookie = buildSessionCookie(rawSession, Math.floor(CONFIG.SESSION_TTL_MS / 1000));
          const publicUser = db.getUserPublic(row.id);

          return sendJson(
            res,
            200,
            {
              user: publicUser,
              keyStats: db.getUserKeyStats(row.id),
              history: db.getUserHistory(row.id, 15)
            },
            { 'Set-Cookie': cookie }
          );
        }

        // Auth: Logout
        if (method === 'POST' && pathname === '/api/auth/logout') {
          if (tokenHash) db.deleteSession(tokenHash);
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
        }

        // Current profile
        if (method === 'GET' && pathname === '/api/me') {
          if (!user) return sendJson(res, 200, { user: null, career: null, keyStats: [], history: [] });
          return sendJson(res, 200, {
            user,
            career: db.getUserCareer(user.id),
            keyStats: db.getUserKeyStats(user.id),
            history: db.getUserHistory(user.id, 25)
          });
        }

        // Update current user's profile (bio, bayHood, favoriteKit, or preset avatar)
        if (method === 'POST' && pathname === '/api/me/profile') {
          if (!user) return sendJson(res, 401, { error: 'Sign in to customize your profile.' });
          const body = await readJsonBody(req);
          let updated = db.updateUserProfile(user.id, {
            bio: body.bio,
            bayHood: body.bayHood,
            favoriteKit: body.favoriteKit
          });

          if (typeof body.presetAvatar === 'string') {
            const allowedPresets = new Set([
              '',
              'preset:train',
              'preset:bridge',
              'preset:sax',
              'preset:vinyl',
              'preset:coupe',
              'preset:rocket',
              'preset:fire',
              'preset:crown'
            ]);
            if (allowedPresets.has(body.presetAvatar)) {
              const resAvatar = db.setUserAvatar(user.id, body.presetAvatar);
              updated = resAvatar.user;
              if (resAvatar.previousAvatarUrl.startsWith('/uploads/') && uploadStore) {
                const oldName = resAvatar.previousAvatarUrl.slice('/uploads/'.length);
                await uploadStore.deleteUpload(oldName);
              }
            }
          }

          return sendJson(res, 200, {
            user: updated,
            career: db.getUserCareer(user.id)
          });
        }

        // Safe custom avatar image upload for authenticated users (max 512 KB, magic-byte verified)
        if (method === 'POST' && pathname === '/api/me/avatar') {
          if (!user) return sendJson(res, 401, { error: 'Sign in to upload a custom avatar.' });
          const avRl = rateLimiter.check(`user_avatar:${user.id}`, 6, 10 * 60_000);
          if (!avRl.allowed) {
            return sendJson(res, 429, { error: 'Avatar upload limit reached. Try again in a few minutes.' });
          }
          const maxAvatarBytes = 512 * 1024;
          const rawBuf = await new Promise((resolve, reject) => {
            let size = 0;
            const chunks = [];
            req.on('data', (chunk) => {
              size += chunk.length;
              if (size > maxAvatarBytes) {
                reject(Object.assign(new Error('Avatar must be 512 KB or smaller.'), { statusCode: 413 }));
                req.destroy();
                return;
              }
              chunks.push(chunk);
            });
            req.on('end', () => resolve(Buffer.concat(chunks)));
            req.on('error', () => reject(Object.assign(new Error('Upload stream error.'), { statusCode: 400 })));
          });

          const saved = await uploadStore.saveVerifiedImage(rawBuf);
          const nextUrl = `/uploads/${saved.storedName}`;
          const { user: updated, previousAvatarUrl } = db.setUserAvatar(user.id, nextUrl);

          // Remove previous user-uploaded avatar file cleanly from disk
          if (previousAvatarUrl.startsWith('/uploads/')) {
            const oldName = previousAvatarUrl.slice('/uploads/'.length);
            await uploadStore.deleteUpload(oldName);
          }

          return sendJson(res, 200, {
            avatarUrl: nextUrl,
            user: updated,
            career: db.getUserCareer(user.id)
          });
        }

        // Public player profile card lookup (/api/profile/:username)
        const profileMatch = pathname.match(/^\/api\/profile\/([a-zA-Z0-9_]{3,20})$/);
        if (method === 'GET' && profileMatch) {
          const pubProfile = db.getPublicProfileByUsername(profileMatch[1]);
          if (!pubProfile) return sendJson(res, 404, { error: 'Player profile not found.' });
          return sendJson(res, 200, pubProfile);
        }

        // Random prompt (merges built-in packs + enabled admin custom prompts)
        if (method === 'GET' && pathname === '/api/prompt') {
          const category = url.searchParams.get('category') || 'all';
          const custom = db.listCustomPrompts(false).filter((p) => category === 'all' || p.category === category);
          if (custom.length > 0 && crypto.randomInt(0, 3) === 0) {
            return sendJson(res, 200, { prompt: custom[crypto.randomInt(0, custom.length)] });
          }
          return sendJson(res, 200, { prompt: getRandomPrompt(category) });
        }

        // Daily challenge
        if (method === 'GET' && pathname === '/api/daily') {
          const daily = getDailyChallenge();
          return sendJson(res, 200, {
            daily,
            leaderboard: db.getLeaderboards(daily.dateKey).daily
          });
        }

        // Speed texting thread
        if (method === 'GET' && pathname === '/api/texting/thread') {
          const id = url.searchParams.get('id');
          return sendJson(res, 200, { thread: getRandomTextingThread(id) });
        }

        // Adaptive weak-key drill (Mavis Beacon Academy)
        if (method === 'GET' && pathname === '/api/academy/adaptive') {
          let weakKeys = [];
          if (user) {
            const stats = db.getUserKeyStats(user.id);
            weakKeys = stats
              .filter((s) => /^[a-z]$/.test(s.key) && s.hits + s.misses >= 2)
              .sort((a, b) => a.accuracy - b.accuracy || b.avgLatencyMs - a.avgLatencyMs)
              .slice(0, 6)
              .map((s) => s.key);
          }
          const queryKeys = url.searchParams.get('keys');
          if (weakKeys.length === 0 && queryKeys) {
            weakKeys = queryKeys.split(',').slice(0, 6);
          }
          return sendJson(res, 200, { drill: generateAdaptiveDrill(weakKeys) });
        }

        // Submit verified solo / texting / academy / endless / daily run
        if (method === 'POST' && pathname === '/api/runs') {
          const runRl = rateLimiter.check(`runs:${ip}`, 15, 60_000);
          if (!runRl.allowed) {
            return sendJson(res, 429, { error: 'Too many run submissions. Take a breath!' });
          }
          const body = await readJsonBody(req);
          const allowedModes = new Set(['solo', 'texting', 'academy', 'daily', 'endless']);
          const mode = allowedModes.has(body.mode) ? body.mode : 'solo';
          const deviceClass = validateDeviceClass(body.deviceClass);
          const promptId = typeof body.promptId === 'string' ? body.promptId.slice(0, 48) : 'custom';
          const category = typeof body.category === 'string' ? body.category.slice(0, 24) : mode;

          // Strictly resolve canonical text server-side so clients cannot forge massive custom prompts for points
          let expectedText = '';
          let dailyKey = null;

          if (mode === 'daily') {
            const daily = getDailyChallenge();
            expectedText = daily.text;
            dailyKey = daily.dateKey;
          } else if (mode === 'texting') {
            const thread = getRandomTextingThread(promptId);
            expectedText = thread.messages.map((m) => m.reply).join(' ');
          } else {
            const known = getPromptById(promptId) || db.getCustomPromptById(promptId);
            if (known) {
              expectedText = known.text;
            } else if (
              mode === 'academy' &&
              promptId.startsWith('adaptive_') &&
              typeof body.promptText === 'string' &&
              body.promptText.length >= 20 &&
              body.promptText.length <= 260
            ) {
              expectedText = body.promptText;
            }
          }

          if (!expectedText) {
            return sendJson(res, 400, { error: 'Unknown or unverified prompt.' });
          }

          const verification = verifyRunMetrics({
            expectedText,
            correctChars: body.correctChars,
            totalKeystrokes: body.totalKeystrokes,
            errorCount: body.errorCount,
            elapsedMs: body.elapsedMs,
            deviceClass,
            intervalsMs: body.intervalsMs,
            maxWpmDesktop: settings.max_wpm_desktop,
            maxWpmMobile: settings.max_wpm_mobile
          });

          if (!verification.valid) {
            return sendJson(res, 400, { error: 'Invalid run telemetry.', reasons: verification.reasons });
          }

          const handle = user
            ? user.username
            : (sanitizeHandle(body.handle) || 'BayGuest');

          const safeCorrect = Math.max(0, Math.min(expectedText.length, Math.floor(Number(body.correctChars) || 0)));
          const maxComboCap = mode === 'endless' ? 5000 : safeCorrect;
          const maxCombo = Math.max(0, Math.min(maxComboCap, Math.floor(Number(body.maxCombo) || 0)));
          const pointsBreakdown = calculateRunPoints({
            correctChars: safeCorrect,
            wpm: verification.wpm,
            accuracy: verification.accuracy,
            maxCombo,
            mode,
            verified: verification.verified,
            pointsMultiplier: settings.points_multiplier
          });

          const saved = db.recordRun({
            userId: user ? user.id : null,
            displayHandle: handle,
            mode,
            deviceClass,
            promptId,
            category,
            wpm: verification.wpm,
            rawWpm: verification.rawWpm,
            accuracy: verification.accuracy,
            maxCombo,
            points: pointsBreakdown.totalPoints,
            elapsedMs: Number(body.elapsedMs),
            verified: verification.verified,
            flagReasons: verification.reasons,
            dailyKey
          });

          if (user && body.keyStats) {
            db.recordKeyStats(user.id, body.keyStats);
          }

          const updatedUser = user ? db.getUserPublic(user.id) : null;
          const daily = getDailyChallenge();

          return sendJson(res, 201, {
            runId: saved.id,
            wpm: verification.wpm,
            rawWpm: verification.rawWpm,
            accuracy: verification.accuracy,
            points: pointsBreakdown.totalPoints,
            pointsBreakdown,
            verified: verification.verified,
            reasons: verification.reasons,
            user: updatedUser,
            keyStats: user ? db.getUserKeyStats(user.id) : [],
            leaderboards: db.getLeaderboards(daily.dateKey)
          });
        }

        // Leaderboards
        if (method === 'GET' && pathname === '/api/leaderboards') {
          const daily = getDailyChallenge();
          return sendJson(res, 200, {
            dailyKey: daily.dateKey,
            leaderboards: db.getLeaderboards(daily.dateKey)
          });
        }

        return sendJson(res, 404, { error: 'API endpoint not found.' });
      } catch (err) {
        const status = err.statusCode || 500;
        const message = status >= 500 ? 'Internal server error.' : err.message;
        return sendJson(res, status, { error: message });
      }
    }

    // Static asset serving (strictly locked inside src/public)
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let safeRel = pathname === '/' ? '/index.html' : pathname;
    try {
      safeRel = decodeURIComponent(safeRel);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    // Block null bytes and hidden dotfiles
    if (safeRel.includes('\0') || safeRel.includes('..')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const fullPath = path.resolve(publicRoot, `.${safeRel}`);
    if (!fullPath.startsWith(publicRoot + path.sep) && fullPath !== path.join(publicRoot, 'index.html')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      const [realRoot, realTarget] = await Promise.all([
        fs.realpath(publicRoot),
        fs.realpath(fullPath)
      ]);
      if (!realTarget.startsWith(realRoot + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      const stat = await fs.stat(realTarget);
      if (!stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(realTarget).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const content = await fs.readFile(realTarget);
      const cacheHeader = (CONFIG.NODE_ENV !== 'production' || ext === '.html')
        ? 'no-cache'
        : 'public, max-age=3600';
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': content.length,
        'Cache-Control': cacheHeader
      });
      if (method === 'HEAD') res.end();
      else res.end(content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  };
}
