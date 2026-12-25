import {
  formatWhen,
  lengthStats,
  LEARN_WINDOW_DAYS,
  metricsUnavailable,
  metricTotals,
  metricTotalsByPlatform,
  MIN_SLOT_RATIO,
  PLATFORM_LABEL,
  REPORT_HOUR,
  reportText,
  scorePosts,
  themeStats,
  timeCells,
  typicalScore,
  changeLabel,
  type LearningModel,
  type MetricTotals,
  type WeeklyReport,
} from "@mkt/core";
import type { LearningSettings, MetricsSyncStatus, Platform, PublishedPost, Settings, Suggestion } from "@mkt/db";
import { Flash } from "../flash";
import { ChartIcon, ExternalIcon, PulseIcon } from "../icons";
import { CardHead, EmptyState, Led, PageHeader, PlatformBadge, Stat } from "../ui";
import { Heatmap, LengthBars } from "./charts";

export const RANGES = [7, 30, 90] as const;

const fmt = (n: number) => n.toLocaleString("en-US");
const x = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1)}×`;
const label = (p: Platform) => PLATFORM_LABEL[p] ?? p;

function ago(iso: string | undefined, now: Date): string {
  if (!iso) return "never";
  const min = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function clip(text: string, n: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n - 1).trimEnd()}…` : flat;
}

/** Big counts as thousands, so the split-flap readout stays narrow. */
function StatCount({ label: k, value, previous, days }: { label: string; value: number; previous: number; days: number }) {
  const big = value >= 100_000;
  return (
    <Stat
      label={k}
      value={big ? Math.round(value / 1000) : value}
      unit={big ? "thousand" : undefined}
      detail={`${changeLabel(value, previous)} against the ${days} days before`}
    />
  );
}

function SyncCell({ status, now, unavailable }: { status?: MetricsSyncStatus; now: Date; unavailable?: string }) {
  if (unavailable) {
    return (
      <span className="row small muted" style={{ gap: 8 }}>
        <Led tone="off" /> No counts (see below)
      </span>
    );
  }
  if (!status) {
    return (
      <span className="row small muted" style={{ gap: 8 }}>
        <Led tone="off" /> Not read yet
      </span>
    );
  }
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="row small" style={{ gap: 8 }}>
        <Led tone={status.ok ? (status.warnings?.length ? "wait" : "ok") : "bad"} />
        {status.ok ? `Read ${ago(status.at, now)}` : `Failed ${ago(status.at, now)}`}
        {!status.ok && status.lastOkAt && <span className="muted">(last worked {ago(status.lastOkAt, now)})</span>}
      </span>
      {status.error && <span className="small" style={{ color: "var(--fault-ink)" }}>{clip(status.error, 220)}</span>}
      {status.warnings?.map((w) => (
        <span key={w} className="small muted">
          {w}
        </span>
      ))}
    </div>
  );
}

export interface InsightsData {
  days: number;
  now: Date;
  settings: Settings;
  learning: LearningSettings;
  /** Published posts in the range, and in the same length of time before it. */
  posts: PublishedPost[];
  previous: PublishedPost[];
  model: LearningModel;
  sync: Partial<Record<Platform, MetricsSyncStatus>>;
  pending: Suggestion[];
  decided: Suggestion[];
  report: WeeklyReport;
  tgReady: boolean;
}

type Action = (f: FormData) => void | Promise<void>;
export interface InsightsActions {
  sync: Action;
  apply: Action;
  dismiss: Action;
  sendReport: Action;
  saveLearning: Action;
}

/** Everything on the Insights page below the data loading. */
export function InsightsView({ data, actions, saved, error }: { data: InsightsData; actions: InsightsActions; saved?: string; error?: string }) {
  const { days, now, settings, learning, posts, previous, model, sync, pending, decided, report, tgReady } = data;

  // Each post is scored against its platform's median over the learning window, so ranges compare.
  const scored = scorePosts(posts, [...model.scored, ...posts]);
  const overall = typicalScore(scored.map((p) => p.score));
  const total = metricTotals(posts);
  const prevTotal = metricTotals(previous);
  const byPlatform = metricTotalsByPlatform(posts);
  const rangeThemes = new Map(themeStats(scored, learning).map((t) => [t.theme, t]));
  const learned = new Map(model.themes.map((t) => [t.theme, t]));
  const themeNames = [...new Set([...settings.themes.map((t) => t.name), ...rangeThemes.keys(), ...learned.keys()])];
  const cells = timeCells(scored, settings.timezone);
  const lengths = lengthStats(scored);
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, 5);

  const platforms = [
    ...new Set<Platform>([...byPlatform.keys(), ...(Object.keys(sync) as Platform[]), ...settings.schedule.map((s) => s.platform)]),
  ];
  const noCounts = platforms.filter((p) => metricsUnavailable(p));
  const measured = posts.filter((p) => p.metrics_at).length;

  return (
    <>
      <PageHeader
        title="Insights"
        description={
          <>
            How your posts do on each platform, what Echo has learned from them, and the changes it suggests. Counts come
            from each platform&apos;s official API: every 2 hours for a post&apos;s first 2 days, then daily for 2 weeks.
          </>
        }
        actions={
          <form action={actions.sync}>
            <input type="hidden" name="range" value={days} />
            <button>
              <PulseIcon /> Sync now
            </button>
          </form>
        }
      />
      <Flash saved={saved} error={error} />

      <nav className="tabs" aria-label="Time range">
        {RANGES.map((r) => (
          <a key={r} href={`/insights?range=${r}`} aria-current={r === days ? "page" : undefined}>
            Last {r} days
          </a>
        ))}
      </nav>

      <div className="stats">
        <Stat label="Posts published" value={posts.length} tone={posts.length ? "ok" : undefined} detail={`${changeLabel(posts.length, previous.length)} against the ${days} days before`} />
        <StatCount label="Likes" value={total.likes} previous={prevTotal.likes} days={days} />
        <StatCount label="Reposts" value={total.reposts + total.quotes} previous={prevTotal.reposts + prevTotal.quotes} days={days} />
        <StatCount label="Replies" value={total.replies} previous={prevTotal.replies} days={days} />
        {total.hasViews && <StatCount label="Views" value={total.views} previous={prevTotal.views} days={days} />}
      </div>

      {posts.length === 0 ? (
        <EmptyState icon={<ChartIcon />} title={`No posts published in the last ${days} days`}>
          Insights appear after your first posts go out and the next sync runs. The worker reads the counts every hour.
        </EmptyState>
      ) : (
        <div className="stack-lg">
          {measured === 0 && (
            <div className="alert alert-info" role="status">
              <PulseIcon />
              <div>
                No counts have been read for these posts yet. They appear after the next sync, which runs every hour while
                the worker is running. Choose <strong>Sync now</strong> to read them sooner.
              </div>
            </div>
          )}

          <section className="panel" aria-labelledby="by-platform">
            <CardHead title="By platform" code="01">
              Totals for posts published in the last {days} days, and the last time Echo read each platform.
            </CardHead>
            <div className="table-wrap">
              <table id="by-platform" style={{ minWidth: 760 }}>
                <thead>
                  <tr>
                    <th scope="col">Platform</th>
                    <th scope="col" className="num">Posts</th>
                    <th scope="col" className="num">Likes</th>
                    <th scope="col" className="num">Reposts</th>
                    <th scope="col" className="num">Replies</th>
                    <th scope="col" className="num">Views</th>
                    <th scope="col" style={{ minWidth: 250 }}>Counts</th>
                  </tr>
                </thead>
                <tbody>
                  {platforms.map((p) => {
                    const t: MetricTotals = byPlatform.get(p) ?? metricTotals([]);
                    const none = Boolean(metricsUnavailable(p));
                    const dash = (n: number) => (none || !t.measured ? "–" : fmt(n));
                    return (
                      <tr key={p}>
                        <td>
                          <PlatformBadge platform={p} />
                        </td>
                        <td className="num right">{t.posts}</td>
                        <td className="num right">{dash(t.likes)}</td>
                        <td className="num right">{dash(t.reposts + t.quotes)}</td>
                        <td className="num right">{dash(t.replies)}</td>
                        <td className="num right">{t.hasViews ? fmt(t.views) : "–"}</td>
                        <td>
                          <SyncCell status={sync[p]} now={now} unavailable={metricsUnavailable(p)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {noCounts.length > 0 && (
              <dl className="kv" style={{ marginTop: 14 }}>
                {noCounts.map((p) => (
                  <div key={p} style={{ display: "grid", gridTemplateColumns: "minmax(90px, 140px) 1fr", textAlign: "left" }}>
                    <dt>{label(p)}</dt>
                    <dd style={{ textAlign: "left", fontFamily: "inherit" }} className="small muted">
                      {metricsUnavailable(p)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className="panel" aria-labelledby="themes-h">
            <CardHead title="Themes" code="02">
              Each post is scored against your typical post on the same platform (1.0× = typical), so a big platform doesn&apos;t
              outweigh a small one. The planner multiplies each theme&apos;s weight by its learned multiplier, kept between{" "}
              {x(learning.minMultiplier)} and {x(learning.maxMultiplier)}, once the theme has {learning.minSamples} scored posts in
              the last {LEARN_WINDOW_DAYS} days.
            </CardHead>
            <div className="table-wrap">
              <table aria-labelledby="themes-h" style={{ minWidth: 600 }}>
                <thead>
                  <tr>
                    <th scope="col" id="themes-h">Theme</th>
                    <th scope="col" className="num">Posts</th>
                    <th scope="col" className="num">Against typical</th>
                    <th scope="col" className="num">Multiplier</th>
                    <th scope="col">Planner</th>
                  </tr>
                </thead>
                <tbody>
                  {themeNames.map((name) => {
                    const r = rangeThemes.get(name);
                    const l = learned.get(name);
                    const status = !learning.enabled
                      ? "Learning is off"
                      : l?.active
                        ? "Applied"
                        : `Needs ${l?.needed ?? learning.minSamples} more scored post${(l?.needed ?? learning.minSamples) === 1 ? "" : "s"}`;
                    return (
                      <tr key={name}>
                        <td>{name}</td>
                        <td className="num right">{r?.posts ?? 0}</td>
                        <td className="num right">{r ? x(r.relative) : "–"}</td>
                        <td className="num right">{l?.active && learning.enabled ? x(l.multiplier) : "1.0×"}</td>
                        <td>
                          <span className="row small" style={{ gap: 8 }}>
                            <Led tone={l?.active && learning.enabled ? (l.multiplier >= 1 ? "ok" : "wait") : "off"} />
                            {status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="small muted" style={{ margin: "12px 0 0" }}>
              One pick in ten goes to the theme used longest ago, so a theme with a low multiplier still gets tried and can recover.
            </p>
          </section>

          <section className="panel">
            <CardHead title="Best times" code="03">
              How posts did by weekday and hour, in your time zone ({settings.timezone}). Echo never moves a slot on its own unless
              you allow it below; it suggests the change instead.
            </CardHead>
            {cells.length ? (
              <Heatmap cells={cells} overall={overall} timezone={settings.timezone} />
            ) : (
              <p className="muted">The heatmap fills in once posts in this range have counts.</p>
            )}
          </section>

          <section className="panel">
            <CardHead title="Post length" code="04">
              How posts of each length did against your typical post.
            </CardHead>
            {lengths.length ? <LengthBars stats={lengths} overall={overall} /> : <p className="muted">No counted posts in this range yet.</p>}
          </section>

          <section className="panel">
            <CardHead title="Top posts" code="05">
              The five posts that did best for their platform in the last {days} days.
            </CardHead>
            {top.length ? (
              <ol className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {top.map((p, i) => (
                  <li key={p.id} style={{ display: "grid", gridTemplateColumns: "28px 1fr", gap: 12, paddingBottom: 12, borderBottom: i < top.length - 1 ? "1px dashed var(--rule)" : 0 }}>
                    <span className="mono" style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.1, color: i === 0 ? "var(--signal-ink)" : "var(--ink-muted)" }}>
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="stack" style={{ gap: 6 }}>
                      <div className="row small muted" style={{ gap: 12 }}>
                        <PlatformBadge platform={p.platform} />
                        <span className="mono">{formatWhen(new Date(p.published_at), settings.timezone)}</span>
                        <span>{p.theme}</span>
                      </div>
                      <div>{clip(p.body, 220)}</div>
                      <div className="row small" style={{ gap: 14 }}>
                        <span className="tag signal">{x(p.score)} typical</span>
                        <span className="mono">
                          {fmt(p.likes ?? 0)} likes · {fmt(p.replies ?? 0)} replies · {fmt((p.reposts ?? 0) + (p.quotes ?? 0))} reposts
                          {p.views !== null ? ` · ${fmt(p.views)} views` : ""}
                        </span>
                        {p.external_url && (
                          <a className="link" href={p.external_url} target="_blank" rel="noreferrer">
                            Open <ExternalIcon />
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">No counted posts in this range yet.</p>
            )}
          </section>
        </div>
      )}

      <div className="grid2" style={{ alignItems: "start", marginTop: 18 }}>
        <section className="panel" style={{ alignSelf: "start" }}>
          <CardHead title="Suggestions" code="06">
            Changes to your schedule, from what Echo has learned. Nothing changes until you apply one.
          </CardHead>
          {!learning.enabled ? (
            <p className="muted">Learning is off, so Echo makes no suggestions. Turn it on in the learning settings below.</p>
          ) : pending.length ? (
            <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {pending.map((s) => (
                <li key={s.id} className="stack" style={{ gap: 8, paddingBottom: 12, borderBottom: "1px dashed var(--rule)" }}>
                  <strong>{s.title}</strong>
                  {s.detail && <span className="small muted">{s.detail}</span>}
                  <div className="row">
                    <form action={actions.apply}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="range" value={days} />
                      <button className="primary">Apply</button>
                    </form>
                    <form action={actions.dismiss}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="range" value={days} />
                      <button className="ghost">Dismiss</button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No suggestions right now. Echo suggests moving a slot when another posting time on the same platform does at least{" "}
              {x(MIN_SLOT_RATIO)} as well, with at least {learning.minSamples} scored posts at each time.
            </p>
          )}
          {decided.length > 0 && (
            <details style={{ marginTop: 14 }}>
              <summary>Earlier suggestions</summary>
              <ul className="stack small" style={{ listStyle: "none", padding: 0, margin: "10px 0 0", gap: 8 }}>
                {decided.map((s) => (
                  <li key={s.id} className="row" style={{ gap: 8, alignItems: "baseline" }}>
                    <span className={`pill ${s.status === "applied" ? "s-on" : "s-off"}`}>
                      {s.status === "applied" ? (s.decided_by === "auto" ? "Applied automatically" : "Applied") : s.status === "dismissed" ? "Dismissed" : "No longer applies"}
                    </span>
                    <span className="muted">{s.title}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>

        <section className="panel" style={{ alignSelf: "start" }}>
          <CardHead title="This week" code="07">
            The weekly report Echo sends to your Telegram every Monday from {String(REPORT_HOUR).padStart(2, "0")}:00 ({settings.timezone}).
            This preview covers the last 7 days.
          </CardHead>
          <div
            className="mono small"
            style={{ whiteSpace: "pre-wrap", background: "var(--paper-sunk)", border: "1px solid var(--rule)", borderRadius: 3, padding: "12px 14px", lineHeight: 1.6, overflowWrap: "anywhere" }}
          >
            {reportText(report)}
          </div>
          <form action={actions.sendReport} className="row" style={{ marginTop: 12 }}>
            <input type="hidden" name="range" value={days} />
            <button disabled={!tgReady}>Send it now</button>
            {!tgReady && <span className="small muted">Set TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_CHAT_ID in Settings to send it.</span>}
          </form>
        </section>
      </div>

      <form action={actions.saveLearning} className="panel stack" style={{ marginTop: 18 }}>
        <input type="hidden" name="range" value={days} />
        <CardHead title="Learning settings" code="08">
          How much Echo lets your results change what it plans. Counts are read either way.
        </CardHead>
        <label className="check">
          <input type="checkbox" name="enabled" defaultChecked={learning.enabled} /> Use what Echo learns to pick themes and suggest
          slot changes
        </label>
        <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <label>
            Posts needed before a theme or time counts
            <input type="number" name="minSamples" min={2} max={100} step={1} defaultValue={learning.minSamples} />
            <span className="hint">Fewer posts react faster but are noisier.</span>
          </label>
          <label>
            Lowest theme multiplier
            <input type="number" name="minMultiplier" min={0.1} max={1} step={0.1} defaultValue={learning.minMultiplier} />
            <span className="hint">A theme that does badly still gets at least this share.</span>
          </label>
          <label>
            Highest theme multiplier
            <input type="number" name="maxMultiplier" min={1} max={10} step={0.1} defaultValue={learning.maxMultiplier} />
            <span className="hint">A theme that does well gets at most this much more.</span>
          </label>
        </div>
        <label className="check">
          <input type="checkbox" name="autoApplySlots" defaultChecked={learning.autoApplySlots} /> Apply slot suggestions
          automatically
        </label>
        <p className="small muted" style={{ margin: "-6px 0 0 27px" }}>
          Only on the Full auto level{settings.autopilot === "full_auto" ? "" : " (you're not on it now)"}. At most one change a week,
          and you get a Telegram message each time.
        </p>
        <div className="row">
          <button>Save learning settings</button>
        </div>
      </form>
    </>
  );
}
