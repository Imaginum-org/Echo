import type { ComponentType } from "react";
import { BookIcon, CalendarIcon, ChartIcon, GearIcon, InboxIcon, LinkIcon, MailIcon, SlidersIcon, UsersIcon } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  icon: ComponentType;
  /** Two-digit panel number shown in the sidebar and above the page title. */
  no: string;
}

const GROUPS: { label: string; items: Omit<NavItem, "no">[] }[] = [
  {
    label: "Run",
    items: [
      { href: "/", label: "Queue", icon: CalendarIcon },
      { href: "/inbox", label: "Inbox", icon: InboxIcon },
      { href: "/insights", label: "Insights", icon: ChartIcon },
    ],
  },
  {
    label: "Audience",
    items: [
      { href: "/contacts", label: "Contacts", icon: UsersIcon },
      { href: "/newsletter", label: "Newsletter", icon: MailIcon },
    ],
  },
  {
    label: "Setup",
    items: [
      { href: "/brand", label: "Brand and schedule", icon: SlidersIcon },
      { href: "/sources", label: "Brand brain", icon: BookIcon },
      { href: "/connections", label: "Connections", icon: LinkIcon },
      { href: "/settings", label: "Settings", icon: GearIcon },
    ],
  },
];

let n = 0;
export const NAV_GROUPS: { label: string; items: NavItem[] }[] = GROUPS.map((g) => ({
  label: g.label,
  items: g.items.map((item) => ({ ...item, no: String(++n).padStart(2, "0") })),
}));

/** The panel number and group for a page title, when the title matches a sidebar entry. */
export function pageCode(title: string): { no: string; group: string } | undefined {
  for (const g of NAV_GROUPS) {
    const item = g.items.find((i) => i.label.toLowerCase() === title.toLowerCase());
    if (item) return { no: item.no, group: g.label };
  }
  return undefined;
}
