import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { createApp } from '../src/server/index.mjs';
import { SlidingWindowLimiter, verifyPassword } from '../src/server/security.mjs';

async function startServer() {
  const app = createApp({ dbPath: ':memory:' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  return { app, port, baseUrl: `http://127.0.0.1:${port}` };
}

test('hardening: blocks forged custom promptText, prototype pollution, bad content-type, oversized body, and bad Host header', async () => {
  const { app, port, baseUrl } = await startServer();
  try {
    // 1. Forged custom promptText for point farming must be rejected (400)
    const forgeRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast'
      },
      body: JSON.stringify({
        mode: 'solo',
        promptId: 'forged_mega_points',
        promptText: 'a'.repeat(3000),
        correctChars: 3000,
        totalKeystrokes: 3000,
        errorCount: 0,
        maxCombo: 9999,
        elapsedMs: 180_000
      })
    });
    assert.equal(forgeRes.status, 400);

    // 2. Prototype-pollution key rejected (400)
    const protoRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast'
      },
      body: '{"__proto__":{"polluted":true},"mode":"solo"}'
    });
    assert.equal(protoRes.status, 400);

    // 3. Non-JSON Content-Type rejected (415)
    const ctypeRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        'X-Requested-With': 'hella.fast'
      },
      body: '{"mode":"solo"}'
    });
    assert.equal(ctypeRes.status, 415);

    // 4. Oversized body (>32 KB) rejected (413)
    const hugeStatus = await new Promise((resolve, reject) => {
      const payload = JSON.stringify({ pad: 'x'.repeat(40_000) });
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/api/runs',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'hella.fast',
          'Content-Length': Buffer.byteLength(payload)
        }
      }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', () => resolve(413));
      req.write(payload);
      req.end();
    });
    assert.equal(hugeStatus, 413);

    // 5. Malformed Host header returns clean 400 (no crash)
    const badHostStatus = await new Promise((resolve, reject) => {
      const sock = net.createConnection(port, '127.0.0.1', () => {
        sock.write('GET /api/health HTTP/1.1\r\nHost: bad host:!!!\r\nConnection: close\r\n\r\n');
      });
      let data = '';
      sock.on('data', (c) => { data += c.toString('utf8'); });
      sock.on('end', () => resolve(data.split('\r\n')[0] || ''));
      sock.on('error', reject);
    });
    assert.ok(badHostStatus.includes('400'), `Expected 400, got: ${badHostStatus}`);
  } finally {
    await app.close();
  }
});

test('hardening: session rotation revokes previous token and scrypt rejects abusive params', async () => {
  // Abusive N parameter in corrupted hash must be rejected immediately
  assert.equal(await verifyPassword('testpassword123', 'scrypt$99999999$8$1$MTIzNDU2Nzg5MDEyMzQ1Ng==$MTIzNDU2Nzg5MDEyMzQ1Ng=='), false);

  // SlidingWindowLimiter strictly respects maxBuckets
  const lim = new SlidingWindowLimiter({ maxBuckets: 5 });
  try {
    for (let i = 0; i < 20; i++) {
      lim.check(`key_${i}`, 5, 60_000);
    }
    assert.ok(lim.buckets.size <= 5);
  } finally {
    lim.destroy();
  }

  // Session rotation on login revokes prior session
  const { app, baseUrl } = await startServer();
  try {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hella.fast' },
      body: JSON.stringify({ username: 'RotateTest', password: 'StrongBayPassword415!' })
    });
    assert.equal(reg.status, 201);
    const cookie1 = (reg.headers.get('set-cookie') || '').split(';')[0];

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hella.fast',
        Cookie: cookie1
      },
      body: JSON.stringify({ username: 'RotateTest', password: 'StrongBayPassword415!' })
    });
    assert.equal(login.status, 200);
    const cookie2 = (login.headers.get('set-cookie') || '').split(';')[0];
    assert.notEqual(cookie1, cookie2);

    // Old cookie1 must now be revoked
    const meOld = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookie1 } });
    const meOldData = await meOld.json();
    assert.equal(meOldData.user, null);

    // New cookie2 is active
    const meNew = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookie2 } });
    const meNewData = await meNew.json();
    assert.equal(meNewData.user.username, 'RotateTest');
  } finally {
    await app.close();
  }
});

test('hardening: WebSocket rejects invalid key, cross-origin upgrade, and unmasked client frames', async () => {
  const { app, port } = await startServer();
  try {
    // 1. Bad Sec-WebSocket-Key rejected with 400
    const badKeyResp = await new Promise((resolve, reject) => {
      const sock = net.createConnection(port, '127.0.0.1', () => {
        sock.write(
          'GET /ws HTTP/1.1\r\n' +
          `Host: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          'Sec-WebSocket-Key: not-valid-base64\r\n\r\n'
        );
      });
      let out = '';
      sock.on('data', (d) => { out += d.toString('utf8'); });
      sock.on('end', () => resolve(out.split('\r\n')[0] || ''));
      sock.on('error', reject);
    });
    assert.ok(badKeyResp.includes('400'));

    // 2. Cross-origin WS upgrade rejected with 403
    const validKey = crypto.randomBytes(16).toString('base64');
    const crossOriginResp = await new Promise((resolve, reject) => {
      const sock = net.createConnection(port, '127.0.0.1', () => {
        sock.write(
          'GET /ws HTTP/1.1\r\n' +
          `Host: 127.0.0.1:${port}\r\n` +
          'Origin: https://evil.example.com\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          `Sec-WebSocket-Key: ${validKey}\r\n\r\n`
        );
      });
      let out = '';
      sock.on('data', (d) => { out += d.toString('utf8'); });
      sock.on('end', () => resolve(out.split('\r\n')[0] || ''));
      sock.on('error', reject);
    });
    assert.ok(crossOriginResp.includes('403'));

    // 3. Unmasked client frame closes socket with protocol error (1002)
    const closeCode = await new Promise((resolve, reject) => {
      const sock = net.createConnection(port, '127.0.0.1', () => {
        sock.write(
          'GET /ws HTTP/1.1\r\n' +
          `Host: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          `Sec-WebSocket-Key: ${validKey}\r\n\r\n`
        );
      });
      let upgraded = false;
      sock.on('data', (buf) => {
        if (!upgraded) {
          const text = buf.toString('utf8');
          if (text.includes('101 Switching Protocols')) {
            upgraded = true;
            // Send unmasked text frame (FIN=1, opcode=1, MASK=0, len=2, "hi")
            sock.write(Buffer.from([0x81, 0x02, 0x68, 0x69]));
          }
          return;
        }
        // Look for close frame (0x88) in server output
        for (let i = 0; i < buf.length - 3; i++) {
          if (buf[i] === 0x88 && buf[i + 1] >= 2) {
            resolve(buf.readUInt16BE(i + 2));
            sock.destroy();
            return;
          }
        }
      });
      sock.on('error', reject);
    });
    assert.equal(closeCode, 1002);
  } finally {
    await app.close();
  }
});
