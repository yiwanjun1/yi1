import { uiText } from "@/utils/uiLocale";
import type { AppSettings, DictationModelStatus } from "@/types";
import {
  SettingsSection,
  SettingsToggleRow,
  SettingsToggleSwitch,
} from "@/features/design-system/components/settings/SettingsPrimitives";
import { formatDownloadSize } from "@utils/formatting";

type DictationModelOption = {
  id: string;
  label: string;
  size: string;
  note: string;
};

type SettingsDictationSectionProps = {
  appSettings: AppSettings;
  optionKeyLabel: string;
  metaKeyLabel: string;
  dictationModels: DictationModelOption[];
  selectedDictationModel: DictationModelOption;
  dictationModelStatus?: DictationModelStatus | null;
  dictationReady: boolean;
  onUpdateAppSettings: (next: AppSettings) => Promise<void>;
  onDownloadDictationModel?: () => void;
  onCancelDictationDownload?: () => void;
  onRemoveDictationModel?: () => void;
};

export function SettingsDictationSection({
  appSettings,
  optionKeyLabel,
  metaKeyLabel,
  dictationModels,
  selectedDictationModel,
  dictationModelStatus,
  dictationReady,
  onUpdateAppSettings,
  onDownloadDictationModel,
  onCancelDictationDownload,
  onRemoveDictationModel,
}: SettingsDictationSectionProps) {
  const dictationProgress = dictationModelStatus?.progress ?? null;

  return (
    <SettingsSection
      title={uiText("Dictation", "语音输入")}
      subtitle={uiText("Enable microphone dictation with on-device transcription.", "启用麦克风语音输入，在本机转写。")}
    >
      <SettingsToggleRow
        title={uiText("Enable dictation", "启用语音输入")}
        subtitle={uiText("Downloads the selected Whisper model on first use.", "首次使用时下载选中的 Whisper 模型。")}
      >
        <SettingsToggleSwitch
          pressed={appSettings.dictationEnabled}
          onClick={() => {
            const nextEnabled = !appSettings.dictationEnabled;
            void onUpdateAppSettings({
              ...appSettings,
              dictationEnabled: nextEnabled,
            });
            if (
              !nextEnabled &&
              dictationModelStatus?.state === "downloading" &&
              onCancelDictationDownload
            ) {
              onCancelDictationDownload();
            }
            if (
              nextEnabled &&
              dictationModelStatus?.state === "missing" &&
              onDownloadDictationModel
            ) {
              onDownloadDictationModel();
            }
          }}
        />
      </SettingsToggleRow>
      <div className="settings-field">
        <label className="settings-field-label" htmlFor="dictation-model">
          {uiText("Dictation model", "语音转写模型")}
        </label>
        <select
          id="dictation-model"
          className="settings-select"
          value={appSettings.dictationModelId}
          onChange={(event) =>
            void onUpdateAppSettings({
              ...appSettings,
              dictationModelId: event.target.value,
            })
          }
        >
          {dictationModels.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label} ({model.size})
            </option>
          ))}
        </select>
        <div className="settings-help">
          {selectedDictationModel.note} {uiText("Download size:", "下载大小")} {selectedDictationModel.size}.
        </div>
      </div>
      <div className="settings-field">
        <label className="settings-field-label" htmlFor="dictation-language">
          {uiText("Preferred dictation language", "首选语音语言")}
        </label>
        <select
          id="dictation-language"
          className="settings-select"
          value={appSettings.dictationPreferredLanguage ?? ""}
          onChange={(event) =>
            void onUpdateAppSettings({
              ...appSettings,
              dictationPreferredLanguage: event.target.value || null,
            })
          }
        >
          <option value="">{uiText("Auto-detect only", "自动检测")}</option>
          <option value="en">{uiText("English", "英语")}</option>
          <option value="es">{uiText("Spanish", "西班牙语")}</option>
          <option value="fr">{uiText("French", "法语")}</option>
          <option value="de">{uiText("German", "德语")}</option>
          <option value="it">{uiText("Italian", "意大利语")}</option>
          <option value="pt">{uiText("Portuguese", "葡萄牙语")}</option>
          <option value="nl">{uiText("Dutch", "荷兰语")}</option>
          <option value="sv">{uiText("Swedish", "瑞典语")}</option>
          <option value="no">{uiText("Norwegian", "挪威语")}</option>
          <option value="da">{uiText("Danish", "丹麦语")}</option>
          <option value="fi">{uiText("Finnish", "芬兰语")}</option>
          <option value="pl">{uiText("Polish", "波兰语")}</option>
          <option value="tr">{uiText("Turkish", "土耳其语")}</option>
          <option value="ru">{uiText("Russian", "俄语")}</option>
          <option value="uk">{uiText("Ukrainian", "乌克兰语")}</option>
          <option value="ja">{uiText("Japanese", "日语")}</option>
          <option value="ko">{uiText("Korean", "韩语")}</option>
          <option value="zh">{uiText("Chinese", "中文")}</option>
        </select>
        <div className="settings-help">
          {uiText("Auto-detect stays on; this nudges the decoder toward your preference.", "仍会自动检测，并优先考虑所选语言。")}
        </div>
      </div>
      <div className="settings-field">
        <label className="settings-field-label" htmlFor="dictation-hold-key">
          {uiText("Hold-to-dictate key", "按住说话的按键")}
        </label>
        <select
          id="dictation-hold-key"
          className="settings-select"
          value={appSettings.dictationHoldKey ?? ""}
          onChange={(event) =>
            void onUpdateAppSettings({
              ...appSettings,
              dictationHoldKey: event.target.value,
            })
          }
        >
          <option value="">{uiText("Off", "关闭")}</option>
          <option value="alt">{optionKeyLabel}</option>
          <option value="shift">Shift</option>
          <option value="control">Control</option>
          <option value="meta">{metaKeyLabel}</option>
        </select>
        <div className="settings-help">
          {uiText("Hold the key to start dictation, release to stop and process.", "按住开始说话，松开后停止并转写。")}
        </div>
      </div>
      {dictationModelStatus && (
        <div className="settings-field">
          <div className="settings-field-label">{uiText("Model status (", "模型状态（")}{selectedDictationModel.label})</div>
          <div className="settings-help">
            {dictationModelStatus.state === "ready" && "Ready for dictation."}
            {dictationModelStatus.state === "missing" && "Model not downloaded yet."}
            {dictationModelStatus.state === "downloading" && "Downloading model..."}
            {dictationModelStatus.state === "error" &&
              (dictationModelStatus.error ?? "Download error.")}
          </div>
          {dictationProgress && (
            <div className="settings-download-progress">
              <div className="settings-download-bar">
                <div
                  className="settings-download-fill"
                  style={{
                    width: dictationProgress.totalBytes
                      ? `${Math.min(
                          100,
                          (dictationProgress.downloadedBytes / dictationProgress.totalBytes) * 100,
                        )}%`
                      : "0%",
                  }}
                />
              </div>
              <div className="settings-download-meta">
                {formatDownloadSize(dictationProgress.downloadedBytes)}
              </div>
            </div>
          )}
          <div className="settings-field-actions">
            {dictationModelStatus.state === "missing" && (
              <button
                type="button"
                className="primary"
                onClick={onDownloadDictationModel}
                disabled={!onDownloadDictationModel}
              >
                {uiText("Download model", "下载模型")}
              </button>
            )}
            {dictationModelStatus.state === "downloading" && (
              <button
                type="button"
                className="ghost settings-button-compact"
                onClick={onCancelDictationDownload}
                disabled={!onCancelDictationDownload}
              >
                {uiText("Cancel download", "取消下载")}
              </button>
            )}
            {dictationReady && (
              <button
                type="button"
                className="ghost settings-button-compact"
                onClick={onRemoveDictationModel}
                disabled={!onRemoveDictationModel}
              >
                {uiText("Remove model", "移除模型")}
              </button>
            )}
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
