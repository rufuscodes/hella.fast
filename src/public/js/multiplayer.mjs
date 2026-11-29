import { soundEngine } from './audio.mjs';
import { TypingSession } from './typing-engine.mjs';
import { clearNode, commitEarnedPoints, el, renderPointsReveal, showToast, updateHud } from './ui.mjs';

const AVATAR_SPRITES = Object.freeze({
  train: { img: '/assets/sprite-bart.jpg', fallback: '🚆' },
  coupe: { img: '/assets/sprite-coupe.jpg', fallback: '🚗' },
  vinyl: { img: '/assets/sprite-vinyl.jpg', fallback: '💿' },
  sax: { img: '/assets/sprite-sax.jpg', fallback: '🎷' },
  rocket: { img: '/assets/logo-hella-fast.jpg', fallback: '🚀' },
  bridge: { img: '/assets/logo-hella-fast.jpg', fallback: '🌉' }
});

export class MultiplayerController {
  constructor({ getIdentity, onSummaryUpdate, onRaceFinished }) {
    this.getIdentity = getIdentity;
    this.onSummaryUpdate = onSummaryUpdate;
    this.onRaceFinished = onRaceFinished;

    this.ws = null;
    this.playerId = null;
    this.room = null;
    this.selectedCategory = 'all';
    this.lastProgressSentAt = 0;
    this.countdownTimer = null;

    this.lobbyEl = document.getElementById('lobby-controls');
    this.stageEl = document.getElementById('race-stage');
    this.soloPanelEl = document.getElementById('solo-warmup-panel');
    this.lanesEl = document.getElementById('track-lanes');
    this.podiumEl = document.getElementById('race-podium');
    this.countdownEl = document.getElementById('countdown-banner');
    this.openRoomsEl = document.getElementById('open-rooms-bar');

    this.typing = new TypingSession({
      displayEl: document.getElementById('race-prompt-display'),
      inputEl: document.getElementById('race-input'),
      onUpdate: (snap) => {
        updateHud(snap);
        const now = Date.now();
        if (now - this.lastProgressSentAt >= 180) {
          this.lastProgressSentAt = now;
          this.send({
            type: 'progress',
            correctChars: snap.correctChars,
            accuracy: snap.accuracy
          });
        }
      },
      onComplete: (snap) => {
        this.send({
          type: 'finish',
          correctChars: snap.correctChars,
          totalKeystrokes: snap.totalKeystrokes,
          errorCount: snap.errorCount,
          maxCombo: snap.maxCombo,
          intervalsMs: snap.intervalsMs,
          keyStats: snap.keyStats
        });
      },
      onLockedTap: () => {
        if (!this.room) return;
        const isHost = this.room.hostId === this.playerId;
        if (isHost && (this.room.state === 'lobby' || this.room.state === 'finished')) {
          this.send({ type: 'start_match' });
        }
      }
    });

    this._bindButtons();
    this.connect();
  }

  _bindButtons() {
    document.getElementById('btn-quick-race').addEventListener('click', () => {
      const id = this.getIdentity();
      this.send({
        type: 'quick_match',
        mode: 'race',
        category: this.selectedCategory,
        handle: id.handle,
        deviceClass: id.deviceClass
      });
    });

    document.getElementById('btn-quick-royale').addEventListener('click', () => {
      const id = this.getIdentity();
      this.send({
        type: 'quick_match',
        mode: 'royale',
        category: this.selectedCategory,
        handle: id.handle,
        deviceClass: id.deviceClass
      });
    });

    document.getElementById('btn-create-private').addEventListener('click', () => {
      const id = this.getIdentity();
      this.send({
        type: 'create_room',
        mode: 'race',
        category: this.selectedCategory,
        isPrivate: true,
        handle: id.handle,
        deviceClass: id.deviceClass
      });
    });

    document.getElementById('join-room-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('join-code-input');
      const code = input.value.trim().toUpperCase();
      if (!code) return;
      const id = this.getIdentity();
      this.send({
        type: 'join_room',
        code,
        handle: id.handle,
        deviceClass: id.deviceClass
      });
      input.value = '';
    });

    document.getElementById('btn-copy-code').addEventListener('click', () => {
      if (!this.room) return;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(this.room.code).then(() => {
          showToast(`Copied room code ${this.room.code}!`);
        }).catch(() => {});
      } else {
        showToast(`Room code: ${this.room.code}`);
      }
    });

    document.getElementById('btn-add-bot').addEventListener('click', () => {
      this.send({ type: 'add_bot' });
    });

    document.getElementById('btn-start-race').addEventListener('click', () => {
      // Focus inside the tap gesture so mobile keyboards open & stay ready for GREEN LIGHT
      this.typing.focusForCountdown();
      this.send({ type: 'start_match' });
    });

    document.getElementById('btn-leave-room').addEventListener('click', () => {
      this.send({ type: 'leave_room' });
      this.room = null;
      this.stageEl.classList.add('hidden');
      this.lobbyEl?.classList.remove('hidden');
      this.soloPanelEl.classList.remove('hidden');
    });
  }

  setCategory(cat) {
    this.selectedCategory = cat;
  }

  syncIdentity() {
    const id = this.getIdentity();
    this.send({
      type: 'set_identity',
      handle: id.handle,
      deviceClass: id.deviceClass
    });
  }

  connect() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.syncIdentity();
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._handleMessage(msg);
    });

    ws.addEventListener('close', () => {
      setTimeout(() => this.connect(), 2500);
    });
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    } else {
      showToast('Reconnecting to live race server...');
    }
  }

  reconnectWithFreshSession() {
    if (this.ws) {
      try { this.ws.close(); } catch { /* noop */ }
    }
  }

  _handleMessage(msg) {
    switch (msg.type) {
      case 'welcome':
        this.playerId = msg.playerId;
        if (msg.summary) {
          this.onSummaryUpdate(msg.summary);
          this._renderOpenRooms(msg.summary.openRooms);
        }
        break;

      case 'lobby_list':
        if (msg.summary) {
          this.onSummaryUpdate(msg.summary);
          this._renderOpenRooms(msg.summary.openRooms);
        }
        break;

      case 'error':
        showToast(msg.message || 'Server error.');
        break;

      case 'left_room':
        this.room = null;
        this.stageEl.classList.add('hidden');
        this.lobbyEl?.classList.remove('hidden');
        this.soloPanelEl.classList.remove('hidden');
        if (msg.summary) {
          this.onSummaryUpdate(msg.summary);
          this._renderOpenRooms(msg.summary.openRooms);
        }
        break;

      case 'room_state':
        this.room = msg.room;
        this._renderRoom();
        break;

      case 'countdown': {
        this.room = msg.room;
        this.podiumEl.classList.add('hidden');
        this._renderRoom();
        this.typing.load(this.room.prompt.text, { locked: true, keepFocusable: true });
        document.getElementById('race-input').placeholder = 'Hold tight... typing unlocks on GREEN LIGHT!';
        document.getElementById('race-prompt-title').textContent = this.room.prompt.title;
        document.getElementById('race-prompt-bpm').textContent = `${this.room.prompt.bpm} BPM`;

        clearInterval(this.countdownTimer);
        let left = msg.seconds || 3;
        this.countdownEl.classList.remove('hidden');
        this.countdownEl.textContent = `ROUND ${msg.round} — GET READY: ${left}...`;
        soundEngine.playCountdown(false);

        this.countdownTimer = setInterval(() => {
          left -= 1;
          if (left > 0) {
            this.countdownEl.textContent = `ROUND ${msg.round} — GET READY: ${left}...`;
            soundEngine.playCountdown(false);
          } else {
            clearInterval(this.countdownTimer);
          }
        }, 950);
        break;
      }

      case 'race_start':
        clearInterval(this.countdownTimer);
        this.room = msg.room;
        this._renderRoom();
        if (msg.prompt && this.typing.text !== msg.prompt.text) {
          this.typing.load(msg.prompt.text, { locked: false });
          document.getElementById('race-prompt-title').textContent = msg.prompt.title;
          document.getElementById('race-prompt-bpm').textContent = `${msg.prompt.bpm} BPM`;
        }
        this.countdownEl.textContent = 'GREEN LIGHT — TYPE HELLA FAST!';
        soundEngine.playCountdown(true);
        setTimeout(() => this.countdownEl.classList.add('hidden'), 1200);

        const me = this.room.players.find((p) => p.id === this.playerId);
        if (!me || !me.eliminated) {
          document.getElementById('race-input').placeholder = 'GO! Type hella fast!';
          this.typing.unlockAndFocus();
        } else {
          this.typing.lock();
          showToast('Eliminated — spectating remaining racers!');
        }
        break;

      case 'race_tick':
        if (this.room) {
          this.room.players = msg.players;
          this._renderLanes();
          const secLeft = Math.ceil((msg.remainingMs || 0) / 1000);
          document.getElementById('room-status-text').textContent =
            this.room.mode === 'royale'
              ? `Elimination timer: ${secLeft}s`
              : `Racing live • ${secLeft}s cap`;
        }
        break;

      case 'royale_elimination':
        this.room = msg.room;
        this.typing.lock();
        this._renderRoom();
        this.countdownEl.classList.remove('hidden');
        this.countdownEl.textContent = `KNOCKOUT! ${msg.eliminated.handle} eliminated — Next Round incoming...`;
        soundEngine.playError();
        showToast(`${msg.eliminated.handle} was eliminated in Round ${msg.round}!`);
        break;

      case 'points_earned':
        this.lastPointsMsg = msg;
        commitEarnedPoints(msg.points || 0);
        renderPointsReveal(this.podiumEl, {
          points: msg.points,
          pointsBreakdown: msg.pointsBreakdown,
          headline: `Finished! ${msg.wpm} WPM • ${msg.accuracy}%`,
          badgeText: 'RACE COMPLETE',
          badgeClass: 'badge-orange'
        });
        break;

      case 'race_finished':
        this.room = msg.room;
        this.typing.lock();
        this._renderRoom();
        this._renderPodium(msg.standings);
        this.onRaceFinished();
        break;

      default:
        break;
    }
  }

  _renderOpenRooms(openRooms) {
    if (!this.openRoomsEl) return;
    clearNode(this.openRoomsEl);
    if (!openRooms || openRooms.length === 0) {
      this.openRoomsEl.classList.add('hidden');
      return;
    }

    this.openRoomsEl.classList.remove('hidden');
    this.openRoomsEl.appendChild(el('span', { className: 'muted' }, 'Open:'));
    for (const r of openRooms) {
      const chip = el('button', {
        className: 'room-chip',
        onClick: () => {
          const id = this.getIdentity();
          this.send({
            type: 'join_room',
            code: r.code,
            handle: id.handle,
            deviceClass: id.deviceClass
          });
        }
      }, `${r.mode.toUpperCase()} • ${r.code} (${r.players}/${r.maxPlayers})`);
      this.openRoomsEl.appendChild(chip);
    }
  }

  _renderRoom() {
    if (!this.room) return;
    this.stageEl.classList.remove('hidden');
    this.lobbyEl?.classList.add('hidden');
    this.soloPanelEl.classList.add('hidden');
    // Auto-hide mini keyboard during multiplayer so live race lanes & prompter stay front-and-center
    this.typing.miniKbd?.setAutoHidden(true);

    document.getElementById('room-mode-badge').textContent =
      this.room.mode === 'royale' ? 'BATTLE ROYALE' : (this.room.isPrivate ? 'PRIVATE RACE' : 'PUBLIC RACE');
    document.getElementById('room-code-label').textContent = this.room.code;
    document.getElementById('room-round-badge').textContent = `ROUND ${this.room.round}`;

    const isHost = this.room.hostId === this.playerId;
    const canStart = isHost && (this.room.state === 'lobby' || this.room.state === 'finished');
    document.getElementById('btn-start-race').classList.toggle('hidden', !canStart);
    document.getElementById('btn-add-bot').classList.toggle('hidden', !(isHost && this.room.state === 'lobby'));

    const statusText = this.room.state === 'lobby'
      ? (isHost ? 'Share code or hit Start Race (Pace Bots auto-fill if solo).' : 'Waiting for host to start...')
      : this.room.state === 'finished'
        ? 'Race complete! Host can launch rematch.'
        : 'Live on track!';
    document.getElementById('room-status-text').textContent = statusText;

    if (this.room.state === 'lobby' && this.room.prompt) {
      document.getElementById('race-prompt-title').textContent = this.room.prompt.title;
      document.getElementById('race-prompt-bpm').textContent = `${this.room.prompt.bpm} BPM`;
      document.getElementById('race-input').placeholder = isHost
        ? 'Tap here or hit Start Race to begin!'
        : 'Waiting for host to launch countdown...';
      this.typing.load(this.room.prompt.text, { locked: true, keepFocusable: isHost });
    }

    this._renderLanes();
  }

  _renderLanes() {
    clearNode(this.lanesEl);
    for (const p of this.room.players) {
      const pct = Math.max(0, Math.min(100, Math.round((p.progress || 0) * 100)));
      const isSelf = p.id === this.playerId;
      const cls = `lane-row${isSelf ? ' self' : ''}${p.eliminated ? ' eliminated' : ''}`;
      const spriteCfg = AVATAR_SPRITES[p.avatar] || { img: '/assets/logo-hella-fast.jpg', fallback: '⚡' };
      const rankTag = p.rank ? `#${p.rank} ` : '';
      const botTag = p.isBot ? ' [BOT]' : '';
      const elimTag = p.eliminated ? ' [OUT]' : '';

      const fill = el('div', { className: 'lane-fill' });
      fill.style.width = `${pct}%`;

      const racer = el('div', { className: 'lane-racer lane-racer-sprite', 'aria-hidden': 'true' },
        el('img', { src: spriteCfg.img, alt: '', className: 'lane-racer-img' })
      );
      racer.style.left = `${Math.max(3, Math.min(97, pct))}%`;

      const row = el('div', { className: cls },
        el('div', { className: 'lane-header' },
          el('div', { className: 'lane-name' },
            `${rankTag}${p.handle}${botTag}${elimTag}`,
            el('span', { className: 'elo-chip' }, `${p.elo} ELO`)
          ),
          el('div', { className: 'lane-metrics' }, `${p.wpm} WPM • ${p.accuracy}% • ${pct}%`)
        ),
        el('div', { className: 'lane-rail' }, fill, racer)
      );
      this.lanesEl.appendChild(row);
    }
  }

  _renderPodium(standings) {
    clearNode(this.podiumEl);
    this.podiumEl.classList.remove('hidden');

    if (this.lastPointsMsg) {
      const revealWrap = el('div', { className: 'podium-points-wrap' });
      renderPointsReveal(revealWrap, {
        points: this.lastPointsMsg.points,
        pointsBreakdown: this.lastPointsMsg.pointsBreakdown,
        headline: '🏆 Race Podium',
        badgeText: `${this.lastPointsMsg.wpm} WPM`,
        badgeClass: 'badge-orange'
      });
      this.podiumEl.appendChild(revealWrap);
      this.lastPointsMsg = null;
    } else {
      this.podiumEl.appendChild(el('h3', {}, '🏆 Race Podium'));
    }

    for (const p of standings) {
      const deltaStr = p.eloDelta
        ? ` (${p.eloDelta > 0 ? '+' : ''}${p.eloDelta} ELO)`
        : '';
      const ptsStr = p.pointsEarned ? ` • +${p.pointsEarned.toLocaleString()} PTS` : '';
      this.podiumEl.appendChild(
        el('div', { className: 'muted' },
          `#${p.rank || '-'} ${p.handle} — ${p.wpm} WPM (${p.accuracy}%)${ptsStr}${deltaStr}`
        )
      );
    }
  }
}
