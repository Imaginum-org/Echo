/**
 * Helpers for scripts the desktop app runs as child processes. The app asks a child to stop by sending
 * {type:"echo:shutdown"} over the IPC channel (Windows has no SIGTERM), and a child whose parent disappears
 * stops on its own, so no process is ever left behind.
 */

// The IPC channel alone shouldn't keep a child alive once its work is done.
(process as unknown as { channel?: { unref(): void } }).channel?.unref();

/** Tells the desktop app this child is ready. */
export function ready(info: Record<string, unknown> = {}) {
  process.send?.({ type: "echo:ready", ...info });
}

/** Runs `fn` once when asked to stop (or when the parent goes away), then exits. */
export function onShutdown(fn: () => Promise<void> | void, graceMs = 20_000) {
  let started = false;
  const run = async () => {
    if (started) return;
    started = true;
    setTimeout(() => process.exit(0), graceMs).unref();
    try {
      await fn();
    } catch (err) {
      console.error(`shutdown: ${(err as Error).message}`);
    }
    process.exit(0);
  };
  process.on("message", (m: unknown) => {
    if (m && typeof m === "object" && (m as { type?: string }).type === "echo:shutdown") void run();
  });
  process.on("disconnect", () => void run());
  process.on("SIGTERM", () => void run());
  process.on("SIGINT", () => void run());
}
