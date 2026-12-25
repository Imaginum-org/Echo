let cached: { token: string; username: string | null } | undefined;

/** The Telegram bot's username, for the t.me/<bot>?start=subscribe link. Asked once, then kept. */
export async function telegramBotUsername(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return null;
  if (cached?.token === token) return cached.username;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(2500) });
    const body = (await res.json()) as { ok?: boolean; result?: { username?: string } };
    cached = { token, username: body.ok ? (body.result?.username ?? null) : null };
  } catch {
    return null; // offline: try again next time
  }
  return cached.username;
}
