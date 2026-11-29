import { apiRequest } from './api.mjs';
import { soundEngine } from './audio.mjs';
import { TypingSession } from './typing-engine.mjs';
import { clearNode, el, renderPointsReveal, showToast, updateHud } from './ui.mjs';

export class ArcadeController {
  constructor({ getIdentity, onRunSaved }) {
    this.getIdentity = getIdentity;
    this.onRunSaved = onRunSaved;

    this.daily = null;
    this.endlessPrompt = null;
    this.endlessScore = 0;
    this.endlessStreak = 0;
    this.endlessCleared = 0;
    this.prevEndlessErrors = 0;
    this.prevEndlessCorrect = 0;

    this.dailyResultEl = document.getElementById('daily-result');
    this.multiplierEl = document.getElementById('endless-multiplier');
    this.scoreEl = document.getElementById('endless-score');
    this.streakEl = document.getElementById('endless-streak');
    this.clearedEl = document.getElementById('endless-cleared');

    this.dailyTyping = new TypingSession({
      displayEl: document.getElementById('daily-prompt-display'),
      inputEl: document.getElementById('daily-input'),
      onUpdate: (snap) => updateHud(snap),
      onComplete: (snap) => this._completeDaily(snap)
    });

    this.endlessTyping = new TypingSession({
      displayEl: document.getElementById('endless-prompt-display'),
      inputEl: document.getElementById('endless-input'),
      onUpdate: (snap) => this._updateEndless(snap),
      onComplete: (snap) => this._completeEndlessTrack(snap)
    });

    document.getElementById('btn-daily-reset').addEventListener('click', () => {
      if (this.daily) this.loadDaily(this.daily, { autoFocus: true });
    });

    document.getElementById('btn-endless-reset').addEventListener('click', () => {
      this.resetEndless({ autoFocus: true });
    });
  }

  initDaily(daily) {
    this.daily = daily;
    this.loadDaily(daily, { autoFocus: false });
    this.resetEndless({ autoFocus: false });
  }

  loadDaily(daily, { autoFocus = false } = {}) {
    this.daily = daily;
    this.dailyResultEl.classList.add('hidden');
    document.getElementById('daily-date-badge').textContent = daily.dateKey;
    document.getElementById('daily-title').textContent = daily.title;
    document.getElementById('daily-bpm').textContent = `${daily.bpm} BPM`;
    this.dailyTyping.load(daily.text, { locked: false, autoFocus });
  }

  async _completeDaily(snap) {
    const id = this.getIdentity();
    try {
      const res = await apiRequest('/api/runs', {
        method: 'POST',
        body: {
          mode: 'daily',
          deviceClass: id.deviceClass,
          handle: id.handle,
          promptId: this.daily.promptId,
          category: this.daily.category,
          correctChars: snap.correctChars,
          totalKeystrokes: snap.totalKeystrokes,
          errorCount: snap.errorCount,
          maxCombo: snap.maxCombo,
          elapsedMs: snap.elapsedMs,
          intervalsMs: snap.intervalsMs,
          keyStats: snap.keyStats
        }
      });

      renderPointsReveal(this.dailyResultEl, {
        points: res.points,
        pointsBreakdown: res.pointsBreakdown,
        headline: `Daily Logged! ${res.wpm} WPM • ${res.accuracy}%`,
        badgeText: res.verified ? 'DAILY VERIFIED' : 'FLAGGED',
        badgeClass: 'badge-orange'
      });
      this.onRunSaved(res, snap.keyStats);
    } catch (err) {
      showToast(err.message);
    }
  }

  async resetEndless({ autoFocus = false } = {}) {
    this.endlessScore = 0;
    this.endlessStreak = 0;
    this.endlessCleared = 0;
    this._renderEndlessHud();
    await this._loadNextEndlessTrack(autoFocus);
  }

  async _loadNextEndlessTrack(autoFocus = true) {
    try {
      const data = await apiRequest('/api/prompt?category=all');
      this.endlessPrompt = data.prompt;
      this.prevEndlessErrors = 0;
      this.prevEndlessCorrect = 0;
      document.getElementById('endless-title').textContent = `Track #${this.endlessCleared + 1} — ${this.endlessPrompt.title}`;
      document.getElementById('endless-bpm').textContent = `${this.endlessPrompt.bpm} BPM`;
      this.endlessTyping.load(this.endlessPrompt.text, { locked: false, autoFocus });
    } catch (err) {
      showToast(err.message);
    }
  }

  _getMultiplier() {
    if (this.endlessStreak >= 120) return 5;
    if (this.endlessStreak >= 75) return 3;
    if (this.endlessStreak >= 30) return 2;
    return 1;
  }

  _updateEndless(snap) {
    if (snap.errorCount > this.prevEndlessErrors) {
      this.endlessStreak = 0;
      this.prevEndlessErrors = snap.errorCount;
    } else if (snap.correctChars > this.prevEndlessCorrect) {
      const gained = snap.correctChars - this.prevEndlessCorrect;
      this.endlessStreak += gained;
      this.endlessScore += gained * 10 * this._getMultiplier();
      this.prevEndlessCorrect = snap.correctChars;
    }
    this._renderEndlessHud();
    updateHud({ wpm: snap.wpm, accuracy: snap.accuracy, combo: this.endlessStreak });
  }

  _renderEndlessHud() {
    const mult = this._getMultiplier();
    this.scoreEl.textContent = this.endlessScore.toLocaleString();
    this.streakEl.textContent = `${this.endlessStreak}`;
    this.clearedEl.textContent = `${this.endlessCleared}`;
    this.multiplierEl.textContent = mult >= 5 ? '5x HYPHY OVERDRIVE!' : `${mult}x FLOW`;
    this.multiplierEl.classList.toggle('hyphy', mult >= 5);
  }

  async _completeEndlessTrack(snap) {
    this.endlessCleared += 1;
    this.endlessScore += 500 * this._getMultiplier();
    this._renderEndlessHud();
    soundEngine.playComboChord();

    const id = this.getIdentity();
    try {
      const res = await apiRequest('/api/runs', {
        method: 'POST',
        body: {
          mode: 'endless',
          deviceClass: id.deviceClass,
          handle: id.handle,
          promptId: this.endlessPrompt.id,
          category: this.endlessPrompt.category,
          correctChars: snap.correctChars,
          totalKeystrokes: snap.totalKeystrokes,
          errorCount: snap.errorCount,
          maxCombo: this.endlessStreak,
          elapsedMs: snap.elapsedMs,
          intervalsMs: snap.intervalsMs,
          keyStats: snap.keyStats
        }
      });
      this.onRunSaved(res, snap.keyStats);
    } catch {
      // Keep endless flow moving smoothly
    }

    showToast(`Track cleared! +${500 * this._getMultiplier()} pts — next track live!`);
    await this._loadNextEndlessTrack(true);
  }
}
