// Subtle W3C Vibration API Haptic Feedback Engine (zero-dependency)

class BayHapticsEngine {
  constructor() {
    this.supported = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    this.enabled = true;
    this.lastPulseAt = 0;

    try {
      const saved = window.localStorage.getItem('hf_haptics');
      if (saved === '0') this.enabled = false;
    } catch {
      // Ignore private-mode storage restrictions
    }
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    try {
      window.localStorage.setItem('hf_haptics', this.enabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    if (this.enabled) {
      this._pulse(12, true);
    }
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  _pulse(pattern, force = false) {
    if (!this.supported || !this.enabled) return;
    const now = performance.now();
    if (!force && now - this.lastPulseAt < 20) return;
    this.lastPulseAt = now;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Some browsers block vibrate before first user gesture
    }
  }

  key() {
    // Ultra-light micro-tick for individual characters
    this._pulse(7);
  }

  word() {
    // Crisp, distinct subtle pulse on every completed word (bypasses letter throttle)
    this._pulse([14, 16, 10], true);
  }

  error() {
    // Distinct subtle double-bump for uh-oh typos
    this._pulse([24, 30, 18], true);
  }

  combo() {
    // Crisp celebratory double-tap on streak milestones
    this._pulse([12, 22, 16], true);
  }

  countdown(go = false) {
    this._pulse(go ? 30 : 14, true);
  }

  finish() {
    // Subtle 3-beat victory rhythm
    this._pulse([16, 32, 20, 32, 36], true);
  }
}

export const haptics = new BayHapticsEngine();
