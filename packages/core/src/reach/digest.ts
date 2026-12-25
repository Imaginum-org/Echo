import { Api, GrammyError } from "grammy";
import {
  claimDeliveries,
  deliveryCounts,
  finishDelivery,
  getConsent,
  getContact,
  listContacts,
  seedDeliveries,
  writeConsent,
  type Contact,
  type Db,
  type DeliveryChannel,
  type NewsletterIssue,
} from "@mkt/db";
import { markdownToText } from "./markdown";

/**
 * The optional digest: an issue as a short direct message to people who used /subscribe with the
 * Telegram or Discord bot. It goes only to subscribed people, one message each, about one a second,
 * well inside both platforms' limits (Telegram: 30 a second; Discord rate-limits DM channels).
 */

export type ChatChannel = Exclude<DeliveryChannel, "email">;

/** A send error: `retryAfterMs` for rate limits, `gone` when the person blocked the bot or left. */
export class DigestError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
    readonly gone = false,
  ) {
    super(message);
  }
}

export interface DigestSenders {
  telegram?: (chatId: string, text: string) => Promise<void>;
  discord?: (userId: string, text: string) => Promise<void>;
}

/** Sends with the bot tokens in .env: TELEGRAM_BOT_TOKEN and DISCORD_BOT_TOKEN. */
export function botDigestSenders(env: NodeJS.ProcessEnv = process.env): DigestSenders {
  const out: DigestSenders = {};
  if (env.TELEGRAM_BOT_TOKEN) {
    const api = new Api(env.TELEGRAM_BOT_TOKEN);
    out.telegram = async (chatId, text) => {
      try {
        await api.sendMessage(chatId, text, { link_preview_options: { is_disabled: true } });
      } catch (err) {
        if (err instanceof GrammyError) {
          if (err.error_code === 429) throw new DigestError(err.description, (err.parameters.retry_after ?? 5) * 1000);
          if (err.error_code === 403) throw new DigestError(`Telegram: ${err.description}`, undefined, true);
          throw new DigestError(`Telegram ${err.error_code}: ${err.description}`);
        }
        throw new DigestError(`Telegram: ${(err as Error).message}`, 30_000);
      }
    };
  }
  if (env.DISCORD_BOT_TOKEN) {
    const headers = { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "content-type": "application/json" };
    const call = async (path: string, body: unknown) => {
      const res = await fetch(`https://discord.com/api/v10${path}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
      if (res.ok) return (await res.json()) as { id: string };
      const detail = (await res.json().catch(() => ({}))) as { message?: string; code?: number; retry_after?: number };
      if (res.status === 429) throw new DigestError("Discord rate limit", Math.ceil((detail.retry_after ?? 5) * 1000));
      // 50007: the person turned off DMs from server members, or shares no server with the bot.
      throw new DigestError(`Discord ${res.status}: ${detail.message ?? "error"}`, res.status >= 500 ? 30_000 : undefined);
    };
    out.discord = async (userId, text) => {
      const channel = await call("/users/@me/channels", { recipient_id: userId });
      await call(`/channels/${channel.id}/messages`, { content: text, allowed_mentions: { parse: [] } });
    };
  }
  return out;
}

const LIMIT: Record<ChatChannel, number> = { telegram: 4000, discord: 1900 };

/** The digest text: subject, preheader and the start of the issue, cut to fit, plus how to stop. */
export function digestText(issue: Pick<NewsletterIssue, "subject" | "preheader" | "body">, channel: ChatChannel): string {
  const footer = `\n\nYou get this because you sent /subscribe to this bot. Send /unsubscribe to stop.`;
  const head = `${issue.subject}${issue.preheader ? `\n${issue.preheader}` : ""}\n\n`;
  let body = markdownToText(issue.body);
  const room = Math.min(LIMIT[channel], 1500) - head.length - footer.length;
  if (body.length > room) body = `${body.slice(0, Math.max(0, room - 1)).replace(/\s+\S*$/, "")}…`;
  return `${head}${body}${footer}`;
}

async function chatSubscribers(db: Db, channel: ChatChannel): Promise<Contact[]> {
  const out: Contact[] = [];
  for (let offset = 0; ; offset += 5000) {
    const page = await listContacts(db, { channel, status: "subscribed", limit: 5000, offset });
    out.push(...page);
    if (page.length < 5000) break;
  }
  return out.filter((c) => (channel === "telegram" ? c.telegram_chat_id : c.discord_user_id));
}

export interface DigestDeps {
  senders?: DigestSenders;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => Date;
  signal?: AbortSignal;
  /** Pause between messages. */
  gapMs?: number;
}

/** Sends the digest on one channel. Returns false when it paused (the worker is stopping). */
export async function sendDigest(db: Db, issue: NewsletterIssue, channel: ChatChannel, deps: DigestDeps): Promise<boolean> {
  const send = (deps.senders ?? botDigestSenders())[channel];
  if (!send) return true;
  await seedDeliveries(db, issue.id, (await chatSubscribers(db, channel)).map((c) => c.id), channel);
  const text = digestText(issue, channel);
  const gap = deps.gapMs ?? 1100;
  for (;;) {
    if (deps.signal?.aborted) return false;
    const [d] = await claimDeliveries(db, issue.id, 1, deps.now(), channel);
    if (!d) {
      const c = await deliveryCounts(db, issue.id, channel);
      if (!c.queued) return true;
      await deps.sleep(Math.max(1000, (c.nextAttemptAt?.getTime() ?? deps.now().getTime()) - deps.now().getTime()), deps.signal);
      continue;
    }
    const contact = d.contact_id ? await getContact(db, d.contact_id) : null;
    const consent = contact ? await getConsent(db, contact.id, channel) : null;
    const target = channel === "telegram" ? contact?.telegram_chat_id : contact?.discord_user_id;
    if (!contact || consent?.status !== "subscribed" || !target) {
      await finishDelivery(db, d.id, { status: "skipped", error: contact ? "Not subscribed on this channel any more." : "The contact was deleted." });
      continue;
    }
    try {
      await send(target, text);
      await finishDelivery(db, d.id, { status: "sent" });
    } catch (err) {
      const e = err instanceof DigestError ? err : new DigestError((err as Error).message, 30_000);
      if (e.gone) {
        await finishDelivery(db, d.id, { status: "skipped", error: e.message });
        // They blocked the bot: that's an unsubscribe.
        await writeConsent(db, { contactId: contact.id, channel, status: "unsubscribed", source: channel, evidence: `Blocked the bot (${e.message})` });
      } else if (e.retryAfterMs !== undefined && d.attempts < 3) {
        await finishDelivery(db, d.id, { status: "queued", error: e.message, nextAttemptAt: new Date(deps.now().getTime() + e.retryAfterMs) });
      } else {
        await finishDelivery(db, d.id, { status: "failed", error: e.message });
      }
    }
    await deps.sleep(gap, deps.signal);
  }
}
