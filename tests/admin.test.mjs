import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/index.mjs';
import { sniffSafeImage } from '../src/server/uploads.mjs';
import { GoogleOAuthManager } from '../src/server/oauth.mjs';

// Minimal valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

test('safe upload magic-byte sniffer allows verified PNG/JPEG/WEBP/GIF and blocks SVG/HTML/scripts', () => {
  assert.deepEqual(sniffSafeImage(TINY_PNG), { ext: 'png', mime: 'image/png' });
  assert.equal(sniffSafeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(sniffSafeImage(Buffer.from('<html><body>xss</body></html>')), null);
  assert.equal(sniffSafeImage(Buffer.from('plain text masquerading as image')), null);
});

test('Google OAuth PKCE state manager enforces one-time constant-time state verification', () => {
  const oauth = new GoogleOAuthManager();
  try {
    // Seed a pending state directly to test consumeState semantics independent of env vars
    const state = 'a'.repeat(36);
    oauth.pending.set(state, {
      verifier: 'v'.repeat(36),
      redirectUri: 'https://hella.fast/api/auth/google/callback',
      expiresAt: Date.now() + 60_000
    });

    // Wrong cookie state fails
    assert.equal(oauth.consumeState(state, 'b'.repeat(36)), null);
    // Correct match succeeds ONCE
    const ok = oauth.consumeState(state, state);
    assert.ok(ok && ok.verifier === 'v'.repeat(36));
    // Replay of same state fails!
    assert.equal(oauth.consumeState(state, state), null);
  } finally {
    oauth.destroy();
  }
});

test('admin RBAC, live settings, safe uploads, custom prompts, user ban & audit log E2E', async () => {
  const tmpUploads = await fs.mkdtemp(path.join(os.tmpdir(), 'hella-fast-uploads-'));
  const app = createApp({ dbPath: ':memory:', uploadsDir: tmpUploads });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. First registered account bootstraps as admin
    const regAdmin = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hella.fast' },
      body: JSON.stringify({ username: 'BayBoss', password: 'SuperStrongAdminPass415!' })
    });
    assert.equal(regAdmin.status, 201);
    const adminData = await regAdmin.json();
    assert.equal(adminData.user.role, 'admin');
    assert.equal(adminData.user.isAdmin, true);
    const adminCookie = (regAdmin.headers.get('set-cookie') || '').split(';')[0];

    // 2. Second registered account gets standard 'user' role and is blocked from /api/admin/*
    const regUser = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hella.fast' },
      body: JSON.stringify({ username: 'RegularTypist', password: 'StrongUserPass510!' })
    });
    assert.equal(regUser.status, 201);
    const userData = await regUser.json();
    assert.equal(userData.user.role, 'user');
    const userCookie = (regUser.headers.get('set-cookie') || '').split(';')[0];

    const denied = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: userCookie } });
    assert.equal(denied.status, 403);

    // 3. Admin updates live settings (announcement + 2x points multiplier)
    const setRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast',
        Cookie: adminCookie
      },
      body: JSON.stringify({
        announcement_banner: '🔥 Bay Area 2x Points Night!',
        points_multiplier: 2.0
      })
    });
    assert.equal(setRes.status, 200);
    const { settings } = await setRes.json();
    assert.equal(settings.points_multiplier, 2);
    assert.equal(settings.announcement_banner, '🔥 Bay Area 2x Points Night!');

    // 4. Safe image upload: SVG rejected (415), valid PNG accepted (201) & served sandboxed!
    const svgRes = await fetch(`${baseUrl}/api/admin/uploads`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'hella.fast',
        'X-Upload-Label': 'Sneaky SVG',
        'X-Upload-Slot': 'banner',
        Cookie: adminCookie
      },
      body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    });
    assert.equal(svgRes.status, 415);

    const pngRes = await fetch(`${baseUrl}/api/admin/uploads`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'hella.fast',
        'X-Upload-Label': 'Oakland Banner',
        'X-Upload-Slot': 'banner',
        Cookie: adminCookie
      },
      body: TINY_PNG
    });
    assert.equal(pngRes.status, 201);
    const { upload } = await pngRes.json();
    assert.match(upload.url, /^\/uploads\/[a-f0-9]{32}\.png$/);

    const servedImg = await fetch(`${baseUrl}${upload.url}`);
    assert.equal(servedImg.status, 200);
    assert.equal(servedImg.headers.get('content-type'), 'image/png');
    assert.equal(servedImg.headers.get('content-security-policy'), "default-src 'none'; sandbox");

    // 5. Custom prompt creation + audit log check
    const promptRes = await fetch(`${baseUrl}/api/admin/prompts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast',
        Cookie: adminCookie
      },
      body: JSON.stringify({
        category: 'bayarea',
        title: 'Bay Bridge Lights',
        bpm: 100,
        difficulty: 'medium',
        text: 'Twenty five thousand white LEDs shimmer across the Bay Bridge cables every clear San Francisco night.'
      })
    });
    assert.equal(promptRes.status, 201);

    // 6. Banning user immediately revokes their active session!
    const banRes = await fetch(`${baseUrl}/api/admin/users/${userData.user.id}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast',
        Cookie: adminCookie
      },
      body: JSON.stringify({ banned: true })
    });
    assert.equal(banRes.status, 200);

    const bannedMe = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: userCookie } });
    const bannedMeData = await bannedMe.json();
    assert.equal(bannedMeData.user, null);

    // 7. Admin overview contains audit trail & stats
    const ovRes = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: adminCookie } });
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.stats.users, 2);
    assert.equal(ov.stats.uploads, 1);
    assert.equal(ov.stats.customPrompts, 1);
    assert.ok(ov.auditLogs.length >= 4);
  } finally {
    await app.close();
    await fs.rm(tmpUploads, { recursive: true, force: true });
  }
});
