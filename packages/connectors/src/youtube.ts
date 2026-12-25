import { open, stat } from "node:fs/promises";
import { PublishError, type Publisher } from "./types";

/**
 * YouTube Shorts through the YouTube Data API v3, with OAuth 2.0 from the user's own (free)
 * Google Cloud project. Uploads use the resumable protocol.
 */

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos";
const API_URL = "https://www.googleapis.com/youtube/v3";

/** youtube.upload to publish; youtube.readonly to read the channel name and video statistics. */
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];

/** Units of the 10,000 a day a Google Cloud project gets. One upload costs about 1,600. */
export const YOUTUBE_DAILY_QUOTA = 10_000;
export const YOUTUBE_UPLOAD_COST = 1_600;

/** "People & Blogs". Any category ID from videoCategories.list works. */
export const YOUTUBE_DEFAULT_CATEGORY = "22";

export const YOUTUBE_PRIVACY = ["public", "unlisted", "private"] as const;
export type YouTubePrivacy = (typeof YOUTUBE_PRIVACY)[number];

export interface YouTubeOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** What's saved (encrypted) after you connect YouTube. The refresh token doesn't expire on its own. */
export interface YouTubeToken {
  refreshToken: string;
  accessToken?: string;
  /** When the access token stops working (ISO time). */
  expiresAt?: string;
  scope?: string;
  channelId?: string;
  channelTitle?: string;
}

export interface YouTubeVideoMeta {
  title: string;
  description: string;
  tags?: string[];
  categoryId?: string;
  privacyStatus?: YouTubePrivacy;
}

export function youtubeAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: YOUTUBE_SCOPES.join(" "),
    state,
    // offline + consent: Google returns a refresh token every time you connect.
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  }).toString();
  return u.toString();
}

async function tokenRequest(body: Record<string, string>): Promise<{
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let detail = text;
    try {
      const j = JSON.parse(text) as { error?: string; error_description?: string };
      detail = [j.error, j.error_description].filter(Boolean).join(": ") || text;
    } catch {
      // not JSON
    }
    // invalid_grant: the refresh token was revoked or expired (Testing-mode projects expire them after 7 days).
    if (/invalid_grant/.test(detail)) detail += ". Connect YouTube again on the Connections page";
    throw new PublishError("youtube", res.status, detail);
  }
  return (await res.json()) as never;
}

const expiry = (seconds: number) => new Date(Date.now() + Math.max(0, seconds - 60) * 1000).toISOString();

/** Swaps the code from the sign-in redirect for tokens. */
export async function youtubeExchangeCode(code: string, cfg: YouTubeOAuthConfig): Promise<YouTubeToken> {
  const data = await tokenRequest({
    grant_type: "authorization_code",
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
  });
  if (!data.refresh_token) {
    throw new PublishError(
      "youtube",
      400,
      "Google didn't return a refresh token. Remove Echo's access at myaccount.google.com/permissions and connect again",
    );
  }
  return {
    refreshToken: data.refresh_token,
    accessToken: data.access_token,
    expiresAt: expiry(data.expires_in),
    scope: data.scope,
  };
}

/** A fresh access token from the refresh token. Google may also send a new refresh token. */
export async function youtubeRefresh(token: YouTubeToken, cfg: Omit<YouTubeOAuthConfig, "redirectUri">): Promise<YouTubeToken> {
  const data = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: token.refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
  });
  return {
    ...token,
    refreshToken: data.refresh_token ?? token.refreshToken,
    accessToken: data.access_token,
    expiresAt: expiry(data.expires_in),
    scope: data.scope ?? token.scope,
  };
}

/** True when the saved access token still has a minute or more left. */
export function youtubeTokenFresh(token: YouTubeToken | undefined, now = new Date()): boolean {
  return Boolean(token?.accessToken && token.expiresAt && new Date(token.expiresAt).getTime() > now.getTime());
}

/** The channel the token belongs to (1 quota unit). */
export async function youtubeChannel(accessToken: string): Promise<{ id: string; title: string } | undefined> {
  const u = new URL(`${API_URL}/channels`);
  u.search = new URLSearchParams({ part: "snippet", mine: "true" }).toString();
  const res = await fetch(u, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new PublishError("youtube", res.status, await res.text().catch(() => ""));
  const data = (await res.json()) as { items?: { id: string; snippet?: { title?: string } }[] };
  const item = data.items?.[0];
  return item ? { id: item.id, title: item.snippet?.title ?? "" } : undefined;
}

/** Cuts a string to at most `max` UTF-8 bytes without splitting a character. */
export function cutBytes(text: string, max: number): string {
  const enc = new TextEncoder();
  if (enc.encode(text).length <= max) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const n = enc.encode(ch).length;
    if (bytes + n > max) break;
    out += ch;
    bytes += n;
  }
  return out;
}

/** YouTube refuses titles and descriptions with angle brackets. */
const noBrackets = (s: string) => s.replace(/[<>]/g, "");

/**
 * The snippet and status sent with videos.insert. Adds #Shorts to the description (or the title,
 * when the description has no room), and keeps YouTube's limits: a title of 100 characters and a
 * description of 5,000 bytes.
 */
export function youtubeVideoResource(meta: YouTubeVideoMeta) {
  let title = noBrackets(meta.title).replace(/\s+/g, " ").trim();
  if ([...title].length > 100) title = `${[...title].slice(0, 99).join("").replace(/\s+\S*$/, "")}…`;
  let description = noBrackets(meta.description).trim();
  const hasTag = /#shorts\b/i.test(`${title} ${description}`);
  if (!hasTag) description = cutBytes(description, 5000 - 10) + (description ? "\n\n" : "") + "#Shorts";
  description = cutBytes(description, 5000);
  const tags = (meta.tags ?? []).map((t) => noBrackets(t).trim()).filter(Boolean);
  return {
    snippet: {
      title: title || "Short",
      description,
      ...(tags.length ? { tags: cutTags(tags) } : {}),
      categoryId: meta.categoryId || YOUTUBE_DEFAULT_CATEGORY,
    },
    status: {
      privacyStatus: meta.privacyStatus ?? "public",
      selfDeclaredMadeForKids: false,
    },
  };
}

/** Tags count up to 500 characters in all (YouTube counts a tag with a space as two more). */
function cutTags(tags: string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const t of tags) {
    const cost = t.length + (t.includes(" ") ? 2 : 0) + (out.length ? 1 : 0);
    if (total + cost > 500) break;
    out.push(t);
    total += cost;
  }
  return out;
}

export interface UploadDeps {
  /** Waits between attempts to resume an interrupted upload. */
  sleep?: (ms: number) => Promise<void>;
}

/** Starts a resumable upload session and returns its upload address. */
export async function youtubeStartUpload(accessToken: string, meta: YouTubeVideoMeta, size: number): Promise<string> {
  const u = new URL(UPLOAD_URL);
  u.search = new URLSearchParams({ uploadType: "resumable", part: "snippet,status" }).toString();
  const res = await fetch(u, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-length": String(size),
      "x-upload-content-type": "video/mp4",
    },
    body: JSON.stringify(youtubeVideoResource(meta)),
  });
  if (!res.ok) throw new PublishError("youtube", res.status, explain(await res.text().catch(() => "")));
  const location = res.headers.get("location");
  if (!location) throw new PublishError("youtube", 502, "the upload session had no address");
  return location;
}

/** Plain reasons for the errors people hit most. */
function explain(body: string): string {
  if (/quotaExceeded/.test(body)) return "the project's daily quota (10,000 units, about 6 uploads) is used up; it resets at midnight Pacific time";
  if (/uploadLimitExceeded/.test(body)) return "the channel reached YouTube's upload limit for now";
  if (/youtubeSignupRequired/.test(body)) return "this Google account has no YouTube channel yet; create one at youtube.com first";
  if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(body)) return "the token lacks the youtube.upload scope; connect YouTube again";
  return body;
}

async function readRange(path: string, start: number, end: number): Promise<Buffer> {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(end - start);
    let read = 0;
    while (read < buf.length) {
      const { bytesRead } = await fh.read(buf, read, buf.length - read, start + read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return buf.subarray(0, read);
  } finally {
    await fh.close();
  }
}

/**
 * Uploads an MP4 with the resumable protocol: one PUT of the whole file, and if that's cut off,
 * asks how much arrived and sends the rest (up to 4 tries). Returns the new video's ID.
 */
export async function youtubeUpload(
  accessToken: string,
  videoPath: string,
  meta: YouTubeVideoMeta,
  deps: UploadDeps = {},
): Promise<{ id: string; privacyStatus?: string; uploadStatus?: string }> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const { size } = await stat(videoPath);
  const location = await youtubeStartUpload(accessToken, meta, size);
  let offset = 0;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const chunk = await readRange(videoPath, offset, size);
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      "content-type": "video/mp4",
      "content-length": String(chunk.length),
    };
    if (offset > 0) headers["content-range"] = `bytes ${offset}-${size - 1}/${size}`;
    const res = await fetch(location, { method: "PUT", headers, body: new Uint8Array(chunk) }).catch(() => null);
    if (res && (res.status === 200 || res.status === 201)) {
      const video = (await res.json()) as { id: string; status?: { privacyStatus?: string; uploadStatus?: string } };
      return { id: video.id, privacyStatus: video.status?.privacyStatus, uploadStatus: video.status?.uploadStatus };
    }
    if (res && res.status < 500 && res.status !== 308) {
      throw new PublishError("youtube", res.status, explain(await res.text().catch(() => "")));
    }
    // Interrupted or a server error: ask how many bytes YouTube has, then resume from there.
    await sleep(1000 * 2 ** (attempt - 1));
    const probe = await fetch(location, {
      method: "PUT",
      headers: { authorization: `Bearer ${accessToken}`, "content-length": "0", "content-range": `bytes */${size}` },
    }).catch(() => null);
    if (probe && (probe.status === 200 || probe.status === 201)) {
      const video = (await probe.json()) as { id: string; status?: { privacyStatus?: string; uploadStatus?: string } };
      return { id: video.id, privacyStatus: video.status?.privacyStatus, uploadStatus: video.status?.uploadStatus };
    }
    if (probe?.status === 308) {
      const range = probe.headers.get("range")?.match(/bytes=0-(\d+)/);
      offset = range ? Number(range[1]) + 1 : 0;
    } else if (probe && probe.status === 404) {
      throw new PublishError("youtube", 503, "the upload session expired; it will start again on the next try");
    }
  }
  throw new PublishError("youtube", 503, "the upload kept getting cut off");
}

export interface YouTubeShortsOptions {
  /** A fresh access token, or undefined when YouTube isn't connected. */
  getAccessToken: () => Promise<string | undefined>;
  /** True when a refresh token is saved and the client ID and secret are set. */
  configured: () => Promise<boolean>;
  /** Turns the post's text into the title and description. */
  describe: (text: string) => { title: string; description: string; tags?: string[] };
  privacyStatus?: YouTubePrivacy;
  categoryId?: string;
  deps?: UploadDeps;
}

/** Publishes a rendered vertical video as a YouTube Short. */
export function youtubeShorts(opts: YouTubeShortsOptions): Publisher {
  return {
    platform: "youtube",
    // The description limit. The title (100) and on-screen text limits are checked by the Shorts rules.
    maxChars: 5000,
    needsVideo: true,
    configured: opts.configured,
    async publish(text, { videoPath }) {
      if (!videoPath) throw new PublishError("youtube", 400, "no rendered video to upload");
      const accessToken = await opts.getAccessToken();
      if (!accessToken) throw new PublishError("youtube", 401, "YouTube isn't connected. Open Connections in the dashboard");
      const meta = opts.describe(text);
      const video = await youtubeUpload(
        accessToken,
        videoPath,
        { ...meta, privacyStatus: opts.privacyStatus, categoryId: opts.categoryId },
        opts.deps,
      );
      return { externalId: video.id, url: `https://www.youtube.com/shorts/${video.id}` };
    },
  };
}
