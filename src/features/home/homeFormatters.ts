import { uiLocale, uiText } from "@/utils/uiLocale";
import type { AccountSnapshot, LocalUsageDay } from "../../types";

export function formatCompactNumber(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return "--";
  }
  if (uiLocale === "zh-CN") {
    return new Intl.NumberFormat(uiLocale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
  }
  if (value >= 1_000_000_000) {
    const scaled = value / 1_000_000_000;
    return `${scaled.toFixed(scaled >= 10 ? 0 : 1)}b`;
  }
  if (value >= 1_000_000) {
    const scaled = value / 1_000_000;
    return `${scaled.toFixed(scaled >= 10 ? 0 : 1)}m`;
  }
  if (value >= 1_000) {
    const scaled = value / 1_000;
    return `${scaled.toFixed(scaled >= 10 ? 0 : 1)}k`;
  }
  return String(value);
}

export function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return "--";
  }
  return new Intl.NumberFormat().format(value);
}

export function formatDuration(valueMs: number | null | undefined) {
  if (valueMs === null || valueMs === undefined) {
    return "--";
  }
  const totalSeconds = Math.max(0, Math.round(valueMs / 1000));
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return uiText(`${hours}h ${minutes}m`, `${hours} 小时 ${minutes} 分`);
  }
  if (totalMinutes > 0) {
    return uiText(`${totalMinutes}m`, `${totalMinutes} 分`);
  }
  return uiText(`${totalSeconds}s`, `${totalSeconds} 秒`);
}

export function formatDurationCompact(valueMs: number | null | undefined) {
  if (valueMs === null || valueMs === undefined) {
    return "--";
  }
  const totalMinutes = Math.max(0, Math.round(valueMs / 60000));
  if (totalMinutes >= 60) {
    const hours = totalMinutes / 60;
    const displayedHours = hours.toFixed(hours >= 10 ? 0 : 1);
    return uiText(`${displayedHours}h`, `${displayedHours} 小时`);
  }
  if (totalMinutes > 0) {
    return uiText(`${totalMinutes}m`, `${totalMinutes} 分`);
  }
  const seconds = Math.max(0, Math.round(valueMs / 1000));
  return uiText(`${seconds}s`, `${seconds} 秒`);
}

export function formatDayLabel(value: string | null | undefined) {
  if (!value) {
    return "--";
  }
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) {
    return value;
  }
  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(uiLocale === "zh-CN" ? uiLocale : undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatWeekRange(days: LocalUsageDay[]) {
  if (days.length === 0) {
    return uiText("No usage data", "暂无用量数据");
  }
  const first = days[0];
  const last = days[days.length - 1];
  const firstLabel = formatDayLabel(first?.day);
  const lastLabel = formatDayLabel(last?.day);
  return first?.day === last?.day ? firstLabel : uiText(`${firstLabel} to ${lastLabel}`, `${firstLabel}至${lastLabel}`);
}

export function isUsageDayActive(day: LocalUsageDay) {
  return day.totalTokens > 0 || day.agentTimeMs > 0 || day.agentRuns > 0;
}

export function formatPlanType(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed
    .split(/[_\s-]+/g)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatAccountTypeLabel(
  value: AccountSnapshot["type"] | null | undefined,
) {
  if (value === "chatgpt") {
    return uiText("ChatGPT account", "ChatGPT 账号");
  }
  if (value === "apikey") {
    return uiText("API key", "API 密钥");
  }
  return uiText("Connected account", "已连接账号");
}

export function formatWindowDuration(valueMins: number | null | undefined) {
  if (typeof valueMins !== "number" || !Number.isFinite(valueMins) || valueMins <= 0) {
    return null;
  }
  if (valueMins >= 60 * 24) {
    const days = Math.round(valueMins / (60 * 24));
    return uiText(`${days} day${days === 1 ? "" : "s"} window`, `${days} 天时段`);
  }
  if (valueMins >= 60) {
    const hours = Math.round(valueMins / 60);
    return uiText(`${hours}h window`, `${hours} 小时时段`);
  }
  return uiText(`${Math.round(valueMins)}m window`, `${Math.round(valueMins)} 分钟时段`);
}

export function buildWindowCaption(
  resetLabel: string | null,
  windowDurationMins: number | null | undefined,
  fallback: string,
) {
  const parts = [resetLabel, formatWindowDuration(windowDurationMins)].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : fallback;
}

export function formatCreditsBalance(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  const numeric = Number.parseFloat(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return trimmed;
  }
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 0,
  }).format(numeric);
}

export function formatDayCount(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return "--";
  }
  return uiText(`${value} day${value === 1 ? "" : "s"}`, `${value} 天`);
}
