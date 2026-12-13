import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("desktop interface locale", () => {
  it("keeps the upstream labels for the default build", async () => {
    vi.stubEnv("VITE_CODEXMONITOR_LOCALE", "");
    const { uiLocale, uiText } = await import("./uiLocale");
    expect(uiLocale).toBe("en-US");
    expect(uiText("Settings", "设置")).toBe("Settings");
  });

  it("uses Simplified Chinese for the localized desktop build", async () => {
    vi.stubEnv("VITE_CODEXMONITOR_LOCALE", "zh-CN");
    const { uiLocale, uiText } = await import("./uiLocale");
    expect(uiLocale).toBe("zh-CN");
    expect(uiText("Settings", "设置")).toBe("设置");
  });
});
