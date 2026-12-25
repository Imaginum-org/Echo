import { createTransport } from "nodemailer";

/**
 * Email over SMTP with nodemailer (free). It works with your own mailbox (a Gmail or Outlook app
 * password, say) or any SMTP service. Settings come from .env:
 * SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SECURE and MAIL_FROM ("Name <address>").
 */
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  /** MAIL_FROM as written, such as "Acme <news@acme.example>". */
  from: string;
  fromName: string;
  fromAddress: string;
}

/** Splits "Name <address>" (or a bare address) into its parts. */
export function parseAddress(value: string): { name: string; address: string } | null {
  const v = value.trim();
  const m = v.match(/^(?:"?([^"<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>$/);
  if (m) return { name: (m[1] ?? "").trim(), address: m[2]! };
  return /^[^\s<>@]+@[^\s<>@]+$/.test(v) ? { name: "", address: v } : null;
}

/** The SMTP settings, or null when SMTP_HOST or MAIL_FROM is missing. */
export function smtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  const from = env.MAIL_FROM?.trim();
  const parsed = from ? parseAddress(from) : null;
  if (!host || !from || !parsed) return null;
  const port = Number(env.SMTP_PORT || 587);
  const secureEnv = env.SMTP_SECURE?.trim().toLowerCase();
  return {
    host,
    port,
    // Port 465 is always TLS from the start; on other ports SMTP_SECURE=true asks for it.
    secure: port === 465 || secureEnv === "true" || secureEnv === "1",
    user: env.SMTP_USER?.trim() || undefined,
    pass: env.SMTP_PASS || undefined,
    from,
    fromName: parsed.name,
    fromAddress: parsed.address,
  };
}

/** What's missing from .env for email to work, in plain words; empty when it's all there. */
export function smtpProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (!env.SMTP_HOST?.trim()) out.push("SMTP_HOST is not set.");
  if (!env.MAIL_FROM?.trim()) out.push('MAIL_FROM is not set (for example "Acme <news@acme.example>").');
  else if (!parseAddress(env.MAIL_FROM)) out.push('MAIL_FROM should look like "Acme <news@acme.example>".');
  if (env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && !env.SMTP_PASS) out.push("SMTP_USER is set but SMTP_PASS is empty.");
  return out;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Overrides the display name from MAIL_FROM; the address stays the same. */
  fromName?: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

/** The slice of a nodemailer transporter the app uses; tests pass a fake one. */
export interface MailTransport {
  sendMail(message: Record<string, unknown>): Promise<{ messageId?: string }>;
  verify?(): Promise<unknown>;
  close?(): void;
}

/**
 * Why a send failed:
 * - transient: try this recipient again later (a 4xx reply, a dropped connection)
 * - permanent: this recipient won't work (a 5xx reply such as "no such mailbox")
 * - fatal: nothing will work until you fix something (wrong password, daily limit reached)
 */
export type MailErrorKind = "transient" | "permanent" | "fatal";

export class MailError extends Error {
  constructor(
    readonly kind: MailErrorKind,
    message: string,
    readonly code?: string,
    readonly responseCode?: number,
  ) {
    super(message);
    this.name = "MailError";
  }
}

const FATAL_CODES = new Set(["EAUTH", "ENOAUTH", "EOAUTH2", "ECONFIG", "ETLS", "EREQUIRETLS"]);
const TRANSIENT_CODES = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "EDNS",
  "EPROTOCOL",
  "EPROXY",
  "ECONNREFUSED",
  "ECONNRESET",
  "EMAXLIMIT",
]);

/** Sorts any send error into transient, permanent or fatal, with a plain message. */
export function classifyMailError(err: unknown): MailError {
  if (err instanceof MailError) return err;
  const e = err as { message?: string; code?: string; responseCode?: number; response?: string };
  const raw = (e?.response || e?.message || String(err)).slice(0, 300);
  const code = e?.code;
  const rc = typeof e?.responseCode === "number" ? e.responseCode : undefined;
  if (code && FATAL_CODES.has(code)) {
    const hint = code === "EAUTH" || code === "ENOAUTH" ? " Check SMTP_USER and SMTP_PASS (Gmail needs an app password)." : "";
    return new MailError("fatal", `The mail server refused the login or settings: ${raw}.${hint}`, code, rc);
  }
  if (rc === 530 || rc === 534 || rc === 535 || rc === 538) {
    return new MailError("fatal", `The mail server refused the login: ${raw}. Check SMTP_USER and SMTP_PASS.`, code, rc);
  }
  // Sending limits apply to the whole account, so carrying on would only fail every message.
  if (rc && /sending (limit|quota)|daily .*limit|limit exceeded|rate limit|too many (messages|emails|mails|connections|login)/i.test(raw)) {
    return new MailError("fatal", `The mail account hit a sending limit: ${raw}. Sending stopped; retry later.`, code, rc);
  }
  if (rc && rc >= 400 && rc < 500) return new MailError("transient", `The mail server asked to try later: ${raw}`, code, rc);
  if (rc && rc >= 500) return new MailError("permanent", `The mail server rejected this address: ${raw}`, code, rc);
  if (code === "EENVELOPE" || code === "EMESSAGE") return new MailError("permanent", `The message was refused: ${raw}`, code, rc);
  if ((code && TRANSIENT_CODES.has(code)) || /timed? ?out|ECONN|socket|getaddrinfo/i.test(raw)) {
    return new MailError("transient", `Couldn't reach the mail server: ${raw}`, code, rc);
  }
  return new MailError("transient", raw, code, rc);
}

export interface Mailer {
  config: SmtpConfig | null;
  configured(): boolean;
  send(email: OutgoingEmail): Promise<{ messageId?: string }>;
  /** Connects and logs in without sending, to test the settings. */
  verify(): Promise<void>;
  close(): void;
}

/**
 * A mailer for the SMTP settings in .env. Pass `transport` to use something other than SMTP
 * (tests pass a fake). One pooled connection is reused while a newsletter goes out.
 */
export function createMailer(env: NodeJS.ProcessEnv = process.env, transport?: MailTransport): Mailer {
  const config = smtpConfig(env);
  let t: MailTransport | undefined = transport;
  const get = (): MailTransport => {
    if (t) return t;
    if (!config) throw new MailError("fatal", `Email isn't set up. ${smtpProblems(env).join(" ")}`);
    t = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user ? { user: config.user, pass: config.pass ?? "" } : undefined,
      pool: true,
      maxConnections: 1,
      maxMessages: 100,
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
      socketTimeout: 60_000,
    }) as unknown as MailTransport;
    return t;
  };
  return {
    config,
    configured: () => Boolean(config) || Boolean(transport),
    async send(email) {
      const transporter = get();
      const fromAddress = config?.fromAddress ?? "test@localhost";
      const name = (email.fromName ?? config?.fromName ?? "").replace(/["\r\n<>]/g, "").trim();
      try {
        const info = await transporter.sendMail({
          from: name ? { name, address: fromAddress } : fromAddress,
          to: email.to,
          replyTo: email.replyTo || undefined,
          subject: email.subject,
          text: email.text,
          html: email.html,
          headers: email.headers,
          // No tracking: nodemailer adds none, and no remote content is referenced.
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        return { messageId: info?.messageId };
      } catch (err) {
        throw classifyMailError(err);
      }
    },
    async verify() {
      const transporter = get();
      try {
        await transporter.verify?.();
      } catch (err) {
        throw classifyMailError(err);
      }
    },
    close() {
      if (t && t !== transport) t.close?.();
      t = transport;
    },
  };
}
