import { uiText } from "@/utils/uiLocale";
import { useMemo, useState, type KeyboardEvent } from "react";
import {
  SettingsSection,
  SettingsSubsection,
} from "@/features/design-system/components/settings/SettingsPrimitives";
import { formatShortcut, getDefaultInterruptShortcut } from "@utils/shortcuts";
import { isMacPlatform } from "@utils/platformPaths";
import type {
  ShortcutDraftKey,
  ShortcutDrafts,
  ShortcutSettingKey,
} from "@settings/components/settingsTypes";

type ShortcutItem = {
  label: string;
  draftKey: ShortcutDraftKey;
  settingKey: ShortcutSettingKey;
  help: string;
};

type ShortcutGroup = {
  title: string;
  subtitle: string;
  items: ShortcutItem[];
};

type SettingsShortcutsSectionProps = {
  shortcutDrafts: ShortcutDrafts;
  onShortcutKeyDown: (
    event: KeyboardEvent<HTMLInputElement>,
    key: ShortcutSettingKey,
  ) => void;
  onClearShortcut: (key: ShortcutSettingKey) => void;
};

function defaultShortcutHelp(shortcut: string) {
  return uiText(`Default: ${shortcut}`, `默认：${shortcut}`);
}

function ShortcutField({
  item,
  shortcutDrafts,
  onShortcutKeyDown,
  onClearShortcut,
}: {
  item: ShortcutItem;
  shortcutDrafts: ShortcutDrafts;
  onShortcutKeyDown: (
    event: KeyboardEvent<HTMLInputElement>,
    key: ShortcutSettingKey,
  ) => void;
  onClearShortcut: (key: ShortcutSettingKey) => void;
}) {
  return (
    <div className="settings-field">
      <div className="settings-field-label">{item.label}</div>
      <div className="settings-field-row">
        <input
          className="settings-input settings-input--shortcut"
          value={formatShortcut(shortcutDrafts[item.draftKey])}
          onKeyDown={(event) => onShortcutKeyDown(event, item.settingKey)}
          placeholder={uiText("Type shortcut", "输入快捷键")}
          readOnly
        />
        <button
          type="button"
          className="ghost settings-button-compact"
          onClick={() => onClearShortcut(item.settingKey)}
        >
          {uiText("Clear", "清除")}
        </button>
      </div>
      <div className="settings-help">{item.help}</div>
    </div>
  );
}

export function SettingsShortcutsSection({
  shortcutDrafts,
  onShortcutKeyDown,
  onClearShortcut,
}: SettingsShortcutsSectionProps) {
  const isMac = isMacPlatform();
  const [searchQuery, setSearchQuery] = useState("");

  const groups = useMemo<ShortcutGroup[]>(
    () => [
      {
        title: uiText("File", "文件"),
        subtitle: uiText("Create agents and worktrees from the keyboard.", "通过快捷键创建智能体和工作树。"),
        items: [
          {
            label: uiText("New Agent", "新建智能体"),
            draftKey: "newAgent",
            settingKey: "newAgentShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+n")),
          },
          {
            label: uiText("New Worktree Agent", "新建工作树智能体"),
            draftKey: "newWorktreeAgent",
            settingKey: "newWorktreeAgentShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+n")),
          },
          {
            label: uiText("New Clone Agent", "新建克隆智能体"),
            draftKey: "newCloneAgent",
            settingKey: "newCloneAgentShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+alt+n")),
          },
          {
            label: uiText("Archive active thread", "归档当前会话"),
            draftKey: "archiveThread",
            settingKey: "archiveThreadShortcut",
            help: defaultShortcutHelp(formatShortcut(isMac ? "cmd+ctrl+a" : "ctrl+alt+a")),
          },
        ],
      },
      {
        title: uiText("Composer", "消息编辑器"),
        subtitle: uiText("Cycle between model, access, reasoning, and collaboration modes.", "快捷切换模型、访问权限、推理强度和协作模式。"),
        items: [
          {
            label: uiText("Cycle model", "切换模型"),
            draftKey: "model",
            settingKey: "composerModelShortcut",
            help: uiText(`Press a new shortcut while focused. Default: ${formatShortcut("cmd+shift+m")}`, `点击输入框后按下新的快捷键。默认：${formatShortcut("cmd+shift+m")}`),
          },
          {
            label: uiText("Cycle access mode", "切换访问权限"),
            draftKey: "access",
            settingKey: "composerAccessShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+a")),
          },
          {
            label: uiText("Cycle reasoning mode", "切换推理强度"),
            draftKey: "reasoning",
            settingKey: "composerReasoningShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+r")),
          },
          {
            label: uiText("Cycle collaboration mode", "切换协作模式"),
            draftKey: "collaboration",
            settingKey: "composerCollaborationShortcut",
            help: defaultShortcutHelp(formatShortcut("shift+tab")),
          },
          {
            label: uiText("Stop active run", "停止当前运行"),
            draftKey: "interrupt",
            settingKey: "interruptShortcut",
            help: defaultShortcutHelp(formatShortcut(getDefaultInterruptShortcut())),
          },
        ],
      },
      {
        title: uiText("Panels", "面板"),
        subtitle: uiText("Toggle sidebars and panels.", "显示或隐藏侧栏和面板。"),
        items: [
          {
            label: uiText("Toggle projects sidebar", "显示或隐藏项目侧栏"),
            draftKey: "projectsSidebar",
            settingKey: "toggleProjectsSidebarShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+p")),
          },
          {
            label: uiText("Toggle git sidebar", "显示或隐藏 Git 侧栏"),
            draftKey: "gitSidebar",
            settingKey: "toggleGitSidebarShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+g")),
          },
          {
            label: uiText("Branch switcher", "切换分支"),
            draftKey: "branchSwitcher",
            settingKey: "branchSwitcherShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+b")),
          },
          {
            label: uiText("Toggle debug panel", "显示或隐藏调试面板"),
            draftKey: "debugPanel",
            settingKey: "toggleDebugPanelShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+d")),
          },
          {
            label: uiText("Toggle terminal panel", "显示或隐藏终端面板"),
            draftKey: "terminal",
            settingKey: "toggleTerminalShortcut",
            help: defaultShortcutHelp(formatShortcut("cmd+shift+t")),
          },
        ],
      },
      {
        title: uiText("Navigation", "导航"),
        subtitle: uiText("Cycle between agents and workspaces.", "在智能体和工作区之间切换。"),
        items: [
          {
            label: uiText("Next agent", "下一个智能体"),
            draftKey: "cycleAgentNext",
            settingKey: "cycleAgentNextShortcut",
            help: defaultShortcutHelp(formatShortcut(isMac ? "cmd+ctrl+down" : "ctrl+alt+down")),
          },
          {
            label: uiText("Previous agent", "上一个智能体"),
            draftKey: "cycleAgentPrev",
            settingKey: "cycleAgentPrevShortcut",
            help: defaultShortcutHelp(formatShortcut(isMac ? "cmd+ctrl+up" : "ctrl+alt+up")),
          },
          {
            label: uiText("Next workspace", "下一个工作区"),
            draftKey: "cycleWorkspaceNext",
            settingKey: "cycleWorkspaceNextShortcut",
            help: defaultShortcutHelp(formatShortcut(isMac ? "cmd+shift+down" : "ctrl+alt+shift+down")),
          },
          {
            label: uiText("Previous workspace", "上一个工作区"),
            draftKey: "cycleWorkspacePrev",
            settingKey: "cycleWorkspacePrevShortcut",
            help: defaultShortcutHelp(formatShortcut(isMac ? "cmd+shift+up" : "ctrl+alt+shift+up")),
          },
        ],
      },
    ],
    [isMac],
  );

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedSearchQuery) {
      return groups;
    }
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          const searchValue = `${group.title} ${group.subtitle} ${item.label} ${item.help}`.toLowerCase();
          return searchValue.includes(normalizedSearchQuery);
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [groups, normalizedSearchQuery]);

  return (
    <SettingsSection
      title={uiText("Shortcuts", "快捷键")}
      subtitle={uiText("Customize keyboard shortcuts for file actions, composer, panels, and navigation.", "自定义文件操作、消息编辑器、面板和导航的快捷键。")}
    >
      <div className="settings-field settings-shortcuts-search">
        <label className="settings-field-label" htmlFor="settings-shortcuts-search">
          {uiText("Search shortcuts", "搜索快捷键")}
        </label>
        <div className="settings-field-row">
          <input
            id="settings-shortcuts-search"
            className="settings-input"
            placeholder={uiText("Search shortcuts", "搜索快捷键")}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="ghost settings-button-compact"
              onClick={() => setSearchQuery("")}
            >
              {uiText("Clear", "清除")}
            </button>
          )}
        </div>
        <div className="settings-help">{uiText("Filter by section name, action, or default shortcut.", "按分组名称、操作或默认快捷键搜索。")}</div>
      </div>
      {filteredGroups.map((group, index) => (
        <div key={group.title}>
          {index > 0 && <div className="settings-divider" />}
          <SettingsSubsection title={group.title} subtitle={group.subtitle} />
          {group.items.map((item) => (
            <ShortcutField
              key={item.settingKey}
              item={item}
              shortcutDrafts={shortcutDrafts}
              onShortcutKeyDown={onShortcutKeyDown}
              onClearShortcut={onClearShortcut}
            />
          ))}
        </div>
      ))}
      {filteredGroups.length === 0 && (
        <div className="settings-empty">
          {normalizedSearchQuery
            ? uiText(`No shortcuts match "${searchQuery.trim()}".`, `没有与「${searchQuery.trim()}」匹配的快捷键。`)
            : uiText("No shortcuts match your search.", "没有匹配的快捷键。")}
        </div>
      )}
    </SettingsSection>
  );
}
