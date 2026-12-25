import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, type WriteStream } from "node:fs";
import { join } from "node:path";

/** Files grow to this size, then the old one is kept as <name>.old.log and a new one starts. */
const MAX_BYTES = 5 * 1024 * 1024;

export interface Log {
  file: string;
  line(text: string): void;
  close(): void;
}

const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);

/** An append-only log at <dir>/<name>.log with one rotation. Each line gets a timestamp. */
export function openLog(dir: string, name: string): Log {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.log`);
  let stream: WriteStream | undefined;
  let size = 0;
  const open = () => {
    try {
      size = existsSync(file) ? statSync(file).size : 0;
    } catch {
      size = 0;
    }
    if (size > MAX_BYTES) {
      const old = join(dir, `${name}.old.log`);
      try {
        rmSync(old, { force: true });
        renameSync(file, old);
        size = 0;
      } catch {
        // Another program has the file open: keep appending.
      }
    }
    stream = createWriteStream(file, { flags: "a" });
    stream.on("error", () => {
      stream = undefined;
    });
  };
  open();
  return {
    file,
    line(text: string) {
      const out = `${stamp()} ${text.replace(/\s+$/, "")}\n`;
      size += Buffer.byteLength(out);
      if (size > MAX_BYTES && stream) {
        stream.end();
        open();
      }
      stream?.write(out);
    },
    close() {
      stream?.end();
      stream = undefined;
    },
  };
}

/** Splits a stream of chunks into whole lines. */
export function lineSplitter(onLine: (line: string) => void): (chunk: Buffer | string) => void {
  let rest = "";
  return (chunk) => {
    rest += chunk.toString();
    const lines = rest.split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const l of lines) if (l.trim()) onLine(l);
    if (rest.length > 64 * 1024) {
      onLine(rest);
      rest = "";
    }
  };
}
