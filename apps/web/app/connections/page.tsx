import { getPublishers, getThreadsToken, PLATFORM_LABEL } from "@mkt/core";
import { PLATFORMS, type Platform } from "@mkt/db";
import { testPostAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";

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
};

function Status({ ok, yes = "Connected", no = "Not set up" }: { ok: boolean; yes?: string; no?: string }) {
  return <span className={`pill ${ok ? "s-published" : "s-skipped"}`}>{ok ? yes : no}</span>;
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
  return (
    <>
      <h1>Connections</h1>
      <p className="lead">Credentials live in .env on this machine. Restart the worker and the bots after changing them.</p>
      <Flash saved={saved} error={error} />
      <div className="panel" style={{ margin: "16px 0" }}>
        <strong>Telegram review window: </strong>
        {reviewReady ? "ready. Drafts and suggested replies are sent to your Telegram chat." : "not set up. Set TELEGRAM_BOT_TOKEN, run the bot, send it /start, then set TELEGRAM_OWNER_CHAT_ID."}
      </div>

      <h2>Replies and community bots</h2>
      <div className="panel stack">
        <div className="row">
          <strong>Telegram bot</strong>
          <Status ok={Boolean(env.TELEGRAM_BOT_TOKEN)} yes="On" no="Off" />
          <span className="muted">Answers DMs, and questions in groups that added it when someone mentions it, replies to it or uses /ask.</span>
        </div>
        <div className="row">
          <strong>Discord bot</strong>
          <Status ok={Boolean(env.DISCORD_BOT_TOKEN)} yes="On" no="Off" />
          <span className="muted">
            Answers DMs and @mentions in servers that added it. Create an application at discord.com/developers, add a bot,
            turn off Public Bot, and set DISCORD_BOT_TOKEN. Invite it with the bot scope and the View Channels, Send
            Messages and Read Message History permissions.
          </span>
        </div>
        <div className="row">
          <strong>Bluesky mentions</strong>
          <Status ok={Boolean(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD)} yes="Checked every 2 minutes" no="Off" />
        </div>
        <div className="row">
          <strong>Mastodon mentions</strong>
          <Status ok={Boolean(env.MASTODON_URL && env.MASTODON_TOKEN)} yes="Checked every 2 minutes" no="Off" />
          <span className="muted">Needs the read:notifications scope on the token.</span>
        </div>
      </div>

      <h2>Publishing</h2>
      <div className="stack">
        {res.data.list.map(({ platform, ok, max, needsImage }) => (
          <div key={platform} className="panel stack">
            <div className="row">
              <strong>{PLATFORM_LABEL[platform]}</strong>
              <Status ok={ok} />
              <span className="muted">Limit {max} characters</span>
              {platform === "threads" && threadsExpiry && <span className="muted">Token valid until {threadsExpiry.toDateString()}</span>}
            </div>
            <span className="muted">{HOW[platform]}</span>
            {platform === "linkedin" && env.LINKEDIN_CLIENT_ID && (
              <div>
                <a href="/api/linkedin/start">{ok ? "Reconnect LinkedIn" : "Connect LinkedIn"}</a>
              </div>
            )}
            {ok && needsImage && <span className="muted">Test it by adding an Instagram slot: the worker makes the image card and publishes it.</span>}
            {ok && !needsImage && (
              <details>
                <summary>Send a test post now (it goes out publicly)</summary>
                <form action={testPostAction} className="row" style={{ marginTop: 8 }}>
                  <input type="hidden" name="platform" value={platform} />
                  <input name="text" aria-label="Test post text" placeholder="Hello from Echo" style={{ flex: "1 1 260px" }} />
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
