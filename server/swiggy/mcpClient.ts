// Swiggy Food MCP client: Streamable HTTP via the official MCP TypeScript SDK.
// Tools are discovered at runtime with tools/list; a call to a tool the server does not advertise, or with
// arguments that do not satisfy its inputSchema, fails loudly instead of guessing.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from '../config.js';
import type { SessionRow } from '../security/session.js';
import { readTokens, refreshTokens, SwiggyAuthError } from './oauth.js';
import type { McpTraceEntry } from '../../shared/types.js';

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema: { type?: string; properties?: Record<string, unknown>; required?: string[]; anyOf?: { required?: string[] }[] };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

export class ToolUnavailableError extends Error {
  constructor(public readonly tool: string) { super(`Swiggy MCP does not currently offer "${tool}" to this account.`); }
}
/** Swiggy answered 429 recently: MealCompare backs off instead of hammering (which prolongs the limit). */
export class RateLimitedError extends Error {
  code = 429;
  constructor(public readonly retryInMs: number) { super(`Swiggy is limiting requests right now. Try again in about ${Math.max(1, Math.ceil(retryInMs / 60_000))} min.`); }
}
/** A Swiggy call took longer than the per-call timeout. */
export class McpTimeoutError extends Error {
  constructor(public readonly tool: string, ms: number) { super(`Swiggy took longer than ${Math.round(ms / 1000)}s to answer (${tool}). Please try again.`); }
}
export class McpDomainError extends Error {
  constructor(message: string, public readonly tool: string, public readonly reportId?: string) { super(message); }
}

interface Conn { client: Client; token: string; tools?: { list: ToolInfo[]; at: number } }
const conns = new Map<string, Conn>();
const TOOLS_TTL_MS = 10 * 60 * 1000;

export type Trace = McpTraceEntry[];

// ---------- resilience: per-call timeout, 429 back-off, concurrency cap, read cache with in-flight dedupe ----------
const CALL_TIMEOUT_MS = Number(process.env.MCP_CALL_TIMEOUT_MS) || 15_000;
const MAX_CONCURRENT = 3;
const cooldown = new Map<string, { until: number; strikes: number }>();
const inflight = new Map<string, number>();
const waiters = new Map<string, (() => void)[]>();

export function rateLimitState(sessionId: string) {
  const c = cooldown.get(sessionId);
  return c && c.until > Date.now() ? { limited: true, retryInMs: c.until - Date.now() } : { limited: false, retryInMs: 0 };
}
function noteRateLimit(sessionId: string) {
  const prev = cooldown.get(sessionId);
  const strikes = Math.min((prev?.strikes ?? 0) + 1, 5);
  cooldown.set(sessionId, { until: Date.now() + 30_000 * 2 ** (strikes - 1), strikes }); // 30s, 60s, 2m, 4m, 8m
}
function noteSuccess(sessionId: string) {
  const c = cooldown.get(sessionId);
  if (c && c.until <= Date.now()) cooldown.delete(sessionId);
}
export function resetResilience() { cooldown.clear(); readCache.clear(); }

async function acquire(sessionId: string) {
  if ((inflight.get(sessionId) ?? 0) >= MAX_CONCURRENT) await new Promise<void>((r) => waiters.set(sessionId, [...(waiters.get(sessionId) || []), r]));
  inflight.set(sessionId, (inflight.get(sessionId) ?? 0) + 1);
}
function release(sessionId: string) {
  inflight.set(sessionId, Math.max(0, (inflight.get(sessionId) ?? 1) - 1));
  const q = waiters.get(sessionId);
  const next = q?.shift();
  if (next) next();
}

/** Safe-to-cache read-only tools and their TTLs. Cart, coupon-apply and order tools are never cached. */
const READ_TTL_MS: Record<string, number> = {
  search_menu: 5 * 60_000,
  search_restaurants: 5 * 60_000,
  get_restaurant_menu: 10 * 60_000,
  fetch_food_coupons: 2 * 60_000,
  get_addresses: 5 * 60_000,
  get_food_orders: 2 * 60_000,
};
const readCache = new Map<string, { at: number; ttl: number; value: Promise<unknown> }>();
export function invalidateReads(sessionId: string, tool?: string) {
  for (const k of readCache.keys()) if (k.startsWith(`${sessionId}|${tool ?? ''}`)) readCache.delete(k);
}

function is429(e: unknown) {
  const code = (e as { code?: number })?.code;
  return code === 429 || /\b429\b|too many requests/i.test(String((e as Error)?.message || ''));
}

async function connect(session: SessionRow, forceRefresh = false): Promise<Conn> {
  let tokens = readTokens(session);
  if (!tokens) throw new SwiggyAuthError('Sign in with Swiggy to see live prices.');
  if (forceRefresh || (tokens.expires_at && tokens.expires_at - Date.now() < 60_000)) tokens = await refreshTokens(session);
  const existing = conns.get(session.id);
  if (existing && existing.token === tokens.access_token) return existing;
  if (existing) await existing.client.close().catch(() => undefined);
  const transport = new StreamableHTTPClientTransport(new URL(config.swiggyFoodPath, config.swiggyMcpBase), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  });
  const client = new Client({ name: 'mealcompare', version: '1.0.0' });
  try {
    await client.connect(transport, { timeout: CALL_TIMEOUT_MS });
  } catch (e) {
    if (isAuthError(e) && !forceRefresh) return connect(session, true);
    if (isAuthError(e)) throw new SwiggyAuthError('Your Swiggy session expired. Please sign in again.');
    throw e;
  }
  const conn: Conn = { client, token: tokens.access_token };
  conns.set(session.id, conn);
  return conn;
}

function isAuthError(e: unknown) {
  const msg = String((e as Error)?.message || e);
  const code = (e as { code?: number })?.code;
  return code === 401 || /\b401\b|invalid_token|unauthori[sz]ed|Authentication required/i.test(msg); // note: -32001 is the SDK's request *timeout*, not auth
}

export function dropConnection(sessionId: string) {
  const c = conns.get(sessionId);
  conns.delete(sessionId);
  void c?.client.close().catch(() => undefined);
}

export async function listTools(session: SessionRow, fresh = false): Promise<ToolInfo[]> {
  const conn = await connect(session);
  if (!fresh && conn.tools && Date.now() - conn.tools.at < TOOLS_TTL_MS) return conn.tools.list;
  const out: ToolInfo[] = [];
  let cursor: string | undefined;
  do {
    const page = await conn.client.listTools(cursor ? { cursor } : undefined, { timeout: CALL_TIMEOUT_MS });
    out.push(...(page.tools as unknown as ToolInfo[]));
    cursor = page.nextCursor;
  } while (cursor);
  conn.tools = { list: out, at: Date.now() };
  return out;
}

export async function hasTool(session: SessionRow, name: string) {
  return (await listTools(session)).some((t) => t.name === name);
}

/** Validates args against the advertised inputSchema: required keys must be present; unknown keys are rejected. */
export function validateArgs(tool: ToolInfo, args: Record<string, unknown>) {
  const props = tool.inputSchema?.properties;
  const missing = (tool.inputSchema?.required || []).filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
  if (missing.length) throw new Error(`${tool.name}: missing required argument(s) ${missing.join(', ')}`);
  const anyOf = tool.inputSchema?.anyOf?.filter((a) => a.required?.length);
  if (anyOf?.length && !anyOf.some((a) => a.required!.every((k) => args[k] !== undefined))) {
    throw new Error(`${tool.name}: needs one of ${anyOf.map((a) => a.required!.join('+')).join(' or ')}`);
  }
  if (props) {
    const unknown = Object.keys(args).filter((k) => !(k in props));
    if (unknown.length) throw new Error(`${tool.name}: argument(s) not in Swiggy's schema: ${unknown.join(', ')}`);
  }
}

/** Reads Swiggy's documented result shape: structuredContent, else a JSON envelope in content[0].text. */
export function readResult(tool: string, res: { structuredContent?: unknown; content?: unknown; isError?: boolean }) {
  let env: any = res.structuredContent;
  if (!env || (typeof env === 'object' && !Object.keys(env as object).length)) {
    const first = Array.isArray(res.content) ? (res.content[0] as { text?: string }) : undefined;
    try { env = first?.text ? JSON.parse(first.text) : undefined; } catch { env = { success: !res.isError, message: first?.text }; }
  }
  if (res.isError || env?.success === false) {
    const msg = env?.error?.message || env?.message || `${tool} failed`;
    throw new McpDomainError(String(msg), tool, env?.error?.reportId);
  }
  if (env && typeof env === 'object' && 'data' in env) return env.data;
  return env;
}

export interface CallOpts { trace?: Trace; label?: string; stage?: 1 | 2 | 3; /** bypass the read cache */ fresh?: boolean }

export async function callTool<T = any>(session: SessionRow, name: string, args: Record<string, unknown>, opts: CallOpts = {}): Promise<T> {
  const t0 = Date.now();
  const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  const ttl = opts.fresh ? 0 : READ_TTL_MS[name] ?? 0;
  if (ttl) {
    const key = `${session.id}|${name}|${JSON.stringify(clean)}`;
    const hit = readCache.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) {
      try {
        const v = (await hit.value) as T;
        opts.trace?.push({ tool: name, label: opts.label || name, stage: opts.stage || 1, ms: Date.now() - t0, ok: true, detail: 'Swiggy response reused (cached for a few minutes)', cached: true });
        return v;
      } catch { /* failed entries are dropped below and retried */ }
    }
    const p = callToolLive<T>(session, name, clean, opts, t0);
    readCache.set(key, { at: Date.now(), ttl, value: p });
    p.catch(() => readCache.delete(key));
    return p;
  }
  if (READ_TTL_MS[name] === undefined) invalidateReads(session.id, 'fetch_food_coupons'); // cart changed: coupon applicability may change
  return callToolLive<T>(session, name, clean, opts, t0);
}

async function callToolLive<T>(session: SessionRow, name: string, clean: Record<string, unknown>, opts: CallOpts, t0: number): Promise<T> {
  const record = (ok: boolean, detail: string) =>
    opts.trace?.push({ tool: name, label: opts.label || name, stage: opts.stage || 1, ms: Date.now() - t0, ok, detail });
  const rl = rateLimitState(session.id);
  if (rl.limited) { record(false, 'Skipped: Swiggy rate limit cool-down'); throw new RateLimitedError(rl.retryInMs); }
  await acquire(session.id);
  try {
    const tools = await listTools(session);
    const info = tools.find((t) => t.name === name);
    if (!info) throw new ToolUnavailableError(name);
    validateArgs(info, clean);
    let conn = await connect(session);
    const invoke = (c: Conn) => c.client.callTool({ name, arguments: clean }, undefined, { timeout: CALL_TIMEOUT_MS }).catch((e) => {
      if ((e as { code?: number })?.code === -32001 || /request timed out/i.test(String((e as Error)?.message))) throw new McpTimeoutError(name, CALL_TIMEOUT_MS);
      throw e;
    });
    let res;
    try {
      res = await invoke(conn);
    } catch (e) {
      if (!isAuthError(e)) throw e;
      dropConnection(session.id);
      conn = await connect(session, true);
      res = await invoke(conn);
    }
    const data = readResult(name, res as never) as T;
    noteSuccess(session.id);
    record(true, 'Live Swiggy MCP response');
    return data;
  } catch (e) {
    if (is429(e)) { noteRateLimit(session.id); const st = rateLimitState(session.id); record(false, 'Swiggy rate limit (429)'); throw new RateLimitedError(st.retryInMs); }
    record(false, String((e as Error).message).slice(0, 160));
    throw e;
  } finally {
    release(session.id);
  }
}
