"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { NAV_GROUPS } from "./nav-items";

export function Nav() {
  const path = usePathname();
  const ref = useRef<HTMLElement>(null);

  // In the phone top bar the links scroll sideways: keep the current page's link in view.
  useEffect(() => {
    if (!window.matchMedia("(max-width: 900px)").matches) return;
    const current = ref.current?.querySelector<HTMLElement>('a[aria-current="page"]');
    current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [path]);

  return (
    <nav className="nav" aria-label="Main" ref={ref}>
      {NAV_GROUPS.map((group) => (
        <div key={group.label} className="nav-group">
          <div className="nav-label">{group.label}</div>
          {group.items.map(({ href, label, icon: Icon, no }) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link key={href} href={href} aria-current={active ? "page" : undefined}>
                <Icon />
                <span className="nav-text">{label}</span>
                <span className="nav-no" aria-hidden="true">
                  {no}
                </span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
