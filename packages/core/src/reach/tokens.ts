import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed links for the public server. A token names one contact and what the link does, signed
 * with an HMAC keyed from APP_SECRET, so nobody can make one for someone else.
 * - confirm: the double opt-in link; it expires (3 days by default).
 * - unsubscribe: in every email; it never expires.
 */
export type TokenPurpose = "confirm" | "unsubscribe";

export const CONFIRM_TOKEN_TTL_MS = 3 * 24 * 3600_000;

const PURPOSE_CODE: Record<TokenPurpose, string> = { confirm: "c", unsubscribe: "u" };

function key(env: NodeJS.ProcessEnv): Buffer {
  const secret = env.APP_SECRET;
  if (!secret || secret.length < 16) throw new Error("APP_SECRET must be set to a long random string (see .env.example).");
  // A key just for these links, separate from the one that encrypts saved tokens.
  return createHmac("sha256", secret).update("echo:reach-links:v1").digest();
}

function sign(payload: string, env: NodeJS.ProcessEnv): string {
  return createHmac("sha256", key(env)).update(payload).digest("base64url").slice(0, 32);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Makes a token for a contact. Confirm tokens expire after `ttlMs`; unsubscribe tokens never do. */
export function signToken(
  purpose: TokenPurpose,
  contactId: string,
  opts: { now?: Date; ttlMs?: number; env?: NodeJS.ProcessEnv } = {},
): string {
  const env = opts.env ?? process.env;
  if (!UUID.test(contactId)) throw new Error("Bad contact id");
  const exp = purpose === "confirm" ? Math.floor(((opts.now ?? new Date()).getTime() + (opts.ttlMs ?? CONFIRM_TOKEN_TTL_MS)) / 1000) : 0;
  const payload = `${PURPOSE_CODE[purpose]}.${contactId}.${exp.toString(36)}`;
  return `${payload}.${sign(payload, env)}`;
}

export type TokenCheck = { ok: true; contactId: string } | { ok: false; reason: "invalid" | "expired" };

/** Checks a token's signature, purpose and (for confirm links) expiry. */
export function verifyToken(
  token: string | null | undefined,
  purpose: TokenPurpose,
  opts: { now?: Date; env?: NodeJS.ProcessEnv } = {},
): TokenCheck {
  const env = opts.env ?? process.env;
  if (!token || token.length > 200) return { ok: false, reason: "invalid" };
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "invalid" };
  const [code, contactId, expRaw, sig] = parts as [string, string, string, string];
  if (code !== PURPOSE_CODE[purpose] || !UUID.test(contactId) || !/^[0-9a-z]+$/.test(expRaw)) return { ok: false, reason: "invalid" };
  const expected = Buffer.from(sign(`${code}.${contactId}.${expRaw}`, env));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "invalid" };
  const exp = parseInt(expRaw, 36);
  if (purpose === "confirm") {
    if (!exp || exp * 1000 < (opts.now ?? new Date()).getTime()) return { ok: false, reason: "expired" };
  } else if (exp !== 0) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, contactId };
}

/** A signed time stamp for the sign-up form, so a bot that posts at once (or replays an old form) is spotted. */
export function signFormStamp(now = new Date(), env: NodeJS.ProcessEnv = process.env): string {
  const ts = Math.floor(now.getTime() / 1000).toString(36);
  return `${ts}.${sign(`f.${ts}`, env)}`;
}

/** How old a form stamp is, in milliseconds, or null when it's forged or malformed. */
export function formStampAge(stamp: string | null | undefined, now = new Date(), env: NodeJS.ProcessEnv = process.env): number | null {
  const [ts, sig] = (stamp ?? "").split(".");
  if (!ts || !sig || !/^[0-9a-z]{1,10}$/.test(ts)) return null;
  const expected = Buffer.from(sign(`f.${ts}`, env));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return now.getTime() - parseInt(ts, 36) * 1000;
}

/** A keyed hash of an IP address: enough to spot abuse, without storing the address. */
export function hashIp(ip: string, env: NodeJS.ProcessEnv = process.env): string {
  return createHmac("sha256", key(env)).update(`ip:${ip}`).digest("hex").slice(0, 32);
}
