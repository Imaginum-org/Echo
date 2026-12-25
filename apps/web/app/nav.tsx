"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookIcon, CalendarIcon, InboxIcon, LinkIcon, SlidersIcon } from "./icons";

const ITEMS = [
  { href: "/", label: "Queue", icon: CalendarIcon },
  { href: "/inbox", label: "Inbox", icon: InboxIcon },
  { href: "/brand", label: "Brand and schedule", icon: SlidersIcon },
  { href: "/sources", label: "Brand brain", icon: BookIcon },
  { href: "/connections", label: "Connections", icon: LinkIcon },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined}>
            <Icon />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
