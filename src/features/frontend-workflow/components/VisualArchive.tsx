import { type FormEvent, useEffect, useState } from "react";
import { frontendWorkflowRequest } from "@services/tauri";
import type { WorkflowPreviewStage, WorkflowVisualArchiveEntry } from "@/features/frontend-workflow/types";
import { workflowError } from "@/features/frontend-workflow/hooks/useFrontendWorkflow";

type ArchiveFormProps = {
  workspaceId: string;
  runId: string;
  stage: WorkflowPreviewStage;
  version: number;
  onSaved: () => void;
};

const archiveStageLabels = { design: "设计图", preview: "网页预览" };

export function ArchiveVisualVersion({ workspaceId, runId, stage, version, onSaved }: ArchiveFormProps) {
  const versionLabel = `${archiveStageLabels[stage]}第 ${version} 版`;
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [entry, setEntry] = useState<WorkflowVisualArchiveEntry>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setError("");
    frontendWorkflowRequest(workspaceId, { operation: "visualArchive" }).then(
      ({ entries }) => {
        if (!current) return;
        const existing = entries.find((item) => item.runId === runId && item.stage === stage && item.version === version);
        setEntry(existing);
        setTitle(existing?.title ?? "");
        setNote(existing?.note ?? "");
      },
      (failure) => { if (current) setError(workflowError(failure)); },
    ).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, runId, stage, version, workspaceId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await frontendWorkflowRequest(workspaceId, {
        operation: "archiveVisualVersion", runId, stage, version, title: title.trim(), note: note.trim(),
      });
      setEntry(saved.entry);
      onSaved();
    } catch (failure) {
      setError(workflowError(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="native-workflow-visual-archive" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{entry ? `已归档 · ${entry.title}` : `归档${versionLabel}`}</summary>
      <form onSubmit={(event) => void save(event)}>
        <label>
          档案名称
          <input value={title} onChange={(event) => setTitle(event.target.value)} disabled={loading || saving}
            placeholder={versionLabel} maxLength={100} />
        </label>
        <label>
          备注（可选）
          <textarea className="ds-modal-textarea" rows={2} value={note} maxLength={500} disabled={loading || saving}
            onChange={(event) => setNote(event.target.value)} placeholder="例如：老板评审时看的初版。" />
        </label>
        <div>
          <button type="submit" className="secondary" disabled={loading || saving}>
            {loading ? "正在读取档案…" : saving ? "正在归档…" : "保存到版本档案"}
          </button>
        </div>
        {entry && <p className="native-workflow-muted" role="status">可从「版本档案」再次打开这一版。</p>}
        {error && <p className="native-workflow-error" role="alert">{error}</p>}
      </form>
    </details>
  );
}

export function VisualArchivePanel({ workspaceId, active, refresh }: {
  workspaceId: string;
  active: boolean;
  refresh: number;
}) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<WorkflowVisualArchiveEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [openError, setOpenError] = useState("");
  const [openingKey, setOpeningKey] = useState("");

  useEffect(() => {
    if (!active || !open) return;
    let current = true;
    setLoadError("");
    setLoading(true);
    frontendWorkflowRequest(workspaceId, { operation: "visualArchive" }).then(
      ({ entries: items }) => { if (current) setEntries(items); },
      (failure) => { if (current) setLoadError(workflowError(failure)); },
    ).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [active, open, refresh, workspaceId]);

  async function openArtifact(entry: WorkflowVisualArchiveEntry) {
    setOpenError("");
    setOpeningKey(`${entry.runId}:${entry.stage}:${entry.version}`);
    try {
      await frontendWorkflowRequest(workspaceId, {
        operation: "openPreview", runId: entry.runId, stage: entry.stage, version: entry.version,
      });
    } catch (failure) {
      setOpenError(workflowError(failure));
    } finally {
      setOpeningKey("");
    }
  }

  return (
    <details className="native-workflow-visual-archive" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>版本档案{entries.length ? `（${entries.length}）` : ""}</summary>
      {open && (
        <>
          {(loading || !active) && <p className="native-workflow-muted" role="status">正在读取版本档案…</p>}
          {loadError && <p className="native-workflow-error" role="alert">{loadError}</p>}
          {openError && <p className="native-workflow-error" role="alert">{openError}</p>}
          {!loading && active && !loadError && !entries.length && (
            <p className="native-workflow-muted">在设计图或网页预览的「产物」里选中一版，即可归档到这里。</p>
          )}
          {entries.length > 0 && (
            <ul>
              {entries.map((entry) => {
                const key = `${entry.runId}:${entry.stage}:${entry.version}`;
                return (
                  <li key={key}>
                    <div>
                      <strong>{entry.title}</strong>
                      <p className="native-workflow-muted">
                        {[entry.revision != null && `需求第 ${entry.revision} 版`,
                          `${archiveStageLabels[entry.stage]}第 ${entry.version} 版`,
                          new Date(entry.archivedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })]
                          .filter(Boolean).join(" · ")}
                      </p>
                      {entry.note && <p className="native-workflow-plain">{entry.note}</p>}
                    </div>
                    <button type="button" className="secondary" disabled={Boolean(openingKey)}
                      aria-label={`打开档案 ${entry.title}`} onClick={() => void openArtifact(entry)}>
                      {openingKey === key ? "正在打开…" : `打开${archiveStageLabels[entry.stage]}`}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </details>
  );
}
