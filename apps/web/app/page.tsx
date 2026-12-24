import { formatWhen, PLATFORM_LABEL } from "@mkt/core";
import { getSettings, listPosts, type Post } from "@mkt/db";
import { DateTime } from "luxon";
import { approveAction, editAction, planNowAction, regenerateAction, rejectAction } from "./actions";
import { ErrorBox } from "./error-box";
import { Flash } from "./flash";
import { db, load } from "@/lib/server";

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
  review_window: "Review window: drafts publish at their slot unless you reject them.",
  full_auto: "Full auto: drafts that pass the brand check publish without review.",
};

function PostCard({ post, tz }: { post: Post; tz: string }) {
  const open = ["pending_review", "needs_attention", "approved"].includes(post.status);
  return (
    <article className="panel post">
      <div className="meta">
        <strong>{PLATFORM_LABEL[post.platform]}</strong>
        <span>{formatWhen(post.slot_at, tz)}</span>
        <span className={`pill s-${post.status}`}>{STATUS_LABEL[post.status]}</span>
        <span>{post.theme}</span>
      </div>
      {post.body ? <div className="body">{post.body}</div> : <div className="muted">The worker is writing this draft.</div>}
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
      {post.error && post.status !== "published" && <div className="muted">{post.error}</div>}
      {post.external_url && (
        <a href={post.external_url} target="_blank" rel="noreferrer">
          View the post
        </a>
      )}
      <div className="row">
        {["pending_review", "needs_attention"].includes(post.status) && (
          <form action={approveAction}>
            <input type="hidden" name="id" value={post.id} />
            <button className="primary">Approve</button>
          </form>
        )}
        {open && (
          <form action={rejectAction}>
            <input type="hidden" name="id" value={post.id} />
            <button className="danger">Reject</button>
          </form>
        )}
        {(open || post.status === "rejected") && (
          <form action={regenerateAction}>
            <input type="hidden" name="id" value={post.id} />
            <button>Write a new draft</button>
          </form>
        )}
      </div>
      {open && (
        <details>
          <summary>Edit text</summary>
          <form action={editAction} className="stack" style={{ marginTop: 8 }}>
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

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(async () => {
    const settings = await getSettings(db());
    const posts = await listPosts(db(), { limit: 200 });
    return { settings, posts };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const { settings, posts } = res.data;
  const tz = settings.timezone;
  const byDay = new Map<string, Post[]>();
  for (const p of posts) {
    const day = DateTime.fromJSDate(p.slot_at, { zone: tz }).toFormat("cccc d LLLL");
    byDay.set(day, [...(byDay.get(day) ?? []), p]);
  }
  const needsYou = posts.filter((p) => p.status === "needs_attention").length;

  return (
    <>
      <h1>Queue</h1>
      <p className="lead">
        {AUTOPILOT_LABEL[settings.autopilot]} {needsYou > 0 && <strong>{needsYou} post(s) need you.</strong>}
      </p>
      <Flash saved={saved} error={error} />
      <div className="row" style={{ margin: "16px 0" }}>
        <form action={planNowAction}>
          <button className="primary">Plan and draft now</button>
        </form>
        <span className="muted">The worker also plans every 15 minutes, {settings.horizonDays} day(s) ahead.</span>
      </div>
      {!settings.schedule.length && (
        <div className="panel">
          No posting slots yet. Add them on the <a href="/brand">Brand and schedule</a> page, and add your material on the{" "}
          <a href="/sources">Brand brain</a> page.
        </div>
      )}
      {[...byDay.entries()].map(([day, list]) => (
        <section key={day}>
          <h2>{day}</h2>
          <div className="stack">
            {list.map((p) => (
              <PostCard key={p.id} post={p} tz={tz} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
