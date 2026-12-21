// Small helpers shared by routers: async handler wrapper and error -> HTTP mapping.
import type { NextFunction, Request, Response } from 'express';
import { SwiggyAuthError } from '../swiggy/oauth.js';
import { McpDomainError, McpTimeoutError, RateLimitedError, ToolUnavailableError } from '../swiggy/mcpClient.js';
import { CartNotEmptyError } from '../swiggy/food.js';
import type { ApiError } from '../../shared/types.js';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code: ApiError['code'] = 'BAD_REQUEST', public detail?: unknown) { super(message); }
}

export const ah = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) => { Promise.resolve(fn(req, res)).catch(next); };

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  void _next;
  const send = (status: number, body: ApiError) => res.status(status).json(body);
  if (err instanceof HttpError) return send(err.status, { error: err.message, code: err.code, detail: err.detail });
  if (err instanceof RateLimitedError) return send(429, { error: err.message, code: 'RATE_LIMITED', detail: { retryInMs: err.retryInMs } });
  if (err instanceof McpTimeoutError) return send(504, { error: err.message, code: 'TIMEOUT' });
  if (err instanceof SwiggyAuthError) return send(401, { error: err.message, code: 'SIGN_IN_REQUIRED' });
  if (err instanceof ToolUnavailableError) return send(503, { error: err.message, code: 'TOOL_UNAVAILABLE' });
  if (err instanceof CartNotEmptyError) return send(409, { error: err.message, code: 'CART_NOT_EMPTY' });
  if (err instanceof McpDomainError) return send(502, { error: `Swiggy: ${err.message}`, code: 'SWIGGY_ERROR', detail: err.reportId ? { reportId: err.reportId } : undefined });
  const msg = (err as Error)?.message || 'Unexpected error';
  if ((err as { code?: number })?.code === 429) return send(429, { error: 'Swiggy is limiting requests right now. Please wait a minute and try again.', code: 'RATE_LIMITED' });
  if (/missing required argument|not in Swiggy's schema|needs one of/.test(msg)) return send(400, { error: msg, code: 'BAD_REQUEST' });
  console.error('[mealcompare]', msg);
  return send(500, { error: 'Something went wrong talking to Swiggy. Please try again.', code: 'SWIGGY_ERROR' });
}

export function str(v: unknown, max = 200) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
export function num(v: unknown) { const n = Number(v); return Number.isFinite(n) ? n : undefined; }
