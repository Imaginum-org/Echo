import type { ReactNode } from "react";

/**
 * Line icons drawn for Echo on a 24×24 grid: 1.6px stroke in the text colour, square ends and mitred
 * corners, so they read like symbols on a wiring diagram or a control panel.
 */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="i"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Queue: a timetable. */
export const CalendarIcon = () => (
  <Icon>
    <rect x="3.5" y="5" width="17" height="15.5" />
    <path d="M3.5 9.5h17M8 3v3.5M16 3v3.5M7 13h2.5M7 16.5h2.5M12 13h5M12 16.5h5" />
  </Icon>
);
/** Inbox: a signal arriving into a tray. */
export const InboxIcon = () => (
  <Icon>
    <path d="M12 3.5v7.5M8.8 8 12 11.2 15.2 8" />
    <path d="M3.5 13.5h5l1.3 2.5h4.4l1.3-2.5h5V20h-17z" />
  </Icon>
);
/** Brand and schedule: three faders on a mixing desk. */
export const SlidersIcon = () => (
  <Icon>
    <path d="M6 3.5V12M6 16v4.5M12 3.5v3M12 10.5v10M18 3.5v8M18 15.5v5" />
    <rect x="4" y="12" width="4" height="4" />
    <rect x="10" y="6.5" width="4" height="4" />
    <rect x="16" y="11.5" width="4" height="4" />
  </Icon>
);
/** Brand brain: a data store. */
export const BookIcon = () => (
  <Icon>
    <ellipse cx="12" cy="6" rx="7.5" ry="2.5" />
    <path d="M4.5 6v12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5V6" />
    <path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" />
  </Icon>
);
/** Connections: one source wired out to several outputs. */
export const LinkIcon = () => (
  <Icon>
    <rect x="2.5" y="10" width="4" height="4" />
    <rect x="17.5" y="3.5" width="4" height="4" />
    <rect x="17.5" y="16.5" width="4" height="4" />
    <path d="M6.5 12H12M12 5.5v13M12 5.5h5.5M12 18.5h5.5" />
  </Icon>
);
export const CheckIcon = () => (
  <Icon>
    <path d="M4.5 12.5 9.5 17.5 19.5 7" />
  </Icon>
);
/** Kept under its old name: now a transmitter, used for suggested replies (no sparkles). */
export const SparkIcon = () => (
  <Icon>
    <path d="M12 11.5v9M9 20.5h6" />
    <rect x="11" y="8.5" width="2" height="2" />
    <path d="M8.5 6a5 5 0 0 0 0 7M15.5 6a5 5 0 0 1 0 7M5.7 3.3a9 9 0 0 0 0 12.4M18.3 3.3a9 9 0 0 1 0 12.4" />
  </Icon>
);
/** Fault: a hazard triangle. */
export const AlertIcon = () => (
  <Icon>
    <path d="M12 3.5 21 19.5H3z" />
    <path d="M12 9.5v4.5M12 16.5v.5" />
  </Icon>
);
export const ExternalIcon = () => (
  <Icon>
    <path d="M13.5 4.5h6v6M19.5 4.5l-8 8M17 14v5.5H4.5V7H10" />
  </Icon>
);
/** Kept under its old name: now "run the next step" (play, then a stop bar). */
export const BoltIcon = () => (
  <Icon>
    <path d="M6 5v14l10-7z" />
    <path d="M19 5v14" />
  </Icon>
);
export const HelpIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.6a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2-2.4 3.6M12 16.8v.2" />
  </Icon>
);

/** Contacts: two people. */
export const UsersIcon = () => (
  <Icon>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 20v-1a5.5 5.5 0 0 1 11 0v1" />
    <path d="M15.5 5.8a3 3 0 0 1 0 5.4M17.8 14.2A5.5 5.5 0 0 1 20.5 19v1" />
  </Icon>
);
/** Newsletter: an envelope. */
export const MailIcon = () => (
  <Icon>
    <rect x="3.5" y="5.5" width="17" height="13" />
    <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
  </Icon>
);
/** Insights: a trace on an oscilloscope screen. */
export const ChartIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" />
    <path d="M3.5 13h3l2-5 3 9 2.5-7 1.5 3h5" />
  </Icon>
);
/** Settings: a rotary control knob with its scale. */
export const GearIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="5.5" />
    <path d="M12 12 9.2 9.2" />
    <path d="M12 2.5v1.5M2.5 12H4M20 12h1.5M5.3 5.3l1 1M18.7 5.3l-1 1M5.3 18.7l1-1M18.7 18.7l-1-1" />
  </Icon>
);
/** A clock face, for times and schedules. */
export const ClockIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7v5l3.5 2" />
  </Icon>
);
/** Pulse: a signal on a wire, for "live" and activity. */
export const PulseIcon = () => (
  <Icon>
    <path d="M2.5 12h5l2-5 3 10 2-5h7" />
  </Icon>
);

/**
 * The Echo mark, "the trace E" (brand/BRAND.md): three signal traces off one bus, each ending in a node.
 * It follows the text colour; only the top (live) node is orange.
 */
export function EchoMark() {
  return (
    <svg className="echo-mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M10 8H48V16H18V28H38V36H18V48H28V56H10ZM31.5 32a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0ZM21.5 52a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0Z"
      />
      <path className="echo-mark-live" fill="var(--signal)" d="M41.5 12a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0Z" />
    </svg>
  );
}
