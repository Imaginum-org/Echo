import type { ReactNode } from "react";
import { PLATFORM_LABEL } from "@mkt/core";
import type { Platform } from "@mkt/db";
import { Flap } from "./flap";
import { pageCode } from "./nav-items";

/**
 * The page title plate. Above the title sits a ruler with the page's panel number and group from the
 * sidebar ("01 / Run"), found from the title. Pass `code` to set it yourself.
 */
export function PageHeader({ title, description, actions, code }: { title: string; description?: ReactNode; actions?: ReactNode; code?: string }) {
  const found = pageCode(title);
  const label = code ?? (found ? `${found.no} / ${found.group}` : undefined);
  return (
    <header className="page-head">
      <div className="page-code" aria-hidden="true">
        {label && <span>{label}</span>}
      </div>
      <div>
        <h1>{title}</h1>
        {description && <p className="lead">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function EmptyState({ icon, title, children, actions }: { icon: ReactNode; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="panel empty">
      <div className="icon">{icon}</div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function PlatformBadge({ platform }: { platform: Platform }) {
  return (
    <span className={`platform p-${platform}`}>
      <i aria-hidden="true" />
      {PLATFORM_LABEL[platform] ?? platform}
    </span>
  );
}

/** A panel heading with an optional mono section code ("01") before the title. */
export function CardHead({ title, children, aside, code }: { title: string; children?: ReactNode; aside?: ReactNode; code?: string }) {
  return (
    <div className="card-head">
      <div>
        <h2>
          {code && (
            <span className="card-code" aria-hidden="true">
              {code}
            </span>
          )}
          {title}
        </h2>
        {children && <p>{children}</p>}
      </div>
      {aside}
    </div>
  );
}

/**
 * An instrument readout for a count: mono label with a status LED, and the number on split-flap tiles.
 * Use it inside <div className="stats">. `tone` lights the LED and colours the digits.
 */
export function Stat({ label, value, tone, unit, detail }: { label: string; value: number; tone?: "ok" | "warn" | "bad" | "signal"; unit?: string; detail?: ReactNode }) {
  return (
    <div className={tone ? `stat ${tone}` : "stat"}>
      <div className="k">{label}</div>
      <div className="v">
        <Flap value={value} id={label} />
        {unit && <span className="unit">{unit}</span>}
      </div>
      {detail && <div className="d">{detail}</div>}
    </div>
  );
}

/** A status lamp: <Led tone="ok" />. Add `live` to make it blink. */
export function Led({ tone, live, label }: { tone?: "ok" | "wait" | "bad" | "signal" | "off"; live?: boolean; label?: string }) {
  return <i className={["led", tone, live && "live"].filter(Boolean).join(" ")} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}
