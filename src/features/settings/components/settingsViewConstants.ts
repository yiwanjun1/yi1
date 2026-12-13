import { uiText } from "@/utils/uiLocale";
import type { AppSettings } from "@/types";
import type { CodexSection, ShortcutDraftKey, ShortcutSettingKey } from "./settingsTypes";

export const DICTATION_MODELS = [
  { id: "tiny", label: "Tiny", size: "75 MB", note: uiText("Fastest, least accurate.", "速度最快，准确度最低。") },
  { id: "base", label: "Base", size: "142 MB", note: uiText("Balanced default.", "默认选项，兼顾速度和准确度。") },
  { id: "small", label: "Small", size: "466 MB", note: uiText("Better accuracy.", "准确度较高。") },
  { id: "medium", label: "Medium", size: "1.5 GB", note: uiText("High accuracy.", "准确度高。") },
  {
    id: "large-v3",
    label: "Large V3",
    size: "3.0 GB",
    note: uiText("Best accuracy, heavy download.", "准确度最高，下载体积较大。"),
  },
];

type ComposerPreset = AppSettings["composerEditorPreset"];

type ComposerPresetSettings = Pick<
  AppSettings,
  | "composerFenceExpandOnSpace"
  | "composerFenceExpandOnEnter"
  | "composerFenceLanguageTags"
  | "composerFenceWrapSelection"
  | "composerFenceAutoWrapPasteMultiline"
  | "composerFenceAutoWrapPasteCodeLike"
  | "composerListContinuation"
  | "composerCodeBlockCopyUseModifier"
>;

export const COMPOSER_PRESET_LABELS: Record<ComposerPreset, string> = {
  default: uiText("Default (no helpers)", "默认（关闭辅助功能）"),
  helpful: uiText("Helpful", "常用辅助"),
  smart: uiText("Smart", "智能辅助"),
};

export const COMPOSER_PRESET_CONFIGS: Record<
  ComposerPreset,
  ComposerPresetSettings
> = {
  default: {
    composerFenceExpandOnSpace: false,
    composerFenceExpandOnEnter: false,
    composerFenceLanguageTags: false,
    composerFenceWrapSelection: false,
    composerFenceAutoWrapPasteMultiline: false,
    composerFenceAutoWrapPasteCodeLike: false,
    composerListContinuation: false,
    composerCodeBlockCopyUseModifier: false,
  },
  helpful: {
    composerFenceExpandOnSpace: true,
    composerFenceExpandOnEnter: false,
    composerFenceLanguageTags: true,
    composerFenceWrapSelection: true,
    composerFenceAutoWrapPasteMultiline: true,
    composerFenceAutoWrapPasteCodeLike: false,
    composerListContinuation: true,
    composerCodeBlockCopyUseModifier: false,
  },
  smart: {
    composerFenceExpandOnSpace: true,
    composerFenceExpandOnEnter: false,
    composerFenceLanguageTags: true,
    composerFenceWrapSelection: true,
    composerFenceAutoWrapPasteMultiline: true,
    composerFenceAutoWrapPasteCodeLike: true,
    composerListContinuation: true,
    composerCodeBlockCopyUseModifier: false,
  },
};

export const SETTINGS_MOBILE_BREAKPOINT_PX = 720;
export const DEFAULT_REMOTE_HOST = "127.0.0.1:4732";

export const SETTINGS_SECTION_LABELS: Record<CodexSection, string> = {
  projects: uiText("Projects", "项目"),
  environments: uiText("Environments", "环境"),
  display: uiText("Display & Sound", "显示与声音"),
  about: uiText("About", "关于"),
  composer: uiText("Composer", "消息编辑器"),
  dictation: uiText("Dictation", "语音输入"),
  shortcuts: uiText("Shortcuts", "快捷键"),
  "open-apps": uiText("Open in", "打开方式"),
  git: "Git",
  server: uiText("Server", "服务器"),
  agents: uiText("Agents", "智能体"),
  codex: "Codex",
  features: uiText("Features", "功能"),
};

export const SHORTCUT_DRAFT_KEY_BY_SETTING: Record<
  ShortcutSettingKey,
  ShortcutDraftKey
> = {
  composerModelShortcut: "model",
  composerAccessShortcut: "access",
  composerReasoningShortcut: "reasoning",
  composerCollaborationShortcut: "collaboration",
  interruptShortcut: "interrupt",
  newAgentShortcut: "newAgent",
  newWorktreeAgentShortcut: "newWorktreeAgent",
  newCloneAgentShortcut: "newCloneAgent",
  archiveThreadShortcut: "archiveThread",
  toggleProjectsSidebarShortcut: "projectsSidebar",
  toggleGitSidebarShortcut: "gitSidebar",
  branchSwitcherShortcut: "branchSwitcher",
  toggleDebugPanelShortcut: "debugPanel",
  toggleTerminalShortcut: "terminal",
  cycleAgentNextShortcut: "cycleAgentNext",
  cycleAgentPrevShortcut: "cycleAgentPrev",
  cycleWorkspaceNextShortcut: "cycleWorkspaceNext",
  cycleWorkspacePrevShortcut: "cycleWorkspacePrev",
};
