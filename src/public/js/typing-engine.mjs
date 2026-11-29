import { soundEngine } from './audio.mjs';
import { MiniKeyboard } from './mini-keyboard.mjs';
import { clearNode, el, showToast } from './ui.mjs';

const GOOD_EMOJIS_BASE = ['🔥', '⚡', '😎', '✨', '🚀', '🎯', '💨', '🎹', '🥁', '💿', '🎷', '🌉'];
const GOOD_EMOJIS_HOT = ['🤩', '👑', '💎', '🛸', '🎸', '🎺', '🕺', '🌊', '🔥', '⚡'];
const GOOD_EMOJIS_HYPHY = ['🤯', '💯', '🌟', '☄️', '👑', '🐉', '🛸', '🔥', '⚡', '🏆'];
const UHOH_EMOJIS = ['😬', '🫣', '😵‍💫', '😱', '🫠', '🤦', '💥', '🚨', '😳', '🙊'];

const BAYRUNNER_THEMES = Object.freeze({
  'solo-prompt-display': { cls: 'br-bay', label: '415 → 510', icon: '⚡', sprite: '/assets/sprite-coupe.jpg', endIcon: '🌉' },
  'race-prompt-display': { cls: 'br-race', label: 'TRANSBAY', icon: '🚆', sprite: '/assets/sprite-bart.jpg', endIcon: '🏁' },
  'texting-prompt-display': { cls: 'br-texting', label: '510 THUMBS', icon: '📱', sprite: '/assets/sprite-vinyl.jpg', endIcon: '💬' },
  'academy-prompt-display': { cls: 'br-academy', label: 'FILLMORE', icon: '🎷', sprite: '/assets/sprite-sax.jpg', endIcon: '🎯' },
  'daily-prompt-display': { cls: 'br-daily', label: 'DAILY BAY', icon: '🌉', sprite: '/assets/logo-hella-fast.jpg', endIcon: '👑' },
  'endless-prompt-display': { cls: 'br-endless', label: 'HYPHY RUN', icon: '🔥', sprite: '/assets/sprite-coupe.jpg', endIcon: '♾️' }
});

function normalizeChar(ch) {
  if (!ch) return '';
  if (ch === '\u2018' || ch === '\u2019') return "'";
  if (ch === '\u201C' || ch === '\u201D') return '"';
  if (ch === '\u2014' || ch === '\u2013') return '-';
  if (ch === '\u00A0') return ' ';
  return ch;
}

function normalizeStr(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) out += normalizeChar(str[i]);
  return out;
}

/**
 * Guardrail against mobile autocomplete, autocorrect, swipe-typing, and paste:
 * Allows deletions (backspace) and genuine single-character insertions,
 * while rejecting multi-character bursts and silent autocorrect word rewrites.
 */
export function isSingleCharEdit(prev, next) {
  if (next === prev) return true;
  if (next.length < prev.length) return true; // Backspace / deletion always allowed
  if (next.length - prev.length > 1) return false; // Predictive bar tap, swipe, or paste
  if (next.length === prev.length) return false; // Same-length silent autocorrect swap (e.g. teh -> the)

  // next.length === prev.length + 1: verify at most 1 char was inserted without rewriting neighbors
  let p = 0;
  while (p < prev.length && prev[p] === next[p]) p++;
  let s = 0;
  while (s < prev.length - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++;
  return (p + s) >= prev.length;
}

export class TypingSession {
  constructor({ displayEl, inputEl, onUpdate, onComplete, onNextKey, onLockedTap }) {
    this.displayEl = displayEl;
    this.inputEl = inputEl;
    this.onUpdate = onUpdate || (() => {});
    this.onComplete = onComplete || (() => {});
    this.onNextKey = onNextKey || (() => {});
    this.onLockedTap = onLockedTap || null;

    this.text = '';
    this.spans = [];
    this.startedAt = null;
    this.lastKeyAt = null;
    this.finished = false;
    this.locked = false;

    this.prevValue = '';
    this.totalKeystrokes = 0;
    this.errorCount = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.livePoints = 0;
    this.intervalsMs = [];
    this.keyStats = Object.create(null);

    this.goodEmojiIdx = 0;
    this.uhohEmojiIdx = 0;
    this.lastEmoji = '🎧';
    this.stageEl = null;
    this.emojiEl = this._mountEmojiReactor();
    this.bayRunner = this._mountBayRunnerBar();
    const kbdAnchor = this.bayRunner?.barEl || this.stageEl;
    const kbdHost = kbdAnchor?.parentNode || this.inputEl.closest('.typing-deck') || this.inputEl.parentNode;
    this.miniKbd = new MiniKeyboard(kbdHost, kbdAnchor);

    this.lastGuardToastAt = 0;
    this._hardenInputForMobile();

    this._onInput = this._handleInput.bind(this);
    this._onBeforeInput = (e) => {
      if (this.locked || this.finished) return;
      const t = e.inputType || '';
      const data = typeof e.data === 'string' ? e.data : '';
      const isBlockedType =
        t === 'insertReplacementText' ||
        t === 'insertFromPaste' ||
        t === 'insertFromDrop' ||
        t === 'insertFromYank';
      const isMultiCharBurst =
        (t === 'insertText' || t === 'insertCompositionText' || t === 'insertFromComposition') &&
        data.length > 1;
      if (isBlockedType || isMultiCharBurst) {
        if (e.cancelable) e.preventDefault();
        this._rejectAutocompleteBurst();
      }
    };
    this._onPaste = (e) => {
      e.preventDefault();
      this._rejectAutocompleteBurst('Paste blocked — type each character!');
    };
    this._onDrop = (e) => {
      e.preventDefault();
      this._rejectAutocompleteBurst('Drop blocked — type each character!');
    };
    this._onDisplayClick = () => {
      if (this.locked && this.onLockedTap) {
        this.onLockedTap();
      }
      if (!this.inputEl.disabled) this.inputEl.focus();
    };
    this._onInputFocus = () => {
      if (this.locked && this.onLockedTap) {
        this.onLockedTap();
      }
    };

    this._onKeyDown = (e) => {
      if (this.miniKbd) {
        this.miniKbd.setKeyDown(e.key, true);
        if (e.key === 'Backspace') {
          this.miniKbd.pressKey('Backspace', 'hit');
        }
      }
      if (e.key === 'Enter' && !this.locked && !this.finished && this.text) {
        if (this.inputEl.value.trimEnd().length >= this.text.length - 1) {
          e.preventDefault();
          this._handleInput(true);
        }
      }
    };
    this._onKeyUp = (e) => {
      if (this.miniKbd) {
        this.miniKbd.setKeyDown(e.key, false);
      }
    };

    this.inputEl.addEventListener('beforeinput', this._onBeforeInput);
    this.inputEl.addEventListener('input', this._onInput);
    this.inputEl.addEventListener('focus', this._onInputFocus);
    this.inputEl.addEventListener('keydown', this._onKeyDown);
    this.inputEl.addEventListener('keyup', this._onKeyUp);
    this.inputEl.addEventListener('paste', this._onPaste);
    this.inputEl.addEventListener('drop', this._onDrop);
    this.displayEl.addEventListener('click', this._onDisplayClick);
  }

  _hardenInputForMobile() {
    if (!this.inputEl) return;
    this.inputEl.setAttribute('autocomplete', 'off');
    this.inputEl.setAttribute('autocorrect', 'off');
    this.inputEl.setAttribute('autocapitalize', 'none');
    this.inputEl.setAttribute('spellcheck', 'false');
    this.inputEl.setAttribute('data-gramm', 'false');
    this.inputEl.setAttribute('data-gramm_editor', 'false');
    this.inputEl.setAttribute('data-enable-grammarly', 'false');
  }

  _rejectAutocompleteBurst(reason = 'Autocomplete / swipe blocked — type 1 key at a time!') {
    if (this.inputEl.value !== this.prevValue) {
      this.inputEl.value = this.prevValue;
      try {
        const end = this.prevValue.length;
        this.inputEl.setSelectionRange(end, end);
      } catch {
        // Ignore on unsupported input types
      }
    }
    this._reactEmoji('uhoh');
    soundEngine.playError();
    this.inputEl.classList.remove('error-shake');
    void this.inputEl.offsetWidth;
    this.inputEl.classList.add('error-shake');
    const now = Date.now();
    if (now - this.lastGuardToastAt > 2600) {
      this.lastGuardToastAt = now;
      showToast(reason);
    }
  }

  _mountEmojiReactor() {
    const parent = this.displayEl.parentNode;
    if (!parent) return null;

    let stage = parent.classList && parent.classList.contains('prompt-stage') ? parent : null;
    if (!stage) {
      stage = el('div', { className: 'prompt-stage' });
      parent.insertBefore(stage, this.displayEl);
      stage.appendChild(this.displayEl);
    }

    let badge = stage.querySelector('.emoji-reactor');
    if (!badge) {
      badge = el('div', { className: 'emoji-reactor idle', 'aria-hidden': 'true' }, '🎧');
      stage.appendChild(badge);
    }
    this.stageEl = stage;
    return badge;
  }

  _mountBayRunnerBar() {
    if (!this.stageEl || !this.stageEl.parentNode) return null;
    const parent = this.stageEl.parentNode;
    const id = this.displayEl.id || '';
    const cfg = BAYRUNNER_THEMES[id] || { cls: 'br-bay', label: 'BAYRUNNER', icon: '⚡', endIcon: '🏁' };

    const existing = parent.querySelector(`.bayrunner-bar[data-for="${id}"]`);
    if (existing) existing.remove();

    const fillEl = el('div', { className: 'br-fill' });
    const runnerEl = cfg.sprite
      ? el('span', { className: 'br-runner br-runner-sprite', 'aria-hidden': 'true' },
          el('img', { src: cfg.sprite, alt: '', className: 'br-runner-img' })
        )
      : el('span', { className: 'br-runner', 'aria-hidden': 'true' }, cfg.icon);
    const pctEl = el('span', { className: 'br-pct' }, '0%');
    const railEl = el('div', { className: 'br-rail' },
      el('div', { className: 'br-cables', 'aria-hidden': 'true' }),
      fillEl,
      runnerEl
    );

    const barEl = el(
      'div',
      { className: `bayrunner-bar ${cfg.cls}`, dataset: { for: id } },
      el('span', { className: 'br-tag' }, cfg.label),
      railEl,
      el('span', { className: 'br-end', 'aria-hidden': 'true' }, cfg.endIcon),
      pctEl
    );

    parent.insertBefore(barEl, this.stageEl);
    return { barEl, fillEl, runnerEl, pctEl, cfg };
  }

  _updateBayRunner(progress, state = 'idle') {
    if (!this.bayRunner) return;
    const pct = Math.max(0, Math.min(100, Math.round((Number(progress) || 0) * 100)));
    const { barEl, fillEl, runnerEl, pctEl } = this.bayRunner;

    fillEl.style.width = `${pct}%`;
    runnerEl.style.left = `${Math.max(4, Math.min(96, pct))}%`;
    pctEl.textContent = `${pct}%`;

    barEl.classList.toggle('br-turbo', state !== 'uhoh' && this.combo >= 15);
    barEl.classList.toggle('br-finish', state === 'finish' || pct >= 100);
    if (state === 'uhoh') {
      barEl.classList.remove('br-stumble');
      void barEl.offsetWidth;
      barEl.classList.add('br-stumble');
    } else if (state === 'idle') {
      barEl.classList.remove('br-stumble', 'br-turbo', 'br-finish');
    }
  }

  _spawnPointFloat(label, tone = 'good') {
    if (!this.stageEl) return;
    const existing = this.stageEl.querySelectorAll('.float-pts');
    if (existing.length >= 5) {
      existing[0].remove();
    }
    const pop = el('span', { className: `float-pts ${tone}`, 'aria-hidden': 'true' }, label);
    // Slight horizontal jitter so rapid pops fan out cleanly
    const jitter = Math.round((Math.random() - 0.5) * 26);
    pop.style.right = `${10 + jitter}px`;
    this.stageEl.appendChild(pop);
    setTimeout(() => pop.remove(), 620);
  }

  _reactEmoji(state) {
    if (!this.emojiEl) return;

    let emoji = '🎧';
    if (state === 'good') {
      const pool = this.combo >= 40
        ? GOOD_EMOJIS_HYPHY
        : this.combo >= 15
          ? GOOD_EMOJIS_HOT
          : GOOD_EMOJIS_BASE;
      this.goodEmojiIdx = (this.goodEmojiIdx + 1) % pool.length;
      emoji = pool[this.goodEmojiIdx];
      if (emoji === this.lastEmoji) {
        this.goodEmojiIdx = (this.goodEmojiIdx + 1) % pool.length;
        emoji = pool[this.goodEmojiIdx];
      }
    } else if (state === 'uhoh') {
      this.uhohEmojiIdx = (this.uhohEmojiIdx + 1) % UHOH_EMOJIS.length;
      emoji = UHOH_EMOJIS[this.uhohEmojiIdx];
      if (emoji === this.lastEmoji) {
        this.uhohEmojiIdx = (this.uhohEmojiIdx + 1) % UHOH_EMOJIS.length;
        emoji = UHOH_EMOJIS[this.uhohEmojiIdx];
      }
    } else if (state === 'finish') {
      emoji = '🏆';
    }

    this.lastEmoji = emoji;
    this.emojiEl.textContent = emoji;
    this.emojiEl.className = `emoji-reactor ${state}`;
    // Retrigger crisp pop/shake animation cleanly on every single keystroke
    void this.emojiEl.offsetWidth;
    this.emojiEl.classList.add(state === 'uhoh' ? 'anim-uhoh' : state === 'good' ? 'anim-pop' : 'anim-idle');
  }

  load(text, { locked = false, autoFocus = false, keepFocusable = false } = {}) {
    this.text = String(text || '');
    this.startedAt = null;
    this.lastKeyAt = null;
    this.finished = false;
    this.locked = locked;
    this.prevValue = '';
    this.totalKeystrokes = 0;
    this.errorCount = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.livePoints = 0;
    this.intervalsMs = [];
    this.keyStats = Object.create(null);

    this.inputEl.value = '';
    this.inputEl.disabled = locked && !keepFocusable;
    this.inputEl.classList.remove('error-shake');

    clearNode(this.displayEl);
    this.spans = [];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < this.text.length; i++) {
      const span = el('span', { className: i === 0 ? 'ch-current' : 'ch-pending' }, this.text[i]);
      this.spans.push(span);
      frag.appendChild(span);
    }
    this.displayEl.appendChild(frag);
    this.displayEl.scrollTop = 0;
    this._reactEmoji('idle');
    this._updateBayRunner(0, 'idle');
    if (this.miniKbd) this.miniKbd.setTarget(this.text[0] || '', false);
    this.onNextKey(this.text[0] || '');

    if (autoFocus && !locked) {
      this.inputEl.focus();
    }
  }

  _scrollCurrentIntoView(currentIndex) {
    const idx = Math.min(currentIndex, this.spans.length - 1);
    const activeSpan = this.spans[idx];
    if (!activeSpan) return;
    const box = this.displayEl;
    if (box.scrollHeight <= box.clientHeight + 2) return;

    const spanRect = activeSpan.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const relTop = (spanRect.top - boxRect.top) + box.scrollTop;
    const lineHeight = Number.parseFloat(getComputedStyle(box).lineHeight) || 24;

    // Keep completed lines scrolled away cleanly:
    // On compact 2-line mobile boxes, pin active line to top;
    // on 3-line boxes, keep at most 1 completed line above active line.
    const visibleLines = Math.max(1, Math.floor(box.clientHeight / lineHeight));
    const anchorOffset = visibleLines <= 2 ? 4 : Math.round(lineHeight * 0.25);
    const targetTop = Math.max(0, Math.round(relTop - anchorOffset));

    if (Math.abs(box.scrollTop - targetTop) >= 4) {
      box.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }

  focusForCountdown() {
    this.locked = true;
    this.inputEl.disabled = false;
    this.inputEl.value = '';
    this.inputEl.focus();
  }

  unlockAndFocus() {
    this.locked = false;
    this.inputEl.disabled = false;
    this.inputEl.value = '';
    this.prevValue = '';
    this.inputEl.focus();
  }

  lock({ keepFocusable = false } = {}) {
    this.locked = true;
    this.inputEl.disabled = !keepFocusable;
  }

  _recordKeyStat(expectedChar, isHit, latencyMs) {
    const k = expectedChar.toLowerCase();
    if (!this.keyStats[k]) {
      this.keyStats[k] = { hits: 0, misses: 0, totalLatencyMs: 0 };
    }
    if (isHit) {
      this.keyStats[k].hits += 1;
      if (latencyMs > 0 && latencyMs < 3000) {
        this.keyStats[k].totalLatencyMs += Math.round(latencyMs);
      }
    } else {
      this.keyStats[k].misses += 1;
    }
  }

  _handleInput(forceComplete = false) {
    if (this.locked) {
      // Ignore premature keystrokes during lobby/countdown while keeping mobile keyboard open!
      this.inputEl.value = '';
      if (this.onLockedTap) this.onLockedTap();
      return;
    }
    if (this.finished || !this.text) return;

    const val = this.inputEl.value;
    const now = performance.now();

    // Mobile autocomplete / autocorrect / swipe / paste guardrail
    if (!forceComplete && !isSingleCharEdit(this.prevValue, val)) {
      this._rejectAutocompleteBurst();
      return;
    }

    if (this.startedAt === null && val.length > 0) {
      this.startedAt = now;
    }

    const delta = val.length - this.prevValue.length;
    let hadErrorThisInput = false;
    if (delta > 0) {
      const latency = this.lastKeyAt !== null ? Math.round(now - this.lastKeyAt) : 0;
      if (this.lastKeyAt !== null && this.intervalsMs.length < 600) {
        this.intervalsMs.push(latency);
      }
      this.lastKeyAt = now;

      for (let idx = this.prevValue.length; idx < val.length && idx < this.text.length; idx++) {
        this.totalKeystrokes += 1;
        const expected = this.text[idx];
        const actual = val[idx];
        if (normalizeChar(actual) === normalizeChar(expected)) {
          this.combo += 1;
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          this._recordKeyStat(expected, true, latency);
          this._reactEmoji('good');
          if (this.miniKbd) this.miniKbd.pressKey(actual, 'hit');

          const mult = this.combo >= 50 ? 5 : this.combo >= 25 ? 3 : this.combo >= 10 ? 2 : 1;
          const isWordEnd = actual === ' ';
          const earned = isWordEnd ? (10 + 25) * mult : 10 * mult;
          this.livePoints += earned;

          if (this.combo > 0 && this.combo % 25 === 0) {
            soundEngine.playComboChord();
            this._spawnPointFloat(`+${earned} 🔥 ${this.combo}x`, 'hyphy');
          } else if (isWordEnd) {
            soundEngine.playKey(true);
            this._spawnPointFloat(`+${earned}`, mult >= 3 ? 'hyphy' : 'word');
          } else {
            soundEngine.playKey(false);
            this._spawnPointFloat(`+${earned}`, mult >= 5 ? 'hyphy' : 'good');
          }
          this.inputEl.classList.remove('error-shake');
        } else {
          hadErrorThisInput = true;
          this.errorCount += 1;
          this.combo = 0;
          this._recordKeyStat(expected, false, latency);
          this._reactEmoji('uhoh');
          if (this.miniKbd) this.miniKbd.pressKey(actual, 'miss');
          this._spawnPointFloat('MISS', 'uhoh');
          soundEngine.playError();
          this.inputEl.classList.add('error-shake');
        }
      }
    } else if (delta < 0 && this.miniKbd) {
      this.miniKbd.pressKey('Backspace', 'hit');
    }

    this.prevValue = val;

    // Count all matched characters + update span classes
    let matchedChars = 0;
    let hasActiveError = false;
    for (let i = 0; i < this.spans.length; i++) {
      const span = this.spans[i];
      if (i < val.length) {
        if (normalizeChar(val[i]) === normalizeChar(this.text[i])) {
          span.className = 'ch-correct';
          matchedChars++;
        } else {
          span.className = 'ch-wrong';
          hasActiveError = true;
        }
      } else if (i === val.length) {
        span.className = 'ch-current';
      } else {
        span.className = 'ch-pending';
      }
    }

    const elapsedMs = this.startedAt !== null ? Math.max(850, now - this.startedAt) : 850;
    const minutes = elapsedMs / 60_000;
    const safeTotalKeys = Math.max(this.totalKeystrokes, matchedChars);
    const wpm = Math.round((matchedChars / 5) / minutes);
    const rawWpm = Math.round((safeTotalKeys / 5) / minutes);
    const accuracy = safeTotalKeys > 0
      ? Number(Math.max(0, Math.min(100, ((safeTotalKeys - Math.min(this.errorCount, safeTotalKeys)) / safeTotalKeys) * 100)).toFixed(1))
      : 100;

    const nextChar = val.length < this.text.length ? this.text[val.length] : '';
    this._scrollCurrentIntoView(val.length);
    if (this.miniKbd) this.miniKbd.setTarget(nextChar, hasActiveError);
    this.onNextKey(nextChar);

    const snapshot = {
      correctChars: matchedChars,
      totalKeystrokes: safeTotalKeys,
      errorCount: Math.min(this.errorCount, safeTotalKeys),
      elapsedMs: Math.round(elapsedMs),
      wpm,
      rawWpm,
      accuracy,
      combo: this.combo,
      maxCombo: this.maxCombo,
      livePoints: this.livePoints,
      progress: this.text.length > 0 ? Math.min(1, val.length / this.text.length) : 0,
      intervalsMs: this.intervalsMs,
      keyStats: this.keyStats
    };

    this._updateBayRunner(snapshot.progress, hadErrorThisInput ? 'uhoh' : 'good');
    this.onUpdate(snapshot);

    // Finish cleanly when user completes the final character (handles mobile trailing space, smart quotes, or minor early typos)
    const normVal = normalizeStr(val);
    const normText = normalizeStr(this.text);
    const reachedEnd =
      forceComplete === true ||
      normVal === normText ||
      normVal.trimEnd() === normText ||
      val.length >= this.text.length;

    if (reachedEnd) {
      this.finished = true;
      this.locked = true;
      this.inputEl.disabled = true;
      try { this.inputEl.blur(); } catch { /* noop */ }
      this._reactEmoji('finish');
      this._updateBayRunner(1, 'finish');
      this._spawnPointFloat('DONE! 🏆', 'hyphy');
      soundEngine.playFinish();
      this.onComplete(snapshot);
    }
  }
}
