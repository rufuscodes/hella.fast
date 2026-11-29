import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server/index.mjs';

async function startTestServer() {
  const app = createApp({ dbPath: ':memory:' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  return {
    app,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`
  };
}

function nextWsMessage(ws, predicate = () => true, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), timeoutMs);
    const handler = (ev) => {
      const msg = JSON.parse(ev.data);
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.removeEventListener('message', handler);
        resolve(msg);
      }
    };
    ws.addEventListener('message', handler);
  });
}

test('full HTTP security, auth, leaderboards, academy, texting, and WS multiplayer flow', async () => {
  const { app, baseUrl, wsUrl } = await startTestServer();

  try {
    // 1. Security headers + HTML shell
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.ok(homeRes.headers.get('content-security-policy')?.includes("default-src 'self'"));
    assert.equal(homeRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff');

    // 2. Raw path traversal blocked over the wire
    const { port } = app.server.address();
    const travStatus = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/%2e%2e/package.json', method: 'GET' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(travStatus, 403);

    // 3. CSRF header enforced on POST
    const csrfRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'attacker', password: 'longpassword123' })
    });
    assert.equal(csrfRes.status, 403);

    // 4. Register account + HttpOnly SameSite=Strict cookie
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast'
      },
      body: JSON.stringify({ username: 'OaklandKing', password: 'BayAreaPassword1994!' })
    });
    assert.equal(regRes.status, 201);
    const setCookie = regRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));
    const sessionCookie = setCookie.split(';')[0];

    const regData = await regRes.json();
    assert.equal(regData.user.username, 'OaklandKing');
    assert.equal(regData.user.elo, 1000);

    // 5. Submit verified desktop solo run & mobile speed texting run
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Cookie: sessionCookie }
    });
    const boot = await bootRes.json();
    assert.equal(boot.user.username, 'OaklandKing');
    assert.ok(boot.lessons.length >= 6);
    assert.ok(boot.daily.dateKey);

    const humanIntervals = Array.from({ length: 35 }, (_, i) => 115 + ((i * 29) % 55));

    // Daily run (Desktop)
    const dailyRunRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast',
        Cookie: sessionCookie
      },
      body: JSON.stringify({
        mode: 'daily',
        deviceClass: 'desktop',
        promptId: boot.daily.promptId,
        category: boot.daily.category,
        correctChars: boot.daily.text.length,
        totalKeystrokes: boot.daily.text.length + 2,
        errorCount: 2,
        maxCombo: 48,
        elapsedMs: 26_000,
        intervalsMs: humanIntervals,
        keyStats: {
          q: { hits: 2, misses: 3, totalLatencyMs: 600 },
          z: { hits: 1, misses: 4, totalLatencyMs: 400 }
        }
      })
    });
    assert.equal(dailyRunRes.status, 201);
    const dailyRun = await dailyRunRes.json();
    assert.equal(dailyRun.verified, true);
    assert.ok(dailyRun.wpm > 40);
    assert.ok(dailyRun.points > 1000);
    assert.equal(dailyRun.pointsBreakdown.totalPoints, dailyRun.points);
    assert.equal(dailyRun.user.totalPoints, dailyRun.points);

    // Mobile Speed Texting run (separate mobile leaderboard!)
    const threadRes = await fetch(`${baseUrl}/api/texting/thread?id=txt_bart`);
    const { thread } = await threadRes.json();
    const canonicalReply = thread.messages.map((m) => m.reply).join(' ');

    const txtRunRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast',
        Cookie: sessionCookie
      },
      body: JSON.stringify({
        mode: 'texting',
        deviceClass: 'mobile',
        promptId: thread.id,
        category: 'texting',
        correctChars: canonicalReply.length,
        totalKeystrokes: canonicalReply.length + 1,
        errorCount: 1,
        maxCombo: 40,
        elapsedMs: 32_000,
        intervalsMs: humanIntervals
      })
    });
    assert.equal(txtRunRes.status, 201);
    const txtRun = await txtRunRes.json();
    assert.equal(txtRun.verified, true);
    assert.equal(txtRun.leaderboards.desktop.length, 1);
    assert.equal(txtRun.leaderboards.mobile.length, 1);
    assert.equal(txtRun.leaderboards.daily.length, 1);

    // 6. Adaptive Weak-Key Drill targets q and z from recorded telemetry!
    const adaptiveRes = await fetch(`${baseUrl}/api/academy/adaptive`, {
      headers: { Cookie: sessionCookie }
    });
    const { drill } = await adaptiveRes.json();
    assert.ok(drill.focus.includes('q') || drill.focus.includes('z'));
    assert.ok(drill.text.length > 40);

    // 7. Real-time WebSocket Multiplayer Private Room test (2 clients)
    const ws1 = new WebSocket(wsUrl);
    const ws2 = new WebSocket(wsUrl);

    const w1Welcome = await nextWsMessage(ws1, (m) => m.type === 'welcome');
    const w2Welcome = await nextWsMessage(ws2, (m) => m.type === 'welcome');
    assert.ok(w1Welcome.playerId && w2Welcome.playerId);

    const roomCreatedP = nextWsMessage(ws1, (m) => m.type === 'room_state');
    ws1.send(JSON.stringify({ type: 'create_room', mode: 'race', isPrivate: true, handle: 'BayHost' }));
    const createdState = await roomCreatedP;
    const roomCode = createdState.room.code;
    assert.equal(roomCode.length, 6);

    const p2JoinedP = nextWsMessage(ws2, (m) => m.type === 'room_state' && m.room.players.length === 2);
    ws2.send(JSON.stringify({ type: 'join_room', code: roomCode, handle: 'FillmoreGuest' }));
    const joinedState = await p2JoinedP;
    assert.equal(joinedState.room.players.length, 2);

    const countdownP = nextWsMessage(ws1, (m) => m.type === 'countdown');
    ws1.send(JSON.stringify({ type: 'start_match' }));
    const countdownMsg = await countdownP;
    assert.equal(countdownMsg.round, 1);

    ws1.close();
    ws2.close();
  } finally {
    await app.close();
  }
});
