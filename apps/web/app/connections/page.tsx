import { getPublishers, getThreadsToken } from "@mkt/core";
import { PLATFORMS, type Platform } from "@mkt/db";
import { testPostAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { AlertIcon, CheckIcon } from "../icons";
import { CardHead, PageHeader, PlatformBadge } from "../ui";
import { db, load } from "@/lib/server";
import { YOUTUBE_HOW, YouTubeConnect } from "@/lib/youtube";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections" };

const HOW: Record<Platform, string> = {
  discord: "Server settings → Integrations → Webhooks → New webhook. Put its URL in DISCORD_WEBHOOK_URL.",
  telegram: "Make your bot an admin of your channel. Set TELEGRAM_CHANNEL_ID (like @yourchannel or -100…).",
  bluesky: "Settings → Privacy and security → App passwords. Set BLUESKY_HANDLE and BLUESKY_APP_PASSWORD.",
  mastodon:
    "Preferences → Development → New application with write:statuses and read:notifications. Set MASTODON_URL and MASTODON_TOKEN.",
  linkedin:
    "Create an app at developer.linkedin.com with Sign In with LinkedIn (OpenID Connect) and Share on LinkedIn, set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET, then connect below.",
  facebook:
    "Create a Meta app, then run corepack pnpm meta:token to get a Page token that doesn't expire. Set FACEBOOK_PAGE_ID and FACEBOOK_PAGE_TOKEN.",
  instagram:
    "A professional Instagram account linked to your Facebook Page. Set INSTAGRAM_USER_ID (meta:token prints it) and MEDIA_PUBLIC_URL, since Instagram fetches each image card from a public address.",
  threads:
    "Add the Threads use case to your Meta app with threads_basic and threads_content_publish, make a token for your account, and set THREADS_ACCESS_TOKEN. The worker refreshes it every week.",
  youtube: YOUTUBE_HOW,
};

function Status({ ok, yes = "Connected", no = "Not set up" }: { ok: boolean; yes?: string; no?: string }) {
  return <span className={`pill ${ok ? "s-on" : "s-off"}`}>{ok ? yes : no}</span>;
}

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(async () => {
    const pubs = getPublishers(db());
    const list = await Promise.all(
      PLATFORMS.map(async (p) => ({ platform: p, ok: await pubs[p].configured(), max: pubs[p].maxChars, needsImage: Boolean(pubs[p].needsImage) })),
    );
    return { list, threads: await getThreadsToken(db()) };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const env = process.env;
  const reviewReady = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_OWNER_CHAT_ID);
  const threadsExpiry = res.data.threads?.expiresAt ? new Date(res.data.threads.expiresAt) : undefined;
  const connectedCount = res.data.list.filter((x) => x.ok).length;
  return (
    <>
      <PageHeader
        title="Connections"
        description={`${connectedCount} of ${res.data.list.length} platforms connected. Credentials stay on this computer. Add or change them in Settings.`}
      />
      <Flash saved={saved} error={error} />
      <div className={`alert ${reviewReady ? "alert-ok" : "alert-info"}`}>
        {reviewReady ? <CheckIcon /> : <AlertIcon />}
        <div>
          <strong>Telegram review: {reviewReady ? "ready" : "not set up yet"}</strong>
          <p>
            {reviewReady
              ? "Drafts and suggested replies are sent to your Telegram chat with Approve, Edit and Reject buttons."
              : "Set TELEGRAM_BOT_TOKEN, start the bot, send it /start, then set TELEGRAM_OWNER_CHAT_ID to the number it replies with."}
          </p>
        </div>
      </div>

      <section className="panel">
        <CardHead title="Replies and community bots" code="RX">
          Where Echo listens for people who write to you.
        </CardHead>
        <div className="list">
          <div>
            <strong>Telegram bot</strong>
            <Status ok={Boolean(env.TELEGRAM_BOT_TOKEN)} yes="On" no="Off" />
            <span className="muted">Answers DMs, and questions in groups that added it when someone mentions it, replies to it or uses /ask.</span>
          </div>
          <div>
            <strong>Discord bot</strong>
            <Status ok={Boolean(env.DISCORD_BOT_TOKEN)} yes="On" no="Off" />
            <span className="muted">
              Answers DMs and @mentions in servers that added it. Create an application at discord.com/developers, add a bot, turn off
              Public Bot, and set DISCORD_BOT_TOKEN. Invite it with the bot scope and the View Channels, Send Messages and Read Message
              History permissions.
            </span>
          </div>
          <div>
            <strong>Bluesky mentions</strong>
            <Status ok={Boolean(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD)} yes="Every 2 min" no="Off" />
            <span className="muted">Uses the same app password as publishing.</span>
          </div>
          <div>
            <strong>Mastodon mentions</strong>
            <Status ok={Boolean(env.MASTODON_URL && env.MASTODON_TOKEN)} yes="Every 2 min" no="Off" />
            <span className="muted">Needs the read:notifications scope on the token.</span>
          </div>
        </div>
      </section>

      <h2>Publishing</h2>
      <div className="conn-grid">
        {res.data.list.map(({ platform, ok, max, needsImage }, i) => (
          <div key={platform} className="panel conn">
            <div className="top">
              <span className="port-no" aria-hidden="true">
                P{String(i + 1).padStart(2, "0")}
              </span>
              <PlatformBadge platform={platform} />
              <Status ok={ok} />
            </div>
            <span className="muted small">
              {platform === "youtube" ? "Vertical video, 10 to 30 seconds · title up to 100 characters" : `Up to ${max} characters`}
              {needsImage ? " · posts with an image card" : ""}
              {platform === "threads" && threadsExpiry ? ` · token valid until ${threadsExpiry.toDateString()}` : ""}
            </span>
            {!ok && <span className="how">{HOW[platform]}</span>}
            {ok && (
              <details>
                <summary>How it&apos;s connected</summary>
                <p className="how" style={{ margin: "8px 0 0" }}>
                  {HOW[platform]}
                </p>
              </details>
            )}
            {platform === "linkedin" && env.LINKEDIN_CLIENT_ID && (
              <div>
                <a className="btn" href="/api/linkedin/start">
                  {ok ? "Reconnect LinkedIn" : "Connect LinkedIn"}
                </a>
              </div>
            )}
            {platform === "youtube" && <YouTubeConnect connected={ok} />}
            {ok && needsImage && <span className="muted small">Test it by adding an Instagram time: Echo makes the image card and publishes it.</span>}
            {ok && !needsImage && platform !== "youtube" && (
              <details>
                <summary>Send a test post (it goes out publicly)</summary>
                <form action={testPostAction} className="row" style={{ marginTop: 10 }}>
                  <input type="hidden" name="platform" value={platform} />
                  <input name="text" aria-label="Test post text" placeholder="Hello from Echo" style={{ flex: "1 1 200px" }} />
                  <button>Post</button>
                </form>
              </details>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
