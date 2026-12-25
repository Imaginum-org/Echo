import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "@fontsource-variable/inter";
import "./globals.css";
import { EchoMark, HelpIcon } from "./icons";
import { Nav } from "./nav";

export const metadata: Metadata = {
  title: { default: "Echo", template: "%s · Echo" },
  description: "Echo writes, schedules and publishes your posts from your own material, and answers the people who write to you.",
  applicationName: "Echo",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#111723" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <aside className="sidebar">
            <Link href="/" className="brandmark" aria-label="Echo home">
              <EchoMark />
              Echo
            </Link>
            <div className="nav-label">Workspace</div>
            <Nav />
            <div className="sidebar-foot">
              <span className="live">Running on this computer</span>
              <a href="https://github.com/Imaginum-org/Echo#readme" target="_blank" rel="noreferrer">
                <HelpIcon />
                Help and setup guide
              </a>
            </div>
          </aside>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
