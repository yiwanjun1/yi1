// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkflowChange, WorkflowRun } from "@/features/frontend-workflow/types";
import { WorkflowChanges } from "./WorkflowChanges";

const { invokeWorkflow } = vi.hoisted(() => ({ invokeWorkflow: vi.fn() }));
vi.mock("@/services/tauri", () => ({ frontendWorkflowRequest: invokeWorkflow }));

const change: WorkflowChange = {
  id: "change-1",
  feedback: "改成只让选中的人参与分账。",
  status: "awaiting_decision",
  createdAt: "2026-12-06T08:00:00Z",
  decidedAt: null,
  revision: null,
  restartStage: null,
  restartOptions: ["plan", "design", "preview"],
  analysis: {
    rules: [{ oldRule: "全部人员参与", newRule: "选中的人员参与" }],
    pages: ["账单成员选择"],
    interfaces: ["分账请求包含成员编号"],
    recommendedStage: "design",
    reason: "人员选择影响设计流程。",
  },
  error: null,
};

const run: WorkflowRun = {
  id: "run-1",
  phase: "preview",
  workflowVersion: 2,
  revision: 1,
  brief: "平分账单",
  status: "awaiting_change",
  agents: [],
  activity: [],
  gate: null,
  changes: [change],
  handoff: null,
  error: null,
};

describe("WorkflowChanges", () => {
  afterEach(cleanup);

  it("shows the analysis and submits only the restart stage explicitly confirmed by the user", () => {
    const submit = vi.fn().mockResolvedValue(true);
    render(<WorkflowChanges workspaceId="workspace-1" run={run} busy={null} canSubmit historyView={false} submit={submit} />);

    expect(screen.getByText("全部人员参与")).toBeTruthy();
    expect(screen.getByText("选中的人员参与")).toBeTruthy();
    expect(screen.getByText("账单成员选择")).toBeTruthy();
    expect(screen.getByText("分账请求包含成员编号")).toBeTruthy();

    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "从哪一步继续" });
    expect(select.value).toBe("design");
    expect([...select.options].map(({ value }) => value)).toEqual(["plan", "design", "preview"]);
    fireEvent.change(select, { target: { value: "plan" } });
    expect(submit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "确认变更并继续" }));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith({
      operation: "decideChange",
      runId: "run-1",
      changeId: "change-1",
      restartStage: "plan",
    });
  });

  it("keeps a pending analysis blocked and does not show controls on archived changes", () => {
    const submit = vi.fn();
    const analyzing = { ...run, changes: [{ ...change, status: "analyzing" as const, analysis: null }] };
    const { rerender } = render(
      <WorkflowChanges workspaceId="workspace-1" run={analyzing} busy={null} canSubmit historyView={false} submit={submit} />,
    );
    expect(screen.getByRole("status").textContent).toContain("流程已暂停");
    expect(screen.queryByRole("button", { name: "确认变更并继续" })).toBeNull();

    rerender(<WorkflowChanges workspaceId="workspace-1" run={run} busy={null} canSubmit={false} historyView submit={submit} />);
    expect(screen.getByText("变更记录（1）")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认变更并继续" })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("prepares one mobile button scope and leaves generation for a separate explicit approval", async () => {
    invokeWorkflow.mockImplementationOnce(async () => ({
      baseVersion: 1, maxWidth: 720, targets: [{ id: "rewind", label: "回溯" }, { id: "pause", label: "暂停" }],
    }));
    const submit = vi.fn().mockResolvedValue(true);
    const pending = { ...run, changes: [{ ...change, localEditAvailable: true }] };
    const props = { workspaceId: "workspace-1", busy: null, canSubmit: true, historyView: false, submit };
    const { rerender } = render(<WorkflowChanges {...props} run={pending} />);

    fireEvent.click(screen.getByRole("button", { name: "局部修改" }));
    const targets = await screen.findByRole("combobox", { name: "要突出显示的按钮" });
    expect(invokeWorkflow).toHaveBeenCalledWith("workspace-1", {
      operation: "localEditOptions", runId: "run-1", changeId: "change-1",
    });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(targets, { target: { value: "rewind" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "准备局部修改" }));
    });
    expect(submit).toHaveBeenLastCalledWith({
      operation: "prepareLocalEdit", runId: "run-1", changeId: "change-1", targetId: "rewind",
    });

    rerender(<WorkflowChanges {...props} run={{ ...pending, changes: [{
      ...pending.changes[0],
      localEdit: {
        id: "scope-1", baseVersion: 1, targetId: "rewind", targetLabel: "回溯",
        maxWidth: 720, status: "awaiting_confirmation",
      },
    }] }} />);
    expect(screen.getByText("桌面布局、玩法和按钮禁用状态")).toBeTruthy();
    expect(screen.getByText("手机端（宽度不超过 720 px）的「回溯」按钮")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认变更并继续" })).toBeNull();
    expect(submit).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "确认局部范围并生成新版" }));
    expect(submit).toHaveBeenLastCalledWith({
      operation: "approveLocalEdit", runId: "run-1", changeId: "change-1", scopeId: "scope-1",
    });
  });
});
