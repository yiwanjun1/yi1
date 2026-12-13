import { useEffect } from "react";
import type { ThemePreference } from "../../../types";

export function useThemePreference(theme: ThemePreference) {
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = theme;
    }
    if (import.meta.env.VITE_CODEXMONITOR_FRONTEND_WORKFLOW !== "1") {
      return;
    }
    const systemLight = theme === "system"
      ? window.matchMedia("(prefers-color-scheme: light)")
      : null;
    const syncPalette = () => {
      if (theme === "light" || systemLight?.matches) {
        root.dataset.workflowPalette = "sky";
      } else {
        delete root.dataset.workflowPalette;
      }
    };
    syncPalette();
    systemLight?.addEventListener("change", syncPalette);
    return () => {
      systemLight?.removeEventListener("change", syncPalette);
      delete root.dataset.workflowPalette;
    };
  }, [theme]);
}
