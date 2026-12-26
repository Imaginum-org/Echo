import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import "@fontsource-variable/anybody/wdth.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "./globals.css";
import { EchoMark } from "./icons";
import { Nav } from "./nav";
import { SystemPending, SystemStatus } from "./system";

export const metadata: Metadata = {
  title: { default: "Echo", template: "%s · Echo" },
  description: "Echo writes, schedules and publishes your posts from your own material, and answers the people who write to you.",
  applicationName: "Echo",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0e3b2c" },
    { media: "(prefers-color-scheme: dark)", color: "#061d16" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      {/* Browser extensions (colour pickers, password managers) add attributes to <body> before React loads. */}
      <body suppressHydrationWarning>
        <div className="shell">
          <aside className="sidebar">
            <Link href="/" className="brandmark" aria-label="Echo home">
              <EchoMark />
              <span className="wordmark">echo</span>
            </Link>
            <Nav />
            <Suspense fallback={<SystemPending />}>
              <SystemStatus />
            </Suspense>
          </aside>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
