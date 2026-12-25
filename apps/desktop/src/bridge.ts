/**
 * Put first in the worker and bots bundles by the desktop build. Those programs already finish their work on
 * SIGTERM, but Windows can't send signals, so the desktop app asks over IPC instead; this turns that request
 * (or the app going away) into a SIGTERM event.
 */
(process as unknown as { channel?: { unref(): void } }).channel?.unref();

if (process.send) {
  let asked = false;
  const stop = () => {
    if (asked) return;
    asked = true;
    setTimeout(() => process.exit(0), 25_000).unref();
    process.emit("SIGTERM", "SIGTERM");
  };
  process.on("message", (m: unknown) => {
    if (m && typeof m === "object" && (m as { type?: string }).type === "echo:shutdown") stop();
  });
  process.on("disconnect", stop);
}

export {};
