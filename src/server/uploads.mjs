import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CONFIG } from './config.mjs';

const SAFE_UPLOAD_NAME_RE = /^[a-f0-9]{32}\.(?:png|jpg|webp|gif)$/;

const EXT_TO_MIME = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
});

/**
 * Inspects true binary magic bytes (never trusts Content-Type or filename).
 * Rejects SVG, HTML, executables, and disguised polyglot text files.
 */
export function sniffSafeImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf.length > CONFIG.MAX_UPLOAD_BYTES) return null;

  // Reject any file containing obvious script/HTML headers in the opening bytes
  const headAscii = buf.subarray(0, Math.min(256, buf.length)).toString('latin1').toLowerCase();
  if (headAscii.includes('<svg') || headAscii.includes('<html') || headAscii.includes('<script') || headAscii.includes('<?php')) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
    buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A
  ) {
    return { ext: 'png', mime: 'image/png' };
  }

  // JPEG: FF D8 FF (and valid JFIF/EXIF/SOF marker byte E0-EF or DB/C0)
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF && buf[3] >= 0xC0) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }

  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61
  ) {
    return { ext: 'gif', mime: 'image/gif' };
  }

  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }

  return null;
}

export function isValidUploadFilename(name) {
  return typeof name === 'string' && SAFE_UPLOAD_NAME_RE.test(name);
}

export function getUploadMime(filename) {
  const ext = filename.split('.').pop();
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

export function createUploadStore(uploadsDir = CONFIG.UPLOADS_DIR) {
  const rootDir = path.resolve(uploadsDir);

  return {
    rootDir,

    async saveVerifiedImage(rawBuffer) {
      if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
        throw Object.assign(new Error('Empty upload payload.'), { statusCode: 400 });
      }
      if (rawBuffer.length > CONFIG.MAX_UPLOAD_BYTES) {
        throw Object.assign(new Error('File exceeds 2 MB maximum upload limit.'), { statusCode: 413 });
      }

      const detected = sniffSafeImage(rawBuffer);
      if (!detected) {
        throw Object.assign(
          new Error('Unsupported or unsafe file format. Only verified PNG, JPEG, WEBP, or GIF images are allowed.'),
          { statusCode: 415 }
        );
      }

      await fs.mkdir(rootDir, { recursive: true });
      const sha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');
      const storedName = `${crypto.randomBytes(16).toString('hex')}.${detected.ext}`;
      const targetPath = path.join(rootDir, storedName);

      await fs.writeFile(targetPath, rawBuffer, { mode: 0o640 });
      return {
        storedName,
        mime: detected.mime,
        sizeBytes: rawBuffer.length,
        sha256
      };
    },

    async readVerifiedUpload(storedName) {
      if (!isValidUploadFilename(storedName)) return null;
      const targetPath = path.resolve(rootDir, storedName);
      if (!targetPath.startsWith(rootDir + path.sep)) return null;
      try {
        const content = await fs.readFile(targetPath);
        return {
          content,
          mime: getUploadMime(storedName)
        };
      } catch {
        return null;
      }
    },

    async deleteUpload(storedName) {
      if (!isValidUploadFilename(storedName)) return false;
      const targetPath = path.resolve(rootDir, storedName);
      if (!targetPath.startsWith(rootDir + path.sep)) return false;
      try {
        await fs.unlink(targetPath);
        return true;
      } catch {
        return false;
      }
    }
  };
}
