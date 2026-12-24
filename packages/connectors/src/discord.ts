import { failIfNotOk, PublishError, type Publisher, type Replier } from "./types";

/** Posts to a Discord channel through a channel webhook, so no bot has to run. */
export function discordWebhook(webhookUrl?: string, guildId?: string): Publisher {
  return {
    platform: "discord",
    maxChars: 2000,
    configured: async () => Boolean(webhookUrl),
    async publish(text) {
      if (!webhookUrl) throw new Error("DISCORD_WEBHOOK_URL is not set");
      const url = new URL(webhookUrl);
      url.searchParams.set("wait", "true");
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // allowed_mentions with no parse list stops a post from pinging @everyone or roles.
        body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
      });
      await failIfNotOk("discord", res);
      const msg = (await res.json()) as { id: string; channel_id: string };
      return {
        externalId: msg.id,
        url: guildId ? `https://discord.com/channels/${guildId}/${msg.channel_id}/${msg.id}` : undefined,
      };
    },
  };
}

/** What the Discord bot saves about a message so the worker can answer it later. */
export interface DiscordReplyRef {
  channelId: string;
  messageId: string;
  /** Missing for direct messages. */
  guildId?: string;
}

/**
 * Answers a message through Discord's HTTP API with the bot's token. The bot process keeps the
 * gateway connection; the worker only needs the token to send.
 */
export function discordReply(botToken?: string): Replier {
  return {
    platform: "discord",
    maxChars: 2000,
    configured: () => Boolean(botToken),
    async reply(ref, text) {
      if (!botToken) throw new Error("DISCORD_BOT_TOKEN is not set");
      const r = ref as unknown as DiscordReplyRef;
      let res: Response;
      try {
        res = await fetch(`https://discord.com/api/v10/channels/${r.channelId}/messages`, {
          method: "POST",
          headers: { authorization: `Bot ${botToken}`, "content-type": "application/json" },
          body: JSON.stringify({
            content: text,
            message_reference: { message_id: r.messageId, fail_if_not_exists: false },
            // Pings only the person being answered, never @everyone or roles.
            allowed_mentions: { parse: [], replied_user: true },
          }),
        });
      } catch (err) {
        throw new PublishError("discord", 0, `network error: ${(err as Error).message}`);
      }
      await failIfNotOk("discord", res);
      const msg = (await res.json()) as { id: string };
      return {
        externalId: msg.id,
        url: `https://discord.com/channels/${r.guildId ?? "@me"}/${r.channelId}/${msg.id}`,
      };
    },
  };
}
