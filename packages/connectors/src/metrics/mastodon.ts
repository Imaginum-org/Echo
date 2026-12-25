import { PublishError } from "../types";
import { emptyCounts, num, readEach, type MetricsReader } from "./types";

interface MastodonStatus {
  id: string;
  favourites_count?: number;
  reblogs_count?: number;
  replies_count?: number;
  quotes_count?: number;
}

async function get(url: URL, token?: string): Promise<Response> {
  try {
    return await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  } catch (err) {
    throw new PublishError("mastodon", 0, `network error: ${(err as Error).message}`);
  }
}

/**
 * Favourites, boosts and replies for your Mastodon statuses (GET /api/v1/statuses/:id). Public and
 * unlisted statuses are read without the token, so the token's existing scopes are enough. A
 * private status needs the read:statuses scope.
 */
export function mastodonMetrics(instanceUrl?: string, accessToken?: string): MetricsReader {
  return {
    platform: "mastodon",
    configured: async () => Boolean(instanceUrl),
    async read(targets) {
      if (!instanceUrl) throw new Error("MASTODON_URL must be set");
      return readEach("mastodon", targets, async (t) => {
        const url = new URL(`/api/v1/statuses/${encodeURIComponent(t.externalId)}`, instanceUrl);
        let res = await get(url);
        // Private statuses, and servers that close their API to visitors, need the token.
        if ((res.status === 401 || res.status === 404) && accessToken) res = await get(url, accessToken);
        if (res.status === 404) return null; // deleted
        if (res.status === 403) {
          throw new PublishError(
            "mastodon",
            403,
            `${await res.text().catch(() => "")} (to read private statuses, give the token the read:statuses scope)`,
          );
        }
        if (!res.ok) throw new PublishError("mastodon", res.status, await res.text().catch(() => ""));
        const s = (await res.json()) as MastodonStatus;
        return {
          ...emptyCounts(),
          likes: num(s.favourites_count) ?? 0,
          reposts: num(s.reblogs_count) ?? 0,
          replies: num(s.replies_count) ?? 0,
          quotes: num(s.quotes_count),
        };
      });
    },
  };
}
