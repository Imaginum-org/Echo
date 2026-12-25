/**
 * The settings Echo reads from its .env file, worked out from .env.example: its "# ── Title ──" lines are the
 * sections, the comment lines above a key are its help text, and "# KEY=value" lines are optional keys.
 * Reading the example file (instead of a fixed list) keeps this page in step as new platforms are added.
 */

export type FieldKind = "text" | "url" | "number" | "boolean" | "choice";

export interface Field {
  key: string;
  label: string;
  /** The value in .env.example, shown as the placeholder. */
  example: string;
  /** Appears only commented out in .env.example. */
  optional: boolean;
  secret: boolean;
  kind: FieldKind;
  choices?: string[];
}

/** Keys that share one block of help text in .env.example. */
export interface Group {
  hint: string[];
  fields: Field[];
}

export interface Section {
  id: string;
  title: string;
  groups: Group[];
}

/** Keys this page edits in its own AI card, or that must never be edited here. */
export const MANAGED_KEYS = new Set([
  "DATABASE_URL",
  "APP_SECRET",
  "AI_BASE_URL",
  "AI_API_KEY",
  "AI_MODEL",
  "AI_NO_THINK",
  "EMBED_BASE_URL",
  "EMBED_MODEL",
]);

const SECTION_RE = /^#\s*[─━=-]{2,}\s*(.+?)\s*[─━=-]*\s*$/;
const COMMENTED_KEY_RE = /^#\s*([A-Z][A-Z0-9_]*)=(.*)$/;
const KEY_LINE_RE = /^([A-Z][A-Z0-9_]*)=(.*)$/;

/** Secrets are never shown or sent to the browser: only whether one is saved. */
export function isSecretKey(key: string): boolean {
  return /(TOKEN|SECRET|PASSWORD|PASS|API_KEY|PRIVATE_KEY|_KEY|WEBHOOK_URL|CREDENTIALS)$/.test(key) || /SECRET|PASSWORD/.test(key);
}

const WORDS: Record<string, string> = {
  url: "URL",
  uri: "URI",
  id: "ID",
  ids: "IDs",
  api: "API",
  ai: "AI",
  smtp: "SMTP",
  imap: "IMAP",
  mcp: "MCP",
  oauth: "OAuth",
  http: "HTTP",
  dm: "DM",
  ollama: "Ollama",
  telegram: "Telegram",
  discord: "Discord",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  instagram: "Instagram",
  threads: "Threads",
  meta: "Meta",
  youtube: "YouTube",
  google: "Google",
  resend: "Resend",
  tailscale: "Tailscale",
  claude: "Claude",
  anthropic: "Anthropic",
};

/** TELEGRAM_BOT_TOKEN -> "Telegram bot token". */
export function labelFor(key: string): string {
  const words = key.toLowerCase().split("_").filter(Boolean);
  return words
    .map((w, i) => WORDS[w] ?? (i === 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

function kindFor(key: string, example: string, hint: string[]): Pick<Field, "kind" | "choices"> {
  if (example === "true" || example === "false") return { kind: "boolean" };
  if (/(_PORT|_CHARS|_LIMIT|_MINUTES|_SECONDS|_HOURS|_DAYS)$/.test(key)) return { kind: "number" };
  // "public | unlisted | private" in the help text, with the example being one of them.
  for (const line of hint) {
    const m = /\b([a-z][a-z0-9-]*(?:\s*\|\s*[a-z][a-z0-9-]*)+)\b/.exec(line);
    if (m) {
      const choices = m[1]!.split("|").map((s) => s.trim());
      if (choices.includes(example)) return { kind: "choice", choices };
    }
  }
  if (/(_URL|_URI|_SERVICE)$/.test(key) || /^https?:\/\//.test(example)) return { kind: "url" };
  return { kind: "text" };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "section";

/** Parses .env.example text into sections. Keys in MANAGED_KEYS are left out, and so are empty sections. */
export function parseExample(text: string): Section[] {
  const sections: Section[] = [];
  const seen = new Set<string>();
  let section: Section | undefined;
  let hint: string[] = [];
  let group: Group | undefined;
  // Comment lines after the last key: help for the next key. Reset whenever a new block of comments starts.
  let afterKey = false;

  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    const sec = SECTION_RE.exec(line);
    if (sec) {
      section = { id: slug(sec[1]!), title: sec[1]!, groups: [] };
      sections.push(section);
      hint = [];
      group = undefined;
      afterKey = false;
      continue;
    }
    if (!section) continue;
    if (line === "") {
      hint = [];
      afterKey = false;
      group = undefined;
      continue;
    }
    const commented = COMMENTED_KEY_RE.exec(line);
    const active = commented ? undefined : KEY_LINE_RE.exec(line);
    const m = commented ?? active;
    if (m) {
      const key = m[1]!;
      const example = m[2]!.trim();
      if (!afterKey || !group) {
        group = { hint, fields: [] };
        section.groups.push(group);
        hint = [];
      }
      afterKey = true;
      if (seen.has(key) || MANAGED_KEYS.has(key)) continue;
      seen.add(key);
      group.fields.push({
        key,
        label: labelFor(key),
        example,
        optional: Boolean(commented),
        secret: isSecretKey(key),
        ...kindFor(key, example, group.hint),
      });
      continue;
    }
    if (line.startsWith("#")) {
      if (afterKey) {
        group = undefined;
        afterKey = false;
      }
      const textLine = line.replace(/^#\s?/, "").trimEnd();
      if (textLine) hint.push(textLine);
    }
  }
  for (const s of sections) s.groups = s.groups.filter((g) => g.fields.length);
  const ids = new Set<string>();
  for (const s of sections) {
    let id = s.id;
    for (let i = 2; ids.has(id); i++) id = `${s.id}-${i}`;
    s.id = id;
    ids.add(id);
  }
  return sections.filter((s) => s.groups.length);
}

/** Checks one submitted value. Returns the cleaned value, or throws with a message for the page. */
export function cleanValue(field: Field, raw: string): string {
  const value = raw.trim();
  if (value.length > 4000) throw new Error(`${field.label} is too long.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${field.label} can't contain line breaks or control characters.`);
  if (value === "") return value;
  switch (field.kind) {
    case "url": {
      let u: URL;
      try {
        u = new URL(value);
      } catch {
        throw new Error(`${field.label} must be a full address starting with https:// (or http://).`);
      }
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`${field.label} must start with https:// or http://.`);
      return value;
    }
    case "number":
      if (!/^\d{1,9}$/.test(value)) throw new Error(`${field.label} must be a whole number.`);
      return value;
    case "boolean":
      if (value !== "true" && value !== "false") throw new Error(`${field.label} must be true or false.`);
      return value;
    case "choice":
      if (!field.choices?.includes(value)) throw new Error(`${field.label} must be one of: ${field.choices?.join(", ")}.`);
      return value;
    default:
      return value;
  }
}
