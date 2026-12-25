/**
 * Makes every Echo logo, favicon and social image from the one mark defined below.
 * Run after changing the logo:  corepack pnpm brand:assets
 *
 * Writes:
 *   brand/        echo-mark.svg, echo-logo.svg, echo-logo-white.svg, echo-logo.png, echo-mark-512.png
 *   apps/web/     app/icon.svg, app/favicon.ico, app/apple-icon.png, public/icon-192.png, public/icon-512.png
 *   website/      favicon.svg, favicon.ico, apple-touch-icon.png, assets/og-image.png, assets/echo-logo*.svg
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// satori, sharp and the Inter font are dependencies of @mkt/core, so load them from there.
const coreRequire = createRequire(join(root, "packages", "core", "package.json"));

type Sharp = (input: Buffer) => {
  resize(w: number, h: number): ReturnType<Sharp>;
  png(): ReturnType<Sharp>;
  toBuffer(): Promise<Buffer>;
};
type SatoriNode = { type: string; props: Record<string, unknown> };
type Satori = (
  node: SatoriNode,
  opts: { width: number; height: number; fonts: { name: string; data: Buffer; weight: number; style: "normal" }[] },
) => Promise<string>;

const sharp = coreRequire("sharp") as Sharp;
const satori = (coreRequire("satori") as { default: Satori }).default;
const fontDir = join(dirname(coreRequire.resolve("@fontsource/inter/package.json")), "files");
const font = (weight: number) => readFileSync(join(fontDir, `inter-latin-${weight}-normal.woff`));
const fonts = [
  { name: "Inter", data: font(500), weight: 500, style: "normal" as const },
  { name: "Inter", data: font(700), weight: 700, style: "normal" as const },
];

/** Brand colours. Keep in step with --brand in apps/web/app/globals.css and website/styles.css. */
export const BRAND = { from: "#4F46E5", to: "#A855F7", ink: "#0F172A", night: "#0B1020" };

/**
 * The mark: a source dot and three arcs that fade like an echo, on an indigo-to-violet tile.
 * `radius` is the tile's corner radius out of 64 (0 for a full-bleed square, as Apple icons need).
 */
export function markSvg(radius = 15): string {
  const cx = 19;
  const cy = 32;
  const arc = (r: number) => {
    const dx = (r * Math.cos((50 * Math.PI) / 180)).toFixed(2);
    const dy = (r * Math.sin((50 * Math.PI) / 180)).toFixed(2);
    return `M${(cx + +dx).toFixed(2)} ${(cy - +dy).toFixed(2)}A${r} ${r} 0 0 1 ${(cx + +dx).toFixed(2)} ${(cy + +dy).toFixed(2)}`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>
    <linearGradient id="echo-g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${BRAND.from}"/>
      <stop offset="1" stop-color="${BRAND.to}"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="${radius}" fill="url(#echo-g)"/>
  <circle cx="${cx}" cy="${cy}" r="5.5" fill="#fff"/>
  <g fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round">
    <path d="${arc(11.5)}"/>
    <path d="${arc(19.5)}" opacity=".72"/>
    <path d="${arc(27.5)}" opacity=".44"/>
  </g>
</svg>
`;
}

const dataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const png = (svg: string, size: number) => sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();

/** A .ico file holding PNG images (supported by every current browser and Windows). */
async function ico(svg: string, sizes: number[]): Promise<Buffer> {
  const images = await Promise.all(sizes.map((s) => png(svg, s)));
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((img, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(sizes[i]! >= 256 ? 0 : sizes[i]!, e);
    header.writeUInt8(sizes[i]! >= 256 ? 0 : sizes[i]!, e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(img.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  return Buffer.concat([header, ...images]);
}

/** Mark plus the "Echo" wordmark, with the text turned into paths so it looks the same everywhere. */
async function logoSvg(textColor: string): Promise<string> {
  const h = 128;
  return satori(
    {
      type: "div",
      props: {
        style: { display: "flex", alignItems: "center", height: h, width: 440 },
        children: [
          { type: "img", props: { src: dataUri(markSvg()), width: h, height: h } },
          {
            type: "div",
            props: {
              style: { marginLeft: 30, fontSize: 104, fontWeight: 700, color: textColor, letterSpacing: -3, lineHeight: 1 },
              children: "Echo",
            },
          },
        ],
      },
    },
    { width: 440, height: h, fonts },
  );
}

/** 1200×630 image shown when the website link is shared on social media or in chat apps. */
async function ogImage(): Promise<Buffer> {
  const svg = await satori(
    {
      type: "div",
      props: {
        style: {
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          width: 1200,
          height: 630,
          padding: "0 96px",
          backgroundColor: BRAND.night,
          backgroundImage: `radial-gradient(circle at 85% 20%, rgba(168,85,247,0.35), rgba(11,16,32,0) 45%), radial-gradient(circle at 10% 90%, rgba(79,70,229,0.45), rgba(11,16,32,0) 50%)`,
          color: "#fff",
        },
        children: [
          {
            type: "div",
            props: {
              style: { display: "flex", alignItems: "center" },
              children: [
                { type: "img", props: { src: dataUri(markSvg()), width: 104, height: 104 } },
                { type: "div", props: { style: { marginLeft: 28, fontSize: 84, fontWeight: 700, letterSpacing: -2 }, children: "Echo" } },
              ],
            },
          },
          {
            type: "div",
            props: {
              style: { display: "flex", flexDirection: "column", marginTop: 44, fontSize: 58, fontWeight: 700, lineHeight: 1.15, letterSpacing: -1 },
              children: [
                { type: "div", props: { children: "Your brand's voice, everywhere." } },
                { type: "div", props: { style: { color: "#C4B5FD" }, children: "On autopilot." } },
              ],
            },
          },
          {
            type: "div",
            props: {
              style: { marginTop: 24, fontSize: 30, fontWeight: 500, color: "#C7CBE0", maxWidth: 960, lineHeight: 1.4 },
              children: "Writes, schedules and publishes your posts from your own material, and answers the people who write to you.",
            },
          },
        ],
      },
    },
    { width: 1200, height: 630, fonts },
  );
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function write(rel: string, data: string | Buffer) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`wrote ${rel}`);
}

const mark = markSvg();
const square = markSvg(0);
const logoDark = await logoSvg(BRAND.ink);
const logoWhite = await logoSvg("#FFFFFF");
const favicon = await ico(mark, [16, 32, 48]);

write("brand/echo-mark.svg", mark);
write("brand/echo-logo.svg", logoDark);
write("brand/echo-logo-white.svg", logoWhite);
write("brand/echo-mark-512.png", await png(mark, 512));
write("brand/echo-logo.png", await sharp(Buffer.from(logoDark)).resize(880, 256).png().toBuffer());

write("apps/web/app/icon.svg", mark);
write("apps/web/app/favicon.ico", favicon);
write("apps/web/app/apple-icon.png", await png(square, 180));
write("apps/web/public/icon-192.png", await png(mark, 192));
write("apps/web/public/icon-512.png", await png(mark, 512));

write("website/favicon.svg", mark);
write("website/favicon.ico", favicon);
write("website/apple-touch-icon.png", await png(square, 180));
write("website/assets/echo-logo.svg", logoDark);
write("website/assets/echo-logo-white.svg", logoWhite);
write("website/assets/og-image.png", await ogImage());
