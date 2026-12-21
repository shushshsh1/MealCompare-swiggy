// Express app factory (used by server.ts and by the tests).
import express from 'express';
import { sessionMiddleware } from './security/session.js';
import { authRouter } from './routes/auth.js';
import { apiRouter } from './routes/api.js';
import { adminRouter } from './routes/admin.js';
import { errorHandler } from './routes/http.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use(sessionMiddleware);
  // CSRF: state-changing API calls must come from this origin's fetch (custom header + same-site cookie).
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.headers['x-mealcompare'] !== '1') return res.status(403).json({ error: 'Missing request header', code: 'FORBIDDEN' });
    next();
  });
  app.use(authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' }));
  return app;
}
export { errorHandler };
