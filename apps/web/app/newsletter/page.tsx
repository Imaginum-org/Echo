import Link from "next/link";
import { formatWhen, nextIssueSlot, sendBlockers } from "@mkt/core";
import { smtpConfig } from "@mkt/connectors";
import {
  contactCounts,
  getNewsletterSettings,
  getSettings,
  lastSlotIssue,
  listIssues,
  type NewsletterIssue,
} from "@mkt/db";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { MailIcon } from "../icons";
import { CardHead, EmptyState, PageHeader, Stat } from "../ui";
import { draftNowAction, saveNewsletterSettingsAction, sendTestEmailAction } from "./actions";
import { ISSUE_STATUS_LABEL } from "./labels";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Newsletter" };

const DAY_LABEL = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" } as const;

function when(issue: NewsletterIssue, tz: string): string {
  if (issue.status === "sent" && issue.sent_at) return formatWhen(issue.sent_at, tz);
  if (issue.scheduled_at && !["rejected"].includes(issue.status)) return formatWhen(issue.scheduled_at, tz);
  return "—";
}

export default async function NewsletterPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(async () => {
    const [settings, ns, issues, counts, last] = await Promise.all([
      getSettings(db()),
      getNewsletterSettings(db()),
      listIssues(db(), 60),
      contactCounts(db()),
      lastSlotIssue(db()),
    ]);
    return { settings, ns, issues, counts, last };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const { settings, ns, issues, counts, last } = res.data;
  const tz = settings.timezone;
  const blockers = sendBlockers(ns);
  const next = ns.enabled ? nextIssueSlot(ns, tz, new Date(), last?.slot_at) : null;
  const waiting = issues.filter((i) => i.status === "needs_attention").length;
  const sentCount = issues.filter((i) => i.status === "sent").length;
  const testTo = smtpConfig()?.fromAddress ?? "";
  const mode =
    settings.autopilot === "manual"
      ? "Each issue waits for your approval."
      : settings.autopilot === "review_window"
        ? "Each issue goes out at its time unless you reject it."
        : "Issues that pass the checks go out at their time.";

  return (
    <>
      <PageHeader
        title="Newsletter"
        description={
          <>
            An email issue written from what you published and your brand brain, sent only to people who confirmed. {mode} No images, no open
            tracking and no click tracking.
          </>
        }
        actions={
          <form action={draftNowAction}>
            <button className="primary">Draft an issue now</button>
          </form>
        }
      />
      <Flash saved={saved} error={error} />

      {blockers.length > 0 && (
        <div className="alert alert-warn" role="status">
          <div>
            <strong>Issues can&apos;t be sent yet.</strong> You can still draft and preview them.
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="stats">
        <Stat label="Confirmed subscribers" value={counts.channels.email.subscribed} tone="ok" detail={`${counts.channels.email.pending} waiting to confirm`} />
        <Stat label="Issues sent" value={sentCount} />
        <Stat label="Waiting for you" value={waiting} tone={waiting ? "signal" : undefined} />
      </div>

      <div className="stack-lg">
        <section className="panel">
          <CardHead
            code="01"
            title="Issues"
            aside={
              next ? (
                <span className="muted small">
                  Next: {formatWhen(next, tz)}, drafted {ns.draftLeadHours} h before
                </span>
              ) : (
                <span className="muted small">Scheduled issues are off</span>
              )
            }
          >
            Each issue covers the posts published since the one before.
          </CardHead>
          {!issues.length ? (
            <EmptyState icon={<MailIcon />} title="No issues yet">
              Choose Draft an issue now, or turn on scheduled issues below. Echo writes the first issue from the last 30 days of posts.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Status</th>
                    <th>Goes out</th>
                    <th className="num">Recipients</th>
                    <th className="num">Sent</th>
                    <th className="num">Failed</th>
                  </tr>
                </thead>
                <tbody>
                  {issues.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <Link href={`/newsletter/${i.id}`}>{i.subject || (i.status === "drafting" ? "Being written…" : "Untitled issue")}</Link>
                      </td>
                      <td>
                        <span className={`pill s-${i.status}`}>{ISSUE_STATUS_LABEL[i.status]}</span>
                      </td>
                      <td className="num small">{when(i, tz)}</td>
                      <td className="num">{i.recipients || "—"}</td>
                      <td className="num">{i.sent_count || "—"}</td>
                      <td className="num">{i.failed_count || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <form action={saveNewsletterSettingsAction} className="panel stack">
          <CardHead code="02" title="Settings">
            Times are in your time zone ({tz}), set on Brand and schedule.
          </CardHead>
          <label className="check">
            <input type="checkbox" name="enabled" defaultChecked={ns.enabled} />
            Draft and send issues on a schedule
          </label>
          <div className="grid2">
            <label>
              How often
              <select name="cadence" defaultValue={ns.cadence}>
                <option value="weekly">Weekly</option>
                <option value="fortnightly">Every two weeks</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>
            <label>
              Day <span className="hint">Weekly and every two weeks</span>
              <select name="day" defaultValue={ns.day}>
                {Object.entries(DAY_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Day of the month <span className="hint">Monthly, 1 to 28</span>
              <input name="monthDay" type="number" min={1} max={28} defaultValue={ns.monthDay} />
            </label>
            <label>
              Time
              <input name="time" type="time" defaultValue={ns.time} required />
            </label>
          </div>
          <div className="grid2">
            <label>
              From name <span className="hint">Empty: the name in MAIL_FROM</span>
              <input name="fromName" defaultValue={ns.fromName} placeholder={settings.brand.name || "Your brand"} />
            </label>
            <label>
              Reply-to address <span className="hint">Optional</span>
              <input name="replyTo" type="email" defaultValue={ns.replyTo} placeholder="hello@example.com" />
            </label>
          </div>
          <label>
            Postal address <span className="hint">Required in every email by anti-spam laws (CAN-SPAM, CASL). A PO box works.</span>
            <textarea name="postalAddress" rows={2} defaultValue={ns.postalAddress} placeholder={"Acme Studio\nPO Box 12, Springfield 12345"} />
          </label>
          <label>
            Notes on voice for the intro <span className="hint">Optional</span>
            <textarea name="voiceNotes" rows={2} defaultValue={ns.voiceNotes} placeholder="Open with one line about the week. Keep it warm and short." />
          </label>
          <details>
            <summary>Sending pace</summary>
            <div className="grid2" style={{ marginTop: 12 }}>
              <label>
                Emails per batch
                <input name="batchSize" type="number" min={1} max={500} defaultValue={ns.batchSize} />
              </label>
              <label>
                Seconds between batches <span className="hint">20 per 60 s suits a personal mailbox</span>
                <input name="batchPauseSeconds" type="number" min={1} max={3600} defaultValue={ns.batchPauseSeconds} />
              </label>
              <label>
                Draft this many hours before sending
                <input name="draftLeadHours" type="number" min={1} max={168} defaultValue={ns.draftLeadHours} />
              </label>
            </div>
          </details>
          <details>
            <summary>Digest for chat subscribers</summary>
            <div className="stack" style={{ marginTop: 12 }}>
              <p className="muted small" style={{ margin: 0 }}>
                Also send each issue as a short direct message to people who used /subscribe with your bots: {counts.channels.telegram.subscribed} on
                Telegram, {counts.channels.discord.subscribed} on Discord. Sent slowly, within each platform&apos;s limits.
              </p>
              <label className="check">
                <input type="checkbox" name="digestTelegram" defaultChecked={ns.digest.telegram} />
                Telegram digest
              </label>
              <label className="check">
                <input type="checkbox" name="digestDiscord" defaultChecked={ns.digest.discord} />
                Discord digest
              </label>
            </div>
          </details>
          <div className="form-actions">
            <button className="primary">Save settings</button>
          </div>
        </form>

        <section className="panel">
          <CardHead code="03" title="Check your email settings">
            Sends one short email through your SMTP account (SMTP_HOST and MAIL_FROM in Settings).
          </CardHead>
          <form action={sendTestEmailAction} className="row">
            <input name="to" type="email" required defaultValue={testTo} placeholder="you@example.com" aria-label="Send the test to" style={{ maxWidth: 320 }} />
            <button>Send test email</button>
          </form>
        </section>
      </div>
    </>
  );
}
