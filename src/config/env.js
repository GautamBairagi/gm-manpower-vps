import dotenv from 'dotenv';

dotenv.config();

const rawOrigins = process.env.FRONTEND_URL || 'http://localhost:5173';
const frontendOrigins = rawOrigins
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (process.env.NODE_ENV === 'production') {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is required in production');
  }
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.includes('dev-secret')) {
    throw new Error('A strong JWT_SECRET environment variable is required in production');
  }
}

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: frontendOrigins[0] || 'http://localhost:5173',
  frontendOrigins,
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  storageDriver: String(process.env.STORAGE_DRIVER || 'local').trim().toLowerCase() || 'local',
  maxFileSizeBytes: (Number(process.env.MAX_FILE_SIZE_MB) || 10) * 1024 * 1024,
  cloudinaryCloudName: String(process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
  cloudinaryApiKey: String(process.env.CLOUDINARY_API_KEY || '').trim(),
  cloudinaryApiSecret: String(process.env.CLOUDINARY_API_SECRET || '').trim(),
  cloudinaryBaseFolder: String(process.env.CLOUDINARY_BASE_FOLDER || 'gw-manpower').trim() || 'gw-manpower',
};

export const isLocalStorageActive = () => env.storageDriver !== 'cloudinary';

export const isCloudinaryConfigured = () =>
  Boolean(env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret);
