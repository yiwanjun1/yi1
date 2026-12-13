import { uiText } from "@/utils/uiLocale";
import { readGlobalCodexConfigToml, writeGlobalCodexConfigToml } from "@services/tauri";
import { useFileEditor } from "@/features/shared/hooks/useFileEditor";

export function useGlobalCodexConfigToml() {
  return useFileEditor({
    key: "global-config",
    read: readGlobalCodexConfigToml,
    write: writeGlobalCodexConfigToml,
    readErrorTitle: uiText("Couldn’t load global config.toml", "无法读取全局 config.toml"),
    writeErrorTitle: uiText("Couldn’t save global config.toml", "无法保存全局 config.toml"),
  });
}
