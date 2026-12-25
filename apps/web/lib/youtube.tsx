import { getYouTubeToken, youtubeConfig, youtubePrivacy, youtubeQuotaWarning } from "@mkt/core";
import { getSettings } from "@mkt/db";
import { db } from "./server";

/** Google's form for asking it to audit a project, so API uploads can be public. */
export const YOUTUBE_AUDIT_FORM = "https://support.google.com/youtube/contact/yt_api_form";

/** How to connect YouTube Shorts, for the Connections page. */
export const YOUTUBE_HOW =
  "Create a free Google Cloud project, turn on YouTube Data API v3, and make an OAuth client of type Web application with the redirect URL http://localhost:3000/api/youtube/callback. Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET, restart, then connect below.";

/** The YouTube-only part of its card on the Connections page: connect button, channel, privacy and quota notes. */
export async function YouTubeConnect({ connected }: { connected: boolean }) {
  const cfg = youtubeConfig();
  const [token, settings] = await Promise.all([
    getYouTubeToken(db()).catch(() => undefined),
    getSettings(db()).catch(() => undefined),
  ]);
  const quota = settings ? youtubeQuotaWarning(settings) : null;
  const privacy = youtubePrivacy();
  return (
    <>
      {connected && token?.channelTitle && <span className="muted small">Channel: {token.channelTitle}</span>}
      {cfg && (
        <div>
          <a className="btn" href="/api/youtube/start">
            {connected ? "Reconnect YouTube" : "Connect YouTube"}
          </a>
          {process.env.ECHO_DESKTOP && (
            <span className="muted small"> Google sign-in opens in your web browser; finish there and come back.</span>
          )}
        </div>
      )}
      <span className="muted small">
        Uploads as {privacy} (set YOUTUBE_PRIVACY to public, unlisted or private). Each Short is a 10 to 30 second vertical video
        Echo makes from the post; you can watch it on the Queue page before it goes out.
      </span>
      <span className="muted small">
        Videos uploaded from an unverified Google Cloud project stay private, whatever the setting, until Google audits the project.{" "}
        <a href={YOUTUBE_AUDIT_FORM} target="_blank" rel="noreferrer">
          Request an audit
        </a>
        .
      </span>
      {quota && (
        <div className="alert alert-warn">
          <span>{quota}</span>
        </div>
      )}
    </>
  );
}
