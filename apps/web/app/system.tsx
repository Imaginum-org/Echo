import { getSettings } from "@mkt/db";
import { DateTime } from "luxon";
import { connection } from "next/server";
import { Clock } from "./clock";
import { HelpIcon } from "./icons";
import { aiReachable, db, load } from "@/lib/server";

const HELP_URL = "https://github.com/Imaginum-org/Echo#readme";

function Row({ led, label, value, tone, live }: { led: string; label: string; value: string; tone?: string; live?: boolean }) {
  return (
    <div className="sys-row">
      <dt>
        <i className={`led ${led}${live ? " live" : ""}`} aria-hidden="true" /> {label}
      </dt>
      <dd className={tone}>{value}</dd>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The sidebar's system block: database, AI model, what's due and what needs the owner. */
export async function SystemStatus() {
  await connection();
  const [res, ai] = await Promise.all([
    load(async () => {
      const settings = await getSettings(db());
      const { rows } = await db().query<{ due: number; needs: number }>(
        `SELECT
           (SELECT count(*)::int FROM posts
             WHERE status IN ('drafting','pending_review','needs_attention','approved')
               AND slot_at >= now() AND slot_at < now() + interval '24 hours') AS due,
           (SELECT count(*)::int FROM posts WHERE status = 'needs_attention')
             + (SELECT count(*)::int FROM inbox WHERE status = 'needs_attention') AS needs`,
      );
      return { timezone: settings.timezone, due: rows[0]?.due ?? 0, needs: rows[0]?.needs ?? 0 };
    }),
    aiReachable(),
  ]);
  const ok = res.error === null;
  const timezone = ok ? res.data.timezone : "UTC";
  const initial = DateTime.now().setZone(timezone).toFormat("HH:mm");
  return (
    <section className="sys" aria-label="System status">
      <div className="sys-head">
        <div>
          <span className="micro">System</span>
        </div>
        <div>
          <Clock timezone={timezone} initial={initial} />
          <span className="sys-zone" title="Time zone of your posting schedule">
            {timezone}
          </span>
        </div>
      </div>
      <dl className="sys-rows">
        <Row led={ok ? "ok" : "bad"} label="Database" value={ok ? "OK" : "Fault"} tone={ok ? undefined : "bad"} />
        <Row led={ai ? "ok" : "bad"} label="AI model" value={ai ? "OK" : "Offline"} tone={ai ? undefined : "bad"} />
        {ok && (
          <>
            <Row led={res.data.due ? "signal" : "off"} label="Due in 24 h" value={pad(res.data.due)} />
            <Row led={res.data.needs ? "wait" : "off"} label="Needs you" value={pad(res.data.needs)} tone={res.data.needs ? "warn" : undefined} live={res.data.needs > 0} />
          </>
        )}
      </dl>
      <a href={HELP_URL} target="_blank" rel="noreferrer">
        <HelpIcon />
        Help and setup guide
      </a>
    </section>
  );
}

/** Shown while the system block loads. */
export function SystemPending() {
  return (
    <section className="sys" aria-label="System status">
      <div className="sys-head">
        <span className="micro">System</span>
        <span className="sys-clock" aria-hidden="true">
          --:--
        </span>
      </div>
      <dl className="sys-rows">
        <Row led="off" label="Database" value="…" />
        <Row led="off" label="AI model" value="…" />
      </dl>
      <a href={HELP_URL} target="_blank" rel="noreferrer">
        <HelpIcon />
        Help and setup guide
      </a>
    </section>
  );
}
