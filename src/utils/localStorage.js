import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg']);

export function getUploadRoot() {
  const root = path.isAbsolute(env.uploadDir)
    ? path.resolve(env.uploadDir)
    : path.resolve(process.cwd(), env.uploadDir);
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

export function ensureStorageReady() {
  const root = getUploadRoot();
  const tmpDir = path.resolve(root, '_tmp');
  if (!fs.existsSync(tmpDir)) {
    fs.mkdirSync(tmpDir, { recursive: true });
  }
  fs.accessSync(root, fs.constants.R_OK | fs.constants.W_OK);

  if (env.nodeEnv === 'production' && !path.isAbsolute(env.uploadDir)) {
    console.warn(
      `[Storage Warning] UPLOAD_DIR ("${env.uploadDir}") is relative in production. Set an absolute persistent directory outside the repository (e.g. UPLOAD_DIR="/var/www/gw-manpower-storage") so uploads persist across redeploys.`
    );
  }
  return root;
}

export function cleanSubPath(subDir = 'uploads') {
  const cleaned = String(subDir || 'uploads')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^hcm\//i, '')
    .replace(/^uploads\/?/i, '')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..' && p !== '_tmp')
    .join('/');

  if (cleaned === 'attendance') {
    const monthStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    return `attendance/${monthStr}`;
  }
  return cleaned || 'misc';
}

export function resolveSafeLocalPath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/uploads/')) return null;

  const relRaw = decodeURIComponent(trimmed.slice('/uploads/'.length)).replace(/\\/g, '/');
  if (!relRaw || relRaw.includes('\0')) return null;

  const segments = relRaw.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) return null;
  if (segments[0] === '_tmp') return null;

  const root = getUploadRoot();
  const resolved = path.resolve(root, ...segments);
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!resolved.startsWith(rootWithSep)) return null;

  return { filePath: resolved, relativePath: segments.join('/') };
}

function makeStorageError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function moveFileSafely(srcPath, destPath) {
  try {
    await fs.promises.rename(srcPath, destPath);
  } catch (err) {
    if (err?.code === 'EXDEV') {
      await fs.promises.copyFile(srcPath, destPath);
      await fs.promises.unlink(srcPath).catch(() => {});
    } else {
      throw err;
    }
  }
}

export async function saveMulterFileLocally(file, subDir = 'documents', prefix = '') {
  if (!file || !file.path) {
    throw makeStorageError('No file provided for upload.', 400);
  }

  const safeFolder = cleanSubPath(subDir);
  const root = getUploadRoot();
  const targetDir = path.resolve(root, ...safeFolder.split('/'));

  try {
    await fs.promises.mkdir(targetDir, { recursive: true });

    const origExt = path.extname(file.originalname || file.filename || '').toLowerCase();
    const safeExt = origExt || MIME_TO_EXT[String(file.mimetype || '').toLowerCase()] || '';
    const rawBase = path
      .basename(file.originalname || 'file', origExt)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const safePrefix = String(prefix || rawBase || 'file')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const finalName = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${safeExt}`;
    const destPath = path.join(targetDir, finalName);

    await moveFileSafely(file.path, destPath);

    const isImg = IMAGE_EXTENSIONS.has(safeExt) || String(file.mimetype || '').startsWith('image/');
    return {
      url: `/uploads/${safeFolder}/${finalName}`,
      publicId: null,
      resourceType: isImg ? 'image' : 'raw',
    };
  } finally {
    if (file.path && fs.existsSync(file.path)) {
      await fs.promises.unlink(file.path).catch(() => {});
    }
  }
}

export async function saveBase64ImageLocally(dataUri, subDir = 'attendance', prefix = 'img') {
  const match = String(dataUri || '').trim().match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) {
    throw makeStorageError('Invalid Base64 image payload.', 400);
  }

  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) {
    throw makeStorageError('Unsupported Base64 image type. Allowed: JPG, PNG, WEBP, GIF, SVG.', 400);
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) {
    throw makeStorageError('Uploaded image is empty.', 400);
  }
  if (buffer.length > env.maxFileSizeBytes) {
    throw makeStorageError(`Image exceeds maximum limit of ${Math.round(env.maxFileSizeBytes / (1024 * 1024))}MB.`, 400);
  }

  const safeFolder = cleanSubPath(subDir);
  const root = getUploadRoot();
  const targetDir = path.resolve(root, ...safeFolder.split('/'));
  await fs.promises.mkdir(targetDir, { recursive: true });

  const safePrefix = String(prefix || 'img').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'img';
  const finalName = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
  const destPath = path.join(targetDir, finalName);

  await fs.promises.writeFile(destPath, buffer);

  return {
    url: `/uploads/${safeFolder}/${finalName}`,
    publicId: null,
    resourceType: 'image',
  };
}

export async function deleteLocalFile(rawUrl) {
  const resolved = resolveSafeLocalPath(rawUrl);
  if (!resolved) return false;
  try {
    await fs.promises.unlink(resolved.filePath);
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    return false;
  }
}
