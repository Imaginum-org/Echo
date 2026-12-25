# Echo's MCP server

Echo includes an MCP (Model Context Protocol) server, so an AI assistant such as Claude Desktop or Claude Code
can read your queue and inbox, search your brand brain, and draft, edit, approve or reject posts for you.

- It runs on your computer and talks to the assistant over stdio (standard input and output). It **opens no
  network port**.
- It reads and writes Echo's own database and job queue directly, so the database must be running
  (`corepack pnpm db:lite`, or Docker). Drafts that Echo writes itself also need the worker running.
- Every change goes through the same checks and actions as the dashboard: the brand check, your autopilot
  level and the Telegram review window.
- It's built with the official MCP TypeScript SDK (`@modelcontextprotocol/server`, version 2).

## Tools

| Tool | What it does | Changes anything? |
|---|---|---|
| `get_queue` | Upcoming posts with time, platform, status, preview and ID, plus the autopilot level | No |
| `get_post` | One post in full: text, status, what happens next, brand-check notes, recent history | No |
| `get_inbox` | Open messages people sent you, with Echo's suggested replies | No |
| `get_settings_summary` | Brand, voice, themes, posting times, time zone, autopilot level, connected platforms | No |
| `search_brand_brain` | Searches your own material by meaning (needs Ollama's embedding model) | No |
| `get_insights` | The last 7 days: posts, top post, results by platform, best theme and time | No |
| `get_contacts_summary` | How many contacts opted in, are pending or unsubscribed, per channel. Counts only | No |
| `add_source` | Adds text or a web page to the brand brain | Yes |
| `draft_post` | Plans a post in one of a platform's posting times. Echo writes it, or saves text you give | Yes |
| `edit_post` | Replaces a post's text. Counts as approval, as on the dashboard, unless it breaks a rule | Yes |
| `approve_post` | Approves a post; it goes out publicly at its slot | Yes |
| `reject_post` | Rejects a post so it isn't published | Yes |

The read-only tools are marked as such, so assistants can run them without asking. Most assistants ask you
before running a tool that changes something.

Rules worth knowing:

- `draft_post` only uses the posting times on your Brand page: Echo skips posts whose slot isn't in the
  schedule. Without a time it takes the platform's next free posting time. Text given to `draft_post` is
  treated like a draft Echo wrote: it's checked, and the autopilot level decides whether it needs review.
- For YouTube Shorts, the text has three parts: `Title:`, `On screen:` (2 to 4 numbered lines) and
  `Description:`. See [youtube-shorts.md](youtube-shorts.md).
- There are no tools to send replies or messages; replies stay on the dashboard's Inbox page and in Telegram.
- `get_contacts_summary` returns counts only, never names, email addresses or chat IDs.

## The command

Every client starts the server with the same command. Use full paths; it works from any folder.

```
node <your Echo folder>/apps/mcp/bin/echo-mcp.mjs
```

For example, on Windows: `node D:/Echo/apps/mcp/bin/echo-mcp.mjs`; on macOS or Linux:
`node /home/you/echo/apps/mcp/bin/echo-mcp.mjs`. It loads the `.env` file in your Echo folder by itself.

Don't use `corepack pnpm mcp` in a client's settings: pnpm prints its own lines on standard output, which
breaks the protocol. (`corepack pnpm -s mcp` works from the Echo folder if you want to try it by hand.)

### Environment

It needs the same `.env` as the rest of Echo. The variables it uses:

| Variable | Why |
|---|---|
| `DATABASE_URL` | Required. Echo's database |
| `APP_SECRET` | Reads saved sign-ins (LinkedIn, YouTube) when it checks which platforms are connected |
| `AI_BASE_URL`, `AI_MODEL`, `EMBED_BASE_URL`, `EMBED_MODEL` | The brand check, and brand-brain search and adding |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_CHAT_ID` | Sends drafts made through MCP to your review chat |
| Platform variables | Only to show which platforms are connected; publishing is done by the worker |

Variables the client sets win over `.env`. To use another env file, set `ECHO_ENV_FILE` to its full path.

## Claude Desktop

Open *Settings → Developer → Edit Config*, which opens `claude_desktop_config.json`:

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

Add Echo under `mcpServers` (keep any servers already there):

```json
{
  "mcpServers": {
    "echo": {
      "command": "node",
      "args": ["D:/Echo/apps/mcp/bin/echo-mcp.mjs"]
    }
  }
}
```

Use forward slashes, or double backslashes (`D:\\Echo\\...`), in the path. Restart Claude Desktop. Echo's
tools appear under the tools button in the chat box. If `node` isn't found, give its full path as the command
(run `where node` on Windows or `which node` on macOS and Linux).

## Claude Code

From any folder:

```
claude mcp add echo -- node D:/Echo/apps/mcp/bin/echo-mcp.mjs
```

Add `--scope user` to have it in every project. Check it with `claude mcp list`, or `/mcp` inside Claude Code.

## Other MCP clients

Any client that can start a local stdio server works. Give it:

- **Command:** `node`
- **Arguments:** the full path to `apps/mcp/bin/echo-mcp.mjs`
- **Transport:** stdio
- **Environment:** none needed if your Echo folder has a `.env`; otherwise at least `DATABASE_URL` and
  `APP_SECRET`

For example, in clients that use the common `mcpServers` JSON format, the Claude Desktop block above works as
is.

## Privacy

The server sends nothing anywhere by itself. But whatever a tool returns goes to the model your assistant
uses: with Claude Desktop or Claude Code that's Anthropic's servers. That includes your posts, settings and,
with `get_inbox`, the messages people sent you and their display names. If that matters, use an assistant with
a local model, or don't call `get_inbox`. Contact details never leave Echo through MCP.

## Troubleshooting

- **"DATABASE_URL isn't set"** (in the client's MCP log): the `.env` wasn't found. Check the path in the
  command, or set `ECHO_ENV_FILE`.
- **"Is Echo's database running?"**: start it with `corepack pnpm db:lite` (or `docker compose up -d`).
- **The first tool call takes a few seconds:** Echo's core loads on first use, so the assistant connects
  quickly. Later calls are fast.
- **A drafted post stays "Being written":** the worker writes drafts; start Echo (`corepack pnpm dev`).
- **Search or add_source says Ollama isn't answering:** start Ollama and pull `nomic-embed-text`.
- **Logs:** the server writes its log to standard error, which clients show in their MCP log (Claude Desktop:
  `mcp-server-echo.log` in its logs folder).
