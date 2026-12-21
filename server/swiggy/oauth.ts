// Swiggy MCP OAuth 2.1 (Authorization Code + PKCE S256, Dynamic Client Registration).
// Docs: https://mcp.swiggy.com/builders/docs/start/authenticate.md
// http://localhost redirect URIs work without Swiggy approval; any other origin needs Swiggy to allowlist it.
import crypto from 'crypto';
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { decrypt, encrypt } from '../security/crypto.js';
import { updateSession, type SessionRow } from '../security/session.js';

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_at?: number; // epoch ms
  token_type?: string;
  user_id?: string;
}

export class SwiggyAuthError extends Error {
  constructor(message: string, public readonly needsSignIn = true) { super(message); }
}

const PENDING_TTL_MS = 10 * 60 * 1000;

export function redirectUri() {
  return `${config.appBaseUrl}/auth/swiggy/callback`;
}

async function registerClient(redirect: string): Promise<string> {
  const r = await fetch(`${config.swiggyMcpBase}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'MealCompare for Swiggy Food (student prototype)',
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (!r.ok) throw new Error(`Swiggy client registration failed (${r.status})`);
  const body = (await r.json()) as { client_id?: string };
  if (!body.client_id) throw new Error('Swiggy client registration returned no client_id');
  return body.client_id;
}

/** Starts sign-in for this browser session and returns the Swiggy authorize URL. */
export async function beginSignIn(session: SessionRow): Promise<string> {
  const redirect = redirectUri();
  const clientId = await registerClient(redirect);
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(16).toString('hex');
  const db = getDb();
  db.prepare('DELETE FROM oauth_pending WHERE created_at < ?').run(Date.now() - PENDING_TTL_MS);
  db.prepare('INSERT INTO oauth_pending (state, session_id, verifier, client_id, redirect_uri, created_at) VALUES (?,?,?,?,?,?)')
    .run(state, session.id, verifier, clientId, redirect, Date.now());
  const q = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirect,
    code_challenge: challenge, code_challenge_method: 'S256', state, scope: 'mcp:tools',
  });
  return `${config.swiggyMcpBase}/auth/authorize?${q}`;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenSet> {
  const r = await fetch(`${config.swiggyMcpBase}/auth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new SwiggyAuthError(`Swiggy sign-in failed (${r.status})`);
  const t = JSON.parse(text) as { access_token: string; refresh_token?: string; expires_in?: number; token_type?: string; user_id?: string | number };
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    token_type: t.token_type,
    expires_at: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined,
    user_id: t.user_id != null ? String(t.user_id) : undefined,
  };
}

/** Completes sign-in. The pending state must belong to the same browser session (CSRF protection). */
export async function completeSignIn(session: SessionRow, code: string, state: string) {
  const db = getDb();
  const p = db.prepare('SELECT * FROM oauth_pending WHERE state = ?').get(state) as
    | { session_id: string; verifier: string; client_id: string; redirect_uri: string; created_at: number }
    | undefined;
  if (!p || p.session_id !== session.id || Date.now() - p.created_at > PENDING_TTL_MS) {
    throw new SwiggyAuthError('This sign-in link has expired or was started in another browser. Please sign in again.');
  }
  db.prepare('DELETE FROM oauth_pending WHERE state = ?').run(state);
  const tokens = await tokenRequest({
    grant_type: 'authorization_code', code, code_verifier: p.verifier, redirect_uri: p.redirect_uri, client_id: p.client_id,
  });
  storeTokens(session, tokens, p.client_id);
  return tokens;
}

export function storeTokens(session: SessionRow, tokens: TokenSet, clientId: string) {
  const enc = encrypt(JSON.stringify(tokens), config.sessionSecret);
  updateSession(session.id, { swiggy_token_enc: enc, swiggy_client_id: clientId });
  session.swiggy_token_enc = enc;
  session.swiggy_client_id = clientId;
}

export function readTokens(session: SessionRow): TokenSet | null {
  if (!session.swiggy_token_enc) return null;
  try { return JSON.parse(decrypt(session.swiggy_token_enc, config.sessionSecret)) as TokenSet; }
  catch { return null; } // e.g. SESSION_SECRET rotated: user simply signs in again
}

export async function refreshTokens(session: SessionRow): Promise<TokenSet> {
  const current = readTokens(session);
  if (!current?.refresh_token || !session.swiggy_client_id) throw new SwiggyAuthError('Your Swiggy session expired. Please sign in again.');
  const next = await tokenRequest({ grant_type: 'refresh_token', refresh_token: current.refresh_token, client_id: session.swiggy_client_id });
  if (!next.refresh_token) next.refresh_token = current.refresh_token;
  if (!next.user_id) next.user_id = current.user_id;
  storeTokens(session, next, session.swiggy_client_id);
  return next;
}

export function signOut(session: SessionRow) {
  updateSession(session.id, { swiggy_token_enc: null, swiggy_client_id: null, user_key: null, selected_address_id: null, cart_consent: 0 });
  Object.assign(session, { swiggy_token_enc: null, swiggy_client_id: null, user_key: null, selected_address_id: null, cart_consent: 0 });
}
