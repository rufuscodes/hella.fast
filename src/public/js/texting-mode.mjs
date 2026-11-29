import { apiRequest } from './api.mjs';
import { soundEngine } from './audio.mjs';
import { TypingSession } from './typing-engine.mjs';
import { clearNode, el, renderPointsReveal, showToast, updateHud } from './ui.mjs';

export class SpeedTextingController {
  constructor({ getIdentity, onRunSaved }) {
    this.getIdentity = getIdentity;
    this.onRunSaved = onRunSaved;

    this.selectEl = document.getElementById('texting-thread-select');
    this.senderEl = document.getElementById('texting-sender');
    this.timerEl = document.getElementById('texting-timer');
    this.feedEl = document.getElementById('texting-chat-feed');
    this.resultEl = document.getElementById('texting-result');

    this.thread = null;
    this.stepIdx = 0;
    this.sprintStartedAt = null;
    this.timerHandle = null;

    this.aggCorrect = 0;
    this.aggTotal = 0;
    this.aggErrors = 0;
    this.aggMaxCombo = 0;
    this.aggPoints = 0;
    this.aggIntervals = [];
    this.aggKeyStats = Object.create(null);

    this.typing = new TypingSession({
      displayEl: document.getElementById('texting-prompt-display'),
      inputEl: document.getElementById('texting-input'),
      onUpdate: (snap) => {
        if (this.sprintStartedAt === null) {
          this.sprintStartedAt = performance.now();
          this._startClock();
        }
        const totalElapsed = Math.max(100, performance.now() - this.sprintStartedAt);
        const combinedCorrect = this.aggCorrect + snap.correctChars;
        const wpm = Math.round((combinedCorrect / 5) / (totalElapsed / 60_000));
        updateHud({ wpm, accuracy: snap.accuracy, combo: snap.combo, livePoints: (this.aggPoints || 0) + (snap.livePoints || 0) });
      },
      onComplete: (snap) => this._handleMessageComplete(snap)
    });

    document.getElementById('btn-texting-start').addEventListener('click', () => {
      this.startSprint(this.selectEl.value);
    });
  }

  initThreads(threads) {
    clearNode(this.selectEl);
    for (const t of threads) {
      this.selectEl.appendChild(el('option', { value: t.id }, `${t.title} (${t.sender})`));
    }
    if (threads.length > 0) {
      this.startSprint(threads[0].id, { autoFocus: false });
    }
  }

  async startSprint(threadId, { autoFocus = true } = {}) {
    clearInterval(this.timerHandle);
    this.resultEl.classList.add('hidden');
    try {
      const data = await apiRequest(`/api/texting/thread?id=${encodeURIComponent(threadId || '')}`);
      this.thread = data.thread;
    } catch (err) {
      showToast(err.message);
      return;
    }

    this.stepIdx = 0;
    this.sprintStartedAt = null;
    this.aggCorrect = 0;
    this.aggTotal = 0;
    this.aggErrors = 0;
    this.aggMaxCombo = 0;
    this.aggPoints = 0;
    this.aggIntervals = [];
    this.aggKeyStats = Object.create(null);

    this.senderEl.textContent = this.thread.sender;
    this.timerEl.textContent = '0.0s';
    clearNode(this.feedEl);
    this._loadStep(autoFocus);
  }

  _startClock() {
    clearInterval(this.timerHandle);
    this.timerHandle = setInterval(() => {
      if (this.sprintStartedAt === null) return;
      const sec = ((performance.now() - this.sprintStartedAt) / 1000).toFixed(1);
      this.timerEl.textContent = `${sec}s`;
    }, 100);
  }

  _loadStep(autoFocus = true) {
    const msg = this.thread.messages[this.stepIdx];
    if (!msg) return;
    this.feedEl.appendChild(el('div', { className: 'chat-bubble incoming' }, msg.incoming));
    this.feedEl.scrollTop = this.feedEl.scrollHeight;
    this.typing.load(msg.reply, { locked: false, autoFocus });
  }

  async _handleMessageComplete(snap) {
    const msg = this.thread.messages[this.stepIdx];
    this.feedEl.appendChild(el('div', { className: 'chat-bubble outgoing' }, msg.reply));
    this.feedEl.scrollTop = this.feedEl.scrollHeight;

    this.aggCorrect += snap.correctChars;
    this.aggTotal += snap.totalKeystrokes;
    this.aggErrors += snap.errorCount;
    this.aggMaxCombo = Math.max(this.aggMaxCombo, snap.maxCombo);
    this.aggPoints += snap.livePoints || 0;
    for (const iv of snap.intervalsMs) {
      if (this.aggIntervals.length < 600) this.aggIntervals.push(iv);
    }
    for (const [k, st] of Object.entries(snap.keyStats)) {
      if (!this.aggKeyStats[k]) this.aggKeyStats[k] = { hits: 0, misses: 0, totalLatencyMs: 0 };
      this.aggKeyStats[k].hits += st.hits;
      this.aggKeyStats[k].misses += st.misses;
      this.aggKeyStats[k].totalLatencyMs += st.totalLatencyMs;
    }

    this.stepIdx += 1;
    if (this.stepIdx < this.thread.messages.length) {
      soundEngine.playComboChord();
      this._loadStep(true);
      return;
    }

    // Entire conversation sprint completed!
    clearInterval(this.timerHandle);
    const totalElapsedMs = Math.max(900, Math.round(performance.now() - (this.sprintStartedAt || performance.now())));
    // Account for space separators used in server canonical joining
    const joinSpaces = Math.max(0, this.thread.messages.length - 1);
    const id = this.getIdentity();

    try {
      const res = await apiRequest('/api/runs', {
        method: 'POST',
        body: {
          mode: 'texting',
          deviceClass: id.deviceClass,
          handle: id.handle,
          promptId: this.thread.id,
          category: 'texting',
          correctChars: this.aggCorrect + joinSpaces,
          totalKeystrokes: this.aggTotal + joinSpaces,
          errorCount: this.aggErrors,
          maxCombo: this.aggMaxCombo,
          elapsedMs: totalElapsedMs,
          intervalsMs: this.aggIntervals,
          keyStats: this.aggKeyStats
        }
      });

      renderPointsReveal(this.resultEl, {
        points: res.points,
        pointsBreakdown: res.pointsBreakdown,
        headline: `Sprint Done! ${res.wpm} WPM • ${res.accuracy}% (${id.deviceClass.toUpperCase()})`,
        badgeText: res.verified ? 'VERIFIED' : 'UNVERIFIED',
        badgeClass: res.verified ? 'badge-mint' : 'badge-orange'
      });
      this.onRunSaved(res, this.aggKeyStats);
    } catch (err) {
      showToast(err.message);
    }
  }
}
