import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import WorkflowIcon from "lucide-react/dist/esm/icons/workflow";
import { ModalShell } from "@/features/design-system/components/modal/ModalShell";
import {
  useFrontendWorkflow,
  useFrontendWorkflowSession,
  useWorkflowArchive,
  workflowError,
} from "@/features/frontend-workflow/hooks/useFrontendWorkflow";
import type {
  WorkflowAgent,
  WorkflowAgentId,
  WorkflowArtifactRequest,
  WorkflowMutation,
  WorkflowPreviewStage,
  WorkflowRun,
  WorkflowSession,
  WorkflowStage,
} from "@/features/frontend-workflow/types";
import { exportMarkdownFile, frontendWorkflowRequest } from "@services/tauri";
import { stageLabels, WorkflowChanges } from "./WorkflowChanges";
import { ArchiveVisualVersion, VisualArchivePanel } from "./VisualArchive";
import "./frontend-workflow.css";

const agentStatus = {
  pending: "待开始",
  running: "进行中",
  completed: "已完成",
  failed: "失败",
};
const runStatus = {
  running: "运行中",
  awaiting_approval: "等你确认",
  awaiting_change: "变更处理中",
  completed: "已完成",
  failed: "失败",
  interrupted: "已中断",
};
const legacyPhases = [
  { id: "draft", label: "布局与交互" },
  { id: "review", label: "设计走查" },
  { id: "handoff", label: "联调交接" },
] as const;
const stages = Object.entries(stageLabels) as [WorkflowStage, string][];
const gateActions = {
  layout: "确认布局草稿",
  design: "确认设计图",
  preview: "确认网页预览",
  handoff: "确认并准备联调交接",
};
const detailTabs = [
  { id: "conversation", label: "会话" },
  { id: "plan", label: "计划" },
  { id: "artifacts", label: "产物" },
] as const;
const messageKind = { progress: "工作进展", final: "本轮产出", instruction: "你的调整" };
const eventTime = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const versionDate = new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const tokenNumbers = new Intl.NumberFormat("zh-CN");
const inertMarkdown: Components = {
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
  a: ({ children }) => <span>{children}</span>,
};

function timeLabel(value: string | null, formatter = eventTime) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : formatter.format(date);
}

function elapsedLabel(agent: WorkflowAgent) {
  if (!agent.startedAt) return "";
  const start = Date.parse(agent.startedAt);
  const end = agent.completedAt ? Date.parse(agent.completedAt) : agent.status === "running" ? Date.now() : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "";
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function DocumentPreview({ text }: { text: string }) {
  return (
    <div className="native-workflow-document">
      <ReactMarkdown components={inertMarkdown} remarkPlugins={[remarkGfm]} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
}

function LocalExport({ text, fileName }: { text: string; fileName: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      if (await exportMarkdownFile(text, fileName)) setMessage("已保存到本机。");
    } catch (error) {
      setMessage(workflowError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="native-workflow-export">
      <button className="secondary" type="button" disabled={busy} onClick={() => void save()}>
        {busy ? "正在保存…" : "保存 Markdown"}
      </button>
      {message && <p className="native-workflow-muted" role="status">{message}</p>}
    </div>
  );
}

function WorkflowProgress({
  run, selectedId, openStage,
}: {
  run: WorkflowRun;
  selectedId?: WorkflowAgentId;
  openStage: (id: WorkflowStage) => void;
}) {
  if (run.workflowVersion === 2) {
    return (
      <ol className="native-workflow-progress is-five-stage" aria-label="工作阶段">
        {stages.map(([id, label]) => {
          const agent = run.agents.find((item) => item.id === id);
          const active = run.phase === id && run.status !== "completed";
          const waiting = run.gate?.id === id;
          const status = waiting ? "等你确认" : active && run.status === "awaiting_change"
            ? "已暂停" : agent?.status === "completed" && run.approvedStages?.includes(id)
              ? "已确认" : agentStatus[agent?.status ?? "pending"];
          return (
            <li key={id} data-active={active} data-selected={selectedId === id}
              aria-current={active ? "step" : undefined}>
              <button type="button" aria-pressed={selectedId === id} onClick={() => openStage(id)}>
                <strong>{label}</strong>
                <span>{status}</span>
                {agent?.version != null && <span className="native-workflow-stage-version">产物第 {agent.version} 版</span>}
              </button>
            </li>
          );
        })}
      </ol>
    );
  }
  const current = legacyPhases.findIndex(({ id }) => id === run.phase);
  return (
    <ol className="native-workflow-progress" aria-label="工作阶段">
      {legacyPhases.map(({ id, label }, index) => {
        const complete = run.status === "completed" || index < current;
        const active = current === index && !complete;
        const status = complete ? "已完成" : active ? runStatus[run.status] : "待开始";
        return (
          <li key={id} data-active={active} aria-current={active ? "step" : undefined}>
            <strong>{label}</strong><span>{status}</span>
          </li>
        );
      })}
    </ol>
  );
}

function OpenWorkflowArtifact({
  workspaceId, request, label,
}: {
  workspaceId: string;
  request: WorkflowArtifactRequest;
  label: string;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const isReviewExport = request.operation === "exportReviewPackage";

  async function open() {
    setBusy(true);
    setNotice(undefined);
    try {
      await frontendWorkflowRequest(workspaceId, request);
      if (isReviewExport) setNotice({ text: "请在浏览器的下载列表中查看。", error: false });
    } catch (failure) {
      setNotice({ text: workflowError(failure), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="native-workflow-export">
      <button className="secondary" type="button" disabled={busy} onClick={() => void open()}>
        {busy ? (isReviewExport ? "正在导出…" : "正在打开…") : label}
      </button>
      {notice && (
        <p className={notice.error ? "native-workflow-error" : "native-workflow-muted"}
          role={notice.error ? "alert" : "status"}>{notice.text}</p>
      )}
    </div>
  );
}

function previewLabel(id: "design" | "preview") {
  return id === "design" ? "在浏览器打开设计图" : "在浏览器打开网页预览";
}

function WorkflowVersionComparison({
  workspaceId, runId, stage, afterVersion, versions, loading,
}: {
  workspaceId: string;
  runId: string;
  stage: WorkflowPreviewStage;
  afterVersion: number;
  versions: WorkflowSession["versions"];
  loading: boolean;
}) {
  const [beforeVersion, setBeforeVersion] = useState<number>();
  const earlier = versions.filter((entry) => entry.preview && entry.version < afterVersion);
  const defaultVersion = earlier.find((entry) => entry.approvedAt) ?? earlier[0];
  const before = earlier.find((entry) => entry.version === beforeVersion) ?? defaultVersion;

  return (
    <section id="native-workflow-comparison" className="native-workflow-comparison"
      aria-label="新旧版本对比" tabIndex={-1}>
      {before ? (
        <>
          <label>
            与第 {afterVersion} 版对比
            <select value={before.version} onChange={(event) => setBeforeVersion(Number(event.target.value))}>
              {earlier.map((entry) => (
                <option key={entry.version} value={entry.version}>
                  第 {entry.version} 版{entry.approvedAt ? " · 已确认" : ""}
                </option>
              ))}
            </select>
          </label>
          <OpenWorkflowArtifact
            key={before.version}
            workspaceId={workspaceId}
            request={{
              operation: "openComparison", runId, stage, beforeVersion: before.version, afterVersion,
            }}
            label="在浏览器并排对比"
          />
        </>
      ) : (
        <p className="native-workflow-muted">{loading ? "正在读取可对比的版本…" :
          afterVersion === 1 && versions.some((entry) => entry.preview && entry.version > 1)
            ? "选择较新的产物版本后，可与第 1 版对比。"
            : "有新版本后，可以在这里与旧版并排对比。"}</p>
      )}
    </section>
  );
}

function WorkflowAgentUsage({ agent }: { agent: WorkflowAgent }) {
  const usage = agent.usage;
  if (!usage) return null;
  const tokens = usage.totalTokens;
  const contextFree = usage.contextFreePercent;
  const parts = [
    ["输入", usage.inputTokens], ["其中缓存", usage.cachedInputTokens],
    ["输出", usage.outputTokens], ["其中推理", usage.reasoningOutputTokens],
  ] as const;
  const hasContext = contextFree != null || usage.contextTokens != null || usage.contextWindow != null;

  return (
    <div className="native-workflow-usage">
      {(tokens != null || parts.some(([, value]) => value != null)) && (
        <div>
          <h4>累计用量</h4>
          {tokens != null && <strong>{tokenNumbers.format(tokens)} Token</strong>}
          <dl>
            {parts.map(([label, value]) => value != null
              ? <div key={label}><dt>{label}</dt><dd>{tokenNumbers.format(value)}</dd></div> : null)}
          </dl>
        </div>
      )}
      {hasContext && (
        <div>
          <h4>当前上下文</h4>
          {contextFree != null && (
            <>
              <strong>剩余 {Math.round(contextFree)}%</strong>
              <meter aria-label="上下文剩余" min={0} max={100} value={contextFree} />
            </>
          )}
          <dl>
            {usage.contextTokens != null && (
              <div><dt>当前占用</dt><dd>{tokenNumbers.format(usage.contextTokens)}</dd></div>
            )}
            {usage.contextWindow != null && (
              <div><dt>窗口容量</dt><dd>{tokenNumbers.format(usage.contextWindow)}</dd></div>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}

type AgentDetailProps = {
  workspaceId: string;
  visible: boolean;
  run: WorkflowRun;
  agent: WorkflowAgent;
  initialTab: (typeof detailTabs)[number]["id"];
  readOnly: boolean;
  busy: boolean;
  adjustment: string;
  onChangeAdjustment: (value: string) => void;
  onAdjust: (instruction: string) => void;
  onVisualArchived: () => void;
};

function WorkflowAgentDetail({
  workspaceId, visible, run, agent, initialTab, readOnly, busy, adjustment, onChangeAdjustment, onAdjust, onVisualArchived,
}: AgentDetailProps) {
  const [tab, setTab] = useState<(typeof detailTabs)[number]["id"]>(initialTab);
  const [versionId, setVersionId] = useState<number | null>(null);
  const result = useFrontendWorkflowSession(workspaceId, visible, run, agent);
  const conversation = result?.data;
  const messages = conversation?.messages ?? [];
  const versions = [...(conversation?.versions ?? [])].sort((left, right) => right.version - left.version);
  const version = versions.find(({ version }) => version === versionId) ?? versions[0];
  const artifactText = version?.text ?? (agent.artifact ? agent.output : "");
  const preview = version ? (version.preview ?? (agent.preview?.version === version.version ? agent.preview : null))
    : agent.preview;
  const visualStage = agent.id === "design" || agent.id === "preview" ? agent.id : null;
  const plan = agent.plan ?? [];
  const planProgress = plan.filter(({ status }) => status === "completed").length;
  const duration = elapsedLabel(agent);

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let target: number;
    if (event.key === "ArrowLeft") target = (index - 1 + detailTabs.length) % detailTabs.length;
    else if (event.key === "ArrowRight") target = (index + 1) % detailTabs.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = detailTabs.length - 1;
    else return;
    event.preventDefault();
    setTab(detailTabs[target].id);
    document.getElementById(`native-workflow-tab-${detailTabs[target].id}`)?.focus();
  }

  return (
    <section className="native-workflow-detail" aria-label={`${agent.name}详情`}>
      <div className="native-workflow-detail-heading">
        <div>
          <h3>{agent.name}</h3>
          <p className="native-workflow-muted">
            {[agent.stage, duration, agent.attempt && agent.attempt > 1 ? `第 ${agent.attempt} 轮` : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className="native-workflow-status" data-status={agent.status}>{agentStatus[agent.status]}</span>
      </div>
      <p className="native-workflow-step">{agent.step}</p>
      {!!agent.activeTools?.length && (
        <p className="native-workflow-muted">正在使用 {agent.activeTools.join("、")}</p>
      )}
      <div role="tablist" className="native-workflow-tabs" aria-label="Agent 详情">
        {detailTabs.map(({ id, label }, index) => (
          <button
            key={id}
            id={`native-workflow-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="native-workflow-detail-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(event) => handleTabKey(event, index)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        id="native-workflow-detail-panel"
        className="native-workflow-detail-panel"
        role="tabpanel"
        aria-labelledby={`native-workflow-tab-${tab}`}
        tabIndex={0}
      >
        {tab === "conversation" && (
          <>
            <WorkflowAgentUsage agent={agent} />
            {result?.error && <p className="native-workflow-error" role="status">{result.error}</p>}
            {messages.length ? (
              <ol className="native-workflow-message-list">
                {messages.map((message) => (
                  <li key={message.id} data-kind={message.kind}>
                    <div>
                      <strong>{messageKind[message.kind]}</strong>
                      <span>{timeLabel(message.at)}</span>
                    </div>
                    {message.kind === "final" ? (
                      <DocumentPreview text={message.text} />
                    ) : (
                      <p className="native-workflow-plain">{message.text}</p>
                    )}
                  </li>
                ))}
              </ol>
            ) : agent.output ? (
              <DocumentPreview text={agent.output} />
            ) : (
              <p className="native-workflow-muted">{result ? "暂无会话消息。" : "正在读取会话…"}</p>
            )}
          </>
        )}
        {tab === "plan" && (
          <>
            {agent.planExplanation && <p className="native-workflow-plain">{agent.planExplanation}</p>}
            {plan.length ? (
              <>
                <p className="native-workflow-muted">{planProgress} / {plan.length} 已完成</p>
                <ol className="native-workflow-plan">
                  {plan.map(({ step, status }, index) => (
                    <li key={`${index}-${step}`}>
                      <span>{step}</span>
                      <span className="native-workflow-muted">
                        {status === "completed" ? "完成" : status === "inProgress" ? "进行中" : "待开始"}
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            ) : <p className="native-workflow-muted">暂无计划步骤。</p>}
          </>
        )}
        {tab === "artifacts" && (
          <>
            <div className="native-workflow-artifact-bar">
              {versions.length > 0 && (
                <label>
                  产物版本
                  <select
                    value={version?.version}
                    onChange={(event) => setVersionId(Number(event.target.value))}
                  >
                    {versions.map((entry) => (
                      <option key={entry.version} value={entry.version}>
                        {[`第 ${entry.version} 版`, agent.version === entry.version ? "当前产物" : "",
                          entry.approvedAt ? "已确认" : "", timeLabel(entry.at, versionDate)].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {artifactText && (
                <LocalExport
                  key={version?.version ?? agent.id}
                  text={artifactText}
                  fileName={`${agent.id}${version ? `-v${version.version}` : ""}.md`}
                />
              )}
              {preview && visualStage && (
                <OpenWorkflowArtifact
                  key={`preview-${preview.version}`}
                  workspaceId={workspaceId}
                  request={{ operation: "openPreview", runId: run.id, stage: visualStage, version: preview.version }}
                  label={previewLabel(visualStage)}
                />
              )}
              {preview && visualStage && preview.version !== agent.version && (
                <OpenWorkflowArtifact
                  key={`package-${preview.version}`}
                  workspaceId={workspaceId}
                  request={{ operation: "exportReviewPackage", runId: run.id, stage: visualStage, version: preview.version }}
                  label="导出此版评审包"
                />
              )}
              {version?.source && agent.id === "implementation" && (
                <OpenWorkflowArtifact
                  key={`source-${version.version}`}
                  workspaceId={workspaceId}
                  request={{ operation: "openSource", runId: run.id, version: version.version }}
                  label="下载此版源码"
                />
              )}
            </div>
            {preview && visualStage && (
              <WorkflowVersionComparison
                key={preview.version}
                workspaceId={workspaceId}
                runId={run.id}
                stage={visualStage}
                afterVersion={preview.version}
                versions={versions}
                loading={!result}
              />
            )}
            {preview && visualStage && (
              <ArchiveVisualVersion key={`archive-${preview.version}`} workspaceId={workspaceId}
                runId={run.id} stage={visualStage} version={preview.version} onSaved={onVisualArchived} />
            )}
            {version && run.workflowVersion === 2 && version.version !== agent.version && (
              <p className="native-workflow-muted">
                正在查看历史产物版本。{agent.version == null ? "当前阶段仍等待生成新版产物。" : ""}
              </p>
            )}
            {result?.error && <p className="native-workflow-error" role="status">{result.error}</p>}
            {artifactText ? <DocumentPreview text={artifactText} /> : (
              <p className="native-workflow-muted">{result ? "暂无已生成的产物。" : "正在读取产物…"}</p>
            )}
          </>
        )}
      </div>
      {agent.canAdjust && run.workflowVersion !== 2 && (
        <form
          className="native-workflow-adjust"
          onSubmit={(event) => {
            event.preventDefault();
            if (!readOnly && !busy && adjustment.trim()) onAdjust(adjustment);
          }}
        >
          <label htmlFor="native-workflow-adjustment">{agent.status === "completed" ? "补充修改" : "调整要求"}</label>
          <textarea
            id="native-workflow-adjustment"
            className="ds-modal-textarea"
            value={adjustment}
            maxLength={4000}
            rows={2}
            onChange={(event) => onChangeAdjustment(event.target.value)}
            placeholder="例如：移动端筛选条件收进一个面板。"
          />
          <button className="secondary" type="submit" disabled={readOnly || busy || !adjustment.trim()}>
            {busy ? "正在发送…" : "发送调整"}
          </button>
        </form>
      )}
    </section>
  );
}

type RunDetailsProps = {
  workspaceId: string;
  visible: boolean;
  run: WorkflowRun;
  ready: boolean;
  synced: boolean;
  historyView?: boolean;
  busy: WorkflowMutation["operation"] | null;
  submit: (request: WorkflowMutation) => Promise<boolean>;
  onVisualArchived: () => void;
};

function WorkflowRunDetails({ workspaceId, visible, run, ready, synced, historyView = false, busy, submit, onVisualArchived }: RunDetailsProps) {
  const [selection, setSelection] = useState<{
    id: WorkflowAgentId;
    tab: (typeof detailTabs)[number]["id"];
  } | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<WorkflowAgentId, string>>>({});
  const fiveStages = run.workflowVersion === 2;
  const defaultAgent = (fiveStages ? run.agents.find(({ id }) => id === run.phase) : run.agents[0])
    ?? run.agents[0];
  const selectedAgent = selection ? run.agents.find(({ id }) => id === selection.id) ?? defaultAgent : defaultAgent;
  const detailTab = selection?.tab ?? (selectedAgent?.status === "completed" && fiveStages ? "artifacts" : "conversation");
  const gate = !historyView && run.status !== "awaiting_change" ? run.gate : null;
  const gateAgentId = gate?.id === "handoff" && fiveStages ? "implementation" : gate?.id;
  const gateAgent = run.agents.find(({ id }) => id === gateAgentId);
  const gatePreview = gateAgent?.preview;
  const visualGate = gate?.id === "design" || gate?.id === "preview" ? gate.id : null;
  const canSubmit = !historyView && ready && synced;
  const canExportReview = fiveStages && run.agents.some(
    ({ id, preview }) => (id === "design" || id === "preview") && preview,
  );

  async function adjust(agentId: WorkflowAgentId, adjustment: string) {
    if (await submit({ operation: "steer", agentId, runId: run.id, instruction: adjustment.trim() })) {
      setDrafts((previous) => previous[agentId] === adjustment ? { ...previous, [agentId]: "" } : previous);
    }
  }

  return (
    <>
      <div className="native-workflow-run-summary">
        <details>
          <summary>需求原文</summary>
          <p className="native-workflow-plain">{run.brief}</p>
        </details>
        <div>
          {canExportReview && (
            <OpenWorkflowArtifact workspaceId={workspaceId}
              request={{ operation: "exportReviewPackage", runId: run.id }}
              label="导出老板评审包" />
          )}
          {run.revision && <strong>需求第 {run.revision} 版</strong>}
          <span className="native-workflow-status" data-status={run.status}>{runStatus[run.status]}</span>
        </div>
      </div>
      <WorkflowProgress
        run={run}
        selectedId={selectedAgent?.id}
        openStage={(id) => {
          const agent = run.agents.find((item) => item.id === id);
          setSelection({ id, tab: agent?.status === "running" ? "conversation" : "artifacts" });
        }}
      />
      {run.error && <p className="native-workflow-error" role="alert">{run.error}</p>}
      {fiveStages && !historyView && (run.status === "failed" || run.status === "interrupted") && (
        <div className="native-workflow-retry">
          <button
            type="button"
            className="secondary"
            disabled={!canSubmit || Boolean(busy)}
            onClick={() => void submit({ operation: "retryStage", runId: run.id })}
          >
            {busy === "retryStage" ? "正在重试…" : "重试当前阶段"}
          </button>
        </div>
      )}
      {gate && (
        <section className="native-workflow-gate" aria-label="等待确认">
          <div>
            <h3>{gate.title}</h3>
            <p>{gate.description}</p>
          </div>
          <div className="native-workflow-gate-actions">
            {gatePreview && visualGate && (
              <OpenWorkflowArtifact
                key={`${gate.id}-${gatePreview.version}`}
                workspaceId={workspaceId}
                request={{ operation: "openPreview", runId: run.id, stage: visualGate, version: gatePreview.version }}
                label={previewLabel(visualGate)}
              />
            )}
            {gatePreview && gatePreview.version > 1 && visualGate && (
              <button className="secondary" type="button"
                onClick={() => {
                  setSelection({ id: visualGate, tab: "artifacts" });
                  requestAnimationFrame(() => document.getElementById("native-workflow-comparison")?.focus());
                }}>
                新旧版本对比
              </button>
            )}
            {gateAgent && (gate.id === "layout" || (gate.id === "handoff" && fiveStages)) && (
              <button
                className="secondary"
                type="button"
                onClick={() => setSelection({ id: gateAgent.id, tab: "artifacts" })}
              >
                {gate.id === "handoff" ? "查看正式前端产物" : "查看布局草稿"}
              </button>
            )}
            <button
              className="primary"
              type="button"
              disabled={!synced || Boolean(busy) || ((fiveStages || gate.id === "layout") && !ready)}
              onClick={() => void submit({ operation: "approve", runId: run.id, token: gate.token })}
            >
              {busy === "approve" ? "正在确认…" : gate.id === "handoff" && !fiveStages
                ? "确认并生成交接稿" : gateActions[gate.id]}
            </button>
          </div>
        </section>
      )}
      {fiveStages && (
        <WorkflowChanges workspaceId={workspaceId} run={run} busy={busy} historyView={historyView}
          canSubmit={canSubmit} submit={submit} />
      )}
      {run.projectPath && (
        <p className="native-workflow-muted">
          前端文件位置 {run.projectPath === "." ? "当前项目" : <code>{run.projectPath}</code>}
        </p>
      )}
      <div className="native-workflow-columns">
        <aside className="native-workflow-agent-side" aria-label="Agent 进度">
          {!fiveStages && <div className="native-workflow-agents">
            {run.agents.map((agent) => (
              <button
                key={agent.id}
                type="button"
                className="native-workflow-agent-card"
                aria-pressed={selectedAgent?.id === agent.id}
                onClick={() => setSelection({ id: agent.id, tab: "conversation" })}
              >
                <span>
                  <strong>{agent.name}</strong>
                  <span className="native-workflow-status" data-status={agent.status}>{agentStatus[agent.status]}</span>
                </span>
                <span className="native-workflow-muted">{agent.step || agent.stage}</span>
              </button>
            ))}
          </div>}
          <details className="native-workflow-activity" open>
            <summary>运行记录</summary>
            {run.activity?.length ? (
              <ol>
                {[...run.activity].reverse().map((event) => (
                  <li key={event.id}>
                    <p>{event.label} <time dateTime={event.at}>{timeLabel(event.at)}</time></p>
                    {event.detail && <p className="native-workflow-muted">{event.detail}</p>}
                  </li>
                ))}
              </ol>
            ) : <p className="native-workflow-muted">暂无运行记录。</p>}
          </details>
        </aside>
        {selectedAgent && (
          <WorkflowAgentDetail
            key={`${selectedAgent.id}-${detailTab}`}
            workspaceId={workspaceId}
            visible={visible}
            run={run}
            agent={selectedAgent}
            initialTab={detailTab}
            readOnly={!canSubmit}
            busy={Boolean(busy)}
            adjustment={drafts[selectedAgent.id] ?? ""}
            onChangeAdjustment={(value) => setDrafts((previous) => ({ ...previous, [selectedAgent.id]: value }))}
            onAdjust={(value) => void adjust(selectedAgent.id, value)}
            onVisualArchived={onVisualArchived}
          />
        )}
      </div>
      {run.handoff && (
        <section className="native-workflow-handoff" aria-label="联调交接稿">
          <div className="native-workflow-detail-heading">
            <div>
              <h3>联调交接稿</h3>
              <p className="native-workflow-muted">保存到本机后，可以交给组长。</p>
            </div>
            <LocalExport text={run.handoff.output} fileName="前端联调交接.md" />
          </div>
          <details>
            <summary>查看交接稿</summary>
            <DocumentPreview text={run.handoff.output} />
          </details>
        </section>
      )}
    </>
  );
}

export function FrontendWorkflowLauncher({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const [visible, setVisible] = useState(false);
  const [brief, setBrief] = useState("");
  const [useUiUxProMax, setUseUiUxProMax] = useState(false);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [visualArchiveRefresh, setVisualArchiveRefresh] = useState(0);
  const launcher = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const { snapshot, synced, busy, error, submit } = useFrontendWorkflow(workspaceId, visible);
  const currentRun = snapshot?.run ?? null;
  const historyView = Boolean(archiveId && archiveId !== currentRun?.id);
  const { history, archive } = useWorkflowArchive(workspaceId, visible && synced, historyView ? archiveId : null, currentRun);
  const run = historyView ? archive?.data ?? null : currentRun;
  const historyEntries = history?.data?.filter(({ id }) => id !== currentRun?.id) ?? [];
  const connection = snapshot?.connection;
  const ready = connection?.status === "ready";
  const active = currentRun?.status === "running" || currentRun?.status === "awaiting_approval"
    || currentRun?.status === "awaiting_change";
  const online = ready && synced;

  useEffect(() => {
    if (!visible) return;
    const opener = launcher.current;
    close.current?.focus();
    return () => opener?.focus();
  }, [visible]);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!online || active || busy || historyView) return;
    const value = brief;
    if (!value.trim()) return;
    if (await submit({
      operation: "start",
      brief: value.trim(),
      ...(useUiUxProMax ? { useUiUxProMax: true } : {}),
    })) {
      setBrief((current) => current === value ? "" : current);
      setUseUiUxProMax(false);
    }
  }

  function startForm() {
    return (
      <form className="native-workflow-brief" onSubmit={(event) => void start(event)}>
        <p className="native-workflow-muted">{stages.map(([, label]) => label).join(" → ")}</p>
        <label htmlFor="native-workflow-brief">{currentRun ? "新任务需求" : "前端需求"}</label>
        <textarea
          id="native-workflow-brief"
          className="ds-modal-textarea"
          maxLength={12000}
          value={brief}
          onChange={(event) => setBrief(event.target.value)}
          placeholder="写下项目目标、目标平台（网页、小程序或 App）和需要实现的功能。"
        />
        <p className="native-workflow-muted">
          要更新当前项目的现有文件，在需求中另起一行写「项目目录：.」。也可以填写已有的子文件夹名。
        </p>
        <label className="native-workflow-design-option">
          <input
            type="checkbox"
            checked={useUiUxProMax}
            disabled={Boolean(busy)}
            onChange={(event) => setUseUiUxProMax(event.target.checked)}
          />
          使用 UI/UX Pro Max
        </label>
        <button className="primary" type="submit" disabled={!online || Boolean(busy) || !brief.trim()}>
          {busy === "start" ? "正在启动…" : "启动前端流程"}
        </button>
      </form>
    );
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      setVisible(false);
    }
    if (event.key !== "Tab") return;
    const entries = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      "button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex='0']",
    )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const first = entries[0];
    const last = entries[entries.length - 1];
    if (event.shiftKey && document.activeElement === first && last) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last && first) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <button
        ref={launcher}
        type="button"
        className="secondary native-workflow-launcher"
        aria-haspopup="dialog"
        aria-expanded={visible}
        onClick={() => {
          setUseUiUxProMax(false);
          setVisible(true);
        }}
      >
        <WorkflowIcon size={15} aria-hidden="true" />
        前端流程
      </button>
      {createPortal(
        <ModalShell
          className={`native-workflow-modal${visible ? "" : " is-closed"}`}
          cardClassName="native-workflow-shell"
          ariaLabelledBy="native-workflow-title"
          onBackdropClick={() => setVisible(false)}
        >
          <div className="native-workflow-panel" onKeyDown={handleKey}>
            <header className="native-workflow-header">
              <div>
                <h2 className="ds-modal-title" id="native-workflow-title">前端流程</h2>
                <p className="native-workflow-muted">{workspaceName}</p>
              </div>
              <div>
                <span className="native-workflow-status" data-status={online ? "completed" : connection?.status === "error" ? "failed" : "pending"}>
                  {online ? "Codex 已连接" : connection?.status === "error" ? "连接异常" : "正在连接 Codex"}
                </span>
                <button ref={close} type="button" className="secondary" onClick={() => setVisible(false)}>关闭</button>
              </div>
            </header>
            <div className="native-workflow-content">
              {error && <p className="native-workflow-error" role="alert">{error}</p>}
              {connection?.status === "error" && connection.message && (
                <p className="native-workflow-error" role="status">{connection.message}</p>
              )}
              {(historyView || historyEntries.length > 0) && (
                <label className="native-workflow-history-select">
                  流程记录
                  <select
                    value={historyView ? archiveId ?? "" : ""}
                    onChange={(event) => setArchiveId(event.target.value || null)}
                  >
                    <option value="">当前流程</option>
                    {historyView && archiveId && !historyEntries.some(({ id }) => id === archiveId) && (
                      <option value={archiveId}>已选历史流程</option>
                    )}
                    {historyEntries.map(({ id, brief, status, createdAt }) => (
                      <option key={id} value={id}>
                        {brief.trim().split("\n")[0].slice(0, 70)} · {runStatus[status]} · {timeLabel(createdAt, versionDate)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {history?.error && <p className="native-workflow-muted" role="status">{history.error}</p>}
              <VisualArchivePanel workspaceId={workspaceId} active={visible && synced} refresh={visualArchiveRefresh} />
              {historyView && !run && <p role="status">{archive?.error || "正在读取历史流程…"}</p>}
              {!active && !historyView && (currentRun ? (
                <details className="native-workflow-start-details">
                  <summary>开启新的前端流程</summary>
                  {startForm()}
                </details>
              ) : startForm())}
              {run && (
                <WorkflowRunDetails
                  key={run.id}
                  workspaceId={workspaceId}
                  visible={visible}
                  run={run}
                  ready={Boolean(ready)}
                  synced={synced}
                  historyView={historyView}
                  busy={busy}
                  submit={submit}
                  onVisualArchived={() => setVisualArchiveRefresh((revision) => revision + 1)}
                />
              )}
            </div>
          </div>
        </ModalShell>,
        document.body,
      )}
    </>
  );
}
