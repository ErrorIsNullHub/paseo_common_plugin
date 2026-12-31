import type { PluginClientContext } from "@getpaseo/plugin/client";
import { installMatrixThemeVisuals } from "./client/web";

export default function contribute(client: PluginClientContext) {
  client.addTheme({
    id: "matrix",
    name: "Matrix",
    appearance: "dark",
    colors: {
      // Matched to the AGY Matrix theme palette: pure deep black canvas with crisp contrast.
      background: "#040605",
      foreground: "#E4F5E8",
      raised: "#0B110D",
      control: "#0F1812",
      border: "#13261B",
      accent: "#00F066",
      mutedForeground: "#89A693",
      ring: "#00F066",
      sidebar: "#070B08",
      sidebarHover: "#0C1510",
      sidebarSelected: "#102117",
      surface3: "#132018",
      surface4: "#1C2E23",
      foregroundExtraMuted: "#55705E",
    },
  });

  // Desktop and web only: AGY-style Matrix rain backdrop + HUD column flowing rails.
  const stopVisuals = installMatrixThemeVisuals();

  return () => {
    stopVisuals();
  };
}
