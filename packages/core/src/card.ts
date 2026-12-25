import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import satori from "satori";
import sharp from "sharp";
import type { Settings } from "@mkt/db";

type Font = { name: string; data: Buffer; weight: 400 | 700; style: "normal" };
let fonts: Promise<Font[]> | undefined;

/**
 * Inter (SIL Open Font License), Latin and Latin Extended, from the @fontsource/inter package that
 * pnpm links into this package's node_modules. Built with path.join so the dashboard's bundler,
 * which never renders cards, doesn't try to resolve the files.
 */
function fontFile(subset: string, weight: number): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "@fontsource", "inter", "files", `inter-${subset}-${weight}-normal.woff`);
}

function loadFonts(): Promise<Font[]> {
  fonts ??= Promise.all(
    (["latin", "latin-ext"] as const).flatMap((subset) =>
      ([400, 700] as const).map(async (weight) => ({
        name: "Inter",
        weight,
        style: "normal" as const,
        data: await readFile(fontFile(subset, weight)),
      })),
    ),
  );
  return fonts;
}

/**
 * The line shown on the card: the post's opening sentences without links, hashtags or emoji, cut
 * to about 180 characters. The full text stays in the caption.
 */
export function cardHeadline(text: string): string {
  const clean = text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "")
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= 180) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+/g) ?? [];
  let out = "";
  for (const s of sentences) {
    if ((out + s).trim().length > 180) break;
    out += s;
  }
  if (out.trim().length >= 40) return out.trim();
  return `${clean.slice(0, 177).replace(/\s+\S*$/, "")}…`;
}

/** White text on dark colours, near-black text on light ones. */
export function inkFor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return luminance > 0.4 ? "#111111" : "#ffffff";
}

export const CARD_SIZE = { width: 1080, height: 1350 } as const; // 4:5, the tallest feed image Instagram allows

/** Renders a branded image card for a post as a JPEG (the only image format Instagram accepts). */
export async function renderCard(text: string, settings: Settings): Promise<Buffer> {
  const headline = cardHeadline(text) || settings.brand.name || " ";
  const bg = settings.brand.color;
  const ink = inkFor(bg);
  const size = headline.length <= 70 ? 84 : headline.length <= 130 ? 68 : 56;
  const div = (style: Record<string, unknown>, children: unknown) => ({ type: "div", props: { style, children } });
  const pad = 96;
  const tree = div(
    {
      // satori sizes boxes without their padding (content-box), so the padding is taken off here.
      width: CARD_SIZE.width - 2 * pad,
      height: CARD_SIZE.height - 2 * pad,
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      padding: pad,
      background: bg,
      color: ink,
      fontFamily: "Inter",
    },
    [
      div({ width: 96, height: 10, background: ink, opacity: 0.85, borderRadius: 5 }, []),
      div({ display: "flex", fontSize: size, fontWeight: 700, lineHeight: 1.18 }, headline),
      div({ display: "flex", fontSize: 34, fontWeight: 400, opacity: 0.8 }, settings.brand.name || " "),
    ],
  );
  // satori's types want a React element; a plain { type, props } tree is what JSX compiles to.
  const svg = await satori(tree as never, { ...CARD_SIZE, fonts: await loadFonts() });
  return sharp(Buffer.from(svg)).flatten({ background: bg }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}

// ── YouTube Shorts frames ──────────────────────────────────────────────────

export const VIDEO_SIZE = { width: 1080, height: 1920 } as const; // 9:16, what Shorts expects

type Size = { width: number; height: number };
const node = (style: Record<string, unknown>, children: unknown) => ({ type: "div", props: { style, children } });

/** Shorts text without links, hashtags or emoji, on one line. */
export function screenText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "")
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Font size for an on-screen line at 1080 pixels wide: shorter lines get bigger type. */
export function beatFontSize(text: string): number {
  const n = [...text].length;
  return n <= 24 ? 116 : n <= 45 ? 98 : n <= 70 ? 84 : 72;
}

/**
 * The still background of a Short: the brand colour, the brand name at the top and a thin rule.
 * The bottom quarter and the right edge stay empty, where YouTube draws its own buttons and title.
 */
export async function renderShortBase(settings: Settings, size: Size = VIDEO_SIZE): Promise<Buffer> {
  const k = size.width / VIDEO_SIZE.width;
  const bg = settings.brand.color;
  const ink = inkFor(bg);
  const pad = Math.round(96 * k);
  const tree = node(
    { width: size.width, height: size.height, display: "flex", flexDirection: "column", background: bg, color: ink, fontFamily: "Inter" },
    [
      node(
        { display: "flex", alignItems: "center", marginTop: Math.round(200 * k), marginLeft: pad, marginRight: pad, gap: Math.round(20 * k) },
        [
          node({ width: Math.round(22 * k), height: Math.round(22 * k), background: ink }, []),
          node({ display: "flex", fontSize: Math.round(38 * k), fontWeight: 700, letterSpacing: 1 * k }, settings.brand.name || " "),
        ],
      ),
      node({ marginTop: Math.round(36 * k), marginLeft: pad, marginRight: pad, height: Math.max(1, Math.round(3 * k)), background: ink, opacity: 0.28 }, []),
    ],
  );
  const svg = await satori(tree as never, { ...size, fonts: await loadFonts() });
  return sharp(Buffer.from(svg)).flatten({ background: bg }).png().toBuffer();
}

/**
 * One on-screen line of a Short as a transparent PNG, laid over the background: a step indicator
 * (one short bar per line, the current one solid), the line in large bold type, and its step
 * number, very faint and very large, behind it.
 */
export async function renderShortBeat(
  text: string,
  index: number,
  total: number,
  settings: Settings,
  size: Size = VIDEO_SIZE,
): Promise<Buffer> {
  const k = size.width / VIDEO_SIZE.width;
  const px = (n: number) => Math.round(n * k);
  const ink = inkFor(settings.brand.color);
  const line = screenText(text) || " ";
  const steps = Array.from({ length: total }, (_, i) =>
    node({ width: px(64), height: Math.max(2, px(8)), background: ink, opacity: i === index ? 1 : 0.28, borderRadius: px(4) }, []),
  );
  const tree = node(
    { width: size.width, height: size.height, display: "flex", position: "relative", color: ink, fontFamily: "Inter" },
    [
      node(
        {
          position: "absolute",
          right: px(40),
          bottom: px(330),
          display: "flex",
          fontSize: px(560),
          fontWeight: 700,
          lineHeight: 1,
          letterSpacing: -px(30),
          opacity: 0.07,
        },
        String(index + 1).padStart(2, "0"),
      ),
      node(
        { position: "absolute", top: px(560), left: px(96), width: size.width - px(96) - px(150), display: "flex", flexDirection: "column" },
        [
          node({ display: "flex", gap: px(12), marginBottom: px(44) }, steps),
          node({ display: "flex", fontSize: px(beatFontSize(line)), fontWeight: 700, lineHeight: 1.1, letterSpacing: -px(1.5) }, line),
        ],
      ),
    ],
  );
  const svg = await satori(tree as never, { ...size, fonts: await loadFonts() });
  return sharp(Buffer.from(svg)).png().toBuffer();
}
