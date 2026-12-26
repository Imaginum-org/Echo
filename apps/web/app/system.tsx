import { getSettings } from "@mkt/db";
import { DateTime } from "luxon";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Clock } from "./clock";
import { HelpIcon } from "./icons";
import { aiReachable, db, load } from "@/lib/server";

const HELP_URL = "https://github.com/Imaginum-org/Echo#readme";

function Row({ label, children, warn }: { label: string; children: ReactNode; warn?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={warn ? "warn" : undefined}>{children}</dd>
    </div>
  );
}

function Help() {
  return (
    <a href={HELP_URL} target="_blank" rel="noreferrer">
      <HelpIcon />
      Help and setup guide
    </a>
  );
}

/** The foot of the sidebar: what's due, what needs the owner, and whether the AI model and database work. */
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
    <section className="sys" aria-label="Status">
      <dl>
        {ok && (
          <>
            <Row label="Next 24 hours">
              {res.data.due} {res.data.due === 1 ? "post" : "posts"}
            </Row>
            <Row label="Need you" warn={res.data.needs > 0}>
              {res.data.needs}
            </Row>
          </>
        )}
        <Row label="AI model" warn={!ai}>
          {ai ? "Ready" : "Not running"}
        </Row>
        {!ok && (
          <Row label="Database" warn>
            Not running
          </Row>
        )}
        <Row label={`Time in ${timezone.split("/").pop()!.replace(/_/g, " ")}`}>
          <Clock timezone={timezone} initial={initial} />
        </Row>
      </dl>
      <Help />
    </section>
  );
}

/** Shown while the status loads. */
export function SystemPending() {
  return (
    <section className="sys" aria-label="Status">
      <dl>
        <Row label="AI model">…</Row>
      </dl>
      <Help />
    </section>
  );
}
