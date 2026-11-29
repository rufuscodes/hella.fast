// Pairwise Multiplayer ELO calculator + Bay Area Tier System

export const RANK_TIERS = Object.freeze([
  { name: 'Fog Walker', minElo: 0, color: '#94A3B8', badge: '415-BRONZE' },
  { name: 'BART Sprinter', minElo: 1100, color: '#00F59B', badge: '510-SILVER' },
  { name: 'Fillmore Virtuoso', minElo: 1300, color: '#00E5FF', badge: 'JAZZ-CYAN' },
  { name: 'Oakland Hyphy', minElo: 1500, color: '#FFB800', badge: 'TOWN-GOLD' },
  { name: 'Golden Gate Legend', minElo: 1750, color: '#FF4D1C', badge: 'BAY-ORANGE' },
  { name: 'Hella Fast Mythic', minElo: 2000, color: '#A855F7', badge: 'MYTHIC-90S' }
]);

export function getRankTier(elo) {
  let current = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (elo >= tier.minElo) current = tier;
  }
  return current;
}

/**
 * Computes ELO deltas for a multiplayer race finish order.
 * @param {Array<{ id: string, elo: number, rank: number }>} standings
 * @returns {Map<string, { oldElo: number, newElo: number, delta: number }>}
 */
export function computeMultiplayerElo(standings) {
  const results = new Map();
  if (!Array.isArray(standings) || standings.length < 2) {
    for (const p of standings || []) {
      results.set(p.id, { oldElo: p.elo, newElo: p.elo, delta: 0 });
    }
    return results;
  }

  const K = 32 / (standings.length - 1);

  for (let i = 0; i < standings.length; i++) {
    const player = standings[i];
    let deltaSum = 0;

    for (let j = 0; j < standings.length; j++) {
      if (i === j) continue;
      const opp = standings[j];
      const expected = 1 / (1 + Math.pow(10, (opp.elo - player.elo) / 400));
      let actual = 0.5;
      if (player.rank < opp.rank) actual = 1;
      else if (player.rank > opp.rank) actual = 0;
      deltaSum += K * (actual - expected);
    }

    const delta = Math.round(deltaSum);
    const newElo = Math.max(600, Math.min(3200, player.elo + delta));
    results.set(player.id, { oldElo: player.elo, newElo, delta: newElo - player.elo });
  }

  return results;
}
