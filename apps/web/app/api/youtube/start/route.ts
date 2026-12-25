import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { youtubeAuthUrl } from "@mkt/connectors";
import { youtubeConfig } from "@mkt/core";

/** Sends you to Google to let Echo upload to your YouTube channel. */
export async function GET() {
  const cfg = youtubeConfig();
  if (!cfg) return new Response("Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in Settings first.", { status: 400 });
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(youtubeAuthUrl(cfg.clientId, cfg.redirectUri, state));
  res.cookies.set("yt_state", state, { httpOnly: true, sameSite: "lax", maxAge: 600, path: "/" });
  return res;
}
