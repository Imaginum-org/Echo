import {
  YOUTUBE_PRIVACY,
  youtubeRefresh,
  youtubeTokenFresh,
  type YouTubeOAuthConfig,
  type YouTubePrivacy,
  type YouTubeToken,
} from "@mkt/connectors";
import { getSecret, setSecret, type Db } from "@mkt/db";

/** The secret name the YouTube token is saved under (encrypted with APP_SECRET). */
export const YOUTUBE_SECRET = "youtube";

export const youtubeRedirectUri = (env: NodeJS.ProcessEnv = process.env) =>
  env.YOUTUBE_REDIRECT_URI?.trim() || "http://localhost:3000/api/youtube/callback";

/** Client ID, secret and redirect address from .env, or undefined when they aren't set. */
export function youtubeConfig(env: NodeJS.ProcessEnv = process.env): YouTubeOAuthConfig | undefined {
  const clientId = env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = env.YOUTUBE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  return { clientId, clientSecret, redirectUri: youtubeRedirectUri(env) };
}

/** public (default), unlisted or private, from YOUTUBE_PRIVACY. */
export function youtubePrivacy(env: NodeJS.ProcessEnv = process.env): YouTubePrivacy {
  const v = env.YOUTUBE_PRIVACY?.trim().toLowerCase();
  return (YOUTUBE_PRIVACY as readonly string[]).includes(v ?? "") ? (v as YouTubePrivacy) : "public";
}

export async function getYouTubeToken(db: Db): Promise<YouTubeToken | undefined> {
  return getSecret<YouTubeToken>(db, YOUTUBE_SECRET);
}

export async function saveYouTubeToken(db: Db, token: YouTubeToken): Promise<void> {
  await setSecret(db, YOUTUBE_SECRET, token);
}

/** True when YouTube is connected: a saved refresh token and the client ID and secret in .env. */
export async function youtubeConnected(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!youtubeConfig(env)) return false;
  const token = await getYouTubeToken(db).catch(() => undefined);
  return Boolean(token?.refreshToken);
}

let refreshing: Promise<string | undefined> | undefined;

/**
 * A working access token for the YouTube Data API, refreshed and saved when it has less than a
 * minute left. Undefined when YouTube isn't connected. Scopes: youtube.upload and youtube.readonly,
 * so it also works for reading channel and video statistics.
 */
export async function getYouTubeAccessToken(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const cfg = youtubeConfig(env);
  if (!cfg) return undefined;
  const token = await getYouTubeToken(db);
  if (!token?.refreshToken) return undefined;
  if (youtubeTokenFresh(token)) return token.accessToken;
  // Several callers at once share one refresh.
  refreshing ??= (async () => {
    try {
      const fresh = await youtubeRefresh(token, cfg);
      await saveYouTubeToken(db, fresh);
      return fresh.accessToken;
    } finally {
      refreshing = undefined;
    }
  })();
  return refreshing;
}
