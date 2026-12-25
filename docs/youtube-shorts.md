# YouTube Shorts

Echo can post to YouTube as Shorts. For each YouTube posting time it writes a short script, turns it into a
vertical video of 10 to 30 seconds, sends it to you for review, and uploads it at the slot time. Like every
other platform, it uses only the official API (YouTube Data API v3) with your own free Google Cloud project.

## What a Short looks like

The writer makes three parts, saved as the post's text so you can read and edit them anywhere (dashboard,
Telegram or MCP):

```
Title: Why we roast on Mondays

On screen:
1. We roast every Monday.
2. Beans rest for two days.
3. They reach you at their best.

Description:
Fresh coffee takes a little planning. #coffee
```

- **Title:** up to 100 characters.
- **On screen:** 2 to 4 short lines (under 90 characters each). Each one is shown in turn in the video.
- **Description:** a few sentences and at most your hashtag limit. Echo adds `#Shorts` when it uploads.
  Hashtags in the description are also sent as the video's tags.

The brand check covers these limits too: a title that's too long, the wrong number of lines, or `<` and `>`
(which YouTube refuses) flag the draft, both when Echo writes it and when you edit it.

## The video

- 1080×1920 (9:16) H.264 MP4 at 30 frames a second, with a silent AAC audio track (some players expect one).
- Your brand colour (on the Brand page) as the background, your brand name at the top, and each
  on-screen line in large type. Lines slide up and fade in, cross-fade into the next one, and a thin bar along
  the top fills up as the video plays. The bottom quarter and right edge stay clear for YouTube's own buttons.
- Each line stays up for about 1.6 seconds plus 0.4 seconds a word, and the whole video is kept between 10
  and 30 seconds.
- Files are saved in `data/media` as `<post id>.mp4`, with a poster frame `<post id>.jpg`. The Queue page plays
  the video. Videos are never put on the public media address; they go straight from your computer to YouTube.

**When it's made:** right after the draft is written, so you can watch it before approving. It's sent to your
Telegram review chat as a reply to the draft. If you edit the on-screen lines (on the dashboard, in Telegram or
through MCP), the worker makes it again within a minute and sends the new one. Editing only the title or
description doesn't change the video. At the slot time Echo checks the video still matches the approved text,
and makes it again first if it doesn't.

**ffmpeg:** `corepack pnpm install` downloads a ready-made ffmpeg through the `ffmpeg-static` package. That
ffmpeg build is licensed under the GPL (version 3 or later); it runs as a separate program, and its licence
file is in `packages/core/node_modules/ffmpeg-static/`. To use an ffmpeg you installed yourself, set
`FFMPEG_PATH` in `.env` to its full path. Making one video takes a few seconds on a normal PC.

## Set it up

You need a Google account with a YouTube channel (create one at youtube.com first if you haven't).

1. **Create a Google Cloud project** (free, no billing needed): go to https://console.cloud.google.com, make a
   new project, then open *APIs & Services → Library*, find **YouTube Data API v3** and click **Enable**.
2. **OAuth consent screen:** choose *External*, fill in the app name (for example "Echo") and your email, and
   add yourself under *Test users*. Then click **Publish app** so its status is *In production*.
   - While a project is in *Testing*, Google ends the sign-in after 7 days and Echo stops being able to upload.
   - You don't need Google's app verification to use it yourself. When you connect, Google shows "Google
     hasn't verified this app"; it's your own project, so click *Advanced → Go to Echo (unsafe)*.
3. **Credentials:** *Create credentials → OAuth client ID → Web application*. Under *Authorised redirect
   URIs* add `http://localhost:3000/api/youtube/callback`. Copy the client ID and secret.
4. **`.env`:**

   ```
   YOUTUBE_CLIENT_ID=...apps.googleusercontent.com
   YOUTUBE_CLIENT_SECRET=...
   YOUTUBE_REDIRECT_URI=http://localhost:3000/api/youtube/callback
   YOUTUBE_PRIVACY=public
   ```

   `YOUTUBE_PRIVACY` is `public` (default), `unlisted` or `private`. `YOUTUBE_CATEGORY_ID` is optional
   (default 22, People & Blogs).
5. **Restart** the dashboard and worker, open **Connections** and click **Connect YouTube**. Allow both
   permissions: *upload videos* (to publish) and *view your YouTube account* (for the channel name and, on the
   Insights page, view and like counts). Echo saves the sign-in encrypted with `APP_SECRET`.
6. **Add posting times** on the Brand page, for example `youtube: tue,fri 17:00`.

## Your videos may stay private at first

YouTube's rule for API uploads: **videos uploaded from a Google Cloud project that Google hasn't audited are
locked to private**, whatever `YOUTUBE_PRIVACY` says, until the project passes Google's audit. Echo can't
change that. The upload still works, and you can watch the video on your channel.

To have uploads go out as public, ask Google for an audit with the YouTube API Services form:
https://support.google.com/youtube/contact/yt_api_form. It's free, and asks how the project uses the API.
Until then you can make each video public yourself in YouTube Studio.

## Quota

Each Google Cloud project gets 10,000 units a day for free. One upload costs about 1,600 units, so about 6
uploads a day fit, and reading statistics costs 1 unit per call. The Connections page warns when your
schedule has more than 5 YouTube posting times on one day. When the quota runs out, the upload fails with a
plain message and the quota resets at midnight Pacific time.

## Troubleshooting

| Message | What to do |
|---|---|
| "YouTube Shorts isn't connected" | Set the client ID and secret, restart, and click Connect YouTube. |
| "invalid_grant … Connect YouTube again" | The sign-in was revoked or expired (often a project still in *Testing*). Publish the app (step 2) and connect again. |
| "Google didn't return a refresh token" | Remove Echo's access at https://myaccount.google.com/permissions and connect again. |
| "this Google account has no YouTube channel yet" | Create a channel at youtube.com with the same account. |
| "the project's daily quota … is used up" | Wait for the reset, or post fewer Shorts a day. |
| "ffmpeg wasn't found" | Run `corepack pnpm install` again, or set `FFMPEG_PATH`. |
| The video is private on YouTube | See "Your videos may stay private at first" above. |
