import { stopBoss } from "@mkt/core";
import { closeDb, getDb } from "@mkt/db";
import { startDiscord } from "./discord";
import { startTelegram } from "./telegram";

const db = getDb();
const stops: (() => Promise<void>)[] = [];

const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
if (telegramToken) {
  stops.push(startTelegram(db, telegramToken, process.env.TELEGRAM_OWNER_CHAT_ID || undefined));
} else {
  console.warn("[bots] TELEGRAM_BOT_TOKEN is not set, so the Telegram bot (and the review window) is off. Create a bot with @BotFather.");
}

const discordToken = process.env.DISCORD_BOT_TOKEN;
if (discordToken) {
  try {
    stops.push(await startDiscord(db, discordToken, process.env.DISCORD_OWNER_ID || undefined));
  } catch (err) {
    console.error(`[discord] could not sign in: ${(err as Error).message}. Check DISCORD_BOT_TOKEN.`);
  }
}

if (!stops.length) {
  console.warn("[bots] No bot token is set, so there's nothing to run.");
  process.exit(0);
}

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await Promise.allSettled(stops.map((stop) => stop()));
  await stopBoss();
  await closeDb();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
