import { failIfNotOk, htmlToText, PublishError, type FetchedMention, type Publisher, type Replier } from "./types";

async function postStatus(
  instanceUrl: string,
  accessToken: string,
  body: Record<string, unknown>,
  idempotencyKey: string,
): Promise<{ id: string; url: string | null }> {
  let res: Response;
  try {
    res = await fetch(new URL("/api/v1/statuses", instanceUrl), {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey, // a retried request won't post twice
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new PublishError("mastodon", 0, `network error: ${(err as Error).message}`);
  }
  await failIfNotOk("mastodon", res);
  return (await res.json()) as { id: string; url: string | null };
}

/** Posts a status with an access token that has the write:statuses scope. */
export function mastodon(instanceUrl?: string, accessToken?: string, maxChars = 500, visibility = "public"): Publisher {
  return {
    platform: "mastodon",
    maxChars,
    configured: async () => Boolean(instanceUrl && accessToken),
    async publish(text, { idempotencyKey }) {
      if (!instanceUrl || !accessToken) throw new Error("MASTODON_URL and MASTODON_TOKEN must be set");
      const status = await postStatus(instanceUrl, accessToken, { status: text, visibility }, idempotencyKey);
      return { externalId: status.id, url: status.url ?? undefined };
    },
  };
}

export interface MastodonReplyRef {
  statusId: string;
  /** The account to address, like "alice" or "alice@other.social". */
  acct: string;
  /** A reply is never more public than the message it answers. */
  visibility: "public" | "unlisted" | "private" | "direct";
}

/** Replies to a status. Mastodon replies start with the @mention of the person answered. */
export function mastodonReply(instanceUrl?: string, accessToken?: string, maxChars = 500): Replier {
  return {
    platform: "mastodon",
    // Leaves room for the @mention added in front.
    maxChars: Math.max(100, maxChars - 60),
    configured: () => Boolean(instanceUrl && accessToken),
    async reply(ref, text, { idempotencyKey }) {
      if (!instanceUrl || !accessToken) throw new Error("MASTODON_URL and MASTODON_TOKEN must be set");
      const r = ref as unknown as MastodonReplyRef;
      const mention = `@${r.acct}`;
      const status = await postStatus(
        instanceUrl,
        accessToken,
        {
          status: text.includes(mention) ? text : `${mention} ${text}`,
          in_reply_to_id: r.statusId,
          visibility: r.visibility,
        },
        idempotencyKey,
      );
      return { externalId: status.id, url: status.url ?? undefined };
    },
  };
}

interface MastodonNotification {
  id: string;
  type: string;
  created_at: string;
  account: { id: string; acct: string; display_name: string };
  status?: {
    id: string;
    content: string;
    url: string | null;
    visibility: MastodonReplyRef["visibility"];
    in_reply_to_id: string | null;
  };
}

/**
 * Reads mentions (which include replies and direct messages) newer than `sinceId`. Needs a token
 * with the read:notifications scope. Returns the items and the newest notification ID to pass next time.
 */
export async function fetchMastodonMentions(
  cfg: { instanceUrl: string; accessToken: string },
  sinceId?: string,
): Promise<{ items: FetchedMention[]; newestId?: string }> {
  const url = new URL("/api/v1/notifications", cfg.instanceUrl);
  url.searchParams.append("types[]", "mention");
  url.searchParams.set("limit", "40");
  if (sinceId) url.searchParams.set("since_id", sinceId);
  let res: Response;
  try {
    res = await fetch(url, { headers: { authorization: `Bearer ${cfg.accessToken}` } });
  } catch (err) {
    throw new PublishError("mastodon", 0, `network error: ${(err as Error).message}`);
  }
  await failIfNotOk("mastodon", res);
  const list = (await res.json()) as MastodonNotification[];
  const items: FetchedMention[] = [];
  for (const n of list) {
    if (n.type !== "mention" || !n.status) continue;
    // Strip the leading @mentions so the question reads naturally.
    const text = htmlToText(n.status.content).replace(/^(@[\w.@-]+\s+)+/, "").trim();
    items.push({
      kind: n.status.visibility === "direct" ? "dm" : n.status.in_reply_to_id ? "reply" : "mention",
      externalId: n.status.id,
      authorId: n.account.id,
      authorName: n.account.display_name ? `${n.account.display_name} (@${n.account.acct})` : `@${n.account.acct}`,
      text,
      url: n.status.url ?? undefined,
      replyRef: { statusId: n.status.id, acct: n.account.acct, visibility: n.status.visibility } satisfies MastodonReplyRef,
      receivedAt: new Date(n.created_at),
    });
  }
  // Notification IDs sort as numbers; the API returns the newest first.
  return { items, newestId: list[0]?.id ?? sinceId };
}
