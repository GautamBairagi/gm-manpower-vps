import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

const MIME_EXT_MAP = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

/**
 * Save a Base64 data:image/... URI to backend/uploads/<subDir>/ and return its /uploads/... URL.
 * Non-Base64 values (e.g. existing /uploads/... or https://... URLs) are returned unchanged.
 */
export async function saveBase64Image(value, subDir = 'attendance', prefix = 'img') {
  if (value === null || value === undefined || value === '') return null;
  const raw = String(value).trim();
  if (!raw.startsWith('data:image/')) {
    return raw;
  }

  const match = raw.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) {
    return raw;
  }

  const mime = match[1].toLowerCase();
  const base64Data = match[2];
  const ext = MIME_EXT_MAP[mime] || 'jpg';

  const safeSubDir = String(subDir || 'misc')
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');
  const safePrefix = String(prefix || 'img').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'img';

  const targetDir = path.resolve(process.cwd(), env.uploadDir, safeSubDir);
  await fs.promises.mkdir(targetDir, { recursive: true });

  const fileName = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const fullPath = path.join(targetDir, fileName);
  await fs.promises.writeFile(fullPath, Buffer.from(base64Data, 'base64'));

  return `/uploads/${safeSubDir ? `${safeSubDir}/` : ''}${fileName}`;
}
