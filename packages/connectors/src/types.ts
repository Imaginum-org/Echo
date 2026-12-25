export type ConnectorPlatform =
  | "discord"
  | "telegram"
  | "bluesky"
  | "mastodon"
  | "linkedin"
  | "facebook"
  | "instagram"
  | "threads"
  | "youtube";

export interface PublishResult {
  externalId?: string;
  url?: string;
}

export interface PublishOptions {
  idempotencyKey: string;
  /** A public HTTPS address of a JPEG image. Instagram needs one; the others ignore it. */
  imageUrl?: string;
  /** Path of a rendered MP4 on this computer. YouTube Shorts needs one; the others ignore it. */
  videoPath?: string;
}

export interface Publisher {
  platform: ConnectorPlatform;
  /** Longest post the platform accepts, in characters (graphemes on Bluesky). */
  maxChars: number;
  /** True when every post must carry an image (Instagram). */
  needsImage?: boolean;
  /** True when every post is a rendered video (YouTube Shorts). */
  needsVideo?: boolean;
  configured(): Promise<boolean>;
  publish(text: string, opts: PublishOptions): Promise<PublishResult>;
}

/** Sends a reply to a message that reached the inbox. `ref` is what the platform's reader saved. */
export interface Replier {
  platform: ConnectorPlatform;
  maxChars: number;
  configured(): boolean;
  reply(ref: Record<string, unknown>, text: string, opts: { idempotencyKey: string }): Promise<PublishResult>;
}

/** A mention or reply read from a platform's notifications. */
export interface FetchedMention {
  kind: "mention" | "reply" | "dm";
  externalId: string;
  authorId: string;
  authorName: string;
  text: string;
  url?: string;
  replyRef: Record<string, unknown>;
  receivedAt: Date;
}

export class PublishError extends Error {
  constructor(
    readonly platform: ConnectorPlatform,
    readonly status: number,
    detail: string,
  ) {
    super(`${platform} returned ${status}: ${detail.slice(0, 400)}`);
    this.name = "PublishError";
  }

  /** 4xx errors other than 408 and 429 won't succeed on retry. */
  get retryable(): boolean {
    return this.status >= 500 || this.status === 408 || this.status === 429 || this.status === 0;
  }
}

export async function failIfNotOk(platform: ConnectorPlatform, res: Response): Promise<void> {
  if (!res.ok) throw new PublishError(platform, res.status, await res.text().catch(() => ""));
}

/** Plain text from the small HTML subset Mastodon uses for statuses. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}
