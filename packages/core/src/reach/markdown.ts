/**
 * A small, safe Markdown renderer for newsletter issues. It knows headings, paragraphs, lists,
 * quotes, rules, links, bold, italic and inline code, and nothing else. All text is escaped, links
 * must be http(s) or mailto, and there are no images, so an issue never loads anything remote.
 */

export type MdStyles = Partial<Record<"h2" | "h3" | "p" | "ul" | "ol" | "li" | "blockquote" | "hr" | "a" | "code", string>>;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const SAFE_URL = /^(https?:\/\/|mailto:)[^\s<>"']+$/i;

export function isSafeUrl(url: string): boolean {
  return SAFE_URL.test(url.trim());
}

type Block =
  | { kind: "h"; level: 2 | 3; text: string }
  | { kind: "p"; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "hr" };

function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", text: para.join(" ") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (!t) {
      flush();
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (h) {
      flush();
      blocks.push({ kind: "h", level: h[1]!.length <= 2 ? 2 : 3, text: h[2]! });
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(t)) {
      flush();
      blocks.push({ kind: "hr" });
      continue;
    }
    if (t.startsWith(">")) {
      flush();
      const quote: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) quote.push(lines[i++]!.trim().replace(/^>\s?/, ""));
      i--;
      blocks.push({ kind: "quote", text: quote.join(" ") });
      continue;
    }
    const ul = /^[-*+]\s+(.*)$/;
    const ol = /^\d{1,3}[.)]\s+(.*)$/;
    if (ul.test(t) || ol.test(t)) {
      flush();
      const kind = ul.test(t) ? "ul" : "ol";
      const re = kind === "ul" ? ul : ol;
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i]!.trim();
        const m = cur.match(re);
        if (m) items.push(m[1]!);
        else if (cur && items.length && /^\s{2,}/.test(lines[i]!)) items[items.length - 1] += ` ${cur}`;
        else break;
        i++;
      }
      i--;
      blocks.push({ kind, items });
      continue;
    }
    para.push(t);
  }
  flush();
  return blocks;
}

/** Inline Markdown to HTML: escapes everything, then adds links, bold, italic and code. */
export function inlineHtml(text: string, styles: MdStyles = {}): string {
  const slots: string[] = [];
  const hold = (html: string) => `\u0000${slots.push(html) - 1}\u0000`;
  const attr = (k: keyof MdStyles) => (styles[k] ? ` style="${escapeHtml(styles[k]!)}"` : "");
  let s = text.replace(/\u0000/g, "");
  s = s.replace(/`([^`]+)`/g, (_, code: string) => hold(`<code${attr("code")}>${escapeHtml(code)}</code>`));
  s = s.replace(/\[([^\]]+)\]\(\s*([^)\s]+)\s*\)/g, (_, label: string, url: string) =>
    isSafeUrl(url) ? hold(`<a href="${escapeHtml(url)}"${attr("a")}>${inlineHtml(label, styles)}</a>`) : label,
  );
  s = s.replace(/<?(https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?])>?/g, (_, url: string) =>
    hold(`<a href="${escapeHtml(url)}"${attr("a")}>${escapeHtml(url)}</a>`),
  );
  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a?: string, b?: string) => `<strong>${a ?? b}</strong>`);
  s = s.replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)|(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, (_, p1?: string, a?: string, p2?: string, b?: string) =>
    a !== undefined ? `${p1}<em>${a}</em>` : `${p2}<em>${b}</em>`,
  );
  return s.replace(/\u0000(\d+)\u0000/g, (_, n: string) => slots[Number(n)] ?? "");
}

/** Markdown to simple, accessible HTML. Pass inline styles per tag for email clients. */
export function markdownToHtml(md: string, styles: MdStyles = {}): string {
  const attr = (k: keyof MdStyles) => (styles[k] ? ` style="${escapeHtml(styles[k]!)}"` : "");
  return parseBlocks(md)
    .map((b) => {
      switch (b.kind) {
        case "h":
          return `<h${b.level}${attr(b.level === 2 ? "h2" : "h3")}>${inlineHtml(b.text, styles)}</h${b.level}>`;
        case "p":
          return `<p${attr("p")}>${inlineHtml(b.text, styles)}</p>`;
        case "ul":
        case "ol":
          return `<${b.kind}${attr(b.kind)}>${b.items.map((it) => `<li${attr("li")}>${inlineHtml(it, styles)}</li>`).join("")}</${b.kind}>`;
        case "quote":
          return `<blockquote${attr("blockquote")}>${inlineHtml(b.text, styles)}</blockquote>`;
        case "hr":
          return `<hr${attr("hr")}>`;
      }
    })
    .join("\n");
}

function inlineText(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(\s*([^)\s]+)\s*\)/g, (_, label: string, url: string) =>
      label.trim() === url.trim() || !isSafeUrl(url) ? label : `${label} (${url})`,
    )
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a?: string, b?: string) => a ?? b ?? "")
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, "$1$2");
}

/** Markdown to the plain-text version of an email: links become "text (address)". */
export function markdownToText(md: string): string {
  return parseBlocks(md)
    .map((b) => {
      switch (b.kind) {
        case "h": {
          const t = inlineText(b.text);
          return `${t}\n${(b.level === 2 ? "=" : "-").repeat(Math.min(t.length, 60))}`;
        }
        case "p":
          return inlineText(b.text);
        case "ul":
          return b.items.map((it) => `- ${inlineText(it)}`).join("\n");
        case "ol":
          return b.items.map((it, i) => `${i + 1}. ${inlineText(it)}`).join("\n");
        case "quote":
          return `> ${inlineText(b.text)}`;
        case "hr":
          return "----";
      }
    })
    .join("\n\n");
}

/** Every http(s) link in a Markdown body, for the grounding check. */
export function markdownLinks(md: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/\]\(\s*([^)\s]+)\s*\)/g)) out.add(m[1]!);
  for (const m of md.replace(/\]\(\s*[^)\s]+\s*\)/g, "]").matchAll(/https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g)) out.add(m[0]);
  return [...out].filter((u) => /^https?:/i.test(u));
}
