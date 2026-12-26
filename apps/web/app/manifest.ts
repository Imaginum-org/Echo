import type { MetadataRoute } from "next";

/** Lets Chrome and Edge install the dashboard as an app with its own window and Start menu icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Echo",
    short_name: "Echo",
    description: "Writes, schedules and publishes your posts, and answers the people who write to you.",
    start_url: "/",
    display: "standalone",
    background_color: "#F3F7F4",
    theme_color: "#0E3B2C",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
