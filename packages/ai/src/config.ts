export interface AiConfig {
  /** Anthropic Messages API base URL: Ollama (http://localhost:11434) or https://api.anthropic.com. */
  baseURL: string;
  apiKey: string;
  model: string;
  /** Qwen3 thinks before answering unless told not to. Off by default to keep CPU drafting fast. */
  noThink: boolean;
  embedURL: string;
  embedModel: string;
}

export function aiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  return {
    baseURL: env.AI_BASE_URL || "http://localhost:11434",
    apiKey: env.AI_API_KEY || "ollama", // Ollama requires a key but ignores it
    model: env.AI_MODEL || "qwen3:8b",
    noThink: (env.AI_NO_THINK ?? "true") !== "false",
    embedURL: env.EMBED_BASE_URL || "http://localhost:11434",
    embedModel: env.EMBED_MODEL || "nomic-embed-text",
  };
}
