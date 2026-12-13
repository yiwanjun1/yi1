import { uiText } from "@/utils/uiLocale";
type WorkspaceHomeGitInitBannerProps = {
  isLoading: boolean;
  onInitGitRepo: () => void | Promise<void>;
};

export function WorkspaceHomeGitInitBanner({
  isLoading,
  onInitGitRepo,
}: WorkspaceHomeGitInitBannerProps) {
  return (
    <div className="workspace-home-git-banner" role="region" aria-label={uiText("Git setup", "配置 Git")}>
      <div className="workspace-home-git-banner-title">
        {uiText("Git is not initialized for this project.", "此项目尚未初始化 Git。")}
      </div>
      <div className="workspace-home-git-banner-actions">
        <button
          type="button"
          className="primary"
          onClick={() => void onInitGitRepo()}
          disabled={isLoading}
        >
          {isLoading ? uiText("Initializing...", "正在初始化…") : uiText("Initialize Git", "初始化 Git")}
        </button>
      </div>
    </div>
  );
}

