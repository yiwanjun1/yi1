import { renderMarkdown } from "/markdown.js";

const byId = (id) => document.getElementById(id);

const workflowStages = [
  { id: "plan", name: "策划 Agent", stage: "项目策划", icon: "flow" },
  { id: "design", name: "设计 Agent", stage: "设计图与评审", icon: "grid" },
  { id: "preview", name: "原型 Agent", stage: "网页交互预览", icon: "flow" },
  { id: "implementation", name: "前端 Agent", stage: "正式前端实现", icon: "grid" },
  { id: "handoff", name: "交接 Agent", stage: "接口联调交接", icon: "check" },
];
const legacyStages = [
  { id: "layout", name: "布局 Agent", stage: "布局草稿", icon: "grid" },
  { id: "interaction", name: "交互 Agent", stage: "交互与数据", icon: "flow" },
  { id: "review", name: "走查 Agent", stage: "设计走查", icon: "check" },
];
const agentTypes = [...workflowStages, ...legacyStages];
const phaseOrder = ["draft", "review", "handoff"];
const agentStatuses = {
  pending: ["待开始", "pending"],
  running: ["进行中", "active"],
  completed: ["已完成", "done"],
  failed: ["失败", "error"],
};
const runStatuses = {
  running: ["运行中", "active"],
  awaiting_approval: ["等待确认", "warning"],
  awaiting_change: ["需求变更待确认", "warning"],
  completed: ["已完成", "done"],
  failed: ["失败", "error"],
  interrupted: ["已中断", "warning"],
};
const terminalStatuses = new Set(["completed", "failed", "interrupted"]);
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const eventTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const numbers = new Intl.NumberFormat("zh-CN");
const percentages = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const planStatuses = {
  pending: ["待开始", "pending"],
  inProgress: ["进行中", "active"],
  completed: ["完成", "done"],
};
const eventKinds = {
  run: ["流程", "pending"],
  agent: ["Agent", "active"],
  tool: ["工具", "pending"],
  adjust: ["调整", "active"],
  approval: ["确认", "warning"],
  artifact: ["产物", "done"],
  error: ["异常", "error"],
};
const briefTemplate = [
  "页面与目标：",
  "需要实现的操作：",
  "布局要求（桌面 / 手机）：",
  "需考虑的状态（加载、空结果、错误）：",
  "已有约束或参考：",
].join("\n");
const sessionTabs = ["conversation", "plan", "artifacts"];
const messageLabels = { progress: "Agent 消息", final: "本轮产出", instruction: "调整要求" };

let state = { connection: { status: "connecting", message: "" }, run: null };
let streamStatus = "connecting";
let snapshotCount = 0;
let runId = null;
let pendingRender = false;
let starting = false;
let approving = false;
let submittedGate = null;
let historyRun = null;
let historySelection = 0;
let historyRefreshKey = "";
let historyLoading = false;
let historyListKey = "";
let activityKey = "";
let nextAction = null;
let agentSession = null;
const agents = new Map();
const transcriptCache = new WeakMap();

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function setMessage(element, message = "", tone = "error") {
  setText(element, message);
  element.hidden = !message;
  element.dataset.tone = tone;
}

function setArtifact(link, url) {
  const available = typeof url === "string"
    && (/^\/api\/(?:runs\/[a-f0-9-]+\/)?artifacts\/[a-z]+$/i.test(url)
      || /^\/api\/runs\/[a-f0-9-]+\/agents\/[a-z]+\/versions\/[1-9]\d*$/i.test(url));
  link.hidden = !available;
  if (available) {
    if (link.getAttribute("href") !== url) link.setAttribute("href", url);
  } else {
    link.removeAttribute("href");
  }
}

function setPreview(link, url) {
  link.hidden = !(typeof url === "string" && /^\/api\/runs\/[a-f0-9-]{36}\/previews\/(design|preview)\/[1-9]\d*$/i.test(url));
  if (link.hidden) link.removeAttribute("href");
  else link.href = `${url}?open=1`;
}

function setTranscript(element, value, streaming = false) {
  const cached = transcriptCache.get(element);
  if (cached?.value === value && cached.streaming === streaming) return;
  const atBottom = element.scrollHeight - element.clientHeight - element.scrollTop < 24;
  element.classList.toggle("streaming", streaming);
  if (streaming || !value) {
    element.textContent = value;
  } else {
    renderMarkdown(element, value);
  }
  if (streaming && atBottom) element.scrollTop = element.scrollHeight;
  if (!streaming) element.scrollTop = 0;
  transcriptCache.set(element, { value, streaming });
}

function viewedRun() {
  return historyRun ?? state.run;
}

function validDate(value) {
  if (!value) return null;
  const timestamp = typeof value === "number" && value < 1e12 ? value * 1000 : value;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function contentElement(tag, value, className = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  return element;
}

function buildAgent(type) {
  const element = byId("agent-template").content.firstElementChild.cloneNode(true);
  const find = (selector) => element.querySelector(selector);
  const agent = {
    type, element,
    name: find(".agent-name"),
    stage: find(".agent-stage"),
    status: find(".agent-status"),
    statusText: find(".agent-status-text"),
    step: find(".agent-step"),
    metrics: find(".agent-metrics"),
    tools: find(".agent-tools"),
    plan: find(".agent-plan"),
    planList: find(".agent-plan ol"),
    actions: find(".agent-actions"),
    detailsButton: find(".open-session"),
    adjust: find(".adjust"),
    artifact: find(".artifact"),
    form: find(".adjust-form"),
    input: find("textarea"),
    submit: find('button[type="submit"]'),
    message: find(".adjust-message"),
    output: find(".agent-output"),
    outputLabel: find(".output-label"),
    outputStatus: find(".output-status"),
    transcript: find(".transcript"),
    editing: false,
    sending: false,
    planKey: "",
  };
  element.dataset.agent = type.id;
  find(".agent-symbol").dataset.icon = type.icon;
  agent.input.id = `instruction-${type.id}`;
  agent.form.id = `adjust-${type.id}`;
  find("label").htmlFor = agent.input.id;
  agent.adjust.setAttribute("aria-controls", agent.form.id);
  agent.detailsButton.addEventListener("click", () => openAgentSession(type.id));
  agent.adjust.addEventListener("click", () => toggleEditor(agent, !agent.editing));
  find(".cancel-adjust").addEventListener("click", () => toggleEditor(agent, false));
  agent.input.addEventListener("input", () => renderAgent(agent));
  agent.form.addEventListener("submit", (event) => sendAdjustment(event, agent));
  byId("agents").append(element);
  agents.set(type.id, agent);
}

function agentSnapshot(agent) {
  return viewedRun()?.agents.find((item) => item.id === agent.type.id) ?? agent.type;
}

function toggleEditor(agent, open) {
  if (historyRun) return;
  agent.editing = open;
  setMessage(agent.message);
  renderAgent(agent);
  if (!agent.form.hidden) {
    agent.input.focus();
  } else if (!agent.adjust.hidden) {
    agent.adjust.focus();
  }
}

function durationLabel(item) {
  const start = validDate(item.startedAt);
  const end = validDate(item.completedAt);
  if (!start || (!end && item.status !== "running")) return "";
  const elapsed = Math.max(0, Math.floor(((end?.getTime() ?? Date.now()) - start.getTime()) / 1000));
  const minutes = Math.floor(elapsed / 60);
  const seconds = elapsed % 60;
  return minutes ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`;
}

function renderMetrics(agent, item) {
  const details = [];
  const duration = durationLabel(item);
  if (duration) details.push(`用时 ${duration}`);
  if (item.attempt > 1) details.push(`第 ${item.attempt} 轮`);
  if (Number.isFinite(item.usage?.totalTokens)) {
    details.push(`${numbers.format(item.usage.totalTokens)} Token`);
  }
  const usage = [];
  if (Number.isFinite(item.usage?.inputTokens)) usage.push(`输入 ${numbers.format(item.usage.inputTokens)}`);
  if (Number.isFinite(item.usage?.outputTokens)) usage.push(`输出 ${numbers.format(item.usage.outputTokens)}`);
  agent.metrics.title = usage.join(" · ");
  setText(agent.metrics, details.join("  ·  "));
  agent.metrics.hidden = !details.length;
}

function renderPlan(agent, plan = []) {
  const key = JSON.stringify(plan);
  if (key === agent.planKey) return;
  agent.planKey = key;
  agent.plan.hidden = !plan.length;
  agent.planList.replaceChildren(...planRows(plan));
}

function planRows(plan) {
  return plan.map(({ step, status }) => {
    const [label, tone] = planStatuses[status] ?? planStatuses.pending;
    const point = document.createElement("li");
    const chip = contentElement("span", label, "plan-status");
    chip.dataset.tone = tone;
    point.append(contentElement("span", step), chip);
    return point;
  });
}

function renderAgent(agent) {
  const run = viewedRun();
  agent.element.hidden = run
    ? !run.agents.some(({ id }) => id === agent.type.id)
    : !workflowStages.includes(agent.type);
  if (agent.element.hidden) return;
  const item = agentSnapshot(agent);
  const [label, tone] = agentStatuses[item.status] ?? agentStatuses.pending;
  const canAdjust = !historyRun && item.canAdjust === true && state.connection.status === "ready";
  const output = item.output ?? "";

  agent.element.dataset.tone = tone;
  agent.status.dataset.tone = tone;
  setText(agent.name, item.name);
  setText(agent.stage, item.stage);
  setText(agent.statusText, label);
  setText(agent.step, (item.step && item.step !== item.stage) ? item.step : "");
  agent.step.hidden = !agent.step.textContent;
  renderMetrics(agent, item);
  setText(agent.tools, item.activeTools?.length ? `正在使用 ${item.activeTools.join("、")}` : "");
  agent.tools.hidden = !agent.tools.textContent;
  renderPlan(agent, item.plan);

  agent.adjust.hidden = !canAdjust;
  agent.adjust.disabled = agent.sending;
  agent.adjust.setAttribute("aria-expanded", String(canAdjust && agent.editing));
  setText(agent.adjust, item.status === "completed" ? "补充修改" : "调整任务");
  setArtifact(agent.artifact, item.artifact);
  agent.detailsButton.hidden = !viewedRun();
  agent.detailsButton.setAttribute("aria-label", `查看${item.name}详情`);
  agent.actions.hidden = agent.detailsButton.hidden && agent.adjust.hidden && agent.artifact.hidden;
  agent.form.hidden = !canAdjust || !agent.editing;
  agent.submit.disabled = agent.sending || !agent.input.value.trim();
  setText(agent.submit, agent.sending ? "正在发送…" : "发送调整");
  agent.message.hidden = Boolean(historyRun) || !agent.message.textContent;

  agent.output.hidden = !output;
  agent.outputStatus.hidden = item.status !== "running";
  setText(agent.outputLabel, item.status === "running" ? "查看实时输出" : "查看产出");
  setTranscript(agent.transcript, output, !historyRun && item.status === "running");
}

function canStartRun() {
  return !historyRun && state.connection.status === "ready"
    && (!state.run || terminalStatuses.has(state.run.status));
}

function renderBrief() {
  const run = viewedRun();
  const canEdit = !historyRun && (!run || terminalStatuses.has(run.status));
  setText(byId("brief-title"), historyRun ? "历史任务" : canEdit ? "新任务" : "当前任务");
  byId("run-form").hidden = !canEdit;
  byId("run-brief").hidden = !run;
  setText(byId("brief-text"), run?.brief ?? "");
  const brief = byId("brief").value.trim();
  byId("start").disabled = !canStartRun() || starting || !brief || brief === briefTemplate;
  byId("use-ui-ux-pro-max").disabled = starting;
  setText(byId("start"), starting ? "正在启动…" : "启动任务");

  const start = validDate(run?.createdAt);
  const end = validDate(run?.completedAt);
  const time = [
    start && `启动于 ${dateFormat.format(start)}`,
    end && `结束于 ${dateFormat.format(end)}`,
  ].filter(Boolean).join(" · ");
  byId("brief-template").disabled = byId("brief").value.length > 0;
  setText(byId("created-at"), time);
  byId("created-at").hidden = !time;
}

function renderConnection() {
  const { status, message } = state.connection;
  let label = "正在连接 Codex";
  let tone = "pending";
  let notice = "";
  if (status === "ready") {
    label = "Codex 已连接";
    tone = "done";
  } else if (status === "error") {
    label = "Codex 连接异常";
    tone = "error";
    notice = message;
  }
  if (streamStatus === "reconnecting" && status !== "error") {
    label = "正在重连";
    tone = "warning";
    notice = "实时更新暂时中断，正在重新连接。";
  }
  byId("connection").dataset.tone = tone;
  setText(byId("connection-label"), label);
  setMessage(byId("connection-message"), notice, tone);
}

function renderPhases() {
  const run = viewedRun();
  const modern = !run || run.workflowVersion === 2;
  const track = byId("workflow-phases");
  track.hidden = !modern;
  byId("legacy-phases").hidden = modern;
  if (modern) {
    track.replaceChildren(...workflowStages.map(({ id, stage }) => {
      const isActive = run?.phase === id && run.status !== "completed";
      const status = isActive ? runStatuses[run.status] : agentStatuses[run?.agents.find((agent) => agent.id === id)?.status];
      const [label, tone] = status ?? agentStatuses.pending;
      const item = document.createElement("li");
      item.dataset.tone = tone;
      if (isActive) item.setAttribute("aria-current", "step");
      const copy = contentElement("span", "", "phase-copy");
      copy.append(contentElement("strong", stage), contentElement("span", label, "phase-state"));
      item.append(contentElement("span", "", "phase-marker"), copy);
      return item;
    }));
    return;
  }
  const current = run?.gate?.id === "handoff" ? "handoff" : run?.phase;
  const currentIndex = phaseOrder.indexOf(current);
  for (const [index, phase] of phaseOrder.entries()) {
    const element = byId(`phase-${phase}`);
    let label = "待开始";
    let tone = "pending";
    if (run?.status === "completed" || index < currentIndex) {
      label = "已完成";
      tone = "done";
    } else if (index === currentIndex) {
      [label, tone] = runStatuses[run.status];
    }
    element.dataset.tone = tone;
    setText(element.querySelector(".phase-state"), label);
    if (index === currentIndex && run.status !== "completed") {
      element.setAttribute("aria-current", "step");
    } else {
      element.removeAttribute("aria-current");
    }
  }
}

function gateAgent() {
  const gate = historyRun ? null : state.run?.gate;
  if (!gate || state.run.workflowVersion === 2) return null;
  const agent = agents.get(gate.id === "layout" ? "layout" : "review");
  return agentSnapshot(agent).canAdjust ? agent : null;
}

function renderGate() {
  const gate = historyRun ? null : state.run?.gate;
  byId("gate").hidden = !gate;
  if (!gate) return;
  const modern = state.run.workflowVersion === 2;
  const layout = gate.id === "layout";
  const codexReady = state.connection.status === "ready";
  const canApprove = modern || layout ? codexReady : streamStatus === "live";
  setText(byId("gate-title"), gate.title);
  setText(byId("gate-description"), gate.description);
  setText(byId("approve"), approving ? "正在确认…" : modern ? gate.title : layout ? "确认布局草稿" : "确认交接");
  setPreview(byId("gate-preview"), modern ? state.run.agents.find(({ id }) => id === gate.id)?.preview?.url : null);
  byId("approve").disabled = !canApprove || approving || submittedGate === gate.token;
  byId("gate-adjust").hidden = !gateAgent();
  byId("gate-adjust").disabled = !codexReady || approving;
}

function openOutput(id) {
  const agent = agents.get(id);
  if (agent && !agent.output.hidden) {
    agent.output.open = true;
    agent.output.querySelector("summary").focus();
  }
}

function renderNextStep(run) {
  const element = byId("next-step");
  element.hidden = Boolean(historyRun || run?.gate);
  if (element.hidden) return;

  const action = byId("next-step-action");
  let title = "下一步 · 填写前端需求";
  let description = "写清要做的页面、主要操作和布局要求。";
  let actionLabel = "填写需求";
  nextAction = () => byId("brief").focus();

  if (run?.status === "awaiting_change") {
    title = "需求变更";
    description = "打开 yi1 的「前端流程」，查看变更分析并确认从哪一步继续。";
    actionLabel = "";
  } else if (run?.status === "running") {
    const reviewing = run.phase === "review";
    const active = run.agents.filter((agent) => agent.status === "running");
    title = reviewing ? "下一步 · 等待设计走查" : "下一步 · 检查布局草稿";
    description = reviewing
      ? "走查完成后，确认交接才能生成给组长的交接稿。"
      : "布局草稿完成后，确认布局才能进入设计走查。";
    const adjustable = active.find((agent) => agent.canAdjust);
    const target = adjustable ?? active[0];
    if (run.workflowVersion === 2) {
      title = target?.stage ?? "正在推进前端流程";
      description = "阶段产物和进度会在看板上更新。";
    }
    actionLabel = adjustable && state.connection.status === "ready"
      ? `调整${adjustable.name}` : target ? "查看当前 Agent" : "";
    nextAction = () => {
      const agent = agents.get(target?.id);
      if (adjustable && state.connection.status === "ready") toggleEditor(agent, true);
      else agent?.element.focus();
    };
  } else if (run?.status === "completed") {
    title = "下一步 · 将交接稿交给组长";
    description = "交接稿包含联调清单、验收场景和待确认项。";
    actionLabel = run.handoff?.output ? "查看交接稿" : "";
    nextAction = () => {
      byId("handoff-preview").open = true;
      byId("handoff-preview").querySelector("summary").focus();
    };
  } else if (run) {
    title = "下一步 · 查看运行结果";
    description = "可先查看已完成的产物，再填写需求启动新任务。";
    const result = run.agents.find((agent) => agent.output);
    actionLabel = result ? "查看已有产物" : "填写需求";
    nextAction = result ? () => openOutput(result.id) : () => byId("brief").focus();
  }

  setText(byId("next-step-title"), title);
  setText(byId("next-step-description"), description);
  setText(action, actionLabel);
  action.hidden = !actionLabel;
}

function renderActivity(run) {
  const events = run?.activity ?? [];
  const agentId = byId("activity-agent").value;
  const kind = byId("activity-kind").value;
  const key = JSON.stringify([run?.id, events.length, events[0]?.id, events.at(-1)?.id, agentId, kind]);
  if (activityKey === key) return;
  activityKey = key;

  const filtered = events.filter((event) =>
    (!agentId || event.agentId === agentId) && (!kind || event.kind === kind));
  const count = filtered.length === events.length ? `${events.length} 条` : `${filtered.length} / ${events.length} 条`;
  setText(byId("activity-count"), events.length ? count : "");
  const empty = byId("activity-empty");
  setText(empty, run ? (events.length ? "没有符合筛选条件的事件。" : "当前任务暂无事件。") : "启动任务后显示运行事件。");
  empty.hidden = filtered.length > 0;

  const entries = [];
  for (const event of filtered.reverse()) {
    const [kindLabel, tone] = eventKinds[event.kind] ?? eventKinds.run;
    const entry = document.createElement("li");
    entry.dataset.tone = tone;
    const meta = document.createElement("div");
    meta.className = "activity-meta";
    const date = validDate(event.at);
    const agentName = agentTypes.find((agent) => agent.id === event.agentId)?.name;
    meta.append(contentElement("span", agentName ? `${kindLabel} · ${agentName}` : kindLabel));
    if (date) {
      const time = contentElement("time", eventTimeFormat.format(date));
      time.dateTime = date.toISOString();
      time.title = dateFormat.format(date);
      meta.append(time);
    }
    entry.append(meta, contentElement("p", event.label, "activity-label"));
    if (event.detail) entry.append(contentElement("p", event.detail, "activity-detail"));
    entries.push(entry);
  }
  byId("activity-list").replaceChildren(...entries);
}

function renderHistorySelection() {
  for (const button of byId("history-list").querySelectorAll("button")) {
    if (button.dataset.runId === historyRun?.id) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

async function loadHistory() {
  if (historyLoading) return;
  historyLoading = true;
  const message = byId("history-message");
  if (!historyListKey) setText(message, "正在读取历史…");
  try {
    const { runs } = await jsonRequest("/api/runs");
    const key = JSON.stringify(runs);
    setText(message, runs.length ? "" : "已结束的任务会显示在这里。");
    if (key === historyListKey) return;
    historyListKey = key;
    const rows = runs.map((run) => {
      const row = document.createElement("li");
      const button = contentElement("button", "", "history-entry");
      button.type = "button";
      button.dataset.runId = run.id;
      button.title = run.brief;
      const date = validDate(run.completedAt ?? run.createdAt);
      const [status, tone] = runStatuses[run.status] ?? ["历史任务", "pending"];
      const count = Number.isFinite(run.artifactCount) ? `${run.artifactCount} 份产物` : "";
      const meta = document.createElement("span");
      meta.className = "history-meta";
      const statusLabel = contentElement("span", status, "history-status");
      statusLabel.dataset.tone = tone;
      meta.append(statusLabel);
      if (date) meta.append(contentElement("span", dateFormat.format(date)));
      if (count) meta.append(contentElement("span", count));
      button.append(contentElement("strong", run.brief), meta);
      button.addEventListener("click", () => openHistory(run.id));
      row.append(button);
      return row;
    });
    byId("history-list").replaceChildren(...rows);
    renderHistorySelection();
  } catch {
    setText(message, "暂时无法读取任务历史。");
  } finally {
    historyLoading = false;
  }
}

async function openHistory(id) {
  const selection = ++historySelection;
  const message = byId("history-message");
  setText(message, "正在打开任务…");
  try {
    const { run } = await jsonRequest(`/api/runs/${encodeURIComponent(id)}`);
    if (selection !== historySelection) return;
    historyRun = run;
    setText(message, "");
    renderHistorySelection();
    render();
    byId("back-live").focus();
  } catch (error) {
    if (selection === historySelection) setText(message, error.message);
  }
}

function returnToLive() {
  historySelection += 1;
  historyRun = null;
  setText(byId("history-message"), "");
  renderHistorySelection();
  render();
  byId("agents-title").focus();
}

function openAgentSession(agentId) {
  const run = viewedRun();
  if (!run || byId("agent-session").open) return;
  agentSession = {
    runId: run.id, agentId, historical: Boolean(historyRun), tab: "conversation",
    data: null, error: "", desiredRevision: 0, requestedRevision: null,
    lastRequestAt: 0, timer: null, controller: null, messageNodes: new Map(), selectedVersion: null,
  };
  byId("agent-session").showModal();
  selectSessionTab("conversation");
  for (const tab of sessionTabs) byId(`session-${tab}`).scrollTop = 0;
}

function clearAgentSession() {
  if (!agentSession || byId("agent-session").open) return;
  clearTimeout(agentSession.timer);
  agentSession.controller?.abort();
  agentSession = null;
}

function selectSessionTab(tab) {
  if (!agentSession) return;
  agentSession.tab = tab;
  for (const id of sessionTabs) {
    const selected = id === tab;
    const button = byId(`session-tab-${id}`);
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
    byId(`session-${id}`).hidden = !selected;
  }
  renderAgentSession();
  byId(`session-tab-${tab}`).focus();
}

function isCurrentSession(view) {
  return agentSession === view
    && byId("agent-session").open
    && view.runId === viewedRun()?.id
    && view.historical === Boolean(historyRun);
}

function queueSessionRequest(view) {
  if (view.controller || view.timer || view.requestedRevision === view.desiredRevision) return;
  const delay = Math.max(0, 220 - (Date.now() - view.lastRequestAt));
  view.timer = setTimeout(() => loadAgentSession(view), delay);
}

async function loadAgentSession(view) {
  view.timer = null;
  if (!isCurrentSession(view)) return;
  const controller = new AbortController();
  view.controller = controller;
  view.lastRequestAt = Date.now();
  view.requestedRevision = view.desiredRevision;
  view.error = "";
  const route = `/api/runs/${encodeURIComponent(view.runId)}/agents/${view.agentId}/session`;

  try {
    const { session } = await jsonRequest(route, undefined, { signal: controller.signal });
    if (isCurrentSession(view)) view.data = session;
  } catch (error) {
    if (error.name !== "AbortError" && isCurrentSession(view)) view.error = error.message;
  } finally {
    view.controller = null;
    if (isCurrentSession(view)) renderAgentSession();
  }
}

function updateUsageMetrics(container, metrics) {
  const entries = [];
  for (const [label, value] of metrics) {
    if (!Number.isFinite(value)) continue;
    entries.push(contentElement("dt", label), contentElement("dd", numbers.format(value)));
  }
  container.replaceChildren(...entries);
  return entries.length > 0;
}

function renderSessionUsage(view, usage) {
  const key = JSON.stringify(usage ?? null);
  if (view.usageKey === key) return;
  view.usageKey = key;
  const values = usage ?? {};
  const tokenTotal = byId("session-token-total");
  tokenTotal.hidden = !Number.isFinite(values.totalTokens);
  setText(tokenTotal, tokenTotal.hidden ? "" : `${numbers.format(values.totalTokens)} Token`);
  const tokenDetails = updateUsageMetrics(byId("session-token-details"), [
    ["输入", values.inputTokens],
    ["其中缓存输入", values.cachedInputTokens],
    ["输出", values.outputTokens],
    ["其中推理输出", values.reasoningOutputTokens],
  ]);
  byId("session-tokens").hidden = tokenTotal.hidden && !tokenDetails;

  const meter = byId("session-context-meter");
  const contextFree = byId("session-context-free");
  meter.hidden = !Number.isFinite(values.contextFreePercent);
  contextFree.hidden = meter.hidden;
  if (!meter.hidden) {
    meter.value = Math.max(0, Math.min(100, values.contextFreePercent));
    setText(contextFree, `剩余 ${percentages.format(meter.value)}%`);
  } else {
    setText(contextFree, "");
  }
  const contextDetails = updateUsageMetrics(byId("session-context-details"), [
    ["当前占用", values.contextTokens],
    ["窗口容量", values.contextWindow],
  ]);
  byId("session-context").hidden = meter.hidden && !contextDetails;
  byId("session-usage").hidden = byId("session-tokens").hidden && byId("session-context").hidden;
}

function renderSessionMessages(view, item) {
  renderSessionUsage(view, item.usage);
  const messages = view.data?.messages ?? [];
  const empty = byId("session-message-empty");
  empty.hidden = messages.length > 0;
  if (!empty.hidden) {
    let label = "这次运行没有会话消息。";
    if (!view.data && !view.error) label = "正在读取会话…";
    else if (item.status === "running") label = "等待 Agent 发送消息。";
    else if (item.status === "pending") label = "Agent 尚未开始。";
    setText(empty, label);
  }
  if (view.renderedMessages === view.data?.messages && view.messagesRendered) return;
  view.messagesRendered = true;
  view.renderedMessages = view.data?.messages;

  const list = byId("session-messages");
  const pane = byId("session-conversation");
  const follow = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 35;
  const nodes = new Map();
  const entries = messages.map((message) => {
    let row = view.messageNodes.get(message.id);
    if (!row) {
      const element = document.createElement("li");
      const header = contentElement("div", "", "session-message-meta");
      const label = contentElement("strong", "");
      const time = contentElement("time", "");
      const body = contentElement("div", "", "transcript session-message-body");
      header.append(label, time);
      element.append(header, body);
      row = { element, label, time, body };
    }
    row.element.dataset.kind = message.kind;
    const kind = messageLabels[message.kind] ?? "会话消息";
    const attempt = Number.isInteger(message.attempt) && message.attempt > 0 ? ` · 第 ${message.attempt} 轮` : "";
    setText(row.label, `${kind}${attempt}`);
    const date = validDate(message.at);
    row.time.hidden = !date;
    if (date) {
      row.time.dateTime = date.toISOString();
      row.time.title = dateFormat.format(date);
      setText(row.time, eventTimeFormat.format(date));
    }
    setTranscript(row.body, message.text ?? "", message.kind !== "final");
    nodes.set(message.id, row);
    return row.element;
  });

  if (list.children.length !== entries.length || entries.some((node, index) => list.children[index] !== node)) {
    list.replaceChildren(...entries);
  }
  view.messageNodes = nodes;
  if (follow || view.firstConversationLoad !== true) pane.scrollTop = pane.scrollHeight;
  if (entries.length) view.firstConversationLoad = true;
}

// Progress count and plan explanation adapted from CodexMonitor's PlanPanel.tsx,
// upstream commit dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5.
function renderSessionPlan(view, item) {
  const plan = item.plan ?? [];
  const explanation = item.planExplanation ?? "";
  const key = JSON.stringify([plan, explanation, item.status]);
  if (view.planKey === key) return;
  view.planKey = key;
  const completed = plan.filter((step) => step.status === "completed").length;
  setText(byId("session-plan-progress"), plan.length ? `${completed} / ${plan.length} 已完成` : "");
  setText(byId("session-plan-explanation"), explanation);
  byId("session-plan-explanation").hidden = !explanation;
  const empty = byId("session-plan-empty");
  empty.hidden = plan.length > 0 || Boolean(explanation);
  setText(empty, item.status === "running" ? "等待 Agent 提交计划。" : "没有已记录的计划。");
  byId("session-plan-steps").replaceChildren(...planRows(plan));
}

function renderSessionArtifacts(view, item) {
  const versions = [...(view.data?.versions ?? [])].sort((left, right) => right.version - left.version);
  const selected = versions.find((version) => version.version === view.selectedVersion) ?? versions[0];
  const picker = byId("session-version");
  const key = JSON.stringify(versions.map(({ version, at }) => [version, at]));
  if (key !== view.versionKey) {
    view.versionKey = key;
    const options = versions.map(({ version, at }) => {
      const date = validDate(at);
      const option = contentElement("option", date ? `第 ${version} 版 · ${dateFormat.format(date)}` : `第 ${version} 版`);
      option.value = String(version);
      return option;
    });
    picker.replaceChildren(...options);
  }
  if (selected) picker.value = String(selected.version);
  byId("session-artifact-version").hidden = !versions.length;
  const download = byId("session-download");
  setArtifact(download, selected?.artifact ?? item.artifact);
  setPreview(byId("session-preview"), selected?.preview?.url ?? (!selected ? item.preview?.url : null));
  byId("session-artifact-actions").hidden = download.hidden && !versions.length;

  const output = selected?.text ?? (item.artifact ? item.output : "") ?? "";
  byId("session-artifact-empty").hidden = Boolean(output) || !download.hidden;
  setText(byId("session-artifact-empty"), !view.data && !view.error ? "正在读取产物…" : "尚无可查看的产物。");
  const transcript = byId("session-artifact-text");
  transcript.hidden = !output;
  setTranscript(transcript, output);
}

function renderAgentSession() {
  const view = agentSession;
  if (!view || !byId("agent-session").open) return;
  if (!isCurrentSession(view)) {
    byId("agent-session").close();
    return;
  }
  const item = agentSnapshot(agents.get(view.agentId));
  const [label, tone] = agentStatuses[item.status] ?? agentStatuses.pending;
  setText(byId("session-title"), item.name);
  setText(byId("session-stage"), view.historical ? `${item.stage} · 历史只读` : item.stage);
  setText(byId("session-status"), label);
  byId("session-status").dataset.tone = tone;
  byId("session-adjust").hidden = view.historical || !item.canAdjust || state.connection.status !== "ready";
  byId("session-error").hidden = !view.error;
  setText(byId("session-error-text"), view.error);
  view.desiredRevision = item.sessionRevision ?? 0;
  queueSessionRequest(view);

  if (view.tab === "conversation") renderSessionMessages(view, item);
  else if (view.tab === "plan") renderSessionPlan(view, item);
  else renderSessionArtifacts(view, item);
}

function render() {
  pendingRender = false;
  renderConnection();
  renderBrief();
  renderPhases();
  renderGate();
  const run = viewedRun();
  const [label, tone] = runStatuses[run?.status] ?? ["等待任务", "pending"];
  byId("history-banner").hidden = !historyRun;
  setText(byId("run-status"), label);
  byId("run-status").dataset.tone = tone;
  setMessage(byId("run-error"), run?.error ?? "");
  for (const agent of agents.values()) renderAgent(agent);
  renderNextStep(run);
  renderActivity(run);

  const handoff = run?.handoff;
  byId("handoff").hidden = !handoff;
  setArtifact(byId("handoff-download"), handoff?.artifact);
  byId("handoff-preview").hidden = !handoff?.output;
  setTranscript(byId("handoff-output"), handoff?.output ?? "");
  renderAgentSession();
}

function scheduleRender() {
  if (pendingRender) return;
  pendingRender = true;
  requestAnimationFrame(render);
}

function applyState(snapshot) {
  if (runId !== (snapshot.run?.id ?? null)) {
    runId = snapshot.run?.id ?? null;
    for (const agent of agents.values()) {
      agent.editing = false;
      agent.sending = false;
      agent.input.value = "";
      if (!historyRun) agent.output.open = false;
      setMessage(agent.message);
    }
    if (!historyRun) byId("handoff-preview").open = false;
  }
  if (snapshot.run?.gate?.token !== state.run?.gate?.token) {
    submittedGate = null;
    setMessage(byId("gate-message"));
  }
  state = snapshot;
  const run = snapshot.run;
  const nextHistoryKey = run && terminalStatuses.has(run.status) ? `${run.id}:${run.status}` : "";
  if (nextHistoryKey && nextHistoryKey !== historyRefreshKey && byId("history").open) {
    void loadHistory();
  }
  historyRefreshKey = nextHistoryKey;
  scheduleRender();
}

async function jsonRequest(path, body, { signal } = {}) {
  const options = body === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  const response = await fetch(path, { ...options, signal });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || `请求未完成（${response.status}）`);
  return result;
}

async function refresh() {
  const before = snapshotCount;
  try {
    const snapshot = await jsonRequest("/api/state");
    if (snapshotCount === before && snapshot?.connection) applyState(snapshot);
  } catch {
    if (streamStatus !== "live") {
      streamStatus = "reconnecting";
      scheduleRender();
    }
  }
}

async function startRun(event) {
  event.preventDefault();
  const field = byId("brief");
  const value = field.value;
  const brief = value.trim();
  if (!canStartRun() || starting || !brief || brief === briefTemplate) return;
  const skillOption = byId("use-ui-ux-pro-max");
  starting = true;
  renderBrief();
  setMessage(byId("run-message"));
  try {
    await jsonRequest("/api/run", skillOption.checked ? { brief, useUiUxProMax: true } : { brief });
    skillOption.checked = false;
    if (field.value === value) field.value = "";
    await refresh();
  } catch (error) {
    setMessage(byId("run-message"), error.message);
  } finally {
    starting = false;
    scheduleRender();
  }
}

async function sendAdjustment(event, agent) {
  event.preventDefault();
  const targetRun = state.run?.id;
  const value = agent.input.value;
  const instruction = value.trim();
  if (historyRun || !targetRun || agent.sending || !instruction || !agentSnapshot(agent).canAdjust) return;
  agent.sending = true;
  renderAgent(agent);
  setMessage(agent.message);
  try {
    await jsonRequest(`/api/agents/${agent.type.id}/steer`, { instruction, runId: targetRun });
    if (state.run?.id !== targetRun) return;
    if (agent.input.value === value) {
      agent.input.value = "";
      agent.editing = false;
    }
    setMessage(agent.message, "已发送调整。", "done");
    await refresh();
  } catch (error) {
    if (state.run?.id === targetRun) setMessage(agent.message, error.message);
  } finally {
    if (state.run?.id === targetRun) agent.sending = false;
    scheduleRender();
  }
}

async function approveGate() {
  if (historyRun) return;
  const gate = state.run?.gate;
  if (!gate || approving || submittedGate === gate.token) return;
  approving = true;
  renderGate();
  setMessage(byId("gate-message"));
  try {
    await jsonRequest("/api/approve", { token: gate.token, runId: state.run.id });
    submittedGate = gate.token;
    await refresh();
  } catch (error) {
    setMessage(byId("gate-message"), error.message);
  } finally {
    approving = false;
    scheduleRender();
  }
}

for (const type of agentTypes) buildAgent(type);
byId("brief").addEventListener("input", renderBrief);
byId("brief-template").addEventListener("click", () => {
  const field = byId("brief");
  if (field.value.length) return;
  field.value = briefTemplate;
  field.focus();
  const firstLine = briefTemplate.indexOf("\n");
  field.setSelectionRange(firstLine, firstLine);
  renderBrief();
});
byId("run-form").addEventListener("submit", startRun);
byId("approve").addEventListener("click", approveGate);
byId("gate-adjust").addEventListener("click", () => {
  const agent = gateAgent();
  if (agent) toggleEditor(agent, true);
});
byId("next-step-action").addEventListener("click", () => nextAction?.());
byId("back-live").addEventListener("click", returnToLive);
const sessionDialog = byId("agent-session");
sessionDialog.addEventListener("close", clearAgentSession);
byId("session-close").addEventListener("click", () => sessionDialog.close());
for (const [index, tab] of sessionTabs.entries()) {
  const button = byId(`session-tab-${tab}`);
  button.addEventListener("click", () => selectSessionTab(tab));
  button.addEventListener("keydown", (event) => {
    let target;
    if (event.key === "ArrowLeft") target = (index - 1 + sessionTabs.length) % sessionTabs.length;
    else if (event.key === "ArrowRight") target = (index + 1) % sessionTabs.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = sessionTabs.length - 1;
    else return;
    event.preventDefault();
    selectSessionTab(sessionTabs[target]);
  });
}
byId("session-version").addEventListener("change", (event) => {
  if (!agentSession) return;
  agentSession.selectedVersion = Number(event.target.value);
  renderAgentSession();
});
byId("session-retry").addEventListener("click", () => {
  if (!agentSession) return;
  agentSession.requestedRevision = null;
  agentSession.error = "";
  renderAgentSession();
});
byId("session-adjust").addEventListener("click", () => {
  if (!agentSession || agentSession.historical || !isCurrentSession(agentSession)) return;
  const agent = agents.get(agentSession.agentId);
  if (!agentSnapshot(agent).canAdjust || state.connection.status !== "ready") return;
  sessionDialog.close();
  requestAnimationFrame(() => toggleEditor(agent, true));
});
byId("history").addEventListener("toggle", () => {
  if (byId("history").open) void loadHistory();
});
for (const id of ["activity-agent", "activity-kind"]) {
  byId(id).addEventListener("change", () => renderActivity(viewedRun()));
}
setInterval(() => {
  if (historyRun) return;
  for (const agent of agents.values()) {
    const item = agentSnapshot(agent);
    if (item.status === "running" && item.startedAt) renderMetrics(agent, item);
  }
}, 1000);
render();

const events = new EventSource("/api/events");
events.addEventListener("open", () => {
  streamStatus = "live";
  scheduleRender();
});
events.addEventListener("state", (event) => {
  let snapshot;
  try {
    snapshot = JSON.parse(event.data);
  } catch {
    return;
  }
  if (!snapshot?.connection) return;
  snapshotCount += 1;
  applyState(snapshot);
});
events.addEventListener("error", () => {
  streamStatus = "reconnecting";
  scheduleRender();
});
refresh();
