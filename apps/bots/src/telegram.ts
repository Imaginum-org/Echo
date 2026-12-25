import { Bot, type Context } from "grammy";
import type { Message } from "grammy/types";
import {
  approvePost,
  approveReply,
  dismissReply,
  editPost,
  editReply,
  formatWhen,
  getBoss,
  ingestMessage,
  notifyOwner,
  PLATFORM_LABEL,
  rejectPost,
  requestPlan,
  subscribeTelegram,
  unsubscribeTelegram,
} from "@mkt/core";
import { getSettings, getState, listInbox, listPosts, setState, type Db } from "@mkt/db";

const EDIT_KEY = "telegram_edit";
type PendingEdit = { kind: "post" | "reply"; id: string } | { postId: string };

const UUID = "([0-9a-f-]{36})";

function personName(from: NonNullable<Context["from"]>): string {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  return from.username ? `${name} (@${from.username})` : name;
}

/** True when a group message is meant for the bot: it @mentions the bot or replies to one of its messages. */
function addressesBot(msg: Message, me: { id: number; username?: string }): boolean {
  if (msg.reply_to_message?.from?.id === me.id) return true;
  const text = msg.text ?? "";
  const handle = `@${me.username ?? ""}`.toLowerCase();
  return (msg.entities ?? []).some(
    (e) =>
      (e.type === "mention" && text.slice(e.offset, e.offset + e.length).toLowerCase() === handle) ||
      (e.type === "text_mention" && e.user.id === me.id),
  );
}

/**
 * The Telegram bot. In your private chat it's the review window (buttons, edits, /queue, /inbox).
 * Elsewhere it's a community bot: it answers DMs from people who started it, and questions in
 * groups that added it when someone mentions it, replies to it or uses /ask.
 */
export function startTelegram(db: Db, token: string, owner?: string): () => Promise<void> {
  const bot = new Bot(token);
  const isOwner = (ctx: Context) => Boolean(owner) && String(ctx.from?.id) === owner;
  const boss = () => getBoss("client");

  // ── Opt-in: people subscribe to updates in a private chat ────────────────
  async function subscribeHere(ctx: Context, evidence: string) {
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const { brand } = await getSettings(db);
    const { changed } = await subscribeTelegram(db, {
      userId: String(ctx.from.id),
      chatId: String(ctx.chat.id),
      name: personName(ctx.from),
      evidence,
    });
    await ctx.reply(
      changed
        ? `You're subscribed. ${brand.name ? `${brand.name}'s` : "Our"} updates will come to this chat. Send /unsubscribe at any time to stop.`
        : "You're already subscribed. Send /unsubscribe at any time to stop.",
    );
  }

  /** In a group, the bot answers an opt-in command only when it's addressed to it (/subscribe@thisbot). */
  const addressedInGroup = (ctx: Context) => (ctx.message?.text ?? "").toLowerCase().includes(`@${(ctx.me.username ?? "").toLowerCase()}`);

  bot.command("subscribe", async (ctx) => {
    if (ctx.chat.type === "private") return subscribeHere(ctx, "Telegram /subscribe in a private chat with the bot");
    if (!addressedInGroup(ctx)) return;
    await ctx.reply(`To get updates, open a private chat with me and send /subscribe: https://t.me/${ctx.me.username}?start=subscribe`, {
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command("unsubscribe", async (ctx) => {
    if (ctx.chat.type !== "private") {
      if (addressedInGroup(ctx)) await ctx.reply("Send /unsubscribe in a private chat with me.");
      return;
    }
    if (!ctx.from) return;
    const res = await unsubscribeTelegram(db, String(ctx.from.id), "Telegram /unsubscribe in a private chat with the bot");
    await ctx.reply(
      res?.changed
        ? "You're unsubscribed. You won't get updates here any more. Send /subscribe if you change your mind."
        : "You weren't subscribed, so there's nothing to stop.",
    );
  });

  bot.command("start", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    // The link t.me/<bot>?start=subscribe opens the chat and sends "/start subscribe".
    if (String(ctx.match).trim() === "subscribe") return subscribeHere(ctx, "Telegram /start subscribe link, in a private chat with the bot");
    if (isOwner(ctx)) {
      await ctx.reply("You're set. Drafts and suggested replies arrive here with buttons. /queue and /inbox show what's waiting.");
    } else if (!owner) {
      await ctx.reply(`Your chat ID is ${ctx.chat.id}. Put it in .env as TELEGRAM_OWNER_CHAT_ID, then restart the bot and the worker.`);
    } else {
      const { brand } = await getSettings(db);
      await ctx.reply(`Hi! Ask me anything about ${brand.name || "us"} and you'll get an answer here. Send /subscribe to get updates in this chat.`);
    }
  });

  // Tells you when someone adds the bot to a group or removes it.
  bot.on("my_chat_member", async (ctx) => {
    const chat = ctx.chat;
    if (chat.type === "private") return;
    const title = chat.title;
    const now = ctx.myChatMember.new_chat_member.status;
    if (["member", "administrator"].includes(now) && ["left", "kicked"].includes(ctx.myChatMember.old_chat_member.status)) {
      await notifyOwner(`The bot was added to "${title}". It answers there only when someone mentions it, replies to it or uses /ask.`);
    } else if (["left", "kicked"].includes(now)) {
      await notifyOwner(`The bot was removed from "${title}".`);
    }
  });

  // ── Your private chat: the review window ─────────────────────────────────
  const mine = bot.filter((ctx) => isOwner(ctx) && ctx.chat?.type === "private");

  mine.callbackQuery(new RegExp(`^(approve|reject|edit):${UUID}$`), async (ctx) => {
    const [, action, id] = ctx.match;
    if (!id) return ctx.answerCallbackQuery();
    if (action === "approve") {
      const post = await approvePost(db, id, "telegram");
      await ctx.answerCallbackQuery(post ? "Approved" : "This post can't change any more");
    } else if (action === "reject") {
      const post = await rejectPost(db, id, "telegram");
      await ctx.answerCallbackQuery(post ? "Rejected" : "This post can't change any more");
    } else {
      await setState(db, EDIT_KEY, { kind: "post", id } satisfies PendingEdit);
      await ctx.answerCallbackQuery();
      await ctx.reply("Send the new text for this post as your next message. /cancel keeps the current text.");
    }
  });

  mine.callbackQuery(new RegExp(`^(rsend|rskip|redit):${UUID}$`), async (ctx) => {
    const [, action, id] = ctx.match;
    if (!id) return ctx.answerCallbackQuery();
    if (action === "rsend") {
      const item = await approveReply(db, await boss(), id, "telegram");
      await ctx.answerCallbackQuery(item ? "Sending" : "This reply can't change any more");
    } else if (action === "rskip") {
      const item = await dismissReply(db, id, "telegram");
      await ctx.answerCallbackQuery(item ? "Won't reply" : "This reply can't change any more");
    } else {
      await setState(db, EDIT_KEY, { kind: "reply", id } satisfies PendingEdit);
      await ctx.answerCallbackQuery();
      await ctx.reply("Send the reply as your next message. It goes out as soon as you send it. /cancel to stop.");
    }
  });

  mine.command("cancel", async (ctx) => {
    await setState(db, EDIT_KEY, null);
    await ctx.reply("Edit cancelled.");
  });

  mine.command("queue", async (ctx) => {
    const settings = await getSettings(db);
    const posts = (await listPosts(db, { from: new Date(), limit: 12 })).filter((p) => p.status !== "published");
    if (!posts.length) return ctx.reply("Nothing is queued. Add posting slots on the Brand page of the dashboard.");
    const lines = posts.map(
      (p) => `${formatWhen(p.slot_at, settings.timezone)} · ${PLATFORM_LABEL[p.platform]} · ${p.status.replace("_", " ")}`,
    );
    await ctx.reply(lines.join("\n"));
  });

  mine.command("inbox", async (ctx) => {
    const items = await listInbox(db, { limit: 15, statuses: ["needs_attention", "pending_review", "drafting"] });
    if (!items.length) return ctx.reply("No messages are waiting for you.");
    const lines = items.map(
      (i) => `${PLATFORM_LABEL[i.platform]} · ${i.author_name || "someone"} · ${i.status.replace("_", " ")}: ${i.text.slice(0, 60)}`,
    );
    await ctx.reply(`${lines.join("\n")}\n\nAnswer them from the buttons above, or on the Inbox page of the dashboard.`);
  });

  mine.command("plan", async (ctx) => {
    await requestPlan(await boss());
    await ctx.reply("Planning now. New drafts will arrive here as they're written.");
  });

  mine.on("message:text", async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith("/")) return ctx.reply("Commands: /queue, /inbox, /plan, /cancel");
    const pending = await getState<PendingEdit>(db, EDIT_KEY);
    if (!pending) return ctx.reply("Use the buttons under a draft or a message to change it, or /queue and /inbox to see what's waiting.");
    await setState(db, EDIT_KEY, null);
    const target = "postId" in pending ? { kind: "post" as const, id: pending.postId } : pending;
    if (target.kind === "post") {
      const { post, issues } = await editPost(db, target.id, text, "telegram");
      if (!post) return ctx.reply("That post can't be edited any more (it was published, skipped or removed).");
      return ctx.reply(
        issues.length
          ? `Saved, but it won't publish until this is fixed:\n${issues.map((i) => `• ${i}`).join("\n")}`
          : "Saved and approved. It publishes at its slot.",
      );
    }
    const { item, issues } = await editReply(db, await boss(), target.id, text, "telegram");
    if (!item) return ctx.reply("That message can't be answered any more (the reply was already sent).");
    return ctx.reply(
      issues.length ? `Saved, but it won't be sent until this is fixed:\n${issues.map((i) => `• ${i}`).join("\n")}` : "Sending your reply now.",
    );
  });

  // ── Everyone else: the community bot ─────────────────────────────────────
  const community = bot.filter((ctx) => !isOwner(ctx) && Boolean(ctx.from) && !ctx.from?.is_bot);

  async function save(ctx: Context, text: string) {
    const msg = ctx.message;
    const chat = ctx.chat;
    if (!msg || !chat || !ctx.from || !text.trim()) return;
    const isPrivate = chat.type === "private";
    const username = "username" in chat ? chat.username : undefined;
    await ingestMessage(db, await boss(), {
      platform: "telegram",
      kind: isPrivate ? "dm" : "question",
      externalId: `${chat.id}:${msg.message_id}`,
      authorId: String(ctx.from.id),
      authorName: personName(ctx.from),
      place: isPrivate ? "Direct message" : "title" in chat ? chat.title : "",
      text: text.trim(),
      url: username ? `https://t.me/${username}/${msg.message_id}` : undefined,
      replyRef: { chatId: chat.id, messageId: msg.message_id, ...(username ? { chatUsername: username } : {}) },
      receivedAt: new Date(msg.date * 1000),
    });
  }

  community.command("ask", async (ctx) => {
    if (!String(ctx.match).trim()) return ctx.reply("Ask like this: /ask How do I sign up?");
    await save(ctx, String(ctx.match));
  });

  community.on("message:text", async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith("/")) return; // other bots' commands
    if (ctx.chat.type === "private") return save(ctx, text);
    if (!["group", "supergroup"].includes(ctx.chat.type) || !addressesBot(ctx.message, ctx.me)) return;
    await save(ctx, ctx.me.username ? text.replace(new RegExp(`@${ctx.me.username}\\b`, "gi"), " ") : text);
  });

  bot.catch((err) => console.error("[telegram]", err.error));

  void (async () => {
    await bot.api.setMyCommands([
      { command: "ask", description: "Ask a question" },
      { command: "subscribe", description: "Get updates in this chat" },
      { command: "unsubscribe", description: "Stop getting updates" },
    ]);
    if (owner) {
      await bot.api.setMyCommands(
        [
          { command: "queue", description: "What's coming up" },
          { command: "inbox", description: "Messages waiting for a reply" },
          { command: "plan", description: "Plan and draft upcoming slots now" },
          { command: "cancel", description: "Cancel an edit" },
        ],
        { scope: { type: "chat", chat_id: Number(owner) } },
      );
    }
    await bot.start({ onStart: (me) => console.log(`[telegram] @${me.username} is listening`) });
  })().catch((err: Error) => {
    console.error(`[telegram] stopped: ${err.message}`);
    process.exit(1);
  });

  return async () => {
    await bot.stop();
  };
}
