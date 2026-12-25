import { Api, InlineKeyboard } from "grammy";
import { DateTime } from "luxon";
import { updateInboxItem, updatePost, type Db, type InboxItem, type InboxPlatform, type Post, type Settings } from "@mkt/db";
import { PLATFORM_LABEL } from "./publishers";

function telegram(): { api: Api; chatId: string } | null {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_OWNER_CHAT_ID;
  return token && chatId ? { api: new Api(token), chatId } : null;
}

export function reviewKeyboard(postId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text("Approve", `approve:${postId}`)
    .text("Edit", `edit:${postId}`)
    .text("Reject", `reject:${postId}`);
}

export function formatWhen(date: Date, timezone: string): string {
  return DateTime.fromJSDate(date, { zone: timezone }).toFormat("ccc d LLL, HH:mm");
}

/** The text of a review message for a post in its current state. */
export function reviewText(post: Post, settings: Settings): string {
  const head = `${PLATFORM_LABEL[post.platform]} · ${formatWhen(post.slot_at, settings.timezone)} · ${post.theme}`;
  const notes = post.check_notes.length ? `\n\nBrand check flagged:\n${post.check_notes.map((n) => `• ${n}`).join("\n")}` : "";
  let footer: string;
  switch (post.status) {
    case "pending_review":
      footer = settings.autopilot === "manual" ? "Needs your approval to publish." : "Publishes at its slot unless you reject it.";
      break;
    case "needs_attention":
      footer = "Won't publish unless you approve or edit it.";
      break;
    case "approved":
      footer = "Approved. Publishes at its slot.";
      break;
    case "rejected":
      footer = "Rejected. It won't be published.";
      break;
    case "published":
      footer = post.external_url ? `Published: ${post.external_url}` : "Published.";
      break;
    case "failed":
      footer = `Failed to publish: ${post.error ?? "unknown error"}`;
      break;
    case "skipped":
      footer = `Skipped: ${post.error ?? ""}`;
      break;
    default:
      footer = post.status;
  }
  const video =
    post.platform === "youtube" && post.status !== "published"
      ? "\n\nVideo: sent as a reply below, and on the dashboard. Editing the on-screen lines makes a new one."
      : "";
  return `${head}\n\n${post.body}${notes}${video}\n\n${footer}`.slice(0, 4000);
}

const OPEN = new Set(["pending_review", "needs_attention", "approved"]);

/** Sends a new draft to your Telegram chat with Approve, Edit and Reject buttons. */
export async function sendForReview(db: Db, post: Post, settings: Settings): Promise<void> {
  const tg = telegram();
  if (!tg) return;
  const msg = await tg.api.sendMessage(tg.chatId, reviewText(post, settings), {
    reply_markup: reviewKeyboard(post.id),
  });
  await updatePost(db, post.id, { review_chat_id: tg.chatId, review_message_id: String(msg.message_id) });
}

/** Rewrites the review message after a change; buttons stay only while the post can still change. */
export async function refreshReview(post: Post, settings: Settings): Promise<void> {
  const tg = telegram();
  if (!tg || !post.review_chat_id || !post.review_message_id) return;
  await tg.api
    .editMessageText(post.review_chat_id, Number(post.review_message_id), reviewText(post, settings), {
      reply_markup: OPEN.has(post.status) ? reviewKeyboard(post.id) : { inline_keyboard: [] },
    })
    .catch((err: Error) => {
      if (!/message is not modified/i.test(err.message)) console.warn("[review] could not update message:", err.message);
    });
}

/** A plain message to you on Telegram, for failures and posts that had no review message. */
export async function notifyOwner(text: string): Promise<void> {
  const tg = telegram();
  if (!tg) return;
  await tg.api.sendMessage(tg.chatId, text.slice(0, 4000)).catch((err: Error) => console.warn("[notify]", err.message));
}

// ── Replies ────────────────────────────────────────────────────────────────

const INBOX_LABEL: Record<InboxPlatform, string> = {
  discord: "Discord",
  telegram: "Telegram",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
};

const OPEN_REPLY = new Set(["pending_review", "needs_attention", "approved"]);

export function replyKeyboard(item: InboxItem): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (item.reply && item.status !== "approved") kb.text("Send now", `rsend:${item.id}`);
  kb.text(item.reply ? "Edit" : "Write reply", `redit:${item.id}`).text("Don't reply", `rskip:${item.id}`);
  return kb;
}

/** The review message for a suggested reply: the message, the suggestion and what happens next. */
export function replyReviewText(item: InboxItem, settings: Settings, sendAt?: Date): string {
  const where = item.place ? ` · ${item.place}` : "";
  const head = `💬 ${INBOX_LABEL[item.platform]}${where} · ${item.author_name || "someone"}`;
  const message = `${item.text.slice(0, 1500)}${item.url ? `\n${item.url}` : ""}`;
  const suggestion = item.reply ? `\n\nSuggested reply:\n${item.reply}` : "";
  const notes = item.check_notes.length ? `\n\nCheck flagged:\n${item.check_notes.map((n) => `• ${n}`).join("\n")}` : "";
  let footer: string;
  switch (item.status) {
    case "pending_review":
      footer =
        settings.autopilot === "manual"
          ? "Needs your approval to send."
          : `Sends ${sendAt ? `at ${formatWhen(sendAt, settings.timezone)}` : "soon"} unless you choose Don't reply.`;
      break;
    case "needs_attention":
      footer = item.reply ? "Won't be sent unless you send or edit it." : "No reply suggested. Write one or choose Don't reply.";
      break;
    case "approved":
    case "sending":
      footer = "Sending now.";
      break;
    case "replied":
      footer = item.reply_url ? `Replied: ${item.reply_url}` : "Replied.";
      break;
    case "failed":
      footer = `Couldn't send: ${item.error ?? "unknown error"}`;
      break;
    case "dismissed":
      footer = "You chose not to reply.";
      break;
    case "ignored":
      footer = `Not answered: ${item.error ?? ""}`;
      break;
    default:
      footer = item.status;
  }
  return `${head}\n\n${message}${suggestion}${notes}\n\n${footer}`.slice(0, 4000);
}

/** Sends a suggested reply (or a message with no suggestion) to your Telegram chat. */
export async function sendReplyForReview(db: Db, item: InboxItem, settings: Settings, sendAt?: Date): Promise<void> {
  const tg = telegram();
  if (!tg) return;
  const msg = await tg.api.sendMessage(tg.chatId, replyReviewText(item, settings, sendAt), {
    reply_markup: replyKeyboard(item),
    link_preview_options: { is_disabled: true },
  });
  await updateInboxItem(db, item.id, { review_chat_id: tg.chatId, review_message_id: String(msg.message_id) });
}

export async function refreshReplyReview(item: InboxItem, settings: Settings): Promise<void> {
  const tg = telegram();
  if (!tg || !item.review_chat_id || !item.review_message_id) return;
  await tg.api
    .editMessageText(item.review_chat_id, Number(item.review_message_id), replyReviewText(item, settings), {
      reply_markup: OPEN_REPLY.has(item.status) && item.status !== "approved" ? replyKeyboard(item) : { inline_keyboard: [] },
      link_preview_options: { is_disabled: true },
    })
    .catch((err: Error) => {
      if (!/message is not modified/i.test(err.message)) console.warn("[review] could not update message:", err.message);
    });
}
