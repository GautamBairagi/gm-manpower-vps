import app from './app.js';
import { env, isLocalStorageActive } from './config/env.js';
import { prisma } from './config/prisma.js';
import { ensureStorageReady } from './utils/localStorage.js';

const startServer = async () => {
  try {
    await prisma.$connect();
    console.log('Database connected successfully.');
  } catch (error) {
    console.warn('Database connection warning (check DATABASE_URL in .env):', error.message);
  }

  if (isLocalStorageActive()) {
    try {
      const storageRoot = ensureStorageReady();
      console.log(`Local persistent storage ready: ${storageRoot}`);
    } catch (error) {
      console.error('Local storage directory error (check UPLOAD_DIR permissions in .env):', error.message);
    }
  }

  app.listen(env.port, () => {
    console.log(`GW Manpower Backend running on http://localhost:${env.port}`);
  });
};

startServer();
