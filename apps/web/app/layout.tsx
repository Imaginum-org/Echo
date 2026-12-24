import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";

export const metadata = { title: "Echo" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <strong>Echo</strong>
          <nav>
            <Link href="/">Queue</Link>
            <Link href="/inbox">Inbox</Link>
            <Link href="/brand">Brand and schedule</Link>
            <Link href="/sources">Brand brain</Link>
            <Link href="/connections">Connections</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
