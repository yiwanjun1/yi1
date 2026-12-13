// Codex event field normalization and context-window calculation adapted from
// CodexMonitor (MIT, Copyright 2026 Thomas Ricouard), commit dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5.
// Sources: src/features/app/hooks/useAppServerEvents.ts,
// src/features/threads/utils/threadNormalize.ts and src/features/composer/components/ComposerMetaBar.tsx.
// See licenses/codex-monitor.LICENSE.
import { randomUUID } from 'node:crypto';

const maxMessages = 100;
const maxMessageLength = 12_000;

function valueOf(metric) {
  if (typeof metric === 'string' && metric.trim()) metric = Number(metric);
  return Number.isFinite(metric) && metric >= 0 ? metric : null;
}

export function normalizeMonitorUsage(params) {
  const usage = params.tokenUsage ?? params.token_usage ?? {};
  const total = usage.total ?? {};
  const last = usage.last ?? {};
  const totalTokens = valueOf(total.totalTokens ?? total.total_tokens);
  if (totalTokens === null) return null;
  const contextWindow = valueOf(usage.modelContextWindow ?? usage.model_context_window);
  const contextTokens = valueOf(last.totalTokens ?? last.total_tokens);
  // Use the latest request, not the session's cumulative usage, for context occupancy.
  const contextFreePercent = contextWindow > 0 && contextTokens !== null
    ? Math.max(0, 100 - Math.min((contextTokens / contextWindow) * 100, 100))
    : null;
  return {
    totalTokens,
    inputTokens: valueOf(total.inputTokens ?? total.input_tokens),
    cachedInputTokens: valueOf(total.cachedInputTokens ?? total.cached_input_tokens),
    outputTokens: valueOf(total.outputTokens ?? total.output_tokens),
    reasoningOutputTokens: valueOf(total.reasoningOutputTokens ?? total.reasoning_output_tokens),
    contextWindow, contextTokens, contextFreePercent,
  };
}

const planStatus = {
  completed: 'completed',
  inProgress: 'inProgress',
  in_progress: 'inProgress',
  'in-progress': 'inProgress',
  pending: 'pending',
};

export function normalizeMonitorPlan(params) {
  const raw = params.plan;
  const steps = Array.isArray(raw) ? raw : raw?.steps ?? raw?.plan ?? raw?.items ?? raw?.entries ?? [];
  return {
    explanation: typeof params.explanation === 'string' ? params.explanation : '',
    steps: Array.isArray(steps) ? steps.flatMap((entry) => (
      typeof entry?.step === 'string' && Object.hasOwn(planStatus, entry.status)
        ? [{ step: entry.step, status: planStatus[entry.status] }]
        : []
    )) : [],
  };
}

function savedSession(agent) {
  if (agent.session) return agent.session;
  const versions = agent.status === 'completed' && agent.artifact && agent.output?.trim()
    ? [{ version: 1, at: agent.completedAt ?? null, text: agent.output }]
    : [];
  return { revision: 0, messages: [], versions };
}

function writableSession(agent) {
  agent.session ??= savedSession(agent);
  return agent.session;
}

function addMessage(session, message) {
  session.messages.push(message);
  if (session.messages.length > maxMessages) session.messages.shift();
}

export function saveVisibleMessage(agent, method, params) {
  const completed = method === 'item/completed';
  const itemId = completed ? params.item?.id : params.itemId ?? params.item_id;
  const text = completed ? params.item?.text : params.delta;
  if (typeof itemId !== 'string' || !itemId || typeof text !== 'string' || !text) return false;
  const session = writableSession(agent);
  const id = `${agent.turnId}:${itemId}`;
  const known = session.messages.find((message) => message.id === id);
  const kind = ['final_answer', 'finalAnswer'].includes(params.item?.phase) ? 'final' : 'progress';
  if (known) {
    if (known.complete && !completed) return false;
    const nextText = completed ? text : known.text + text;
    const displayText = nextText.slice(0, maxMessageLength);
    if (known.complete && known.kind === kind && known.text === displayText) return false;
    known.text = displayText;
    if (completed) Object.assign(known, { kind, complete: true });
  } else {
    addMessage(session, {
      id, kind, text: text.slice(0, maxMessageLength), at: new Date().toISOString(),
      attempt: agent.attempt ?? 1, complete: completed,
    });
  }
  session.revision += 1;
  return true;
}

export function saveInstruction(agent, text, attempt = agent.attempt ?? 1) {
  const session = writableSession(agent);
  addMessage(session, {
    id: randomUUID(), kind: 'instruction', text, at: new Date().toISOString(), attempt,
  });
  session.revision += 1;
}

export function saveArtifactVersion(agent, text, revision) {
  const session = writableSession(agent);
  const version = (session.versions.at(-1)?.version ?? 0) + 1;
  const entry = { version, at: new Date().toISOString(), text };
  if (revision !== undefined) entry.revision = revision;
  session.versions.push(entry);
  session.revision += 1;
}

export function approveArtifactVersion(agent, version, approvedAt) {
  const session = writableSession(agent);
  const entry = session.versions.find((artifact) => artifact.version === version);
  if (entry && !entry.approvedAt) {
    entry.approvedAt = approvedAt;
    session.revision += 1;
  }
}

export function preserveAgentSession(agent) {
  return writableSession(agent);
}

export function publicSession(runId, agent) {
  const { messages, versions } = savedSession(agent);
  return {
    messages: messages.map(({ id, kind, text, at, attempt }) => ({ id, kind, text, at, attempt })),
    versions: versions.map(({ version, at, text, revision, approvedAt }) => ({
      version, at, text, revision, approvedAt,
      artifact: `/api/runs/${runId}/agents/${agent.id}/versions/${version}`,
    })),
  };
}
