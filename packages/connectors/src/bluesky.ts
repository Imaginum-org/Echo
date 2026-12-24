import { AtpAgent, RichText } from "@atproto/api";
import type { FetchedMention, Publisher, Replier } from "./types";

/**
 * Bluesky limits sign-ins (createSession) to 300 a day per account, so one signed-in agent is kept
 * per handle and reused; the library refreshes its session token by itself.
 */
const agents = new Map<string, Promise<AtpAgent>>();

function agentFor(handle: string, appPassword: string, service: string): Promise<AtpAgent> {
  const key = `${service}|${handle}`;
  let p = agents.get(key);
  if (!p) {
    p = (async () => {
      const agent = new AtpAgent({ service });
      await agent.login({ identifier: handle, password: appPassword });
      return agent;
    })();
    p.catch(() => agents.delete(key)); // a failed sign-in is retried next time
    agents.set(key, p);
  }
  return p;
}

/** Forgets the saved sessions (tests, and after changing the app password). */
export function resetBlueskySessions(): void {
  agents.clear();
}

async function postText(agent: AtpAgent, text: string, reply?: BlueskyReplyRef) {
  const rt = new RichText({ text });
  await rt.detectFacets(agent); // turns links, mentions and hashtags into clickable facets
  return agent.post({
    text: rt.text,
    facets: rt.facets,
    createdAt: new Date().toISOString(),
    ...(reply ? { reply: { root: reply.root, parent: reply.parent } } : {}),
  });
}

const postUrl = (handle: string, uri: string) => `https://bsky.app/profile/${handle}/post/${uri.split("/").pop()}`;

/**
 * Posts to Bluesky. This signs in with an app password, which Bluesky has deprecated in favour of
 * OAuth; an OAuth client needs the app to have a public HTTPS address, which comes with the server move.
 */
export function bluesky(handle?: string, appPassword?: string, service = "https://bsky.social"): Publisher {
  return {
    platform: "bluesky",
    maxChars: 300,
    configured: async () => Boolean(handle && appPassword),
    async publish(text) {
      if (!handle || !appPassword) throw new Error("BLUESKY_HANDLE and BLUESKY_APP_PASSWORD must be set");
      const res = await postText(await agentFor(handle, appPassword, service), text);
      return { externalId: res.uri, url: postUrl(handle, res.uri) };
    },
  };
}

interface StrongRef {
  uri: string;
  cid: string;
}

export interface BlueskyReplyRef {
  root: StrongRef;
  parent: StrongRef;
}

/** Replies in the thread of a mention or reply. */
export function blueskyReply(handle?: string, appPassword?: string, service = "https://bsky.social"): Replier {
  return {
    platform: "bluesky",
    maxChars: 300,
    configured: () => Boolean(handle && appPassword),
    async reply(ref, text) {
      if (!handle || !appPassword) throw new Error("BLUESKY_HANDLE and BLUESKY_APP_PASSWORD must be set");
      const res = await postText(await agentFor(handle, appPassword, service), text, ref as unknown as BlueskyReplyRef);
      return { externalId: res.uri, url: postUrl(handle, res.uri) };
    },
  };
}

const KIND: Record<string, FetchedMention["kind"]> = { mention: "mention", reply: "reply", quote: "mention" };

/**
 * Reads mentions, replies and quotes from your notifications that arrived after `since`. It doesn't
 * mark them as read, so your Bluesky app still shows them as new.
 */
export async function fetchBlueskyMentions(
  cfg: { handle: string; appPassword: string; service?: string },
  since: Date,
): Promise<FetchedMention[]> {
  const agent = await agentFor(cfg.handle, cfg.appPassword, cfg.service ?? "https://bsky.social");
  const me = agent.session?.did;
  const { data } = await agent.listNotifications({ limit: 50, reasons: ["mention", "reply", "quote"] });
  const out: FetchedMention[] = [];
  for (const n of data.notifications) {
    const kind = KIND[n.reason];
    const receivedAt = new Date(n.indexedAt);
    if (!kind || receivedAt <= since || n.author.did === me) continue;
    const record = n.record as { text?: string; reply?: BlueskyReplyRef };
    const parent = { uri: n.uri, cid: n.cid };
    out.push({
      kind,
      externalId: n.uri,
      authorId: n.author.did,
      authorName: n.author.displayName ? `${n.author.displayName} (@${n.author.handle})` : `@${n.author.handle}`,
      text: record.text ?? "",
      url: postUrl(n.author.handle, n.uri),
      replyRef: { root: record.reply?.root ?? parent, parent } satisfies BlueskyReplyRef,
      receivedAt,
    });
  }
  return out;
}
