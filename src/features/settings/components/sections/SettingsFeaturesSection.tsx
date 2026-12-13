import { uiText } from "@/utils/uiLocale";
import type { CodexFeature } from "@/types";
import {
  SettingsSection,
  SettingsSubsection,
  SettingsToggleRow,
  SettingsToggleSwitch,
} from "@/features/design-system/components/settings/SettingsPrimitives";
import type { SettingsFeaturesSectionProps } from "@settings/hooks/useSettingsFeaturesSection";
import { fileManagerName, openInFileManagerLabel } from "@utils/platformPaths";

const FEATURE_DESCRIPTION_FALLBACKS: Record<string, string> = {
  undo: uiText("Create a ghost commit at each turn.", "在每一轮创建隐藏提交。"),
  shell_tool: uiText("Enable the default shell tool.", "启用默认终端工具。"),
  unified_exec: uiText("Use the single unified PTY-backed exec tool.", "使用基于 PTY 的统一执行工具。"),
  shell_snapshot: uiText("Enable shell snapshotting.", "启用终端会话快照。"),
  js_repl: uiText("Enable JavaScript REPL tools backed by a persistent Node kernel.", "启用由持久化 Node 内核支持的 JavaScript REPL 工具。"),
  js_repl_tools_only: uiText("Only expose js_repl tools directly to the model.", "只向模型直接提供 js_repl 工具。"),
  web_search_request: uiText("Deprecated. Use top-level web_search instead.", "已弃用，请改用顶层的 web_search。"),
  web_search_cached: uiText("Deprecated. Use top-level web_search instead.", "已弃用，请改用顶层的 web_search。"),
  search_tool: uiText("Removed legacy search flag kept for backward compatibility.", "为兼容旧配置保留的搜索开关。"),
  runtime_metrics: uiText("Enable runtime metrics snapshots via a manual reader.", "允许手动读取运行指标快照。"),
  sqlite: uiText("Persist rollout metadata to a local SQLite database.", "将运行记录的元数据保存到本机 SQLite 数据库。"),
  memory_tool: uiText("Enable startup memory extraction and memory consolidation.", "启用启动时的记忆提取及记忆合并。"),
  child_agents_md: uiText("Append additional AGENTS.md guidance to user instructions.", "将补充的 AGENTS.md 指引附加到用户指令。"),
  apply_patch_freeform: uiText("Include the freeform apply_patch tool.", "提供可接受自由格式的 apply_patch 工具。"),
  use_linux_sandbox_bwrap: uiText("Use the bubblewrap-based Linux sandbox pipeline.", "使用基于 bubblewrap 的 Linux 隔离机制。"),
  request_rule: uiText("Allow approval requests and exec rule proposals.", "允许发出审批请求和执行规则建议。"),
  experimental_windows_sandbox:
    uiText("Removed Windows sandbox flag kept for backward compatibility.", "为兼容旧配置保留的 Windows 隔离开关。"),
  elevated_windows_sandbox:
    uiText("Removed elevated Windows sandbox flag kept for backward compatibility.", "为兼容旧配置保留的 Windows 提权隔离开关。"),
  remote_models: uiText("Refresh remote models before AppReady.", "在 AppReady 前刷新远程模型。"),
  powershell_utf8: uiText("Enforce UTF-8 output in PowerShell.", "强制 PowerShell 使用 UTF-8 输出。"),
  enable_request_compression:
    uiText("Compress streaming request bodies sent to codex-backend.", "压缩发送给 codex-backend 的流式请求正文。"),
  apps: uiText("Enable ChatGPT Apps integration.", "启用 ChatGPT Apps 集成。"),
  apps_mcp_gateway: uiText("Route Apps MCP calls through the configured gateway.", "通过配置的网关转发 Apps 的 MCP 调用。"),
  skill_mcp_dependency_install:
    uiText("Allow prompting and installing missing MCP dependencies.", "允许提示并安装缺少的 MCP 依赖。"),
  skill_env_var_dependency_prompt:
    uiText("Prompt for missing skill environment variable dependencies.", "缺少技能需要的环境变量时提示用户。"),
  steer: uiText("Enable turn steering capability when supported by Codex.", "在 Codex 支持时启用运行中调整。"),
  collaboration_modes: uiText("Enable collaboration mode presets.", "启用协作模式预设。"),
  personality: uiText("Enable personality selection.", "允许选择沟通风格。"),
  responses_websockets:
    uiText("Use Responses API WebSocket transport for OpenAI by default.", "默认通过 WebSocket 连接 OpenAI Responses API。"),
  responses_websockets_v2: uiText("Enable Responses API WebSocket v2 mode.", "启用 Responses API 的 WebSocket v2 模式。"),
};

function formatFeatureLabel(feature: CodexFeature): string {
  const displayName = feature.displayName?.trim();
  if (displayName) {
    return displayName;
  }
  return feature.name
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

function featureSubtitle(feature: CodexFeature): string {
  if (feature.description?.trim()) {
    return feature.description;
  }
  if (feature.announcement?.trim()) {
    return feature.announcement;
  }
  const fallbackDescription = FEATURE_DESCRIPTION_FALLBACKS[feature.name];
  if (fallbackDescription) {
    return fallbackDescription;
  }
  if (feature.stage === "deprecated") {
    return uiText("Deprecated feature flag.", "已弃用的功能开关。");
  }
  if (feature.stage === "removed") {
    return uiText("Legacy feature flag kept for backward compatibility.", "为兼容旧配置保留的功能开关。");
  }
  return uiText(`Feature key: features.${feature.name}`, `功能键：features.${feature.name}`);
}

export function SettingsFeaturesSection({
  appSettings,
  hasFeatureWorkspace,
  openConfigError,
  featureError,
  featuresLoading,
  featureUpdatingKey,
  stableFeatures,
  experimentalFeatures,
  hasDynamicFeatureRows,
  onOpenConfig,
  onToggleCodexFeature,
  onUpdateAppSettings,
}: SettingsFeaturesSectionProps) {
  return (
    <SettingsSection
      title={uiText("Features", "功能")}
      subtitle={uiText("Manage stable and experimental Codex features.", "管理 Codex 的稳定功能和实验性功能。")}
    >
      <SettingsToggleRow
        title={uiText("Config file", "配置文件")}
        subtitle={uiText(`Open the Codex config in ${fileManagerName()}.`, `在${fileManagerName()}中打开 Codex 配置。`)}
      >
        <button type="button" className="ghost" onClick={onOpenConfig}>
          {openInFileManagerLabel()}
        </button>
      </SettingsToggleRow>
      {openConfigError && <div className="settings-help">{openConfigError}</div>}
      <SettingsSubsection
        title={uiText("Stable Features", "稳定功能")}
        subtitle={uiText("Production-ready features enabled by default.", "可用于正式工作，默认启用。")}
      />
      <SettingsToggleRow
        title={uiText("Personality", "沟通风格")}
        subtitle={
          <>
            {uiText("Choose Codex communication style (writes top-level", "选择 Codex 的沟通方式。该设置会将")} <code>personality</code> {uiText("in config.toml).", "写入 config.toml 顶层。")}
          </>
        }
      >
        <select
          id="features-personality-select"
          className="settings-select"
          value={appSettings.personality}
          onChange={(event) =>
            void onUpdateAppSettings({
              ...appSettings,
              personality: event.target.value as (typeof appSettings)["personality"],
            })
          }
          aria-label={uiText("Personality", "沟通风格")}
        >
          <option value="friendly">{uiText("Friendly", "友好")}</option>
          <option value="pragmatic">{uiText("Pragmatic", "务实")}</option>
        </select>
      </SettingsToggleRow>
      <SettingsToggleRow
        title={uiText("Pause queued messages when a response is required", "需要回复时暂停队列")}
        subtitle={uiText("Keep queued messages paused while Codex is waiting for plan accept/changes or your answers.", "Codex 等待你确认或修改计划、回答问题时，继续暂停队列。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.pauseQueuedMessagesWhenResponseRequired}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              pauseQueuedMessagesWhenResponseRequired:
                !appSettings.pauseQueuedMessagesWhenResponseRequired,
            })
          }
        />
      </SettingsToggleRow>
      {stableFeatures.map((feature) => (
        <SettingsToggleRow
          key={feature.name}
          title={formatFeatureLabel(feature)}
          subtitle={featureSubtitle(feature)}
        >
          <SettingsToggleSwitch
            pressed={feature.enabled}
            onClick={() => onToggleCodexFeature(feature)}
            disabled={featureUpdatingKey === feature.name}
          />
        </SettingsToggleRow>
      ))}
      {hasFeatureWorkspace &&
        !featuresLoading &&
        !featureError &&
        stableFeatures.length === 0 && (
        <div className="settings-help">{uiText("No stable feature flags returned by Codex.", "Codex 未返回稳定功能开关。")}</div>
      )}
      <SettingsSubsection
        title={uiText("Experimental Features", "实验性功能")}
        subtitle={uiText("Preview and under-development features.", "预览功能和仍在开发的功能。")}
      />
      {experimentalFeatures.map((feature) => (
        <SettingsToggleRow
          key={feature.name}
          title={formatFeatureLabel(feature)}
          subtitle={featureSubtitle(feature)}
        >
          <SettingsToggleSwitch
            pressed={feature.enabled}
            onClick={() => onToggleCodexFeature(feature)}
            disabled={featureUpdatingKey === feature.name}
          />
        </SettingsToggleRow>
      ))}
      {hasFeatureWorkspace &&
        !featuresLoading &&
        !featureError &&
        hasDynamicFeatureRows &&
        experimentalFeatures.length === 0 && (
          <div className="settings-help">
            {uiText("No preview or under-development feature flags returned by Codex.", "Codex 未返回预览或开发中的功能开关。")}
          </div>
        )}
      {featuresLoading && (
        <div className="settings-help">{uiText("Loading Codex feature flags...", "正在加载 Codex 功能开关…")}</div>
      )}
      {!hasFeatureWorkspace && !featuresLoading && (
        <div className="settings-help">
          {uiText("Connect a workspace to load Codex feature flags.", "连接工作区后可加载 Codex 功能开关。")}
        </div>
      )}
      {featureError && <div className="settings-help">{featureError}</div>}
    </SettingsSection>
  );
}
