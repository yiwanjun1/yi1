import { useState, type FormEvent } from "react";
import { frontendWorkflowRequest } from "@/services/tauri";
import { workflowError } from "@/features/frontend-workflow/hooks/useFrontendWorkflow";
import type {
  WorkflowChange,
  WorkflowChangeAnalysis,
  WorkflowLocalEdit,
  WorkflowLocalEditOptions,
  WorkflowMutation,
  WorkflowRun,
  WorkflowStage,
} from "@/features/frontend-workflow/types";

export const stageLabels: Record<WorkflowStage, string> = {
  plan: "项目策划",
  design: "设计图",
  preview: "网页预览",
  implementation: "正式前端",
  handoff: "联调交接",
};

const changeStatuses = {
  analyzing: "分析中",
  awaiting_decision: "待确认",
  accepted: "已确认",
  failed: "分析失败",
};

function ImpactList({ label, values }: { label: string; values: string[] }) {
  return (
    <div>
      <h4>{label}</h4>
      {values.length ? (
        <ul>{values.map((description, index) => <li key={index}>{description}</li>)}</ul>
      ) : <p className="native-workflow-muted">未发现受影响项。</p>}
    </div>
  );
}

function ChangeAnalysis({ analysis, local = false }: { analysis: WorkflowChangeAnalysis; local?: boolean }) {
  return (
    <div className="native-workflow-change-analysis">
      <h4>规则变化</h4>
      {analysis.rules.length ? (
        <div className="native-workflow-rule-list">
          {analysis.rules.map(({ oldRule, newRule }, index) => (
            <dl key={index} className="native-workflow-rule-pair">
              <div><dt>原规则</dt><dd>{oldRule}</dd></div>
              <div><dt>新规则</dt><dd>{newRule}</dd></div>
            </dl>
          ))}
        </div>
      ) : <p className="native-workflow-muted">没有业务规则需要变更。</p>}
      <div className="native-workflow-impact">
        <ImpactList label="受影响的页面" values={analysis.pages} />
        <ImpactList label="受影响的接口" values={analysis.interfaces} />
      </div>
      {!local && (
        <p className="native-workflow-plain">
          <strong>建议从「{stageLabels[analysis.recommendedStage]}」继续</strong>
          {analysis.reason && <span> · {analysis.reason}</span>}
        </p>
      )}
    </div>
  );
}

type DecisionProps = {
  change: WorkflowChange;
  busy: boolean;
  disabled: boolean;
  onDecide: (changeId: string, stage: WorkflowStage) => void;
};

function ChangeDecision({ change, busy, disabled, onDecide }: DecisionProps) {
  const options = change.restartOptions;
  const recommended = change.analysis?.recommendedStage;
  const initial = recommended && options.includes(recommended) ? recommended : options[options.length - 1];
  const [selection, setSelection] = useState<WorkflowStage | undefined>(initial);
  return (
    <form
      className="native-workflow-change-decision"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && selection && options.includes(selection)) onDecide(change.id, selection);
      }}
    >
      <label>
        从哪一步继续
        <select
          value={selection ?? ""}
          onChange={(event) => setSelection(event.target.value as WorkflowStage)}
          disabled={disabled}
        >
          {options.map((stage) => (
            <option value={stage} key={stage}>
              {stageLabels[stage]}{stage === recommended ? "（建议）" : ""}
            </option>
          ))}
        </select>
      </label>
      <button className="primary" type="submit" disabled={disabled || !selection}>
        {busy ? "正在确认…" : "确认变更并继续"}
      </button>
    </form>
  );
}

type ChangesProps = {
  workspaceId: string;
  run: WorkflowRun;
  busy: WorkflowMutation["operation"] | null;
  canSubmit: boolean;
  historyView: boolean;
  submit: (request: WorkflowMutation) => Promise<boolean>;
};

function LocalEditSummary({ scope }: { scope: WorkflowLocalEdit }) {
  return (
    <dl className="native-workflow-rule-pair">
      <div><dt>源版本</dt><dd>网页预览第 {scope.baseVersion} 版</dd></div>
      <div><dt>改动范围</dt><dd>手机端（宽度不超过 {scope.maxWidth} px）的「{scope.targetLabel}」按钮</dd></div>
      <div><dt>样式</dt><dd>按钮可用时，用颜色和对比度让它更醒目</dd></div>
      <div><dt>锁定范围</dt><dd>桌面布局、玩法和按钮禁用状态</dd></div>
    </dl>
  );
}

function LocalEditDecision({
  workspaceId, runId, change, busy, disabled, submit,
}: {
  workspaceId: string;
  runId: string;
  change: WorkflowChange;
  busy: ChangesProps["busy"];
  disabled: boolean;
  submit: ChangesProps["submit"];
}) {
  const [options, setOptions] = useState<WorkflowLocalEditOptions>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [targetId, setTargetId] = useState("");
  const scope = change.localEdit;

  async function showOptions() {
    setLoading(true);
    setError("");
    try {
      const result = await frontendWorkflowRequest(workspaceId, {
        operation: "localEditOptions", runId, changeId: change.id,
      });
      setOptions(result);
      setTargetId(result.targets.length === 1 ? result.targets[0].id : "");
    } catch (failure) {
      setError(workflowError(failure));
    } finally {
      setLoading(false);
    }
  }

  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (disabled || !options?.targets.some(({ id }) => id === targetId)) return;
    if (await submit({ operation: "prepareLocalEdit", runId, changeId: change.id, targetId })) {
      setOptions(undefined);
    }
  }

  if (scope?.status === "awaiting_confirmation") {
    return (
      <section className="native-workflow-local-edit" aria-label="确认局部修改范围">
        <h4>确认局部修改范围</h4>
        <LocalEditSummary scope={scope} />
        <div className="native-workflow-change-decision">
          <button type="button" className="secondary" disabled={disabled || loading} onClick={() => void submit({
            operation: "clearLocalEdit", runId, changeId: change.id, scopeId: scope.id,
          })}>重新选择范围</button>
          <button type="button" className="primary" disabled={disabled} onClick={() => void submit({
            operation: "approveLocalEdit", runId, changeId: change.id, scopeId: scope.id,
          })}>{busy === "approveLocalEdit" ? "正在生成…" : "确认局部范围并生成新版"}</button>
        </div>
      </section>
    );
  }

  return (
    <section className="native-workflow-local-edit" aria-label="局部修改">
      <h4>局部修改</h4>
      <p className="native-workflow-muted">沿用当前网页预览，突出一个手机端按钮。</p>
      {options ? (
        <form className="native-workflow-change-decision" onSubmit={(event) => void prepare(event)}>
          <label>
            要突出显示的按钮
            <select value={targetId} disabled={disabled} onChange={(event) => setTargetId(event.target.value)}>
              <option value="">请选择按钮</option>
              {options.targets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button type="submit" className="secondary" disabled={disabled || !targetId}>
            {busy === "prepareLocalEdit" ? "正在准备…" : "准备局部修改"}
          </button>
        </form>
      ) : (
        <button type="button" className="secondary" disabled={disabled || loading} onClick={() => void showOptions()}>
          {loading ? "正在查找…" : "局部修改"}
        </button>
      )}
      {error && <p className="native-workflow-error" role="alert">{error}</p>}
    </section>
  );
}

export function WorkflowChanges({ workspaceId, run, busy, canSubmit, historyView, submit }: ChangesProps) {
  const [feedback, setFeedback] = useState("");
  const changes = run.changes ?? [];
  const current = !historyView && run.status === "awaiting_change" ? changes[changes.length - 1] : undefined;
  const previous = current ? changes.slice(0, -1) : changes;
  const waiting = current?.status === "analyzing" || current?.status === "awaiting_decision";
  const disabled = !canSubmit || Boolean(busy);

  async function submitFeedback(event: FormEvent) {
    event.preventDefault();
    const value = feedback;
    if (disabled || !value.trim() || waiting) return;
    if (await submit({ operation: "submitChange", runId: run.id, feedback: value.trim() })) {
      setFeedback((text) => text === value ? "" : text);
    }
  }

  if (historyView && !changes.length) return null;

  return (
    <section className="native-workflow-changes" aria-labelledby="native-workflow-changes-heading">
      <div className="native-workflow-detail-heading">
        <div>
          <h3 id="native-workflow-changes-heading">需求变更</h3>
          {!historyView && !current && (
            <p className="native-workflow-muted">老板有新想法时，先分析影响，等你确认从哪一步继续。</p>
          )}
        </div>
        {current && <span className="native-workflow-status" data-status="awaiting_approval">{changeStatuses[current.status]}</span>}
      </div>
      {current && (
        <div className="native-workflow-change-current">
          <div>
            <h4>老板反馈</h4>
            <p className="native-workflow-plain">{current.feedback}</p>
          </div>
          {current.status === "analyzing" && (
            <div role="status">
              <p>流程已暂停。Codex 正在对照现行规则，整理受影响的页面和接口。</p>
              {current.step && <p className="native-workflow-muted">{current.step}</p>}
            </div>
          )}
          {current.status === "failed" && (
            <p className="native-workflow-error" role="alert">
              {current.error || "需求变更分析失败。"} 流程仍暂停，可以重新提交反馈。
            </p>
          )}
          {current.analysis && <ChangeAnalysis analysis={current.analysis} local={Boolean(current.localEdit)} />}
          {current.status === "awaiting_decision" && (current.localEditAvailable || current.localEdit) && (
            <LocalEditDecision key={`local-${current.id}`} workspaceId={workspaceId} runId={run.id} change={current}
              disabled={disabled} busy={busy} submit={submit} />
          )}
          {current.status === "awaiting_decision" && !current.localEdit && (
            <ChangeDecision
              key={current.id}
              change={current}
              disabled={disabled}
              busy={busy === "decideChange"}
              onDecide={(changeId, restartStage) => void submit({
                operation: "decideChange", runId: run.id, changeId, restartStage,
              })}
            />
          )}
        </div>
      )}
      {!historyView && !waiting && (
        <form className="native-workflow-change-form" onSubmit={(event) => void submitFeedback(event)}>
          <label htmlFor="native-workflow-feedback">老板的新要求</label>
          <textarea
            id="native-workflow-feedback"
            className="ds-modal-textarea"
            placeholder="例如：改成只让选中的人员参与分账。"
            rows={2}
            maxLength={4000}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
          />
          <button type="submit" className="secondary" disabled={disabled || !feedback.trim()}>
            {busy === "submitChange" ? "正在提交…" : "提交变更分析"}
          </button>
        </form>
      )}
      {previous.length > 0 && (
        <details className="native-workflow-change-history">
          <summary>变更记录（{previous.length}）</summary>
          <ol>
            {[...previous].reverse().map((change) => (
              <li key={change.id}>
                <details>
                  <summary>
                    {change.revision ? `需求第 ${change.revision} 版` : changeStatuses[change.status]}
                    {change.localEdit?.status === "applied" ? " · 局部修改"
                      : change.restartStage && ` · 从${stageLabels[change.restartStage]}继续`}
                  </summary>
                  <p className="native-workflow-plain">{change.feedback}</p>
                  {change.decidedAt && (
                    <p className="native-workflow-muted">
                      <time dateTime={change.decidedAt}>{new Date(change.decidedAt).toLocaleString("zh-CN")}</time>
                    </p>
                  )}
                  {change.localEdit?.status === "applied" && <LocalEditSummary scope={change.localEdit} />}
                  {change.analysis && <ChangeAnalysis analysis={change.analysis} local={Boolean(change.localEdit)} />}
                  {change.error && <p className="native-workflow-muted">{change.error}</p>}
                </details>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
