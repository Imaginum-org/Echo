import { formatWhen } from "@mkt/core";
import { getSettings, listInbox, type InboxItem, type InboxStatus } from "@mkt/db";
import { dismissReplyAction, editReplyAction, redraftReplyAction, sendReplyAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { ExternalIcon, InboxIcon } from "../icons";
import { EmptyState, PageHeader, PlatformBadge } from "../ui";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inbox" };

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
  const name = item.author_name || "Someone";
  const canSend = item.reply && ["pending_review", "needs_attention"].includes(item.status);
  const canDismiss = ["drafting", "pending_review", "needs_attention", "approved", "failed"].includes(item.status);
  const canRedraft = ["pending_review", "needs_attention", "ignored", "dismissed", "failed"].includes(item.status);
  return (
    <article className="panel post">
      <div className="meta">
        <PlatformBadge platform={item.platform} />
        <span>{KIND_LABEL[item.kind]}</span>
        {item.place && item.place !== KIND_LABEL[item.kind] && <span>{item.place}</span>}
        <span className="time">{formatWhen(item.received_at, tz)}</span>
        <span className={`pill s-${item.status}`} style={{ marginLeft: "auto" }}>
          {STATUS_LABEL[item.status]}
        </span>
      </div>
      <div className="who">
        <span className="avatar" aria-hidden="true">
          {name.replace(/^@/, "").charAt(0).toUpperCase() || "?"}
        </span>
        <strong>{name}</strong>
        {item.url && (
          <a className="link" href={item.url} target="_blank" rel="noreferrer">
            Open <ExternalIcon />
          </a>
        )}
      </div>
      <div className="sig">
        <span className="sig-tag" title="Received">
          RX
        </span>
        <div className="quote">{item.text}</div>
      </div>
      {item.reply ? (
        <div className="suggest">
          <div className="label">
            <span className="sig-tag tx" title="Sent or to send">
              TX
            </span>
            {["pending_review", "needs_attention"].includes(item.status) ? "Suggested reply" : "Reply"}
          </div>
          {item.reply}
        </div>
      ) : (
        item.status === "drafting" && <div className="muted">Echo is writing a suggested reply.</div>
      )}
      {item.check_notes.length > 0 && (
        <ul className="notes">
          {item.check_notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {item.error && item.status !== "replied" && <div className="note-error">{item.error}</div>}
      {item.reply_url && (
        <a className="link" href={item.reply_url} target="_blank" rel="noreferrer">
          View the reply <ExternalIcon />
        </a>
      )}
      {(canSend || canDismiss || canRedraft) && (
        <div className="actions">
          {canSend && (
            <form action={sendReplyAction}>
              <input type="hidden" name="id" value={item.id} />
              <button className="primary">Send now</button>
            </form>
          )}
          {canDismiss && (
            <form action={dismissReplyAction}>
              <input type="hidden" name="id" value={item.id} />
              <button className="danger">Don&apos;t reply</button>
            </form>
          )}
          {canRedraft && (
            <form action={redraftReplyAction}>
              <input type="hidden" name="id" value={item.id} />
              <button>Suggest a new reply</button>
            </form>
          )}
        </div>
      )}
      {EDITABLE.includes(item.status) && (
        <details>
          <summary>{item.reply ? "Edit the reply" : "Write a reply"}</summary>
          <form action={editReplyAction} className="stack" style={{ marginTop: 10 }}>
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
  const mode = settings.engage.enabled
    ? settings.autopilot === "manual"
      ? "Suggested replies wait for your approval."
      : settings.autopilot === "review_window"
        ? `Suggested replies go out ${settings.engage.replyWindowMinutes} minute(s) after they reach you, unless you stop them.`
        : "Suggested replies that pass the checks go out at once."
    : "Suggested replies are off.";
  return (
    <>
      <PageHeader
        title="Inbox"
        description={
          <>
            Mentions and replies from Bluesky and Mastodon, and messages to your Telegram and Discord bots. {mode}{" "}
            {needsYou > 0 && <strong>{needsYou} message(s) need you.</strong>}
          </>
        }
      />
      <Flash saved={saved} error={error} />
      <nav className="tabs" aria-label="Which messages">
        <a href="/inbox" aria-current={all ? undefined : "page"}>
          Open
        </a>
        <a href="/inbox?show=all" aria-current={all ? "page" : undefined}>
          All messages
        </a>
      </nav>
      {!items.length ? (
        <EmptyState icon={<InboxIcon />} title={all ? "No messages yet" : "You're all caught up"}>
          {all
            ? "Mentions show up within two minutes, and questions to your bots arrive as they're asked."
            : "Nothing is waiting for you. Choose All messages to see answered ones."}
        </EmptyState>
      ) : (
        <div className="stack">
          {items.map((i) => (
            <ItemCard key={i.id} item={i} tz={settings.timezone} />
          ))}
        </div>
      )}
    </>
  );
}
