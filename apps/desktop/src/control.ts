/**
 * A tiny control endpoint for the dashboard, on 127.0.0.1 only. The Settings page calls POST /restart after
 * saving so the desktop app restarts the services with the new settings. Every request needs the random token
 * the app passes to the dashboard in ECHO_CONTROL_TOKEN, and a Host header naming this address (which stops
 * web pages from reaching it through DNS rebinding).
 */
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export interface ControlHandlers {
  restart(): void;
  status(): Record<string, unknown>;
}

export interface Control {
  url: string;
  close(): Promise<void>;
}

function tokenOk(req: IncomingMessage, token: string): boolean {
  const got = Buffer.from(String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

export function startControl(token: string, handlers: ControlHandlers): Promise<Control> {
  let host = "";
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (req.headers.host !== host) return send(421, { error: "wrong host" });
    if (!tokenOk(req, token)) return send(401, { error: "unauthorized" });
    const path = new URL(req.url ?? "/", `http://${host}`).pathname;
    if (req.method === "POST" && path === "/restart") {
      send(202, { ok: true });
      setImmediate(() => handlers.restart());
      return;
    }
    if (req.method === "GET" && path === "/status") return send(200, handlers.status());
    send(404, { error: "not found" });
  });
  server.requestTimeout = 5000;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port: 0, host: "127.0.0.1" }, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      host = `127.0.0.1:${port}`;
      resolve({
        url: `http://${host}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
