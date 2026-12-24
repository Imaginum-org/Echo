const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Counts user-visible characters (graphemes), the way Bluesky counts its 300-character limit. */
export function countChars(text: string): number {
  let n = 0;
  for (const _ of segmenter.segment(text)) n++;
  return n;
}

/** Splits text into overlapping chunks of roughly `size` characters, preferring paragraph breaks. */
export function chunkText(text: string, size = 900, overlap = 150): string[] {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  const pieces: string[] = [];
  for (const para of clean.split(/\n\n/)) {
    if (para.length <= size) {
      pieces.push(para);
      continue;
    }
    // A long paragraph: split on sentence ends, then hard-cut anything still too long.
    let buf = "";
    for (const sentence of para.split(/(?<=[.!?])\s+/)) {
      if ((buf + " " + sentence).trim().length > size && buf) {
        pieces.push(buf.trim());
        buf = "";
      }
      buf += " " + sentence;
      while (buf.length > size) {
        pieces.push(buf.slice(0, size).trim());
        buf = buf.slice(size - overlap);
      }
    }
    if (buf.trim()) pieces.push(buf.trim());
  }
  const chunks: string[] = [];
  let cur = "";
  for (const p of pieces) {
    if (cur && cur.length + p.length + 2 > size) {
      chunks.push(cur);
      cur = cur.slice(-overlap) + "\n\n" + p;
      if (cur.length > size) cur = p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}
