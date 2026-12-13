import { uiText } from "@/utils/uiLocale";
import { formatRelativeTime } from "../../../utils/time";
import type { LatestAgentRun } from "../homeTypes";

type HomeLatestAgentsSectionProps = {
  isLoadingLatestAgents: boolean;
  latestAgentRuns: LatestAgentRun[];
  onSelectThread: (workspaceId: string, threadId: string) => void;
};

export function HomeLatestAgentsSection({
  isLoadingLatestAgents,
  latestAgentRuns,
  onSelectThread,
}: HomeLatestAgentsSectionProps) {
  return (
    <div className="home-latest">
      <div className="home-latest-header">
        <div className="home-latest-label">{uiText("Latest agents", "最近活跃的 Agent")}</div>
      </div>
      {latestAgentRuns.length > 0 ? (
        <div className="home-latest-grid">
          {latestAgentRuns.map((run) => (
            <button
              className="home-latest-card home-latest-card-button"
              key={run.threadId}
              onClick={() => onSelectThread(run.workspaceId, run.threadId)}
              type="button"
            >
              <div className="home-latest-card-header">
                <div className="home-latest-project">
                  <span className="home-latest-project-name">{run.projectName}</span>
                  {run.groupName && (
                    <span className="home-latest-group">{run.groupName}</span>
                  )}
                </div>
                <div className="home-latest-time">
                  {formatRelativeTime(run.timestamp)}
                </div>
              </div>
              <div className="home-latest-message">
                {run.message.trim() || uiText("Agent replied.", "Agent 已回复。")}
              </div>
              {run.isProcessing && (
                <div className="home-latest-status">{uiText("Running", "运行中")}</div>
              )}
            </button>
          ))}
        </div>
      ) : isLoadingLatestAgents ? (
        <div className="home-latest-grid home-latest-grid-loading" aria-label={uiText("Loading agents", "正在加载 Agent")}>
          {Array.from({ length: 3 }).map((_, index) => (
            <div className="home-latest-card home-latest-card-skeleton" key={index}>
              <div className="home-latest-card-header">
                <span className="home-latest-skeleton home-latest-skeleton-title" />
                <span className="home-latest-skeleton home-latest-skeleton-time" />
              </div>
              <span className="home-latest-skeleton home-latest-skeleton-line" />
              <span className="home-latest-skeleton home-latest-skeleton-line short" />
            </div>
          ))}
        </div>
      ) : (
        <div className="home-latest-empty">
          <div className="home-latest-empty-title">{uiText("No agent activity yet", "暂无 Agent 活动")}</div>
          <div className="home-latest-empty-subtitle">
            {uiText("Start a thread to see the latest responses here.", "新建对话后可在这里查看最新回复。")}
          </div>
        </div>
      )}
    </div>
  );
}
