# Learn: insights, the learning loop and the weekly report

Echo reads how each published post does, learns which themes and posting times work for you, and sends you a short report every Monday. Everything runs in the worker. You see it on the dashboard's **Insights** page.

## What you get

- **Insights page** (`/insights`): totals for the last 7, 30 or 90 days, a table per platform with the last sync result, a table per theme with its learned multiplier, a best-times heatmap, results by post length, your top five posts, suggestions you can apply or dismiss, a preview of the weekly report with **Send it now**, and the learning settings. **Sync now** reads every post from the last two weeks straight away.
- **Theme learning:** the planner gives themes that do well more turns, within limits you set.
- **Slot suggestions:** when one posting time on a platform clearly does better than another, Echo suggests moving the slot. Nothing moves until you click **Apply**.
- **Weekly report:** every Monday from 08:00 in your time zone, a Telegram message with last week's numbers.

## How often counts are read

The worker checks every hour and reads each post on this schedule:

| Post age | How often |
|---|---|
| First 48 hours | About every 2 hours |
| Up to 14 days | Once a day |
| Older | Not read any more |

Each reading is kept, so you can see how a post grew. If one platform fails (a bad token or a rate limit), the others still sync, and the Insights page shows the error next to that platform. A rate limit part way through keeps what was read; the rest is read in the next run.

## Setup per platform

Counts come only from each platform's official API, with the credentials Echo already has. Most platforms need nothing new.

| Platform | What Echo reads | What you need |
|---|---|---|
| Bluesky | Likes, reposts, replies, quotes | Nothing. Echo uses Bluesky's public API (`public.api.bsky.app`), which needs no sign-in, so it doesn't use up your daily sign-ins. |
| Mastodon | Favourites, boosts, replies (and quotes on servers that have them) | Nothing for public and unlisted posts. For posts with followers-only visibility, give your token the `read:statuses` scope as well. |
| Facebook Page | Reactions, comments, shares | Nothing: your Page token already has `pages_read_engagement`. For **views and clicks**, also tick `read_insights` when you make the token, then run `corepack pnpm meta:token` again. |
| Instagram | Likes, comments | Nothing new. For **reach, saves, shares and views**, also tick `instagram_manage_insights` and run `corepack pnpm meta:token` again. |
| Threads | Views, likes, replies, reposts, quotes | Threads only shares these through insights: make a new token that also has `threads_manage_insights`, and put it in `THREADS_ACCESS_TOKEN`. |
| YouTube Shorts | Views, likes, comments | Nothing: the YouTube connection already has the `youtube.readonly` scope. Each sync costs 1 unit of the 10,000 a day your Google Cloud project gets. |
| LinkedIn | Not available | LinkedIn only shares post statistics with apps approved for its Community Management API (the `r_member_postAnalytics` scope), which is reviewed by LinkedIn and meant for companies. Echo's LinkedIn app uses Share on LinkedIn, which can post but not read statistics. |
| Telegram channel | Not available | The Telegram Bot API doesn't give bots the view count of channel posts. |
| Discord | Not available | Discord webhooks can post but can't read reactions or views. |

When a permission is missing, Echo keeps reading what it can and shows a note on the Insights page, for example "Facebook views and clicks need the read_insights permission".

## How posts are scored

1. **Engagement** for a post is likes + 2 × reposts + 2 × quotes + 3 × replies (+ 0.5 × link clicks where Facebook reports them). Views are left out, because few platforms report them.
2. **Score** is that engagement against the median post on the same platform over the last 90 days: 1.0× is a typical post, 2.0× is twice as good. This way a big Instagram account doesn't drown out a small Mastodon one.
3. Only posts at least 24 hours old are used for learning, so brand-new posts don't drag the numbers down.
4. A group of posts (a theme, a time, a length) is summed up by its **typical score**, the geometric mean, so one viral post can't swing it.

## Theme learning

- Each theme's typical score is compared with all your posts. That ratio becomes the theme's **multiplier**, and the planner multiplies the theme's weight (from Brand and schedule) by it.
- A theme needs at least **5 scored posts** (you can change this) before its multiplier counts. Until then it stays at 1.0×.
- With few posts the multiplier stays close to 1.0× and moves towards the measured ratio as posts add up (half way at twice the minimum).
- It's always kept between **0.5× and 2×** (you can change both). A theme you set to weight 3 with a 0.5× multiplier still posts as often as a weight-1.5 theme.
- **Exploration:** one pick in ten goes to the theme used longest ago, so a theme with a low multiplier keeps being tried and can recover.
- The worker reloads the multipliers after every sync and every 10 minutes, so changes to the learning settings reach the planner within 10 minutes.

## Slot suggestions

Echo compares the times each platform posts at (your slot times). When another time on the same platform has a typical score at least **1.5×** as high, and both times have at least 5 scored posts, it suggests moving the slot, for example:

> Bluesky posts at 18:00 get 2.1× the engagement of posts at 09:00. Move the Tuesday 09:00 slot to 18:00?

- **Apply** changes the slot in your schedule and plans the new times at once. Posts already planned at the old time are skipped, as with any schedule change.
- **Dismiss** hides it for good; Echo won't suggest the same change again.
- Days that already have a slot at the better time stay where they are, so you never lose a post.
- Suggestions need posts at two or more times on the same platform. With one slot time per platform there is nothing to compare.
- **Automatic changes** (off by default): on the Full auto level, with "Apply slot suggestions automatically" on, Echo applies at most one suggestion a week and sends you a Telegram message saying what changed. On any other level suggestions always wait for you.

## Weekly report

- Sent to your Telegram (the review chat, `TELEGRAM_OWNER_CHAT_ID`) every Monday from 08:00 in the time zone set on Brand and schedule. If the computer is off then, it goes out when the worker is next running on Monday or Tuesday.
- It covers Monday to Sunday of the week before, compared with the week before that: posts published, the top post with its link, likes + reposts + replies + quotes per platform with the change, the best theme and best posting time (once they have enough posts), inbox messages received and replied, new subscribers (when contacts are set up) and how many suggestions are waiting.
- Weeks with no posts and no messages are skipped.
- The **This week** box on the Insights page shows the same report for the last 7 days. **Send it now** sends that version.

## Learning settings

On the Insights page, under *Learning settings*:

| Setting | Default | What it does |
|---|---|---|
| Use what Echo learns | On | Off: counts are still read and shown, but the planner ignores them and no suggestions are made. |
| Posts needed before a theme or time counts | 5 | Fewer react faster but are noisier. |
| Lowest theme multiplier | 0.5 | The least a poorly performing theme's weight is multiplied by. |
| Highest theme multiplier | 2 | The most a well performing theme's weight is multiplied by. |
| Apply slot suggestions automatically | Off | Full auto level only; at most one change a week, with a Telegram message. |

They are saved in their own settings row (key `learning`), separate from the brand settings.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Not read yet" next to every platform | The worker isn't running, or no post is due yet. Start it with `corepack pnpm worker` (or `corepack pnpm dev`) and choose **Sync now**. |
| Threads: "make a new Threads token that also has the threads_manage_insights permission" | Add that permission to your Meta app's Threads use case, make a new long-lived token and put it in `THREADS_ACCESS_TOKEN`. |
| Mastodon: "give the token the read:statuses scope" | Your post was followers-only. Make a new token with `read:statuses` added. |
| "Couldn't find N post(s)" | The posts were deleted on the platform, or the token now belongs to another account. |
| YouTube: "returned 429" | The daily API quota is used up (uploads cost about 1,600 units each). It resets at midnight Pacific time. |
| No suggestions | Each time needs 5 scored posts, and a time must do 1.5× as well as another. Posting at two or more times per platform gives Echo something to compare. |
| The report didn't arrive | Check `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_CHAT_ID`, and that the worker was running on Monday or Tuesday. |

## For developers

- **Tables** (migration `0004_learn.sql`): `post_metrics` (one row per reading; `post_metrics_latest` is a view with the newest row per post) and `learn_suggestions` (`key` is unique, so a dismissed suggestion stays dismissed). Sync results per platform are in the `state:learn:sync` settings row.
- **Queues** (created in `packages/core/src/learn/jobs.ts`): `learn-sync` runs at minute 7 of every hour, reads the due posts and then runs the learning loop; `learn-report` runs at minute 3 and sends the report when due. `requestMetricsSync(boss)` queues a sync of every post from the last 14 days.
- **Code:** readers in `packages/connectors/src/metrics/`, scoring in `packages/core/src/learn/score.ts`, suggestions in `learn/suggest.ts`, the loop in `learn/model.ts`, the report in `learn/report.ts`. `pickTheme` in `planner.ts` takes an optional `ThemeLearning`; by default it uses what the worker last set with `setThemeLearning`.
- **Tests:** `packages/connectors/test/learn-metrics.test.ts` (recorded API responses, fetch mocked) and `packages/core/test/learn.test.ts` (scoring, multipliers, seeded planner, suggestions, report text, and sync and learning against an in-memory database).
