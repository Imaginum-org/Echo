import { formatWhen, getPublishers } from "@mkt/core";
import { getSettings, listPosts, listSources, PLATFORMS, type Post } from "@mkt/db";
import { DateTime } from "luxon";
import Link from "next/link";
import { approveAction, editAction, planNowAction, regenerateAction, rejectAction } from "./actions";
import { ErrorBox } from "./error-box";
import { Flash } from "./flash";
import { BoltIcon, CalendarIcon, CheckIcon, ExternalIcon } from "./icons";
import { EmptyState, PageHeader, PlatformBadge } from "./ui";
import { aiReachable, db, load } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<Post["status"], string> = {
  drafting: "Drafting",
  pending_review: "In review window",
  needs_attention: "Needs you",
  approved: "Approved",
  rejected: "Rejected",
  publishing: "Publishing",
  published: "Published",
  failed: "Failed",
  skipped: "Skipped",
};

const AUTOPILOT_LABEL = {
  manual: "Manual approval: nothing publishes until you approve it.",
  review_window: "Review window: drafts publish at their time unless you reject them.",
  full_auto: "Full auto: drafts that pass the brand check publish without review.",
};

const OPEN_STATUSES: Post["status"][] = ["drafting", "pending_review", "needs_attention", "approved"];

function PostCard({ post, tz }: { post: Post; tz: string }) {
  const open = ["pending_review", "needs_attention", "approved"].includes(post.status);
  const hasActions = open || post.status === "rejected";
  return (
    <article className="panel post">
      <div className="meta">
        <PlatformBadge platform={post.platform} />
        <span className="time">{formatWhen(post.slot_at, tz)}</span>
        <span className={`pill s-${post.status}`}>{STATUS_LABEL[post.status]}</span>
        {post.theme && <span className="theme">{post.theme}</span>}
      </div>
      {post.body ? <div className="body">{post.body}</div> : <div className="muted">Echo is writing this draft.</div>}
      {post.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="card-img" src={`/api/media/${post.image}`} alt="Image card for this post (made again from the final text when it publishes)" />
      )}
      {post.check_notes.length > 0 && (
        <ul className="notes">
          {post.check_notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {post.error && post.status !== "published" && <div className="note-error">{post.error}</div>}
      {post.external_url && (
        <a className="link" href={post.external_url} target="_blank" rel="noreferrer">
          View the post <ExternalIcon />
        </a>
      )}
      {hasActions && (
        <div className="actions">
          {["pending_review", "needs_attention"].includes(post.status) && (
            <form action={approveAction}>
              <input type="hidden" name="id" value={post.id} />
              <button className="primary">
                <CheckIcon /> Approve
              </button>
            </form>
          )}
          {open && (
            <form action={rejectAction}>
              <input type="hidden" name="id" value={post.id} />
              <button className="danger">Reject</button>
            </form>
          )}
          <form action={regenerateAction}>
            <input type="hidden" name="id" value={post.id} />
            <button>Write a new draft</button>
          </form>
        </div>
      )}
      {open && (
        <details>
          <summary>Edit text</summary>
          <form action={editAction} className="stack" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={post.id} />
            <textarea name="body" defaultValue={post.body} rows={6} aria-label="Post text" />
            <div>
              <button className="primary">Save and approve</button>
            </div>
          </form>
        </details>
      )}
    </article>
  );
}

interface Step {
  done: boolean;
  title: string;
  detail: string;
  href?: string;
  cta?: string;
}

function SetupChecklist({ steps }: { steps: Step[] }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <section className="panel setup" aria-label="Getting started">
      <div className="row">
        <h3>Get Echo ready</h3>
        <span className="spacer" />
        <span className="muted">
          {done} of {steps.length} done
        </span>
      </div>
      <div className="progress" aria-hidden="true">
        <i style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>
      <ul className="checklist">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? "done" : undefined}>
            <span className="tick">{s.done && <CheckIcon />}</span>
            <div>
              <div className="t">{s.title}</div>
              {!s.done && <div className="d">{s.detail}</div>}
            </div>
            {!s.done && s.href && (
              <Link className="go" href={s.href} target={s.href.startsWith("http") ? "_blank" : undefined}>
                {s.cta ?? "Open"} →
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(async () => {
    const settings = await getSettings(db());
    const posts = await listPosts(db(), { limit: 200 });
    const sources = await listSources(db());
    const pubs = getPublishers(db());
    const connected = (await Promise.all(PLATFORMS.map((p) => pubs[p].configured()))).some(Boolean);
    return { settings, posts, sources: sources.length, connected, ai: await aiReachable() };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const { settings, posts, sources, connected, ai } = res.data;
  const tz = settings.timezone;
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);

  const byDay = new Map<string, Post[]>();
  for (const p of posts) {
    const day = DateTime.fromJSDate(p.slot_at, { zone: tz }).toFormat("cccc d LLLL");
    byDay.set(day, [...(byDay.get(day) ?? []), p]);
  }
  const needsYou = posts.filter((p) => p.status === "needs_attention").length;
  const upcoming = posts.filter((p) => OPEN_STATUSES.includes(p.status) && p.slot_at >= now).length;
  const published = posts.filter((p) => p.status === "published" && (p.published_at ?? p.slot_at) >= weekAgo).length;
  const failed = posts.filter((p) => p.status === "failed").length;

  const env = process.env;
  const steps: Step[] = [
    { done: ai, title: "Connect an AI model", detail: "Install Ollama (free, runs on this computer) or add an API key to .env, as the README explains.", href: "https://github.com/Imaginum-org/Echo#setup-windows-macos-or-linux", cta: "How" },
    { done: Boolean(settings.brand.about.trim()), title: "Describe your brand", detail: "What you do, who it's for and how you sound.", href: "/brand", cta: "Brand" },
    { done: sources > 0, title: "Add your material", detail: "Your website, FAQs or notes. Posts only state facts found here.", href: "/sources", cta: "Brand brain" },
    { done: settings.schedule.length > 0, title: "Choose when to post", detail: "Posting times per platform, like “bluesky: weekdays 09:00”.", href: "/brand", cta: "Schedule" },
    { done: connected, title: "Connect a platform", detail: "Discord, Telegram, Bluesky, Mastodon, LinkedIn, Facebook, Instagram or Threads.", href: "/connections", cta: "Connections" },
    { done: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_OWNER_CHAT_ID), title: "Review from your phone", detail: "Get each draft in Telegram with Approve, Edit and Reject buttons.", href: "/connections", cta: "Set up" },
  ];
  const setupDone = steps.every((s) => s.done);

  return (
    <>
      <PageHeader
        title="Queue"
        description={AUTOPILOT_LABEL[settings.autopilot]}
        actions={
          <form action={planNowAction}>
            <button className="primary">
              <BoltIcon /> Plan and draft now
            </button>
          </form>
        }
      />
      <Flash saved={saved} error={error} />

      <div className="stats">
        <div className="stat">
          <div className="k">Upcoming posts</div>
          <div className="v">{upcoming}</div>
        </div>
        <div className={`stat ${needsYou ? "warn" : ""}`}>
          <div className="k">Need you</div>
          <div className="v">{needsYou}</div>
        </div>
        <div className={`stat ${published ? "ok" : ""}`}>
          <div className="k">Published, last 7 days</div>
          <div className="v">{published}</div>
        </div>
        <div className={`stat ${failed ? "bad" : ""}`}>
          <div className="k">Failed</div>
          <div className="v">{failed}</div>
        </div>
      </div>

      {!setupDone && <SetupChecklist steps={steps} />}

      {posts.length === 0 ? (
        <EmptyState
          icon={<CalendarIcon />}
          title="No posts planned yet"
          actions={
            <>
              <Link className="btn" href="/brand">
                Set posting times
              </Link>
              <Link className="btn" href="/sources">
                Add brand material
              </Link>
            </>
          }
        >
          Echo plans {settings.horizonDays} day(s) ahead every 15 minutes. Once you set posting times, drafts appear here, grouped by day.
        </EmptyState>
      ) : (
        [...byDay.entries()].map(([day, list]) => (
          <section key={day} className="day">
            <div className="day-head">
              <h2>{day}</h2>
              <span>{list.length} post(s)</span>
            </div>
            <div className="stack">
              {list.map((p) => (
                <PostCard key={p.id} post={p} tz={tz} />
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}
