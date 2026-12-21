// Central runtime configuration. Every secret comes from the environment (see .env.example).
import crypto from 'crypto';
import path from 'path';

function bool(v: string | undefined, fallback = false) {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const isProd = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET || '';
if (isProd && sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be set (32+ chars) in production.');
}

export const config = {
  isProd,
  port: Number(process.env.PORT || 3000),
  /** Public base URL of this app. Swiggy only allows http://localhost redirects without approval. */
  appBaseUrl: (process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
  swiggyMcpBase: (process.env.SWIGGY_MCP_BASE || 'https://mcp.swiggy.com').replace(/\/$/, ''),
  swiggyFoodPath: process.env.SWIGGY_FOOD_PATH || '/food',
  /** Used to sign session cookies and derive the token-encryption key. A random dev key is used if unset. */
  sessionSecret: sessionSecret || crypto.randomBytes(32).toString('hex'),
  sessionSecretIsEphemeral: !sessionSecret,
  dbFile: process.env.DATABASE_FILE || path.join(process.cwd(), 'data', 'mealcompare.db'),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  /** Bearer token for the partner/ops console (promotions, sponsored slots). Console is disabled when unset. */
  adminToken: process.env.ADMIN_TOKEN || '',
  /** Order placement through Swiggy MCP is OFF unless explicitly enabled. */
  enableOrderPlacement: bool(process.env.ENABLE_ORDER_PLACEMENT, false),
  /** How many outlets get a live Swiggy bill per comparison (stage-2 of the compute funnel). */
  maxPricedOutlets: Math.min(8, Math.max(1, Number(process.env.MAX_PRICED_OUTLETS || 5))),
  qualityFloor: Number(process.env.QUALITY_FLOOR || 3.8),
  /** Minimum distinct users before Campus Trends shows a bucket (privacy + significance threshold). */
  trendsMinUsers: Math.max(1, Number(process.env.TRENDS_MIN_USERS || 5)),
};
export type AppConfig = typeof config;
