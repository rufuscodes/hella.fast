import { el } from './ui.mjs';

const ROWS = [
  [
    { id: 'q', label: 'Q' }, { id: 'w', label: 'W' }, { id: 'e', label: 'E' },
    { id: 'r', label: 'R' }, { id: 't', label: 'T' }, { id: 'y', label: 'Y' },
    { id: 'u', label: 'U' }, { id: 'i', label: 'I' }, { id: 'o', label: 'O' },
    { id: 'p', label: 'P' }, { id: 'backspace', label: '⌫ BKSP', wide: 'bksp' }
  ],
  [
    { id: 'a', label: 'A' }, { id: 's', label: 'S' }, { id: 'd', label: 'D' },
    { id: 'f', label: 'F', home: true }, { id: 'g', label: 'G' }, { id: 'h', label: 'H' },
    { id: 'j', label: 'J', home: true }, { id: 'k', label: 'K' }, { id: 'l', label: 'L' },
    { id: ';', label: ';' }, { id: "'", label: "'" }
  ],
  [
    { id: 'shift', label: '⇧ SHIFT', wide: 'shift' },
    { id: 'z', label: 'Z' }, { id: 'x', label: 'X' }, { id: 'c', label: 'C' },
    { id: 'v', label: 'V' }, { id: 'b', label: 'B' }, { id: 'n', label: 'N' },
    { id: 'm', label: 'M' }, { id: ',', label: ',' }, { id: '.', label: '.' },
    { id: '/', label: '/' }
  ],
  [
    { id: ' ', label: 'SPACE', wide: 'space' }
  ]
];

const SHIFTED_MAP = Object.freeze({
  ':': ';',
  '"': "'",
  '<': ',',
  '>': '.',
  '?': '/',
  '!': '1',
  '@': '2',
  '#': '3',
  '$': '4',
  '%': '5'
});

function resolveKeyId(charOrKey) {
  if (!charOrKey) return { id: '', needsShift: false };
  if (charOrKey === 'Backspace') return { id: 'backspace', needsShift: false };
  if (charOrKey === 'Shift') return { id: 'shift', needsShift: false };
  if (charOrKey === ' ') return { id: ' ', needsShift: false };
  if (Object.prototype.hasOwnProperty.call(SHIFTED_MAP, charOrKey)) {
    return { id: SHIFTED_MAP[charOrKey], needsShift: true };
  }
  const lower = charOrKey.toLowerCase();
  const needsShift = charOrKey.length === 1 && charOrKey !== lower && /[A-Z]/.test(charOrKey);
  return { id: lower, needsShift };
}

const INSTANCES = new Set();
let globalMinimized = false;
try {
  globalMinimized = window.localStorage.getItem('hf_mini_kbd_min') === '1';
} catch {
  // Ignore private-mode storage restrictions
}

export function isMiniKbdMinimized() {
  return globalMinimized;
}

export function setMiniKbdMinimized(flag) {
  globalMinimized = Boolean(flag);
  try {
    window.localStorage.setItem('hf_mini_kbd_min', globalMinimized ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
  for (const inst of INSTANCES) {
    inst._syncVisibility();
  }
}

export function toggleMiniKbdMinimized() {
  setMiniKbdMinimized(!globalMinimized);
  return globalMinimized;
}

export class MiniKeyboard {
  constructor(hostEl, insertBeforeEl = null) {
    this.hostEl = hostEl;
    this.insertBeforeEl = insertBeforeEl;
    this.keyEls = new Map();
    this.flashTimers = new Map();
    this.hintEl = null;
    this.toggleBtn = null;
    this.rootEl = null;
    this.autoHidden = false;
    this.hasError = false;
    this._mount();
    INSTANCES.add(this);
    this._syncVisibility();
  }

  _mount() {
    if (!this.hostEl) return;

    this.toggleBtn = el('button', {
      type: 'button',
      className: 'mk-toggle-btn',
      title: 'Minimize or show mini keyboard'
    }, 'Hide ⌨');

    this.toggleBtn.addEventListener('pointerdown', (e) => {
      // Prevent stealing focus from the typing input
      e.preventDefault();
    });
    this.toggleBtn.addEventListener('click', () => {
      toggleMiniKbdMinimized();
      window.dispatchEvent(new CustomEvent('hf:kbd-pref-change'));
    });

    this.hintEl = el('div', { className: 'mk-hint', 'aria-live': 'polite' },
      el('span', { className: 'mk-hint-dot' }),
      el('span', { className: 'mk-hint-text' }, 'Sync ready — type highlighted key'),
      this.toggleBtn
    );

    const rowsEl = el('div', { className: 'mk-rows', 'aria-hidden': 'true' });
    for (const row of ROWS) {
      const rowNode = el('div', { className: 'mk-row' });
      for (const spec of row) {
        const cls = [
          'mk-key',
          spec.wide ? `mk-${spec.wide}` : '',
          spec.home ? 'mk-home' : ''
        ].filter(Boolean).join(' ');
        const keyNode = el('div', { className: cls }, spec.label);
        this.keyEls.set(spec.id, keyNode);
        rowNode.appendChild(keyNode);
      }
      rowsEl.appendChild(rowNode);
    }

    this.rootEl = el('div', { className: 'mini-kbd' }, this.hintEl, rowsEl);
    if (this.insertBeforeEl && this.insertBeforeEl.parentNode === this.hostEl) {
      this.hostEl.insertBefore(this.rootEl, this.insertBeforeEl);
    } else {
      this.hostEl.appendChild(this.rootEl);
    }
  }

  setAutoHidden(hidden) {
    this.autoHidden = Boolean(hidden);
    this._syncVisibility();
  }

  _syncVisibility() {
    if (!this.rootEl) return;
    const hideRows = globalMinimized || this.autoHidden;
    this.rootEl.classList.toggle('mk-minimized', hideRows);
    this.rootEl.classList.toggle('mk-autohidden', this.autoHidden && !this.hasError);
    if (this.toggleBtn) {
      this.toggleBtn.textContent = globalMinimized ? 'Show ⌨' : 'Hide ⌨';
      this.toggleBtn.classList.toggle('hidden', this.autoHidden);
    }
  }

  setTarget(nextChar, hasError = false) {
    this.hasError = Boolean(hasError);
    // Clear previous target highlights
    for (const node of this.keyEls.values()) {
      node.classList.remove('mk-next', 'mk-bksp-alert');
    }

    const bkspEl = this.keyEls.get('backspace');
    const shiftEl = this.keyEls.get('shift');
    const hintText = this.hintEl?.querySelector('.mk-hint-text');

    if (hasError) {
      if (bkspEl) bkspEl.classList.add('mk-bksp-alert');
      if (this.hintEl) {
        this.hintEl.classList.add('is-error');
        if (hintText) hintText.textContent = 'Typo — hit ⌫ Backspace to fix!';
      }
      this._syncVisibility();
      return;
    }

    if (this.hintEl) {
      this.hintEl.classList.remove('is-error');
    }

    const { id, needsShift } = resolveKeyId(nextChar);
    const targetNode = this.keyEls.get(id);
    if (targetNode) targetNode.classList.add('mk-next');
    if (needsShift && shiftEl) shiftEl.classList.add('mk-next');

    if (hintText) {
      if (!nextChar) {
        hintText.textContent = 'Track complete! 🏆';
      } else if (nextChar === ' ') {
        hintText.textContent = 'Next: SPACE';
      } else {
        hintText.textContent = needsShift
          ? `Next: ⇧ SHIFT + ${nextChar.toUpperCase()}`
          : `Next key: ${nextChar.toUpperCase()}`;
      }
    }
    this._syncVisibility();
  }

  pressKey(charOrKey, state = 'hit') {
    const { id } = resolveKeyId(charOrKey);
    const node = this.keyEls.get(id);
    if (!node) return;

    node.classList.remove('mk-hit', 'mk-miss', 'mk-down');
    void node.offsetWidth;
    node.classList.add('mk-down', state === 'miss' ? 'mk-miss' : 'mk-hit');

    clearTimeout(this.flashTimers.get(id));
    const t = setTimeout(() => {
      node.classList.remove('mk-down', 'mk-hit', 'mk-miss');
    }, 150);
    this.flashTimers.set(id, t);
  }

  setKeyDown(keyName, isDown) {
    const { id } = resolveKeyId(keyName);
    const node = this.keyEls.get(id);
    if (!node) return;
    node.classList.toggle('mk-down', isDown);
  }
}
