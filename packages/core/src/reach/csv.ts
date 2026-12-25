import { isValidEmail, type ContactWithConsents } from "@mkt/db";
import type { ImportRow } from "./consent";

/** Splits CSV text into rows of fields (RFC 4180: quoted fields, "" escapes, CRLF or LF, a BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  // Excel in some locales saves with semicolons; use them when the first line has more of them.
  const firstLine = s.slice(0, s.search(/\r?\n|$/));
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export interface ParsedImport {
  rows: ImportRow[];
  errors: { line: number; message: string }[];
}

const HEADER: Record<string, keyof Omit<ImportRow, "line">> = {
  name: "name",
  "full name": "name",
  email: "email",
  "e-mail": "email",
  "email address": "email",
  consent_source: "consentSource",
  "consent source": "consentSource",
  consent: "consentSource",
};

/**
 * Reads an import file with the columns name, email and consent_source. A header row is optional;
 * without one the columns are taken in that order. Bad rows are reported by line number.
 */
export function parseContactsCsv(text: string, maxRows = 10_000): ParsedImport {
  const all = parseCsv(text);
  const errors: ParsedImport["errors"] = [];
  if (!all.length) return { rows: [], errors: [{ line: 1, message: "The file is empty." }] };
  const head = all[0]!.map((h) => h.trim().toLowerCase());
  const hasHeader = head.some((h) => h in HEADER);
  const index: Record<keyof Omit<ImportRow, "line">, number> = { name: 0, email: 1, consentSource: 2 };
  if (hasHeader) {
    index.name = -1;
    index.email = -1;
    index.consentSource = -1;
    head.forEach((h, i) => {
      const key = HEADER[h];
      if (key && index[key] === -1) index[key] = i;
    });
    if (index.email === -1) return { rows: [], errors: [{ line: 1, message: "There's no email column." }] };
  }
  const body = hasHeader ? all.slice(1) : all;
  if (body.length > maxRows) errors.push({ line: maxRows + (hasHeader ? 2 : 1), message: `Only the first ${maxRows} rows were read.` });
  const seen = new Set<string>();
  const rows: ImportRow[] = [];
  body.slice(0, maxRows).forEach((r, i) => {
    const line = i + (hasHeader ? 2 : 1);
    const get = (k: keyof typeof index) => (index[k] >= 0 ? (r[index[k]] ?? "").trim() : "");
    const email = get("email");
    if (!email) return errors.push({ line, message: "No email address." });
    if (!isValidEmail(email)) return errors.push({ line, message: `"${email.slice(0, 80)}" isn't an email address.` });
    const key = email.toLowerCase();
    if (seen.has(key)) return errors.push({ line, message: `${email} appears more than once; the first row was used.` });
    seen.add(key);
    rows.push({ line, name: get("name").slice(0, 200), email, consentSource: get("consentSource").slice(0, 300) });
  });
  return { rows, errors };
}

/** One CSV field, quoted when needed. Leading = + - @ are prefixed so spreadsheets don't run them as formulas. */
export function csvField(value: unknown): string {
  let s = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The export file: one row per contact with each channel's consent status. */
export function contactsToCsv(contacts: ContactWithConsents[]): string {
  const head = ["name", "email", "email_consent", "telegram_consent", "discord_consent", "source", "tags", "created_at"];
  const lines = contacts.map((c) => {
    const status = (ch: string) => c.consents.find((k) => k.channel === ch)?.status ?? "";
    return [c.name, c.email ?? "", status("email"), status("telegram"), status("discord"), c.source, c.tags.join(" "), c.created_at]
      .map(csvField)
      .join(",");
  });
  return `${head.join(",")}\r\n${lines.join("\r\n")}${lines.length ? "\r\n" : ""}`;
}
