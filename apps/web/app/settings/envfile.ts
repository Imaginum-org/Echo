/**
 * Reads and edits .env files without losing anything: comments, blank lines, unknown keys and their order
 * stay as they are, and only the lines for keys being changed are rewritten. Plain TypeScript with no
 * dependencies, so the desktop app's main process uses it too.
 *
 * The syntax matches what Node's --env-file and process.loadEnvFile accept: KEY=value, an optional
 * "export " prefix, values in '…', "…" (with \n escapes) or `…` quotes, which may span lines, and
 * " #" comments after unquoted values.
 */

export const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface Entry {
  /** The key, for a line that sets one (not for comments or blank lines). */
  key?: string;
  value?: string;
  /** The original source lines of this entry (more than one for a multi-line quoted value). */
  lines: string[];
}

const ASSIGN_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s?(.*)$/;

function tokenize(text: string): Entry[] {
  const src = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (src.length && src[src.length - 1] === "") src.pop();
  const out: Entry[] = [];
  for (let i = 0; i < src.length; i++) {
    const line = src[i]!;
    const m = ASSIGN_RE.exec(line);
    if (!m) {
      out.push({ lines: [line] });
      continue;
    }
    const key = m[1]!;
    let rest = m[2]!.trimStart();
    const lines = [line];
    const q = rest[0];
    if (q === '"' || q === "'" || q === "`") {
      // Quoted: find the closing quote, which may be on a later line.
      let body = rest.slice(1);
      let end = body.indexOf(q);
      while (end < 0 && i + 1 < src.length) {
        i++;
        lines.push(src[i]!);
        body += "\n" + src[i]!;
        end = body.indexOf(q);
      }
      if (end < 0) {
        // No closing quote anywhere: treat the line as an unquoted value, like Node does.
        out.push({ key, value: stripComment(rest), lines: [line] });
        i -= lines.length - 1;
        continue;
      }
      let value = body.slice(0, end);
      if (q === '"') value = value.replace(/\\n/g, "\n");
      out.push({ key, value, lines });
      continue;
    }
    out.push({ key, value: stripComment(rest), lines });
  }
  return out;
}

/** Node ends an unquoted value at the first "#", with or without a space before it. */
function stripComment(raw: string): string {
  const hash = raw.indexOf("#");
  return (hash >= 0 ? raw.slice(0, hash) : raw).trim();
}

/** Parses .env text into key/value pairs. A key set twice takes its last value. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of tokenize(text)) if (e.key !== undefined) out[e.key] = e.value ?? "";
  return out;
}

/** Formats a value so parseEnv (and Node) read it back exactly. Throws for values no quoting can hold. */
export function formatValue(value: string): string {
  if (value === "") return "";
  if (/[\r\0]/.test(value)) throw new Error("Values can't contain carriage returns or null characters.");
  const plain = /^[^\s#"'`\\]+$/.test(value) && !value.includes("\n");
  if (plain) return value;
  if (!value.includes("'") && !value.includes("\n")) return `'${value}'`;
  if (!value.includes("`")) return `\`${value}\``;
  if (!value.includes('"') && !value.includes("\\n")) return `"${value.replace(/\n/g, "\\n")}"`;
  throw new Error("This value mixes every kind of quote, so it can't be saved in a .env file.");
}

/**
 * Returns `text` with each key in `updates` set: an existing line is rewritten in place, a key that only
 * appears commented out ("# KEY=…") is added just below that line, and any other key is appended at the
 * end. A null value empties the key but keeps its line.
 */
export function updateEnv(text: string, updates: Record<string, string | null>): string {
  for (const key of Object.keys(updates)) if (!KEY_RE.test(key)) throw new Error(`"${key}" isn't a valid setting name.`);
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const entries = tokenize(text);
  const done = new Set<string>();
  const render = (key: string) => `${key}=${formatValue(updates[key] ?? "")}`;

  const out: string[] = [];
  for (const e of entries) {
    if (e.key !== undefined && e.key in updates) {
      out.push(render(e.key));
      done.add(e.key);
    } else {
      out.push(...e.lines);
    }
  }
  // Keys that only appear as a commented example go right below the example.
  for (const key of Object.keys(updates)) {
    if (done.has(key)) continue;
    const idx = out.findIndex((l) => new RegExp(`^\\s*#\\s*(?:export\\s+)?${key}\\s*=`).test(l));
    if (idx >= 0) {
      out.splice(idx + 1, 0, render(key));
      done.add(key);
    }
  }
  const rest = Object.keys(updates).filter((k) => !done.has(k));
  if (rest.length) {
    while (out.length && out[out.length - 1]!.trim() === "") out.pop();
    if (out.length) out.push("");
    for (const key of rest) out.push(render(key));
  }
  return out.join(eol) + eol;
}
