import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import { env, isCloudinaryConfigured } from '../config/env.js';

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

const cleanSubPath = (subDir = 'uploads') =>
  String(subDir || 'uploads')
    .replace(/\\/g, '/')
    .replace(/^hcm\//i, '')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');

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
 * Strictly validate an image URL and optional client-supplied public_id.
 * Ensures Cloudinary HTTPS URLs belong to the configured cloud and approved base folder,
 * ensures client-supplied public_id matches the exact URL path, and preserves legacy /uploads/... URLs.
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
    throw createStorageError('Image URL must be a valid HTTPS Cloudinary URL.', 400);
  }

  if (!env.cloudinaryCloudName) {
    throw createStorageError('Cloudinary image storage is not configured on the server.', 503);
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
 * Strictly upload an image file to Cloudinary. Fails clearly if unconfigured or upload fails (no local /uploads fallback).
 */
export async function uploadImageFileToCloud(file, subDir = 'avatars') {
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

/**
 * Strictly delete an asset from Cloudinary using its public_id and resource_type.
 */
export async function deleteFromCloud(publicId, resourceType = 'image') {
  if (!publicId || !ensureCloudinaryConfigured()) return false;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
    return true;
  } catch {
    return false;
  }
}

/**
 * Upload a multer-saved file to cloud storage.
 * Images strictly require Cloudinary; non-image document handling remains unchanged until document phase approval.
 */
export async function uploadFileToCloud(file, subDir = 'documents') {
  if (!file) return null;
  if (isImageFile(file)) {
    const uploaded = await uploadImageFileToCloud(file, subDir);
    return uploaded.url;
  }

  const localUrl = `/uploads/${file.filename}`;
  if (!ensureCloudinaryConfigured() || !file.path) {
    return localUrl;
  }

  const safeFolder = cleanSubPath(subDir);
  const targetFolder = safeFolder ? `${env.cloudinaryBaseFolder}/${safeFolder}` : env.cloudinaryBaseFolder;

  try {
    const result = await cloudinary.uploader.upload(file.path, {
      folder: targetFolder,
      resource_type: 'auto',
      use_filename: true,
      unique_filename: true,
    });
    return result.secure_url || localUrl;
  } finally {
    await fs.promises.unlink(file.path).catch(() => {});
  }
}

/**
 * Upload a Base64 data:image/... URI strictly to Cloudinary. Fails clearly if Cloudinary is not configured.
 */
export async function uploadBase64ToCloud(dataUri, subDir = 'attendance', prefix = 'img') {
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
