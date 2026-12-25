"use client";

import { useEffect, useState } from "react";

function timeIn(timezone: string, date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  } catch {
    return "--:--";
  }
}

/** The time in the schedule's time zone, updated every 15 seconds. */
export function Clock({ timezone, initial }: { timezone: string; initial: string }) {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () => setNow(timeIn(timezone));
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, [timezone]);
  return (
    <time className="sys-clock" suppressHydrationWarning>
      {now}
    </time>
  );
}
