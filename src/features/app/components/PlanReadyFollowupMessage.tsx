import { uiText } from "@/utils/uiLocale";
import { useMemo, useState } from "react";

type PlanReadyFollowupMessageProps = {
  onAccept: () => void;
  onSubmitChanges: (changes: string) => void;
};

export function PlanReadyFollowupMessage({
  onAccept,
  onSubmitChanges,
}: PlanReadyFollowupMessageProps) {
  const [changes, setChanges] = useState("");
  const trimmed = useMemo(() => changes.trim(), [changes]);

  return (
    <div className="message request-user-input-message">
      <div
        className="bubble request-user-input-card"
        role="group"
        aria-label={uiText("Plan ready", "计划已就绪")}
      >
        <div className="request-user-input-header">
          <div className="request-user-input-title">{uiText("Plan ready", "计划已就绪")}</div>
        </div>
        <div className="request-user-input-body">
          <section className="request-user-input-question">
            <div className="request-user-input-question-text">
              {uiText("Start building from this plan, or describe changes to the plan.", "可以按此计划开始实现，也可以说明需要调整的地方。")}
            </div>
            <textarea
              className="request-user-input-notes"
              placeholder={uiText("Describe what you want to change in the plan...", "说明你想调整的地方…")}
              value={changes}
              onChange={(event) => setChanges(event.target.value)}
              rows={3}
            />
          </section>
        </div>
        <div className="request-user-input-actions">
          <button
            type="button"
            className="plan-ready-followup-change"
            onClick={() => {
              if (!trimmed) {
                return;
              }
              onSubmitChanges(trimmed);
              setChanges("");
            }}
            disabled={!trimmed}
          >
            {uiText("Send changes", "提交调整")}
          </button>
          <button type="button" className="primary" onClick={onAccept}>
            {uiText("Implement this plan", "按计划实现")}
          </button>
        </div>
      </div>
    </div>
  );
}
