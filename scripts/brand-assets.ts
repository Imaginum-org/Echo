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
 * website/assets/fonts with fontkit, so the expanded Archivo width axis works and no font is needed to view the files.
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
  paper: "#F2F0EA",
  raised: "#FBFAF6",
  rule: "#D8D4C9",
  ink: "#16150F",
  muted: "#5F5B50",
  signal: "#FF5B1F",
  night: "#0F100D",
  nightRaised: "#181914",
  nightRule: "#2C2D26",
  cream: "#ECEAE2",
  nightMuted: "#9C998D",
  signalNight: "#FF6B35",
  ok: "#3DDC84",
  wait: "#E5B53A",
  fault: "#F2554C",
};

// ── The mark ────────────────────────────────────────────────────────────────
// An E drawn as three signal traces off one bus. Each trace ends in a node and each is shorter than the one above,
// like an echo dying away. On a 64-unit grid: bus x 10–18, traces 8 units thick at y 8, 28 and 48,
// node centres at x 48, 38 and 28, node radius 6.5. The top node is the live one and may be orange.

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;

export const MARK = {
  body: "M10 8H48V16H18V28H38V36H18V48H28V56H10Z",
  topNode: circle(48, 12, 6.5),
  nodes: circle(38, 32, 6.5) + circle(28, 52, 6.5),
};

/** The mark's shapes in a 64-unit box. `node` colours the top (live) node. */
const markShapes = (fg: string, node = fg) =>
  `<path d="${MARK.body}${MARK.nodes}" fill="${fg}"/><path d="${MARK.topNode}" fill="${node}"/>`;

const svgDoc = (w: number, h: number, inner: string, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"${extra}>${inner}</svg>\n`;

export function markSvg(fg = C.ink, node = C.signal): string {
  return svgDoc(64, 64, markShapes(fg, node));
}

/** One colour that follows the surrounding text colour when the SVG is inlined. */
function markMonoSvg(): string {
  return svgDoc(64, 64, `<path d="${MARK.body}${MARK.nodes}${MARK.topNode}" fill="currentColor"/>`);
}

// ── App icon (tile) ─────────────────────────────────────────────────────────
// The mark on a signal-orange tile, in ink. Orange reads on light and dark taskbars, tabs and trays alike.
// Geometry is re-drawn on the tile so it lands on whole pixels at 32px: traces 6 units, nodes radius 5.

function tileShapes(size: 64 | 24 | 16, radius: number, bg = C.signal, fg = C.ink): string {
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

export function tileSvg(size: 64 | 24 | 16 = 64, radius?: number): string {
  const r = radius ?? (size === 64 ? 12 : size === 24 ? 4.5 : 3);
  return svgDoc(size, size, tileShapes(size, r));
}

// ── Text as paths ───────────────────────────────────────────────────────────

const fontDir = join(root, "website", "assets", "fonts");
const archivo = create(readFileSync(join(fontDir, "archivo-latin-wdth.woff2"))) as Font;
const mono = create(readFileSync(join(fontDir, "jetbrains-mono-latin-wght.woff2"))) as Font;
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

type TextOpts = { font?: "display" | "sans" | "mono"; size: number; x?: number; y?: number; weight?: number; width?: number; track?: number };

/** Lays out one line of text and returns it as SVG path data (y is the baseline), plus its advance width. */
function text(str: string, o: TextOpts): { d: string; width: number; top: number } {
  const kind = o.font ?? "sans";
  const f =
    kind === "mono"
      ? instance(mono, { wght: o.weight ?? 500 })
      : instance(archivo, { wdth: o.width ?? (kind === "display" ? 125 : 100), wght: o.weight ?? (kind === "display" ? 800 : 500) });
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
// "echo" in Archivo at width 125, weight 800, tracked -0.02em. The mark's E body runs from the baseline to the
// top of the h, and sits 0.32 mark-heights to the left of the word.

function logoSvg(fg: string | "currentColor", node: string): string {
  const size = 100;
  const word = text("echo", { font: "display", size, weight: 800, width: 125, track: -0.02 });
  const bodyH = word.top; // the h's height above the baseline
  const k = bodyH / 48; // the E body is 48 units tall (y 8–56)
  const pad = 6.5 * k; // room for the nodes, which reach 2.5 units past the body
  const markW = 54.5 * k; // x 10 to the right edge of the top node (54.5)
  const gap = 0.32 * bodyH;
  const W = markW + gap + word.width;
  const top = -bodyH - pad;
  const H = bodyH + 2 * pad;
  const markG = `<g transform="translate(${(-10 * k).toFixed(2)} ${(-bodyH - 8 * k).toFixed(2)}) scale(${k.toFixed(4)})">${markShapes(fg, node)}</g>`;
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

function dotGrid(w: number, h: number, step: number, color: string, r = 1.1): string {
  return `<defs><pattern id="dots" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="${step / 2}" cy="${step / 2}" r="${r}" fill="${color}"/></pattern></defs><rect width="${w}" height="${h}" fill="url(#dots)"/>`;
}

/** 1200×630 image shown when the website link is shared on social media or in chat apps. */
function ogSvg(): string {
  const W = 1200;
  const H = 630;
  let s = `<rect width="${W}" height="${H}" fill="${C.paper}"/>${dotGrid(W, H, 24, C.rule)}`;
  // Drawing frame with corner ticks, like a technical sheet.
  s += `<rect x="32" y="32" width="${W - 64}" height="${H - 64}" fill="none" stroke="${C.ink}" stroke-width="2"/>`;
  const label = (str: string, x: number, y: number, color = C.muted, size = 15) =>
    `<path d="${text(str, { font: "mono", size, x, y, weight: 600, track: 0.08 }).d}" fill="${color}"/>`;
  // Logo
  const word = text("echo", { font: "display", size: 58, x: 0, y: 0, weight: 800, width: 125, track: -0.02 });
  const k = word.top / 48;
  s += `<g transform="translate(${80 - 10 * k} ${118 - word.top - 8 * k}) scale(${k})">${markShapes(C.ink, C.signal)}</g>`;
  s += `<path transform="translate(${80 + 54.5 * k + 0.32 * word.top} 118)" d="${word.d}" fill="${C.ink}"/>`;
  // Headline
  const lines = ["Every post", "leaves on", "time."];
  lines.forEach((l, i) => {
    s += `<path d="${text(l, { font: "display", size: 86, x: 76, y: 268 + i * 88, weight: 820, width: 125, track: -0.03 }).d}" fill="${C.ink}"/>`;
  });
  s += label("SELF-HOSTED AI SOCIAL MEDIA MANAGER", 80, 520, C.ink, 16);
  s += label("FREE  ·  OPEN SOURCE  ·  WINDOWS APP", 80, 548, C.muted, 16);

  // Departure board
  const bx = 690;
  const by = 96;
  const bw = 430;
  const rowH = 62;
  const rows: [string, string, string, string, string][] = [
    ["09:00", "BLUESKY", "SPRING MENU", "SENT", C.ok],
    ["09:30", "LINKEDIN", "SMALL BATCH", "ON TIME", C.cream],
    ["11:00", "INSTAGRAM", "THE COUNTER", "IN REVIEW", C.wait],
    ["14:00", "YOUTUBE", "BEAN TO CUP", "ON TIME", C.cream],
    ["17:30", "THREADS", "WORKSHOP", "HELD", C.fault],
  ];
  const bh = 64 + rows.length * rowH + 22;
  s += `<rect x="${bx + 8}" y="${by + 8}" width="${bw}" height="${bh}" fill="${C.ink}"/>`; // crisp offset shadow
  s += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${C.night}" stroke="${C.ink}" stroke-width="2"/>`;
  s += label("DEPARTURES", bx + 22, by + 38, C.signalNight, 17);
  s += label("NEXT 5 POSTS", bx + bw - 22 - text("NEXT 5 POSTS", { font: "mono", size: 14, weight: 600, track: 0.08 }).width, by + 37, C.nightMuted, 14);
  s += `<rect x="${bx + 22}" y="${by + 54}" width="${bw - 44}" height="1.5" fill="${C.nightRule}"/>`;
  rows.forEach(([time, to, subj, status, color], i) => {
    const y = by + 64 + i * rowH;
    // split-flap cells behind the time
    for (let c = 0; c < 5; c++) {
      s += `<rect x="${bx + 22 + c * 19}" y="${y + 12}" width="17" height="34" rx="2" fill="${C.nightRaised}"/>`;
    }
    s += `<path d="${text(time, { font: "mono", size: 22, x: bx + 25.5, y: y + 37, weight: 600, track: 0.24 }).d}" fill="${C.cream}"/>`;
    s += `<rect x="${bx + 22}" y="${y + 28.5}" width="95" height="1.2" fill="${C.night}"/>`;
    s += `<path d="${text(to, { font: "mono", size: 15, x: bx + 134, y: y + 27, weight: 700, track: 0.04 }).d}" fill="${C.cream}"/>`;
    s += `<path d="${text(subj, { font: "mono", size: 13, x: bx + 134, y: y + 46, weight: 500, track: 0.04 }).d}" fill="${C.nightMuted}"/>`;
    const st = text(status, { font: "mono", size: 13, weight: 700, track: 0.06 });
    const sx = bx + bw - 22 - st.width;
    s += `<rect x="${sx - 16}" y="${y + 23.5}" width="8" height="8" fill="${color}"/>`;
    s += `<path transform="translate(${sx} ${y + 32})" d="${st.d}" fill="${color === C.cream ? C.cream : color}"/>`;
    if (i < rows.length - 1) s += `<rect x="${bx + 22}" y="${y + rowH - 0.5}" width="${bw - 44}" height="1" fill="${C.nightRule}"/>`;
  });
  return svgDoc(W, H, s);
}

// ── Brand sheet (for review) ────────────────────────────────────────────────

async function brandSheet(): Promise<Buffer> {
  const W = 1200;
  const H = 760;
  const cells: { x: number; y: number; svg: string; size: number }[] = [];
  let s = `<rect width="${W}" height="${H}" fill="${C.paper}"/><rect x="${W / 2}" width="${W / 2}" height="${H}" fill="${C.night}"/>`;
  const label = (str: string, x: number, y: number, color: string) =>
    `<path d="${text(str, { font: "mono", size: 13, x, y, weight: 600, track: 0.08 }).d}" fill="${color}"/>`;
  s += label("MARK · 16 / 32 / 128", 40, 48, C.muted) + label("MARK · 16 / 32 / 128", W / 2 + 40, 48, C.nightMuted);
  [16, 32, 128].forEach((size, i) => {
    const x = 40 + [0, 40, 100][i]!;
    cells.push({ x, y: 70, svg: markSvg(C.ink, C.signal), size });
    cells.push({ x: x + W / 2, y: 70, svg: markSvg(C.cream, C.signalNight), size });
  });
  cells.push({ x: 320, y: 70, svg: markSvg(C.ink, C.ink), size: 128 });
  cells.push({ x: W / 2 + 320, y: 70, svg: markSvg(C.signalNight, C.signalNight), size: 128 });
  s += label("APP ICON · 16 / 24 / 32 / 48 / 128", 40, 250, C.muted) + label("APP ICON · 16 / 24 / 32 / 48 / 128", W / 2 + 40, 250, C.nightMuted);
  const iconRow: [number, string][] = [[16, tileSvg(16)], [24, tileSvg(24)], [32, tileSvg(64)], [48, tileSvg(64)], [128, tileSvg(64)]];
  let ix = 40;
  for (const [size, svg] of iconRow) {
    cells.push({ x: ix, y: 272, svg, size });
    cells.push({ x: ix + W / 2, y: 272, svg, size });
    ix += size + 28;
  }
  s += label("LOGO", 40, 450, C.muted) + label("LOGO", W / 2 + 40, 450, C.nightMuted);
  const composite: { input: Buffer; left: number; top: number }[] = [];
  for (const c of cells) composite.push({ input: await png(c.svg, c.size), left: c.x, top: c.y });
  const logoL = logoSvg(C.ink, C.signal);
  const logoD = logoSvg(C.cream, C.signalNight);
  composite.push({ input: await sharp(Buffer.from(logoL), { density: 300 }).resize(460, null).png().toBuffer(), left: 40, top: 480 });
  composite.push({ input: await sharp(Buffer.from(logoD), { density: 300 }).resize(460, null).png().toBuffer(), left: W / 2 + 40, top: 480 });
  s += label("SWATCHES", 40, 660, C.muted);
  const sw = [C.paper, C.raised, C.rule, C.muted, C.ink, C.signal, "#C2410C"];
  sw.forEach((c, i) => (s += `<rect x="${40 + i * 70}" y="676" width="56" height="40" fill="${c}" stroke="${C.ink}" stroke-width="1"/>`));
  const swd = [C.night, C.nightRaised, C.nightRule, C.nightMuted, C.cream, C.signalNight, C.ok];
  swd.forEach((c, i) => (s += `<rect x="${W / 2 + 40 + i * 70}" y="676" width="56" height="40" fill="${c}" stroke="${C.nightMuted}" stroke-width="1"/>`));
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

const mark = markSvg(C.ink, C.signal);
const markReverse = markSvg(C.cream, C.signalNight);
const markMono = markMonoSvg();
const logo = logoSvg(C.ink, C.signal);
const logoReverse = logoSvg(C.cream, C.signalNight);
const logoMono = logoSvg("currentColor", "currentColor");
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
  // The README logo: the light logo on a paper plate, so it reads on GitHub's light and dark themes.
  const word = text("echo", { font: "display", size: 100, weight: 800, width: 125, track: -0.02 });
  const k = word.top / 48;
  const W = 54.5 * k + 0.32 * word.top + word.width + 112;
  const H = word.top + 13 * k + 96;
  const plate = svgDoc(
    Math.round(W),
    Math.round(H),
    `<rect width="${Math.round(W)}" height="${Math.round(H)}" rx="10" fill="${C.paper}"/><g transform="translate(56 ${48 + 6.5 * k}) scale(1)"><g transform="translate(${-10 * k} ${-8 * k}) scale(${k})">${markShapes(C.ink, C.signal)}</g><path transform="translate(${54.5 * k + 0.32 * word.top} ${word.top})" d="${word.d}" fill="${C.ink}"/></g>`,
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
