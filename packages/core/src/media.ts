import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMailer, type Mailer } from "@mkt/connectors";
import { getContact, getConsent, getNewsletterSettings, getSettings, isValidEmail, markConfirmSent, type Db } from "@mkt/db";
import { confirmEmailSignup, requestEmailSignup, unsubscribeEmail } from "./reach/consent";
import { maskEmail, messagePage, signupPage, unsubscribePage } from "./reach/pages";
import { renderConfirmEmail } from "./reach/render";
import { CONFIRM_TOKEN_TTL_MS, formStampAge, hashIp, signFormStamp, signToken, verifyToken } from "./reach/tokens";

/** Where image cards are saved: data/media at the repository root, unless MEDIA_DIR says otherwise. */
export function mediaDir(env: NodeJS.ProcessEnv = process.env): string {
  // path.join rather than new URL(..., import.meta.url), so the dashboard's bundler doesn't try to resolve it.
  return env.MEDIA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "data", "media");
}

/** Only names the app makes itself: a UUID and .jpg. Anything else is refused. */
export const MEDIA_NAME = /^[0-9a-f-]{36}\.jpg$/;

export async function saveMedia(name: string, data: Buffer): Promise<string> {
  if (!MEDIA_NAME.test(name)) throw new Error(`Bad media file name: ${name}`);
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), data);
  return name;
}

/**
 * The public address of the public server (Tailscale Funnel or similar), without a trailing slash.
 * PUBLIC_URL, or the older MEDIA_PUBLIC_URL. Undefined when neither is set.
 */
export function publicUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const base = (env.PUBLIC_URL?.trim() || env.MEDIA_PUBLIC_URL?.trim() || "").replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+/i.test(base) ? base : undefined;
}

/** The port the public server listens on: PUBLIC_PORT, or the older MEDIA_PORT, or 3101. */
export function publicPort(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.PUBLIC_PORT || env.MEDIA_PORT || 3101);
}

/** The public address Instagram downloads an image from, or undefined when none is set up. */
export function mediaUrl(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const base = publicUrl(env);
  return base ? `${base}/media/${name}` : undefined;
}

// ── Rate limits ────────────────────────────────────────────────────────────

/** A sliding-window counter in memory. Enough for one small server. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  /** Records a hit; false when the key already had `limit` hits in the window. */
  hit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 20_000) {
      for (const [k, v] of this.hits) if (!v.some((t) => now - t < windowMs)) this.hits.delete(k);
    }
    return true;
  }
}

// ── The public server ──────────────────────────────────────────────────────

export interface PublicServerOptions {
  /** Without a database only /media/ is served (the old media server). */
  db?: Db;
  dir?: string;
  env?: NodeJS.ProcessEnv;
  /** Sends confirmation emails; tests pass a fake one. */
  mailer?: () => Mailer;
  now?: () => Date;
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const MAX_BODY = 8 * 1024;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * The visitor's address. The server only listens on 127.0.0.1, so a request with X-Forwarded-For
 * came through a local proxy (Tailscale Funnel); its last entry is the one the proxy added.
 */
function clientIp(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? "";
  const fwd = req.headers["x-forwarded-for"];
  const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
  if (loopback && typeof fwd === "string" && fwd.trim()) return fwd.split(",").pop()!.trim();
  return remote;
}

/**
 * The public server, for Tailscale Funnel (or any tunnel) to expose. It binds to 127.0.0.1 and
 * answers only:
 * - GET and HEAD /media/<uuid>.jpg (Instagram image cards)
 * - GET and POST /subscribe (the sign-up form, double opt-in)
 * - GET /confirm?token= (the link in the confirmation email)
 * - GET /unsubscribe?token= (a page with one button) and POST (that button, and one-click
 *   List-Unsubscribe from mail apps)
 * Everything else is a 404, so exposing it never exposes the dashboard.
 */
export function startPublicServer(port: number, opts: PublicServerOptions = {}): Promise<Server> {
  const dir = opts.dir ?? mediaDir();
  const env = opts.env ?? process.env;
  const now = opts.now ?? (() => new Date());
  const limiter = new RateLimiter();

  const send = (res: ServerResponse, status: number, html: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { ...PAGE_HEADERS, ...extra }).end(html);
  };
  const notFound = (res: ServerResponse) => res.writeHead(404, { "content-type": "text/plain" }).end("Not found");

  async function serveMedia(req: IncomingMessage, res: ServerResponse, name: string) {
    if (!MEDIA_NAME.test(name)) return notFound(res);
    try {
      const data = await readFile(/*turbopackIgnore: true*/ join(/*turbopackIgnore: true*/ dir, name));
      res.writeHead(200, {
        "content-type": "image/jpeg",
        "content-length": data.length,
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch {
      notFound(res);
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const raw = req.url ?? "/";
    const media = raw.match(/^\/media\/([^/?#]+)$/)?.[1];
    if (media !== undefined) {
      if (req.method !== "GET" && req.method !== "HEAD") return notFound(res);
      return serveMedia(req, res, media);
    }
    const db = opts.db;
    if (!db) return notFound(res);
    const url = new URL(raw, "http://localhost");
    const route = `${req.method} ${url.pathname}`;
    if (!["GET /subscribe", "POST /subscribe", "GET /confirm", "GET /unsubscribe", "POST /unsubscribe"].includes(route)) {
      return notFound(res);
    }

    const ip = clientIp(req);
    const isSignup = route === "POST /subscribe";
    const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
    const brand = settings.brand.name;
    const address = ns.postalAddress;
    const page = (status: number, title: string, lines: string[], o: { signal?: boolean; html?: string } = {}) =>
      send(res, status, messagePage(brand, title, lines, { ...o, postalAddress: address }));

    const okRate = isSignup
      ? limiter.hit(`s:${ip}`, 5, 10 * 60_000) && limiter.hit("s:all", 60, 3600_000)
      : limiter.hit(`g:${ip}`, 120, 10 * 60_000);
    if (!okRate) {
      return send(res, 429, messagePage(brand, "Too many tries", ["Please wait a few minutes and try again."], { signal: false }), {
        "retry-after": "600",
      });
    }
    const base = publicUrl(env) ?? `http://${req.headers.host ?? "localhost"}`;
    const ipHash = (() => {
      try {
        return hashIp(ip, env);
      } catch {
        return undefined;
      }
    })();

    if (route === "GET /subscribe") {
      return send(res, 200, signupPage({ brandName: brand, newsletter: ns, stamp: signFormStamp(now(), env) }));
    }

    if (route === "POST /subscribe") {
      let form: URLSearchParams;
      try {
        if (!(req.headers["content-type"] ?? "").includes("application/x-www-form-urlencoded")) throw new Error("type");
        form = new URLSearchParams(await readBody(req));
      } catch {
        return page(400, "Something went wrong", ["Please go back and try again."], { signal: false });
      }
      const name = (form.get("name") ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 100);
      const email = (form.get("email") ?? "").trim().slice(0, 254);
      const again = (error: string, status = 400) =>
        send(res, status, signupPage({ brandName: brand, newsletter: ns, stamp: signFormStamp(now(), env), error, values: { name, email } }));
      const checkInbox = () =>
        page(200, "Check your inbox", [
          "If that address can get our newsletter, we've sent it a link to confirm. Open it to start getting emails.",
          "Nothing arrived? Check your spam folder, or try again in 15 minutes.",
        ]);
      // Bots fill the hidden field, or post the form the moment it loads. They get the same page as people.
      const age = formStampAge(form.get("t"), now(), env);
      if (form.get("website")) return checkInbox();
      if (age === null || age > 24 * 3600_000) return again("The form expired. Please fill it in again.");
      if (age < 2000) return checkInbox();
      if (form.get("consent") !== "yes") return again("Tick the box to say you want the newsletter.");
      if (!isValidEmail(email)) return again("That doesn't look like an email address.");
      const mailer = (opts.mailer ?? (() => createMailer(env)))();
      if (!mailer.configured() || !publicUrl(env)) {
        mailer.close();
        return page(503, "Sign-ups are paused", ["Sign-ups aren't open right now. Please try again later."], { signal: false });
      }
      try {
        const res2 = await requestEmailSignup(
          db,
          { name, email, ipHash, evidence: `Sign-up form at ${base}/subscribe, consent box ticked; waiting for the email confirmation` },
          now(),
        );
        if (res2.action === "send_confirmation") {
          const confirmUrl = `${base}/confirm?token=${signToken("confirm", res2.contact.id, { now: now(), env })}`;
          const mail = renderConfirmEmail({
            name,
            brandName: brand,
            confirmUrl,
            postalAddress: address,
            validDays: Math.round(CONFIRM_TOKEN_TTL_MS / 86400_000),
          });
          await mailer.send({ to: res2.contact.email ?? email, subject: mail.subject, text: mail.text, html: mail.html, fromName: ns.fromName || undefined, replyTo: ns.replyTo || undefined });
          await markConfirmSent(db, res2.contact.id, now());
        }
      } catch (err) {
        console.error(`[public] sign-up failed: ${(err as Error).message}`);
        return page(502, "We couldn't send the email", ["Something went wrong sending the confirmation email. Please try again in a few minutes."], {
          signal: false,
        });
      } finally {
        mailer.close();
      }
      return checkInbox();
    }

    if (route === "GET /confirm") {
      const check = verifyToken(url.searchParams.get("token"), "confirm", { now: now(), env });
      if (!check.ok) {
        return check.reason === "expired"
          ? page(410, "This link has expired", ["Confirmation links work for 3 days. Sign up again to get a new one."], {
              signal: false,
              html: `<p><a href="/subscribe">Sign up again</a></p>`,
            })
          : page(400, "This link doesn't work", ["Check that you copied the whole address from the email."], { signal: false });
      }
      const result = await confirmEmailSignup(db, check.contactId, { ipHash, evidence: "Sign-up form, double opt-in confirmed with the emailed link" });
      const contact = await getContact(db, check.contactId);
      if (result === "confirmed" || result === "already_subscribed") {
        return page(200, result === "confirmed" ? "You're subscribed" : "You're already subscribed", [
          `${brand ? `${brand}'s` : "The"} newsletter will go to ${contact?.email ? maskEmail(contact.email) : "your inbox"}.`,
          "Every email has a link to unsubscribe with one click.",
        ]);
      }
      return page(410, "This link no longer works", ["If you'd like the newsletter, sign up again."], {
        signal: false,
        html: `<p><a href="/subscribe">Sign up</a></p>`,
      });
    }

    // Unsubscribe: the link in every email, and one-click from mail apps.
    const token = url.searchParams.get("token") ?? "";
    if (token === "test") {
      return page(200, "This was a test email", ["Unsubscribe links in test emails don't change anything."], { signal: false });
    }
    const check = verifyToken(token, "unsubscribe", { env });
    if (!check.ok) return page(400, "This link doesn't work", ["Check that you copied the whole address from the email."], { signal: false });
    const contact = await getContact(db, check.contactId);
    if (route === "GET /unsubscribe") {
      const consent = contact ? await getConsent(db, contact.id, "email") : null;
      if (!contact?.email || consent?.status === "unsubscribed") {
        return page(200, "You're unsubscribed", ["You won't get any more emails from this newsletter."], { signal: false });
      }
      return send(res, 200, unsubscribePage(brand, maskEmail(contact.email), token, address));
    }
    let oneClick = false;
    try {
      oneClick = (await readBody(req)).includes("List-Unsubscribe=One-Click");
    } catch {
      // The body doesn't matter; the token in the address says who.
    }
    await unsubscribeEmail(db, check.contactId, {
      source: oneClick ? "one-click" : "unsubscribe link",
      evidence: oneClick ? "One-click unsubscribe from their mail app (List-Unsubscribe-Post)" : "Unsubscribe link in a newsletter email",
      ipHash,
    });
    return page(200, "You're unsubscribed", [
      `You won't get any more emails from ${brand || "this newsletter"}.`,
      "Changed your mind? You can sign up again at any time.",
    ], { signal: false });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err: Error) => {
      console.error(`[public] ${req.method} ${req.url?.split("?")[0]}: ${err.message}`);
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" }).end("Something went wrong. Please try again later.");
    });
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/** The image-card server on its own (no sign-up pages): the public server without a database. */
export function startMediaServer(port: number, dir = mediaDir()): Promise<Server> {
  return startPublicServer(port, { dir });
}
