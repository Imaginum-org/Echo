import {
  ApplicationIntegrationType,
  Client,
  Events,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  Partials,
  type ChatInputApplicationCommandData,
} from "discord.js";
import { getBoss, ingestMessage, notifyOwner, subscribeDiscord, unsubscribeDiscord } from "@mkt/core";
import { getSettings, type Db } from "@mkt/db";

/** The opt-in slash commands. They work in servers that added the bot and in DMs with it. */
const OPT_IN_COMMANDS: ChatInputApplicationCommandData[] = [
  {
    name: "subscribe",
    description: "Get our updates by direct message from this bot",
    contexts: [InteractionContextType.Guild, InteractionContextType.BotDM],
    integrationTypes: [ApplicationIntegrationType.GuildInstall],
  },
  {
    name: "unsubscribe",
    description: "Stop getting updates by direct message",
    contexts: [InteractionContextType.Guild, InteractionContextType.BotDM],
    integrationTypes: [ApplicationIntegrationType.GuildInstall],
  },
];

/** Adds /subscribe and /unsubscribe as global commands, leaving any other commands alone. */
async function registerOptInCommands(client: Client<true>): Promise<void> {
  const existing = await client.application.commands.fetch();
  for (const cmd of OPT_IN_COMMANDS) {
    const found = existing.find((c) => c.name === cmd.name);
    if (!found) await client.application.commands.create(cmd);
    else if (found.description !== cmd.description) await found.edit(cmd);
  }
}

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
  // /subscribe and /unsubscribe: consent to (or stop) updates by DM, recorded with the user's ID.
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() || !["subscribe", "unsubscribe"].includes(interaction.commandName)) return;
    try {
      const where = interaction.inGuild() ? `in the server "${interaction.guild?.name ?? interaction.guildId}"` : "in a DM with the bot";
      const user = interaction.user;
      let content: string;
      if (interaction.commandName === "subscribe") {
        const { brand } = await getSettings(db);
        const display = user.globalName ? `${user.globalName} (@${user.username})` : `@${user.username}`;
        const { changed } = await subscribeDiscord(db, { userId: user.id, name: display, evidence: `Discord /subscribe ${where}` });
        content = changed
          ? `You're subscribed. ${brand.name ? `${brand.name}'s` : "Our"} updates will come to you by direct message from this bot. Use /unsubscribe at any time to stop.`
          : "You're already subscribed. Use /unsubscribe at any time to stop.";
      } else {
        const res = await unsubscribeDiscord(db, user.id, `Discord /unsubscribe ${where}`);
        content = res?.changed
          ? "You're unsubscribed. You won't get updates by direct message any more."
          : "You weren't subscribed, so there's nothing to stop.";
      }
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    } catch (err) {
      console.error(`[discord] /${interaction.commandName} failed:`, (err as Error).message);
      if (!interaction.replied) await interaction.reply({ content: "Something went wrong. Please try again later.", flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  });

  client.once(Events.ClientReady, (c) => {
    console.log(`[discord] ${c.user.tag} is listening in ${c.guilds.cache.size} server(s)`);
    registerOptInCommands(c).catch((err: Error) => console.warn(`[discord] couldn't add /subscribe and /unsubscribe: ${err.message}`));
  });
  client.on(Events.Error, (err) => console.error("[discord]", err.message));

  await client.login(token);
  return async () => {
    await client.destroy();
  };
}
