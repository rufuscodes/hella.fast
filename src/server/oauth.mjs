import crypto from 'node:crypto';
import { CONFIG } from './config.mjs';

const OAUTH_STATE_COOKIE = 'hf_oauth_state';
const STATE_TTL_MS = 5 * 60_000;
const MAX_PENDING_STATES = 2000;

export class GoogleOAuthManager {
  constructor() {
    this.pending = new Map(); // state -> { verifier, redirectUri, expiresAt }
    this.cleanupTimer = setInterval(() => this.prune(), 60_000);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  isConfigured() {
    return Boolean(CONFIG.GOOGLE_CLIENT_ID && CONFIG.GOOGLE_CLIENT_SECRET);
  }

  getRedirectUri(req) {
    if (CONFIG.GOOGLE_REDIRECT_URI) return CONFIG.GOOGLE_REDIRECT_URI;
    const proto = CONFIG.SECURE_COOKIES ? 'https' : 'http';
    const host = req.headers.host || `localhost:${CONFIG.PORT}`;
    return `${proto}://${host}/api/auth/google/callback`;
  }

  createAuthorizationFlow(req) {
    if (!this.isConfigured()) {
      throw Object.assign(new Error('Google OAuth is not configured on this server.'), { statusCode: 503 });
    }

    if (this.pending.size >= MAX_PENDING_STATES) {
      this.prune();
      if (this.pending.size >= MAX_PENDING_STATES) {
        const oldest = this.pending.keys().next().value;
        if (oldest) this.pending.delete(oldest);
      }
    }

    const state = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = this.getRedirectUri(req);

    this.pending.set(state, {
      verifier,
      redirectUri,
      expiresAt: Date.now() + STATE_TTL_MS
    });

    const params = new URLSearchParams({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account'
    });

    const cookieParts = [
      `${OAUTH_STATE_COOKIE}=${state}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=300'
    ];
    if (CONFIG.SECURE_COOKIES) cookieParts.push('Secure');

    return {
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      stateCookie: cookieParts.join('; ')
    };
  }

  clearStateCookie() {
    const parts = [
      `${OAUTH_STATE_COOKIE}=`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=0'
    ];
    if (CONFIG.SECURE_COOKIES) parts.push('Secure');
    return parts.join('; ');
  }

  consumeState(queryState, cookieState) {
    if (typeof queryState !== 'string' || typeof cookieState !== 'string') return null;
    if (queryState.length < 20 || queryState.length !== cookieState.length) return null;

    const a = Buffer.from(queryState, 'utf8');
    const b = Buffer.from(cookieState, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const entry = this.pending.get(queryState);
    if (!entry) return null;
    this.pending.delete(queryState); // One-time use only!
    if (entry.expiresAt <= Date.now()) return null;
    return entry;
  }

  async exchangeCodeForProfile(code, { verifier, redirectUri }) {
    if (!this.isConfigured()) {
      throw Object.assign(new Error('Google OAuth is not configured.'), { statusCode: 503 });
    }
    if (typeof code !== 'string' || code.length < 4 || code.length > 2048) {
      throw Object.assign(new Error('Invalid authorization code.'), { statusCode: 400 });
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        client_secret: CONFIG.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier
      })
    });

    if (!tokenRes.ok) {
      throw Object.assign(new Error('Google token exchange failed.'), { statusCode: 502 });
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData?.access_token;
    if (typeof accessToken !== 'string' || !accessToken) {
      throw Object.assign(new Error('Google did not return an access token.'), { statusCode: 502 });
    }

    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!userRes.ok) {
      throw Object.assign(new Error('Failed to fetch Google user profile.'), { statusCode: 502 });
    }

    const profile = await userRes.json();
    if (!profile || typeof profile.sub !== 'string' || !profile.sub) {
      throw Object.assign(new Error('Invalid Google user profile.'), { statusCode: 502 });
    }
    if (profile.email_verified !== true || typeof profile.email !== 'string') {
      throw Object.assign(new Error('Google account email must be verified.'), { statusCode: 403 });
    }

    return {
      sub: profile.sub,
      email: profile.email.toLowerCase(),
      name: typeof profile.name === 'string' ? profile.name : profile.email.split('@')[0]
    };
  }

  prune() {
    const now = Date.now();
    for (const [k, v] of this.pending) {
      if (v.expiresAt <= now) this.pending.delete(k);
    }
  }

  destroy() {
    clearInterval(this.cleanupTimer);
    this.pending.clear();
  }
}

export { OAUTH_STATE_COOKIE };
