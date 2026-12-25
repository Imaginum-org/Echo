import Link from "next/link";
import { PageHeader } from "./ui";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" code="404 / No signal" description="Nothing is wired to this address yet. Pick a page from the menu, or go back to the queue." />
      <div className="scope" aria-hidden="true">
        <span className="scope-label">No signal</span>
      </div>
      <div className="row" style={{ marginTop: 18 }}>
        <Link className="btn primary" href="/">
          Open the queue
        </Link>
      </div>
    </>
  );
}
