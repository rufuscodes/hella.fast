import { CONFIG } from './config.mjs';

const ALLOWED_PROMPT_CATEGORIES = new Set(['bayarea', 'hiphop', 'jazz', 'science', 'academy']);
const ALLOWED_UPLOAD_SLOTS = new Set(['general', 'banner', 'badge', 'avatar']);

async function readRawBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Upload exceeds 2 MB limit.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => reject(Object.assign(new Error('Upload stream error.'), { statusCode: 400 })));
  });
}

function sanitizePromptInput(body) {
  const category = ALLOWED_PROMPT_CATEGORIES.has(body.category) ? body.category : 'bayarea';
  const title = typeof body.title === 'string'
    ? body.title.replace(/[\r\n<>"]/g, '').trim().slice(0, 64)
    : '';
  const text = typeof body.text === 'string'
    ? body.text.replace(/[\r\n\t]+/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
    : '';
  const bpmNum = Number(body.bpm);
  const bpm = Number.isFinite(bpmNum) ? Math.max(60, Math.min(180, Math.round(bpmNum))) : 96;
  const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium';

  if (title.length < 2) return { ok: false, error: 'Prompt title must be at least 2 characters.' };
  if (text.length < 30 || text.length > 500) {
    return { ok: false, error: 'Prompt text must be between 30 and 500 characters.' };
  }
  return { ok: true, value: { category, title, bpm, difficulty, text } };
}

export async function handleAdminRoute({
  req,
  res,
  pathname,
  method,
  ip,
  user,
  db,
  uploadStore,
  oauthManager,
  roomManager,
  rateLimiter,
  readJsonBody,
  sendJson
}) {
  // Strict RBAC guard
  if (!user) {
    return sendJson(res, 401, { error: 'Authentication required.' });
  }
  if (user.role !== 'admin') {
    return sendJson(res, 403, { error: 'Admin privileges required.' });
  }

  const rl = rateLimiter.check(`admin:${user.id}:${ip}`, 90, 60_000);
  if (!rl.allowed) {
    return sendJson(res, 429, { error: 'Admin rate limit reached. Pause briefly.' });
  }

  const audit = (action, target = '', details = '') => {
    db.recordAuditLog({
      adminId: user.id,
      adminUsername: user.username,
      action,
      target,
      details,
      ip
    });
  };

  // GET /api/admin/overview
  if (method === 'GET' && pathname === '/api/admin/overview') {
    return sendJson(res, 200, {
      stats: db.getAdminStats(),
      online: roomManager.getPublicSummary(),
      settings: db.getSettings(),
      googleOAuth: {
        configured: oauthManager.isConfigured(),
        redirectUri: oauthManager.getRedirectUri(req)
      },
      users: db.listUsersAdmin(),
      customPrompts: db.listCustomPrompts(true),
      uploads: db.listUploads(),
      flaggedRuns: db.listFlaggedRuns(40),
      auditLogs: db.listAuditLogs(40)
    });
  }

  // POST /api/admin/settings
  if ((method === 'POST' || method === 'PATCH') && pathname === '/api/admin/settings') {
    const body = await readJsonBody(req);
    const updated = db.updateSettings(body);
    audit('settings.update', 'app_settings', Object.keys(body).join(','));
    return sendJson(res, 200, { settings: updated });
  }

  // POST /api/admin/prompts
  if (method === 'POST' && pathname === '/api/admin/prompts') {
    const body = await readJsonBody(req);
    const check = sanitizePromptInput(body);
    if (!check.ok) return sendJson(res, 400, { error: check.error });

    const created = db.createCustomPrompt({ ...check.value, createdBy: user.username });
    audit('prompt.create', created.id, `${created.category}: ${created.title}`);
    return sendJson(res, 201, { prompt: created, customPrompts: db.listCustomPrompts(true) });
  }

  // POST /api/admin/prompts/import (Safe JSON pack upload, max 25 items)
  if (method === 'POST' && pathname === '/api/admin/prompts/import') {
    const body = await readJsonBody(req);
    if (!Array.isArray(body.prompts) || body.prompts.length === 0 || body.prompts.length > 25) {
      return sendJson(res, 400, { error: 'Provide a "prompts" array with 1 to 25 items.' });
    }
    const added = [];
    for (const item of body.prompts) {
      if (!item || typeof item !== 'object') continue;
      const check = sanitizePromptInput(item);
      if (check.ok) {
        added.push(db.createCustomPrompt({ ...check.value, createdBy: user.username }));
      }
    }
    if (added.length === 0) {
      return sendJson(res, 400, { error: 'No valid prompts found in import pack.' });
    }
    audit('prompt.import', `batch:${added.length}`, `Imported ${added.length} prompts`);
    return sendJson(res, 201, { imported: added.length, customPrompts: db.listCustomPrompts(true) });
  }

  // POST /api/admin/prompts/:id/toggle
  const toggleMatch = pathname.match(/^\/api\/admin\/prompts\/([a-zA-Z0-9_-]{4,40})\/toggle$/);
  if (method === 'POST' && toggleMatch) {
    const body = await readJsonBody(req);
    const updated = db.toggleCustomPrompt(toggleMatch[1], Boolean(body.enabled));
    if (!updated) return sendJson(res, 404, { error: 'Prompt not found.' });
    audit('prompt.toggle', updated.id, `enabled=${Boolean(updated.enabled)}`);
    return sendJson(res, 200, { prompt: updated, customPrompts: db.listCustomPrompts(true) });
  }

  // DELETE /api/admin/prompts/:id
  const delPromptMatch = pathname.match(/^\/api\/admin\/prompts\/([a-zA-Z0-9_-]{4,40})$/);
  if (method === 'DELETE' && delPromptMatch) {
    db.deleteCustomPrompt(delPromptMatch[1]);
    audit('prompt.delete', delPromptMatch[1]);
    return sendJson(res, 200, { ok: true, customPrompts: db.listCustomPrompts(true) });
  }

  // POST /api/admin/uploads (Safe binary image upload with magic-byte validation!)
  if (method === 'POST' && pathname === '/api/admin/uploads') {
    const uploadRl = rateLimiter.check(`admin_upload:${user.id}`, 15, 5 * 60_000);
    if (!uploadRl.allowed) {
      return sendJson(res, 429, { error: 'Upload rate limit reached. Wait a moment.' });
    }
    if (db.countUploads() >= CONFIG.MAX_TOTAL_UPLOADS) {
      return sendJson(res, 400, { error: `Maximum upload asset cap (${CONFIG.MAX_TOTAL_UPLOADS}) reached. Delete old assets first.` });
    }

    const rawBuf = await readRawBuffer(req, CONFIG.MAX_UPLOAD_BYTES);
    const saved = await uploadStore.saveVerifiedImage(rawBuf);

    const rawLabel = String(req.headers['x-upload-label'] || 'Bay Asset');
    const label = rawLabel.replace(/[\r\n<>"]/g, '').trim().slice(0, 48) || 'Bay Asset';
    const rawSlot = String(req.headers['x-upload-slot'] || 'general').toLowerCase();
    const slot = ALLOWED_UPLOAD_SLOTS.has(rawSlot) ? rawSlot : 'general';

    const record = db.recordUpload({
      storedName: saved.storedName,
      label,
      mime: saved.mime,
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      slot,
      uploadedBy: user.username
    });

    audit('upload.create', record.stored_name, `${label} (${saved.mime}, ${saved.sizeBytes}B)`);
    return sendJson(res, 201, {
      upload: { ...record, url: `/uploads/${record.stored_name}` },
      uploads: db.listUploads()
    });
  }

  // DELETE /api/admin/uploads/:id
  const delUploadMatch = pathname.match(/^\/api\/admin\/uploads\/([a-zA-Z0-9_-]{4,40})$/);
  if (method === 'DELETE' && delUploadMatch) {
    const rec = db.getUploadById(delUploadMatch[1]);
    if (!rec) return sendJson(res, 404, { error: 'Upload not found.' });
    await uploadStore.deleteUpload(rec.stored_name);
    db.deleteUploadRecord(rec.id);

    // Clear active banner if it referenced this deleted upload
    const settings = db.getSettings();
    if (settings.banner_image_url === `/uploads/${rec.stored_name}`) {
      db.updateSettings({ banner_image_url: '' });
    }

    audit('upload.delete', rec.stored_name, rec.label);
    return sendJson(res, 200, { ok: true, uploads: db.listUploads(), settings: db.getSettings() });
  }

  // POST /api/admin/users/:id/role
  const roleMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]{4,40})\/role$/);
  if (method === 'POST' && roleMatch) {
    const targetId = roleMatch[1];
    const body = await readJsonBody(req);
    const nextRole = body.role === 'admin' ? 'admin' : 'user';
    if (targetId === user.id && nextRole !== 'admin') {
      return sendJson(res, 400, { error: 'You cannot demote your own admin account.' });
    }
    const updated = db.setUserRole(targetId, nextRole);
    if (!updated) return sendJson(res, 404, { error: 'User not found.' });
    audit('user.role', updated.username, `role=${nextRole}`);
    return sendJson(res, 200, { user: updated, users: db.listUsersAdmin() });
  }

  // POST /api/admin/users/:id/ban
  const banMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]{4,40})\/ban$/);
  if (method === 'POST' && banMatch) {
    const targetId = banMatch[1];
    const body = await readJsonBody(req);
    const banned = Boolean(body.banned);
    if (targetId === user.id) {
      return sendJson(res, 400, { error: 'You cannot ban your own admin account.' });
    }
    const updated = db.setUserBanned(targetId, banned);
    if (!updated) return sendJson(res, 404, { error: 'User not found.' });
    audit(banned ? 'user.ban' : 'user.unban', updated.username);
    return sendJson(res, 200, { user: updated, users: db.listUsersAdmin() });
  }

  // POST /api/admin/users/:id/reset-elo
  const eloMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]{4,40})\/reset-elo$/);
  if (method === 'POST' && eloMatch) {
    const updated = db.resetUserElo(eloMatch[1]);
    if (!updated) return sendJson(res, 404, { error: 'User not found.' });
    audit('user.reset_elo', updated.username, 'elo=1000');
    return sendJson(res, 200, { user: updated, users: db.listUsersAdmin() });
  }

  // POST /api/admin/runs/:id/approve
  const approveRunMatch = pathname.match(/^\/api\/admin\/runs\/([a-zA-Z0-9_-]{4,40})\/approve$/);
  if (method === 'POST' && approveRunMatch) {
    db.approveRun(approveRunMatch[1]);
    audit('run.approve', approveRunMatch[1]);
    return sendJson(res, 200, { ok: true, flaggedRuns: db.listFlaggedRuns(40) });
  }

  // DELETE /api/admin/runs/:id
  const delRunMatch = pathname.match(/^\/api\/admin\/runs\/([a-zA-Z0-9_-]{4,40})$/);
  if (method === 'DELETE' && delRunMatch) {
    db.deleteRun(delRunMatch[1]);
    audit('run.delete', delRunMatch[1]);
    return sendJson(res, 200, { ok: true, flaggedRuns: db.listFlaggedRuns(40) });
  }

  return sendJson(res, 404, { error: 'Admin endpoint not found.' });
}
