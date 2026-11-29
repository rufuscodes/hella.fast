// Canonical Server-Authoritative Arcade Points Calculator for hella.fast

export function calculateRunPoints({
  correctChars = 0,
  wpm = 0,
  accuracy = 0,
  maxCombo = 0,
  mode = 'solo',
  verified = true,
  pointsMultiplier = 1.0
}) {
  if (!verified) {
    return {
      keystrokePoints: 0,
      speedBonus: 0,
      accuracyBonus: 0,
      comboBonus: 0,
      modeBonus: 0,
      multiplier: 1,
      totalPoints: 0
    };
  }

  const safeChars = Math.max(0, Math.min(10_000, Math.floor(Number(correctChars) || 0)));
  const safeWpm = Math.max(0, Math.min(350, Math.floor(Number(wpm) || 0)));
  const safeAcc = Math.max(0, Math.min(100, Number(accuracy) || 0));
  const safeCombo = Math.max(0, Math.min(10_000, Math.floor(Number(maxCombo) || 0)));
  const safeMult = Number.isFinite(Number(pointsMultiplier))
    ? Math.max(0.5, Math.min(5.0, Number(pointsMultiplier)))
    : 1.0;

  const keystrokePoints = safeChars * 10;
  const speedBonus = safeWpm * 10;

  let accuracyBonus = 0;
  if (safeAcc >= 100) accuracyBonus = 500;
  else if (safeAcc >= 98) accuracyBonus = 300;
  else if (safeAcc >= 95) accuracyBonus = 175;
  else if (safeAcc >= 90) accuracyBonus = 75;

  const comboBonus = safeCombo * 5;

  let modeBonus = 0;
  if (mode === 'royale') modeBonus = 450;
  else if (mode === 'race') modeBonus = 300;
  else if (mode === 'daily') modeBonus = 350;
  else if (mode === 'texting') modeBonus = 200;
  else if (mode === 'academy') modeBonus = 150;
  else if (mode === 'endless') modeBonus = 250;

  const baseTotal = keystrokePoints + speedBonus + accuracyBonus + comboBonus + modeBonus;
  const totalPoints = Math.round(baseTotal * safeMult);

  return {
    keystrokePoints,
    speedBonus,
    accuracyBonus,
    comboBonus,
    modeBonus,
    multiplier: safeMult,
    totalPoints
  };
}
