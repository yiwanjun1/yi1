import { uiText } from "@/utils/uiLocale";
import type {
  AccountSnapshot,
  LocalUsageDay,
  LocalUsageSnapshot,
  RateLimitSnapshot,
} from "../../types";
import { formatRelativeTime } from "../../utils/time";
import { getUsageLabels } from "../app/utils/usageLabels";
import {
  buildWindowCaption,
  formatAccountTypeLabel,
  formatCompactNumber,
  formatCount,
  formatCreditsBalance,
  formatDayCount,
  formatDayLabel,
  formatDuration,
  formatDurationCompact,
  formatPlanType,
  isUsageDayActive,
} from "./homeFormatters";
import type { HomeStatCard, UsageMetric } from "./homeTypes";

type HomeUsageViewModel = {
  accountCards: HomeStatCard[];
  accountMeta: string | null;
  updatedLabel: string | null;
  usageCards: HomeStatCard[];
  usageDays: LocalUsageDay[];
  usageInsights: HomeStatCard[];
};

export function buildHomeUsageViewModel({
  accountInfo,
  accountRateLimits,
  localUsageSnapshot,
  usageMetric,
  usageShowRemaining,
}: {
  accountInfo: AccountSnapshot | null;
  accountRateLimits: RateLimitSnapshot | null;
  localUsageSnapshot: LocalUsageSnapshot | null;
  usageMetric: UsageMetric;
  usageShowRemaining: boolean;
}): HomeUsageViewModel {
  const usageTotals = localUsageSnapshot?.totals ?? null;
  const usageDays = localUsageSnapshot?.days ?? [];
  const latestUsageDay = usageDays[usageDays.length - 1] ?? null;
  const last7Days = usageDays.slice(-7);
  const last7Tokens = last7Days.reduce((total, day) => total + day.totalTokens, 0);
  const last7Input = last7Days.reduce((total, day) => total + day.inputTokens, 0);
  const last7Cached = last7Days.reduce(
    (total, day) => total + day.cachedInputTokens,
    0,
  );
  const last7AgentMs = last7Days.reduce(
    (total, day) => total + (day.agentTimeMs ?? 0),
    0,
  );
  const last30AgentMs = usageDays.reduce(
    (total, day) => total + (day.agentTimeMs ?? 0),
    0,
  );
  const averageDailyAgentMs =
    last7Days.length > 0 ? Math.round(last7AgentMs / last7Days.length) : 0;
  const last7AgentRuns = last7Days.reduce(
    (total, day) => total + (day.agentRuns ?? 0),
    0,
  );
  const last30AgentRuns = usageDays.reduce(
    (total, day) => total + (day.agentRuns ?? 0),
    0,
  );
  const averageTokensPerRun =
    last7AgentRuns > 0 ? Math.round(last7Tokens / last7AgentRuns) : null;
  const averageRunDurationMs =
    last7AgentRuns > 0 ? Math.round(last7AgentMs / last7AgentRuns) : null;
  const last7ActiveDays = last7Days.filter(isUsageDayActive).length;
  const last30ActiveDays = usageDays.filter(isUsageDayActive).length;
  const averageActiveDayAgentMs =
    last7ActiveDays > 0 ? Math.round(last7AgentMs / last7ActiveDays) : null;
  const peakAgentDay = usageDays.reduce<
    | { day: string; agentTimeMs: number }
    | null
  >((best, day) => {
    const value = day.agentTimeMs ?? 0;
    if (value <= 0) {
      return best;
    }
    if (!best || value > best.agentTimeMs) {
      return { day: day.day, agentTimeMs: value };
    }
    return best;
  }, null);

  let longestStreak = 0;
  let runningStreak = 0;
  for (const day of usageDays) {
    if (isUsageDayActive(day)) {
      runningStreak += 1;
      longestStreak = Math.max(longestStreak, runningStreak);
    } else {
      runningStreak = 0;
    }
  }

  const usageCards: HomeStatCard[] =
    usageMetric === "tokens"
      ? [
          {
            label: uiText("Today", "今天"),
            value: formatCompactNumber(latestUsageDay?.totalTokens ?? 0),
            suffix: uiText("tokens", "Token"),
            caption: latestUsageDay
              ? uiText(
                  `${formatDayLabel(latestUsageDay.day)} · ${formatCount(latestUsageDay.inputTokens)} in / ${formatCount(latestUsageDay.outputTokens)} out`,
                  `${formatDayLabel(latestUsageDay.day)} · 输入 ${formatCount(latestUsageDay.inputTokens)} / 输出 ${formatCount(latestUsageDay.outputTokens)}`,
                )
              : uiText("Latest available day", "最近有记录的一天"),
          },
          {
            label: uiText("Last 7 days", "最近 7 天"),
            value: formatCompactNumber(usageTotals?.last7DaysTokens ?? last7Tokens),
            suffix: uiText("tokens", "Token"),
            caption: uiText(
              `Avg ${formatCompactNumber(usageTotals?.averageDailyTokens)} / day`,
              `日均 ${formatCompactNumber(usageTotals?.averageDailyTokens)}`,
            ),
          },
          {
            label: uiText("Last 30 days", "最近 30 天"),
            value: formatCompactNumber(usageTotals?.last30DaysTokens ?? last7Tokens),
            suffix: uiText("tokens", "Token"),
            caption: uiText(
              `Total ${formatCount(usageTotals?.last30DaysTokens ?? last7Tokens)}`,
              `合计 ${formatCount(usageTotals?.last30DaysTokens ?? last7Tokens)}`,
            ),
          },
          {
            label: uiText("Cache hit rate", "缓存命中率"),
            value: usageTotals
              ? `${usageTotals.cacheHitRatePercent.toFixed(1)}%`
              : "--",
            caption: uiText("Last 7 days", "最近 7 天"),
          },
          {
            label: uiText("Cached tokens", "缓存的 Token"),
            value: formatCompactNumber(last7Cached),
            suffix: uiText("saved", "已节省"),
            caption:
              last7Input > 0
                ? uiText(
                    `${((last7Cached / last7Input) * 100).toFixed(1)}% of prompt tokens`,
                    `占输入 Token 的 ${((last7Cached / last7Input) * 100).toFixed(1)}%`,
                  )
                : uiText("Last 7 days", "最近 7 天"),
          },
          {
            label: uiText("Avg / run", "平均每次运行"),
            value:
              averageTokensPerRun === null
                ? "--"
                : formatCompactNumber(averageTokensPerRun),
            suffix: uiText("tokens", "Token"),
            caption:
              last7AgentRuns > 0
                ? uiText(`${formatCount(last7AgentRuns)} runs in last 7 days`, `最近 7 天运行 ${formatCount(last7AgentRuns)} 次`)
                : uiText("No runs yet", "暂无运行"),
          },
          {
            label: uiText("Peak day", "用量最高的一天"),
            value: formatDayLabel(usageTotals?.peakDay),
            caption: uiText(
              `${formatCompactNumber(usageTotals?.peakDayTokens)} tokens`,
              `${formatCompactNumber(usageTotals?.peakDayTokens)} Token`,
            ),
          },
        ]
      : [
          {
            label: uiText("Last 7 days", "最近 7 天"),
            value: formatDurationCompact(last7AgentMs),
            suffix: uiText("agent time", "Agent 用时"),
            caption: uiText(
              `Avg ${formatDurationCompact(averageDailyAgentMs)} / day`,
              `日均 ${formatDurationCompact(averageDailyAgentMs)}`,
            ),
          },
          {
            label: uiText("Last 30 days", "最近 30 天"),
            value: formatDurationCompact(last30AgentMs),
            suffix: uiText("agent time", "Agent 用时"),
            caption: uiText(`Total ${formatDuration(last30AgentMs)}`, `合计 ${formatDuration(last30AgentMs)}`),
          },
          {
            label: uiText("Runs", "运行次数"),
            value: formatCount(last7AgentRuns),
            suffix: uiText("runs", "次"),
            caption: uiText(
              `Last 30 days: ${formatCount(last30AgentRuns)} runs`,
              `最近 30 天运行 ${formatCount(last30AgentRuns)} 次`,
            ),
          },
          {
            label: uiText("Avg / run", "平均每次运行"),
            value: formatDurationCompact(averageRunDurationMs),
            caption:
              last7AgentRuns > 0
                ? uiText(`Across ${formatCount(last7AgentRuns)} runs`, `按 ${formatCount(last7AgentRuns)} 次运行计算`)
                : uiText("No runs yet", "暂无运行"),
          },
          {
            label: uiText("Avg / active day", "每个活跃日平均"),
            value: formatDurationCompact(averageActiveDayAgentMs),
            caption:
              last7ActiveDays > 0
                ? uiText(
                    `${formatCount(last7ActiveDays)} active days in last 7`,
                    `最近 7 天活跃 ${formatCount(last7ActiveDays)} 天`,
                  )
                : uiText("No active days yet", "暂无活跃日"),
          },
          {
            label: uiText("Peak day", "用量最高的一天"),
            value: formatDayLabel(peakAgentDay?.day ?? null),
            caption: uiText(
              `${formatDurationCompact(peakAgentDay?.agentTimeMs ?? 0)} agent time`,
              `Agent 用时 ${formatDurationCompact(peakAgentDay?.agentTimeMs ?? 0)}`,
            ),
          },
        ];

  const usageInsights = [
    {
      label: uiText("Longest streak", "最长连续活跃"),
      value: longestStreak > 0 ? formatDayCount(longestStreak) : "--",
      caption:
        longestStreak > 0
          ? uiText("Across current usage range", "在当前用量统计范围内")
          : uiText("No active streak yet", "暂无连续活跃记录"),
      compact: true,
    },
    {
      label: uiText("Active days", "活跃天数"),
      value: last7Days.length > 0 ? `${last7ActiveDays} / ${last7Days.length}` : "--",
      caption:
        usageDays.length > 0
          ? uiText(
              `${last30ActiveDays} / ${usageDays.length} in current range`,
              `统计期内活跃 ${last30ActiveDays} / ${usageDays.length} 天`,
            )
          : uiText("No activity yet", "暂无活动"),
      compact: true,
    },
  ] satisfies HomeStatCard[];

  const usagePercentLabels = getUsageLabels(accountRateLimits, usageShowRemaining);
  const planLabel = formatPlanType(accountRateLimits?.planType ?? accountInfo?.planType);
  const creditsBalance = formatCreditsBalance(accountRateLimits?.credits?.balance);
  const accountCards: HomeStatCard[] = [];

  if (usagePercentLabels.sessionPercent !== null) {
    accountCards.push({
      label: usageShowRemaining ? uiText("Session left", "当前时段剩余") : uiText("Session usage", "当前时段用量"),
      value: `${usagePercentLabels.sessionPercent}%`,
      caption: buildWindowCaption(
        usagePercentLabels.sessionResetLabel,
        accountRateLimits?.primary?.windowDurationMins,
        uiText("Current window", "当前时段"),
      ),
    });
  }

  if (usagePercentLabels.showWeekly && usagePercentLabels.weeklyPercent !== null) {
    accountCards.push({
      label: usageShowRemaining ? uiText("Weekly left", "本周剩余") : uiText("Weekly usage", "本周用量"),
      value: `${usagePercentLabels.weeklyPercent}%`,
      caption: buildWindowCaption(
        usagePercentLabels.weeklyResetLabel,
        accountRateLimits?.secondary?.windowDurationMins,
        uiText("Longer window", "较长时段"),
      ),
    });
  }

  if (accountRateLimits?.credits?.hasCredits) {
    accountCards.push(
      accountRateLimits.credits.unlimited
        ? {
            label: uiText("Credits", "积分"),
            value: uiText("Unlimited", "不限"),
            caption: uiText("Available balance", "可用余额"),
          }
        : {
            label: uiText("Credits", "积分"),
            value: creditsBalance ?? "--",
            suffix: creditsBalance ? uiText("credits", "积分") : null,
            caption: uiText("Available balance", "可用余额"),
          },
    );
  }

  if (planLabel) {
    accountCards.push({
      label: uiText("Plan", "套餐"),
      value: planLabel,
      caption: formatAccountTypeLabel(accountInfo?.type),
    });
  }

  return {
    accountCards,
    accountMeta: accountInfo?.email ?? null,
    updatedLabel: localUsageSnapshot
      ? uiText(
          `Updated ${formatRelativeTime(localUsageSnapshot.updatedAt)}`,
          `更新于 ${formatRelativeTime(localUsageSnapshot.updatedAt)}`,
        )
      : null,
    usageCards,
    usageDays,
    usageInsights,
  };
}
