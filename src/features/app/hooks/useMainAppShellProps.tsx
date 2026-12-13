import { uiText } from "@/utils/uiLocale";
import { SidebarCollapseButton } from "@/features/layout/components/SidebarToggleControls";
import type { ComponentProps } from "react";
import { MainAppShell } from "@app/components/MainAppShell";
import { FrontendWorkflowLauncher } from "@/features/frontend-workflow/components/FrontendWorkflow";
import type { WorkspaceInfo } from "@/types";

type UseMainAppShellPropsArgs = {
  shell: Pick<
    ComponentProps<typeof MainAppShell>,
    | "appClassName"
    | "isResizing"
    | "appStyle"
    | "appRef"
    | "sidebarToggleProps"
    | "shouldLoadGitHubPanelData"
    | "appModalsProps"
    | "showMobileSetupWizard"
    | "mobileSetupWizardProps"
  >;
  gitHubPanelDataProps: ComponentProps<typeof MainAppShell>["gitHubPanelDataProps"];
  appLayout: Omit<ComponentProps<typeof MainAppShell>["appLayoutProps"], "desktopTopbarLeftNode" | "topbarActionsNode">;
  topbar: {
    isCompact: boolean;
    desktopTopbarLeftNode: ComponentProps<typeof MainAppShell>["appLayoutProps"]["desktopTopbarLeftNode"];
    workspace: Pick<WorkspaceInfo, "id" | "name"> | null;
    backendMode: "local" | "remote";
    remoteThreadConnectionState: "live" | "polling" | "disconnected";
  };
};

export function useMainAppShellProps({
  shell,
  gitHubPanelDataProps,
  appLayout,
  topbar,
}: UseMainAppShellPropsArgs) {
  const showThreadConnectionIndicator =
    Boolean(topbar.workspace) && topbar.backendMode === "remote";
  const threadConnectionIndicator = showThreadConnectionIndicator ? (
    <span
      className={`compact-workspace-live-indicator ${
        topbar.remoteThreadConnectionState === "live"
          ? "is-live"
          : topbar.remoteThreadConnectionState === "polling"
            ? "is-polling"
            : "is-disconnected"
      }`}
      title={
        topbar.remoteThreadConnectionState === "live"
          ? uiText("Receiving live thread events", "正在接收实时对话更新")
          : topbar.remoteThreadConnectionState === "polling"
            ? uiText("Connected, syncing thread state by polling", "已连接，正在定期同步对话状态")
            : uiText("Disconnected from backend", "与后端的连接已断开")
      }
    >
      {topbar.remoteThreadConnectionState === "live"
        ? uiText("Live", "实时")
        : topbar.remoteThreadConnectionState === "polling"
          ? uiText("Polling", "正在同步")
          : uiText("Disconnected", "已断开")}
    </span>
  ) : null;
  const topbarActionsNode = (
    <>
      {import.meta.env.VITE_CODEXMONITOR_FRONTEND_WORKFLOW === "1" && topbar.workspace && (
        <FrontendWorkflowLauncher
          key={topbar.workspace.id}
          workspaceId={topbar.workspace.id}
          workspaceName={topbar.workspace.name}
        />
      )}
      {threadConnectionIndicator}
    </>
  );

  const desktopTopbarLeftNodeWithToggle = !topbar.isCompact ? (
    <div className="topbar-leading">
      <SidebarCollapseButton {...shell.sidebarToggleProps} />
      {topbar.desktopTopbarLeftNode}
    </div>
  ) : (
    topbar.desktopTopbarLeftNode
  );

  return {
    ...shell,
    gitHubPanelDataProps,
    appLayoutProps: {
      ...appLayout,
      desktopTopbarLeftNode: desktopTopbarLeftNodeWithToggle,
      topbarActionsNode,
    },
  };
}
