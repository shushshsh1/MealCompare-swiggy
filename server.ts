// MealCompare server: Express API + Vite (dev) or static build (production).
import 'dotenv/config';
import path from 'path';
import express from 'express';
import { config } from './server/config.js';
import { initDb } from './server/db/index.js';
import { createApp, errorHandler } from './server/app.js';

async function main() {
  initDb(config.dbFile);
  const app = createApp();
  if (!config.isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const dist = path.join(process.cwd(), 'dist');
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  app.listen(config.port, '0.0.0.0', () => {
    console.log(`MealCompare running at ${config.appBaseUrl}`);
    if (config.sessionSecretIsEphemeral) console.log('SESSION_SECRET not set: using a temporary key (you will need to sign in again after restart).');
    if (!config.geminiApiKey) console.log('GEMINI_API_KEY not set: AI intent parsing falls back to the built-in rules parser.');
  });
}
main().catch((e) => { console.error(e); process.exit(1); });
