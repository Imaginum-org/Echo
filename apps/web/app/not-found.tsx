import Link from "next/link";
import { PageHeader } from "./ui";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" description="There's nothing at this address. Pick a page from the menu, or go back to the queue." />
      <div className="row">
        <Link className="btn primary" href="/">
          Open the queue
        </Link>
      </div>
    </>
  );
}
