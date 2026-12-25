import { createHash } from "node:crypto";
import {
  bluesky,
  blueskyReply,
  DEFAULT_GRAPH_VERSION,
  discordReply,
  discordWebhook,
  facebookPage,
  instagram,
  linkedinProfile,
  mastodon,
  mastodonReply,
  telegramChannel,
  telegramReply,
  threads,
  youtubeShorts,
  type LinkedInToken,
  type Publisher,
  type Replier,
  type ThreadsToken,
} from "@mkt/connectors";
import { getSecret, type Db, type InboxPlatform, type Platform } from "@mkt/db";
import { publicUrl } from "./media";
import { getYouTubeAccessToken, youtubeConnected, youtubePrivacy } from "./shorts/auth";
import { describeShort } from "./shorts/script";

export const PLATFORM_LABEL: Record<Platform, string> = {
  discord: "Discord",
  telegram: "Telegram",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  instagram: "Instagram",
  threads: "Threads",
  youtube: "YouTube Shorts",
};

/** Saved Threads token, tied to the .env token it was refreshed from. */
export interface StoredThreadsToken extends ThreadsToken {
  /** Hash of the .env token this one came from; a new .env token replaces it. */
  source: string;
}

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex").slice(0, 16);

/**
 * The Threads token to use: the refreshed one saved in the database while it still belongs to the
 * token in .env, otherwise the .env token itself.
 */
export async function getThreadsToken(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<ThreadsToken | undefined> {
  const fromEnv = env.THREADS_ACCESS_TOKEN?.trim();
  if (!fromEnv) return undefined;
  const saved = await getSecret<StoredThreadsToken>(db, "threads");
  return saved && saved.source === tokenHash(fromEnv) ? saved : { accessToken: fromEnv };
}

/** Builds a publisher for each platform from .env (and the tokens saved after sign-in or refresh). */
export function getPublishers(db: Db, env: NodeJS.ProcessEnv = process.env): Record<Platform, Publisher> {
  const graphVersion = env.META_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
  return {
    discord: discordWebhook(env.DISCORD_WEBHOOK_URL, env.DISCORD_GUILD_ID),
    telegram: telegramChannel(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHANNEL_ID, env.TELEGRAM_CHANNEL_USERNAME),
    bluesky: bluesky(env.BLUESKY_HANDLE, env.BLUESKY_APP_PASSWORD, env.BLUESKY_SERVICE || undefined),
    mastodon: mastodon(
      env.MASTODON_URL,
      env.MASTODON_TOKEN,
      Number(env.MASTODON_MAX_CHARS || 500),
      env.MASTODON_VISIBILITY || "public",
    ),
    linkedin: linkedinProfile(() => getSecret<LinkedInToken>(db, "linkedin")),
    facebook: facebookPage(env.FACEBOOK_PAGE_ID, env.FACEBOOK_PAGE_TOKEN, graphVersion),
    instagram: instagram(env.INSTAGRAM_USER_ID, env.FACEBOOK_PAGE_TOKEN, publicUrl(env), graphVersion),
    threads: threads(() => getThreadsToken(db, env), env.THREADS_USER_ID || "me"),
    youtube: youtubeShorts({
      getAccessToken: () => getYouTubeAccessToken(db, env),
      configured: () => youtubeConnected(db, env),
      describe: describeShort,
      privacyStatus: youtubePrivacy(env),
      categoryId: env.YOUTUBE_CATEGORY_ID?.trim() || undefined,
    }),
  };
}

/** Builds the reply sender for each inbox platform from .env. */
export function getRepliers(env: NodeJS.ProcessEnv = process.env): Record<InboxPlatform, Replier> {
  return {
    discord: discordReply(env.DISCORD_BOT_TOKEN),
    telegram: telegramReply(env.TELEGRAM_BOT_TOKEN),
    bluesky: blueskyReply(env.BLUESKY_HANDLE, env.BLUESKY_APP_PASSWORD, env.BLUESKY_SERVICE || undefined),
    mastodon: mastodonReply(env.MASTODON_URL, env.MASTODON_TOKEN, Number(env.MASTODON_MAX_CHARS || 500)),
  };
}
