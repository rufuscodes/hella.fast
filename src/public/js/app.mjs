import { apiRequest } from './api.mjs';
import { soundEngine } from './audio.mjs';
import { haptics } from './haptics.mjs';
import { TypingSession } from './typing-engine.mjs';
import { MultiplayerController } from './multiplayer.mjs';
import { SpeedTextingController } from './texting-mode.mjs';
import { AcademyController } from './academy.mjs';
import { ArcadeController } from './arcade.mjs';
import { AdminController } from './admin.mjs';
import { ProfileController } from './profile.mjs';
import { isMiniKbdMinimized, toggleMiniKbdMinimized } from './mini-keyboard.mjs';
import { initMobileViewport } from './viewport.mjs';
import {
  clearNode,
  commitEarnedPoints,
  detectDeviceClass,
  drawSpeedometer,
  el,
  renderAvatarBadge,
  renderHistoryTable,
  renderLeaderboardTable,
  renderPointsReveal,
  setTotalPoints,
  showToast,
  updateHud
} from './ui.mjs';

const state = {
  user: null,
  career: null,
  keyStats: [],
  guestHandle: `BayRunner_${Math.floor(100 + Math.random() * 899)}`,
  deviceClass: detectDeviceClass(),
  selectedCategory: 'all',
  soloPrompt: null,
  leaderboards: null,
  activeBoard: 'desktop',
  authMode: 'login'
};

function getIdentity() {
  return {
    handle: state.user ? state.user.username : state.guestHandle,
    deviceClass: state.deviceClass,
    user: state.user
  };
}

// Controllers
let multiplayer = null;
let texting = null;
let academy = null;
let arcade = null;
let admin = null;
let profile = null;
let soloTyping = null;

function applySiteSettings(settings) {
  if (!settings) return;
  const bar = document.getElementById('announcement-bar');
  const txt = document.getElementById('announcement-text');
  const img = document.getElementById('announcement-img');
  const googleWrap = document.getElementById('google-auth-wrap');

  const bannerText = settings.maintenance_mode
    ? `🛠️ Maintenance Mode Active${settings.announcement_banner ? ` — ${settings.announcement_banner}` : ''}`
    : (settings.announcement_banner || '');

  const hasBannerImg = Boolean(settings.banner_image_url);
  if (bar && txt && img) {
    if (bannerText || hasBannerImg) {
      bar.classList.remove('hidden');
      txt.textContent = bannerText;
      if (hasBannerImg) {
        img.src = settings.banner_image_url;
        img.classList.remove('hidden');
      } else {
        img.classList.add('hidden');
      }
    } else {
      bar.classList.add('hidden');
    }
  }

  if (googleWrap && settings.google_oauth_ready !== undefined) {
    googleWrap.classList.toggle('hidden', !settings.google_oauth_ready);
  }
}

function renderAccountHeader() {
  const box = document.getElementById('account-box');
  const handleInput = document.getElementById('guest-handle-input');
  const eloChip = document.getElementById('hud-elo');
  const profileSummary = document.getElementById('profile-summary-text');
  const adminNavBtn = document.getElementById('nav-admin-btn');

  if (adminNavBtn) {
    adminNavBtn.classList.toggle('hidden', !(state.user && state.user.isAdmin));
  }

  clearNode(box);
  if (state.user) {
    handleInput.value = state.user.username;
    handleInput.disabled = true;
    eloChip.textContent = `${state.user.elo} ELO`;
    setTotalPoints(state.user.totalPoints || 0);
    profileSummary.textContent =
      `${state.user.username} • ${state.user.tier?.name || 'Fog Walker'} (${state.user.elo} ELO) • ${(state.user.totalPoints || 0).toLocaleString()} PTS`;

    const profilePill = el('button', {
      type: 'button',
      className: 'account-profile-pill',
      title: 'Open your Profile & Avatar',
      onClick: () => {
        const navBtn = document.querySelector('.nav-btn[data-view="ranks"]');
        if (navBtn) navBtn.click();
      }
    },
      renderAvatarBadge(state.user.avatarUrl, state.user.username, 'xs'),
      el('span', {}, state.user.username)
    );
    box.appendChild(profilePill);
    box.appendChild(
      el('button', {
        className: 'btn btn-ghost btn-xs',
        onClick: handleLogout
      }, 'Sign Out')
    );
  } else {
    handleInput.value = state.guestHandle;
    handleInput.disabled = false;
    eloChip.textContent = 'GUEST';
    profileSummary.textContent =
      'Playing as Guest. Sign in or create an account to save ELO, custom avatar, match history, and lifetime key heatmaps.';

    box.appendChild(
      el('button', {
        className: 'btn btn-ghost btn-sm',
        id: 'btn-open-auth',
        onClick: () => openAuthModal('login')
      }, 'Guest • Sign In')
    );
  }

  if (profile) {
    profile.render({ user: state.user, career: state.career, keyStats: state.keyStats });
  }
}

function openAuthModal(mode = 'login') {
  state.authMode = mode;
  document.getElementById('auth-modal').classList.remove('hidden');
  document.getElementById('auth-error').classList.add('hidden');
  syncAuthTabs();
  document.getElementById('auth-username').focus();
}

function closeAuthModal() {
  document.getElementById('auth-modal').classList.add('hidden');
}

function syncAuthTabs() {
  const isLogin = state.authMode === 'login';
  document.getElementById('tab-auth-login').className = isLogin ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
  document.getElementById('tab-auth-register').className = !isLogin ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
  document.getElementById('btn-auth-submit').textContent = isLogin ? 'Sign In' : 'Create Account';
  document.getElementById('auth-password').setAttribute(
    'autocomplete',
    isLogin ? 'current-password' : 'new-password'
  );
}

function renderActiveBoard() {
  renderLeaderboardTable(
    state.activeBoard,
    state.leaderboards,
    (username) => profile?.openPublicProfile(username)
  );
}

async function handleLogout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    state.user = null;
    state.career = null;
    state.keyStats = [];
    renderAccountHeader();
    renderHistoryTable([]);
    multiplayer.reconnectWithFreshSession();
    showToast('Signed out — still ready to race as Guest!');
  } catch (err) {
    showToast(err.message);
  }
}

async function refreshProfileAndBoards() {
  try {
    const [me, lb] = await Promise.all([
      apiRequest('/api/me'),
      apiRequest('/api/leaderboards')
    ]);
    state.user = me.user || null;
    state.career = me.career || null;
    state.keyStats = me.keyStats || [];
    renderAccountHeader();
    if (me.user) {
      renderHistoryTable(me.history);
      academy.loadServerKeyStats(me.keyStats);
    }
    state.leaderboards = lb.leaderboards;
    renderActiveBoard();
  } catch {
    // Non-fatal background refresh
  }
}

function handleRunSaved(res, localKeyStats) {
  if (localKeyStats) {
    academy.mergeLocalKeyStats(localKeyStats);
  }
  if (res.user) {
    state.user = res.user;
    if (res.keyStats) state.keyStats = res.keyStats;
    renderAccountHeader();
    commitEarnedPoints(res.points || 0, res.user.totalPoints);
  } else if (res.points) {
    commitEarnedPoints(res.points);
  }
  if (res.leaderboards) {
    state.leaderboards = res.leaderboards;
    renderActiveBoard();
  }
  if (state.user) {
    apiRequest('/api/me').then((me) => {
      state.career = me.career || state.career;
      if (me.keyStats) state.keyStats = me.keyStats;
      if (me.history) renderHistoryTable(me.history);
      profile?.render({ user: state.user, career: state.career, keyStats: state.keyStats });
    }).catch(() => {});
  }
}

function renderCategoryPills(categories) {
  const container = document.getElementById('race-category-pills');
  clearNode(container);

  const allCats = [{ id: 'all', label: 'All Bay Packs' }, ...categories.filter((c) => c.id !== 'texting' && c.id !== 'academy')];
  for (const c of allCats) {
    const pill = el('button', {
      className: `pill${state.selectedCategory === c.id ? ' active' : ''}`,
      onClick: () => {
        state.selectedCategory = c.id;
        multiplayer.setCategory(c.id);
        renderCategoryPills(categories);
        loadSoloPrompt();
      }
    }, c.label);
    container.appendChild(pill);
  }
}

async function loadSoloPrompt({ autoFocus = false } = {}) {
  document.getElementById('solo-result').classList.add('hidden');
  try {
    const data = await apiRequest(`/api/prompt?category=${encodeURIComponent(state.selectedCategory)}`);
    state.soloPrompt = data.prompt;
    document.getElementById('solo-prompt-title').textContent = state.soloPrompt.title;
    document.getElementById('solo-prompt-bpm').textContent = `${state.soloPrompt.bpm} BPM`;
    soloTyping.load(state.soloPrompt.text, { locked: false, autoFocus });
  } catch (err) {
    showToast(err.message);
  }
}

function setupNavigation() {
  const buttons = document.querySelectorAll('.nav-btn');
  const views = document.querySelectorAll('.view');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.view;
      buttons.forEach((b) => {
        const active = b.dataset.view === target;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      views.forEach((v) => {
        v.classList.toggle('active', v.id === `view-${target}`);
      });
      if (target === 'ranks') {
        refreshProfileAndBoards();
      }
      if (target === 'admin' && admin) {
        admin.refresh();
      }
    });
  });

  // Leaderboard sub-tabs
  const boardBtns = document.querySelectorAll('#board-tabs button');
  boardBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeBoard = btn.dataset.board;
      boardBtns.forEach((b) => {
        b.className = b.dataset.board === state.activeBoard ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
      });
      renderActiveBoard();
    });
  });
}

function setupControls() {
  // Device indicator
  const devicePill = document.getElementById('device-pill');
  devicePill.textContent = state.deviceClass === 'mobile' ? 'MOBILE THUMBS' : 'DESKTOP';
  devicePill.classList.toggle('mobile', state.deviceClass === 'mobile');

  // Sound kit
  const soundSelect = document.getElementById('sound-kit-select');
  soundSelect.addEventListener('change', () => {
    soundEngine.setKit(soundSelect.value);
    if (soundSelect.value !== 'mute') soundEngine.playComboChord();
  });

  // Subtle haptic vibrations toggle
  const vibeBtn = document.getElementById('btn-toggle-haptics');
  if (vibeBtn) {
    const syncVibeBtn = () => {
      vibeBtn.textContent = haptics.enabled ? 'VIBE ON' : 'VIBE OFF';
      vibeBtn.setAttribute('aria-pressed', String(haptics.enabled));
    };
    syncVibeBtn();
    vibeBtn.addEventListener('click', () => {
      const active = haptics.toggle();
      syncVibeBtn();
      showToast(active ? 'Subtle haptics enabled' : 'Haptics muted');
    });
  }

  // Mini keyboard mock visibility toggle
  const kbdBtn = document.getElementById('btn-toggle-kbd');
  if (kbdBtn) {
    const syncKbdBtn = () => {
      const visible = !isMiniKbdMinimized();
      kbdBtn.textContent = visible ? 'KEYS ON' : 'KEYS OFF';
      kbdBtn.setAttribute('aria-pressed', String(visible));
    };
    syncKbdBtn();
    window.addEventListener('hf:kbd-pref-change', syncKbdBtn);
    kbdBtn.addEventListener('click', () => {
      const minimized = toggleMiniKbdMinimized();
      syncKbdBtn();
      showToast(minimized ? 'Mini keyboard minimized' : 'Mini keyboard visible');
    });
  }

  // Guest handle inline edit (live update + Enter/blur commit)
  const handleInput = document.getElementById('guest-handle-input');
  handleInput.addEventListener('input', () => {
    const cleaned = handleInput.value.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 20);
    if (cleaned.length >= 2) {
      state.guestHandle = cleaned;
    }
  });
  handleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleInput.blur();
    }
  });
  handleInput.addEventListener('change', () => {
    const cleaned = handleInput.value.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 20);
    if (cleaned.length >= 2) {
      state.guestHandle = cleaned;
      handleInput.value = cleaned;
      multiplayer.syncIdentity();
      showToast(`Handle updated to ${cleaned}`);
    } else {
      handleInput.value = state.guestHandle;
    }
  });

  // Solo warmup refresh
  document.getElementById('btn-solo-new').addEventListener('click', () => {
    loadSoloPrompt({ autoFocus: true });
  });

  // Auth modal bindings
  document.getElementById('btn-close-auth').addEventListener('click', closeAuthModal);
  document.getElementById('tab-auth-login').addEventListener('click', () => {
    state.authMode = 'login';
    syncAuthTabs();
  });
  document.getElementById('tab-auth-register').addEventListener('click', () => {
    state.authMode = 'register';
    syncAuthTabs();
  });

  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('auth-error');
    errBox.classList.add('hidden');
    const username = document.getElementById('auth-username').value.trim();
    const password = document.getElementById('auth-password').value;

    const endpoint = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
    try {
      const data = await apiRequest(endpoint, {
        method: 'POST',
        body: { username, password }
      });
      state.user = data.user;
      renderAccountHeader();
      if (data.keyStats) {
        state.keyStats = data.keyStats;
        academy.loadServerKeyStats(data.keyStats);
      }
      if (data.history) renderHistoryTable(data.history);
      document.getElementById('auth-password').value = '';
      closeAuthModal();
      multiplayer.reconnectWithFreshSession();
      refreshProfileAndBoards();
      showToast(`Welcome to hella.fast, ${state.user.username}!`);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  });
}

async function boot() {
  initMobileViewport();
  drawSpeedometer(document.getElementById('speedo-canvas'), 0);
  setupNavigation();
  setupControls();

  // Initialize solo warmup engine
  soloTyping = new TypingSession({
    displayEl: document.getElementById('solo-prompt-display'),
    inputEl: document.getElementById('solo-input'),
    onUpdate: (snap) => updateHud(snap),
    onComplete: async (snap) => {
      const id = getIdentity();
      try {
        const res = await apiRequest('/api/runs', {
          method: 'POST',
          body: {
            mode: 'solo',
            deviceClass: id.deviceClass,
            handle: id.handle,
            promptId: state.soloPrompt.id,
            category: state.soloPrompt.category,
            correctChars: snap.correctChars,
            totalKeystrokes: snap.totalKeystrokes,
            errorCount: snap.errorCount,
            maxCombo: snap.maxCombo,
            elapsedMs: snap.elapsedMs,
            intervalsMs: snap.intervalsMs,
            keyStats: snap.keyStats
          }
        });
        const box = document.getElementById('solo-result');
        renderPointsReveal(box, {
          points: res.points,
          pointsBreakdown: res.pointsBreakdown,
          headline: `${res.wpm} WPM • ${res.accuracy}% Acc • ${snap.maxCombo}x`,
          badgeText: res.verified ? 'VERIFIED' : 'UNVERIFIED',
          badgeClass: res.verified ? 'badge-mint' : 'badge-orange',
          extraEl: el('button', {
            className: 'btn btn-primary btn-xs',
            onClick: () => loadSoloPrompt({ autoFocus: true })
          }, 'Next →')
        });
        handleRunSaved(res, snap.keyStats);
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  multiplayer = new MultiplayerController({
    getIdentity,
    onSummaryUpdate: (summary) => {
      const onlineCount = Math.max(1, summary.activePlayers || 1);
      document.getElementById('hud-online').textContent = `${onlineCount} ONLINE`;
    },
    onRaceFinished: () => {
      refreshProfileAndBoards();
    }
  });

  texting = new SpeedTextingController({
    getIdentity,
    onRunSaved: handleRunSaved
  });

  academy = new AcademyController({
    getIdentity,
    onRunSaved: handleRunSaved
  });

  arcade = new ArcadeController({
    getIdentity,
    onRunSaved: handleRunSaved
  });

  admin = new AdminController({
    onSettingsUpdated: (updatedSettings) => {
      applySiteSettings(updatedSettings);
    }
  });

  profile = new ProfileController({
    onOpenAuth: (mode) => openAuthModal(mode),
    onUserUpdated: (updatedUser, updatedCareer) => {
      state.user = updatedUser;
      if (updatedCareer) state.career = updatedCareer;
      if (updatedUser?.favoriteKit) {
        soundEngine.setKit(updatedUser.favoriteKit);
        const sel = document.getElementById('sound-kit-select');
        if (sel) sel.value = updatedUser.favoriteKit;
      }
      renderAccountHeader();
      refreshProfileAndBoards();
    }
  });

  try {
    const data = await apiRequest('/api/bootstrap');
    state.user = data.user;
    state.career = data.career || null;
    state.keyStats = data.keyStats || [];
    state.leaderboards = data.leaderboards;

    applySiteSettings(data.settings);
    const chosenKit = state.user?.favoriteKit || data.settings?.default_sound_kit;
    if (chosenKit) {
      soundEngine.setKit(chosenKit);
      const sel = document.getElementById('sound-kit-select');
      if (sel) sel.value = chosenKit;
    }

    renderAccountHeader();
    renderCategoryPills(data.categories || []);
    texting.initThreads(data.textingThreads || []);
    academy.initLessons(data.lessons || [], data.keyStats || []);
    arcade.initDaily(data.daily);
    renderActiveBoard();
    renderHistoryTable(data.history || []);
    await loadSoloPrompt({ autoFocus: false });

    // Surface Google OAuth callback status cleanly and clear query string
    const params = new URLSearchParams(window.location.search);
    if (params.get('auth') === 'google_ok' && state.user) {
      showToast(`Signed in with Google as ${state.user.username}!`);
      window.history.replaceState({}, '', '/');
    } else if (params.get('auth_error')) {
      showToast(`Google sign-in error: ${params.get('auth_error')}`);
      window.history.replaceState({}, '', '/');
    }
  } catch (err) {
    showToast(`Failed to bootstrap arena: ${err.message}`);
  }
}

boot();
