import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { MEDIA_NAME, parseRange, VIDEO_NAME } from "@mkt/core";

const notFound = () => new Response("Not found", { status: 404 });

/** Serves a Short's MP4, with range requests so the browser's player can seek. */
async function serveVideo(req: Request, path: string, head: boolean): Promise<Response> {
  const { size } = await stat(path);
  const base = {
    "content-type": "video/mp4",
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  const range = parseRange(req.headers.get("range"), size);
  if (range === "invalid") return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}` } });
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const headers = {
    ...base,
    "content-length": String(end - start + 1),
    ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
  };
  const body = head ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>);
  return new Response(body, { status: range ? 206 : 200, headers });
}

async function handle(req: Request, params: Promise<{ file: string }>, head: boolean): Promise<Response> {
  const { file } = await params;
  const dir = process.env.MEDIA_DIR;
  if (!dir) return notFound();
  try {
    if (VIDEO_NAME.test(file)) return await serveVideo(req, join(dir, file), head);
    if (!MEDIA_NAME.test(file)) return notFound();
    const data = await readFile(join(dir, file));
    return new Response(head ? null : new Uint8Array(data), {
      headers: { "content-type": "image/jpeg", "content-length": String(data.length), "cache-control": "no-store" },
    });
  } catch {
    return notFound();
  }
}

/** Shows a saved image card or Short video on the dashboard (it runs on 127.0.0.1 only). */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  return handle(req, params, false);
}

export async function HEAD(req: Request, { params }: { params: Promise<{ file: string }> }) {
  return handle(req, params, true);
}
