import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { aiConfig } from "./config";
import { extractJson, stripThinking } from "./json";

let client: Anthropic | undefined;

function getClient(): Anthropic {
  if (!client) {
    const cfg = aiConfig();
    client = new Anthropic({ baseURL: cfg.baseURL, apiKey: cfg.apiKey, maxRetries: 2, timeout: 10 * 60_000 });
  }
  return client;
}

export interface CompleteInput {
  system: string;
  prompt: string;
  maxTokens?: number;
}

/** One request to the configured model (local Qwen3 through Ollama, or Claude). Returns the text. */
export async function complete({ system, prompt, maxTokens = 1200 }: CompleteInput): Promise<string> {
  const cfg = aiConfig();
  const isLocal = !cfg.baseURL.includes("anthropic.com");
  let msg: Anthropic.Message;
  try {
    msg = await getClient().messages.create({
      model: cfg.model,
      // Hosted Claude models think before answering, and thinking counts toward max_tokens.
      max_tokens: isLocal ? maxTokens : Math.max(maxTokens, 8000),
      system: isLocal && cfg.noThink ? `${system}\n/no_think` : system,
      messages: [{ role: "user", content: prompt }],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionError && !(err instanceof Anthropic.APIConnectionTimeoutError)) {
      throw new Error(`Can't reach the AI model at ${cfg.baseURL}. ${isLocal ? "Is Ollama running?" : "Check your connection."}`);
    }
    if (err instanceof Anthropic.NotFoundError && isLocal) {
      throw new Error(`The model "${cfg.model}" isn't downloaded. Run: ollama pull ${cfg.model}`);
    }
    throw err;
  }
  if (msg.stop_reason === "refusal") throw new Error("The model declined to write this.");
  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  return stripThinking(text);
}

/**
 * Asks for JSON and validates it against a schema. Ollama's Anthropic API has no structured
 * outputs or tool_choice, so a reply that fails to parse or validate is retried with the error.
 */
export async function completeJson<S extends z.ZodType>(
  schema: S,
  input: CompleteInput,
  retries = 2,
): Promise<z.infer<S>> {
  let prompt = input.prompt;
  let lastError = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    const reply = await complete({ ...input, prompt });
    try {
      return schema.parse(extractJson(reply));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      prompt = `${input.prompt}\n\nYour previous reply could not be used (${lastError.slice(0, 300)}). Reply with only the JSON object, nothing else.`;
    }
  }
  throw new Error(`Model did not return valid JSON after ${retries + 1} tries: ${lastError}`);
}
