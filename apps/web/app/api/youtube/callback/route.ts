import { NextResponse, type NextRequest } from "next/server";
import { youtubeChannel, youtubeExchangeCode } from "@mkt/connectors";
import { saveYouTubeToken, youtubeConfig } from "@mkt/core";
import { db } from "@/lib/server";

/** Google sends you back here after you allow access; the tokens are saved encrypted. */
export async function GET(req: NextRequest) {
  const back = (params: Record<string, string>) => {
    const res = NextResponse.redirect(new URL(`/connections?${new URLSearchParams(params)}`, req.url));
    res.cookies.delete("yt_state");
    return res;
  };
  const q = req.nextUrl.searchParams;
  if (q.get("error")) {
    const why = q.get("error") === "access_denied" ? "access wasn't allowed" : (q.get("error_description") ?? q.get("error"));
    return back({ error: `YouTube isn't connected: ${why}.` });
  }
  const code = q.get("code");
  const state = q.get("state");
  if (!code || !state || state !== req.cookies.get("yt_state")?.value) {
    return back({ error: "The YouTube sign-in expired or didn't match. Try Connect YouTube again." });
  }
  const cfg = youtubeConfig();
  if (!cfg) return back({ error: "Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in Settings first." });
  try {
    const token = await youtubeExchangeCode(code, cfg);
    if (token.scope && !token.scope.includes("youtube.upload")) {
      return back({ error: "Google didn't grant upload access. Try again and tick every box on the consent screen." });
    }
    const channel = token.accessToken ? await youtubeChannel(token.accessToken).catch(() => undefined) : undefined;
    await saveYouTubeToken(db(), { ...token, channelId: channel?.id, channelTitle: channel?.title });
    return back({ saved: channel ? `YouTube connected: ${channel.title}.` : "YouTube connected." });
  } catch (err) {
    return back({ error: err instanceof Error ? err.message : String(err) });
  }
}
