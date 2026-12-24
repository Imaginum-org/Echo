import { z } from "zod";
import { completeJson } from "@mkt/ai";
import type { Settings } from "@mkt/db";
import { contextBlock } from "./writer";

const CheckSchema = z.object({ pass: z.boolean(), issues: z.array(z.string()).default([]) });

/** A second model pass that checks claims against the context and the post against the voice. */
export async function selfCheck(
  settings: Settings,
  text: string,
  context: { title: string; content: string }[],
  what: "post" | "reply" = "post",
): Promise<{ pass: boolean; issues: string[] }> {
  const b = settings.brand;
  const label = what === "post" ? "a social media post" : "a reply to a member of the public";
  return completeJson(CheckSchema, {
    system: `You are a strict editor checking ${label} before it goes out for ${b.name || "a brand"}.
Brand description: ${b.about || "(none)"}
Offers: ${b.offers || "(none)"}
Voice: ${b.voice}
Reply with JSON only: {"pass": true or false, "issues": ["<short problem>", ...]}`,
    prompt: `Check the post. Fail it if:
1. It states a fact, number, name, result or link that the brand description and context don't support.
2. It doesn't match the voice.
3. It's misleading, offensive, spammy or makes promises the brand can't keep.

Context:
${contextBlock({ settings, context })}

Post:
${text}`,
    maxTokens: 600,
  });
}
