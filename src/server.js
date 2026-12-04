import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';

const startServer = async () => {
  try {
    await prisma.$connect();
    console.log('Database connected successfully.');
  } catch (error) {
    console.warn('Database connection warning (check DATABASE_URL in .env):', error.message);
  }

  app.listen(env.port, () => {
    console.log(`GW Manpower Backend running on http://localhost:${env.port}`);
  });
};

startServer();
