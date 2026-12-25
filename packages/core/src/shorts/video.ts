import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { Settings } from "@mkt/db";
import { inkFor, renderShortBase, renderShortBeat, VIDEO_SIZE } from "../card";
import type { ShortScript } from "./script";

/**
 * Renders a Short as a 1080×1920 H.264 MP4 with a silent AAC track, using ffmpeg. Each on-screen
 * line slides up and fades in over the brand-colour background, lines cross-fade into each other,
 * and a thin bar along the top fills up as the video plays.
 */

export const SHORT_MIN_SECONDS = 10;
export const SHORT_MAX_SECONDS = 30;
const FADE_OUT = 0.35; // seconds; the outgoing line fades fast...
const FADE_DELAY = 0.2; // ...and the incoming one starts a moment later, so the two never pile up
const FADE_IN = 0.45;
const SLIDE = 0.6; // slide-in, seconds
const BAR = 10; // progress bar height at 1080 wide, pixels

/**
 * The ffmpeg to run: FFMPEG_PATH if set, else the binary the ffmpeg-static package downloaded
 * (a GPL build), else "ffmpeg" on the PATH.
 */
export function ffmpegPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.FFMPEG_PATH?.trim()) return env.FFMPEG_PATH.trim();
  // path.join rather than require("ffmpeg-static"), so a bundler never tries to pack the binary.
  const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const bundled = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "node_modules", "ffmpeg-static", exe);
  return existsSync(bundled) ? bundled : "ffmpeg";
}

export interface BeatTiming {
  start: number;
  duration: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * How long each line stays on screen: about 1.6 seconds plus 0.38 per word (3 to 8 seconds), with
 * the whole video kept between 10 and 30 seconds.
 */
export function beatTimings(beats: string[], min = SHORT_MIN_SECONDS, max = SHORT_MAX_SECONDS): { timings: BeatTiming[]; total: number } {
  if (!beats.length) throw new Error("A Short needs at least one on-screen line.");
  const raw = beats.map((b) => {
    const words = b.trim().split(/\s+/).filter(Boolean).length;
    return Math.min(8, Math.max(3, 1.6 + 0.38 * words));
  });
  const sum = raw.reduce((a, b) => a + b, 0);
  const scale = sum < min ? min / sum : sum > max ? max / sum : 1;
  const durations = raw.map((d) => round(d * scale));
  // Rounding can push the total a hair outside the range; the last line absorbs it.
  const total0 = durations.reduce((a, b) => a + b, 0);
  const target = Math.min(max, Math.max(min, total0));
  durations[durations.length - 1] = round(durations[durations.length - 1]! + (target - total0));
  let start = 0;
  const timings = durations.map((duration) => {
    const t = { start: round(start), duration };
    start += duration;
    return t;
  });
  return { timings, total: round(target) };
}

export interface ShortArgsInput {
  /** The still background PNG. */
  base: string;
  /** One transparent PNG per on-screen line, with its timing. */
  beats: { file: string; start: number; duration: number }[];
  total: number;
  out: string;
  size?: { width: number; height: number };
  fps?: number;
  /** Colour of the progress bar, as #rrggbb. */
  ink?: string;
  /** x264 preset; "veryfast" by default. */
  preset?: string;
}

const num = (n: number) => String(round(n));

/** The ffmpeg command line for a Short. Pure, so it can be tested without running ffmpeg. */
export function buildShortArgs(input: ShortArgsInput): string[] {
  const { base, beats, total, out } = input;
  const size = input.size ?? VIDEO_SIZE;
  const fps = input.fps ?? 30;
  const k = size.width / VIDEO_SIZE.width;
  const barH = Math.max(2, Math.round(BAR * k));
  const slidePx = Math.round(70 * k);
  const ink = (input.ink ?? "#ffffff").replace("#", "0x");
  const args = ["-hide_banner", "-loglevel", "error", "-y"];

  args.push("-loop", "1", "-framerate", String(fps), "-t", num(total), "-i", base);
  beats.forEach((b, i) => {
    const last = i === beats.length - 1;
    // Every line but the last stays a little longer, cross-fading into the next one.
    const shown = last ? total - b.start : b.duration + FADE_OUT;
    args.push("-loop", "1", "-framerate", String(fps), "-t", num(shown), "-i", b.file);
  });
  const barIn = beats.length + 1;
  const audioIn = beats.length + 2;
  args.push("-f", "lavfi", "-t", num(total), "-i", `color=c=${ink}:s=${size.width}x${barH}:r=${fps}`);
  args.push("-f", "lavfi", "-t", num(total), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");

  const chains: string[] = [`[0:v]format=rgba,setsar=1[s0]`];
  beats.forEach((b, i) => {
    const n = i + 1;
    const last = i === beats.length - 1;
    const delay = i === 0 ? 0 : FADE_DELAY;
    const fades = [`fade=t=in:st=${delay}:d=${FADE_IN}:alpha=1`];
    if (!last) fades.push(`fade=t=out:st=${num(b.duration)}:d=${FADE_OUT}:alpha=1`);
    chains.push(`[${n}:v]format=rgba,${fades.join(",")},setpts=PTS-STARTPTS+${num(b.start)}/TB[b${n}]`);
    // Eases out: moves fast at first, then settles.
    const y = `'${slidePx}*pow(min(1,max(0,1-(t-${num(b.start + delay)})/${SLIDE})),3)'`;
    chains.push(`[s${i}][b${n}]overlay=x=0:y=${y}:eof_action=pass:format=auto[s${n}]`);
  });
  chains.push(`[${barIn}:v]format=rgba,colorchannelmixer=aa=0.9[bar]`);
  chains.push(`[s${beats.length}][bar]overlay=x='-w+w*t/${num(total)}':y=0:eof_action=pass,format=yuv420p[v]`);

  args.push("-filter_complex", chains.join(";"));
  args.push("-map", "[v]", "-map", `${audioIn}:a`);
  args.push(
    "-c:v", "libx264",
    "-preset", input.preset ?? "veryfast",
    "-profile:v", "high",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-r", String(fps),
    "-g", String(fps * 2),
    "-c:a", "aac",
    "-b:a", "128k",
    "-ar", "48000",
    "-t", num(total),
    "-movflags", "+faststart",
    out,
  );
  return args;
}

/** Runs ffmpeg and rejects with its error output when it fails. */
export function runFfmpeg(args: string[], bin = ffmpegPath(), timeoutMs = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(
        new Error(
          (err as NodeJS.ErrnoException).code === "ENOENT"
            ? `ffmpeg wasn't found at ${bin}. Run corepack pnpm install, or set FFMPEG_PATH.`
            : `ffmpeg couldn't start: ${err.message}`,
        ),
      );
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed (${signal ?? `exit ${code}`}): ${stderr.trim().slice(-800)}`));
    });
  });
}

/** True when the ffmpeg binary can run. */
export async function ffmpegAvailable(bin = ffmpegPath()): Promise<boolean> {
  return runFfmpeg(["-hide_banner", "-version"], bin, 20_000).then(
    () => true,
    () => false,
  );
}

export interface RenderedShort {
  /** Length of the video, in seconds. */
  duration: number;
  /** A JPEG of the first line over the background, for previews. */
  poster: Buffer;
}

/**
 * Renders the script's on-screen lines to an MP4 at `outFile` (written to a temporary name first,
 * then moved, so a half-written file is never served).
 */
export async function renderShort(
  script: Pick<ShortScript, "beats" | "title">,
  settings: Settings,
  outFile: string,
  opts: { size?: { width: number; height: number }; fps?: number; preset?: string; bin?: string } = {},
): Promise<RenderedShort> {
  const beats = script.beats.length ? script.beats : [script.title];
  const size = opts.size ?? VIDEO_SIZE;
  const { timings, total } = beatTimings(beats);
  const dir = await mkdtemp(join(tmpdir(), "echo-short-"));
  try {
    const baseFile = join(dir, "base.png");
    const base = await renderShortBase(settings, size);
    await writeFile(baseFile, base);
    const layers: Buffer[] = [];
    const files = await Promise.all(
      beats.map(async (text, i) => {
        const png = await renderShortBeat(text, i, beats.length, settings, size);
        layers[i] = png;
        const file = join(dir, `beat-${i}.png`);
        await writeFile(file, png);
        return { file, ...timings[i]! };
      }),
    );
    const tmpOut = `${outFile}.${process.pid}.${Date.now()}.tmp.mp4`;
    const args = buildShortArgs({
      base: baseFile,
      beats: files,
      total,
      out: tmpOut,
      size,
      fps: opts.fps,
      preset: opts.preset,
      ink: inkFor(settings.brand.color),
    });
    try {
      await runFfmpeg(args, opts.bin);
      await rename(tmpOut, outFile);
    } finally {
      await rm(tmpOut, { force: true });
    }
    const poster = await sharp(base)
      .composite([{ input: layers[0]! }])
      .flatten({ background: settings.brand.color })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    return { duration: total, poster };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
