import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { formatWhen, previewIssue, sendBlockers } from "@mkt/core";
import { smtpConfig } from "@mkt/connectors";
import { getIssue, getNewsletterSettings, getSettings, listDeliveries, listEmailSubscribers } from "@mkt/db";
import { ErrorBox } from "../../error-box";
import { Flash } from "../../flash";
import { CardHead, PageHeader } from "../../ui";
import {
  approveIssueAction,
  deleteIssueAction,
  redraftIssueAction,
  rejectIssueAction,
  saveIssueAction,
  scheduleIssueAction,
  sendTestIssueAction,
} from "../actions";
import { ISSUE_STATUS_LABEL } from "../labels";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Newsletter issue" };

export default async function IssuePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const [{ id }, { saved, error }] = await Promise.all([params, searchParams]);
  const res = await load(async () => {
    const issue = await getIssue(db(), id);
    if (!issue) return null;
    const [settings, ns, preview, failures, subscribers] = await Promise.all([
      getSettings(db()),
      getNewsletterSettings(db()),
      previewIssue(db(), issue),
      listDeliveries(db(), id, { statuses: ["failed", "skipped"], limit: 25 }),
      listEmailSubscribers(db()),
    ]);
    return { issue, settings, ns, preview, failures, subscribers: subscribers.length };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  if (!res.data) notFound();
  const { issue, settings, ns, preview, failures, subscribers } = res.data;
  const tz = settings.timezone;
  const blockers = sendBlockers(ns);
  const editable = ["needs_attention", "pending_review", "approved", "failed", "rejected"].includes(issue.status);
  const canApprove = ["needs_attention", "pending_review", "failed"].includes(issue.status) || (issue.status === "approved" && !issue.started_at);
  const canReject = ["drafting", "needs_attention", "pending_review", "approved", "failed"].includes(issue.status);
  const canRedraft = ["needs_attention", "pending_review", "rejected"].includes(issue.status);
  const canDelete = ["drafting", "needs_attention", "rejected", "failed"].includes(issue.status) && issue.sent_count === 0;
  const scheduled = issue.scheduled_at ? new Date(issue.scheduled_at) : null;
  const future = scheduled && scheduled.getTime() > Date.now() + 60_000;
  const local = DateTime.fromJSDate(future ? scheduled! : new Date(Date.now() + 3600_000), { zone: tz }).toFormat("yyyy-LL-dd'T'HH:mm");
  const testTo = smtpConfig()?.fromAddress ?? "";

  const next = (() => {
    switch (issue.status) {
      case "drafting":
        return "Echo is writing this issue. With a local model this takes a few minutes; refresh to see it.";
      case "needs_attention":
        return issue.check_notes.length
          ? "The checks flagged something, so it waits for you. Fix it, or approve it as it is."
          : future
            ? `It needs your approval to go out ${formatWhen(scheduled!, tz)}.`
            : "It waits for you: send it now or pick a time.";
      case "pending_review":
        return settings.autopilot === "manual"
          ? "Autopilot is on manual approval, so it waits for you."
          : `It goes out ${scheduled ? formatWhen(scheduled, tz) : "soon"} unless you reject it.`;
      case "approved":
        return scheduled && future ? `Approved. It goes out ${formatWhen(scheduled, tz)}.` : "Approved. Sending starts within a minute.";
      case "sending":
        return `Sending in batches of ${ns.batchSize} every ${ns.batchPauseSeconds} seconds.`;
      case "sent":
        return issue.sent_at ? `Sent ${formatWhen(issue.sent_at, tz)}.` : "Sent.";
      case "rejected":
        return "Rejected. It won't be sent.";
      case "failed":
        return "Sending stopped. Fix the problem below, then choose Retry. Nobody gets it twice.";
    }
  })();

  return (
    <>
      <PageHeader
        title={issue.subject || "Untitled issue"}
        code="Newsletter / Issue"
        description={
          <>
            <span className={`pill s-${issue.status}`}>{ISSUE_STATUS_LABEL[issue.status]}</span> {next}
          </>
        }
        actions={
          <Link className="btn" href="/newsletter">
            All issues
          </Link>
        }
      />
      <Flash saved={saved} error={error} />
      {issue.error && (
        <div className="alert alert-bad" role="alert">
          <div>{issue.error}</div>
        </div>
      )}
      {issue.check_notes.length > 0 && (
        <ul className="notes">
          {issue.check_notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}

      <div className="stack-lg">
        {(canApprove || canReject || canRedraft || canDelete) && (
          <section className="panel">
            <CardHead code="01" title="Send it">
              {blockers.length
                ? `It can't be sent until this is fixed: ${blockers.join(" ")}`
                : `${subscribers} confirmed subscriber(s) get it. Each email carries a one-click unsubscribe link and your postal address.`}
            </CardHead>
            <div className="row">
              {canApprove && (
                <form action={approveIssueAction}>
                  <input type="hidden" name="id" value={issue.id} />
                  <button className="primary" disabled={blockers.length > 0}>
                    {issue.status === "failed" ? "Retry" : future ? `Approve for ${formatWhen(scheduled!, tz)}` : "Send now"}
                  </button>
                </form>
              )}
              {canApprove && (
                <form action={scheduleIssueAction} className="row">
                  <input type="hidden" name="id" value={issue.id} />
                  <input type="datetime-local" name="at" defaultValue={local} aria-label={`Send time (${tz})`} required style={{ width: "auto" }} />
                  <button disabled={blockers.length > 0}>Schedule</button>
                </form>
              )}
              {canReject && (
                <form action={rejectIssueAction}>
                  <input type="hidden" name="id" value={issue.id} />
                  <button className="danger">Reject</button>
                </form>
              )}
              {canRedraft && (
                <form action={redraftIssueAction}>
                  <input type="hidden" name="id" value={issue.id} />
                  <button className="ghost">Write it again</button>
                </form>
              )}
              {canDelete && (
                <form action={deleteIssueAction}>
                  <input type="hidden" name="id" value={issue.id} />
                  <button className="ghost">Delete draft</button>
                </form>
              )}
            </div>
          </section>
        )}

        {issue.recipients > 0 && (
          <section className="panel">
            <CardHead code="02" title="Delivery" />
            <dl className="kv">
              <div>
                <dt>Recipients</dt>
                <dd>{issue.recipients}</dd>
              </div>
              <div>
                <dt>Sent</dt>
                <dd>{issue.sent_count}</dd>
              </div>
              <div>
                <dt>Failed</dt>
                <dd>{issue.failed_count}</dd>
              </div>
              <div>
                <dt>Skipped (unsubscribed or deleted)</dt>
                <dd>{issue.skipped_count}</dd>
              </div>
            </dl>
            {failures.length > 0 && (
              <ul className="divided" style={{ marginTop: 14 }}>
                {failures.map((d) => (
                  <li key={d.id} className="small">
                    <span className={`pill s-${d.status}`}>{d.status}</span> <span className="mono">{d.email ?? "deleted contact"}</span>
                    {d.channel !== "email" && ` (${d.channel})`}: {d.error}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {editable && (
          <form action={saveIssueAction} className="panel stack">
            <CardHead code="03" title="Edit">
              Markdown: ## for a heading, - for a list, [text](https://…) for a link. No images.
            </CardHead>
            <input type="hidden" name="id" value={issue.id} />
            <label>
              Subject
              <input name="subject" defaultValue={issue.subject} maxLength={120} required />
            </label>
            <label>
              Preheader <span className="hint">The preview line inboxes show after the subject</span>
              <input name="preheader" defaultValue={issue.preheader} maxLength={160} />
            </label>
            <label>
              Body
              <textarea name="body" className="mono" rows={18} defaultValue={issue.body} />
            </label>
            <div className="form-actions">
              <button className="primary">Save</button>
              <span className="muted small">Saving runs the fixed checks again.</span>
            </div>
          </form>
        )}

        <section className="panel">
          <CardHead code="04" title="Preview">
            The email as subscribers get it, with a dummy unsubscribe link. Nothing in it loads from the internet.
          </CardHead>
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={preview.html}
            style={{ width: "100%", height: 720, border: "1px solid var(--rule)", borderRadius: 4, background: "#fff" }}
          />
          <details style={{ marginTop: 12 }}>
            <summary>Plain-text version</summary>
            <pre className="log" style={{ marginTop: 10 }}>
              {preview.text}
            </pre>
          </details>
          {issue.subject && issue.body && (
            <form action={sendTestIssueAction} className="row" style={{ marginTop: 14 }}>
              <input type="hidden" name="id" value={issue.id} />
              <input name="to" type="email" required defaultValue={testTo} placeholder="you@example.com" aria-label="Send a test to" style={{ maxWidth: 320 }} />
              <button>Send test</button>
            </form>
          )}
        </section>
      </div>
    </>
  );
}
