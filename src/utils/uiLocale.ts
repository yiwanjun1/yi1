export const uiLocale = import.meta.env.VITE_CODEXMONITOR_LOCALE === "zh-CN" ? "zh-CN" : "en-US";

export function uiText(english: string, simplifiedChinese: string): string {
  return uiLocale === "zh-CN" ? simplifiedChinese : english;
}
