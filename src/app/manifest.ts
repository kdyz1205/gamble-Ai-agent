import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Summon World",
    short_name: "Summon",
    description:
      "Summon quests, invite challengers, submit proof, and let AI familiars referee the result.",
    // Keep the identity of existing installs while launching directly in the app.
    id: "/enter",
    start_url: "/app/today",
    shortcuts: [
      { name: "Start a Quest", url: "/app/create" },
      { name: "My proof", url: "/app/evidence" },
    ],
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#FFF8F2",
    theme_color: "#FFF8F2",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
