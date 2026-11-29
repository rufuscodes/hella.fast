import { apiRequest } from './api.mjs';
import { clearNode, el, showToast } from './ui.mjs';

export class AdminController {
  constructor({ onSettingsUpdated }) {
    this.onSettingsUpdated = onSettingsUpdated || (() => {});
    this.activeTab = 'settings';
    this.data = null;

    this.kpiEl = document.getElementById('admin-kpi-grid');
    this.panes = {
      settings: document.getElementById('admin-pane-settings'),
      uploads: document.getElementById('admin-pane-uploads'),
      prompts: document.getElementById('admin-pane-prompts'),
      moderation: document.getElementById('admin-pane-moderation')
    };

    this._bindTabs();
  }

  _bindTabs() {
    const refreshBtn = document.getElementById('btn-admin-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => this.refresh(true));
    }

    const tabBtns = document.querySelectorAll('#admin-subtabs button');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.atab;
        tabBtns.forEach((b) => {
          b.className = b.dataset.atab === this.activeTab ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm';
        });
        for (const [key, pane] of Object.entries(this.panes)) {
          if (pane) pane.classList.toggle('hidden', key !== this.activeTab);
        }
      });
    });
  }

  async refresh(notify = false) {
    try {
      this.data = await apiRequest('/api/admin/overview');
      this._renderAll();
      if (notify) showToast('Admin dashboard refreshed');
    } catch (err) {
      showToast(err.message);
    }
  }

  _renderAll() {
    if (!this.data) return;
    this._renderKpis();
    this._renderSettingsPane();
    this._renderUploadsPane();
    this._renderPromptsPane();
    this._renderModerationPane();
  }

  _renderKpis() {
    clearNode(this.kpiEl);
    const s = this.data.stats || {};
    const online = this.data.online?.activePlayers || 0;
    const cards = [
      { label: 'USERS', value: s.users || 0, cls: 'cyan' },
      { label: 'LIVE ONLINE', value: online, cls: 'mint' },
      { label: 'TOTAL RUNS', value: s.runs || 0, cls: 'gold' },
      { label: 'FLAGGED RUNS', value: s.flaggedRuns || 0, cls: 'danger' },
      { label: 'CUSTOM PROMPTS', value: s.customPrompts || 0, cls: 'cyan' },
      { label: 'SAFE UPLOADS', value: s.uploads || 0, cls: 'mint' }
    ];
    for (const c of cards) {
      this.kpiEl.appendChild(
        el('div', { className: 'admin-kpi-card' },
          el('div', { className: 'hud-label' }, c.label),
          el('div', { className: `hud-value ${c.cls}` }, String(c.value))
        )
      );
    }
  }

  _renderSettingsPane() {
    const pane = this.panes.settings;
    clearNode(pane);
    const cfg = this.data.settings || {};
    const oauth = this.data.googleOAuth || {};
    const uploads = this.data.uploads || [];

    // Google OAuth Status Box
    const oauthCard = el('div', { className: 'admin-card' },
      el('div', { className: 'admin-card-head' },
        el('h3', {}, '🔐 Google OAuth 2.0 (PKCE S256)'),
        el('span', { className: `badge ${oauth.configured ? 'badge-mint' : 'badge-orange'}` },
          oauth.configured ? 'CONFIGURED ✓' : 'ENV VARS NEEDED')
      ),
      el('p', { className: 'muted' },
        oauth.configured
          ? 'Google Sign-In credentials are active. Use the toggle below to show or hide the Google button.'
          : 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your server environment to enable Google Sign-In.'
      ),
      el('div', { className: 'copy-uri-row' },
        el('code', { className: 'uri-code' }, oauth.redirectUri || '/api/auth/google/callback'),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-xs',
          onClick: () => {
            if (navigator.clipboard) {
              navigator.clipboard.writeText(oauth.redirectUri || '').then(() => showToast('Copied OAuth Redirect URI!'));
            }
          }
        }, 'Copy Callback URL')
      )
    );
    pane.appendChild(oauthCard);

    // Intuitive Settings Form
    const form = el('form', { className: 'admin-form' });

    const makeToggle = (name, title, desc, checked) => {
      const input = el('input', { type: 'checkbox', name });
      input.checked = Boolean(checked);
      return el('label', { className: 'admin-toggle-card' },
        el('div', {},
          el('strong', {}, title),
          el('div', { className: 'muted' }, desc)
        ),
        input
      );
    };

    const togglesGrid = el('div', { className: 'admin-toggle-grid' },
      makeToggle('allow_guest_play', 'Instant Guest Play', 'Allow players to race immediately without signing up.', cfg.allow_guest_play),
      makeToggle('allow_registration', 'Open Signups', 'Allow new username + password accounts.', cfg.allow_registration),
      makeToggle('google_oauth_enabled', 'Google Sign-In', 'Show Continue with Google when OAuth env vars are set.', cfg.google_oauth_enabled),
      makeToggle('maintenance_mode', 'Maintenance Mode', 'Display maintenance notice for non-admin visitors.', cfg.maintenance_mode)
    );
    form.appendChild(togglesGrid);

    const makeField = (label, inputEl) => el('label', { className: 'admin-field' }, el('span', {}, label), inputEl);

    const siteNameIn = el('input', { type: 'text', name: 'site_name', maxlength: '40', value: cfg.site_name || 'hella.fast' });
    const bannerTextIn = el('input', {
      type: 'text',
      name: 'announcement_banner',
      maxlength: '180',
      placeholder: 'e.g. 🔥 Friday 510 Speed Tournament @ 8PM PT!',
      value: cfg.announcement_banner || ''
    });

    const bannerImgSelect = el('select', { name: 'banner_image_url' },
      el('option', { value: '' }, 'None (Text Banner Only)'),
      ...uploads.map((u) => {
        const opt = el('option', { value: u.url }, `${u.label} (${u.slot})`);
        if (cfg.banner_image_url === u.url) opt.selected = true;
        return opt;
      })
    );

    const pointsMultIn = el('input', {
      type: 'number',
      name: 'points_multiplier',
      min: '0.5',
      max: '5',
      step: '0.25',
      value: String(cfg.points_multiplier ?? 1)
    });
    const maxWpmDeskIn = el('input', {
      type: 'number',
      name: 'max_wpm_desktop',
      min: '120',
      max: '350',
      value: String(cfg.max_wpm_desktop ?? 265)
    });
    const maxWpmMobIn = el('input', {
      type: 'number',
      name: 'max_wpm_mobile',
      min: '80',
      max: '260',
      value: String(cfg.max_wpm_mobile ?? 175)
    });
    const royaleSecIn = el('input', {
      type: 'number',
      name: 'royale_round_sec',
      min: '15',
      max: '90',
      value: String(cfg.royale_round_sec ?? 42)
    });
    const soundSelect = el('select', { name: 'default_sound_kit' },
      ...['mpc808', 'rhodes', 'thock', 'mute'].map((k) => {
        const opt = el('option', { value: k }, k.toUpperCase());
        if (cfg.default_sound_kit === k) opt.selected = true;
        return opt;
      })
    );

    const fieldsGrid = el('div', { className: 'admin-fields-grid' },
      makeField('Platform Name', siteNameIn),
      makeField('Live Announcement Banner', bannerTextIn),
      makeField('Event Banner Image (from Safe Uploads)', bannerImgSelect),
      makeField('Points Multiplier (0.5x – 5.0x)', pointsMultIn),
      makeField('Anti-Cheat Desktop Max WPM', maxWpmDeskIn),
      makeField('Anti-Cheat Mobile Max WPM', maxWpmMobIn),
      makeField('Battle Royale Round Timer (sec)', royaleSecIn),
      makeField('Default Audio Kit', soundSelect)
    );
    form.appendChild(fieldsGrid);

    const saveBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, '💾 Save Live Settings');
    form.appendChild(el('div', { className: 'admin-form-actions' }, saveBtn));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        site_name: siteNameIn.value.trim(),
        announcement_banner: bannerTextIn.value.trim(),
        banner_image_url: bannerImgSelect.value,
        allow_guest_play: form.elements.allow_guest_play.checked,
        allow_registration: form.elements.allow_registration.checked,
        google_oauth_enabled: form.elements.google_oauth_enabled.checked,
        maintenance_mode: form.elements.maintenance_mode.checked,
        points_multiplier: Number(pointsMultIn.value),
        max_wpm_desktop: Number(maxWpmDeskIn.value),
        max_wpm_mobile: Number(maxWpmMobIn.value),
        royale_round_sec: Number(royaleSecIn.value),
        default_sound_kit: soundSelect.value
      };
      try {
        const res = await apiRequest('/api/admin/settings', { method: 'POST', body: payload });
        this.data.settings = res.settings;
        this.onSettingsUpdated(res.settings);
        showToast('Live settings saved!');
      } catch (err) {
        showToast(err.message);
      }
    });

    pane.appendChild(form);
  }

  _renderUploadsPane() {
    const pane = this.panes.uploads;
    clearNode(pane);
    const uploads = this.data.uploads || [];

    const fileInput = el('input', {
      type: 'file',
      accept: 'image/png,image/jpeg,image/webp,image/gif',
      required: 'true'
    });
    const labelInput = el('input', {
      type: 'text',
      placeholder: 'Asset label (e.g. Oakland Night Banner)',
      maxlength: '48'
    });
    const slotSelect = el('select', {},
      el('option', { value: 'banner' }, 'Banner'),
      el('option', { value: 'badge' }, 'Badge'),
      el('option', { value: 'avatar' }, 'Avatar'),
      el('option', { value: 'general' }, 'General')
    );

    const uploadForm = el('form', { className: 'admin-card admin-upload-form' },
      el('h3', {}, '🖼️ Safe Binary Image Upload'),
      el('p', { className: 'muted' }, 'Magic-byte verified PNG, JPEG, WEBP, or GIF only (max 2 MB). SVG/HTML/scripts are strictly rejected and filenames are randomized.'),
      el('div', { className: 'admin-fields-grid' },
        el('label', { className: 'admin-field' }, el('span', {}, 'Image File'), fileInput),
        el('label', { className: 'admin-field' }, el('span', {}, 'Label'), labelInput),
        el('label', { className: 'admin-field' }, el('span', {}, 'Usage Slot'), slotSelect)
      ),
      el('div', { className: 'admin-form-actions' },
        el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, '⬆️ Verify & Upload Image')
      )
    );

    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = fileInput.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        showToast('File exceeds 2 MB limit.');
        return;
      }
      try {
        const res = await fetch('/api/admin/uploads', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'X-Requested-With': 'hella.fast',
            'X-Upload-Label': (labelInput.value || file.name).replace(/[^\x20-\x7E]/g, '').slice(0, 48),
            'X-Upload-Slot': slotSelect.value,
            'Content-Type': 'application/octet-stream'
          },
          body: await file.arrayBuffer()
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Upload failed.');
        this.data.uploads = data.uploads;
        showToast(`Verified & uploaded "${data.upload.label}"!`);
        this._renderAll();
      } catch (err) {
        showToast(err.message);
      }
    });

    pane.appendChild(uploadForm);

    const grid = el('div', { className: 'upload-gallery' });
    if (uploads.length === 0) {
      grid.appendChild(el('p', { className: 'muted' }, 'No verified images uploaded yet.'));
    } else {
      for (const u of uploads) {
        const kb = Math.max(1, Math.round((u.size_bytes || 0) / 1024));
        const card = el('div', { className: 'upload-card' },
          el('img', { src: u.url, alt: u.label, className: 'upload-thumb' }),
          el('div', { className: 'upload-meta' },
            el('strong', {}, u.label),
            el('span', { className: 'muted' }, `${u.slot.toUpperCase()} • ${kb} KB`)
          ),
          el('div', { className: 'upload-actions' },
            el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-xs',
              onClick: async () => {
                try {
                  const res = await apiRequest('/api/admin/settings', {
                    method: 'POST',
                    body: { banner_image_url: u.url }
                  });
                  this.data.settings = res.settings;
                  this.onSettingsUpdated(res.settings);
                  showToast(`Set "${u.label}" as live banner!`);
                } catch (err) {
                  showToast(err.message);
                }
              }
            }, 'Set Banner'),
            el('button', {
              type: 'button',
              className: 'btn btn-danger btn-xs',
              onClick: async () => {
                try {
                  const res = await apiRequest(`/api/admin/uploads/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
                  this.data.uploads = res.uploads;
                  if (res.settings) {
                    this.data.settings = res.settings;
                    this.onSettingsUpdated(res.settings);
                  }
                  this._renderAll();
                  showToast('Asset deleted.');
                } catch (err) {
                  showToast(err.message);
                }
              }
            }, 'Delete')
          )
        );
        grid.appendChild(card);
      }
    }
    pane.appendChild(grid);
  }

  _renderPromptsPane() {
    const pane = this.panes.prompts;
    clearNode(pane);
    const prompts = this.data.customPrompts || [];

    const catSel = el('select', {},
      el('option', { value: 'bayarea' }, 'Bay Area & Oakland'),
      el('option', { value: 'hiphop' }, '90s Hip-Hop & Flow'),
      el('option', { value: 'jazz' }, 'Fillmore Jazz & Soul'),
      el('option', { value: 'science' }, 'Science Breakthroughs'),
      el('option', { value: 'academy' }, 'Tutor Drills')
    );
    const titleIn = el('input', { type: 'text', placeholder: 'Track Title (e.g. East Bay Midnight)', maxlength: '64', required: 'true' });
    const bpmIn = el('input', { type: 'number', min: '60', max: '180', value: '96' });
    const diffSel = el('select', {},
      el('option', { value: 'easy' }, 'Easy'),
      el('option', { value: 'medium', selected: 'true' }, 'Medium'),
      el('option', { value: 'hard' }, 'Hard')
    );
    const textIn = el('textarea', {
      rows: '3',
      maxlength: '500',
      placeholder: 'Enter 30-500 characters of clean typing content...',
      required: 'true'
    });

    const addForm = el('form', { className: 'admin-card' },
      el('h3', {}, '➕ Add Custom Typing Track'),
      el('div', { className: 'admin-fields-grid' },
        el('label', { className: 'admin-field' }, el('span', {}, 'Category'), catSel),
        el('label', { className: 'admin-field' }, el('span', {}, 'Title'), titleIn),
        el('label', { className: 'admin-field' }, el('span', {}, 'BPM'), bpmIn),
        el('label', { className: 'admin-field' }, el('span', {}, 'Difficulty'), diffSel)
      ),
      el('label', { className: 'admin-field' }, el('span', {}, 'Passage Text'), textIn),
      el('div', { className: 'admin-form-actions' },
        el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, 'Add Track to Rotation')
      )
    );

    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await apiRequest('/api/admin/prompts', {
          method: 'POST',
          body: {
            category: catSel.value,
            title: titleIn.value.trim(),
            bpm: Number(bpmIn.value),
            difficulty: diffSel.value,
            text: textIn.value.trim()
          }
        });
        this.data.customPrompts = res.customPrompts;
        showToast(`Added custom track "${res.prompt.title}"!`);
        this._renderAll();
      } catch (err) {
        showToast(err.message);
      }
    });
    pane.appendChild(addForm);

    // Safe JSON Pack Batch Importer
    const jsonFile = el('input', { type: 'file', accept: '.json,application/json' });
    const importCard = el('div', { className: 'admin-card' },
      el('h3', {}, '📦 Batch Import JSON Prompt Pack (Max 25)'),
      el('p', { className: 'muted' }, 'Upload a JSON file containing {"prompts":[{"category":"bayarea","title":"...","text":"..."}]} — validated & sanitized server-side.'),
      el('div', { className: 'admin-form-actions' }, jsonFile)
    );
    jsonFile.addEventListener('change', async () => {
      const f = jsonFile.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const promptsArr = Array.isArray(parsed) ? parsed : parsed.prompts;
        const res = await apiRequest('/api/admin/prompts/import', {
          method: 'POST',
          body: { prompts: promptsArr }
        });
        this.data.customPrompts = res.customPrompts;
        showToast(`Imported ${res.imported} prompts safely!`);
        this._renderAll();
      } catch (err) {
        showToast(`Import failed: ${err.message}`);
      }
    });
    pane.appendChild(importCard);

    // List existing custom prompts
    const listWrap = el('div', { className: 'admin-list' });
    if (prompts.length === 0) {
      listWrap.appendChild(el('p', { className: 'muted' }, 'No custom prompts added yet — built-in Bay Area, Hip-Hop, Jazz & Science packs are active.'));
    } else {
      for (const p of prompts) {
        listWrap.appendChild(
          el('div', { className: 'admin-row-card' },
            el('div', {},
              el('strong', {}, `${p.title} `),
              el('span', { className: 'badge badge-cyan' }, p.category.toUpperCase()),
              el('div', { className: 'muted' }, p.text)
            ),
            el('div', { className: 'stage-btns' },
              el('button', {
                type: 'button',
                className: `btn btn-xs ${p.enabled ? 'btn-ghost' : 'btn-gold'}`,
                onClick: async () => {
                  const res = await apiRequest(`/api/admin/prompts/${encodeURIComponent(p.id)}/toggle`, {
                    method: 'POST',
                    body: { enabled: !p.enabled }
                  });
                  this.data.customPrompts = res.customPrompts;
                  this._renderPromptsPane();
                }
              }, p.enabled ? 'Pause' : 'Enable'),
              el('button', {
                type: 'button',
                className: 'btn btn-danger btn-xs',
                onClick: async () => {
                  const res = await apiRequest(`/api/admin/prompts/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
                  this.data.customPrompts = res.customPrompts;
                  this._renderAll();
                }
              }, 'Delete')
            )
          )
        );
      }
    }
    pane.appendChild(listWrap);
  }

  _renderModerationPane() {
    const pane = this.panes.moderation;
    clearNode(pane);
    const users = this.data.users || [];
    const flagged = this.data.flaggedRuns || [];
    const logs = this.data.auditLogs || [];

    // Users table
    const userRows = users.map((u) => el('tr', {},
      el('td', { className: 'handle-cell' }, `${u.username}${u.has_google ? ' [G]' : ''}`),
      el('td', {}, u.role.toUpperCase()),
      el('td', {}, String(u.elo)),
      el('td', {}, Number(u.total_points || 0).toLocaleString()),
      el('td', {}, u.is_banned ? 'BANNED' : 'ACTIVE'),
      el('td', {},
        el('div', { className: 'stage-btns' },
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-xs',
            onClick: async () => {
              try {
                const res = await apiRequest(`/api/admin/users/${encodeURIComponent(u.id)}/role`, {
                  method: 'POST',
                  body: { role: u.role === 'admin' ? 'user' : 'admin' }
                });
                this.data.users = res.users;
                this._renderModerationPane();
              } catch (err) { showToast(err.message); }
            }
          }, u.role === 'admin' ? 'Demote' : 'Make Admin'),
          el('button', {
            type: 'button',
            className: `btn btn-xs ${u.is_banned ? 'btn-secondary' : 'btn-danger'}`,
            onClick: async () => {
              try {
                const res = await apiRequest(`/api/admin/users/${encodeURIComponent(u.id)}/ban`, {
                  method: 'POST',
                  body: { banned: !u.is_banned }
                });
                this.data.users = res.users;
                this._renderModerationPane();
              } catch (err) { showToast(err.message); }
            }
          }, u.is_banned ? 'Unban' : 'Ban')
        )
      )
    ));

    pane.appendChild(
      el('div', { className: 'admin-card' },
        el('h3', {}, '👥 User Accounts & Roles'),
        el('div', { className: 'table-wrap' },
          el('table', { className: 'rank-table' },
            el('thead', {}, el('tr', {},
              el('th', {}, 'Handle'),
              el('th', {}, 'Role'),
              el('th', {}, 'ELO'),
              el('th', {}, 'Points'),
              el('th', {}, 'Status'),
              el('th', {}, 'Actions')
            )),
            el('tbody', {}, ...userRows)
          )
        )
      )
    );

    // Flagged Anti-Cheat Runs
    const flagCard = el('div', { className: 'admin-card' },
      el('h3', {}, '🚨 Anti-Cheat Flagged Runs Queue')
    );
    if (flagged.length === 0) {
      flagCard.appendChild(el('p', { className: 'muted' }, 'Clean slate — zero flagged runs in queue.'));
    } else {
      for (const r of flagged) {
        flagCard.appendChild(
          el('div', { className: 'admin-row-card' },
            el('div', {},
              el('strong', {}, `${r.display_handle} — ${r.wpm} WPM (${r.accuracy}%) [${r.device_class}]`),
              el('div', { className: 'muted' }, `Flags: ${r.flag_reasons || 'unverified'}`)
            ),
            el('div', { className: 'stage-btns' },
              el('button', {
                type: 'button',
                className: 'btn btn-secondary btn-xs',
                onClick: async () => {
                  const res = await apiRequest(`/api/admin/runs/${encodeURIComponent(r.id)}/approve`, { method: 'POST', body: {} });
                  this.data.flaggedRuns = res.flaggedRuns;
                  this._renderAll();
                }
              }, 'Approve'),
              el('button', {
                type: 'button',
                className: 'btn btn-danger btn-xs',
                onClick: async () => {
                  const res = await apiRequest(`/api/admin/runs/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
                  this.data.flaggedRuns = res.flaggedRuns;
                  this._renderAll();
                }
              }, 'Delete')
            )
          )
        );
      }
    }
    pane.appendChild(flagCard);

    // Immutable Audit Log
    const auditCard = el('div', { className: 'admin-card' },
      el('h3', {}, '📜 Immutable Admin Audit Log')
    );
    if (logs.length === 0) {
      auditCard.appendChild(el('p', { className: 'muted' }, 'No admin actions recorded yet.'));
    } else {
      for (const l of logs.slice(0, 20)) {
        const ts = new Date(l.created_at).toLocaleTimeString();
        auditCard.appendChild(
          el('div', { className: 'audit-line' },
            `[${ts}] ${l.admin_username} → ${l.action} ${l.target} ${l.details ? `(${l.details})` : ''}`
          )
        );
      }
    }
    pane.appendChild(auditCard);
  }
}
