import type { ReactNode } from "react";

/** Line icons drawn for Echo on a 24×24 grid: a 2px stroke in the text colour. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="i"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Queue: a calendar. */
export const CalendarIcon = () => (
  <Icon>
    <rect x="3.5" y="5" width="17" height="15.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h4M7.5 17h7" />
  </Icon>
);
/** Inbox: a speech bubble with a message in it. */
export const InboxIcon = () => (
  <Icon>
    <path d="M3.5 4.5h17v12H12L7.5 20.5V16.5H3.5zM8 9h8M8 12.5h5" />
  </Icon>
);
/** Brand and schedule: a paste-up brush. */
export const SlidersIcon = () => (
  <Icon>
    <path d="M4 4h16v6H4zM12 10v4M9.5 14h5v6.5h-5z" />
  </Icon>
);
/** Brand brain: an open book. */
export const BookIcon = () => (
  <Icon>
    <path d="M12 6.5C9.5 4.8 6.5 4.5 3.5 5v13.5c3-.5 6-.2 8.5 1.5 2.5-1.7 5.5-2 8.5-1.5V5c-3-.5-6-.2-8.5 1.5zM12 6.5V20" />
  </Icon>
);
/** Connections: a plug. */
export const LinkIcon = () => (
  <Icon>
    <path d="M8.5 3v5M15.5 3v5M5.5 8h13v3.5a6.5 6.5 0 0 1-13 0zM12 18v3.5" />
  </Icon>
);
export const CheckIcon = () => (
  <Icon>
    <path d="M4.5 12.5 9.5 17.5 19.5 7" />
  </Icon>
);
/** Something needs attention: a warning triangle. */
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
/** Run the next step: play, then a stop bar. */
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
/** Insights: a bar chart. */
export const ChartIcon = () => (
  <Icon>
    <path d="M4 20V12h4v8M10 20V4h4v16M16 20V9h4v11M3 20h18" />
  </Icon>
);
/** Settings: two sliders. */
export const GearIcon = () => (
  <Icon>
    <path d="M3.5 8h9M17.5 8h3M3.5 16h3M11.5 16h9" />
    <circle cx="15" cy="8" r="2.5" />
    <circle cx="9" cy="16" r="2.5" />
  </Icon>
);
/** Read the latest counts: two arrows in a circle. */
export const PulseIcon = () => (
  <Icon>
    <path d="M19.5 9A8 8 0 0 0 5 8.5M5 4v4.5h4.5M4.5 15A8 8 0 0 0 19 15.5M19 20v-4.5h-4.5" />
  </Icon>
);

/** The Echo mark (brand/BRAND.md), in one colour that follows the text. */
export function EchoMark() {
  return (
    <svg className="echo-mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M10 8H48V16H18V28H38V36H18V48H28V56H10ZM31.5 32a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0ZM21.5 52a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0ZM41.5 12a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0Z"
      />
    </svg>
  );
}
