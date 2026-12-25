import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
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
    { media: "(prefers-color-scheme: light)", color: "#fbfaf6" },
    { media: "(prefers-color-scheme: dark)", color: "#181914" },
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
              <span>
                <span className="wordmark">Echo</span>
                <span className="micro">Local · 127.0.0.1</span>
              </span>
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
