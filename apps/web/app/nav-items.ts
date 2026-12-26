import type { ComponentType } from "react";
import { BookIcon, CalendarIcon, ChartIcon, GearIcon, InboxIcon, LinkIcon, MailIcon, SlidersIcon, UsersIcon } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  icon: ComponentType;
}

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Every day",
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
