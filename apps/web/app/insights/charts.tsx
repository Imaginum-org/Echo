import type { LengthStat, TimeCell } from "@mkt/core";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hh = (h: number) => String(h).padStart(2, "0");
const x = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1)}×`;

/**
 * Cell colours: ink tints below your typical post, signal orange above it. Only theme variables, so
 * the dashboard theme decides the actual colours (light and dark).
 */
const STEPS = [
  { min: 2, label: "2× or more", bg: "var(--signal)" },
  { min: 1.5, label: "1.5× to 2×", bg: "color-mix(in srgb, var(--signal) 68%, transparent)" },
  { min: 1.15, label: "1.15× to 1.5×", bg: "color-mix(in srgb, var(--signal) 40%, transparent)" },
  { min: 0.87, label: "About typical", bg: "color-mix(in srgb, var(--signal) 16%, transparent)" },
  { min: 0.6, label: "0.6× to 0.87×", bg: "color-mix(in srgb, var(--ink) 13%, transparent)" },
  { min: 0, label: "Under 0.6×", bg: "color-mix(in srgb, var(--ink) 30%, transparent)" },
];
const step = (rel: number) => STEPS.find((s) => rel >= s.min) ?? STEPS[STEPS.length - 1]!;

const cellBase = {
  height: 26,
  padding: 0,
  border: "2px solid var(--paper-raised)",
  borderRadius: 3,
} as const;

/** Weekday × hour grid of how posts did against your typical post. A real table, so screen readers can read it. */
export function Heatmap({ cells, overall, timezone }: { cells: TimeCell[]; overall: number; timezone: string }) {
  const at = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c]));
  return (
    <div className="stack">
      <div className="table-wrap">
        <table style={{ tableLayout: "fixed", minWidth: 680, borderCollapse: "separate", borderSpacing: 0 }}>
          <caption className="sr-only">
            How posts did by weekday and hour ({timezone}), against your typical post. Empty cells had no posts.
          </caption>
          <thead>
            <tr>
              <th scope="col" style={{ width: 48, padding: "0 6px 6px 0", background: "none", border: 0 }}>
                <span className="sr-only">Day</span>
              </th>
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col" style={{ padding: "0 0 6px", background: "none", border: 0, textAlign: "center", letterSpacing: 0 }}>
                  <span aria-hidden="true">{h % 3 === 0 ? hh(h) : ""}</span>
                  <span className="sr-only">{hh(h)}:00</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WEEKDAYS.map((day, d) => (
              <tr key={day}>
                <th scope="row" style={{ padding: "0 8px 0 0", background: "none", border: 0 }}>
                  <span aria-hidden="true">{day}</span>
                  <span className="sr-only">{WEEKDAY_NAMES[d]}</span>
                </th>
                {Array.from({ length: 24 }, (_, h) => {
                  const c = at.get(`${d + 1}-${h}`);
                  if (!c) {
                    return (
                      <td key={h} style={{ ...cellBase, background: "transparent", boxShadow: "inset 0 0 0 1px var(--rule)" }}>
                        <span className="sr-only">No posts</span>
                      </td>
                    );
                  }
                  const rel = c.typical / overall;
                  const text = `${WEEKDAY_NAMES[d]} ${hh(h)}:00: ${x(rel)} your typical post, ${c.posts} post${c.posts === 1 ? "" : "s"}`;
                  return (
                    <td key={h} title={text} style={{ ...cellBase, background: step(rel).bg }}>
                      <span className="sr-only">{text}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row small muted" aria-hidden="true" style={{ gap: 14 }}>
        {[...STEPS].reverse().map((s) => (
          <span key={s.label} className="row" style={{ gap: 6 }}>
            <i style={{ display: "inline-block", width: 14, height: 14, borderRadius: 2, background: s.bg }} />
            {s.label}
          </span>
        ))}
        <span className="row" style={{ gap: 6 }}>
          <i style={{ display: "inline-block", width: 14, height: 14, borderRadius: 2, background: "transparent", boxShadow: "inset 0 0 0 1px var(--rule)" }} />
          No posts
        </span>
      </div>
      <details>
        <summary>Show as a table</summary>
        <div className="table-wrap" style={{ marginTop: 10 }}>
          <table>
            <caption className="sr-only">Posting times with posts, best first</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Hour</th>
                <th scope="col" className="num">Posts</th>
                <th scope="col" className="num">Against typical</th>
              </tr>
            </thead>
            <tbody>
              {[...cells]
                .sort((a, b) => b.typical - a.typical)
                .map((c) => (
                  <tr key={`${c.weekday}-${c.hour}`}>
                    <td>{WEEKDAY_NAMES[c.weekday - 1]}</td>
                    <td className="num">{hh(c.hour)}:00</td>
                    <td className="num right">{c.posts}</td>
                    <td className="num right">{x(c.typical / overall)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Horizontal bars of how posts of each length did, with the same numbers as a table. */
export function LengthBars({ stats, overall }: { stats: LengthStat[]; overall: number }) {
  const max = Math.max(...stats.map((s) => s.typical / overall), 1);
  const best = stats.reduce<LengthStat | undefined>((a, b) => (!a || b.typical > a.typical ? b : a), undefined);
  return (
    <div className="stack">
      {best && (
        <p className="sr-only">
          Best length: {best.label.toLowerCase()}, {x(best.typical / overall)} your typical post. The table below has every length.
        </p>
      )}
      <div className="stack" aria-hidden="true" style={{ gap: 10 }}>
        {stats.map((s) => {
          const rel = s.typical / overall;
          return (
            <div key={s.label} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 160px) 1fr minmax(96px, auto)", gap: 12, alignItems: "center" }}>
              <span className="small">{s.label}</span>
              <div className={s === best && stats.length > 1 ? "meter signal" : "meter"}>
                <i style={{ width: `${Math.max(2, (rel / max) * 100)}%` }} />
              </div>
              <span className="mono small" style={{ textAlign: "right" }}>
                {x(rel)} · {s.posts} post{s.posts === 1 ? "" : "s"}
              </span>
            </div>
          );
        })}
      </div>
      <details>
        <summary>Show as a table</summary>
        <div className="table-wrap" style={{ marginTop: 10 }}>
          <table>
            <caption className="sr-only">How posts did by length</caption>
            <thead>
              <tr>
                <th scope="col">Length</th>
                <th scope="col" className="num">Posts</th>
                <th scope="col" className="num">Against typical</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.label}>
                  <td>{s.label}</td>
                  <td className="num right">{s.posts}</td>
                  <td className="num right">{x(s.typical / overall)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
