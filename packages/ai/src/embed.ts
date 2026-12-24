import { aiConfig } from "./config";

/**
 * Embeds text with Ollama's /api/embed. nomic-embed-text expects a task prefix:
 * "search_document" for stored text and "search_query" for what you search with.
 */
export async function embed(texts: string[], kind: "document" | "query"): Promise<number[][]> {
  if (!texts.length) return [];
  const cfg = aiConfig();
  const prefix = cfg.embedModel.startsWith("nomic-embed-text") ? `search_${kind}: ` : "";
  let res: Response;
  try {
    res = await fetch(new URL("/api/embed", cfg.embedURL), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.embedModel, input: texts.map((t) => prefix + t) }),
      signal: AbortSignal.timeout(5 * 60_000),
    });
  } catch {
    throw new Error(`Can't reach the embedding model at ${cfg.embedURL}. Is Ollama running?`);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    if (res.status === 404) throw new Error(`The model "${cfg.embedModel}" isn't downloaded. Run: ollama pull ${cfg.embedModel}`);
    throw new Error(`Embedding failed (${res.status}): ${body}`);
  }
  const data = (await res.json()) as { embeddings?: number[][] };
  if (!data.embeddings || data.embeddings.length !== texts.length) throw new Error("Embedding reply was incomplete");
  return data.embeddings;
}
