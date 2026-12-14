import { uploadBase64ToCloud, validateAndResolveImageAsset } from './cloudStorage.js';

/**
 * Resolve an incoming image value (Base64 data:image/..., Cloudinary HTTPS URL, legacy /uploads/..., or null)
 * into { url, publicId } with strict Cloudinary validation and zero local/Base64 DB fallback.
 */
export async function resolveImageAsset(value, subDir = 'attendance', prefix = 'img', clientPublicId = undefined) {
  if (value === undefined) return undefined;
  if (value === null || String(value).trim() === '') {
    return validateAndResolveImageAsset(null, clientPublicId);
  }

  const raw = String(value).trim();
  if (!raw.startsWith('data:')) {
    return validateAndResolveImageAsset(raw, clientPublicId);
  }

  const match = raw.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) {
    const err = new Error('Invalid image payload. Base64 image data cannot be stored directly.');
    err.statusCode = 400;
    throw err;
  }

  const safeSubDir = String(subDir || 'misc')
    .replace(/\\/g, '/')
    .replace(/^hcm\//i, '')
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');
  const safePrefix = String(prefix || 'img').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'img';

  const uploaded = await uploadBase64ToCloud(raw, safeSubDir, safePrefix);
  return { url: uploaded.url, publicId: uploaded.publicId };
}

/**
 * Convert an incoming Base64 data:image/... URI strictly via Cloudinary (never saving Base64 or falling back to local /uploads).
 * Existing /uploads/... or Cloudinary URLs are preserved cleanly.
 */
export async function saveBase64Image(value, subDir = 'attendance', prefix = 'img') {
  const resolved = await resolveImageAsset(value, subDir, prefix);
  return resolved ? resolved.url : null;
}
