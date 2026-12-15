import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import { env, isCloudinaryConfigured, isLocalStorageActive } from '../config/env.js';
import {
  cleanSubPath,
  deleteLocalFile,
  resolveSafeLocalPath,
  saveBase64ImageLocally,
  saveMulterFileLocally,
} from './localStorage.js';

let configuredSignature = null;

function ensureCloudinaryConfigured() {
  if (!isCloudinaryConfigured()) return false;
  const sig = `${env.cloudinaryCloudName}|${env.cloudinaryApiKey}|${env.cloudinaryApiSecret}`;
  if (configuredSignature !== sig) {
    cloudinary.config({
      cloud_name: env.cloudinaryCloudName,
      api_key: env.cloudinaryApiKey,
      api_secret: env.cloudinaryApiSecret,
      secure: true,
    });
    configuredSignature = sig;
  }
  return true;
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg']);

export function isImageFile(file) {
  if (!file) return false;
  const ext = path.extname(file.originalname || file.filename || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();
  return IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/');
}

function createStorageError(message, statusCode = 503) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Validate an image URL and optional client-supplied public_id.
 * Supports VPS local /uploads/... paths and preserves existing https://res.cloudinary.com/... URLs.
 * Always rejects raw Base64 data: URIs so image blobs are never persisted in MySQL.
 */
export function validateAndResolveImageAsset(rawUrl, rawPublicId = undefined) {
  if (rawUrl === undefined) return undefined;

  const trimmedPublicId =
    rawPublicId !== undefined && rawPublicId !== null && String(rawPublicId).trim() !== ''
      ? String(rawPublicId).trim().replace(/^\/+/, '')
      : null;

  if (rawUrl === null || String(rawUrl).trim() === '') {
    if (trimmedPublicId) {
      throw createStorageError('publicId cannot be provided when the image URL is empty.', 400);
    }
    return { url: null, publicId: null };
  }

  const url = String(rawUrl).trim();
  if (url.startsWith('data:')) {
    throw createStorageError('Base64 image data cannot be stored in the database.', 400);
  }

  if (url.startsWith('/uploads/')) {
    if (!resolveSafeLocalPath(url)) {
      throw createStorageError('Invalid upload file path.', 400);
    }
    if (trimmedPublicId) {
      throw createStorageError('Cloudinary publicId cannot be paired with a local /uploads URL.', 400);
    }
    return { url, publicId: null };
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw createStorageError('Invalid image URL format.', 400);
  }

  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com') {
    throw createStorageError('Image URL must be a valid local /uploads path or HTTPS Cloudinary URL.', 400);
  }

  if (!env.cloudinaryCloudName) {
    // Allow legacy Cloudinary URLs to stay intact if Cloudinary keys are later removed.
    return { url, publicId: trimmedPublicId };
  }

  const expectedPrefix = `/${env.cloudinaryCloudName}/image/upload/`;
  if (!parsed.pathname.startsWith(expectedPrefix)) {
    throw createStorageError('Cloudinary image URL does not belong to the configured Cloudinary cloud.', 400);
  }

  let assetPath = decodeURIComponent(parsed.pathname.slice(expectedPrefix.length)).replace(/^\/+/, '');
  assetPath = assetPath.replace(/^v\d+\//, '');
  if (!assetPath || assetPath.includes('..')) {
    throw createStorageError('Invalid Cloudinary asset path.', 400);
  }

  const derivedPublicId = assetPath.replace(/\.[^/.]+$/, '');
  const approvedPrefix = `${env.cloudinaryBaseFolder}/`;
  if (!derivedPublicId.startsWith(approvedPrefix)) {
    throw createStorageError('Cloudinary image URL must reside under the approved base folder.', 400);
  }

  if (trimmedPublicId) {
    if (!trimmedPublicId.startsWith(approvedPrefix) || trimmedPublicId !== derivedPublicId) {
      throw createStorageError('Provided publicId does not match the Cloudinary image URL or approved base folder.', 400);
    }
    return { url, publicId: trimmedPublicId };
  }

  return { url, publicId: derivedPublicId };
}

/**
 * Store an uploaded image file either on VPS local persistent storage (default) or Cloudinary.
 */
export async function uploadImageFileToCloud(file, subDir = 'avatars', prefix = '') {
  if (isLocalStorageActive()) {
    return saveMulterFileLocally(file, subDir, prefix);
  }

  if (!file || !file.path) {
    throw createStorageError('No image file provided for upload.', 400);
  }

  try {
    if (!ensureCloudinaryConfigured()) {
      throw createStorageError('Cloudinary image storage is not configured on the server.', 503);
    }

    const safeFolder = cleanSubPath(subDir) || 'images';
    const targetFolder = `${env.cloudinaryBaseFolder}/${safeFolder}`;
    const result = await cloudinary.uploader.upload(file.path, {
      folder: targetFolder,
      resource_type: 'image',
      use_filename: true,
      unique_filename: true,
    });

    if (!result?.secure_url || !result?.public_id) {
      throw createStorageError('Cloudinary did not return a valid image URL and public_id.', 502);
    }

    return {
      url: result.secure_url,
      publicId: result.public_id,
      resourceType: result.resource_type || 'image',
    };
  } catch (err) {
    if (err?.statusCode) throw err;
    throw createStorageError('Image upload to Cloudinary failed. Please try again.', 502);
  } finally {
    await fs.promises.unlink(file.path).catch(() => {});
  }
}

export async function deleteFromCloud(publicId, resourceType = 'image') {
  if (!publicId || isLocalStorageActive() || !ensureCloudinaryConfigured()) return false;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
    return true;
  } catch {
    return false;
  }
}

/**
 * Delete a locally stored /uploads/... asset safely (never deletes Cloudinary assets).
 */
export async function deleteStoredAsset(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return false;
  if (!fileUrl.trim().startsWith('/uploads/')) return false;
  return deleteLocalFile(fileUrl);
}

/**
 * Store a multer-uploaded file (document or image) on VPS local storage (default) or Cloudinary.
 */
export async function uploadFileToCloud(file, subDir = 'documents', prefix = '') {
  if (!file) return null;
  if (isLocalStorageActive()) {
    const stored = await saveMulterFileLocally(file, subDir, prefix);
    return stored.url;
  }

  if (isImageFile(file)) {
    const uploaded = await uploadImageFileToCloud(file, subDir, prefix);
    return uploaded.url;
  }

  const localStored = await saveMulterFileLocally(file, subDir, prefix);
  if (!ensureCloudinaryConfigured()) {
    return localStored.url;
  }

  const safeFolder = cleanSubPath(subDir);
  const targetFolder = safeFolder ? `${env.cloudinaryBaseFolder}/${safeFolder}` : env.cloudinaryBaseFolder;
  const resolved = resolveSafeLocalPath(localStored.url);

  try {
    const result = await cloudinary.uploader.upload(resolved.filePath, {
      folder: targetFolder,
      resource_type: 'auto',
      use_filename: true,
      unique_filename: true,
    });
    if (result?.secure_url) {
      await deleteLocalFile(localStored.url);
      return result.secure_url;
    }
    return localStored.url;
  } catch {
    return localStored.url;
  }
}

/**
 * Persist a Base64 data:image/... URI as a file on VPS local storage (default) or Cloudinary.
 */
export async function uploadBase64ToCloud(dataUri, subDir = 'attendance', prefix = 'img') {
  if (isLocalStorageActive()) {
    return saveBase64ImageLocally(dataUri, subDir, prefix);
  }

  if (!ensureCloudinaryConfigured()) {
    throw createStorageError('Cloudinary image storage is not configured on the server.', 503);
  }
  const safeFolder = cleanSubPath(subDir);
  const targetFolder = safeFolder ? `${env.cloudinaryBaseFolder}/${safeFolder}` : env.cloudinaryBaseFolder;
  const safePrefix = String(prefix || 'img').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'img';
  const publicId = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  try {
    const result = await cloudinary.uploader.upload(dataUri, {
      folder: targetFolder,
      public_id: publicId,
      resource_type: 'image',
    });
    if (!result?.secure_url || !result?.public_id) {
      throw createStorageError('Cloudinary did not return a valid image URL and public_id.', 502);
    }
    return {
      url: result.secure_url,
      publicId: result.public_id,
      resourceType: result.resource_type || 'image',
    };
  } catch (err) {
    if (err?.statusCode) throw err;
    throw createStorageError('Image upload to Cloudinary failed. Please try again.', 502);
  }
}
