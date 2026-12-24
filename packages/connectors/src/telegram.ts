import { Api } from "grammy";
import type { Publisher, Replier } from "./types";

/** Posts to a Telegram channel. The bot must be an admin of the channel. */
export function telegramChannel(token?: string, channelId?: string, channelUsername?: string): Publisher {
  return {
    platform: "telegram",
    maxChars: 4096,
    configured: async () => Boolean(token && channelId),
    async publish(text) {
      if (!token || !channelId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID must be set");
      const msg = await new Api(token).sendMessage(channelId, text);
      const user = channelUsername?.replace(/^@/, "");
      return { externalId: String(msg.message_id), url: user ? `https://t.me/${user}/${msg.message_id}` : undefined };
    },
  };
}

/** What the bot saves about a message so it can answer it later. */
export interface TelegramReplyRef {
  chatId: number | string;
  messageId: number;
  /** Public groups have a username, which makes links to messages possible. */
  chatUsername?: string;
}

/** Answers a message in a group or a private chat with the bot, as a reply to that message. */
export function telegramReply(token?: string): Replier {
  return {
    platform: "telegram",
    maxChars: 4096,
    configured: () => Boolean(token),
    async reply(ref, text) {
      if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
      const r = ref as unknown as TelegramReplyRef;
      const msg = await new Api(token).sendMessage(r.chatId, text, {
        // If the question was deleted, the answer still goes to the chat.
        reply_parameters: { message_id: r.messageId, allow_sending_without_reply: true },
        link_preview_options: { is_disabled: true },
      });
      return {
        externalId: String(msg.message_id),
        url: r.chatUsername ? `https://t.me/${r.chatUsername}/${msg.message_id}` : undefined,
      };
    },
  };
}
