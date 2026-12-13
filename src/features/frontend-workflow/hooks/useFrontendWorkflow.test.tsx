// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowMutation, WorkflowRun, WorkflowState } from "../types";
import { useFrontendWorkflow } from "./useFrontendWorkflow";

const request = vi.hoisted(() => vi.fn());
vi.mock("@services/tauri", () => ({ frontendWorkflowRequest: request }));

const workspaceId = "workspace-2";
const layoutRun: WorkflowRun = {
  id: "run-1",
  brief: "设计任务",
  status: "awaiting_approval",
  phase: "draft",
  agents: [],
  activity: [],
  gate: { id: "layout", token: "layout-token-1", title: "布局确认", description: "查看草稿" },
  handoff: null,
  error: null,
};
const awaitingApproval: WorkflowState = {
  connection: { status: "ready", message: "已连接" },
  run: layoutRun,
};
const approved: WorkflowState = {
  ...awaitingApproval,
  run: { ...layoutRun, status: "running", phase: "review", gate: null },
};
const approval: WorkflowMutation = { operation: "approve", runId: "run-1", token: "layout-token-1" };

function pendingState() {
  let resolve!: (state: WorkflowState) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<WorkflowState>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function startDelayedPoll() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(request).toHaveBeenNthCalledWith(2, workspaceId, { operation: "state" });
}

describe("useFrontendWorkflow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    request.mockReset();
  });

  it("keeps the acknowledged gate state when an obsolete poll finishes", async () => {
    const stale = pendingState();
    const mutation = pendingState();
    request.mockResolvedValueOnce(awaitingApproval)
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(mutation.promise);
    const { result } = renderHook(() => useFrontendWorkflow(workspaceId, true));
    await startDelayedPoll();
    expect(result.current.snapshot).toBe(awaitingApproval);

    let submission!: Promise<boolean>;
    act(() => { submission = result.current.submit(approval); });
    expect(request).toHaveBeenNthCalledWith(3, workspaceId, {
      operation: "approve", runId: "run-1", token: "layout-token-1",
    });
    expect(result.current.snapshot?.run?.gate).toEqual(layoutRun.gate);
    await act(async () => {
      mutation.resolve(approved);
      expect(await submission).toBe(true);
    });
    await act(async () => {
      stale.resolve(awaitingApproval);
      await stale.promise;
    });

    expect(result.current.snapshot).toBe(approved);
    expect(result.current.synced).toBe(true);
  });

  it("ignores pending responses and stops polling after the window closes", async () => {
    const delayedPoll = pendingState();
    const delayedMutation = pendingState();
    request.mockResolvedValueOnce(awaitingApproval)
      .mockReturnValueOnce(delayedPoll.promise)
      .mockReturnValueOnce(delayedMutation.promise);
    const { result, rerender } = renderHook(({ visible }) => useFrontendWorkflow(workspaceId, visible), {
      initialProps: { visible: true },
    });
    await startDelayedPoll();
    let submission!: Promise<boolean>;
    act(() => { submission = result.current.submit(approval); });
    rerender({ visible: false });
    const closedSnapshot = result.current.snapshot;

    await act(async () => {
      delayedPoll.resolve(approved);
      delayedMutation.resolve(approved);
      expect(await submission).toBe(false);
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(result.current.snapshot).toBe(closedSnapshot);
    expect(request).toHaveBeenCalledTimes(3);
    expect(await result.current.submit(approval)).toBe(false);
  });

  it("does not advance a gate when the backend rejects approval", async () => {
    const mutation = pendingState();
    request.mockResolvedValueOnce(awaitingApproval).mockReturnValueOnce(mutation.promise);
    const { result } = renderHook(() => useFrontendWorkflow(workspaceId, true));
    await act(async () => { await Promise.resolve(); });

    let submission!: Promise<boolean>;
    act(() => { submission = result.current.submit(approval); });
    expect(result.current.busy).toBe("approve");
    expect(result.current.snapshot).toBe(awaitingApproval);
    await act(async () => {
      mutation.reject(new Error("确认已过期"));
      expect(await submission).toBe(false);
    });

    expect(request).toHaveBeenLastCalledWith(workspaceId, approval);
    expect(result.current.snapshot?.run?.gate).toEqual(layoutRun.gate);
    expect(result.current.error).toBe("确认已过期");
    expect(result.current.busy).toBeNull();
  });
});
