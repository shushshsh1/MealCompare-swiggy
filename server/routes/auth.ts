// Swiggy sign-in routes. Tokens never leave the server; the browser only gets a session cookie.
import { Router } from 'express';
import { beginSignIn, completeSignIn, signOut } from '../swiggy/oauth.js';
import { dropConnection } from '../swiggy/mcpClient.js';
import { userKeyFrom } from '../security/crypto.js';
import { updateSession } from '../security/session.js';
import { config } from '../config.js';
import { clearCompareCache } from '../compare/service.js';
import { ah } from './http.js';

export const authRouter = Router();

authRouter.get('/auth/swiggy/login', ah(async (req, res) => {
  res.redirect(await beginSignIn(req.session));
}));

authRouter.get('/auth/swiggy/callback', ah(async (req, res) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  if (error || !code || !state) return res.redirect(`/?authError=${encodeURIComponent(error || 'Sign-in was cancelled')}`);
  try {
    const tokens = await completeSignIn(req.session, code, state);
    const userKey = userKeyFrom(tokens.user_id || req.session.id, config.sessionSecret);
    updateSession(req.session.id, { user_key: userKey, selected_address_id: null });
    dropConnection(req.session.id);
    res.redirect('/?signedIn=1');
  } catch (e) {
    res.redirect(`/?authError=${encodeURIComponent((e as Error).message)}`);
  }
}));

authRouter.post('/api/auth/logout', ah(async (req, res) => {
  dropConnection(req.session.id);
  clearCompareCache(req.session.id);
  signOut(req.session);
  res.json({ ok: true });
}));
