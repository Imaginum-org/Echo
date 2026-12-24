import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { getBoss, ingestMessage, notifyOwner } from "@mkt/core";
import type { Db } from "@mkt/db";

/**
 * The Discord community bot. It answers DMs and messages that @mention it, in servers that added it.
 * It needs no privileged intents: Discord sends the text of messages that mention the bot and of DMs.
 * Replies are sent later by the worker, after the review window.
 */
export async function startDiscord(db: Db, token: string, ownerId?: string): Promise<() => Promise<void>> {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel], // DM channels arrive as partials
  });

  client.on(Events.MessageCreate, async (message) => {
    try {
      const me = client.user;
      if (!me || message.author.bot || message.system) return;
      if (ownerId && message.author.id === ownerId) return; // your own messages aren't questions
      const isDm = !message.inGuild();
      if (!isDm && !message.mentions.users.has(me.id)) return;
      const text = message.content.replace(new RegExp(`<@!?${me.id}>`, "g"), " ").replace(/\s+/g, " ").trim();
      if (!text) return;
      const channelName = !isDm && "name" in message.channel ? `#${message.channel.name}` : "";
      const display = message.member?.displayName ?? message.author.globalName;
      await ingestMessage(db, await getBoss("client"), {
        platform: "discord",
        kind: isDm ? "dm" : "question",
        externalId: message.id,
        authorId: message.author.id,
        authorName: display ? `${display} (@${message.author.username})` : `@${message.author.username}`,
        place: isDm ? "Direct message" : `${message.guild?.name ?? "Server"} ${channelName}`.trim(),
        text,
        url: message.url,
        replyRef: { channelId: message.channelId, messageId: message.id, ...(message.guildId ? { guildId: message.guildId } : {}) },
        receivedAt: message.createdAt,
      });
    } catch (err) {
      console.error("[discord] could not save a message:", (err as Error).message);
    }
  });

  client.on(Events.GuildCreate, (guild) => {
    void notifyOwner(`The Discord bot was added to the server "${guild.name}". It answers there only when someone @mentions it.`);
  });
  client.on(Events.GuildDelete, (guild) => {
    void notifyOwner(`The Discord bot was removed from the server "${guild.name ?? guild.id}".`);
  });
  client.once(Events.ClientReady, (c) => console.log(`[discord] ${c.user.tag} is listening in ${c.guilds.cache.size} server(s)`));
  client.on(Events.Error, (err) => console.error("[discord]", err.message));

  await client.login(token);
  return async () => {
    await client.destroy();
  };
}
