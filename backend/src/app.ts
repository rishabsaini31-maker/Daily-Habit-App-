import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Database as DatabaseType } from 'better-sqlite3';
import { DatabaseConnection } from './infrastructure/database/connection.js';
import { createApiRouter } from './controllers/routes.js';
import { errorHandler } from './middleware/error.middleware.js';
import { apiRateLimiter } from './middleware/rate-limit.middleware.js';
import { requestLogger } from './middleware/request-logger.middleware.js';

export function createApp(dbInstance?: DatabaseType): Express {
  const app = express();
  const db = dbInstance || DatabaseConnection.getInstance();

  // Trust reverse proxy (Render / Cloudflare / Nginx) for accurate rate-limiting IP
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Real-time Request & Response Terminal Logger
  app.use(requestLogger);

  // Security Headers & CORS Allowlist
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
        },
      },
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true,
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );

  const allowedOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow mobile native apps / curl / server-to-server requests without an Origin header
        if (!origin) return callback(null, true);
        if (process.env.NODE_ENV !== 'production') {
          if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
            return callback(null, true);
          }
        }
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS policy'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-request-id'],
    })
  );

  // JSON Body Parser with size limit to prevent payload DoS
  app.use(express.json({ limit: '256kb' }));

  // General API Rate Limiter
  app.use(apiRateLimiter);

  // Health checks
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'habitpulse-backend',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
    });
  });

  const apiRouter = createApiRouter(db);

  // Mount at both /api/v1 (standard REST prefix) and root for convenience
  app.use('/api/v1', apiRouter);
  app.use('/', apiRouter);

  // Centralized Error Handling Middleware
  app.use(errorHandler);

  return app;
}
