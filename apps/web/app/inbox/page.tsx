import { formatWhen, PLATFORM_LABEL } from "@mkt/core";
import { getSettings, listInbox, type InboxItem, type InboxStatus } from "@mkt/db";
import { dismissReplyAction, editReplyAction, redraftReplyAction, sendReplyAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<InboxStatus, string> = {
  drafting: "Writing a reply",
  pending_review: "In review window",
  needs_attention: "Needs you",
  approved: "Approved",
  sending: "Sending",
  replied: "Replied",
  failed: "Failed",
  dismissed: "Not answering",
  ignored: "Not answered",
};

const KIND_LABEL: Record<InboxItem["kind"], string> = {
  mention: "Mention",
  reply: "Reply",
  dm: "Direct message",
  question: "Question to the bot",
};

const OPEN: InboxStatus[] = ["drafting", "pending_review", "needs_attention", "approved", "sending", "failed"];
const EDITABLE: InboxStatus[] = ["pending_review", "needs_attention", "approved", "ignored", "dismissed", "failed"];

function ItemCard({ item, tz }: { item: InboxItem; tz: string }) {
  return (
    <article className="panel post">
      <div className="meta">
        <strong>{PLATFORM_LABEL[item.platform]}</strong>
        <span>{KIND_LABEL[item.kind]}</span>
        {item.place && item.place !== KIND_LABEL[item.kind] && <span>{item.place}</span>}
        <span>{formatWhen(item.received_at, tz)}</span>
        <span className={`pill s-${item.status}`}>{STATUS_LABEL[item.status]}</span>
      </div>
      <div>
        <strong>{item.author_name || "Someone"}</strong>
        {item.url && (
          <>
            {" · "}
            <a href={item.url} target="_blank" rel="noreferrer">
              Open
            </a>
          </>
        )}
      </div>
      <div className="quote">{item.text}</div>
      {item.reply ? (
        <div className="suggest">
          <span className="muted">
            {["pending_review", "needs_attention"].includes(item.status) ? "Suggested reply" : "Reply"}
          </span>
          <br />
          {item.reply}
        </div>
      ) : (
        item.status === "drafting" && <div className="muted">The worker is writing a suggested reply.</div>
      )}
      {item.check_notes.length > 0 && (
        <ul className="notes">
          {item.check_notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {item.error && item.status !== "replied" && <div className="muted">{item.error}</div>}
      {item.reply_url && (
        <a href={item.reply_url} target="_blank" rel="noreferrer">
          View the reply
        </a>
      )}
      <div className="row">
        {item.reply && ["pending_review", "needs_attention"].includes(item.status) && (
          <form action={sendReplyAction}>
            <input type="hidden" name="id" value={item.id} />
            <button className="primary">Send now</button>
          </form>
        )}
        {["drafting", "pending_review", "needs_attention", "approved", "failed"].includes(item.status) && (
          <form action={dismissReplyAction}>
            <input type="hidden" name="id" value={item.id} />
            <button className="danger">Don&apos;t reply</button>
          </form>
        )}
        {["pending_review", "needs_attention", "ignored", "dismissed", "failed"].includes(item.status) && (
          <form action={redraftReplyAction}>
            <input type="hidden" name="id" value={item.id} />
            <button>Suggest a new reply</button>
          </form>
        )}
      </div>
      {EDITABLE.includes(item.status) && (
        <details>
          <summary>{item.reply ? "Edit the reply" : "Write a reply"}</summary>
          <form action={editReplyAction} className="stack" style={{ marginTop: 8 }}>
            <input type="hidden" name="id" value={item.id} />
            <textarea name="reply" defaultValue={item.reply} rows={4} aria-label="Reply text" />
            <div>
              <button className="primary">Save and send</button>
            </div>
          </form>
        </details>
      )}
    </article>
  );
}

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; show?: string }>;
}) {
  const { saved, error, show } = await searchParams;
  const all = show === "all";
  const res = await load(async () => {
    const settings = await getSettings(db());
    const items = await listInbox(db(), { limit: 150, statuses: all ? undefined : OPEN });
    return { settings, items };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const { settings, items } = res.data;
  const needsYou = items.filter((i) => i.status === "needs_attention").length;
  return (
    <>
      <h1>Inbox</h1>
      <p className="lead">
        Mentions and replies from Bluesky and Mastodon, and messages to your Telegram and Discord bots.{" "}
        {settings.engage.enabled
          ? settings.autopilot === "manual"
            ? "Suggested replies wait for your approval."
            : settings.autopilot === "review_window"
              ? `Suggested replies go out ${settings.engage.replyWindowMinutes} minute(s) after they reach you, unless you stop them.`
              : "Suggested replies that pass the checks go out at once."
          : "Suggested replies are off."}{" "}
        {needsYou > 0 && <strong>{needsYou} message(s) need you.</strong>}
      </p>
      <Flash saved={saved} error={error} />
      <nav className="tabs" aria-label="Which messages">
        <a href="/inbox" aria-current={all ? undefined : "page"}>
          Open
        </a>
        <a href="/inbox?show=all" aria-current={all ? "page" : undefined}>
          All
        </a>
      </nav>
      {!items.length && (
        <div className="panel">
          {all
            ? "No messages yet. Mentions appear within two minutes; bot questions arrive as they're asked."
            : "Nothing is waiting. Choose All to see answered messages."}
        </div>
      )}
      <div className="stack">
        {items.map((i) => (
          <ItemCard key={i.id} item={i} tz={settings.timezone} />
        ))}
      </div>
    </>
  );
}
