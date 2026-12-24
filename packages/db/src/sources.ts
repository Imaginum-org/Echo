import type { Db } from "./client";

export interface Source {
  id: number;
  kind: "text" | "url";
  title: string;
  url: string | null;
  content: string;
  created_at: Date;
}

export const EMBED_DIM = 768;

const vec = (v: number[]) => `[${v.join(",")}]`;

export async function insertSource(
  db: Db,
  s: { kind: Source["kind"]; title: string; url?: string; content: string },
): Promise<Source> {
  const { rows } = await db.query<Source>(
    `INSERT INTO sources (kind, title, url, content) VALUES ($1, $2, $3, $4)
     ON CONFLICT (url) WHERE url IS NOT NULL DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content
     RETURNING *`,
    [s.kind, s.title, s.url ?? null, s.content],
  );
  const src = rows[0];
  if (!src) throw new Error("Could not save source");
  await db.query("DELETE FROM chunks WHERE source_id = $1", [src.id]);
  return src;
}

export async function insertChunks(
  db: Db,
  sourceId: number,
  chunks: { content: string; embedding: number[] }[],
): Promise<void> {
  for (const [i, c] of chunks.entries()) {
    if (c.embedding.length !== EMBED_DIM) {
      throw new Error(`Embedding has ${c.embedding.length} dimensions; the database expects ${EMBED_DIM}.`);
    }
    await db.query("INSERT INTO chunks (source_id, position, content, embedding) VALUES ($1, $2, $3, $4::vector)", [
      sourceId,
      i,
      c.content,
      vec(c.embedding),
    ]);
  }
}

export async function searchChunks(
  db: Db,
  embedding: number[],
  k = 6,
): Promise<{ content: string; title: string; distance: number }[]> {
  const { rows } = await db.query<{ content: string; title: string; distance: number }>(
    `SELECT c.content, s.title, (c.embedding <=> $1::vector) AS distance
     FROM chunks c JOIN sources s ON s.id = c.source_id
     ORDER BY c.embedding <=> $1::vector LIMIT $2`,
    [vec(embedding), k],
  );
  return rows.map((r) => ({ ...r, distance: Number(r.distance) }));
}

export async function listSources(db: Db): Promise<(Omit<Source, "content"> & { chunks: number; chars: number })[]> {
  const { rows } = await db.query<Omit<Source, "content"> & { chunks: number; chars: number }>(
    `SELECT s.id, s.kind, s.title, s.url, s.created_at, length(s.content) AS chars,
            (SELECT count(*)::int FROM chunks c WHERE c.source_id = s.id) AS chunks
     FROM sources s ORDER BY s.created_at DESC`,
  );
  return rows;
}

export async function deleteSource(db: Db, id: number): Promise<void> {
  await db.query("DELETE FROM sources WHERE id = $1", [id]);
}
