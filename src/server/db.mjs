import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG } from './config.mjs';
import { generateId } from './security.mjs';
import { getRankTier } from './elo.mjs';

export const DEFAULT_SETTINGS = Object.freeze({
  site_name: 'hella.fast',
  announcement_banner: '',
  banner_image_url: '',
  maintenance_mode: false,
  allow_guest_play: true,
  allow_registration: true,
  google_oauth_enabled: true,
  max_wpm_desktop: 265,
  max_wpm_mobile: 175,
  points_multiplier: 1.0,
  royale_round_sec: 42,
  default_sound_kit: 'mpc808'
});

export function createDatabase(dbPath = CONFIG.DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      elo INTEGER NOT NULL DEFAULT 1000,
      total_points INTEGER NOT NULL DEFAULT 0,
      best_wpm_desktop INTEGER NOT NULL DEFAULT 0,
      best_wpm_mobile INTEGER NOT NULL DEFAULT 0,
      races_played INTEGER NOT NULL DEFAULT 0,
      races_won INTEGER NOT NULL DEFAULT 0,
      best_combo INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      display_handle TEXT NOT NULL,
      mode TEXT NOT NULL,
      device_class TEXT NOT NULL,
      prompt_id TEXT NOT NULL,
      category TEXT NOT NULL,
      wpm INTEGER NOT NULL,
      raw_wpm INTEGER NOT NULL,
      accuracy REAL NOT NULL,
      max_combo INTEGER NOT NULL DEFAULT 0,
      points INTEGER NOT NULL DEFAULT 0,
      elapsed_ms INTEGER NOT NULL,
      verified INTEGER NOT NULL DEFAULT 1,
      flag_reasons TEXT NOT NULL DEFAULT '',
      daily_key TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS key_stats (
      user_id TEXT NOT NULL,
      key_char TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      misses INTEGER NOT NULL DEFAULT 0,
      total_latency_ms INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, key_char),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_prompts (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      bpm INTEGER NOT NULL DEFAULT 96,
      difficulty TEXT NOT NULL DEFAULT 'medium',
      text TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY,
      stored_name TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      slot TEXT NOT NULL DEFAULT 'general',
      uploaded_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id TEXT PRIMARY KEY,
      admin_id TEXT,
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_runs_leaderboard ON runs(verified, device_class, mode, wpm DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_daily ON runs(daily_key, verified, wpm DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_log(created_at DESC);
  `);

  // Safe forward-compatible column migrations for existing databases
  try { db.exec('ALTER TABLE users ADD COLUMN total_points INTEGER NOT NULL DEFAULT 0'); } catch { /* exists */ }
  try { db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'"); } catch { /* exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0'); } catch { /* exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT'); } catch { /* exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN email TEXT'); } catch { /* exists */ }
  try { db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''"); } catch { /* exists */ }
  try { db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''"); } catch { /* exists */ }
  try { db.exec("ALTER TABLE users ADD COLUMN bay_hood TEXT NOT NULL DEFAULT ''"); } catch { /* exists */ }
  try { db.exec("ALTER TABLE users ADD COLUMN favorite_kit TEXT NOT NULL DEFAULT 'mpc808'"); } catch { /* exists */ }
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL'); } catch { /* exists */ }
  try { db.exec('ALTER TABLE runs ADD COLUMN points INTEGER NOT NULL DEFAULT 0'); } catch { /* exists */ }

  // Prepared statements (100% parameterized)
  const stmts = {
    insertUser: db.prepare(`
      INSERT INTO users (id, username, username_lower, password_hash, role, google_sub, email, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    countAdmins: db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'`),
    getUserByLower: db.prepare(`
      SELECT * FROM users WHERE username_lower = ?
    `),
    getUserByGoogleSub: db.prepare(`
      SELECT * FROM users WHERE google_sub = ?
    `),
    getUserById: db.prepare(`
      SELECT id, username, role, is_banned, email, google_sub, avatar_url, bio, bay_hood, favorite_kit,
             elo, total_points, best_wpm_desktop, best_wpm_mobile, races_played, races_won, best_combo, created_at
      FROM users WHERE id = ?
    `),
    insertSession: db.prepare(`
      INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
      VALUES (?, ?, ?, ?)
    `),
    getSessionWithUser: db.prepare(`
      SELECT s.token_hash, s.expires_at,
             u.id, u.username, u.role, u.is_banned, u.email, u.google_sub, u.avatar_url, u.bio, u.bay_hood, u.favorite_kit,
             u.elo, u.total_points, u.best_wpm_desktop, u.best_wpm_mobile, u.races_played, u.races_won, u.best_combo, u.created_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `),
    deleteSession: db.prepare(`DELETE FROM sessions WHERE token_hash = ?`),
    deleteAllUserSessions: db.prepare(`DELETE FROM sessions WHERE user_id = ?`),
    pruneSessions: db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`),
    pruneExcessUserSessions: db.prepare(`
      DELETE FROM sessions
      WHERE user_id = ?
        AND token_hash NOT IN (
          SELECT token_hash FROM sessions
          WHERE user_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        )
    `),

    insertRun: db.prepare(`
      INSERT INTO runs (
        id, user_id, display_handle, mode, device_class, prompt_id, category,
        wpm, raw_wpm, accuracy, max_combo, points, elapsed_ms, verified, flag_reasons, daily_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),

    updateUserAfterRun: db.prepare(`
      UPDATE users
      SET best_wpm_desktop = CASE WHEN ? = 'desktop' AND ? > best_wpm_desktop THEN ? ELSE best_wpm_desktop END,
          best_wpm_mobile  = CASE WHEN ? = 'mobile'  AND ? > best_wpm_mobile  THEN ? ELSE best_wpm_mobile  END,
          best_combo       = CASE WHEN ? > best_combo THEN ? ELSE best_combo END,
          total_points     = total_points + ?
      WHERE id = ?
    `),

    updateUserEloAndRace: db.prepare(`
      UPDATE users
      SET elo = ?,
          races_played = races_played + 1,
          races_won = races_won + ?
      WHERE id = ?
    `),

    upsertKeyStat: db.prepare(`
      INSERT INTO key_stats (user_id, key_char, hits, misses, total_latency_ms)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, key_char) DO UPDATE SET
        hits = hits + excluded.hits,
        misses = misses + excluded.misses,
        total_latency_ms = total_latency_ms + excluded.total_latency_ms
    `),

    getKeyStats: db.prepare(`
      SELECT key_char, hits, misses, total_latency_ms
      FROM key_stats
      WHERE user_id = ?
    `),

    getUserHistory: db.prepare(`
      SELECT id, mode, device_class, prompt_id, category, wpm, raw_wpm, accuracy, max_combo, points, elapsed_ms, verified, created_at
      FROM runs
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `),

    getLeaderboardByDevice: db.prepare(`
      SELECT r.display_handle, r.wpm, r.raw_wpm, r.accuracy, r.points, r.mode, r.category, r.created_at,
             COALESCE(u.elo, 1000) AS elo,
             COALESCE(u.avatar_url, '') AS avatar_url,
             COALESCE(u.bay_hood, '') AS bay_hood,
             CASE WHEN r.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_registered
      FROM runs r
      LEFT JOIN users u ON u.id = r.user_id
      WHERE r.verified = 1 AND r.device_class = ? AND (u.is_banned IS NULL OR u.is_banned = 0)
      ORDER BY r.wpm DESC, r.accuracy DESC
      LIMIT ?
    `),

    getDailyLeaderboard: db.prepare(`
      SELECT r.display_handle, r.wpm, r.raw_wpm, r.accuracy, r.points, r.device_class, r.created_at,
             COALESCE(u.elo, 1000) AS elo,
             COALESCE(u.avatar_url, '') AS avatar_url,
             COALESCE(u.bay_hood, '') AS bay_hood,
             CASE WHEN r.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_registered
      FROM runs r
      LEFT JOIN users u ON u.id = r.user_id
      WHERE r.verified = 1 AND r.daily_key = ? AND (u.is_banned IS NULL OR u.is_banned = 0)
      ORDER BY r.wpm DESC, r.accuracy DESC
      LIMIT ?
    `),

    getEloLeaderboard: db.prepare(`
      SELECT username AS display_handle, avatar_url, bay_hood, elo, total_points,
             best_wpm_desktop, best_wpm_mobile, races_played, races_won, best_combo
      FROM users
      WHERE is_banned = 0
      ORDER BY elo DESC, total_points DESC, best_wpm_desktop DESC
      LIMIT ?
    `),

    getPointsLeaderboard: db.prepare(`
      SELECT u.username AS display_handle, u.avatar_url, u.bay_hood, u.elo, u.total_points,
             u.best_wpm_desktop, u.best_wpm_mobile, u.best_combo,
             (SELECT COUNT(*) FROM runs r WHERE r.user_id = u.id AND r.verified = 1) AS verified_runs
      FROM users u
      WHERE u.is_banned = 0
      ORDER BY u.total_points DESC, u.elo DESC
      LIMIT ?
    `),

    updateUserProfile: db.prepare(`
      UPDATE users
      SET bio = ?, bay_hood = ?, favorite_kit = ?
      WHERE id = ?
    `),
    updateUserAvatar: db.prepare(`
      UPDATE users SET avatar_url = ? WHERE id = ?
    `),
    getUserCareerAgg: db.prepare(`
      SELECT COUNT(*) AS total_runs,
             COALESCE(ROUND(AVG(wpm)), 0) AS avg_wpm,
             COALESCE(ROUND(AVG(accuracy), 1), 0) AS avg_accuracy,
             COALESCE(MAX(wpm), 0) AS peak_wpm
      FROM runs
      WHERE user_id = ? AND verified = 1
    `),

    // Settings
    getAllSettings: db.prepare(`SELECT key, value FROM app_settings`),
    upsertSetting: db.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `),

    // Custom Prompts
    insertCustomPrompt: db.prepare(`
      INSERT INTO custom_prompts (id, category, title, bpm, difficulty, text, enabled, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `),
    listCustomPromptsAll: db.prepare(`
      SELECT * FROM custom_prompts ORDER BY created_at DESC LIMIT 200
    `),
    listCustomPromptsEnabled: db.prepare(`
      SELECT * FROM custom_prompts WHERE enabled = 1 ORDER BY created_at DESC LIMIT 200
    `),
    getCustomPromptById: db.prepare(`SELECT * FROM custom_prompts WHERE id = ?`),
    toggleCustomPrompt: db.prepare(`UPDATE custom_prompts SET enabled = ? WHERE id = ?`),
    deleteCustomPrompt: db.prepare(`DELETE FROM custom_prompts WHERE id = ?`),

    // Uploads
    insertUpload: db.prepare(`
      INSERT INTO uploads (id, stored_name, label, mime, size_bytes, sha256, slot, uploaded_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    listUploads: db.prepare(`SELECT * FROM uploads ORDER BY created_at DESC LIMIT 100`),
    getUploadById: db.prepare(`SELECT * FROM uploads WHERE id = ?`),
    deleteUpload: db.prepare(`DELETE FROM uploads WHERE id = ?`),
    countUploads: db.prepare(`SELECT COUNT(*) AS cnt FROM uploads`),

    // Admin Users & Moderation
    listUsersAdmin: db.prepare(`
      SELECT id, username, role, is_banned, email, CASE WHEN google_sub IS NOT NULL THEN 1 ELSE 0 END AS has_google,
             elo, total_points, best_wpm_desktop, best_wpm_mobile, races_played, races_won, created_at
      FROM users
      ORDER BY created_at DESC
      LIMIT 150
    `),
    setUserRole: db.prepare(`UPDATE users SET role = ? WHERE id = ?`),
    setUserBanned: db.prepare(`UPDATE users SET is_banned = ? WHERE id = ?`),
    resetUserElo: db.prepare(`UPDATE users SET elo = 1000 WHERE id = ?`),

    // Flagged runs
    listFlaggedRuns: db.prepare(`
      SELECT id, user_id, display_handle, mode, device_class, wpm, raw_wpm, accuracy, flag_reasons, created_at
      FROM runs
      WHERE verified = 0
      ORDER BY created_at DESC
      LIMIT ?
    `),
    approveRun: db.prepare(`UPDATE runs SET verified = 1, flag_reasons = '' WHERE id = ?`),
    deleteRun: db.prepare(`DELETE FROM runs WHERE id = ?`),

    // Audit log & stats
    insertAudit: db.prepare(`
      INSERT INTO admin_audit_log (id, admin_id, admin_username, action, target, details, ip, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    listAudit: db.prepare(`
      SELECT * FROM admin_audit_log ORDER BY created_at DESC LIMIT ?
    `),
    countUsers: db.prepare(`SELECT COUNT(*) AS cnt FROM users`),
    countRuns: db.prepare(`SELECT COUNT(*) AS cnt FROM runs`),
    countFlaggedRuns: db.prepare(`SELECT COUNT(*) AS cnt FROM runs WHERE verified = 0`),
    countCustomPrompts: db.prepare(`SELECT COUNT(*) AS cnt FROM custom_prompts`)
  };

  function formatPublicUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      role: row.role || 'user',
      isAdmin: (row.role || 'user') === 'admin',
      isBanned: Boolean(row.is_banned),
      hasGoogle: Boolean(row.google_sub),
      avatarUrl: row.avatar_url || '',
      bio: row.bio || '',
      bayHood: row.bay_hood || '',
      favoriteKit: row.favorite_kit || 'mpc808',
      elo: row.elo,
      totalPoints: row.total_points || 0,
      tier: getRankTier(row.elo),
      bestWpmDesktop: row.best_wpm_desktop,
      bestWpmMobile: row.best_wpm_mobile,
      racesPlayed: row.races_played,
      racesWon: row.races_won,
      bestCombo: row.best_combo,
      createdAt: row.created_at
    };
  }

  function computeAchievements(pubUser, agg) {
    const badges = [];
    const totalRuns = agg?.total_runs || 0;
    const avgAcc = agg?.avg_accuracy || 0;
    if (totalRuns >= 1) badges.push({ id: 'first_run', icon: '⚡', label: 'First Track' });
    if (pubUser.bestWpmDesktop >= 60) badges.push({ id: 'desk_60', icon: '🚆', label: '60+ WPM BART' });
    if (pubUser.bestWpmDesktop >= 90) badges.push({ id: 'desk_90', icon: '🌉', label: '90+ WPM Bridge' });
    if (pubUser.bestWpmDesktop >= 120) badges.push({ id: 'desk_120', icon: '🔥', label: '120+ WPM Hyphy' });
    if (pubUser.bestWpmMobile >= 50) badges.push({ id: 'mob_50', icon: '📱', label: '50+ Thumb Speed' });
    if (avgAcc >= 97 && totalRuns >= 3) badges.push({ id: 'acc_97', icon: '🎯', label: '97%+ Precision' });
    if (pubUser.bestCombo >= 50) badges.push({ id: 'combo_50', icon: '🎹', label: '50x Flow Streak' });
    if (pubUser.racesWon >= 1) badges.push({ id: 'first_win', icon: '🏆', label: 'Race Winner' });
    if (pubUser.totalPoints >= 10_000) badges.push({ id: 'pts_10k', icon: '💎', label: '10k Points Club' });
    if (pubUser.isAdmin) badges.push({ id: 'admin', icon: '🛡️', label: 'Bay Architect' });
    return badges;
  }

  function determineInitialRole({ username, email }) {
    const adminCount = stmts.countAdmins.get()?.cnt || 0;
    if (adminCount === 0) return 'admin'; // First account bootstraps admin cleanly
    if (username && CONFIG.ADMIN_USERNAMES.includes(username.toLowerCase())) return 'admin';
    if (email && CONFIG.ADMIN_EMAILS.includes(email.toLowerCase())) return 'admin';
    return 'user';
  }

  return {
    raw: db,

    createUser({ username, passwordHash, googleSub = null, email = null }) {
      const id = generateId('usr');
      const now = Date.now();
      const role = determineInitialRole({ username, email });
      stmts.insertUser.run(id, username, username.toLowerCase(), passwordHash, role, googleSub, email, now);
      return formatPublicUser(stmts.getUserById.get(id));
    },

    findOrCreateGoogleUser({ sub, email, name }) {
      const existing = stmts.getUserByGoogleSub.get(sub);
      if (existing) {
        if (existing.is_banned) return { banned: true, user: null };
        return { banned: false, user: formatPublicUser(existing) };
      }

      // Derive clean unique handle from Google display name / email prefix
      const rawBase = String(name || email.split('@')[0] || 'BayPlayer')
        .replace(/[^a-zA-Z0-9_]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 14) || 'BayPlayer';

      let candidate = rawBase.length >= 3 ? rawBase : `${rawBase}_415`;
      let attempt = 0;
      while (stmts.getUserByLower.get(candidate.toLowerCase()) && attempt < 30) {
        attempt++;
        const suffix = String(Math.floor(100 + Math.random() * 899));
        candidate = `${rawBase.slice(0, 14)}_${suffix}`;
      }

      const id = generateId('usr');
      const now = Date.now();
      const role = determineInitialRole({ username: candidate, email });
      // Non-loginable password placeholder for OAuth-only accounts
      stmts.insertUser.run(id, candidate, candidate.toLowerCase(), 'oauth_google_only', role, sub, email, now);
      return { banned: false, user: formatPublicUser(stmts.getUserById.get(id)) };
    },

    findUserByUsername(username) {
      return stmts.getUserByLower.get(username.toLowerCase()) || null;
    },

    getUserPublic(userId) {
      return formatPublicUser(stmts.getUserById.get(userId));
    },

    createSession(tokenHash, userId, ttlMs = CONFIG.SESSION_TTL_MS) {
      const now = Date.now();
      stmts.insertSession.run(tokenHash, userId, now + ttlMs, now);
      stmts.pruneExcessUserSessions.run(userId, userId, CONFIG.MAX_SESSIONS_PER_USER);
    },

    getSessionUser(tokenHash) {
      const row = stmts.getSessionWithUser.get(tokenHash);
      if (!row) return null;
      if (row.expires_at <= Date.now() || row.is_banned) {
        stmts.deleteSession.run(tokenHash);
        return null;
      }
      return formatPublicUser(row);
    },

    deleteSession(tokenHash) {
      stmts.deleteSession.run(tokenHash);
    },

    pruneExpiredSessions() {
      stmts.pruneSessions.run(Date.now());
    },

    recordRun({
      userId = null,
      displayHandle,
      mode,
      deviceClass,
      promptId,
      category,
      wpm,
      rawWpm,
      accuracy,
      maxCombo = 0,
      points = 0,
      elapsedMs,
      verified = true,
      flagReasons = [],
      dailyKey = null
    }) {
      const id = generateId('run');
      const now = Date.now();
      const safePoints = verified ? Math.max(0, Math.floor(Number(points) || 0)) : 0;
      stmts.insertRun.run(
        id,
        userId,
        displayHandle,
        mode,
        deviceClass,
        promptId,
        category,
        wpm,
        rawWpm,
        accuracy,
        maxCombo,
        safePoints,
        Math.round(elapsedMs),
        verified ? 1 : 0,
        flagReasons.join(','),
        dailyKey,
        now
      );

      if (userId && verified) {
        stmts.updateUserAfterRun.run(
          deviceClass, wpm, wpm,
          deviceClass, wpm, wpm,
          maxCombo, maxCombo,
          safePoints,
          userId
        );
      }

      return { id, points: safePoints, createdAt: now };
    },

    updateUserMultiplayerResult(userId, newElo, won) {
      stmts.updateUserEloAndRace.run(newElo, won ? 1 : 0, userId);
    },

    recordKeyStats(userId, keyStatsMap) {
      if (!userId || !keyStatsMap || typeof keyStatsMap !== 'object') return;
      const entries = Object.entries(keyStatsMap).slice(0, 64);
      for (const [ch, stats] of entries) {
        if (typeof ch !== 'string' || ch.length !== 1) continue;
        const lower = ch.toLowerCase();
        if (!/^[a-z0-9;,.\/'\- ]$/.test(lower)) continue;
        const hits = Math.max(0, Math.min(2000, Math.floor(Number(stats?.hits) || 0)));
        const misses = Math.max(0, Math.min(2000, Math.floor(Number(stats?.misses) || 0)));
        const latency = Math.max(0, Math.min(500_000, Math.floor(Number(stats?.totalLatencyMs) || 0)));
        if (hits === 0 && misses === 0) continue;
        stmts.upsertKeyStat.run(userId, lower, hits, misses, latency);
      }
    },

    getUserKeyStats(userId) {
      const rows = stmts.getKeyStats.all(userId);
      return rows.map((r) => {
        const total = r.hits + r.misses;
        const accuracy = total > 0 ? Number(((r.hits / total) * 100).toFixed(1)) : 100;
        const avgLatencyMs = r.hits > 0 ? Math.round(r.total_latency_ms / r.hits) : 0;
        return {
          key: r.key_char,
          hits: r.hits,
          misses: r.misses,
          accuracy,
          avgLatencyMs
        };
      });
    },

    getUserHistory(userId, limit = 20) {
      return stmts.getUserHistory.all(userId, Math.min(50, limit));
    },

    getUserCareer(userId) {
      const pub = formatPublicUser(stmts.getUserById.get(userId));
      if (!pub) return null;
      const agg = stmts.getUserCareerAgg.get(userId) || { total_runs: 0, avg_wpm: 0, avg_accuracy: 0, peak_wpm: 0 };
      const winRate = pub.racesPlayed > 0 ? Math.round((pub.racesWon / pub.racesPlayed) * 100) : 0;
      return {
        totalRuns: agg.total_runs || 0,
        avgWpm: agg.avg_wpm || 0,
        avgAccuracy: agg.avg_accuracy || 0,
        peakWpm: agg.peak_wpm || 0,
        winRate,
        achievements: computeAchievements(pub, agg)
      };
    },

    updateUserProfile(userId, { bio, bayHood, favoriteKit }) {
      const current = stmts.getUserById.get(userId);
      if (!current) return null;
      const cleanBio = typeof bio === 'string'
        ? bio.replace(/[\r\n<>"]/g, '').trim().slice(0, 140)
        : (current.bio || '');
      const cleanHood = typeof bayHood === 'string'
        ? bayHood.replace(/[\r\n<>"]/g, '').trim().slice(0, 32)
        : (current.bay_hood || '');
      const allowedKits = new Set(['mpc808', 'rhodes', 'thock', 'mute']);
      const cleanKit = allowedKits.has(favoriteKit) ? favoriteKit : (current.favorite_kit || 'mpc808');
      stmts.updateUserProfile.run(cleanBio, cleanHood, cleanKit, userId);
      return formatPublicUser(stmts.getUserById.get(userId));
    },

    setUserAvatar(userId, avatarUrl) {
      const current = stmts.getUserById.get(userId);
      if (!current) return { user: null, previousAvatarUrl: '' };
      const prev = current.avatar_url || '';
      stmts.updateUserAvatar.run(avatarUrl, userId);
      return {
        user: formatPublicUser(stmts.getUserById.get(userId)),
        previousAvatarUrl: prev
      };
    },

    getPublicProfileByUsername(username) {
      if (typeof username !== 'string') return null;
      const row = stmts.getUserByLower.get(username.trim().toLowerCase());
      if (!row || row.is_banned) return null;
      const user = formatPublicUser(row);
      const career = this.getUserCareer(row.id);
      const recentRuns = this.getUserHistory(row.id, 8);
      return { user, career, recentRuns };
    },

    getLeaderboards(dailyKey) {
      return {
        desktop: stmts.getLeaderboardByDevice.all('desktop', 25),
        mobile: stmts.getLeaderboardByDevice.all('mobile', 25),
        daily: stmts.getDailyLeaderboard.all(dailyKey, 25),
        elo: stmts.getEloLeaderboard.all(25).map((r) => ({
          ...r,
          tier: getRankTier(r.elo)
        })),
        points: stmts.getPointsLeaderboard.all(25).map((r) => ({
          ...r,
          tier: getRankTier(r.elo)
        }))
      };
    },

    // --- ADMIN SETTINGS ---
    getSettings() {
      const merged = { ...DEFAULT_SETTINGS };
      const rows = stmts.getAllSettings.all();
      for (const r of rows) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, r.key)) continue;
        try {
          merged[r.key] = JSON.parse(r.value);
        } catch {
          merged[r.key] = DEFAULT_SETTINGS[r.key];
        }
      }
      return merged;
    },

    updateSettings(patch) {
      const current = this.getSettings();
      const now = Date.now();
      const sanitized = {};

      if (typeof patch.site_name === 'string') {
        sanitized.site_name = patch.site_name.replace(/[\r\n<>"]/g, '').trim().slice(0, 40) || 'hella.fast';
      }
      if (typeof patch.announcement_banner === 'string') {
        sanitized.announcement_banner = patch.announcement_banner.replace(/[\r\n<>]/g, '').trim().slice(0, 180);
      }
      if (typeof patch.banner_image_url === 'string') {
        const cleanUrl = patch.banner_image_url.trim();
        if (cleanUrl === '' || /^\/uploads\/[a-f0-9]{32}\.(?:png|jpg|webp|gif)$/.test(cleanUrl)) {
          sanitized.banner_image_url = cleanUrl;
        }
      }
      for (const boolKey of ['maintenance_mode', 'allow_guest_play', 'allow_registration', 'google_oauth_enabled']) {
        if (typeof patch[boolKey] === 'boolean') {
          sanitized[boolKey] = patch[boolKey];
        }
      }
      if (patch.max_wpm_desktop !== undefined) {
        const v = Number(patch.max_wpm_desktop);
        if (Number.isFinite(v)) sanitized.max_wpm_desktop = Math.max(120, Math.min(350, Math.round(v)));
      }
      if (patch.max_wpm_mobile !== undefined) {
        const v = Number(patch.max_wpm_mobile);
        if (Number.isFinite(v)) sanitized.max_wpm_mobile = Math.max(80, Math.min(260, Math.round(v)));
      }
      if (patch.points_multiplier !== undefined) {
        const v = Number(patch.points_multiplier);
        if (Number.isFinite(v)) sanitized.points_multiplier = Number(Math.max(0.5, Math.min(5.0, v)).toFixed(2));
      }
      if (patch.royale_round_sec !== undefined) {
        const v = Number(patch.royale_round_sec);
        if (Number.isFinite(v)) sanitized.royale_round_sec = Math.max(15, Math.min(90, Math.round(v)));
      }
      if (typeof patch.default_sound_kit === 'string') {
        if (['mpc808', 'rhodes', 'thock', 'mute'].includes(patch.default_sound_kit)) {
          sanitized.default_sound_kit = patch.default_sound_kit;
        }
      }

      for (const [k, v] of Object.entries(sanitized)) {
        stmts.upsertSetting.run(k, JSON.stringify(v), now);
        current[k] = v;
      }
      return current;
    },

    // --- CUSTOM PROMPTS ---
    listCustomPrompts(includeDisabled = false) {
      return includeDisabled ? stmts.listCustomPromptsAll.all() : stmts.listCustomPromptsEnabled.all();
    },

    getCustomPromptById(id) {
      return stmts.getCustomPromptById.get(id) || null;
    },

    createCustomPrompt({ category, title, bpm = 96, difficulty = 'medium', text, createdBy }) {
      const id = generateId('prm');
      const now = Date.now();
      stmts.insertCustomPrompt.run(id, category, title, bpm, difficulty, text, createdBy || null, now);
      return stmts.getCustomPromptById.get(id);
    },

    toggleCustomPrompt(id, enabled) {
      stmts.toggleCustomPrompt.run(enabled ? 1 : 0, id);
      return stmts.getCustomPromptById.get(id) || null;
    },

    deleteCustomPrompt(id) {
      stmts.deleteCustomPrompt.run(id);
    },

    // --- UPLOADS ---
    countUploads() {
      return stmts.countUploads.get()?.cnt || 0;
    },

    recordUpload({ storedName, label, mime, sizeBytes, sha256, slot = 'general', uploadedBy = null }) {
      const id = generateId('upl');
      const now = Date.now();
      stmts.insertUpload.run(id, storedName, label, mime, sizeBytes, sha256, slot, uploadedBy, now);
      return stmts.getUploadById.get(id);
    },

    listUploads() {
      return stmts.listUploads.all().map((u) => ({
        ...u,
        url: `/uploads/${u.stored_name}`
      }));
    },

    getUploadById(id) {
      return stmts.getUploadById.get(id) || null;
    },

    deleteUploadRecord(id) {
      stmts.deleteUpload.run(id);
    },

    // --- MODERATION & AUDIT ---
    listUsersAdmin() {
      return stmts.listUsersAdmin.all();
    },

    setUserRole(userId, role) {
      const safeRole = role === 'admin' ? 'admin' : 'user';
      stmts.setUserRole.run(safeRole, userId);
      return formatPublicUser(stmts.getUserById.get(userId));
    },

    setUserBanned(userId, banned) {
      stmts.setUserBanned.run(banned ? 1 : 0, userId);
      if (banned) stmts.deleteAllUserSessions.run(userId);
      return formatPublicUser(stmts.getUserById.get(userId));
    },

    resetUserElo(userId) {
      stmts.resetUserElo.run(userId);
      return formatPublicUser(stmts.getUserById.get(userId));
    },

    listFlaggedRuns(limit = 40) {
      return stmts.listFlaggedRuns.all(Math.min(100, limit));
    },

    approveRun(runId) {
      stmts.approveRun.run(runId);
    },

    deleteRun(runId) {
      stmts.deleteRun.run(runId);
    },

    recordAuditLog({ adminId, adminUsername, action, target = '', details = '', ip = '' }) {
      stmts.insertAudit.run(
        generateId('aud'),
        adminId || null,
        String(adminUsername || 'system').slice(0, 40),
        String(action).slice(0, 60),
        String(target).slice(0, 80),
        String(details).slice(0, 240),
        String(ip).slice(0, 64),
        Date.now()
      );
    },

    listAuditLogs(limit = 50) {
      return stmts.listAudit.all(Math.min(100, limit));
    },

    getAdminStats() {
      return {
        users: stmts.countUsers.get()?.cnt || 0,
        runs: stmts.countRuns.get()?.cnt || 0,
        flaggedRuns: stmts.countFlaggedRuns.get()?.cnt || 0,
        customPrompts: stmts.countCustomPrompts.get()?.cnt || 0,
        uploads: stmts.countUploads.get()?.cnt || 0
      };
    },

    close() {
      db.close();
    }
  };
}
