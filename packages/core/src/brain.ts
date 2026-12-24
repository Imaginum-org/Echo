import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import { embed } from "@mkt/ai";
import { insertChunks, insertSource, searchChunks, type Db } from "@mkt/db";
import { chunkText } from "./text";

const USER_AGENT = "Echo/0.1 (self-hosted brand-brain reader)";

/** Saves text to the brand brain: splits it, embeds each chunk and stores the vectors. */
export async function addText(db: Db, title: string, content: string, url?: string) {
  const parts = chunkText(content);
  if (!parts.length) throw new Error("There's no text to add.");
  const vectors: number[][] = [];
  for (let i = 0; i < parts.length; i += 16) vectors.push(...(await embed(parts.slice(i, i + 16), "document")));
  const source = await insertSource(db, { kind: url ? "url" : "text", title, url, content });
  await insertChunks(
    db,
    source.id,
    parts.map((content, i) => ({ content, embedding: vectors[i] ?? [] })),
  );
  return { sourceId: source.id, chunks: parts.length };
}

export interface Readable {
  title: string;
  text: string;
  links: string[];
}

/** Fetches a page and keeps its main text, the way a reader view does. */
export async function fetchReadable(url: string): Promise<Readable | null> {
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  });
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return null;
  const dom = new JSDOM(await res.text(), { url: res.url });
  const doc = dom.window.document;
  const origin = new URL(res.url).origin;
  const links = [...doc.querySelectorAll("a[href]")]
    .map((a) => {
      try {
        const u = new URL((a as HTMLAnchorElement).href, res.url);
        u.hash = "";
        return u.origin === origin ? u.toString() : null;
      } catch {
        return null;
      }
    })
    .filter((u): u is string => Boolean(u));
  const article = new Readability(doc).parse();
  dom.window.close();
  const text = (article?.textContent ?? "").replace(/\n\s*\n\s*/g, "\n\n").trim();
  return { title: article?.title || res.url, text, links: [...new Set(links)] };
}

/** Reads a URL, and up to `maxPages` pages on the same site, into the brand brain. */
export async function addUrl(db: Db, start: string, maxPages = 1) {
  const limit = Math.min(Math.max(maxPages, 1), 25);
  const queue = [new URL(start).toString()];
  const seen = new Set(queue);
  const added: { url: string; title: string; chunks: number }[] = [];
  const skipped: string[] = [];
  while (queue.length && added.length + skipped.length < limit) {
    const url = queue.shift()!;
    try {
      const page = await fetchReadable(url);
      if (!page || page.text.length < 200) {
        skipped.push(url);
      } else {
        const { chunks } = await addText(db, page.title, page.text, url);
        added.push({ url, title: page.title, chunks });
        for (const link of page.links) {
          if (!seen.has(link) && !/\.(pdf|jpe?g|png|gif|svg|zip|mp4|webp)$/i.test(link)) {
            seen.add(link);
            queue.push(link);
          }
        }
      }
    } catch {
      skipped.push(url);
    }
    await new Promise((r) => setTimeout(r, 500)); // be gentle with the site
  }
  return { added, skipped };
}

export async function searchBrain(db: Db, query: string, k = 6) {
  const [vector] = await embed([query], "query");
  return vector ? searchChunks(db, vector, k) : [];
}
