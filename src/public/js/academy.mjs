import { apiRequest } from './api.mjs';
import { TypingSession } from './typing-engine.mjs';
import { clearNode, el, renderPointsReveal, showToast, updateHud } from './ui.mjs';

const KEYBOARD_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/'],
  [' ']
];

export class AcademyController {
  constructor({ getIdentity, onRunSaved }) {
    this.getIdentity = getIdentity;
    this.onRunSaved = onRunSaved;

    this.lessons = [];
    this.activeLesson = null;
    this.keyStatsMap = new Map(); // char -> { hits, misses, totalLatencyMs }
    this.keyNodes = new Map();    // char -> DOM element

    this.cardsEl = document.getElementById('academy-lesson-cards');
    this.titleEl = document.getElementById('academy-title');
    this.focusEl = document.getElementById('academy-focus');
    this.resultEl = document.getElementById('academy-result');
    this.heatmapPanelEl = document.getElementById('heatmap-panel');
    this.heatmapToggleBtn = document.getElementById('btn-toggle-heatmap');
    this.heatmapEl = document.getElementById('keyboard-heatmap');
    this.summaryEl = document.getElementById('weak-keys-summary');
    this.inputEl = document.getElementById('academy-input');

    this.typing = new TypingSession({
      displayEl: document.getElementById('academy-prompt-display'),
      inputEl: this.inputEl,
      onUpdate: (snap) => updateHud(snap),
      onNextKey: (ch) => this._highlightNextKey(ch),
      onComplete: (snap) => this._handleLessonComplete(snap)
    });

    this._buildKeyboard();

    // Auto-hide heatmap while actively typing so Academy stays clean & distraction-free
    this.inputEl.addEventListener('focus', () => this.setHeatmapVisible(false));
    if (this.heatmapToggleBtn) {
      this.heatmapToggleBtn.addEventListener('click', () => {
        const currentlyHidden = this.heatmapPanelEl?.classList.contains('hidden');
        this.setHeatmapVisible(Boolean(currentlyHidden));
      });
    }

    document.getElementById('btn-adaptive-drill').addEventListener('click', () => {
      this.loadAdaptiveDrill();
    });
  }

  setHeatmapVisible(visible) {
    if (!this.heatmapPanelEl) return;
    this.heatmapPanelEl.classList.toggle('hidden', !visible);
    if (this.heatmapToggleBtn) {
      this.heatmapToggleBtn.textContent = visible ? '📊 Hide Heatmap' : '📊 Show Heatmap';
    }
  }

  initLessons(lessons, serverKeyStats = []) {
    this.lessons = lessons || [];
    this.loadServerKeyStats(serverKeyStats);
    this._renderLessonCards();
    if (this.lessons.length > 0) {
      this.selectLesson(this.lessons[0], { autoFocus: false });
    }
  }

  loadServerKeyStats(rows = []) {
    for (const r of rows) {
      const k = String(r.key || '').toLowerCase();
      if (!k) continue;
      this.keyStatsMap.set(k, {
        hits: Number(r.hits) || 0,
        misses: Number(r.misses) || 0,
        totalLatencyMs: (Number(r.avgLatencyMs) || 0) * (Number(r.hits) || 0)
      });
    }
    this._refreshHeatmap();
  }

  mergeLocalKeyStats(statsObj) {
    if (!statsObj || typeof statsObj !== 'object') return;
    for (const [rawKey, val] of Object.entries(statsObj)) {
      const k = rawKey.toLowerCase();
      const prev = this.keyStatsMap.get(k) || { hits: 0, misses: 0, totalLatencyMs: 0 };
      prev.hits += Number(val.hits) || 0;
      prev.misses += Number(val.misses) || 0;
      prev.totalLatencyMs += Number(val.totalLatencyMs) || 0;
      this.keyStatsMap.set(k, prev);
    }
    this._refreshHeatmap();
  }

  _buildKeyboard() {
    clearNode(this.heatmapEl);
    this.keyNodes.clear();
    for (const row of KEYBOARD_ROWS) {
      const rowEl = el('div', { className: 'kb-row' });
      for (const ch of row) {
        const label = ch === ' ' ? 'SPACE' : ch.toUpperCase();
        const statSpan = el('span', { className: 'kb-key-stat' }, '--');
        const keyEl = el(
          'div',
          { className: `kb-key${ch === ' ' ? ' space-key' : ''}` },
          el('span', {}, label),
          statSpan
        );
        this.keyNodes.set(ch, { keyEl, statSpan });
        rowEl.appendChild(keyEl);
      }
      this.heatmapEl.appendChild(rowEl);
    }
  }

  _highlightNextKey(ch) {
    const lower = String(ch || '').toLowerCase();
    for (const [k, { keyEl }] of this.keyNodes) {
      keyEl.classList.toggle('target-next', k === lower);
    }
  }

  _getWeakKeys() {
    const list = [];
    for (const [k, st] of this.keyStatsMap) {
      if (!/^[a-z]$/.test(k)) continue;
      const total = st.hits + st.misses;
      if (total < 2) continue;
      const acc = (st.hits / total) * 100;
      const avgLat = st.hits > 0 ? st.totalLatencyMs / st.hits : 500;
      list.push({ key: k, acc, avgLat, misses: st.misses });
    }
    list.sort((a, b) => a.acc - b.acc || b.avgLat - a.avgLat);
    return list;
  }

  _refreshHeatmap() {
    for (const [ch, { keyEl, statSpan }] of this.keyNodes) {
      keyEl.classList.remove('heat-good', 'heat-warn', 'heat-bad');
      const st = this.keyStatsMap.get(ch);
      if (!st || st.hits + st.misses === 0) {
        statSpan.textContent = '--';
        continue;
      }
      const acc = Math.round((st.hits / (st.hits + st.misses)) * 100);
      statSpan.textContent = `${acc}%`;
      if (acc >= 95) keyEl.classList.add('heat-good');
      else if (acc >= 80) keyEl.classList.add('heat-warn');
      else keyEl.classList.add('heat-bad');
    }

    const weak = this._getWeakKeys().slice(0, 5);
    if (weak.length === 0) {
      this.summaryEl.textContent = 'Complete any drill or race to build your live weak-key accuracy map.';
    } else {
      const desc = weak.map((w) => `${w.key.toUpperCase()} (${Math.round(w.acc)}%)`).join(' • ');
      this.summaryEl.textContent = `Top Coach Targets: ${desc}`;
    }
  }

  _renderLessonCards() {
    clearNode(this.cardsEl);
    for (const lesson of this.lessons) {
      const card = el(
        'button',
        {
          className: `lesson-card${this.activeLesson?.id === lesson.id ? ' active' : ''}`,
          onClick: () => this.selectLesson(lesson, { autoFocus: true })
        },
        el('div', { className: 'lesson-card-title' }, lesson.title),
        el('div', { className: 'lesson-card-meta' }, `Goal: ${lesson.targetWpm} WPM • ${lesson.focus}`)
      );
      this.cardsEl.appendChild(card);
    }
  }

  selectLesson(lesson, { autoFocus = true } = {}) {
    this.activeLesson = lesson;
    this.resultEl.classList.add('hidden');
    this.titleEl.textContent = lesson.title;
    this.focusEl.textContent = `Focus: ${lesson.focus}`;
    this._renderLessonCards();
    this.typing.load(lesson.text, { locked: false, autoFocus });
  }

  async loadAdaptiveDrill() {
    const weak = this._getWeakKeys().slice(0, 6).map((w) => w.key);
    try {
      const qs = weak.length > 0 ? `?keys=${encodeURIComponent(weak.join(','))}` : '';
      const data = await apiRequest(`/api/academy/adaptive${qs}`);
      const drill = data.drill;
      this.activeLesson = {
        id: drill.id,
        title: drill.title,
        focus: drill.focus,
        text: drill.text,
        targetWpm: 60
      };
      this.resultEl.classList.add('hidden');
      this.titleEl.textContent = drill.title;
      this.focusEl.textContent = `Adaptive Targets: ${drill.focus.toUpperCase()}`;
      this._renderLessonCards();
      this.typing.load(drill.text, { locked: false, autoFocus: true });
      showToast('Generated custom Adaptive Weak-Key Drill!');
    } catch (err) {
      showToast(err.message);
    }
  }

  async _handleLessonComplete(snap) {
    this.mergeLocalKeyStats(snap.keyStats);
    const id = this.getIdentity();
    try {
      const res = await apiRequest('/api/runs', {
        method: 'POST',
        body: {
          mode: 'academy',
          deviceClass: id.deviceClass,
          handle: id.handle,
          promptId: this.activeLesson.id,
          promptText: this.activeLesson.text,
          category: 'academy',
          correctChars: snap.correctChars,
          totalKeystrokes: snap.totalKeystrokes,
          errorCount: snap.errorCount,
          maxCombo: snap.maxCombo,
          elapsedMs: snap.elapsedMs,
          intervalsMs: snap.intervalsMs,
          keyStats: snap.keyStats
        }
      });

      const goalMet = res.wpm >= (this.activeLesson.targetWpm || 40) && res.accuracy >= 92;
      renderPointsReveal(this.resultEl, {
        points: res.points,
        pointsBreakdown: res.pointsBreakdown,
        headline: `${res.wpm} WPM • ${res.accuracy}% • ${snap.maxCombo}x`,
        badgeText: goalMet ? 'LESSON MASTERED' : 'KEEP DRILLING',
        badgeClass: goalMet ? 'badge-mint' : 'badge-orange'
      });
      this.setHeatmapVisible(true);
      this.onRunSaved(res, snap.keyStats);
    } catch (err) {
      showToast(err.message);
    }
  }
}
