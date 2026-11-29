import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowLimiter,
  hashPassword,
  verifyPassword,
  validatePassword,
  validateUsername,
  sanitizeHandle
} from '../src/server/security.mjs';
import { verifyRunMetrics } from '../src/server/anticheat.mjs';
import { computeMultiplayerElo, getRankTier } from '../src/server/elo.mjs';

test('scrypt password hashing & constant-time verification', async () => {
  const hash = await hashPassword('OaklandBayArea1994!');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(await verifyPassword('OaklandBayArea1994!', hash), true);
  assert.equal(await verifyPassword('WrongPassword1234!', hash), false);
  assert.equal(await verifyPassword('OaklandBayArea1994!', 'corrupted-hash'), false);
});

test('strict username, password, and handle validators', () => {
  assert.equal(validateUsername('rufus_415').ok, true);
  assert.equal(validateUsername('ab').ok, false);
  assert.equal(validateUsername('<script>alert(1)</script>').ok, false);

  assert.equal(validatePassword('short').ok, false);
  assert.equal(validatePassword('hella-fast-bay-510').ok, true);

  assert.equal(sanitizeHandle('DJ Kiko 510'), 'DJ Kiko 510');
  assert.equal(sanitizeHandle('<img src=x>'), null);
});

test('sliding window rate limiter blocks bursts cleanly', () => {
  const limiter = new SlidingWindowLimiter();
  try {
    assert.equal(limiter.check('ip:1', 3, 5000).allowed, true);
    assert.equal(limiter.check('ip:1', 3, 5000).allowed, true);
    assert.equal(limiter.check('ip:1', 3, 5000).allowed, true);
    assert.equal(limiter.check('ip:1', 3, 5000).allowed, false);
    assert.equal(limiter.check('ip:2', 3, 5000).allowed, true);
  } finally {
    limiter.destroy();
  }
});

test('anti-cheat verifies authentic human typing and flags bots/paste/superhuman', () => {
  const sampleText = 'Fog rolls under the Golden Gate cables at dawn while BART trains thunder into Oakland.';

  // Authentic human cadence (~85 WPM, organic variance)
  const humanIntervals = Array.from({ length: 40 }, (_, i) => 110 + ((i * 37) % 65));
  const human = verifyRunMetrics({
    expectedText: sampleText,
    correctChars: sampleText.length,
    totalKeystrokes: sampleText.length + 2,
    errorCount: 2,
    elapsedMs: 12_000,
    deviceClass: 'desktop',
    intervalsMs: humanIntervals
  });
  assert.equal(human.valid, true);
  assert.equal(human.verified, true);
  assert.ok(human.wpm >= 80 && human.wpm <= 95);

  // Robotic macro (exact 45ms every single keystroke -> stdDev = 0)
  const bot = verifyRunMetrics({
    expectedText: sampleText,
    correctChars: sampleText.length,
    totalKeystrokes: sampleText.length,
    errorCount: 0,
    elapsedMs: 10_000,
    deviceClass: 'desktop',
    intervalsMs: Array(40).fill(45)
  });
  assert.equal(bot.valid, true);
  assert.equal(bot.verified, false);
  assert.ok(bot.reasons.includes('robotic_cadence'));

  // Superhuman mobile speed (> 175 WPM)
  const superMobile = verifyRunMetrics({
    expectedText: sampleText,
    correctChars: sampleText.length,
    totalKeystrokes: sampleText.length,
    errorCount: 0,
    elapsedMs: 3_000,
    deviceClass: 'mobile',
    intervalsMs: humanIntervals
  });
  assert.equal(superMobile.verified, false);
  assert.ok(superMobile.reasons.includes('exceeds_plausible_wpm'));
});

test('multiplayer ELO math awards winner and adjusts loser zero-sum', () => {
  const map = computeMultiplayerElo([
    { id: 'p1', elo: 1000, rank: 1 },
    { id: 'p2', elo: 1000, rank: 2 }
  ]);
  assert.equal(map.get('p1').delta, 16);
  assert.equal(map.get('p2').delta, -16);
  assert.equal(getRankTier(1550).name, 'Oakland Hyphy');
});
