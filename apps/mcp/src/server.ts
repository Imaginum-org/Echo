import { McpServer, type CallToolResult, type ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { PLATFORMS } from "@mkt/db";
import { ToolProblem } from "./problem";
import type * as Tools from "./tools";
import type { ToolDeps } from "./tools";

export const SERVER_INFO = { name: "echo", version: "1.0.0" } as const;

const INSTRUCTIONS = `Echo is a self-hosted social media manager. These tools read and change its posting queue, inbox and brand brain on this computer.
- Posts go through the same checks and review as on Echo's dashboard. The autopilot level decides what publishes without review.
- Ask before approving, editing or rejecting a post unless the person clearly asked for it: approved posts go out publicly at their slot.
- Posts may only state facts from the brand brain or brand description; use search_brand_brain to check.
- Times are in the brand's time zone (see get_settings_summary).`;

const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

const postId = z.string().describe("The post's ID, from get_queue or get_post.");

type ToolsModule = typeof Tools;

/** Which optional tools to offer, and how the tool code is loaded. */
export interface ServerOptions {
  insights?: boolean;
  contacts?: boolean;
  /**
   * Loads the tool code. Echo's core takes several seconds to load, so it's loaded on the first
   * call (and warmed up in the background) rather than before the client's first request.
   */
  loadTools?: () => Promise<ToolsModule>;
}

type Handler = { [K in keyof ToolsModule]: ToolsModule[K] extends (deps: ToolDeps, args: never) => Promise<string> ? K : never }[keyof ToolsModule];

export function createEchoServer(deps: ToolDeps, options: ServerOptions = {}): McpServer {
  const load = options.loadTools ?? (() => import("./tools"));
  const wrap =
    <A>(name: Handler) =>
    async (args: A): Promise<CallToolResult> => {
      try {
        const fn = (await load())[name] as unknown as (deps: ToolDeps, args: A) => Promise<string>;
        return { content: [{ type: "text", text: await fn(deps, args) }] };
      } catch (err) {
        const message =
          err instanceof ToolProblem
            ? err.message
            : `Echo couldn't do that: ${err instanceof Error ? err.message : String(err)}${/ECONNREFUSED|connect/i.test(String(err)) ? ". Is Echo's database running (corepack pnpm db:lite)?" : ""}`;
        return { content: [{ type: "text", text: message }], isError: true };
      }
    };
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });

  server.registerTool(
    "get_queue",
    {
      title: "Posting queue",
      description:
        "Lists upcoming posts with their time, platform, status and a preview, plus the autopilot level. Use it to see what will go out and to find post IDs.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(30).optional().describe("How many days ahead to list. Default 7."),
        platform: z.enum(PLATFORMS).optional().describe("Only this platform."),
        include_done: z.boolean().optional().describe("Also list posts from the last hour that were published, rejected, skipped or failed."),
      }),
      annotations: { ...READ, title: "Posting queue" },
    },
    wrap("getQueue"),
  );

  server.registerTool(
    "get_post",
    {
      title: "Post details",
      description: "Shows one post in full: its text, status, what happens next, anything the brand check flagged, and its recent history.",
      inputSchema: z.object({ id: postId }),
      annotations: { ...READ, title: "Post details" },
    },
    wrap("getPostDetails"),
  );

  server.registerTool(
    "get_inbox",
    {
      title: "Open inbox",
      description:
        "Lists open messages people sent to the brand (mentions, replies, DMs and questions to the bots) with Echo's suggested replies. Replies are sent from the dashboard or Telegram.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(100).optional().describe("Most messages to list. Default 20.") }),
      annotations: { ...READ, title: "Open inbox" },
    },
    wrap("getInbox"),
  );

  server.registerTool(
    "get_settings_summary",
    {
      title: "Brand and schedule",
      description: "Summarises the brand description, voice, themes, posting times, time zone, autopilot level and which platforms are connected.",
      inputSchema: z.object({}),
      annotations: { ...READ, title: "Brand and schedule" },
    },
    wrap("getSettingsSummary"),
  );

  server.registerTool(
    "search_brand_brain",
    {
      title: "Search the brand brain",
      description:
        "Searches the brand's own material (notes and web pages added to Echo) by meaning and returns the closest passages. Needs the local embedding model (Ollama).",
      inputSchema: z.object({
        query: z.string().min(1).describe("What to look for, in plain words."),
        limit: z.number().int().min(1).max(20).optional().describe("How many passages. Default 5."),
      }),
      annotations: { ...READ, title: "Search the brand brain" },
    },
    wrap("searchBrandBrain"),
  );

  server.registerTool(
    "add_source",
    {
      title: "Add to the brand brain",
      description:
        "Adds text, or a web page (and optionally a few pages linked from it on the same site), to the brand brain, so posts and replies can use its facts. Give either text or url.",
      inputSchema: z.object({
        text: z.string().optional().describe("Notes to add, such as product facts or an FAQ."),
        title: z.string().optional().describe("A short title for the text. Default: its first line."),
        url: z.string().optional().describe("A public web page to read, starting with https://"),
        max_pages: z.number().int().min(1).max(10).optional().describe("With url: how many pages on that site to read. Default 1."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true, title: "Add to the brand brain" },
    },
    wrap("addSource"),
  );

  server.registerTool(
    "draft_post",
    {
      title: "Draft a post",
      description:
        "Plans a post in one of the platform's posting times. Without text, Echo writes it from the theme and the brand brain (the worker must be running). With text, the text is saved as the draft. Either way it goes through the brand check and review, and the autopilot level decides whether it publishes without review. Without a time, the next free posting time is used.",
      inputSchema: z.object({
        platform: z.enum(PLATFORMS).describe("Where it will be posted."),
        time: z.string().optional().describe("One of the platform's posting times, as YYYY-MM-DD HH:MM in the brand's time zone."),
        theme: z.string().optional().describe("What the post is about. Default: one of the brand's themes."),
        text: z.string().optional().describe("The post itself, if you've written it. For YouTube Shorts use: Title:, On screen: (2 to 4 numbered lines), Description:."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true, title: "Draft a post" },
    },
    wrap("draftPost"),
  );

  server.registerTool(
    "edit_post",
    {
      title: "Edit a post",
      description:
        "Replaces a post's text. Like an edit on the dashboard, the edit counts as approval unless it breaks a fixed rule (length, banned words, hashtags), in which case the post waits for another edit.",
      inputSchema: z.object({ id: postId, text: z.string().min(1).describe("The full new text.") }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true, title: "Edit a post" },
    },
    wrap("editPostText"),
  );

  server.registerTool(
    "approve_post",
    {
      title: "Approve a post",
      description: "Approves a post that is waiting for review or was flagged. It then goes out publicly at its slot.",
      inputSchema: z.object({ id: postId }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true, title: "Approve a post" },
    },
    wrap("approve"),
  );

  server.registerTool(
    "reject_post",
    {
      title: "Reject a post",
      description: "Rejects a post so it won't be published. Its slot stays empty unless it's regenerated on the dashboard.",
      inputSchema: z.object({ id: postId }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false, title: "Reject a post" },
    },
    wrap("reject"),
  );

  if (options.insights !== false) {
    server.registerTool(
      "get_insights",
      {
        title: "Weekly insights",
        description: "The last 7 days: posts published, the top post, results by platform against the week before, and the best theme and posting time so far.",
        inputSchema: z.object({}),
        annotations: { ...READ, title: "Weekly insights" },
      },
      wrap("getInsights"),
    );
  }

  if (options.contacts !== false) {
    server.registerTool(
      "get_contacts_summary",
      {
        title: "Contact counts",
        description: "How many contacts opted in, are waiting to confirm or unsubscribed, per channel. Counts only; no names or addresses.",
        inputSchema: z.object({}),
        annotations: { ...READ, title: "Contact counts" },
      },
      wrap("getContactsSummary"),
    );
  }

  return server;
}
