import Link from "next/link";
import { formatWhen, publicUrl } from "@mkt/core";
import {
  CONSENT_CHANNELS,
  contactCounts,
  countContacts,
  countSuppressions,
  getSettings,
  listContacts,
  type ConsentChannel,
  type ContactWithConsents,
} from "@mkt/db";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { UsersIcon } from "../icons";
import { CardHead, EmptyState, PageHeader, Stat } from "../ui";
import { addContactAction, importContactsAction } from "./actions";
import { telegramBotUsername } from "./links";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contacts" };

const CHANNEL_LABEL: Record<ConsentChannel, string> = { email: "Email", telegram: "Telegram", discord: "Discord" };
const SOURCE_LABEL: Record<string, string> = {
  manual: "Added by you",
  import: "CSV import",
  form: "Sign-up form",
  telegram: "Telegram bot",
  discord: "Discord bot",
};
const PAGE_SIZE = 200;

function ConsentPills({ c }: { c: ContactWithConsents }) {
  if (!c.consents.length) return <span className="muted small">No consent</span>;
  return (
    <span className="row" style={{ gap: 6 }}>
      {c.consents.map((k) => (
        <span key={k.channel} className={`pill s-${k.status}`} title={`${CHANNEL_LABEL[k.channel]}: ${k.status}`}>
          {CHANNEL_LABEL[k.channel]}
          {k.status !== "subscribed" && ` · ${k.status}`}
        </span>
      ))}
    </span>
  );
}

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; channel?: string; saved?: string; error?: string }>;
}) {
  const { q = "", channel: rawChannel, saved, error } = await searchParams;
  const channel = CONSENT_CHANNELS.find((c) => c === rawChannel);
  const res = await load(async () => {
    const filter = { q, channel };
    const [settings, counts, contacts, matching, suppressed, bot] = await Promise.all([
      getSettings(db()),
      contactCounts(db()),
      listContacts(db(), { ...filter, limit: PAGE_SIZE }),
      countContacts(db(), filter),
      countSuppressions(db()),
      telegramBotUsername(),
    ]);
    return { settings, counts, contacts, matching, suppressed, bot };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const { settings, counts, contacts, matching, suppressed, bot } = res.data;
  const ch = counts.channels;
  const site = publicUrl();
  const unsubscribed = ch.email.unsubscribed + ch.telegram.unsubscribed + ch.discord.unsubscribed;
  const tab = (c?: ConsentChannel) => `/contacts?${new URLSearchParams({ ...(q ? { q } : {}), ...(c ? { channel: c } : {}) })}`;
  const exportHref = `/contacts/export?${new URLSearchParams({ ...(q ? { q } : {}), ...(channel ? { channel } : {}) })}`;

  return (
    <>
      <PageHeader
        title="Contacts"
        description="People who agreed to hear from you, and how they agreed. Echo only messages people with a consent record, and an unsubscribe always wins."
        actions={
          <a className="btn" href={exportHref} download>
            Export CSV
          </a>
        }
      />
      <Flash saved={saved} error={error} />

      <div className="stats">
        <Stat label="Email subscribers" value={ch.email.subscribed} tone="ok" detail={`${ch.email.pending} waiting to confirm`} />
        <Stat label="Telegram" value={ch.telegram.subscribed} detail="subscribed in the bot" />
        <Stat label="Discord" value={ch.discord.subscribed} detail="used /subscribe" />
        <Stat label="Unsubscribed" value={unsubscribed} detail={`${suppressed} address(es) on the do-not-mail list`} />
      </div>

      <div className="stack-lg">
        <section className="panel">
          <CardHead code="01" title="How people join">
            Each way records who agreed, when and how. Echo never adds people on its own.
          </CardHead>
          <dl className="kv">
            <div>
              <dt>Sign-up form</dt>
              <dd>
                {site ? (
                  <a href={`${site}/subscribe`} target="_blank" rel="noreferrer">
                    {site}/subscribe
                  </a>
                ) : (
                  "Set PUBLIC_URL in Settings to turn it on (double opt-in by email)"
                )}
              </dd>
            </div>
            <div>
              <dt>Telegram</dt>
              <dd>
                {bot ? (
                  <a href={`https://t.me/${bot}?start=subscribe`} target="_blank" rel="noreferrer">
                    t.me/{bot}?start=subscribe
                  </a>
                ) : process.env.TELEGRAM_BOT_TOKEN ? (
                  "/subscribe in a private chat with your bot"
                ) : (
                  "Set TELEGRAM_BOT_TOKEN to turn it on"
                )}
              </dd>
            </div>
            <div>
              <dt>Discord</dt>
              <dd>{process.env.DISCORD_BOT_TOKEN ? "/subscribe in a server with your bot, or in a DM with it" : "Set DISCORD_BOT_TOKEN to turn it on"}</dd>
            </div>
          </dl>
        </section>

        <section>
          <nav className="tabs" aria-label="Channel">
            <a href={tab()} aria-current={channel ? undefined : "page"}>
              All · {counts.total}
            </a>
            {CONSENT_CHANNELS.map((c) => (
              <a key={c} href={tab(c)} aria-current={channel === c ? "page" : undefined}>
                {CHANNEL_LABEL[c]} · {ch[c].subscribed + ch[c].pending + ch[c].unsubscribed}
              </a>
            ))}
          </nav>
          <form method="get" action="/contacts" className="row" role="search" style={{ marginBottom: 14 }}>
            {channel && <input type="hidden" name="channel" value={channel} />}
            <input name="q" defaultValue={q} placeholder="Search name, email or tag" aria-label="Search contacts" style={{ maxWidth: 360 }} />
            <button>Search</button>
            {q && (
              <a className="btn ghost" href={tab(channel)}>
                Clear
              </a>
            )}
          </form>

          {!contacts.length ? (
            <EmptyState icon={<UsersIcon />} title={q || channel ? "No contacts match" : "No contacts yet"}>
              {q || channel
                ? "Try another search or channel."
                : "People appear here when they use your sign-up form or /subscribe with a bot, or when you add or import them below."}
            </EmptyState>
          ) : (
            <div className="panel table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Channels</th>
                    <th>Joined through</th>
                    <th>Added</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link href={`/contacts/${c.id}`}>{c.name || c.email || "Unnamed"}</Link>
                        {c.tags.length > 0 && (
                          <span className="row" style={{ gap: 4, marginTop: 4 }}>
                            {c.tags.map((t) => (
                              <span key={t} className="tag">
                                {t}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="mono small">{c.email ?? "—"}</td>
                      <td>
                        <ConsentPills c={c} />
                      </td>
                      <td className="small">{SOURCE_LABEL[c.source] ?? c.source}</td>
                      <td className="num small">{formatWhen(c.created_at, settings.timezone)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {matching > contacts.length && (
            <p className="muted small">
              Showing the newest {contacts.length} of {matching}. Search to narrow it down, or export the full list.
            </p>
          )}
        </section>

        <div className="grid2" style={{ alignItems: "start" }}>
          <section className="panel">
            <CardHead code="02" title="Add a contact">
              For someone who told you they want your emails. They get the newsletter from the next issue.
            </CardHead>
            <form action={addContactAction} className="stack">
              <div className="grid2">
                <label>
                  Name
                  <input name="name" autoComplete="off" />
                </label>
                <label>
                  Email
                  <input name="email" type="email" required autoComplete="off" />
                </label>
              </div>
              <label>
                Tags <span className="hint">Optional, comma-separated</span>
                <input name="tags" placeholder="customer, workshop" autoComplete="off" />
              </label>
              <label>
                How did they agree? <span className="hint">Required. Kept as their consent record.</span>
                <textarea name="evidence" required rows={2} placeholder="Asked to join at our stall at the 12 Jan market" />
              </label>
              <div>
                <button className="primary">Add contact</button>
              </div>
            </form>
          </section>

          <section className="panel">
            <CardHead code="03" title="Import a CSV">
              Columns: name, email, consent_source. A header row is optional. People who unsubscribed before are skipped.
            </CardHead>
            <form action={importContactsAction} className="stack">
              <label>
                CSV file
                <input name="file" type="file" accept=".csv,text/csv" />
              </label>
              <label>
                How did they agree? <span className="hint">Used for rows with no consent_source.</span>
                <textarea name="evidence" rows={2} placeholder="Customers who ticked “Send me news” at checkout" />
              </label>
              <label className="check small">
                <input type="checkbox" name="agreed" required />
                These people agreed to get email from me, and I can show how if asked.
              </label>
              <div>
                <button className="primary">Import</button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </>
  );
}
