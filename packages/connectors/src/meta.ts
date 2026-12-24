import { PublishError, type ConnectorPlatform, type Publisher } from "./types";

/** Graph API version used for Facebook and Instagram. v27.0 is the newest as of 2026-12-24. */
export const DEFAULT_GRAPH_VERSION = "v27.0";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Graph error codes that mean "slow down" (rate limits) or a temporary fault on Meta's side. */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80001, 80002, 80006]);
const TRANSIENT_CODES = new Set([1, 2]);

/** Sends a Graph API request and turns Meta's error JSON into a PublishError with a useful status. */
export async function graphRequest<T>(
  platform: ConnectorPlatform,
  url: URL,
  init: { method?: string; params?: Record<string, string> } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      ...(init.params
        ? { headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(init.params) }
        : {}),
    });
  } catch (err) {
    throw new PublishError(platform, 0, `network error: ${(err as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_subcode?: number } };
  if (res.ok && !body.error) return body as T;
  const e = body.error ?? {};
  const code = e.code ?? 0;
  let status = res.status >= 400 ? res.status : 400;
  if (RATE_LIMIT_CODES.has(code)) status = 429;
  else if (TRANSIENT_CODES.has(code)) status = 503;
  const hint = code === 190 ? " (the access token is invalid or expired; make a new one)" : "";
  throw new PublishError(platform, status, `${e.message ?? res.statusText} [code ${code}]${hint}`);
}

const graph = (version: string, path: string, query: Record<string, string> = {}) => {
  const u = new URL(`https://graph.facebook.com/${version}/${path}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u;
};

/**
 * Posts to a Facebook Page you manage, with a Page access token that has pages_manage_posts and
 * pages_read_engagement. A Page token made from a long-lived user token doesn't expire.
 */
export function facebookPage(pageId?: string, pageToken?: string, version = DEFAULT_GRAPH_VERSION): Publisher {
  return {
    platform: "facebook",
    // Facebook allows far more, but long posts do badly; this keeps drafts readable.
    maxChars: 2000,
    configured: async () => Boolean(pageId && pageToken),
    async publish(text) {
      if (!pageId || !pageToken) throw new Error("FACEBOOK_PAGE_ID and FACEBOOK_PAGE_TOKEN must be set");
      const { id } = await graphRequest<{ id: string }>("facebook", graph(version, `${pageId}/feed`), {
        method: "POST",
        params: { message: text, access_token: pageToken },
      });
      return { externalId: id, url: `https://www.facebook.com/${id}` };
    },
  };
}

/**
 * Publishes an image post to an Instagram professional account linked to your Facebook Page
 * (Instagram API with Facebook Login: instagram_basic and instagram_content_publish on the Page token).
 * Instagram only takes JPEG images that its servers can download from a public address.
 */
export function instagram(
  igUserId?: string,
  pageToken?: string,
  mediaPublicUrl?: string,
  version = DEFAULT_GRAPH_VERSION,
  wait: (ms: number) => Promise<void> = sleep,
): Publisher {
  return {
    platform: "instagram",
    maxChars: 2200,
    needsImage: true,
    configured: async () => Boolean(igUserId && pageToken && mediaPublicUrl),
    async publish(text, { imageUrl }) {
      if (!igUserId || !pageToken) throw new Error("INSTAGRAM_USER_ID and FACEBOOK_PAGE_TOKEN must be set");
      if (!imageUrl) throw new Error("Instagram posts need an image at a public address. Set MEDIA_PUBLIC_URL.");
      const { id: container } = await graphRequest<{ id: string }>("instagram", graph(version, `${igUserId}/media`), {
        method: "POST",
        params: { image_url: imageUrl, caption: text, access_token: pageToken },
      });
      // A single image is usually ready within seconds. This waits up to about two minutes, which
      // stays inside the publish job's time limit; a slower container fails and the job retries.
      for (const delay of [2000, 5000, 10_000, 30_000, 60_000]) {
        const { status_code } = await graphRequest<{ status_code?: string }>(
          "instagram",
          graph(version, container, { fields: "status_code", access_token: pageToken }),
        );
        if (status_code === "FINISHED") break;
        if (status_code === "ERROR" || status_code === "EXPIRED") {
          throw new PublishError("instagram", 422, `the image container ended with status ${status_code}; is the image a reachable JPEG?`);
        }
        await wait(delay);
      }
      const { id } = await graphRequest<{ id: string }>("instagram", graph(version, `${igUserId}/media_publish`), {
        method: "POST",
        params: { creation_id: container, access_token: pageToken },
      });
      const { permalink } = await graphRequest<{ permalink?: string }>(
        "instagram",
        graph(version, id, { fields: "permalink", access_token: pageToken }),
      ).catch(() => ({ permalink: undefined }));
      return { externalId: id, url: permalink };
    },
  };
}

export interface ThreadsToken {
  accessToken: string;
  /** When the token stops working; unknown for a token pasted into .env. */
  expiresAt?: string;
  refreshedAt?: string;
}

const threadsUrl = (path: string, query: Record<string, string> = {}) => {
  const u = new URL(`https://graph.threads.net/v1.0/${path}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u;
};

/** Text posts on Threads, with a long-lived token that has threads_basic and threads_content_publish. */
export function threads(
  getToken: () => Promise<ThreadsToken | undefined>,
  userId = "me",
  wait: (ms: number) => Promise<void> = sleep,
): Publisher {
  return {
    platform: "threads",
    // Threads counts emoji by their UTF-8 bytes, so drafts keep a margin under 500.
    maxChars: 480,
    configured: async () => {
      const t = await getToken();
      return Boolean(t && (!t.expiresAt || new Date(t.expiresAt) > new Date()));
    },
    async publish(text) {
      const token = await getToken();
      if (!token) throw new Error("Threads isn't connected. Set THREADS_ACCESS_TOKEN in .env.");
      const access_token = token.accessToken;
      const { id: container } = await graphRequest<{ id: string }>("threads", threadsUrl(`${userId}/threads`), {
        method: "POST",
        params: { media_type: "TEXT", text, access_token },
      });
      // Threads asks for a short wait so the container can finish processing.
      for (const delay of [1000, 3000, 5000, 10_000, 15_000]) {
        await wait(delay);
        const { status } = await graphRequest<{ status?: string }>(
          "threads",
          threadsUrl(container, { fields: "status", access_token }),
        ).catch(() => ({ status: undefined }));
        if (!status || status === "FINISHED") break;
        if (status === "ERROR" || status === "EXPIRED") {
          throw new PublishError("threads", 422, `the post container ended with status ${status}`);
        }
      }
      const { id } = await graphRequest<{ id: string }>("threads", threadsUrl(`${userId}/threads_publish`), {
        method: "POST",
        params: { creation_id: container, access_token },
      });
      const { permalink } = await graphRequest<{ permalink?: string }>(
        "threads",
        threadsUrl(id, { fields: "permalink", access_token }),
      ).catch(() => ({ permalink: undefined }));
      return { externalId: id, url: permalink };
    },
  };
}

/**
 * Swaps a long-lived Threads token for a new one that lasts another 60 days. Threads allows this
 * once the token is at least 24 hours old and still valid.
 */
export async function refreshThreadsToken(accessToken: string): Promise<ThreadsToken> {
  const u = new URL("https://graph.threads.net/refresh_access_token");
  u.searchParams.set("grant_type", "th_refresh_token");
  u.searchParams.set("access_token", accessToken);
  const data = await graphRequest<{ access_token: string; expires_in: number }>("threads", u);
  const now = Date.now();
  return {
    accessToken: data.access_token,
    expiresAt: new Date(now + data.expires_in * 1000).toISOString(),
    refreshedAt: new Date(now).toISOString(),
  };
}
