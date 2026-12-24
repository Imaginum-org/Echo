import { countChars } from "./text";

export interface RuleOptions {
  maxChars: number;
  bannedWords: string[];
  maxHashtags: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Checks a draft against fixed rules. Returns the problems found; an empty list means it passes. */
export function checkRules(text: string, opts: RuleOptions): string[] {
  const issues: string[] = [];
  const t = text.trim();
  if (!t) return ["The post is empty."];
  const n = countChars(t);
  if (n > opts.maxChars) issues.push(`Too long: ${n} characters, the limit is ${opts.maxChars}.`);
  for (const word of opts.bannedWords.map((w) => w.trim()).filter(Boolean)) {
    if (new RegExp(`(^|\\W)${escape(word)}(\\W|$)`, "i").test(t)) issues.push(`Uses a banned word: "${word}".`);
  }
  const tags = t.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? [];
  if (tags.length > opts.maxHashtags) issues.push(`Has ${tags.length} hashtags; the limit is ${opts.maxHashtags}.`);
  if (/\[[^\]]*(insert|link|name|date|your)[^\]]*\]|\{\{|TODO|lorem ipsum/i.test(t)) {
    issues.push("Contains a placeholder that was never filled in.");
  }
  if (/\bas an ai\b|\blanguage model\b/i.test(t)) issues.push("Mentions being an AI.");
  const links = t.match(/https?:\/\/\S+/g) ?? [];
  if (links.length > 2) issues.push(`Has ${links.length} links; keep it to two at most.`);
  return issues;
}
