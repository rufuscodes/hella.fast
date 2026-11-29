import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/index.mjs';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

test('comprehensive user profile, safe custom avatar upload, public profile card & 5-board leaderboards', async () => {
  const tmpUploads = await fs.mkdtemp(path.join(os.tmpdir(), 'hella-fast-avatars-'));
  const app = createApp({ dbPath: ':memory:', uploadsDir: tmpUploads });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Register user
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hella.fast' },
      body: JSON.stringify({ username: 'FillmoreAce', password: 'BayAreaProfilePass415!' })
    });
    assert.equal(reg.status, 201);
    const cookie = (reg.headers.get('set-cookie') || '').split(';')[0];

    // 2. Customize bio, neighborhood flair, favorite kit & preset avatar
    const profRes = await fetch(`${baseUrl}/api/me/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hella.fast', Cookie: cookie },
      body: JSON.stringify({
        bayHood: 'Oakland 510',
        bio: '90s MPC rhythm and 120 WPM sprints.',
        favoriteKit: 'rhodes',
        presetAvatar: 'preset:sax'
      })
    });
    assert.equal(profRes.status, 200);
    const profData = await profRes.json();
    assert.equal(profData.user.bayHood, 'Oakland 510');
    assert.equal(profData.user.avatarUrl, 'preset:sax');
    assert.equal(profData.user.favoriteKit, 'rhodes');

    // 3. Reject unsafe SVG avatar upload (415)
    const badAvatar = await fetch(`${baseUrl}/api/me/avatar`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'hella.fast', Cookie: cookie },
      body: '<svg onload="alert(1)"></svg>'
    });
    assert.equal(badAvatar.status, 415);

    // 4. Upload verified PNG custom avatar (200) & verify served safely
    const goodAvatar = await fetch(`${baseUrl}/api/me/avatar`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'hella.fast', Cookie: cookie },
      body: TINY_PNG
    });
    assert.equal(goodAvatar.status, 200);
    const avData = await goodAvatar.json();
    assert.match(avData.avatarUrl, /^\/uploads\/[a-f0-9]{32}\.png$/);

    const imgCheck = await fetch(`${baseUrl}${avData.avatarUrl}`);
    assert.equal(imgCheck.status, 200);
    assert.equal(imgCheck.headers.get('content-type'), 'image/png');

    // 5. Public profile endpoint returns custom avatar, flair, bio, career & achievements
    const pubRes = await fetch(`${baseUrl}/api/profile/FillmoreAce`);
    assert.equal(pubRes.status, 200);
    const pub = await pubRes.json();
    assert.equal(pub.user.username, 'FillmoreAce');
    assert.equal(pub.user.avatarUrl, avData.avatarUrl);
    assert.equal(pub.user.bayHood, 'Oakland 510');
    assert.ok(Array.isArray(pub.career.achievements));

    // 6. All 5 leaderboards (including 'points') return cleanly with avatar_url & bay_hood
    const lbRes = await fetch(`${baseUrl}/api/leaderboards`);
    assert.equal(lbRes.status, 200);
    const lb = await lbRes.json();
    assert.ok(Array.isArray(lb.leaderboards.desktop));
    assert.ok(Array.isArray(lb.leaderboards.mobile));
    assert.ok(Array.isArray(lb.leaderboards.daily));
    assert.ok(Array.isArray(lb.leaderboards.elo));
    assert.ok(Array.isArray(lb.leaderboards.points));
    assert.equal(lb.leaderboards.points[0].display_handle, 'FillmoreAce');
    assert.equal(lb.leaderboards.points[0].avatar_url, avData.avatarUrl);
    assert.equal(lb.leaderboards.points[0].bay_hood, 'Oakland 510');
  } finally {
    await app.close();
    await fs.rm(tmpUploads, { recursive: true, force: true });
  }
});
