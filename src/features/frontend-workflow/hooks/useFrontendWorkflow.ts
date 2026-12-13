import { useCallback, useEffect, useRef, useState } from "react";
import { frontendWorkflowRequest } from "@services/tauri";
import type {
  WorkflowAgent,
  WorkflowHistoryEntry,
  WorkflowMutation,
  WorkflowRun,
  WorkflowSession,
  WorkflowState,
} from "@/features/frontend-workflow/types";

type VisibleScope = {
  workspaceId: string;
  snapshot: WorkflowState | null;
  writing: boolean;
  generation: number;
};

export function workflowError(error: unknown) {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "暂时无法完成操作。";
}

export function useFrontendWorkflow(workspaceId: string, visible: boolean) {
  const scopeRef = useRef<VisibleScope | null>(null);
  const [snapshot, setSnapshot] = useState<WorkflowState | null>(null);
  const [synced, setSynced] = useState(false);
  const [busy, setBusy] = useState<WorkflowMutation["operation"] | null>(null);
  const [pollError, setPollError] = useState("");
  const [commandError, setCommandError] = useState("");

  useEffect(() => {
    if (!visible) return;
    const scope: VisibleScope = { workspaceId, snapshot: null, writing: false, generation: 0 };
    scopeRef.current = scope;
    setSynced(false);
    setBusy(null);
    setPollError("");
    setCommandError("");
    let timer: ReturnType<typeof setTimeout>;
    const isCurrent = () => scopeRef.current === scope;

    async function poll() {
      if (!isCurrent()) return;
      const generation = scope.generation;
      try {
        if (!scope.writing) {
          const next = await frontendWorkflowRequest(workspaceId, { operation: "state" });
          if (isCurrent() && generation === scope.generation) {
            scope.snapshot = next;
            setSnapshot(next);
            setSynced(true);
            setPollError("");
          }
        }
      } catch (error) {
        if (isCurrent() && generation === scope.generation) setPollError(workflowError(error));
      } finally {
        if (isCurrent()) {
          const run = scope.snapshot?.run;
          const changes = run?.changes ?? [];
          const active = run?.status === "running" || changes[changes.length - 1]?.status === "analyzing"
            || run?.agents.some((agent) => agent.status === "running");
          timer = setTimeout(poll, active ? 650 : 1500);
        }
      }
    }

    void poll();
    return () => {
      scopeRef.current = null;
      clearTimeout(timer);
    };
  }, [visible, workspaceId]);

  const submit = useCallback(async (request: WorkflowMutation) => {
    const scope = scopeRef.current;
    if (!scope || scope.writing || !scope.snapshot) return false;
    scope.writing = true;
    scope.generation += 1;
    setBusy(request.operation);
    setCommandError("");
    try {
      const next = await frontendWorkflowRequest(scope.workspaceId, request);
      if (scopeRef.current !== scope) return false;
      scope.snapshot = next;
      setSnapshot(next);
      setPollError("");
      return true;
    } catch (error) {
      if (scopeRef.current === scope) setCommandError(workflowError(error));
      return false;
    } finally {
      scope.writing = false;
      if (scopeRef.current === scope) setBusy(null);
    }
  }, []);

  return { snapshot, synced: synced && !pollError, busy, error: commandError || pollError, submit };
}

type ArchiveResult<T> = { key: string; data: T | null; error: string };

export function useWorkflowArchive(workspaceId: string, visible: boolean, archiveId: string | null, activeRun: WorkflowRun | null) {
  const [history, setHistory] = useState<ArchiveResult<WorkflowHistoryEntry[]> | null>(null);
  const [archive, setArchive] = useState<ArchiveResult<WorkflowRun> | null>(null);
  const historyKey = JSON.stringify([workspaceId, activeRun?.id, activeRun?.status, activeRun?.revision]);
  const archiveKey = archiveId && JSON.stringify([workspaceId, archiveId]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    frontendWorkflowRequest(workspaceId, { operation: "history" }).then(
      ({ runs }) => { if (!cancelled) setHistory({ key: historyKey, data: runs, error: "" }); },
      (error) => { if (!cancelled) setHistory({ key: historyKey, data: null, error: workflowError(error) }); },
    );
    return () => { cancelled = true; };
  }, [visible, workspaceId, historyKey]);

  useEffect(() => {
    if (!visible || !archiveId || !archiveKey) return;
    let cancelled = false;
    frontendWorkflowRequest(workspaceId, { operation: "run", runId: archiveId }).then(
      ({ run }) => { if (!cancelled) setArchive({ key: archiveKey, data: run, error: "" }); },
      (error) => { if (!cancelled) setArchive({ key: archiveKey, data: null, error: workflowError(error) }); },
    );
    return () => { cancelled = true; };
  }, [visible, workspaceId, archiveId, archiveKey]);

  return {
    history: history?.key === historyKey ? history : null,
    archive: archive?.key === archiveKey ? archive : null,
  };
}

type SessionResult = { key: string; data: WorkflowSession | null; error: string };

export function useFrontendWorkflowSession(
  workspaceId: string,
  visible: boolean,
  run: WorkflowRun | null,
  agent: WorkflowAgent | undefined,
) {
  const [result, setResult] = useState<SessionResult | null>(null);
  const runId = run?.id;
  const agentId = agent?.id;
  const revision = agent?.sessionRevision;
  const key = visible && runId && agentId ? JSON.stringify([workspaceId, runId, agentId]) : null;

  useEffect(() => {
    if (!key || !runId || !agentId) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { session } = await frontendWorkflowRequest(workspaceId, {
          operation: "session",
          runId,
          agentId,
        });
        if (!cancelled) setResult({ key, data: session, error: "" });
      } catch (error) {
        if (!cancelled) {
          setResult((previous) => ({
            key,
            data: previous?.key === key ? previous.data : null,
            error: workflowError(error),
          }));
        }
      }
    }, 140);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, workspaceId, runId, agentId, revision]);

  return result?.key === key ? result : null;
}
