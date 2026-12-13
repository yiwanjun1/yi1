import { uiText } from "@/utils/uiLocale";
import { readGlobalAgentsMd, writeGlobalAgentsMd } from "@services/tauri";
import { useFileEditor } from "@/features/shared/hooks/useFileEditor";

export function useGlobalAgentsMd() {
  return useFileEditor({
    key: "global-agents",
    read: readGlobalAgentsMd,
    write: writeGlobalAgentsMd,
    readErrorTitle: uiText("Couldn’t load global AGENTS.md", "无法读取全局 AGENTS.md"),
    writeErrorTitle: uiText("Couldn’t save global AGENTS.md", "无法保存全局 AGENTS.md"),
  });
}
