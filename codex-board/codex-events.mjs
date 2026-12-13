// Adapted from Codex Visualizer's src/store.js (MIT, Copyright 2026 w4llis).
// https://github.com/w4llisz/codex-visualizer/blob/409c50cd742cf3db7f1716d48c4c1f7cf06a4778/src/store.js
// See licenses/codex-visualizer.LICENSE. Retains only the telemetry for a single turn.

import { normalizeMonitorPlan, normalizeMonitorUsage } from './monitor-session.mjs';

export function updateCodexPlan(agent, params) {
  const { explanation, steps } = normalizeMonitorPlan(params);
  agent.plan = steps;
  agent.planExplanation = explanation;
  const nextStep = agent.plan.find((entry) => entry.status === 'inProgress');
  if (nextStep) agent.step = nextStep.step;
}

export function updateCodexUsage(agent, params) {
  const usage = normalizeMonitorUsage(params);
  if (!usage) return false;
  agent.usage = usage;
  return true;
}

function toolName(item) {
  if (item.type === 'commandExecution') return '检查项目文件';
  if (item.type === 'dynamicToolCall' || item.type === 'mcpToolCall') return item.tool || '调用工具';
  return null;
}

export function updateCodexTools(agent, method, item) {
  if (!item?.id) return null;
  const activeIndex = agent.toolItems.findIndex((tool) => tool.id === item.id);
  if (method === 'item/completed' && activeIndex >= 0) {
    const [tool] = agent.toolItems.splice(activeIndex, 1);
    const unsuccessful = ['failed', 'declined', 'interrupted'].includes(item.status);
    return { label: `${tool.name}${unsuccessful ? '未完成' : '完成'}` };
  }
  if (method === 'item/started' && item.status === 'inProgress' && activeIndex < 0) {
    const name = toolName(item);
    if (name) {
      agent.toolItems.push({ id: item.id, name });
      return { label: `开始${name}` };
    }
  }
  return null;
}
