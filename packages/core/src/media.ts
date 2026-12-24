import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Where image cards are saved: data/media at the repository root, unless MEDIA_DIR says otherwise. */
export function mediaDir(env: NodeJS.ProcessEnv = process.env): string {
  // path.join rather than new URL(..., import.meta.url), so the dashboard's bundler doesn't try to resolve it.
  return env.MEDIA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "data", "media");
}

/** Only names the app makes itself: a UUID and .jpg. Anything else is refused. */
export const MEDIA_NAME = /^[0-9a-f-]{36}\.jpg$/;

export async function saveMedia(name: string, data: Buffer): Promise<string> {
  if (!MEDIA_NAME.test(name)) throw new Error(`Bad media file name: ${name}`);
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), data);
  return name;
}

/** The public address Instagram downloads an image from, or undefined when none is set up. */
export function mediaUrl(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const base = env.MEDIA_PUBLIC_URL?.trim().replace(/\/+$/, "");
  return base ? `${base}/media/${name}` : undefined;
}

/**
 * A tiny server that only serves saved image cards, for Tailscale Funnel to expose. It binds to
 * 127.0.0.1, answers GET and HEAD for /media/<uuid>.jpg, and nothing else, so exposing it publicly
 * doesn't expose the dashboard.
 */
export function startMediaServer(port: number, dir = mediaDir()): Promise<Server> {
  const server = createServer(async (req, res) => {
    const name = req.url?.match(/^\/media\/([^/?#]+)$/)?.[1];
    if ((req.method !== "GET" && req.method !== "HEAD") || !name || !MEDIA_NAME.test(name)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const data = await readFile(join(dir, name));
      res.writeHead(200, {
        "content-type": "image/jpeg",
        "content-length": data.length,
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
