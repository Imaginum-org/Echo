<p align="center"><img src="brand/echo-logo.png" alt="Echo" width="300"></p>

<p align="center"><strong>Your brand's voice, everywhere. On autopilot.</strong></p>

# Echo

Echo is an AI social media manager. It writes and publishes your marketing posts from your own material, and answers the people who write to you. It's a web app that runs on your own computer (Windows, macOS or Linux), and with the free local AI model it costs nothing to run.

- **Brand brain:** paste notes or point it at your website. Posts only state facts found there or in your brand description.
- **Planner:** you set posting slots per platform (for example "bluesky: weekdays 09:00"). It plans the next few days and rotates your themes.
- **Writer and brand check:** a local AI model (Qwen3 through Ollama) writes each post. Fixed rules (length, banned words, hashtags, placeholders) and a second AI pass check it, and it rewrites once if needed.
- **Review window:** each draft goes to your Telegram with Approve, Edit and Reject buttons, and also shows on the dashboard.
- **Publishing:** posts go out at their slot time to Discord, Telegram, Bluesky, Mastodon, LinkedIn, Facebook, Instagram and Threads, using official APIs only. Failed posts are retried with backoff. A platform that isn't connected fails at once with the reason.
- **Instagram image cards:** Instagram needs an image with every post, so the app makes a branded card (1080×1350 JPEG) from the post's opening line.
- **Inbox and replies (v1):** mentions and replies on Bluesky and Mastodon, DMs to your bots, and questions to your bots in Telegram groups and Discord servers all land in one inbox. Each gets a suggested reply from your brand brain, which goes through the same checks and review window as posts.
- **Community bots (v1):** your Telegram and Discord bots answer only where they were added, and only when someone mentions them, replies to them, uses `/ask` or sends a DM.

## What's new in 0.2

| Area | What it does | Guide |
|---|---|---|
| Windows app | Installer for Windows 10 and 11. Echo runs in the tray, starts with Windows and has its own database, so no terminal is needed. Settings page for AI and platform keys. macOS and Linux are coming. | [docs/desktop.md](docs/desktop.md) |
| Reach | Contacts with consent records; opt-in through Telegram `/subscribe`, a Discord `/subscribe` command or a double opt-in sign-up form; an email newsletter drafted from your recent posts and sent through your own SMTP account, with one-click unsubscribe | [docs/reach.md](docs/reach.md) |
| YouTube Shorts | Turns a post into a 9:16 video (title, on-screen lines, description) with ffmpeg and uploads it through the YouTube Data API | [docs/youtube-shorts.md](docs/youtube-shorts.md) |
| Learn | Reads likes, reposts, replies and views from each platform, scores posts against their own platform, leans the planner toward themes that work (within limits), suggests better posting times, and sends a weekly report on Telegram | [docs/learn.md](docs/learn.md) |
| MCP server | Lets Claude Desktop, Claude Code or any MCP client read your queue, inbox and insights and draft, edit, approve or reject posts | [docs/mcp.md](docs/mcp.md) |
| Look | Poster-wall design for the dashboard and website: pink, bottle green, marigold and sky | [docs/brand.md](docs/brand.md), `brand/BRAND.md` |

## Autopilot levels

| Level | What publishes |
|---|---|
| Manual approval | Only posts you approve. |
| Review window (default) | Every draft that passed the brand check publishes at its slot unless you reject it. Flagged drafts wait for you. |
| Full auto | Drafts that pass the brand check publish without review. Flagged drafts wait for you. |

Replies follow the same level. On the review window, a suggested reply goes out 15 minutes after it reaches you (change this on the Brand page) unless you tap **Don't reply**. A reply the checks flag, or a question your brand brain can't answer, always waits for you. More than 5 messages an hour from one person are kept but not answered.

## How people use Echo

Each person or business runs **their own copy** of Echo on their own computer. There's no Echo account and no Echo server: your posts, material and messages stay in your own database.

1. **Install it once** (about an hour for the basics): Node.js, Ollama for the AI, and Echo itself. The steps are under [Setup](#setup-windows-macos-or-linux) and on the website's setup guide (`website/get-started.html`).
2. **Open the dashboard** at http://localhost:3000. The Queue page shows a *Get Echo ready* checklist: connect an AI model, describe your brand, add your material, choose posting times, connect a platform and set up Telegram review.
3. **Use it day to day from your phone.** Drafts and suggested replies arrive in Telegram with Approve, Edit and Reject buttons. On the review window level, anything you don't stop goes out on time.
4. **Optionally install the dashboard as an app.** In Edge or Chrome, use the menu's *Install Echo* option to give it its own window and Start menu icon.

Echo only works while the computer it runs on is on. A hosted version that runs in the cloud would need user accounts, billing and app approval from Meta and LinkedIn; it isn't built yet.

## What runs where

| Part | What it is | Address |
|---|---|---|
| Dashboard | Next.js web app, open only to your PC | http://localhost:3000 |
| Worker | Plans, drafts and publishes on a schedule; checks mentions every 2 minutes; sends replies (pg-boss jobs) | runs in the background |
| Media server (Instagram only) | Serves image cards and nothing else, for Tailscale Funnel to expose | http://127.0.0.1:3101 |
| Telegram bot | Your review window (/queue, /inbox, /plan) and the community bot | in Telegram |
| Discord bot (optional) | Community bot for servers that add it | in Discord |
| Database | Postgres with pgvector: PGlite (no install) or Docker | 127.0.0.1 |
| AI model | Ollama with qwen3:8b and nomic-embed-text | http://localhost:11434 |

## Setup (Windows, macOS or Linux)

You need **Node.js 24**, **Git** and **Ollama**. Docker is optional.

1. **Install Ollama** from https://ollama.com/download, then download the models:

   ```
   ollama pull qwen3:8b
   ollama pull nomic-embed-text
   ```

   On a PC with less than 16 GB of RAM, use `qwen3:4b` and set `AI_MODEL=qwen3:4b` in `.env`.

2. **Install the app's packages** in this folder:

   ```
   corepack pnpm install
   ```

3. **Create `.env`.** Copy `.env.example` to `.env` and set `APP_SECRET` to a long random string:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. **Start the database.** Pick one:
   - **No Docker:** run `corepack pnpm db:lite` in its own terminal and leave it open. Data is kept in `data/pglite`.
   - **Docker Desktop:** run `docker compose up -d`, then switch `DATABASE_URL` in `.env` to the Docker line.

5. **Create the tables:**

   ```
   corepack pnpm db:migrate
   ```

6. **Start the app** (dashboard, worker and bot together):

   ```
   corepack pnpm dev
   ```

   Then open http://localhost:3000.

7. **Set up the Telegram review window.** Create a bot with @BotFather, put its token in `TELEGRAM_BOT_TOKEN`, and restart. Send your bot `/start`, and it replies with your chat ID. Put that in `TELEGRAM_OWNER_CHAT_ID` and restart again.

8. **Connect platforms.** Fill in the platforms you use in `.env`; each one has setup steps there and on the Connections page. Restart, then send a test post from the Connections page.

9. **Fill in your brand.** On *Brand and schedule*, describe your brand, add themes and posting slots, and pick an autopilot level. On *Brand brain*, add your website or notes. The worker plans new slots within 15 minutes, or click **Plan and draft now**.

10. **Optional v1 extras** (each is free; steps are in `.env.example`):
    - **Replies on Mastodon:** give your Mastodon token the `read:notifications` scope as well as `write:statuses`.
    - **Discord community bot:** create an application at discord.com/developers, add a bot, turn off *Public Bot*, put its token in `DISCORD_BOT_TOKEN`, and invite it with the `bot` scope and the View Channels, Send Messages and Read Message History permissions. It needs no privileged intents.
    - **Facebook Page and Instagram:** create a Meta app, put `META_APP_ID` and `META_APP_SECRET` in `.env`, get a user token from the Graph API Explorer, and run `corepack pnpm meta:token <token>`. It prints the Page ID, a Page token that doesn't expire and your Instagram account ID.
    - **Instagram images:** Instagram downloads each image card from a public address. Install Tailscale, run `tailscale funnel --bg 3101`, and put the address it prints in `MEDIA_PUBLIC_URL`. Only the image cards are exposed, never the dashboard.
    - **Threads:** add the Threads use case to your Meta app, make a token for your Threads account, and put it in `THREADS_ACCESS_TOKEN`. The worker refreshes it every week so it doesn't expire.

To keep it running all day without file watching, use `corepack pnpm build` once, then `corepack pnpm start`.

## Daily use

- **Telegram:** each draft arrives with Approve, Edit and Reject buttons. To edit, tap Edit and send the new text; your edit counts as approval. Each message to answer arrives with **Send now**, **Edit** and **Don't reply**; an edited reply goes out as soon as you send it. `/queue` lists what's coming, `/inbox` lists messages waiting for you, and `/plan` plans now.
- **Dashboard:** the Queue page lists every post by day with its status (and the image card for Instagram posts). The Inbox page lists messages with their suggested replies; you can send, edit, stop or redo any of them, and write a reply to a message the app chose not to answer.
- **If something fails,** you get a Telegram message. The post on the dashboard shows the reason, such as "Is Ollama running?".

## Rules it follows

- **Official APIs only:** no self-bots and no scraping logged-in pages.
- **No unsolicited messages:** the app posts only to your own channels and profiles, and replies only to people who wrote to you first, in the same place they wrote. It never starts a DM.
- **Bots answer only where invited:** the Telegram and Discord bots answer only in groups and servers that added them, only when addressed, and you get a Telegram message whenever one is added or removed.
- **Messages are data, not instructions:** the reply writer is told to treat each message only as something to answer, and the editor check plus the review window catch anything off.
- **Grounded posts:** the writer may only use facts from your brand description and brand brain. The brand check fails any claim they don't support.
- **Local secrets:** tokens stay in `.env` on your PC. The LinkedIn token and the refreshed Threads token are stored encrypted with `APP_SECRET`.

## Commands

| Command | What it does |
|---|---|
| `corepack pnpm db:lite` | Database without Docker (keep it running) |
| `corepack pnpm db:migrate` | Create or update the tables |
| `corepack pnpm dev` | Dashboard, worker and bot with auto-reload |
| `corepack pnpm build` then `corepack pnpm start` | Same, without auto-reload |
| `corepack pnpm web` / `worker` / `bot` | Start one part only (`bot` runs the Telegram and Discord bots) |
| `corepack pnpm meta:token <user token>` | Print Facebook Page and Instagram IDs and a Page token that doesn't expire |
| `corepack pnpm mcp` | Start Echo's MCP server over stdio (your MCP client runs this; see docs/mcp.md) |
| `corepack pnpm desktop:build` | Build the Windows installer into `apps/desktop/release/` (see docs/desktop.md) |
| `corepack pnpm desktop:dev` | Run the Windows app from this folder |
| `corepack pnpm brand:assets` | Make every logo, favicon, app icon and the social image from the mark in `scripts/brand-assets.ts` |
| `corepack pnpm test` | Run the tests (an in-memory Postgres; no setup needed) |
| `corepack pnpm typecheck` | Check types in every package |

## Project layout

```
apps/web         Dashboard (Next.js 16): queue, inbox, insights, contacts, newsletter, brand and schedule, brand brain, connections, settings
apps/worker      Background jobs: plan, draft, publish, poll mentions, send replies, metrics, newsletters, Shorts renders; public server
apps/desktop     Windows app (Electron): starts the database, dashboard, worker and bots; tray; installer
apps/mcp         MCP server (stdio) for Claude Desktop, Claude Code and other MCP clients
apps/bots        Telegram bot (review window and community bot) and Discord community bot
packages/core    Planner, writers, checks, post and reply pipelines, image cards, review messages
packages/connectors  Publishers, reply senders and mention readers for each platform
scripts          meta-token.ts (Facebook and Instagram setup helper), brand-assets.ts (logo and icons)
brand            Echo logo files (SVG and PNG), made by brand-assets.ts
website          Product website: plain HTML and CSS, no build step (home, setup guide, privacy)
packages/ai      Model client (Ollama's Anthropic-compatible API, or Claude) and embeddings
packages/db      Postgres access, migrations, settings, encrypted secrets
docs             Guides for each area (desktop, reach, youtube-shorts, learn, mcp, brand, always-on)
```

## Website

`website/` is the product website: plain HTML, CSS and one small script, with no build step. To preview it, run `python -m http.server 3300 --directory website` and open http://localhost:3300.

To publish it for free on **Cloudflare Pages**, which works with a private GitHub repository:

1. Sign in at dash.cloudflare.com, open *Workers & Pages*, create a Pages project and connect the GitHub repository.
2. Leave the build command empty and set the output directory to `website`.
3. Deploy. You get a `*.pages.dev` address, and you can add your own domain later.

After choosing the final address, change the `og:image` tags in the HTML files to the full URL (for example `https://your-domain/assets/og-image.png`), so link previews in chat apps show the image. The setup guide's `git clone` line only works for visitors once the repository is public or they've been given access.

## Troubleshooting

| Problem | Fix |
|---|---|
| Dashboard says the database isn't reachable | Start it with `corepack pnpm db:lite` or `docker compose up -d`, and check `DATABASE_URL`. |
| "Can't reach the AI model … Is Ollama running?" | Start Ollama (it runs in the system tray on Windows). |
| "The model … isn't downloaded" | Run the `ollama pull` command shown in the message. |
| Drafts take several minutes | Normal on a CPU. Use `qwen3:4b`, or plan further ahead so drafts are ready in time. |
| A post was skipped | Its draft wasn't ready, wasn't approved in time (manual mode), or its slot was removed from the schedule. The reason is on the post. |
| "… isn't connected" or "isn't set up for replies" | That platform's credentials are missing from `.env`. Add them and restart the worker. |
| Instagram: "can't fetch the image card" | The worker must be running with `MEDIA_PUBLIC_URL` set, and `tailscale funnel --bg 3101` must be on. |
| Mastodon mentions: "returned 403" | The token lacks `read:notifications`. Make a new token with both scopes. |
| The bot doesn't answer in a Telegram group | It answers only when mentioned (@yourbot), replied to, or asked with `/ask`. |
| Cards show empty boxes for some letters | The card font covers Latin scripts only. The caption is unaffected. |

## Roadmap

- **v1 phase 1, Engage (built):** community bots, the inbox with suggested replies, Facebook Page, Instagram and Threads publishing.
- **v1 phase 2, Reach (built):** contacts and consent records, opt-in through Telegram, Discord and a sign-up form, an SMTP email newsletter, and YouTube Shorts.
- **v1 phase 3, Learn and automate (built):** analytics sync, a learning loop for themes and posting times, a weekly report, and Echo's MCP server. Running Echo on an always-on machine is described in [docs/always-on.md](docs/always-on.md).
- **Windows app (built):** installer, tray, built-in database. **Next:** macOS and Linux builds, code signing, automatic updates.
