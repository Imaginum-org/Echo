import type { ReactNode } from "react";
import { PLATFORM_LABEL } from "@mkt/core";
import type { Platform } from "@mkt/db";

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {description && <p className="lead">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

/** Nothing here yet: one sky-blue sheet that says what will appear and what to do. */
export function EmptyState({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

/** A platform's name, with a small sheet in the shape of its posts (landscape, 4:5 or 9:16). */
export function PlatformBadge({ platform }: { platform: Platform }) {
  return (
    <span className={`platform p-${platform}`}>
      <i aria-hidden="true" />
      {PLATFORM_LABEL[platform] ?? platform}
    </span>
  );
}

/** The shape a platform's posts take: Shorts are 9:16, Instagram cards 4:5, everything else a landscape link card. */
const posterShape = (platform: Platform) => (platform === "youtube" ? "tall" : platform === "instagram" ? "port" : "wide");

/** A post's time, set on a poster in its platform's real proportions. */
export function Poster({ platform, time }: { platform: Platform; time: string }) {
  const shape = posterShape(platform);
  return (
    <time className={`poster ${shape}`}>
      {shape === "wide" ? (
        time
      ) : (
        <>
          <span className="sr-only">{time}</span>
          {time.split(":").map((part, i) => (
            <span key={i} aria-hidden="true">
              {part}
            </span>
          ))}
        </>
      )}
    </time>
  );
}

export function CardHead({ title, children, aside }: { title: string; children?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="card-head">
      <div>
        <h2>{title}</h2>
        {children && <p>{children}</p>}
      </div>
      {aside}
    </div>
  );
}

/** A key number, inside <div className="stats">. `tone` colours the sheet: ok sky, needs pink, bad red. */
export function Stat({ label, value, tone, unit, detail }: { label: string; value: number; tone?: "ok" | "needs" | "bad"; unit?: string; detail?: ReactNode }) {
  return (
    <div className={tone ? `stat ${tone}` : "stat"}>
      <div className="k">{label}</div>
      <div className="v">
        {value.toLocaleString("en-US")}
        {unit && <span className="unit">{unit}</span>}
      </div>
      {detail && <div className="d">{detail}</div>}
    </div>
  );
}

/** A small coloured square beside a state. The state is always written next to it too. */
export function Mark({ tone = "off" }: { tone?: "ok" | "wait" | "bad" | "off" }) {
  return <i className={`mark ${tone}`} aria-hidden="true" />;
}
