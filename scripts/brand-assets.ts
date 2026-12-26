/**
 * Makes every Echo logo, app icon, favicon and the social image from the mark defined below.
 * Run after changing the logo:  corepack pnpm brand:assets
 *
 * Writes:
 *   brand/        echo-mark.svg, echo-mark-reverse.svg, echo-mark-mono.svg, echo-logo.svg, echo-logo-reverse.svg,
 *                 echo-logo-mono.svg, echo-mark-512.png, echo-app-512.png, echo-logo.png, echo-app.ico,
 *                 echo-tray.png, echo-tray-16.png, echo-brand-sheet.png
 *   apps/web/     app/icon.svg, app/favicon.ico, app/apple-icon.png, public/icon-192.png, public/icon-512.png
 *   website/      favicon.svg, favicon.ico, apple-touch-icon.png, assets/echo-logo*.svg, assets/echo-mark.svg,
 *                 assets/echo-app-32.png, assets/echo-tray-16.png, assets/og-image.png
 *
 * Text (the wordmark, the social image) is drawn as SVG paths from the self-hosted variable fonts in
 * website/assets/fonts with fontkit, so Anybody's width axis works and no font is needed to view the files.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { create, type Font } from "fontkit";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// sharp is a dependency of @mkt/core, so load it from there.
const coreRequire = createRequire(join(root, "packages", "core", "package.json"));
type SharpImage = {
  resize(w: number, h?: number | null): SharpImage;
  composite(layers: { input: Buffer; left: number; top: number }[]): SharpImage;
  png(): SharpImage;
  raw(): SharpImage;
  ensureAlpha(): SharpImage;
  toBuffer(): Promise<Buffer>;
};
const sharp = coreRequire("sharp") as (input: Buffer, o?: { density?: number }) => SharpImage;

/** Brand colours. Keep in step with brand/BRAND.md. */
export const C = {
  pink: "#FFB3D1",
  pinkDeep: "#F59AC0",
  green: "#0E3B2C",
  green2: "#17513D",
  marigold: "#FFC21A",
  sky: "#8FC7F2",
  mist: "#F3F7F4",
  white: "#FFFFFF",
  coffee: "#8A4B2A",
  milk: "#FFE6CF",
};

// ── The mark ────────────────────────────────────────────────────────────────
// An E whose three arms each end in a dot and get shorter, like an echo dying away. One colour, always.
// On a 64-unit grid: stem x 10–18, arms 8 units thick at y 8, 28 and 48,
// dot centres at x 48, 38 and 28, dot radius 6.5.

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;

export const MARK = {
  body: "M10 8H48V16H18V28H38V36H18V48H28V56H10Z",
  dots: circle(48, 12, 6.5) + circle(38, 32, 6.5) + circle(28, 52, 6.5),
};

/** The mark's shapes in a 64-unit box. */
const markShapes = (fg: string) => `<path d="${MARK.body}${MARK.dots}" fill="${fg}"/>`;

const svgDoc = (w: number, h: number, inner: string, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"${extra}>${inner}</svg>\n`;

export const markSvg = (fg: string) => svgDoc(64, 64, markShapes(fg));

// ── App icon (tile) ─────────────────────────────────────────────────────────
// The mark on a pink sheet, in green. Pink reads on light and dark taskbars, tabs and trays alike.
// Geometry is re-drawn on the tile so it lands on whole pixels at 32px: arms 6 units, dots radius 5.

function tileShapes(size: 64 | 24 | 16, radius: number, bg = C.pink, fg = C.green): string {
  // Below 32px the nodes become small rounded squares on whole pixels, with a clear row between them.
  const node = (x: number, y: number, s: number, r: number) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${r}"/>`;
  if (size === 16) {
    // 2px traces at rows 2, 7 and 12; 4px nodes.
    return `<rect width="16" height="16" rx="${radius}" fill="${bg}"/><g fill="${fg}"><path d="M2 2H11V4H4V7H8V9H4V12H5V14H2Z"/>${node(10, 1, 4, 1.2)}${node(7, 6, 4, 1.2)}${node(4, 11, 4, 1.2)}</g>`;
  }
  if (size === 24) {
    // 3px traces at rows 3, 10 and 17; 5px nodes.
    return `<rect width="24" height="24" rx="${radius}" fill="${bg}"/><g fill="${fg}"><path d="M4 3H16V6H7V10H12V13H7V17H8V20H4Z"/>${node(14, 2, 5, 1.8)}${node(10, 9, 5, 1.8)}${node(7, 16, 5, 1.8)}</g>`;
  }
  return `<rect width="64" height="64" rx="${radius}" fill="${bg}"/><path d="M14 14H44V20H20V28H36V34H20V42H28V48H14Z${circle(44, 17, 5)}${circle(36, 31, 5)}${circle(28, 45, 5)}" fill="${fg}"/>`;
}

export function tileSvg(size: 64 | 24 | 16 = 64, radius = 0): string {
  return svgDoc(size, size, tileShapes(size, radius));
}

// ── Text as paths ───────────────────────────────────────────────────────────

const fontDir = join(root, "website", "assets", "fonts");
const anybody = create(readFileSync(join(fontDir, "anybody-latin-wdth.woff2"))) as Font;
const hanken = create(readFileSync(join(fontDir, "hanken-grotesk-latin-wght.woff2"))) as Font;
const instances = new Map<string, Font>();
function instance(base: Font, axes: Record<string, number>): Font {
  const key = `${base.familyName}:${JSON.stringify(axes)}`;
  let f = instances.get(key);
  if (!f) {
    f = base.getVariation(axes);
    instances.set(key, f);
  }
  return f;
}

type TextOpts = { font?: "display" | "sans"; size: number; x?: number; y?: number; weight?: number; width?: number; track?: number };

/** Lays out one line of text and returns it as SVG path data (y is the baseline), plus its advance width. */
function text(str: string, o: TextOpts): { d: string; width: number; top: number } {
  const kind = o.font ?? "sans";
  const f =
    kind === "sans"
      ? instance(hanken, { wght: o.weight ?? 500 })
      : instance(anybody, { wdth: o.width ?? 100, wght: o.weight ?? 900 });
  const run = f.layout(str);
  const s = o.size / f.unitsPerEm;
  const x0 = o.x ?? 0;
  const y0 = o.y ?? 0;
  const track = (o.track ?? 0) * f.unitsPerEm;
  const n = (v: number) => Math.round(v * 100) / 100;
  let pen = 0;
  let d = "";
  let top = 0;
  run.glyphs.forEach((g, i) => {
    const pos = run.positions[i]!;
    const ox = pen + pos.xOffset;
    const oy = pos.yOffset;
    for (const c of g.path.commands) {
      const a = c.args;
      const pt = (k: number) => `${n(x0 + (ox + a[k]!) * s)} ${n(y0 - (oy + a[k + 1]!) * s)}`;
      if (c.command === "moveTo") d += `M${pt(0)}`;
      else if (c.command === "lineTo") d += `L${pt(0)}`;
      else if (c.command === "quadraticCurveTo") d += `Q${pt(0)} ${pt(2)}`;
      else if (c.command === "bezierCurveTo") d += `C${pt(0)} ${pt(2)} ${pt(4)}`;
      else if (c.command === "closePath") d += "Z";
    }
    top = Math.max(top, g.bbox.maxY * s);
    pen += pos.xAdvance + (i < run.glyphs.length - 1 ? track : 0);
  });
  return { d, width: pen * s, top };
}

// ── Logo (mark + wordmark) ─────────────────────────────────────────────────
// "echo" in Anybody at width 112, weight 850, tracked -0.03em. The mark's E body runs from the baseline to the
// top of the h, and sits 0.32 mark-heights to the left of the word.

const WORD: Omit<TextOpts, "size"> = { font: "display", weight: 850, width: 112, track: -0.03 };

function logoSvg(fg: string): string {
  const size = 100;
  const word = text("echo", { ...WORD, size });
  const bodyH = word.top; // the h's height above the baseline
  const k = bodyH / 48; // the E body is 48 units tall (y 8–56)
  const pad = 6.5 * k; // room for the nodes, which reach 2.5 units past the body
  const markW = 54.5 * k; // x 10 to the right edge of the top node (54.5)
  const gap = 0.32 * bodyH;
  const W = markW + gap + word.width;
  const top = -bodyH - pad;
  const H = bodyH + 2 * pad;
  const markG = `<g transform="translate(${(-10 * k).toFixed(2)} ${(-bodyH - 8 * k).toFixed(2)}) scale(${k.toFixed(4)})">${markShapes(fg)}</g>`;
  const wordP = `<path transform="translate(${(markW + gap).toFixed(2)} 0)" d="${word.d}" fill="${fg}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top.toFixed(2)} ${W.toFixed(2)} ${H.toFixed(2)}" width="${Math.round(W * 2)}" height="${Math.round(H * 2)}" role="img" aria-label="Echo">${markG}${wordP}</svg>\n`;
}

// ── Rasterising ─────────────────────────────────────────────────────────────

const png = (svg: string, w: number, h = w) => sharp(Buffer.from(svg), { density: 300 }).resize(w, h).png().toBuffer();

/** One square icon image at `size`, using the hinted tile below 32px. */
function iconAt(size: number): Promise<Buffer> {
  if (size <= 16) return png(tileSvg(16), size);
  if (size <= 24) return png(tileSvg(24), size);
  return png(tileSvg(64), size);
}

/**
 * A .ico file. Sizes below 256 are stored as 32-bit BMP (DIB) images, which every Windows tool reads, including
 * installer builders; 256 is stored as PNG, as Windows expects.
 */
async function ico(sizes: number[]): Promise<Buffer> {
  const images = await Promise.all(
    sizes.map(async (size) => {
      const pngData = await iconAt(size);
      if (size >= 256) return pngData;
      const rgba = await sharp(pngData).ensureAlpha().raw().toBuffer();
      const header = Buffer.alloc(40);
      header.writeUInt32LE(40, 0);
      header.writeInt32LE(size, 4);
      header.writeInt32LE(size * 2, 8); // XOR + AND masks
      header.writeUInt16LE(1, 12);
      header.writeUInt16LE(32, 14);
      header.writeUInt32LE(0, 16); // BI_RGB
      const pixels = Buffer.alloc(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const src = ((size - 1 - y) * size + x) * 4; // bottom-up rows
          const dst = (y * size + x) * 4;
          pixels[dst] = rgba[src + 2]!;
          pixels[dst + 1] = rgba[src + 1]!;
          pixels[dst + 2] = rgba[src]!;
          pixels[dst + 3] = rgba[src + 3]!;
        }
      }
      const maskRow = Math.ceil(size / 32) * 4;
      const mask = Buffer.alloc(maskRow * size); // all zero: alpha channel decides transparency
      return Buffer.concat([header, pixels, mask]);
    }),
  );
  const dir = Buffer.alloc(6 + 16 * images.length);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(images.length, 4);
  let offset = dir.length;
  images.forEach((img, i) => {
    const e = 6 + 16 * i;
    const s = sizes[i]!;
    dir.writeUInt8(s >= 256 ? 0 : s, e);
    dir.writeUInt8(s >= 256 ? 0 : s, e + 1);
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(img.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  return Buffer.concat([dir, ...images]);
}

// ── Social image ────────────────────────────────────────────────────────────

/** One line of poster type, squeezed or stretched along the font's width axis until it fills `w`. */
function fitLine(str: string, x: number, y: number, w: number, size: number, fill: string): string {
  let line = text(str, { font: "display", size, x, y, width: 50 });
  for (let width = 52; width <= 150; width += 2) {
    const next = text(str, { font: "display", size, x, y, width });
    if (next.width > w) break;
    line = next;
  }
  return `<path d="${line.d}" fill="${fill}"/>`;
}

/** A coffee cup seen from above: the example campaign's picture. */
const cup = (cx: number, cy: number, r: number, saucer: string, rim: string) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${saucer}"/><circle cx="${cx}" cy="${cy}" r="${r * 0.6}" fill="${rim}"/><circle cx="${cx}" cy="${cy}" r="${r * 0.49}" fill="${C.coffee}"/>` +
  `<path transform="translate(${cx} ${cy}) scale(${r / 100})" d="M0 27C-30 6-26-20-10-20C-4-20 0-15 0-11C0-15 4-20 10-20C26-20 30 6 0 27Z" fill="${C.milk}"/>`;

/** 1200×630 image shown when the website link is shared: the headline beside the poster wall. */
function ogSvg(): string {
  const W = 1200;
  const H = 630;
  let s = `<rect width="${W}" height="${H}" fill="${C.pink}"/>`;
  // Logo
  const word = text("echo", { ...WORD, size: 62 });
  const k = word.top / 48;
  s += `<g transform="translate(${52 - 10 * k} ${104 - word.top - 8 * k}) scale(${k})">${markShapes(C.green)}</g>`;
  s += `<path transform="translate(${52 + 54.5 * k + 0.32 * word.top} 104)" d="${word.d}" fill="${C.green}"/>`;
  // Headline
  s += fitLine("Say it once.", 50, 268, 456, 104, C.green);
  s += fitLine("Post it", 50, 374, 456, 122, C.green);
  s += fitLine("everywhere.", 50, 470, 456, 108, C.green);
  s += `<path d="${text("Free social media manager for Windows.", { size: 25, x: 52, y: 570, weight: 650 }).d}" fill="${C.green}"/>`;

  // The wall: one message at 9:16, 1.91:1, 1:1 and 4:5 (the last one runs off the bottom edge).
  const sheet = (id: string, x: number, y: number, w: number, h: number, bg: string, inner: string) =>
    `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath><g clip-path="url(#${id})"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}"/>${inner}</g>`;
  const words = (lines: string[], x: number, y: number, w: number, size: number, fill: string) =>
    lines.map((l, i) => fitLine(l, x, y + i * size * 0.79, w, size, fill)).join("");
  s += sheet("tall", 560, 0, 354, 630, C.green, cup(737, 520, 214, C.pink, C.white) + words(["ROASTED", "ON", "TUESDAY"], 584, 92, 306, 100, C.mist));
  s += sheet("wide", 914, 0, 286, 150, C.marigold, cup(1150, 76, 74, C.white, C.green) + words(["ROASTED", "ON", "TUESDAY"], 930, 48, 142, 50, C.green));
  s += sheet("square", 914, 150, 286, 286, C.sky, cup(1128, 372, 104, C.green, C.pink) + words(["ROASTED ON", "TUESDAY"], 930, 210, 254, 70, C.green));
  s += sheet("port", 914, 436, 286, 194, C.white, cup(990, 640, 90, C.marigold, C.green) + words(["ROASTED", "ON TUESDAY"], 930, 496, 254, 70, C.green));
  return svgDoc(W, H, s);
}

// ── Brand sheet (for review) ────────────────────────────────────────────────

async function brandSheet(): Promise<Buffer> {
  const W = 1200;
  const H = 760;
  const swatches = [C.pink, C.green, C.marigold, C.sky, C.mist, C.white];
  let s = `<rect width="${W}" height="${H}" fill="${C.white}"/><rect width="600" height="300" fill="${C.pink}"/><rect x="600" width="600" height="300" fill="${C.green}"/>`;
  const label = (str: string, x: number, y: number, fill = C.green) => `<path d="${text(str, { size: 17, x, y, weight: 600 }).d}" fill="${fill}"/>`;
  s += label("Mark at 16, 32 and 96", 40, 340) + label("App icon at 16, 24, 32, 48 and 96", 600, 340);
  s += label("Anybody, width 50 to 150", 40, 540);
  [50, 75, 100, 125, 150].forEach((width, i) => (s += `<path d="${text("echo", { font: "display", size: 58, x: 40 + [0, 90, 210, 370, 560][i]!, y: 600, width }).d}" fill="${C.green}"/>`));
  swatches.forEach((c, i) => (s += `<rect x="${i * 200}" y="640" width="200" height="120" fill="${c}"/>` + label(c, i * 200 + 16, 742, c === C.green ? C.pink : C.green)));
  const composite: { input: Buffer; left: number; top: number }[] = [];
  const add = async (svg: string, size: number, left: number, top: number) => composite.push({ input: await png(svg, size), left, top });
  for (const [i, size] of [16, 32, 96].entries()) await add(markSvg(C.green), size, 40 + [0, 40, 96][i]!, 370);
  for (const [i, size] of [16, 24, 32, 48, 96].entries()) await add(tileSvg(size === 16 ? 16 : size === 24 ? 24 : 64), size, 600 + [0, 40, 88, 144, 216][i]!, 370);
  for (const [left, fg] of [[80, C.green], [680, C.pink]] as const) {
    composite.push({ input: await sharp(Buffer.from(logoSvg(fg)), { density: 300 }).resize(440, null).png().toBuffer(), left, top: 86 });
  }
  const base = await sharp(Buffer.from(svgDoc(W, H, s))).png().toBuffer();
  return sharp(base).composite(composite).png().toBuffer();
}

// ── Write everything ────────────────────────────────────────────────────────

function write(rel: string, data: string | Buffer) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`wrote ${rel}`);
}

const mark = markSvg(C.green);
const markReverse = markSvg(C.pink);
const markMono = markSvg("currentColor");
const logo = logoSvg(C.green);
const logoReverse = logoSvg(C.pink);
const logoMono = logoSvg("currentColor");
const appIco = await ico([16, 24, 32, 48, 64, 128, 256]);
const favicon = await ico([16, 24, 32, 48]);
// The favicon SVG is the tile, so it reads on light and dark browser tabs.
const faviconSvg = tileSvg(64);

write("brand/echo-mark.svg", mark);
write("brand/echo-mark-reverse.svg", markReverse);
write("brand/echo-mark-mono.svg", markMono);
write("brand/echo-logo.svg", logo);
write("brand/echo-logo-reverse.svg", logoReverse);
write("brand/echo-logo-mono.svg", logoMono);
write("brand/echo-mark-512.png", await png(mark, 512));
write("brand/echo-app-512.png", await png(tileSvg(64), 512));
{
  // The README logo: the logo on a pink sheet, so it reads on GitHub's light and dark themes.
  const word = text("echo", { ...WORD, size: 100 });
  const k = word.top / 48;
  const W = 54.5 * k + 0.32 * word.top + word.width + 112;
  const H = word.top + 13 * k + 96;
  const plate = svgDoc(
    Math.round(W),
    Math.round(H),
    `<rect width="${Math.round(W)}" height="${Math.round(H)}" fill="${C.pink}"/><g transform="translate(56 ${48 + 6.5 * k}) scale(1)"><g transform="translate(${-10 * k} ${-8 * k}) scale(${k})">${markShapes(C.green)}</g><path transform="translate(${54.5 * k + 0.32 * word.top} ${word.top})" d="${word.d}" fill="${C.green}"/></g>`,
  );
  write("brand/echo-logo.png", await png(plate, Math.round(W * 2), Math.round(H * 2)));
}
write("brand/echo-app.ico", appIco);
write("brand/echo-tray.png", await iconAt(32));
write("brand/echo-tray-16.png", await iconAt(16));
write("brand/echo-brand-sheet.png", await brandSheet());

write("apps/web/app/icon.svg", faviconSvg);
write("apps/web/app/favicon.ico", favicon);
write("apps/web/app/apple-icon.png", await png(tileSvg(64, 0), 180));
write("apps/web/public/icon-192.png", await png(tileSvg(64), 192));
write("apps/web/public/icon-512.png", await png(tileSvg(64), 512));

write("website/favicon.svg", faviconSvg);
write("website/favicon.ico", favicon);
write("website/apple-touch-icon.png", await png(tileSvg(64, 0), 180));
write("website/assets/echo-logo.svg", logo);
write("website/assets/echo-logo-reverse.svg", logoReverse);
write("website/assets/echo-mark.svg", mark);
write("website/assets/echo-app-32.png", await iconAt(32));
write("website/assets/echo-tray-16.png", await iconAt(16));
write("website/assets/og-image.png", await sharp(Buffer.from(ogSvg()), { density: 144 }).resize(1200, 630).png().toBuffer());
