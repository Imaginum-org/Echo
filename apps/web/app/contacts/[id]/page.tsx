import Link from "next/link";
import { notFound } from "next/navigation";
import { formatWhen } from "@mkt/core";
import { getConsents, getContact, getSettings, isSuppressed, listConsentEvents, type ConsentChannel } from "@mkt/db";
import { ErrorBox } from "../../error-box";
import { Flash } from "../../flash";
import { CardHead, PageHeader } from "../../ui";
import { deleteContactAction, unsubscribeContactAction, updateContactAction } from "../actions";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contact" };

const CHANNEL_LABEL: Record<ConsentChannel, string> = { email: "Email", telegram: "Telegram", discord: "Discord" };
const STATUS_LABEL = { pending: "Waiting to confirm", subscribed: "Subscribed", unsubscribed: "Unsubscribed" } as const;

export default async function ContactPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const [{ id }, { saved, error }] = await Promise.all([params, searchParams]);
  const res = await load(async () => {
    const contact = await getContact(db(), id);
    if (!contact) return null;
    const [settings, consents, events, suppressed] = await Promise.all([
      getSettings(db()),
      getConsents(db(), id),
      listConsentEvents(db(), id),
      contact.email ? isSuppressed(db(), contact.email) : Promise.resolve(false),
    ]);
    return { contact, settings, consents, events, suppressed };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;
  if (!res.data) notFound();
  const { contact, settings, consents, events, suppressed } = res.data;
  const tz = settings.timezone;
  const where = [
    contact.email,
    contact.telegram_user_id && `Telegram user ${contact.telegram_user_id}`,
    contact.discord_user_id && `Discord user ${contact.discord_user_id}`,
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        title={contact.name || contact.email || "Contact"}
        code="Contacts / Detail"
        description={
          <>
            {where.join(" · ")} · added {formatWhen(contact.created_at, tz)}
          </>
        }
        actions={
          <Link className="btn" href="/contacts">
            All contacts
          </Link>
        }
      />
      <Flash saved={saved} error={error} />

      <div className="stack-lg">
        <section className="panel">
          <CardHead code="01" title="Consent">
            What this person agreed to, per channel. Only a subscribed channel gets messages.
          </CardHead>
          {!consents.length ? (
            <p className="muted">No consent recorded, so Echo sends this person nothing.</p>
          ) : (
            <div className="list">
              {consents.map((k) => (
                <div key={k.channel}>
                  <strong>{CHANNEL_LABEL[k.channel]}</strong>
                  <span className={`pill s-${k.status}`}>{STATUS_LABEL[k.status]}</span>
                  <div className="stack" style={{ gap: 6 }}>
                    <span>{k.evidence}</span>
                    <span className="muted small">
                      Since {formatWhen(k.updated_at, tz)} · source: {k.source}
                    </span>
                    {k.status !== "unsubscribed" && (
                      <form action={unsubscribeContactAction} className="row">
                        <input type="hidden" name="id" value={contact.id} />
                        <input type="hidden" name="channel" value={k.channel} />
                        <input name="note" placeholder="Why (optional), such as “asked by email”" aria-label="Why" style={{ maxWidth: 320 }} />
                        <button className="danger">Unsubscribe</button>
                      </form>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {suppressed && (
            <div className="alert alert-info" role="note" style={{ marginTop: 14 }}>
              <div>This address is on the do-not-mail list. It gets no newsletter until the person signs up again on your form and confirms.</div>
            </div>
          )}
        </section>

        <section className="panel">
          <CardHead code="02" title="Consent history">
            Every change, newest first. This log is never edited.
          </CardHead>
          <ul className="divided">
            {events.map((e) => (
              <li key={e.id} className="row" style={{ alignItems: "baseline" }}>
                <span className="mono small" style={{ minWidth: 140 }}>
                  {formatWhen(e.at, tz)}
                </span>
                <span className={`pill s-${e.status}`}>
                  {CHANNEL_LABEL[e.channel]} · {e.status}
                </span>
                <span>{e.evidence}</span>
                <span className="muted small">({e.source})</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <CardHead code="03" title="Details" />
          <form action={updateContactAction} className="stack">
            <input type="hidden" name="id" value={contact.id} />
            <div className="grid2">
              <label>
                Name
                <input name="name" defaultValue={contact.name} />
              </label>
              <label>
                Tags <span className="hint">Comma-separated</span>
                <input name="tags" defaultValue={contact.tags.join(", ")} />
              </label>
            </div>
            <div>
              <button>Save</button>
            </div>
          </form>
        </section>

        <section className="panel">
          <CardHead code="04" title="Delete this contact">
            Removes their name, address, IDs and consent history. A one-way hash of their email stays on the do-not-mail list, so an
            import can&apos;t add them back by mistake.
          </CardHead>
          <form action={deleteContactAction} className="row">
            <input type="hidden" name="id" value={contact.id} />
            <label className="check small">
              <input type="checkbox" name="confirm" required />
              Delete {contact.name || contact.email || "this contact"} for good
            </label>
            <button className="danger">Delete contact</button>
          </form>
        </section>
      </div>
    </>
  );
}
