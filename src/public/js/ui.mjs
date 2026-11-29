// Safe DOM helpers (zero innerHTML), Speedometer Canvas, Toasts & Leaderboards

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'dataset') {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v !== null && v !== undefined) {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function showToast(message) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const toast = el('div', { className: 'toast' }, message);
  region.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3400);
}

export function detectDeviceClass() {
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const narrow = window.innerWidth <= 820 && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  return (coarse || narrow) ? 'mobile' : 'desktop';
}

export function drawSpeedometer(canvas, wpm) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h - 10;
  const r = 64;
  const startAngle = Math.PI;
  const endAngle = Math.PI * 2;
  const clamped = Math.max(0, Math.min(160, Number(wpm) || 0));
  const frac = clamped / 160;
  const activeAngle = startAngle + frac * Math.PI;

  // Minimal neutral speedometer arc (easy to restyle)
  ctx.beginPath();
  ctx.arc(cx, cy, r, startAngle, endAngle);
  ctx.lineWidth = 8;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = '#dddddd';
  ctx.stroke();

  if (frac > 0.005) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, startAngle, activeAngle);
    ctx.lineWidth = 8;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#111111';
    ctx.stroke();
  }

  // Needle
  const nx = cx + Math.cos(activeAngle) * (r - 12);
  const ny = cy + Math.sin(activeAngle) * (r - 12);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(nx, ny);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#111111';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#111111';
  ctx.fill();
}

let committedPoints = 0;
let displayedHudPoints = 0;

try {
  const savedPts = Number.parseInt(window.localStorage.getItem('hf_guest_points') || '0', 10);
  if (Number.isFinite(savedPts) && savedPts > 0) {
    committedPoints = savedPts;
    displayedHudPoints = savedPts;
  }
} catch {
  // Ignore storage restrictions
}

export function animateNumber(node, from, to, durationMs = 520, formatter = (n) => n.toLocaleString()) {
  if (!node) return;
  const start = performance.now();
  const delta = to - from;
  if (delta === 0) {
    node.textContent = formatter(to);
    return;
  }
  function step(now) {
    const t = Math.min(1, (now - start) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3); // cubic ease-out
    const val = Math.round(from + delta * eased);
    node.textContent = formatter(val);
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

export function setTotalPoints(total, { animate = false } = {}) {
  const next = Math.max(0, Math.floor(Number(total) || 0));
  const prev = displayedHudPoints;
  committedPoints = next;
  displayedHudPoints = next;
  const ptsEl = document.getElementById('hud-points');
  if (!ptsEl) return;
  if (animate && next > prev) {
    animateNumber(ptsEl, prev, next, 550);
    ptsEl.classList.remove('pts-bump');
    void ptsEl.offsetWidth;
    ptsEl.classList.add('pts-bump');
  } else {
    ptsEl.textContent = next.toLocaleString();
  }
}

export function commitEarnedPoints(earned, serverUserTotal = null) {
  const nextTotal = serverUserTotal !== null && serverUserTotal !== undefined
    ? Number(serverUserTotal)
    : committedPoints + Math.max(0, Math.floor(Number(earned) || 0));
  try {
    if (serverUserTotal === null || serverUserTotal === undefined) {
      window.localStorage.setItem('hf_guest_points', String(nextTotal));
    }
  } catch {
    // Ignore storage errors
  }
  setTotalPoints(nextTotal, { animate: true });
}

export function updateHud({ wpm = 0, accuracy = 100, combo = 0, livePoints = null }) {
  const wpmEl = document.getElementById('hud-wpm');
  const accEl = document.getElementById('hud-acc');
  const comboEl = document.getElementById('hud-combo');
  const ptsEl = document.getElementById('hud-points');
  const canvas = document.getElementById('speedo-canvas');

  if (wpmEl) wpmEl.textContent = String(Math.round(wpm));
  if (accEl) accEl.textContent = `${Number(accuracy).toFixed(1)}%`;
  if (comboEl) comboEl.textContent = `${combo}x`;
  if (ptsEl && livePoints !== null && livePoints !== undefined) {
    const combined = committedPoints + Math.max(0, Math.floor(livePoints));
    if (combined !== displayedHudPoints) {
      displayedHudPoints = combined;
      ptsEl.textContent = combined.toLocaleString();
      ptsEl.classList.remove('pts-bump');
      void ptsEl.offsetWidth;
      ptsEl.classList.add('pts-bump');
    }
  }
  drawSpeedometer(canvas, wpm);
}

export function renderPointsReveal(container, {
  points = 0,
  pointsBreakdown = null,
  headline = '',
  badgeText = '',
  badgeClass = 'badge-mint',
  extraEl = null
}) {
  if (!container) return;
  clearNode(container);
  container.classList.remove('hidden');

  const counterEl = el('span', { className: 'points-reveal-total' }, '+0 PTS');
  const headerRow = el('div', { className: 'points-reveal-head' },
    el('div', { className: 'points-reveal-left' },
      el('strong', {}, headline),
      badgeText ? el('span', { className: `badge ${badgeClass}` }, badgeText) : null
    ),
    el('div', { className: 'points-reveal-right' },
      counterEl,
      extraEl
    )
  );

  container.appendChild(headerRow);

  if (pointsBreakdown && points > 0) {
    const chips = [];
    if (pointsBreakdown.keystrokePoints) chips.push(`Keys +${pointsBreakdown.keystrokePoints.toLocaleString()}`);
    if (pointsBreakdown.speedBonus) chips.push(`Speed +${pointsBreakdown.speedBonus.toLocaleString()}`);
    if (pointsBreakdown.accuracyBonus) chips.push(`Accuracy +${pointsBreakdown.accuracyBonus.toLocaleString()}`);
    if (pointsBreakdown.comboBonus) chips.push(`Combo +${pointsBreakdown.comboBonus.toLocaleString()}`);
    if (pointsBreakdown.modeBonus) chips.push(`Mode +${pointsBreakdown.modeBonus.toLocaleString()}`);

    if (chips.length > 0) {
      const chipRow = el('div', { className: 'points-breakdown-row' },
        ...chips.map((label, idx) => {
          const chip = el('span', { className: 'pts-chip' }, label);
          chip.style.animationDelay = `${idx * 55}ms`;
          return chip;
        })
      );
      container.appendChild(chipRow);
    }
  }

  animateNumber(counterEl, 0, Math.max(0, Math.floor(points)), 560, (n) => `+${n.toLocaleString()} PTS`);
  setTimeout(() => {
    try {
      container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch { /* noop */ }
  }, 80);
}

export const AVATAR_PRESETS = Object.freeze([
  { id: 'preset:train', icon: '🚆', img: '/assets/sprite-bart.jpg', label: 'BART' },
  { id: 'preset:bridge', icon: '🌉', img: '/assets/logo-hella-fast.jpg', label: 'Golden Gate' },
  { id: 'preset:sax', icon: '🎷', img: '/assets/sprite-sax.jpg', label: 'Fillmore' },
  { id: 'preset:vinyl', icon: '💿', img: '/assets/sprite-vinyl.jpg', label: 'MPC Wax' },
  { id: 'preset:coupe', icon: '🚗', img: '/assets/sprite-coupe.jpg', label: '510 Whip' },
  { id: 'preset:rocket', icon: '🚀', label: 'Voyager' },
  { id: 'preset:fire', icon: '🔥', label: 'Hyphy' },
  { id: 'preset:crown', icon: '👑', label: 'Bay King' }
]);

const PRESET_MAP = Object.fromEntries(AVATAR_PRESETS.map((p) => [p.id, p]));

export function renderAvatarBadge(avatarUrl, handle = 'B', size = 'sm') {
  const cls = `avatar-badge avatar-${size}`;
  if (typeof avatarUrl === 'string' && avatarUrl.startsWith('/uploads/')) {
    return el('span', { className: cls },
      el('img', { src: avatarUrl, alt: `${handle} avatar`, className: 'avatar-img' })
    );
  }
  if (typeof avatarUrl === 'string' && PRESET_MAP[avatarUrl]) {
    const preset = PRESET_MAP[avatarUrl];
    if (preset.img) {
      return el('span', { className: `${cls} avatar-preset-img` },
        el('img', { src: preset.img, alt: `${preset.label} sprite`, className: 'avatar-img' })
      );
    }
    return el('span', { className: `${cls} avatar-preset`, 'aria-hidden': 'true' }, preset.icon);
  }
  const initial = (String(handle || 'B').trim()[0] || 'B').toUpperCase();
  return el('span', { className: `${cls} avatar-initial`, 'aria-hidden': 'true' }, initial);
}

function formatRankMedal(idx) {
  if (idx === 0) return '🥇';
  if (idx === 1) return '🥈';
  if (idx === 2) return '🥉';
  return `#${idx + 1}`;
}

function buildHandleCell(row, isRegistered, onPlayerClick) {
  const avatar = renderAvatarBadge(row.avatar_url || '', row.display_handle, 'xs');
  const hood = row.bay_hood ? el('span', { className: 'hood-tag' }, row.bay_hood) : null;
  const label = `${row.display_handle}${isRegistered ? ' ★' : ''}`;

  if (isRegistered && typeof onPlayerClick === 'function') {
    return el('td', { className: 'handle-cell' },
      el('div', { className: 'lb-player-cell' },
        avatar,
        el('button', {
          type: 'button',
          className: 'lb-player-btn',
          onClick: () => onPlayerClick(row.display_handle)
        }, label),
        hood
      )
    );
  }
  return el('td', { className: 'handle-cell' },
    el('div', { className: 'lb-player-cell' }, avatar, el('span', {}, label), hood)
  );
}

export function renderLeaderboardTable(boardType, leaderboards, onPlayerClick = null) {
  const head = document.getElementById('leaderboard-head');
  const body = document.getElementById('leaderboard-body');
  if (!head || !body || !leaderboards) return;

  clearNode(head);
  clearNode(body);

  const rows = leaderboards[boardType] || [];

  if (boardType === 'elo') {
    for (const col of ['#', 'Player', 'Tier', 'ELO', 'Win Rate', 'Desktop Best', 'Mobile Best']) {
      head.appendChild(el('th', {}, col));
    }
    if (rows.length === 0) {
      body.appendChild(el('tr', {}, el('td', { colspan: '7', className: 'muted' }, 'No ranked players yet — create an account and race to claim #1!')));
      return;
    }
    rows.forEach((r, i) => {
      const wr = r.races_played > 0 ? `${Math.round((r.races_won / r.races_played) * 100)}% (${r.races_won}/${r.races_played})` : '—';
      body.appendChild(el('tr', {},
        el('td', {}, formatRankMedal(i)),
        buildHandleCell(r, true, onPlayerClick),
        el('td', {}, r.tier?.name || 'Fog Walker'),
        el('td', {}, `${r.elo}`),
        el('td', {}, wr),
        el('td', {}, `${r.best_wpm_desktop} WPM`),
        el('td', {}, `${r.best_wpm_mobile} WPM`)
      ));
    });
    return;
  }

  if (boardType === 'points') {
    for (const col of ['#', 'Player', 'Total Points', 'Tier', 'Runs', 'Best Combo', 'Desktop Best']) {
      head.appendChild(el('th', {}, col));
    }
    if (rows.length === 0) {
      body.appendChild(el('tr', {}, el('td', { colspan: '7', className: 'muted' }, 'No points recorded yet — finish tracks to climb the All-Time Points board!')));
      return;
    }
    rows.forEach((r, i) => {
      body.appendChild(el('tr', {},
        el('td', {}, formatRankMedal(i)),
        buildHandleCell(r, true, onPlayerClick),
        el('td', {}, `${Number(r.total_points || 0).toLocaleString()} PTS`),
        el('td', {}, r.tier?.name || 'Fog Walker'),
        el('td', {}, String(r.verified_runs || 0)),
        el('td', {}, `${r.best_combo || 0}x`),
        el('td', {}, `${r.best_wpm_desktop} WPM`)
      ));
    });
    return;
  }

  for (const col of ['#', 'Player', 'WPM', 'Accuracy', 'Points', 'Mode / Pack']) {
    head.appendChild(el('th', {}, col));
  }

  if (rows.length === 0) {
    body.appendChild(el('tr', {}, el('td', { colspan: '6', className: 'muted' }, 'No verified runs on this board yet. Drop the first record!')));
    return;
  }

  rows.forEach((r, i) => {
    body.appendChild(el('tr', {},
      el('td', {}, formatRankMedal(i)),
      buildHandleCell(r, Boolean(r.is_registered), onPlayerClick),
      el('td', {}, `${r.wpm} WPM`),
      el('td', {}, `${Number(r.accuracy).toFixed(1)}%`),
      el('td', {}, `+${Number(r.points || 0).toLocaleString()}`),
      el('td', {}, r.mode || r.device_class || 'daily')
    ));
  });
}

export function renderHistoryTable(history) {
  const body = document.getElementById('history-body');
  if (!body) return;
  clearNode(body);

  if (!history || history.length === 0) {
    body.appendChild(el('tr', {}, el('td', { colspan: '7', className: 'muted' }, 'Complete a race, texting sprint, or daily challenge to log runs here.')));
    return;
  }

  for (const r of history) {
    body.appendChild(el('tr', {},
      el('td', {}, r.mode),
      el('td', {}, r.device_class),
      el('td', {}, `${r.wpm} WPM`),
      el('td', {}, `${Number(r.accuracy).toFixed(1)}%`),
      el('td', {}, `+${Number(r.points || 0).toLocaleString()}`),
      el('td', {}, `${r.max_combo}x`),
      el('td', {}, r.verified ? 'VERIFIED' : 'FLAGGED')
    ));
  }
}
