import workflowAppIcon from "@/assets/app-icons/workflow-yi.png";

const isFrontendWorkflowBuild = import.meta.env.VITE_CODEXMONITOR_FRONTEND_WORKFLOW === "1";

export const appName = isFrontendWorkflowBuild ? "yi1" : "Codex Monitor";
export const compactAppName = isFrontendWorkflowBuild ? appName : "CodexMonitor";
export const appIcon = isFrontendWorkflowBuild ? workflowAppIcon : "/app-icon.png";
