import { apiRequest } from './api.mjs';
import { AVATAR_PRESETS, clearNode, el, renderAvatarBadge, showToast } from './ui.mjs';

const TIER_LADDER = [
  { name: 'Fog Walker', minElo: 0 },
  { name: 'BART Sprinter', minElo: 1100 },
  { name: 'Fillmore Virtuoso', minElo: 1300 },
  { name: 'Oakland Hyphy', minElo: 1500 },
  { name: 'Golden Gate Legend', minElo: 1750 },
  { name: 'Hella Fast Mythic', minElo: 2000 }
];

function computeTierProgress(elo) {
  let idx = 0;
  for (let i = 0; i < TIER_LADDER.length; i++) {
    if (elo >= TIER_LADDER[i].minElo) idx = i;
  }
  const current = TIER_LADDER[idx];
  const next = TIER_LADDER[idx + 1] || null;
  if (!next) {
    return { current, next: null, pct: 100, label: 'MAX TIER REACHED' };
  }
  const span = Math.max(1, next.minElo - current.minElo);
  const pct = Math.max(0, Math.min(100, Math.round(((elo - current.minElo) / span) * 100)));
  return {
    current,
    next,
    pct,
    label: `${next.minElo - elo} ELO to ${next.name}`
  };
}

export class ProfileController {
  constructor({ onUserUpdated, onOpenAuth }) {
    this.onUserUpdated = onUserUpdated || (() => {});
    this.onOpenAuth = onOpenAuth || (() => {});
    this.editorOpen = false;
    this.user = null;
    this.career = null;
    this.keyStats = [];

    this.heroEl = document.getElementById('profile-hero-container');
    this.editorEl = document.getElementById('profile-editor-container');
    this.pubModalEl = document.getElementById('player-profile-modal');
    this.pubTitleEl = document.getElementById('pub-profile-title');
    this.pubBodyEl = document.getElementById('pub-profile-body');

    const closePub = document.getElementById('btn-close-pub-profile');
    if (closePub) {
      closePub.addEventListener('click', () => this.pubModalEl?.classList.add('hidden'));
    }
    if (this.pubModalEl) {
      this.pubModalEl.addEventListener('click', (e) => {
        if (e.target === this.pubModalEl) this.pubModalEl.classList.add('hidden');
      });
    }
  }

  render({ user, career = null, keyStats = [] }) {
    this.user = user;
    this.career = career;
    this.keyStats = keyStats || [];
    this._renderHero();
    this._renderEditor();
  }

  _renderHero() {
    if (!this.heroEl) return;
    clearNode(this.heroEl);

    if (!this.user) {
      this.editorOpen = false;
      this.heroEl.appendChild(
        el('div', { className: 'profile-guest-banner' },
          el('div', {},
            el('h2', {}, '👤 Build Your Bay Area Typing Profile'),
            el('p', { className: 'muted' }, 'Create an account or sign in with Google to upload a custom avatar, rep your neighborhood flair, unlock badges, and climb all 5 global leaderboards.')
          ),
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            onClick: () => this.onOpenAuth('register')
          }, '⚡ Create Profile / Sign In')
        )
      );
      return;
    }

    const u = this.user;
    const c = this.career || {
      totalRuns: 0,
      avgWpm: 0,
      avgAccuracy: 0,
      winRate: 0,
      achievements: []
    };
    const tierProg = computeTierProgress(u.elo || 1000);
    const joined = u.createdAt ? new Date(u.createdAt).toLocaleDateString() : 'Today';

    const editBtn = el('button', {
      type: 'button',
      className: `btn btn-sm ${this.editorOpen ? 'btn-gold' : 'btn-secondary'}`,
      onClick: () => {
        this.editorOpen = !this.editorOpen;
        this._renderHero();
        this._renderEditor();
      }
    }, this.editorOpen ? '✕ Close Editor' : '✏️ Edit Profile & Avatar');

    const identityBlock = el('div', { className: 'profile-hero-top' },
      el('div', { className: 'profile-id-left' },
        renderAvatarBadge(u.avatarUrl, u.username, 'lg'),
        el('div', { className: 'profile-id-text' },
          el('div', { className: 'profile-name-row' },
            el('h2', {}, u.username),
            u.bayHood ? el('span', { className: 'badge badge-cyan' }, u.bayHood) : null,
            u.isAdmin ? el('span', { className: 'badge badge-orange' }, 'ADMIN') : null,
            u.hasGoogle ? el('span', { className: 'badge badge-mint' }, 'GOOGLE') : null
          ),
          el('p', { className: 'muted' }, u.bio || 'No bio yet — tap Edit Profile to rep your Bay Area style.'),
          el('div', { className: 'profile-joined muted' }, `Member since ${joined} • Kit: ${(u.favoriteKit || 'mpc808').toUpperCase()}`)
        )
      ),
      editBtn
    );

    // ELO Rank Tier Progress
    const fill = el('div', { className: 'tier-prog-fill' });
    fill.style.width = `${tierProg.pct}%`;
    const tierBar = el('div', { className: 'tier-progress-box' },
      el('div', { className: 'tier-progress-meta' },
        el('strong', {}, `${u.tier?.name || tierProg.current.name} • ${u.elo} ELO`),
        el('span', { className: 'muted' }, tierProg.label)
      ),
      el('div', { className: 'tier-prog-rail' }, fill)
    );

    // 6 Career KPI Tiles
    const statsGrid = el('div', { className: 'profile-stats-grid' },
      this._statTile('TOTAL POINTS', `${Number(u.totalPoints || 0).toLocaleString()}`, 'gold'),
      this._statTile('DESKTOP BEST', `${u.bestWpmDesktop || 0} WPM`, 'cyan'),
      this._statTile('MOBILE BEST', `${u.bestWpmMobile || 0} WPM`, 'mint'),
      this._statTile('AVG SPEED / ACC', `${c.avgWpm || 0} WPM • ${c.avgAccuracy || 0}%`, 'cyan'),
      this._statTile('VERIFIED RUNS', String(c.totalRuns || 0), 'gold'),
      this._statTile('RACE WIN RATE', u.racesPlayed > 0 ? `${c.winRate}% (${u.racesWon}/${u.racesPlayed})` : '0 Races', 'mint')
    );

    // Achievements Shelf
    const badges = c.achievements || [];
    const badgesRow = el('div', { className: 'achievements-row' },
      ...(badges.length > 0
        ? badges.map((b) => el('span', { className: 'ach-badge' }, `${b.icon} ${b.label}`))
        : [el('span', { className: 'muted' }, 'Finish tracks and multiplayer races to unlock Bay Area badges!')])
    );

    // Key Strengths & Weaknesses
    const alphaKeys = this.keyStats.filter((k) => /^[a-z]$/.test(k.key) && k.hits + k.misses >= 2);
    let keyMasteryEl = null;
    if (alphaKeys.length >= 2) {
      const sharpest = [...alphaKeys].sort((a, b) => b.accuracy - a.accuracy || a.avgLatencyMs - b.avgLatencyMs).slice(0, 5);
      const weakest = [...alphaKeys].sort((a, b) => a.accuracy - b.accuracy || b.avgLatencyMs - a.avgLatencyMs).slice(0, 5);
      keyMasteryEl = el('div', { className: 'profile-keys-strip' },
        el('span', {}, `⚡ Sharpest: ${sharpest.map((k) => `${k.key.toUpperCase()} (${Math.round(k.accuracy)}%)`).join(' ')}`),
        el('span', {}, `🎯 Drill Next: ${weakest.map((k) => `${k.key.toUpperCase()} (${Math.round(k.accuracy)}%)`).join(' ')}`)
      );
    }

    this.heroEl.appendChild(
      el('div', { className: 'profile-hero' },
        identityBlock,
        tierBar,
        statsGrid,
        badgesRow,
        keyMasteryEl
      )
    );
  }

  _statTile(label, value, colorCls) {
    return el('div', { className: 'profile-stat-tile' },
      el('div', { className: 'hud-label' }, label),
      el('div', { className: `hud-value ${colorCls}` }, value)
    );
  }

  _renderEditor() {
    if (!this.editorEl) return;
    clearNode(this.editorEl);
    this.editorEl.classList.toggle('hidden', !(this.user && this.editorOpen));
    if (!this.user || !this.editorOpen) return;

    const u = this.user;

    // Custom Safe Image Upload Form
    const fileInput = el('input', {
      type: 'file',
      accept: 'image/png,image/jpeg,image/webp,image/gif',
      required: 'true'
    });
    const avatarUploadForm = el('form', { className: 'profile-editor-section' },
      el('h3', {}, '🖼️ Custom Avatar Upload (Safe Magic-Byte Verified)'),
      el('p', { className: 'muted' }, 'Upload PNG, JPEG, WEBP, or GIF (max 512 KB). Or pick a Bay Area preset below.'),
      el('div', { className: 'avatar-upload-row' },
        fileInput,
        el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, '⬆️ Upload Avatar')
      )
    );
    avatarUploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = fileInput.files?.[0];
      if (!file) return;
      if (file.size > 512 * 1024) {
        showToast('Avatar must be 512 KB or smaller.');
        return;
      }
      try {
        const res = await fetch('/api/me/avatar', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'X-Requested-With': 'hella.fast',
            'Content-Type': 'application/octet-stream'
          },
          body: await file.arrayBuffer()
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Avatar upload failed.');
        this.user = data.user;
        this.career = data.career;
        this.onUserUpdated(data.user, data.career);
        this._renderHero();
        this._renderEditor();
        showToast('Custom avatar uploaded & active!');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Bay Area Preset Avatar Grid
    const presetRow = el('div', { className: 'preset-avatar-grid' },
      ...AVATAR_PRESETS.map((p) => el('button', {
        type: 'button',
        className: `preset-pick-btn${u.avatarUrl === p.id ? ' active' : ''}`,
        onClick: async () => {
          try {
            const res = await apiRequest('/api/me/profile', {
              method: 'POST',
              body: { presetAvatar: p.id }
            });
            this.user = res.user;
            this.career = res.career;
            this.onUserUpdated(res.user, res.career);
            this._renderHero();
            this._renderEditor();
            showToast(`Avatar set to ${p.label}!`);
          } catch (err) { showToast(err.message); }
        }
      },
        p.img
          ? el('img', { src: p.img, alt: p.label, className: 'preset-thumb' })
          : el('span', { className: 'preset-ico' }, p.icon),
        el('span', {}, p.label)
      )),
      el('button', {
        type: 'button',
        className: `preset-pick-btn${!u.avatarUrl ? ' active' : ''}`,
        onClick: async () => {
          const res = await apiRequest('/api/me/profile', { method: 'POST', body: { presetAvatar: '' } });
          this.user = res.user;
          this.career = res.career;
          this.onUserUpdated(res.user, res.career);
          this._renderHero();
          this._renderEditor();
        }
      }, el('span', { className: 'preset-ico' }, (u.username[0] || 'B').toUpperCase()), el('span', {}, 'Initial'))
    );

    // Bio, Bay Hood & Sound Kit Form
    const hoodIn = el('input', {
      type: 'text',
      maxlength: '32',
      placeholder: 'e.g. Oakland 510, Mission 415, Fillmore',
      value: u.bayHood || ''
    });
    const bioIn = el('input', {
      type: 'text',
      maxlength: '140',
      placeholder: 'Short bio or motto...',
      value: u.bio || ''
    });
    const kitSel = el('select', {},
      ...['mpc808', 'rhodes', 'thock', 'mute'].map((k) => {
        const opt = el('option', { value: k }, k.toUpperCase());
        if ((u.favoriteKit || 'mpc808') === k) opt.selected = true;
        return opt;
      })
    );

    const detailsForm = el('form', { className: 'profile-editor-section' },
      el('h3', {}, '🌉 Profile Details'),
      el('div', { className: 'admin-fields-grid' },
        el('label', { className: 'admin-field' }, el('span', {}, 'Bay Area Hood / Flair'), hoodIn),
        el('label', { className: 'admin-field' }, el('span', {}, 'Bio (max 140 chars)'), bioIn),
        el('label', { className: 'admin-field' }, el('span', {}, 'Favorite Audio Kit'), kitSel)
      ),
      el('div', { className: 'admin-form-actions' },
        el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, '💾 Save Profile')
      )
    );

    detailsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await apiRequest('/api/me/profile', {
          method: 'POST',
          body: {
            bayHood: hoodIn.value.trim(),
            bio: bioIn.value.trim(),
            favoriteKit: kitSel.value
          }
        });
        this.user = res.user;
        this.career = res.career;
        this.onUserUpdated(res.user, res.career);
        this._renderHero();
        showToast('Profile saved!');
      } catch (err) {
        showToast(err.message);
      }
    });

    this.editorEl.appendChild(
      el('div', { className: 'profile-editor-wrap' },
        avatarUploadForm,
        el('div', { className: 'profile-editor-section' },
          el('h3', {}, '⚡ Quick Bay Area Preset Avatars'),
          presetRow
        ),
        detailsForm
      )
    );
  }

  async openPublicProfile(username) {
    if (!this.pubModalEl || !this.pubBodyEl) return;
    clearNode(this.pubBodyEl);
    this.pubTitleEl.textContent = `@${username}`;
    this.pubBodyEl.appendChild(el('p', { className: 'muted' }, 'Loading player dossier...'));
    this.pubModalEl.classList.remove('hidden');

    try {
      const data = await apiRequest(`/api/profile/${encodeURIComponent(username)}`);
      clearNode(this.pubBodyEl);
      const u = data.user;
      const c = data.career;

      const head = el('div', { className: 'profile-id-left' },
        renderAvatarBadge(u.avatarUrl, u.username, 'lg'),
        el('div', { className: 'profile-id-text' },
          el('div', { className: 'profile-name-row' },
            el('h3', {}, u.username),
            u.bayHood ? el('span', { className: 'badge badge-cyan' }, u.bayHood) : null,
            el('span', { className: 'badge badge-violet' }, `${u.tier?.name || 'Fog Walker'} • ${u.elo} ELO`)
          ),
          el('p', { className: 'muted' }, u.bio || 'Bay Area speed typist on hella.fast')
        )
      );

      const grid = el('div', { className: 'profile-stats-grid' },
        this._statTile('TOTAL POINTS', Number(u.totalPoints || 0).toLocaleString(), 'gold'),
        this._statTile('DESKTOP BEST', `${u.bestWpmDesktop} WPM`, 'cyan'),
        this._statTile('MOBILE BEST', `${u.bestWpmMobile} WPM`, 'mint'),
        this._statTile('AVG / RUNS', `${c.avgWpm} WPM • ${c.totalRuns} runs`, 'cyan')
      );

      const badges = el('div', { className: 'achievements-row' },
        ...(c.achievements.length > 0
          ? c.achievements.map((b) => el('span', { className: 'ach-badge' }, `${b.icon} ${b.label}`))
          : [el('span', { className: 'muted' }, 'No badges unlocked yet.')])
      );

      this.pubBodyEl.appendChild(el('div', { className: 'profile-hero' }, head, grid, badges));
    } catch (err) {
      clearNode(this.pubBodyEl);
      this.pubBodyEl.appendChild(el('p', { className: 'form-error' }, err.message));
    }
  }
}
