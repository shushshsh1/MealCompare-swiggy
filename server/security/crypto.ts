// AES-256-GCM encryption for Swiggy OAuth tokens at rest, keyed from SESSION_SECRET.
import crypto from 'crypto';

function keyFrom(secret: string) {
  return crypto.createHash('sha256').update(`mealcompare-token-key:${secret}`).digest();
}

export function encrypt(plain: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}

export function decrypt(blob: string, secret: string): string {
  const [iv, tag, enc] = blob.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(secret), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export function sign(value: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Stable, non-reversible id for a Swiggy account, derived from data Swiggy returns (never stored raw). */
export function userKeyFrom(material: string, secret: string) {
  return 'u_' + crypto.createHmac('sha256', secret).update(`user:${material}`).digest('hex').slice(0, 24);
}

export const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString('base64url');
