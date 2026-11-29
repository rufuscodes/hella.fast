// Server-authoritative run verifier & cadence anti-cheat engine

const MAX_PLAUSIBLE_WPM_DESKTOP = 265;
const MAX_PLAUSIBLE_WPM_MOBILE = 175;

export function verifyRunMetrics({
  expectedText,
  correctChars,
  totalKeystrokes,
  errorCount,
  elapsedMs,
  deviceClass = 'desktop',
  intervalsMs = [],
  maxWpmDesktop = MAX_PLAUSIBLE_WPM_DESKTOP,
  maxWpmMobile = MAX_PLAUSIBLE_WPM_MOBILE
}) {
  const reasons = [];

  if (typeof expectedText !== 'string' || expectedText.length < 10) {
    return { valid: false, verified: false, wpm: 0, rawWpm: 0, accuracy: 0, reasons: ['invalid_text'] };
  }

  const len = expectedText.length;
  const safeElapsedMs = Number(elapsedMs);
  const safeCorrect = Number(correctChars);
  const safeTotal = Number(totalKeystrokes);
  const safeErrors = Number(errorCount);

  if (
    !Number.isFinite(safeElapsedMs) || safeElapsedMs < 800 || safeElapsedMs > 30 * 60 * 1000 ||
    !Number.isFinite(safeCorrect) || safeCorrect < 0 || safeCorrect > len + 5 ||
    !Number.isFinite(safeTotal) || safeTotal < safeCorrect || safeTotal > len * 10 ||
    !Number.isFinite(safeErrors) || safeErrors < 0 || safeErrors > safeTotal
  ) {
    return { valid: false, verified: false, wpm: 0, rawWpm: 0, accuracy: 0, reasons: ['invalid_bounds'] };
  }

  const minutes = safeElapsedMs / 60_000;
  // Standard typing formula: 1 word = 5 characters
  const wpm = Math.max(0, Math.round((safeCorrect / 5) / minutes));
  const rawWpm = Math.max(0, Math.round((safeTotal / 5) / minutes));
  const accuracy = safeTotal > 0
    ? Number(Math.max(0, Math.min(100, ((safeTotal - safeErrors) / safeTotal) * 100)).toFixed(1))
    : 0;

  const wpmCap = deviceClass === 'mobile' ? maxWpmMobile : maxWpmDesktop;
  if (wpm > wpmCap) {
    reasons.push('exceeds_plausible_wpm');
  }

  // Analyze inter-keystroke interval distribution if provided
  if (Array.isArray(intervalsMs) && intervalsMs.length >= 20) {
    const cleanIntervals = intervalsMs
      .slice(0, 600)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 0 && n < 10_000);

    if (cleanIntervals.length >= 20) {
      const mean = cleanIntervals.reduce((a, b) => a + b, 0) / cleanIntervals.length;
      const variance = cleanIntervals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / cleanIntervals.length;
      const stdDev = Math.sqrt(variance);

      // Robotic macro detector: human keystroke stdDev over 20+ chars is never near-zero
      if (mean > 0 && stdDev < 2.5) {
        reasons.push('robotic_cadence');
      }

      // Copy-paste burst detector: too many sub-8ms keystrokes in a row
      const ultraFast = cleanIntervals.filter((n) => n < 8).length;
      if (ultraFast / cleanIntervals.length > 0.35) {
        reasons.push('paste_burst_detected');
      }
    }
  }

  const verified = reasons.length === 0 && accuracy >= 60 && safeCorrect >= Math.floor(len * 0.7);

  return {
    valid: true,
    verified,
    wpm,
    rawWpm,
    accuracy,
    reasons
  };
}
