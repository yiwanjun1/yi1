// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkflowAgent, WorkflowRun, WorkflowSession } from "../types";
import { FrontendWorkflowLauncher } from "./FrontendWorkflow";

const request = vi.hoisted(() => vi.fn());
vi.mock("@services/tauri", () => ({
  frontendWorkflowRequest: request,
  exportMarkdownFile: vi.fn(),
}));

afterEach(() => {
  cleanup();
  request.mockReset();
});

describe("FrontendWorkflowLauncher design skill option", () => {
  it("starts without the design skill by default", async () => {
    const ready = { connection: { status: "ready", message: "已连接" }, run: null };
    request.mockImplementation((_workspaceId, { operation }) => Promise.resolve(
      operation === "history" ? { runs: [] } : ready,
    ));
    render(<FrontendWorkflowLauncher workspaceId="demo2" workspaceName="demo2" />);
    fireEvent.click(screen.getByRole("button", { name: "前端流程" }));
    await screen.findByText("Codex 已连接");

    const option = screen.getByRole<HTMLInputElement>("checkbox", { name: "使用 UI/UX Pro Max" });
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "前端需求" });
    expect(option.checked).toBe(false);
    fireEvent.change(input, { target: { value: "制作管理后台" } });
    fireEvent.click(screen.getByRole("button", { name: "启动前端流程" }));

    await waitFor(() => expect(input.value).toBe(""));
    expect(request).toHaveBeenCalledWith("demo2", { operation: "start", brief: "制作管理后台" });
  });

  it("sends an explicit opt-in, keeps it on error, and clears it on success", async () => {
    const ready = { connection: { status: "ready", message: "已连接" }, run: null };
    const start = vi.fn().mockRejectedValueOnce(new Error("UI/UX Pro Max 不可用")).mockResolvedValue(ready);
    request.mockImplementation((_workspaceId, input) => {
      if (input.operation === "history") return Promise.resolve({ runs: [] });
      if (input.operation === "start") return start(input);
      return Promise.resolve(ready);
    });
    render(<FrontendWorkflowLauncher workspaceId="demo2" workspaceName="demo2" />);
    fireEvent.click(screen.getByRole("button", { name: "前端流程" }));
    await screen.findByText("Codex 已连接");

    const option = screen.getByRole<HTMLInputElement>("checkbox", { name: "使用 UI/UX Pro Max" });
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "前端需求" });
    fireEvent.click(option);
    fireEvent.change(input, { target: { value: "制作管理后台" } });
    fireEvent.click(screen.getByRole("button", { name: "启动前端流程" }));
    expect((await screen.findByRole("alert")).textContent).toBe("UI/UX Pro Max 不可用");
    expect(option.checked).toBe(true);
    expect(input.value).toBe("制作管理后台");

    fireEvent.click(screen.getByRole("button", { name: "启动前端流程" }));
    await waitFor(() => expect(option.checked).toBe(false));
    expect(input.value).toBe("");
    expect(start.mock.calls).toEqual([
      [{ operation: "start", brief: "制作管理后台", useUiUxProMax: true }],
      [{ operation: "start", brief: "制作管理后台", useUiUxProMax: true }],
    ]);
  });
});

function reviewFixture(version: number) {
  const design: WorkflowAgent = {
    id: "design",
    name: "设计 Agent",
    stage: "设计图",
    status: "completed",
    step: "已生成设计图",
    output: "设计说明",
    artifact: "/design",
    preview: { version, url: "/preview" },
    version,
    canAdjust: false,
    attempt: 1,
    sessionRevision: version,
    plan: [],
    planExplanation: "",
    startedAt: null,
    completedAt: null,
    activeTools: [],
    usage: null,
  };
  const run: WorkflowRun = {
    id: "run-1",
    workflowVersion: 2,
    revision: version,
    phase: "design",
    status: "awaiting_approval",
    brief: "回声贪吃蛇",
    agents: [design],
    activity: [],
    gate: { id: "design", token: "design-checkpoint", title: "确认设计图", description: "先查看设计图。" },
    handoff: null,
    error: null,
  };
  const session: WorkflowSession = {
    messages: [],
    versions: Array.from({ length: version }, (_, index) => ({
      version: index + 1,
      at: null,
      approvedAt: index === 0 ? "2026-12-05T02:00:00Z" : null,
      text: "设计说明",
      artifact: "/design",
      preview: { version: index + 1, url: "/preview" },
    })),
  };

  request.mockImplementation((_workspaceId, { operation }) => {
    if (operation === "state") {
      return Promise.resolve({ connection: { status: "ready", message: "已连接" }, run });
    }
    if (operation === "history") return Promise.resolve({ runs: [] });
    if (operation === "session") return Promise.resolve({ session });
    return Promise.resolve({ opened: true });
  });
  render(<FrontendWorkflowLauncher workspaceId="demo2" workspaceName="demo2" />);
  fireEvent.click(screen.getByRole("button", { name: "前端流程" }));
}

describe("FrontendWorkflowLauncher review controls", () => {
  it("defaults to the last approved earlier version and can export a selected historical version alone", async () => {
    reviewFixture(3);

    expect(await screen.findByRole("button", { name: "新旧版本对比" })).toBeTruthy();
    const baseline = await screen.findByRole<HTMLSelectElement>("combobox", { name: "与第 3 版对比" });
    expect(baseline.value).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "在浏览器并排对比" }));
    expect(request).toHaveBeenCalledWith("demo2", {
      operation: "openComparison", runId: "run-1", stage: "design", beforeVersion: 1, afterVersion: 3,
    });
    fireEvent.change(baseline, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "在浏览器并排对比" }));
    expect(request).toHaveBeenCalledWith("demo2", {
      operation: "openComparison", runId: "run-1", stage: "design", beforeVersion: 2, afterVersion: 3,
    });

    fireEvent.change(screen.getByRole("combobox", { name: "产物版本" }), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "导出此版评审包" }));
    expect(request).toHaveBeenCalledWith("demo2", {
      operation: "exportReviewPackage", runId: "run-1", stage: "design", version: 1,
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "导出此版评审包" })).toBeTruthy());
    expect(request).not.toHaveBeenCalledWith("demo2", expect.objectContaining({ operation: "approve" }));
  });

  it("exports the current review package at the first review without requiring a comparison or approval", async () => {
    reviewFixture(1);
    fireEvent.click(await screen.findByRole("button", { name: "导出老板评审包" }));
    expect(request).toHaveBeenCalledWith("demo2", { operation: "exportReviewPackage", runId: "run-1" });
    expect(await screen.findByText("有新版本后，可以在这里与旧版并排对比。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "在浏览器并排对比" })).toBeNull();
    expect(screen.getByRole("button", { name: "确认设计图" })).toBeTruthy();
    expect(request).not.toHaveBeenCalledWith("demo2", expect.objectContaining({ operation: "approve" }));
  });
});
