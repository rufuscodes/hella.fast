import { CONFIG } from './config.mjs';
import {
  generateId,
  generateRoomCode,
  sanitizeHandle,
  validateDeviceClass,
  validateRoomCode
} from './security.mjs';
import { getRandomPrompt } from './packs.mjs';
import { verifyRunMetrics } from './anticheat.mjs';
import { computeMultiplayerElo, getRankTier } from './elo.mjs';
import { calculateRunPoints } from './points.mjs';

const BAY_BOTS = [
  { handle: 'BART_Express', targetWpm: 58, avatar: 'train', elo: 1050 },
  { handle: 'Fillmore_Sax', targetWpm: 76, avatar: 'sax', elo: 1240 },
  { handle: 'LakeMerritt_510', targetWpm: 92, avatar: 'coupe', elo: 1450 },
  { handle: 'GoldenGate_Turbo', targetWpm: 112, avatar: 'bridge', elo: 1720 }
];

const AVATARS = ['train', 'coupe', 'vinyl', 'sax', 'rocket', 'bridge'];

export class RoomManager {
  constructor(db, rateLimiter) {
    this.db = db;
    this.rateLimiter = rateLimiter;
    this.rooms = new Map(); // code -> Room
    this.clientToRoom = new Map(); // WSClient -> { room, playerId }

    this.gcTimer = setInterval(() => this.pruneEmptyRooms(), 30_000);
    if (this.gcTimer.unref) this.gcTimer.unref();
  }

  getPublicSummary() {
    let activePlayers = 0;
    const openRooms = [];
    for (const room of this.rooms.values()) {
      const humans = room.players.filter((p) => !p.isBot);
      activePlayers += humans.length;
      if (!room.isPrivate && room.state === 'lobby' && humans.length < room.maxPlayers) {
        openRooms.push({
          code: room.code,
          mode: room.mode,
          category: room.category,
          players: room.players.length,
          maxPlayers: room.maxPlayers
        });
      }
    }
    return { activePlayers, totalRooms: this.rooms.size, openRooms: openRooms.slice(0, 12) };
  }

  attachClient(client, user) {
    client.meta = {
      id: generateId('ply'),
      user,
      handle: user ? user.username : `BayGuest_${Math.floor(100 + Math.random() * 899)}`,
      elo: user ? user.elo : 1000,
      deviceClass: 'desktop'
    };

    client.sendJson({
      type: 'welcome',
      playerId: client.meta.id,
      handle: client.meta.handle,
      elo: client.meta.elo,
      tier: getRankTier(client.meta.elo),
      summary: this.getPublicSummary()
    });

    client.on('message', (raw) => {
      const rl = this.rateLimiter.check(`ws:${client.ip}`, 60, 10_000);
      if (!rl.allowed) {
        client.sendJson({ type: 'error', message: 'Rate limit exceeded. Slow down a beat.' });
        return;
      }

      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        client.sendJson({ type: 'error', message: 'Invalid JSON payload.' });
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      this.handleMessage(client, msg);
    });

    client.on('close', () => {
      this.leaveCurrentRoom(client);
    });
  }

  handleMessage(client, msg) {
    switch (msg.type) {
      case 'set_identity': {
        if (!client.meta.user) {
          const clean = sanitizeHandle(msg.handle);
          if (clean) client.meta.handle = clean;
        }
        if (msg.deviceClass) {
          client.meta.deviceClass = validateDeviceClass(msg.deviceClass);
        }
        client.sendJson({
          type: 'identity_ack',
          handle: client.meta.handle,
          deviceClass: client.meta.deviceClass
        });
        break;
      }

      case 'quick_match': {
        const mode = msg.mode === 'royale' ? 'royale' : 'race';
        const category = typeof msg.category === 'string' ? msg.category : 'all';
        if (msg.deviceClass) client.meta.deviceClass = validateDeviceClass(msg.deviceClass);
        if (!client.meta.user && msg.handle) {
          const clean = sanitizeHandle(msg.handle);
          if (clean) client.meta.handle = clean;
        }
        this.joinQuickMatch(client, { mode, category });
        break;
      }

      case 'create_room': {
        const rl = this.rateLimiter.check(`ws_create:${client.ip}`, 15, 60_000);
        if (!rl.allowed) {
          client.sendJson({ type: 'error', message: 'Room creation rate limit reached. Wait a moment.' });
          return;
        }
        const mode = msg.mode === 'royale' ? 'royale' : 'race';
        const category = typeof msg.category === 'string' ? msg.category : 'all';
        const isPrivate = msg.isPrivate !== false;
        if (msg.deviceClass) client.meta.deviceClass = validateDeviceClass(msg.deviceClass);
        if (!client.meta.user && msg.handle) {
          const clean = sanitizeHandle(msg.handle);
          if (clean) client.meta.handle = clean;
        }
        this.createAndJoinRoom(client, { mode, category, isPrivate });
        break;
      }

      case 'join_room': {
        const rl = this.rateLimiter.check(`ws_join:${client.ip}`, 25, 60_000);
        if (!rl.allowed) {
          client.sendJson({ type: 'error', message: 'Too many room join attempts. Wait a moment.' });
          return;
        }
        const code = validateRoomCode(msg.code);
        if (!code) {
          client.sendJson({ type: 'error', message: 'Invalid room code.' });
          return;
        }
        if (msg.deviceClass) client.meta.deviceClass = validateDeviceClass(msg.deviceClass);
        if (!client.meta.user && msg.handle) {
          const clean = sanitizeHandle(msg.handle);
          if (clean) client.meta.handle = clean;
        }
        const room = this.rooms.get(code);
        if (!room) {
          client.sendJson({ type: 'error', message: `Room ${code} not found.` });
          return;
        }
        this.joinRoom(client, room);
        break;
      }

      case 'leave_room': {
        this.leaveCurrentRoom(client);
        client.sendJson({ type: 'left_room', summary: this.getPublicSummary() });
        break;
      }

      case 'add_bot': {
        const entry = this.clientToRoom.get(client);
        if (!entry) return;
        const { room } = entry;
        if (room.hostId !== client.meta.id || room.state !== 'lobby') return;
        this.addBotToRoom(room);
        break;
      }

      case 'start_match': {
        const entry = this.clientToRoom.get(client);
        if (!entry) return;
        const { room } = entry;
        if (room.hostId !== client.meta.id) {
          client.sendJson({ type: 'error', message: 'Only the room host can start the race.' });
          return;
        }
        if (room.state === 'lobby' || room.state === 'finished') {
          this.startCountdown(room);
        }
        break;
      }

      case 'progress': {
        const entry = this.clientToRoom.get(client);
        if (!entry) return;
        this.handleProgress(entry.room, client, msg);
        break;
      }

      case 'finish': {
        const entry = this.clientToRoom.get(client);
        if (!entry) return;
        this.handleFinish(entry.room, client, msg);
        break;
      }

      case 'lobby_list': {
        client.sendJson({ type: 'lobby_list', summary: this.getPublicSummary() });
        break;
      }

      default:
        break;
    }
  }

  joinQuickMatch(client, { mode, category }) {
    this.leaveCurrentRoom(client);
    for (const room of this.rooms.values()) {
      if (
        !room.isPrivate &&
        room.state === 'lobby' &&
        room.mode === mode &&
        (category === 'all' || room.category === category) &&
        room.players.length < room.maxPlayers
      ) {
        this.joinRoom(client, room);
        return;
      }
    }
    this.createAndJoinRoom(client, { mode, category, isPrivate: false });
  }

  createAndJoinRoom(client, { mode, category, isPrivate }) {
    this.leaveCurrentRoom(client);
    if (this.rooms.size >= CONFIG.MAX_ROOMS) {
      this.pruneEmptyRooms();
    }
    if (this.rooms.size >= CONFIG.MAX_ROOMS) {
      client.sendJson({ type: 'error', message: 'Arena at full room capacity. Try joining an open lobby!' });
      return;
    }
    let code = generateRoomCode();
    while (this.rooms.has(code)) {
      code = generateRoomCode();
    }

    const prompt = getRandomPrompt(category);
    const room = {
      code,
      mode,
      category,
      isPrivate,
      maxPlayers: mode === 'royale' ? 8 : 6,
      state: 'lobby', // lobby | countdown | racing | intermission | finished
      hostId: client.meta.id,
      round: 1,
      prompt,
      startedAt: null,
      roundDeadlineAt: null,
      players: [],
      timers: new Set(),
      createdAt: Date.now()
    };

    this.rooms.set(code, room);
    this.joinRoom(client, room);
  }

  joinRoom(client, room) {
    this.leaveCurrentRoom(client);
    if (room.state !== 'lobby' && room.state !== 'finished') {
      client.sendJson({ type: 'error', message: 'Race already in progress in that room.' });
      return;
    }
    if (room.players.length >= room.maxPlayers) {
      client.sendJson({ type: 'error', message: 'Room is full.' });
      return;
    }

    const player = {
      id: client.meta.id,
      userId: client.meta.user ? client.meta.user.id : null,
      handle: client.meta.handle,
      elo: client.meta.elo,
      deviceClass: client.meta.deviceClass,
      avatar: AVATARS[room.players.length % AVATARS.length],
      isBot: false,
      client,
      progress: 0,
      wpm: 0,
      accuracy: 100,
      finished: false,
      finishTimeMs: null,
      rank: null,
      eliminated: false,
      eloDelta: 0
    };

    room.players.push(player);
    this.clientToRoom.set(client, { room, playerId: player.id });
    this.broadcastRoomState(room);
  }

  addBotToRoom(room) {
    if (room.players.length >= room.maxPlayers) return;
    const existingBots = room.players.filter((p) => p.isBot).length;
    const tpl = BAY_BOTS[existingBots % BAY_BOTS.length];
    const bot = {
      id: generateId('bot'),
      userId: null,
      handle: `${tpl.handle}`,
      elo: tpl.elo,
      deviceClass: 'desktop',
      avatar: tpl.avatar,
      isBot: true,
      targetWpm: tpl.targetWpm + Math.floor(Math.random() * 10 - 5),
      client: null,
      progress: 0,
      wpm: 0,
      accuracy: 98.5,
      finished: false,
      finishTimeMs: null,
      rank: null,
      eliminated: false,
      eloDelta: 0
    };
    room.players.push(bot);
    this.broadcastRoomState(room);
  }

  leaveCurrentRoom(client) {
    const entry = this.clientToRoom.get(client);
    if (!entry) return;
    this.clientToRoom.delete(client);
    const { room, playerId } = entry;
    room.players = room.players.filter((p) => p.id !== playerId);

    const humans = room.players.filter((p) => !p.isBot);
    if (humans.length === 0) {
      this.clearRoomTimers(room);
      this.rooms.delete(room.code);
      return;
    }

    if (room.hostId === playerId) {
      room.hostId = humans[0].id;
    }
    this.broadcastRoomState(room);
  }

  clearRoomTimers(room) {
    for (const t of room.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    room.timers.clear();
  }

  startCountdown(room) {
    this.clearRoomTimers(room);

    // Ensure at least 2 racers in Battle Royale (auto-add Bay Pace Bots if solo)
    if (room.mode === 'royale' && room.players.length < 4) {
      while (room.players.length < 4) {
        this.addBotToRoom(room);
      }
    } else if (room.mode === 'race' && room.players.length === 1) {
      // Auto-add 2 Bay Area Pace Bots so solo click-to-race feels alive immediately
      this.addBotToRoom(room);
      this.addBotToRoom(room);
    }

    room.round = 1;
    for (const p of room.players) {
      p.eliminated = false;
      p.rank = null;
      p.eloDelta = 0;
    }
    this.beginRoundCountdown(room);
  }

  beginRoundCountdown(room) {
    this.clearRoomTimers(room);
    room.state = 'countdown';
    room.prompt = getRandomPrompt(room.category);
    for (const p of room.players) {
      p.progress = 0;
      p.wpm = 0;
      p.accuracy = 100;
      p.finished = false;
      p.finishTimeMs = null;
    }

    this.broadcast(room, {
      type: 'countdown',
      round: room.round,
      seconds: 3,
      room: this.serializeRoom(room)
    });

    const t = setTimeout(() => {
      room.timers.delete(t);
      this.beginRacing(room);
    }, 3000);
    room.timers.add(t);
  }

  beginRacing(room) {
    room.state = 'racing';
    room.startedAt = Date.now();
    // In Royale, each round gets slightly faster deadline pressure
    const roundDurationMs = room.mode === 'royale'
      ? Math.max(22_000, 42_000 - (room.round - 1) * 5_000)
      : 120_000;
    room.roundDeadlineAt = room.startedAt + roundDurationMs;

    this.broadcast(room, {
      type: 'race_start',
      round: room.round,
      startedAt: room.startedAt,
      roundDeadlineAt: room.roundDeadlineAt,
      prompt: room.prompt,
      room: this.serializeRoom(room)
    });

    // Tick bots & broadcast live progress smoothly every 250ms
    const tick = setInterval(() => {
      if (room.state !== 'racing') return;
      const now = Date.now();
      const elapsedMs = Math.max(1, now - room.startedAt);
      const textLen = room.prompt.text.length;

      for (const p of room.players) {
        if (!p.isBot || p.eliminated || p.finished) continue;
        // Organic human-like speed wave
        const wave = 1 + Math.sin(elapsedMs / 900 + p.targetWpm) * 0.08;
        const charsPerMs = ((p.targetWpm * 5) / 60_000) * wave;
        const nextChars = Math.min(textLen, Math.floor((p.progress * textLen) + charsPerMs * 250));
        p.progress = Math.min(1, nextChars / textLen);
        p.wpm = Math.round(((p.progress * textLen) / 5) / (elapsedMs / 60_000));
        if (p.progress >= 1) {
          p.finished = true;
          p.finishTimeMs = elapsedMs;
        }
      }

      this.broadcast(room, {
        type: 'race_tick',
        elapsedMs,
        remainingMs: Math.max(0, room.roundDeadlineAt - now),
        players: room.players.map((p) => this.serializePlayer(p))
      });

      const activePlayers = room.players.filter((p) => !p.eliminated);
      const allFinished = activePlayers.every((p) => p.finished);
      if (allFinished || now >= room.roundDeadlineAt) {
        this.concludeRound(room);
      }
    }, 250);
    room.timers.add(tick);
  }

  handleProgress(room, client, msg) {
    if (room.state !== 'racing') return;
    const player = room.players.find((p) => p.id === client.meta.id);
    if (!player || player.eliminated || player.finished) return;

    const textLen = room.prompt.text.length;
    const chars = Math.max(0, Math.min(textLen, Math.floor(Number(msg.correctChars) || 0)));
    const elapsedMs = Math.max(250, Date.now() - room.startedAt);
    player.progress = Number((chars / textLen).toFixed(4));
    player.wpm = Math.min(280, Math.round((chars / 5) / (elapsedMs / 60_000)));
    const acc = Number(msg.accuracy);
    if (Number.isFinite(acc)) {
      player.accuracy = Math.max(0, Math.min(100, Number(acc.toFixed(1))));
    }
  }

  handleFinish(room, client, msg) {
    if (room.state !== 'racing') return;
    const player = room.players.find((p) => p.id === client.meta.id);
    if (!player || player.eliminated || player.finished) return;

    const serverElapsedMs = Math.max(800, Date.now() - room.startedAt);
    const verification = verifyRunMetrics({
      expectedText: room.prompt.text,
      correctChars: msg.correctChars,
      totalKeystrokes: msg.totalKeystrokes,
      errorCount: msg.errorCount,
      elapsedMs: serverElapsedMs,
      deviceClass: player.deviceClass,
      intervalsMs: msg.intervalsMs
    });

    const maxCombo = Math.max(0, Math.min(5000, Math.floor(Number(msg.maxCombo) || 0)));
    const pointsBreakdown = calculateRunPoints({
      correctChars: msg.correctChars,
      wpm: verification.wpm,
      accuracy: verification.accuracy,
      maxCombo,
      mode: room.mode,
      verified: verification.verified
    });

    player.progress = 1;
    player.finished = true;
    player.finishTimeMs = serverElapsedMs;
    player.wpm = verification.wpm;
    player.accuracy = verification.accuracy;
    player.pointsEarned = pointsBreakdown.totalPoints;

    // Persist verified run to DB
    this.db.recordRun({
      userId: player.userId,
      displayHandle: player.handle,
      mode: room.mode,
      deviceClass: player.deviceClass,
      promptId: room.prompt.id,
      category: room.prompt.category,
      wpm: verification.wpm,
      rawWpm: verification.rawWpm,
      accuracy: verification.accuracy,
      maxCombo,
      points: pointsBreakdown.totalPoints,
      elapsedMs: serverElapsedMs,
      verified: verification.verified,
      flagReasons: verification.reasons
    });

    if (player.userId && msg.keyStats) {
      this.db.recordKeyStats(player.userId, msg.keyStats);
    }

    // Instant point reveal push directly to the finishing player!
    if (player.client) {
      player.client.sendJson({
        type: 'points_earned',
        points: pointsBreakdown.totalPoints,
        pointsBreakdown,
        wpm: verification.wpm,
        accuracy: verification.accuracy
      });
    }

    const activePlayers = room.players.filter((p) => !p.eliminated);
    if (activePlayers.every((p) => p.finished)) {
      this.concludeRound(room);
    } else {
      this.broadcastRoomState(room);
    }
  }

  concludeRound(room) {
    this.clearRoomTimers(room);
    const active = room.players.filter((p) => !p.eliminated);

    // Sort by finished first (fastest time), then highest progress, then highest WPM
    active.sort((a, b) => {
      if (a.finished && !b.finished) return -1;
      if (!a.finished && b.finished) return 1;
      if (a.finished && b.finished) return (a.finishTimeMs || 999999) - (b.finishTimeMs || 999999);
      if (b.progress !== a.progress) return b.progress - a.progress;
      return b.wpm - a.wpm;
    });

    if (room.mode === 'royale' && active.length > 2) {
      // Eliminate the slowest player in this round!
      const eliminatedPlayer = active[active.length - 1];
      eliminatedPlayer.eliminated = true;
      eliminatedPlayer.rank = active.length;

      room.state = 'intermission';
      this.broadcast(room, {
        type: 'royale_elimination',
        round: room.round,
        eliminated: this.serializePlayer(eliminatedPlayer),
        survivors: active.slice(0, -1).map((p) => this.serializePlayer(p)),
        room: this.serializeRoom(room)
      });

      room.round += 1;
      const t = setTimeout(() => {
        room.timers.delete(t);
        this.beginRoundCountdown(room);
      }, 3500);
      room.timers.add(t);
      return;
    }

    // Final standings
    active.forEach((p, idx) => {
      p.rank = idx + 1;
    });

    // Update ELO for registered human players when 2+ registered humans raced
    const registeredHumans = room.players.filter((p) => !p.isBot && p.userId);
    if (registeredHumans.length >= 2) {
      const eloMap = computeMultiplayerElo(
        registeredHumans.map((p) => ({ id: p.id, elo: p.elo, rank: p.rank || room.players.length }))
      );
      for (const p of registeredHumans) {
        const res = eloMap.get(p.id);
        if (res) {
          p.elo = res.newElo;
          p.eloDelta = res.delta;
          if (p.client?.meta?.user) {
            p.client.meta.elo = res.newElo;
            p.client.meta.user.elo = res.newElo;
          }
          this.db.updateUserMultiplayerResult(p.userId, res.newElo, p.rank === 1);
        }
      }
    }

    room.state = 'finished';
    const finalOrder = [...room.players].sort((a, b) => (a.rank || 99) - (b.rank || 99));

    this.broadcast(room, {
      type: 'race_finished',
      winner: finalOrder[0] ? this.serializePlayer(finalOrder[0]) : null,
      standings: finalOrder.map((p) => this.serializePlayer(p)),
      room: this.serializeRoom(room)
    });
  }

  serializePlayer(p) {
    return {
      id: p.id,
      handle: p.handle,
      elo: p.elo,
      tier: getRankTier(p.elo),
      deviceClass: p.deviceClass,
      avatar: p.avatar,
      isBot: p.isBot,
      progress: p.progress,
      wpm: p.wpm,
      accuracy: p.accuracy,
      finished: p.finished,
      finishTimeMs: p.finishTimeMs,
      rank: p.rank,
      eliminated: p.eliminated,
      eloDelta: p.eloDelta,
      pointsEarned: p.pointsEarned || 0
    };
  }

  serializeRoom(room) {
    return {
      code: room.code,
      mode: room.mode,
      category: room.category,
      isPrivate: room.isPrivate,
      state: room.state,
      hostId: room.hostId,
      round: room.round,
      maxPlayers: room.maxPlayers,
      prompt: room.prompt,
      players: room.players.map((p) => this.serializePlayer(p))
    };
  }

  broadcast(room, payload) {
    for (const p of room.players) {
      if (!p.isBot && p.client) {
        p.client.sendJson(payload);
      }
    }
  }

  broadcastRoomState(room) {
    this.broadcast(room, {
      type: 'room_state',
      room: this.serializeRoom(room)
    });
  }

  pruneEmptyRooms() {
    for (const [code, room] of this.rooms) {
      const humans = room.players.filter((p) => !p.isBot);
      if (humans.length === 0) {
        this.clearRoomTimers(room);
        this.rooms.delete(code);
      }
    }
  }

  destroy() {
    clearInterval(this.gcTimer);
    for (const room of this.rooms.values()) {
      this.clearRoomTimers(room);
    }
    this.rooms.clear();
  }
}
