import { uiText } from "@/utils/uiLocale";
import type { AppSettings } from "@/types";
import {
  SettingsSection,
  SettingsToggleRow,
  SettingsToggleSwitch,
} from "@/features/design-system/components/settings/SettingsPrimitives";

type ComposerPreset = AppSettings["composerEditorPreset"];

type SettingsComposerSectionProps = {
  appSettings: AppSettings;
  optionKeyLabel: string;
  followUpShortcutLabel: string;
  composerPresetLabels: Record<ComposerPreset, string>;
  onComposerPresetChange: (preset: ComposerPreset) => void;
  onUpdateAppSettings: (next: AppSettings) => Promise<void>;
};

export function SettingsComposerSection({
  appSettings,
  optionKeyLabel,
  followUpShortcutLabel,
  composerPresetLabels,
  onComposerPresetChange,
  onUpdateAppSettings,
}: SettingsComposerSectionProps) {
  const steerUnavailable = !appSettings.steerEnabled;
  return (
    <SettingsSection
      title={uiText("Composer", "消息编辑器")}
      subtitle={uiText("Control helpers and formatting behavior inside the message editor.", "设置消息编辑器的辅助功能和格式行为。")}
    >
      <div className="settings-field">
        <div className="settings-field-label">{uiText("Follow-up behavior", "运行中发送消息")}</div>
        <div className={`settings-segmented${appSettings.followUpMessageBehavior === "steer" ? " is-second-active" : ""}`} aria-label={uiText("Follow-up behavior", "运行中发送消息")}>
          <label
            className={`settings-segmented-option${
              appSettings.followUpMessageBehavior === "queue" ? " is-active" : ""
            }`}
          >
            <input
              className="settings-segmented-input"
              type="radio"
              name="follow-up-behavior"
              value="queue"
              checked={appSettings.followUpMessageBehavior === "queue"}
              onChange={() =>
                void onUpdateAppSettings({
                  ...appSettings,
                  followUpMessageBehavior: "queue",
                })
              }
            />
            <span className="settings-segmented-option-label">{uiText("Queue", "排队")}</span>
          </label>
          <label
            className={`settings-segmented-option${
              appSettings.followUpMessageBehavior === "steer" ? " is-active" : ""
            }${steerUnavailable ? " is-disabled" : ""}`}
            title={steerUnavailable ? uiText("Steer is unavailable in the current Codex config.", "当前 Codex 配置不支持调整正在运行的任务。") : ""}
          >
            <input
              className="settings-segmented-input"
              type="radio"
              name="follow-up-behavior"
              value="steer"
              checked={appSettings.followUpMessageBehavior === "steer"}
              disabled={steerUnavailable}
              onChange={() => {
                if (steerUnavailable) {
                  return;
                }
                void onUpdateAppSettings({
                  ...appSettings,
                  followUpMessageBehavior: "steer",
                });
              }}
            />
            <span className="settings-segmented-option-label">{uiText("Steer", "调整当前任务")}</span>
          </label>
        </div>
        <div className="settings-help">
          {uiText(
            `Choose the default while a run is active. Press ${followUpShortcutLabel} to send the opposite behavior for one message.`,
            `设置运行中发送消息的默认方式。按 ${followUpShortcutLabel} 可以临时用另一种方式发送单条消息。`,
          )}
        </div>
        <SettingsToggleRow
          title={uiText("Show follow-up hint while processing", "运行中显示发送提示")}
          subtitle={uiText("Displays queue/steer shortcut guidance above the composer.", "在消息框上方显示排队和调整任务的快捷键。")}
        >
          <SettingsToggleSwitch
            pressed={appSettings.composerFollowUpHintEnabled}
            onClick={() =>
              void onUpdateAppSettings({
                ...appSettings,
                composerFollowUpHintEnabled: !appSettings.composerFollowUpHintEnabled,
              })
            }
          />
        </SettingsToggleRow>
        {steerUnavailable && (
          <div className="settings-help">
            {uiText("Steer is unavailable in the current Codex config. Follow-ups will queue.", "当前 Codex 配置不支持调整任务。运行中发送的消息会排队。")}
          </div>
        )}
      </div>
      <div className="settings-divider" />
      <div className="settings-subsection-title">{uiText("Presets", "预设")}</div>
      <div className="settings-subsection-subtitle">
        {uiText("Choose a starting point and fine-tune the toggles below.", "选择预设后，可继续调整下方的开关。")}
      </div>
      <div className="settings-field">
        <label className="settings-field-label" htmlFor="composer-preset">
          {uiText("Preset", "预设")}
        </label>
        <select
          id="composer-preset"
          className="settings-select"
          value={appSettings.composerEditorPreset}
          onChange={(event) =>
            onComposerPresetChange(event.target.value as ComposerPreset)
          }
        >
          {Object.entries(composerPresetLabels).map(([preset, label]) => (
            <option key={preset} value={preset}>
              {label}
            </option>
          ))}
        </select>
        <div className="settings-help">
          {uiText("Presets update the toggles below. Customize any setting after selecting.", "更换预设会更新下方开关，之后仍可逐项调整。")}
        </div>
      </div>
      <div className="settings-divider" />
      <div className="settings-subsection-title">{uiText("Code fences", "代码块")}</div>
      <SettingsToggleRow
        title={uiText("Expand fences on Space", "按空格插入代码块")}
        subtitle={uiText("Typing ``` then Space inserts a fenced block.", "输入三个反引号后按空格，即可插入代码块。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerFenceExpandOnSpace}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerFenceExpandOnSpace: !appSettings.composerFenceExpandOnSpace,
            })
          }
        />
      </SettingsToggleRow>
      <SettingsToggleRow
        title={uiText("Expand fences on Enter", "按回车插入代码块")}
        subtitle={uiText("Use Enter to expand ``` lines when enabled.", "开启后，输入三个反引号并按回车即可插入代码块。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerFenceExpandOnEnter}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerFenceExpandOnEnter: !appSettings.composerFenceExpandOnEnter,
            })
          }
        />
      </SettingsToggleRow>
      <SettingsToggleRow
        title={uiText("Support language tags", "支持语言标签")}
        subtitle={uiText("Allows ```lang + Space to include a language.", "输入三个反引号和语言名后按空格，可插入带语言标签的代码块。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerFenceLanguageTags}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerFenceLanguageTags: !appSettings.composerFenceLanguageTags,
            })
          }
        />
      </SettingsToggleRow>
      <SettingsToggleRow
        title={uiText("Wrap selection in fences", "把选中的文字放入代码块")}
        subtitle={uiText("Wraps selected text when creating a fence.", "插入代码块时自动包含已选中的文字。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerFenceWrapSelection}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerFenceWrapSelection: !appSettings.composerFenceWrapSelection,
            })
          }
        />
      </SettingsToggleRow>
      <SettingsToggleRow
        title={uiText("Copy blocks without fences", "复制代码时省略反引号")}
        subtitle={
          <>
            {uiText(
              `When enabled, Copy is plain text. Hold ${optionKeyLabel} to include \u0060\u0060\u0060 fences.`,
              `开启后默认只复制代码正文。按住 ${optionKeyLabel} 可一并复制外层的反引号。`,
            )}
          </>
        }
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerCodeBlockCopyUseModifier}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerCodeBlockCopyUseModifier:
                !appSettings.composerCodeBlockCopyUseModifier,
            })
          }
        />
      </SettingsToggleRow>
      <div className="settings-divider" />
      <div className="settings-subsection-title">{uiText("Pasting", "粘贴")}</div>
      <SettingsToggleRow
        title={uiText("Auto-wrap multi-line paste", "将多行粘贴内容放入代码块")}
        subtitle={uiText("Wraps multi-line paste inside a fenced block.", "粘贴多行内容时自动加上代码块标记。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerFenceAutoWrapPasteMultiline}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerFenceAutoWrapPasteMultiline:
                !appSettings.composerFenceAutoWrapPasteMultiline,
            })
          }
        />
      </SettingsToggleRow>
      <SettingsToggleRow
        title={uiText("Auto-wrap code-like single lines", "识别单行代码并放入代码块")}
        subtitle={uiText("Wraps long single-line code snippets on paste.", "粘贴较长的单行代码时自动加上代码块标记。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerFenceAutoWrapPasteCodeLike}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerFenceAutoWrapPasteCodeLike:
                !appSettings.composerFenceAutoWrapPasteCodeLike,
            })
          }
        />
      </SettingsToggleRow>
      <div className="settings-divider" />
      <div className="settings-subsection-title">{uiText("Lists", "列表")}</div>
      <SettingsToggleRow
        title={uiText("Continue lists on Shift+Enter", "按 Shift+Enter 继续列表")}
        subtitle={uiText("Continues numbered and bulleted lists when the line has content.", "当前行有内容时，继续添加编号或项目符号。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.composerListContinuation}
          onClick={() =>
            void onUpdateAppSettings({
              ...appSettings,
              composerListContinuation: !appSettings.composerListContinuation,
            })
          }
        />
      </SettingsToggleRow>
    </SettingsSection>
  );
}
