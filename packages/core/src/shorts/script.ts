/**
 * A YouTube Short is saved as plain text in the post body, so the reviewer can read and edit it
 * anywhere (dashboard, Telegram, MCP) and every existing check still works:
 *
 *   Title: <up to 100 characters>
 *
 *   On screen:
 *   1. <short line>
 *   2. <short line>
 *
 *   Description:
 *   <the description>
 *
 * The parser is lenient: if someone replaces it with plain text, it still finds a title, a few
 * lines for the screen and a description.
 */

export const SHORT_LIMITS = {
  title: 100,
  minBeats: 2,
  maxBeats: 4,
  /** Characters per on-screen line; longer lines get too small to read on a phone. */
  beat: 90,
  /** YouTube allows 5,000 bytes; this leaves room for #Shorts. */
  descriptionBytes: 4900,
} as const;

export interface ShortScript {
  title: string;
  beats: string[];
  description: string;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const chars = (s: string) => [...s].length;

/** The body text for a script. */
export function formatShortScript(s: ShortScript): string {
  const beats = s.beats.map((b, i) => `${i + 1}. ${clean(b)}`).join("\n");
  return `Title: ${clean(s.title)}\n\nOn screen:\n${beats}\n\nDescription:\n${s.description.trim()}`;
}

const TITLE = /^\s*title\s*:\s*(.*)$/im;
const ON_SCREEN = /^\s*on[- ]?screen(?:\s+text)?\s*:\s*(.*)$/im;
const DESCRIPTION = /^\s*description\s*:\s*(.*)$/im;
const BULLET = /^\s*(?:\d{1,2}[.)]|[-*•])\s*/;

function sentences(text: string): string[] {
  return (text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Reads a script back from the body. Never throws; missing parts come back empty. */
export function parseShortScript(body: string): ShortScript {
  const text = body.replace(/\r\n?/g, "\n").trim();
  const lines = text.split("\n");
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
  const t = at(TITLE);
  const o = at(ON_SCREEN);
  const d = at(DESCRIPTION);

  if (t === -1 && o === -1 && d === -1) {
    // Plain text: first line is the title, a few short sentences go on screen.
    const [first = "", ...rest] = lines;
    const restText = rest.join("\n").trim();
    const beats = sentences(restText || first)
      .filter((s) => chars(s) <= SHORT_LIMITS.beat)
      .slice(0, SHORT_LIMITS.maxBeats - 1);
    return { title: clean(first), beats, description: text };
  }

  const marks = [t, o, d].filter((i) => i >= 0).sort((a, b) => a - b);
  const sectionEnd = (start: number) => marks.find((m) => m > start) ?? lines.length;

  const title = t >= 0 ? clean(lines[t]!.match(TITLE)![1]!) : "";
  let beats: string[] = [];
  if (o >= 0) {
    const sameLine = lines[o]!.match(ON_SCREEN)![1]!.trim();
    beats = [sameLine, ...lines.slice(o + 1, sectionEnd(o))]
      .map((l) => clean(l.replace(BULLET, "")))
      .filter(Boolean);
  }
  let description = "";
  if (d >= 0) {
    const sameLine = lines[d]!.match(DESCRIPTION)![1]!;
    description = [sameLine, ...lines.slice(d + 1, sectionEnd(d))].join("\n").trim();
  }
  return { title, beats, description };
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Problems with a Short's script, in the same plain style as the other rule checks. */
export function shortIssues(body: string): string[] {
  const s = parseShortScript(body);
  const issues: string[] = [];
  if (!s.title) issues.push('The Short has no title. Start the post with "Title: ...".');
  else if (chars(s.title) > SHORT_LIMITS.title) {
    issues.push(`The title is ${chars(s.title)} characters; YouTube allows ${SHORT_LIMITS.title}.`);
  }
  if (s.beats.length < SHORT_LIMITS.minBeats || s.beats.length > SHORT_LIMITS.maxBeats) {
    issues.push(
      `The Short has ${s.beats.length} on-screen line(s); use ${SHORT_LIMITS.minBeats} to ${SHORT_LIMITS.maxBeats} under "On screen:".`,
    );
  }
  s.beats.forEach((b, i) => {
    if (chars(b) > SHORT_LIMITS.beat) {
      issues.push(`On-screen line ${i + 1} is ${chars(b)} characters; keep each under ${SHORT_LIMITS.beat} so it can be read.`);
    }
  });
  if (!s.description) issues.push('The Short has no description. Add one under "Description:".');
  else if (bytes(s.description) > SHORT_LIMITS.descriptionBytes) {
    issues.push(`The description is too long for YouTube (${bytes(s.description)} bytes; the limit is about ${SHORT_LIMITS.descriptionBytes}).`);
  }
  if (/[<>]/.test(`${s.title}${s.description}`)) issues.push("YouTube doesn't allow < or > in the title or description.");
  return issues;
}

/** Hashtags written in the description become YouTube tags as well (without the #). */
export function shortTags(description: string): string[] {
  return [...new Set((description.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.slice(1)))].filter(
    (t) => t.toLowerCase() !== "shorts",
  );
}

/** Title, description and tags for the upload. */
export function describeShort(body: string): { title: string; description: string; tags: string[] } {
  const s = parseShortScript(body);
  const description = s.description || s.beats.join("\n");
  return { title: s.title || s.beats[0] || "Short", description, tags: shortTags(description) };
}
