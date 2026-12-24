import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MEDIA_NAME } from "@mkt/core";

/** Shows a saved image card on the dashboard (it runs on 127.0.0.1 only). */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const dir = process.env.MEDIA_DIR;
  if (!dir || !MEDIA_NAME.test(file)) return new Response("Not found", { status: 404 });
  try {
    const data = await readFile(join(dir, file));
    return new Response(new Uint8Array(data), { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
