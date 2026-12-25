import { contactsToCsv } from "@mkt/core";
import { CONSENT_CHANNELS, listContacts } from "@mkt/db";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Every contact matching the page's search and channel, as a CSV file. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const channel = CONSENT_CHANNELS.find((c) => c === q.get("channel"));
  const contacts = [];
  for (let offset = 0; ; offset += 5000) {
    const page = await listContacts(db(), { q: q.get("q") ?? undefined, channel, limit: 5000, offset });
    contacts.push(...page);
    if (page.length < 5000) break;
  }
  const day = new Date().toISOString().slice(0, 10);
  return new Response(`\uFEFF${contactsToCsv(contacts)}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="echo-contacts-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
}
