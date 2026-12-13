import { uiLocale, uiText } from "./uiLocale";

export function formatRelativeTime(timestamp: number) {
  const now = Date.now();
  const diffSeconds = Math.round((timestamp - now) / 1000);
  const absSeconds = Math.abs(diffSeconds);
  if (absSeconds < 5) {
    return uiText("now", "刚刚");
  }
  if (absSeconds < 60) {
    const value = Math.max(1, Math.round(absSeconds));
    return diffSeconds < 0
      ? uiText(`${value}s ago`, `${value} 秒前`)
      : uiText(`in ${value}s`, `${value} 秒后`);
  }
  if (absSeconds < 60 * 60) {
    const value = Math.max(1, Math.round(absSeconds / 60));
    return diffSeconds < 0
      ? uiText(`${value}m ago`, `${value} 分钟前`)
      : uiText(`in ${value}m`, `${value} 分钟后`);
  }
  const ranges: { unit: Intl.RelativeTimeFormatUnit; seconds: number }[] = [
    { unit: "year", seconds: 60 * 60 * 24 * 365 },
    { unit: "month", seconds: 60 * 60 * 24 * 30 },
    { unit: "week", seconds: 60 * 60 * 24 * 7 },
    { unit: "day", seconds: 60 * 60 * 24 },
    { unit: "hour", seconds: 60 * 60 },
    { unit: "minute", seconds: 60 },
    { unit: "second", seconds: 1 },
  ];
  const range =
    ranges.find((entry) => absSeconds >= entry.seconds) ||
    ranges[ranges.length - 1];
  if (!range) {
    return uiText("now", "刚刚");
  }
  const value = Math.round(diffSeconds / range.seconds);
  const formatter = new Intl.RelativeTimeFormat(uiLocale === "zh-CN" ? uiLocale : undefined, { numeric: "auto" });
  return formatter.format(value, range.unit);
}

function formatShortUnit(value: number, englishUnit: string, chineseUnit: string) {
  return uiText(`${value}${englishUnit}`, `${value} ${chineseUnit}`);
}

export function formatRelativeTimeShort(timestamp: number) {
  const now = Date.now();
  const absSeconds = Math.abs(Math.round((timestamp - now) / 1000));
  if (absSeconds < 60) {
    return uiText("now", "刚刚");
  }
  if (absSeconds < 60 * 60) {
    return formatShortUnit(Math.max(1, Math.round(absSeconds / 60)), "m", "分钟");
  }
  if (absSeconds < 60 * 60 * 24) {
    return formatShortUnit(Math.max(1, Math.round(absSeconds / (60 * 60))), "h", "小时");
  }
  if (absSeconds < 60 * 60 * 24 * 7) {
    return formatShortUnit(Math.max(1, Math.round(absSeconds / (60 * 60 * 24))), "d", "天");
  }
  if (absSeconds < 60 * 60 * 24 * 30) {
    return formatShortUnit(Math.max(1, Math.round(absSeconds / (60 * 60 * 24 * 7))), "w", "周");
  }
  if (absSeconds < 60 * 60 * 24 * 365) {
    return formatShortUnit(Math.max(1, Math.round(absSeconds / (60 * 60 * 24 * 30))), "mo", "个月");
  }
  return formatShortUnit(Math.max(1, Math.round(absSeconds / (60 * 60 * 24 * 365))), "y", "年");
}
