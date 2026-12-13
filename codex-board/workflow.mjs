import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { updateCodexPlan, updateCodexTools, updateCodexUsage } from './codex-events.mjs';
import { approveArtifactVersion, preserveAgentSession, publicSession, saveArtifactVersion, saveInstruction, saveVisibleMessage } from './monitor-session.mjs';
import { captureImplementationFiles, prepareImplementationTarget } from './implementation-target.mjs';
import { localButtonTargets, mobileButtonEmphasis, MOBILE_BUTTON_MAX_WIDTH } from './local-visual-edit.mjs';
import { extractStagePreview } from './preview-output.mjs';
import { RunHistory } from './run-history.mjs';

export const stageIds = ['plan', 'design', 'preview', 'implementation', 'handoff'];
const previewStages = ['design', 'preview'];
const uiUxProMaxName = 'ui-ux-pro-max';

const roles = {
  layout: {
    name: '布局 Agent', stage: '布局草稿',
    assignment: '设计信息层级、页面区域、桌面与手机布局和可复用组件。交付一份中文 Markdown 线框说明，包含用文本表示的布局草图。只给出设计产物。',
  },
  interaction: {
    name: '交互 Agent', stage: '交互与数据',
    assignment: '设计用户操作流程、加载/空结果/失败/成功状态和所需后端数据。给出可测试场景，未经确认的接口信息注明待确认。交付中文 Markdown。',
  },
  review: {
    name: '走查 Agent', stage: '设计走查',
    assignment: '基于已确认的布局草稿和交互说明做设计走查。整理前后端联调清单、待组长确认项、验收操作和预期结果。交付中文 Markdown，不执行正式联调或测试。',
  },
  plan: {
    name: '策划 Agent', stage: '项目策划',
    assignment: '根据需求和已有项目交付中文项目策划书。说清目标用户、范围、功能、页面结构、关键业务规则、主要交互、验收场景和待确认项。区分已知事实、建议和假设。',
  },
  design: {
    name: '设计 Agent', stage: '设计图与评审',
    assignment: '根据策划书和有效的变更规则交付一份可打开的前端设计图。用高保真的静态 HTML 展示桌面和手机构图、页面层级、关键流程和界面状态。HTML 之外用中文 Markdown 简述布局方案及待确认项。',
  },
  preview: {
    name: '原型 Agent', stage: '网页交互预览',
    assignment: '根据已确认设计做成浏览器中可操作的原型。用模拟数据实现主要流程和输入校验、成功、空结果、失败状态。兼顾宽窄布局、可见焦点、键盘访问和合理的原生控件。HTML 之外用中文 Markdown 写出审阅操作和预期结果。',
  },
  implementation: {
    name: '前端 Agent', stage: '正式前端实现',
    assignment: '将已确认的网页预览落实为目标平台的正式前端代码，沿用目标项目已有技术栈与入口。使用模拟数据完成主要流程，集中预留接口调用位置与错误处理。只修改指定项目目录内与该功能相关的前端文件，不编辑真实接口、后端或工作流看板，不创建提交，不启动常驻进程、不部署。运行相关的本地检查，交付中文 Markdown，列出真实改动文件、入口、检查结果和待联调项。',
  },
  handoff: {
    name: '交接 Agent', stage: '接口联调交接',
    assignment: '检查已实现的前端和已有产物，交付给组长的中文 Markdown 联调清单。包括当前规则、页面入口、验证步骤与预期结果、接口调用位置、字段和异常约定、模拟数据切换点、尚未确认的问题。你只准备交接稿，不调用外部接口、不发送给任何人、不上线。',
  },
  change_analysis: { name: '需求变更 Agent', stage: '需求变更分析' },
};

const legacyStages = ['layout', 'interaction', 'review'];

const gates = {
  layout: {
    title: '确认布局草稿',
    description: '查看布局产物。交互设计可以在此期间完成，设计走查会等你确认。',
  },
  design: {
    title: '确认设计图',
    description: '请打开桌面和手机设计图，核对布局与关键操作。确认后才开始制作网页交互预览。',
  },
  preview: {
    title: '确认网页预览',
    description: '请在浏览器走一遍关键流程。确认后才会在目标项目中编写正式前端代码。',
  },
  handoff: {
    title: '确认联调交接',
    description: '检查设计走查和待确认项。确认后会生成可下载的交接稿。',
  },
};

function newAgent(id) {
  const { name, stage } = roles[id];
  return {
    id, name, stage, status: 'pending', step: '等待开始', output: '', artifact: null,
    threadId: null, turnId: null, itemId: null, finalText: '', lastMessage: '', adjustments: [],
    startedAt: null, completedAt: null, attempt: 0, plan: [], planExplanation: '', toolItems: [], usage: null,
  };
}

function resetAgent(agent) {
  return {
    ...newAgent(agent.id), attempt: agent.attempt ?? 0, session: preserveAgentSession(agent),
    ...(agent.sourceVersions ? { sourceVersions: agent.sourceVersions } : {}),
  };
}

function activeRun(run) {
  return run && ['running', 'awaiting_approval', 'awaiting_change'].includes(run.status);
}

function canAdjust(run, agent) {
  if (!activeRun(run) || run.workflowVersion === 2) return false;
  if (agent.status === 'running') return Boolean(agent.turnId);
  return agent.status === 'completed' && ['draft', 'handoff'].includes(run.phase);
}

function artifactUrl(runId, name) {
  return `/api/runs/${runId}/artifacts/${name}`;
}

function previewUrl(id, stage, version) {
  return `/api/runs/${id}/previews/${stage}/${version}`;
}

function visualVersionsWithMetadata(run, stage, versions) {
  const confirmations = new Map();
  for (const event of run.activity ?? []) {
    if (event.kind !== 'approval' || event.agentId !== stage || event.label !== `${gates[stage].title}已通过`) {
      continue;
    }
    const approvedTime = Date.parse(event.at);
    const version = versions.findLast((artifact) => Date.parse(artifact.at) <= approvedTime);
    if (version && !confirmations.has(version.version)) confirmations.set(version.version, event.at);
  }
  const acceptedChanges = (run.changes ?? []).filter((change) => change.status === 'accepted');
  return versions.map((version) => {
    const generatedTime = Date.parse(version.at);
    const generatedAfter = acceptedChanges.findLast((change) => Date.parse(change.decidedAt) <= generatedTime);
    const inferredRevision = Number.isFinite(generatedTime) ? generatedAfter?.revision ?? 1 : null;
    return {
      ...version,
      approvedAt: version.approvedAt ?? confirmations.get(version.version) ?? null,
      revision: version.revision ?? inferredRevision,
    };
  });
}

function retainVisualMetadata(run) {
  if (run?.workflowVersion !== 2) return false;
  let changed = false;
  for (const agent of run.agents) {
    if (!previewStages.includes(agent.id) || !agent.session?.versions.length) continue;
    const versions = agent.session.versions;
    const migrated = visualVersionsWithMetadata(run, agent.id, versions);
    for (const [index, entry] of versions.entries()) {
      const { approvedAt, revision } = migrated[index];
      if (!entry.approvedAt && approvedAt) {
        entry.approvedAt = approvedAt;
        changed = true;
      }
      if (entry.revision == null && revision != null) {
        entry.revision = revision;
        changed = true;
      }
    }
  }
  return changed;
}

function activeChange(run) {
  return run?.changes?.at(-1);
}

function eligibleRestartStages(run) {
  const index = stageIds.indexOf(run.phase);
  return stageIds.filter((stage, position) => position <= index && stageIds.slice(0, position).every((prerequisite) => (
    run.agents.find(({ id }) => id === prerequisite)?.status === 'completed'
      && (!previewStages.includes(prerequisite) || run.approvedStages.includes(prerequisite))
  )));
}

function localEditPreview(run) {
  if (run?.workflowVersion !== 2 || run.status !== 'awaiting_change' || run.phase !== 'preview'
    || activeChange(run)?.status !== 'awaiting_decision' || run.pausedTurn || run.changeAgent
    || run.agents.some(({ status }) => status === 'running') || !eligibleRestartStages(run).includes('preview')) return null;
  const preview = run.agents.find(({ id }) => id === 'preview');
  return preview?.status === 'completed' && preview.previewVersion ? preview : null;
}

function localEditDescription(scope) {
  return `仅增强手机端（页面宽度不超过 ${scope.maxWidth} 像素）可用的「${scope.targetLabel}」按钮的样式。`;
}

function analyzeOutput(text) {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]+?)\n```\s*$/i.exec(text);
  const data = JSON.parse(fenced?.[1] ?? text);
  const validText = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
  const list = (value) => Array.isArray(value) && value.length <= 30 && value.every(validText);
  if (!data || !Array.isArray(data.rules) || !data.rules.length || data.rules.length > 30
    || !data.rules.every((rule) => validText(rule?.oldRule) && validText(rule?.newRule))
    || !list(data.pages) || !list(data.interfaces) || !stageIds.includes(data.recommendedStage)
    || !validText(data.reason)) {
    throw new Error('变更分析缺少可用的新旧规则、页面、接口或建议阶段。');
  }
  return {
    rules: data.rules.map(({ oldRule, newRule }) => ({ oldRule: oldRule.trim(), newRule: newRule.trim() })),
    pages: data.pages.map((page) => page.trim()),
    interfaces: data.interfaces.map((item) => item.trim()),
    recommendedStage: data.recommendedStage,
    reason: data.reason.trim(),
  };
}

function publicRun(run) {
  if (!run) return null;
  const { id, brief, status, phase, createdAt, completedAt = null, gate, handoff, error, activity = [] } = run;
  const agents = run.agents.map((agent) => ({
    id: agent.id, name: agent.name, stage: agent.stage, status: agent.status,
    step: agent.step, output: agent.output, artifact: agent.artifact ? artifactUrl(id, agent.id) : null,
    canAdjust: canAdjust(run, agent),
    startedAt: agent.startedAt ?? null, completedAt: agent.completedAt ?? null,
    attempt: agent.attempt ?? null, plan: agent.plan ?? [],
    planExplanation: agent.planExplanation ?? '', sessionRevision: agent.session?.revision ?? 0,
    activeTools: agent.toolItems?.map(({ name }) => name) ?? [], usage: agent.usage ?? null,
    ...(run.workflowVersion === 2 ? {
      version: agent.artifact ? agent.session?.versions.at(-1)?.version ?? null : null,
      preview: agent.previewVersion ? {
        version: agent.previewVersion,
        url: previewUrl(id, agent.id, agent.previewVersion),
      } : null,
    } : {}),
  }));
  return {
    id, brief, status, phase, createdAt, completedAt, gate, error, activity, agents,
    handoff: handoff ? { ...handoff, artifact: artifactUrl(id, 'handoff') } : null,
    ...(run.workflowVersion === 2 ? {
      workflowVersion: 2,
      revision: run.revision,
      approvedStages: run.approvedStages,
      projectPath: run.projectPath ?? null,
      ...(run.useUiUxProMax === true ? { useUiUxProMax: true } : {}),
      changes: run.changes.map((change) => ({
        ...change,
        ...(change.status === 'analyzing' ? { step: run.changeAgent?.step ?? '等待分析' } : {}),
        ...(change === activeChange(run) && localEditPreview(run) ? { localEditAvailable: true } : {}),
      })),
    } : {}),
  };
}

export class WorkflowError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

export class BoardWorkflow extends EventEmitter {
  constructor(client, { cwd, outputRoot }) {
    super();
    this.client = client;
    this.cwd = cwd;
    this.outputRoot = outputRoot;
    this.statePath = join(outputRoot, 'state.json');
    this.history = new RunHistory(outputRoot);
    this.connection = { status: 'connecting', message: '正在连接本机 Codex' };
    this.run = null;
    this.queue = Promise.resolve();
    client.on('notification', (event) => {
      this.enqueue(async () => {
        try {
          await this.onNotification(event);
        } catch (error) {
          if (activeChange(this.run)?.status === 'analyzing') await this.failChange(error.message);
          else await this.fail(error.message);
        }
      }).catch((error) => this.report(error));
    });
    client.on('disconnect', (error) => {
      this.enqueue(async () => {
        this.connection = { status: 'error', message: error.message };
        if (activeChange(this.run)?.status === 'analyzing') {
          await this.failChange(`Codex 连接中断。${error.message}`);
        } else if (activeRun(this.run) && this.run.agents.some((agent) => agent.status === 'running')) {
          await this.fail(`Codex 连接中断。${error.message}`, 'interrupted');
        } else {
          this.publish();
        }
      }).catch((failure) => this.report(failure));
    });
  }

  enqueue(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  async init() {
    await mkdir(this.outputRoot, { recursive: true });
    try {
      this.run = JSON.parse(await readFile(this.statePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (retainVisualMetadata(this.run)) await this.save();
    if (this.run?.pausedTurn) this.run.pausedTurn = null;
    if (activeChange(this.run)?.status === 'analyzing') {
      await this.failChange('看板重启，变更分析已中断。请重新提交这条反馈继续分析。');
    } else if (activeRun(this.run) && this.run.agents.some((agent) => agent.status === 'running')) {
      await this.fail('看板重启，上一轮运行已中断。已完成的产物仍可查看。', 'interrupted');
    }
    try {
      const result = await this.client.connect();
      this.connection = { status: result.ready ? 'ready' : 'error', message: result.message };
    } catch (error) {
      this.connection = { status: 'error', message: error.message };
    }
    if (this.connection.status === 'ready' && this.run?.status === 'running' && !this.run.gate) {
      try {
        await this.advance();
        await this.save();
      } catch (error) {
        await this.fail(error.message);
      }
    }
    if (this.run && !activeRun(this.run)) await this.history.save(this.run);
    this.publish();
  }

  snapshot() {
    return { connection: this.connection, run: publicRun(this.run) };
  }

  async readHistory(id) {
    return publicRun(await this.history.read(id));
  }

  async findAgent(runId, agentId) {
    const run = runId === this.run?.id ? this.run : await this.history.read(runId);
    return run?.agents.find(({ id }) => id === agentId) ?? null;
  }

  async storedAgentSession(runId, agentId) {
    const run = runId === this.run?.id ? this.run : await this.history.read(runId);
    const agent = run?.agents.find(({ id }) => id === agentId);
    if (!agent) return null;
    const session = publicSession(runId, agent);
    if (previewStages.includes(agentId)) {
      session.versions = visualVersionsWithMetadata(run, agentId, session.versions);
    }
    return { agent, session };
  }

  async agentSession(runId, agentId) {
    const stored = await this.storedAgentSession(runId, agentId);
    if (!stored) return null;
    const { agent, session } = stored;
    if (previewStages.includes(agentId)) {
      session.versions = session.versions.map((version) => {
        const preview = extractStagePreview(version.text);
        return {
          ...version,
          text: preview?.summary || '在浏览器查看这版产物。',
          preview: preview ? { version: version.version, url: previewUrl(runId, agentId, version.version) } : null,
        };
      });
      session.messages = session.messages.map((message) => ({
        ...message,
        text: extractStagePreview(message.text)?.summary || message.text,
      }));
    }
    if (agentId === 'implementation') {
      session.versions = session.versions.map((version) => ({ ...version, source: agent.sourceVersions?.includes(version.version) ?? false }));
    }
    return session;
  }

  async artifactVersion(runId, agentId, version) {
    const stored = await this.storedAgentSession(runId, agentId);
    const match = stored?.session.versions.find((entry) => entry.version === version);
    if (!match) return null;
    const { text, at, revision, approvedAt } = match;
    return { text, version: match.version, at, revision, approvedAt };
  }

  record(kind, label, agentId = null, detail) {
    this.run.activity ??= [];
    const entry = { id: randomUUID(), at: new Date().toISOString(), kind, agentId, label, detail };
    this.run.activity.push(entry);
    if (this.run.activity.length > 240) {
      const oldestTool = this.run.activity.findIndex((entry) => entry.kind === 'tool');
      this.run.activity.splice(Math.max(0, oldestTool), 1);
    }
    return entry;
  }

  publish() {
    this.emit('state', this.snapshot());
  }

  async save() {
    if (this.run) {
      const temp = `${this.statePath}.tmp`;
      await writeFile(temp, JSON.stringify(this.run, null, 2), { mode: 0o600 });
      await rename(temp, this.statePath);
      if (!activeRun(this.run)) await this.history.save(this.run);
    }
    this.publish();
  }

  report(error) {
    this.enqueue(() => (activeChange(this.run)?.status === 'analyzing'
      ? this.failChange(error.message)
      : this.fail(error.message))).catch((failure) => {
      console.error('保存看板状态失败', failure.message);
      this.publish();
    });
  }

  requireConnection() {
    if (this.connection.status !== 'ready') throw new WorkflowError(this.connection.message, 503);
  }

  async requireUiUxProMax() {
    const skill = await this.client.findSkill(uiUxProMaxName);
    if (!skill) throw new WorkflowError('未找到已启用的 UI/UX Pro Max 技能。请在本机启用该技能，或取消勾选后启动。', 400);
    return skill;
  }

  start(brief, { legacy = false, useUiUxProMax = false } = {}) {
    return this.enqueue(async () => {
      this.requireConnection();
      if (activeRun(this.run)) throw new WorkflowError('当前已有进行中的任务。');
      if (typeof brief !== 'string' || !brief.trim() || brief.length > 12_000) {
        throw new WorkflowError('请输入 1 到 12,000 字符的前端需求。', 400);
      }
      if (typeof useUiUxProMax !== 'boolean') {
        throw new WorkflowError('使用 UI/UX Pro Max 的选项必须为布尔值。', 400);
      }
      if (useUiUxProMax && !legacy) await this.requireUiUxProMax();
      const stages = legacy ? legacyStages : stageIds;
      const id = randomUUID();
      let projectPath;
      if (!legacy) {
        try {
          const target = await prepareImplementationTarget(this.cwd, id, brief, { create: false });
          projectPath = target.relativePath;
        } catch (error) {
          throw new WorkflowError(error.message, 400);
        }
      }
      this.run = {
        id, brief: brief.trim(), status: 'running', phase: legacy ? 'draft' : 'plan',
        createdAt: new Date().toISOString(), completedAt: null, gate: null, layoutApproved: false,
        activity: [],
        agents: stages.map(newAgent), handoff: null, error: null,
        ...(legacy ? {} : {
          workflowVersion: 2, revision: 1, approvedStages: [], changes: [], projectPath,
          ...(useUiUxProMax ? { useUiUxProMax: true } : {}),
        }),
      };
      this.record('run', legacy ? '启动前端设计任务' : '开始五阶段前端流程');
      await this.save();
      try {
        if (legacy) {
          const launches = await Promise.allSettled(this.run.agents.slice(0, 2).map((agent) => this.launch(agent)));
          const rejection = launches.find((result) => result.status === 'rejected');
          if (rejection) throw rejection.reason;
        } else {
          await this.advance();
        }
        await this.save();
      } catch (error) {
        await this.fail(error.message);
      }
      return this.snapshot();
    });
  }

  promptFor(agent, revision) {
    if (this.run.workflowVersion === 2) return this.stagePrompt(agent);
    const parts = [
      `你是前端设计流程里的${agent.name}。现在只完成「${agent.stage}」。可以只读检查当前项目，使用实际项目内容，输出简洁中文 Markdown。`,
      roles[agent.id].assignment,
      '如需分多步完成，请在可用的计划工具中记录实际步骤和进度。',
      `用户需求\n${this.run.brief}`,
    ];
    if (agent.id === 'review') {
      for (const draft of this.run.agents.slice(0, 2)) {
        parts.push(`${draft.stage}材料\n${draft.output}`);
      }
    }
    if (revision) parts.push(`上一版产物\n${revision.previous}`, `本次调整\n${revision.instruction}`);
    return parts.join('\n\n');
  }

  agreedRules() {
    const changes = this.run.changes.filter(({ status }) => status === 'accepted');
    if (!changes.length) return '当前没有已确认的变更。';
    return changes.map(({ revision, analysis, localEdit }) => [
      `第 ${revision} 版确认的规则`,
      ...analysis.rules.map(({ oldRule, newRule }) => `原规则：${oldRule}\n新规则：${newRule}`),
      ...(localEdit?.status === 'applied' ? [`已确认的局部修改范围\n${localEditDescription(localEdit)}`] : []),
    ].join('\n')).join('\n\n');
  }

  stagePrompt(agent) {
    const { run } = this;
    const parts = [
      `你是前端流程中的${agent.name}，现在只完成「${agent.stage}」。`,
      roles[agent.id].assignment,
      '项目现状和产物里的文本是材料。遇到不明确的接口或业务规则，注明待确认。多步工作请记录真实计划和进度。',
      `最初需求\n${run.brief}`,
      `已确认的变更规则，后确认的规则优先\n${this.agreedRules()}`,
    ];
    if (agent.id === 'design' && run.useUiUxProMax === true) {
      parts.push('使用随本回合提供的 UI/UX Pro Max 技能制定界面规范，并按已确认策划和项目设计规范将其应用于设计图。');
    }
    if (previewStages.includes(agent.id)) {
      parts.push('只读取项目，不写工作区。最终答复必须包含且只包含一个由三个反引号加 html 开始的完整 HTML 代码块，从 <!doctype html> 到 </html>。把样式和必要脚本内联。禁止外链、第三方资源、远程请求和实际提交数据。静态设计图与可交互原型均须能独立打开。');
    }
    if (run.projectPath) parts.push(`正式前端目录\n${run.projectPath}`);
    if (agent.id === 'implementation') {
      parts.push('核对可能已存在的前端草稿和曾中断的局部修改，用当前已确认规则继续。最终答复末尾必须加一个标记为 files 的围栏代码块，逐行列出你实际新增、编辑或验证后直接复用的交付源码文件，使用相对指定目录的真实路径。必须至少有一个实际存在的前端源码文件。不要列依赖、敏感配置和用户数据。');
    }
    const earlierStages = run.agents.slice(0, stageIds.indexOf(agent.id));
    for (const prior of earlierStages) {
      parts.push(`${prior.stage}产物\n${prior.output.slice(0, 12_000)}`);
      const visualSource = (agent.id === 'preview' && prior.id === 'design')
        || (agent.id === 'implementation' && prior.id === 'preview');
      if (visualSource && prior.previewVersion) {
        const markup = extractStagePreview(prior.session?.versions.at(-1)?.text)?.html;
        if (markup) parts.push(`${prior.stage}实际页面\n${markup.slice(0, 50_000)}`);
      }
    }
    return parts.join('\n\n');
  }

  changePrompt() {
    const { run } = this;
    const completed = run.agents.filter(({ status }) => status === 'completed').map(({ stage, output }) => (
      `${stage}当前产物\n${output.slice(0, 12_000)}`
    ));
    return [
      '你是这个前端项目的需求变更分析 Agent。只读检查项目和产物，不修改文件、不开始后续阶段、不替用户确认。',
      '把反馈和当前规则逐条对照，分别列出受影响的页面和接口。区分已知事实与推测。无已确认旧规则时明确注明，不猜测不存在的接口。给出能够覆盖实际改动的最早重做阶段及原因。',
      '最终只输出一个 JSON 对象，字段为 {"rules":[{"oldRule":"原规则","newRule":"新规则"}],"pages":["页面和影响"],"interfaces":["接口和影响"],"recommendedStage":"plan|design|preview|implementation|handoff 中的一个值","reason":"原因"}。无页面或接口影响时返回空数组。',
      `初始需求\n${run.brief}`,
      `当前阶段\n${run.phase}`,
      this.agreedRules(),
      ...completed,
      `最新老板反馈，请分析\n${activeChange(run).feedback}`,
    ].join('\n\n');
  }

  submitChange(runId, feedback) {
    return this.enqueue(async () => {
      this.requireConnection();
      const { run } = this;
      if (run?.id !== runId || run?.workflowVersion !== 2) throw new WorkflowError('此任务已更新或不支持变更分析。');
      if (['analyzing', 'awaiting_decision'].includes(activeChange(run)?.status)) {
        throw new WorkflowError('请先处理当前的需求变更。');
      }
      if (typeof feedback !== 'string' || !feedback.trim() || feedback.length > 4000) {
        throw new WorkflowError('请输入 1 到 4,000 字符的老板反馈。', 400);
      }
      const interruptedAgent = run.agents.find(({ status }) => status === 'running');
      if (interruptedAgent) {
        if (interruptedAgent.turnId) {
          const { threadId, turnId } = interruptedAgent;
          run.pausedTurn = { threadId, turnId };
        }
        Object.assign(interruptedAgent, {
          status: 'pending', step: '等待变更确认', threadId: null, turnId: null, toolItems: [],
        });
      }
      run.status = 'awaiting_change';
      run.gate = null;
      run.error = null;
      run.completedAt = null;
      const change = {
        id: randomUUID(), feedback: feedback.trim(), status: 'analyzing',
        createdAt: new Date().toISOString(), decidedAt: null, revision: null,
        restartStage: null, restartOptions: [], analysis: null, error: null,
      };
      run.changes.push(change);
      run.changeAgent = newAgent('change_analysis');
      this.record('adjust', '收到老板反馈，暂停后续工作', null, change.feedback);
      await this.save();
      try {
        if (run.pausedTurn) {
          const { threadId, turnId } = run.pausedTurn;
          await this.client.interrupt(threadId, turnId);
          run.pausedTurn = null;
        }
        await this.launch(run.changeAgent);
        await this.save();
      } catch (error) {
        await this.failChange(error.message);
      }
      return this.snapshot();
    });
  }

  decideChange(runId, changeId, restartStage) {
    return this.enqueue(async () => {
      this.requireConnection();
      const { run } = this;
      const change = this.pendingChange(runId, changeId);
      if (change.localEdit?.status === 'awaiting_confirmation') {
        throw new WorkflowError('请先确认或取消局部修改范围。');
      }
      if (!eligibleRestartStages(run).includes(restartStage)) throw new WorkflowError('请选择已具备前置确认的阶段。', 400);

      const index = stageIds.indexOf(restartStage);
      run.revision += 1;
      Object.assign(change, { status: 'accepted', decidedAt: new Date().toISOString(), revision: run.revision, restartStage });
      run.agents = run.agents.map((agent, position) => (position < index ? agent : resetAgent(agent)));
      run.approvedStages = run.approvedStages.filter((stage) => stageIds.indexOf(stage) < index);
      Object.assign(run, { phase: restartStage, status: 'running', error: null, completedAt: null, handoff: null, changeAgent: null });
      this.record('approval', '变更已确认', restartStage, `第 ${run.revision} 版，从${roles[restartStage].stage}继续`);
      try {
        await this.save();
        await this.advance();
        await this.save();
      } catch (error) {
        await this.fail(error.message);
      }
      return this.snapshot();
    });
  }

  pendingChange(runId, changeId) {
    const { run } = this;
    const change = activeChange(run);
    if (!run || run.id !== runId || run.status !== 'awaiting_change' || !change || change.id !== changeId
      || change.status !== 'awaiting_decision' || run.pausedTurn) {
      throw new WorkflowError('这条变更尚不能确认，请查看当前变更。');
    }
    return change;
  }

  localEditContext(runId, changeId) {
    const { run } = this;
    const change = this.pendingChange(runId, changeId);
    const preview = localEditPreview(run);
    if (!preview) {
      throw new WorkflowError('当前变更无法进行局部修改，请刷新看板。');
    }
    const source = preview.session?.versions.find(({ version }) => version === preview.previewVersion);
    const visual = extractStagePreview(source?.text);
    if (!visual) throw new WorkflowError('找不到可用于局部修改的网页预览。', 404);
    return { run, change, preview, visual };
  }

  scopedOptions(runId, changeId) {
    const { preview, visual } = this.localEditContext(runId, changeId);
    return { baseVersion: preview.previewVersion, targets: localButtonTargets(visual.html), maxWidth: MOBILE_BUTTON_MAX_WIDTH };
  }

  prepareLocalEdit(runId, changeId, targetId) {
    return this.enqueue(async () => {
      const { change, preview, visual } = this.localEditContext(runId, changeId);
      const target = localButtonTargets(visual.html).find(({ id }) => id === targetId);
      if (!target) throw new WorkflowError('请选择此版网页预览中的按钮。', 400);
      if (change.localEdit?.status === 'awaiting_confirmation' && change.localEdit.baseVersion === preview.previewVersion
        && change.localEdit.targetId === target.id) return this.snapshot();
      const localEdit = {
        id: randomUUID(), baseVersion: preview.previewVersion, targetId: target.id, targetLabel: target.label,
        maxWidth: MOBILE_BUTTON_MAX_WIDTH, status: 'awaiting_confirmation',
      };
      change.localEdit = localEdit;
      this.record('adjust', '局部修改范围待确认', 'preview', localEditDescription(localEdit));
      await this.save();
      return this.snapshot();
    });
  }

  clearLocalEdit(runId, changeId, scopeId) {
    return this.enqueue(async () => {
      const change = this.pendingChange(runId, changeId);
      if (change.localEdit?.status !== 'awaiting_confirmation' || change.localEdit.id !== scopeId) {
        throw new WorkflowError('这份局部修改范围已过期，请刷新看板。');
      }
      delete change.localEdit;
      this.record('adjust', '取消局部修改范围', 'preview');
      await this.save();
      return this.snapshot();
    });
  }

  approveLocalEdit(runId, changeId, scopeId) {
    return this.enqueue(async () => {
      const { run, change, preview, visual } = this.localEditContext(runId, changeId);
      const scope = change.localEdit;
      if (scope?.status !== 'awaiting_confirmation' || scope.id !== scopeId || scope.baseVersion !== preview.previewVersion) {
        throw new WorkflowError('这份局部修改范围已过期，请刷新看板。');
      }
      const target = localButtonTargets(visual.html).find(({ id }) => id === scope.targetId);
      if (!target || target.label !== scope.targetLabel) throw new WorkflowError('原版中的按钮已变化，请重新选择范围。');
      let html;
      try {
        html = mobileButtonEmphasis(visual.html, scope.targetId);
      } catch (error) {
        throw new WorkflowError(error.message, 400);
      }
      const displayed = `## 局部修改\n\n${localEditDescription(scope)}`;
      const output = `${displayed}\n\n\`\`\`html\n${html}\n\`\`\``;
      if (!extractStagePreview(output)) throw new WorkflowError('局部修改无法生成可打开的新版。', 400);

      // Publish the finished version and its new preview gate in a single state save.
      const next = structuredClone(run);
      const nextChange = activeChange(next);
      const nextPreview = next.agents.find(({ id }) => id === 'preview');
      const revised = resetAgent(nextPreview);
      const decidedAt = new Date().toISOString();
      const revision = run.revision + 1;
      next.agents[next.agents.indexOf(nextPreview)] = revised;
      saveArtifactVersion(revised, output, revision);
      Object.assign(revised, {
        status: 'completed', step: '局部修改产物已就绪', output: displayed,
        previewVersion: revised.session.versions.at(-1).version, startedAt: decidedAt, completedAt: decidedAt,
      });
      Object.assign(nextChange, {
        status: 'accepted', decidedAt, revision, restartStage: 'preview',
        localEdit: { ...scope, status: 'applied', confirmedAt: decidedAt, version: revised.previewVersion },
      });
      Object.assign(next, {
        revision, error: null, completedAt: null, handoff: null, changeAgent: null,
        approvedStages: next.approvedStages.filter((stage) => stageIds.indexOf(stage) < stageIds.indexOf('preview')),
      });
      revised.artifact = await this.writeArtifact('preview', displayed);
      this.run = next;
      this.record('approval', '局部修改范围已确认', 'preview', localEditDescription(scope));
      this.record('artifact', '局部修改产物已就绪', 'preview', `第 ${scope.baseVersion} 版 → 第 ${revised.previewVersion} 版`);
      this.openGate('preview');
      try {
        await this.save();
      } catch (error) {
        this.run = run;
        await this.writeArtifact('preview', preview.output).catch(() => {});
        throw error;
      }
      return this.snapshot();
    });
  }

  retryStage(runId) {
    return this.enqueue(async () => {
      this.requireConnection();
      const { run } = this;
      if (run?.id !== runId || run?.workflowVersion !== 2 || !['failed', 'interrupted'].includes(run.status)) {
        throw new WorkflowError('当前阶段无需重试，请刷新看板。');
      }
      const index = stageIds.indexOf(run.phase);
      if (index < 0) throw new WorkflowError('找不到可重试的阶段。');
      const agent = resetAgent(run.agents[index]);
      run.agents[index] = agent;
      Object.assign(run, { status: 'running', error: null, completedAt: null, gate: null });
      this.record('agent', '重试此阶段', agent.id, agent.stage);
      try {
        await this.save();
        await this.advance();
        await this.save();
      } catch (error) {
        await this.fail(error.message);
      }
      return this.snapshot();
    });
  }

  async failChange(message) {
    const change = activeChange(this.run);
    if (change?.status !== 'analyzing') return;
    change.status = 'failed';
    change.error = message;
    this.run.changeAgent = null;
    this.record('error', '需求变更分析未完成', null, message);
    await this.save();
  }

  async launch(agent, revision) {
    const write = this.run.workflowVersion === 2 && agent.id === 'implementation';
    let cwd = this.cwd;
    if (write) {
      if (!this.run.approvedStages.includes('preview')) throw new Error('网页版预览尚未确认。');
      const target = await prepareImplementationTarget(this.cwd, this.run.id, this.run.brief);
      cwd = target.absolutePath;
      this.run.projectPath = target.relativePath;
    }
    const designSkill = agent.id === 'design' && this.run.useUiUxProMax === true
      ? await this.requireUiUxProMax() : null;
    const prompt = agent.id === 'change_analysis' ? this.changePrompt() : this.promptFor(agent, revision);
    Object.assign(agent, {
      status: 'running', step: '等待 Codex 响应', threadId: null, turnId: null,
      itemId: null, finalText: '', lastMessage: '',
      startedAt: null, completedAt: null, plan: [], planExplanation: '', toolItems: [], usage: null,
    });
    if (this.run.workflowVersion === 2) await this.save();
    else this.publish();
    const threadId = await this.client.startThread({
      name: agent.name,
      cwd,
      ...(this.run.workflowVersion === 2 ? { write } : {}),
      ...(write && this.run.projectPath === '.' ? { useWorkspaceRoot: true } : {}),
    });
    agent.threadId = threadId;
    agent.turnId = await this.client.startTurn(threadId, prompt, designSkill);
    agent.step = `正在处理${agent.stage}`;
    agent.startedAt = new Date().toISOString();
    agent.attempt = (agent.attempt ?? (revision ? 1 : 0)) + 1;
    this.record('agent', '开始处理阶段', agent.id === 'change_analysis' ? null : agent.id, agent.stage);
    this.publish();
  }

  adjust(id, instruction, runId) {
    return this.enqueue(async () => {
      this.requireConnection();
      if (runId !== undefined && runId !== this.run?.id) {
        throw new WorkflowError('此任务已更新，请刷新后重新提交调整。');
      }
      const agent = this.run?.agents.find((item) => item.id === id);
      if (!agent || !canAdjust(this.run, agent)) throw new WorkflowError('这个 Agent 当前无法接收调整。');
      if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 4000) {
        throw new WorkflowError('请输入 1 到 4,000 字符的调整内容。', 400);
      }
      const text = instruction.trim();
      if (agent.status === 'running') {
        try {
          await this.client.steer(agent.threadId, agent.turnId, text);
        } catch (error) {
          throw new WorkflowError(error.message);
        }
        agent.adjustments.push(text);
        saveInstruction(agent, text);
        agent.step = '已向当前任务发送调整';
        this.record('adjust', '发送运行中调整', id, text);
        await this.save();
        return this.snapshot();
      }
      // Revising a completed output invalidates any approval tied to that version.
      const revision = { previous: agent.output, instruction: text };
      saveInstruction(agent, text, (agent.attempt ?? 1) + 1);
      this.record('adjust', '请求修改产物', id, text);
      this.run.gate = null;
      this.run.status = 'running';
      if (id === 'review') {
        this.run.phase = 'review';
      } else {
        this.run.phase = 'draft';
        const previousReview = this.run.agents[2];
        this.run.agents[2] = {
          ...newAgent('review'), attempt: previousReview.attempt ?? 0,
          session: preserveAgentSession(previousReview),
        };
        if (id === 'layout') this.run.layoutApproved = false;
      }
      agent.output = '';
      agent.artifact = null;
      agent.adjustments.push(text);
      try {
        await this.launch(agent, revision);
        await this.advance();
        await this.save();
      } catch (error) {
        await this.fail(error.message);
      }
      return this.snapshot();
    });
  }

  approve(token, runId) {
    return this.enqueue(async () => {
      const run = this.run;
      if ((runId !== undefined && run?.id !== runId) || typeof token !== 'string'
        || run?.status !== 'awaiting_approval' || !run.gate || run.gate.token !== token) {
        throw new WorkflowError('这个确认已过期，请查看当前阶段。');
      }
      if (run.workflowVersion === 2) {
        this.requireConnection();
        const { id, title } = run.gate;
        run.approvedStages.push(id);
        const event = this.record('approval', `${title}已通过`, id, `第 ${run.revision} 版`);
        if (previewStages.includes(id)) {
          const agent = run.agents.find((item) => item.id === id);
          if (agent?.previewVersion) approveArtifactVersion(agent, agent.previewVersion, event.at);
        }
        run.gate = null;
        run.status = 'running';
        try {
          await this.save();
          await this.advance();
        } catch (error) {
          await this.fail(error.message);
        }
      } else if (run.gate.id === 'layout') {
        this.requireConnection();
        this.record('approval', '布局草稿已确认', 'layout');
        run.layoutApproved = true;
        run.gate = null;
        run.status = 'running';
        try {
          await this.save();
          await this.advance();
        } catch (error) {
          await this.fail(error.message);
        }
      } else {
        const sections = run.agents.map(({ stage, output }) => `## ${stage}\n\n${output}`);
        const output = ['# 前端联调交接', `## 需求\n\n${run.brief}`, ...sections].join('\n\n');
        const artifact = await this.writeArtifact('handoff', output);
        this.record('approval', '联调交接已确认', 'review');
        this.record('artifact', '联调交接稿可下载');
        run.handoff = { artifact, output };
        run.gate = null;
        run.status = 'completed';
        run.completedAt = new Date().toISOString();
      }
      await this.save();
      return this.snapshot();
    });
  }

  openGate(id) {
    if (this.run.gate?.id === id) return;
    this.run.gate = { id, token: randomUUID(), ...gates[id] };
    this.run.status = 'awaiting_approval';
    const agentId = this.run.workflowVersion === 2 ? id : id === 'layout' ? 'layout' : 'review';
    this.record('approval', `等待${gates[id].title}`, agentId);
  }

  async advance() {
    const run = this.run;
    if (run.workflowVersion === 2) {
      await this.advanceStages();
      return;
    }
    if (run.phase === 'review' && run.agents[2].status === 'completed') {
      run.phase = 'handoff';
      this.openGate('handoff');
      return;
    }
    if (run.phase !== 'draft' || run.agents[0].status !== 'completed') return;
    if (!run.layoutApproved) {
      this.openGate('layout');
      return;
    }
    if (run.agents[1].status === 'completed') {
      run.phase = 'review';
      await this.launch(run.agents[2]);
    }
  }

  async advanceStages() {
    const { run } = this;
    if (run.status !== 'running') return;
    let index = stageIds.indexOf(run.phase);
    while (index >= 0 && index < stageIds.length) {
      const agent = run.agents[index];
      run.phase = agent.id;
      if (agent.id === 'handoff' && !run.approvedStages.includes(agent.id)) {
        this.openGate(agent.id);
        return;
      }
      if (agent.status === 'pending') {
        await this.launch(agent);
        return;
      }
      if (agent.status !== 'completed') return;
      if (previewStages.includes(agent.id) && !run.approvedStages.includes(agent.id)) {
        this.openGate(agent.id);
        return;
      }
      index += 1;
    }
    if (index === stageIds.length) {
      const agent = run.agents.at(-1);
      run.handoff = { artifact: agent.artifact, output: agent.output };
      run.status = 'completed';
      run.completedAt = agent.completedAt;
      this.record('artifact', '联调交接稿可下载', 'handoff');
    }
  }

  async completeChange(output) {
    const change = activeChange(this.run);
    try {
      change.analysis = analyzeOutput(output);
    } catch (error) {
      await this.failChange(error instanceof SyntaxError ? '变更 Agent 未返回有效的结构化规则，请重新分析。' : error.message);
      return;
    }
    change.restartOptions = eligibleRestartStages(this.run);
    change.status = 'awaiting_decision';
    this.run.changeAgent = null;
    this.record('adjust', '需求变更分析完成，等待确认从哪一步继续');
    await this.save();
  }

  async completeAgent(agent, output) {
    let displayed = output;
    const implementation = agent.id === 'implementation';
    const preview = previewStages.includes(agent.id);
    const nextVersion = (agent.session?.versions.at(-1)?.version ?? 0) + 1;
    if (preview) {
      const result = extractStagePreview(output);
      if (!result) throw new Error(`${agent.name} 未交付完整的浏览器产物。请重试此阶段。`);
      displayed = result.summary || '请在浏览器中打开此产物。';
    }
    if (implementation) {
      const { run } = this;
      const target = await prepareImplementationTarget(this.cwd, run.id, run.brief);
      const captured = await captureImplementationFiles(target, output, join(this.outputRoot, run.id), nextVersion);
      if (!captured) throw new Error('前端 Agent 未提供可归档的源码文件。请重试此阶段，已有文件会保留。');
      agent.sourceVersions ??= [];
      agent.sourceVersions.push(nextVersion);
    }
    agent.artifact = await this.writeArtifact(agent.id, displayed);
    saveArtifactVersion(agent, output, preview ? this.run.revision : undefined);
    agent.output = displayed;
    if (preview) agent.previewVersion = nextVersion;
    Object.assign(agent, { status: 'completed', step: '产物已就绪', completedAt: new Date().toISOString(), toolItems: [] });
    this.record('artifact', '产物已就绪', agent.id, agent.stage);
    if (this.run.workflowVersion === 2) await this.save();
    await this.advance();
    await this.save();
  }

  async onNotification({ method, params = {} }) {
    const turnId = params.turnId ?? params.turn_id ?? params.turn?.id;
    const threadId = params.threadId ?? params.thread_id;
    if (!this.run || !turnId) return;
    if (this.run.pausedTurn?.turnId === turnId) {
      if (method === 'turn/completed' && (!threadId || threadId === this.run.pausedTurn.threadId)) {
        this.run.pausedTurn = null;
        await this.save();
      }
      return;
    }
    const agent = this.run.changeAgent?.turnId === turnId
      ? this.run.changeAgent
      : this.run.agents.find((item) => item.turnId === turnId);
    if (!agent || (threadId && threadId !== agent.threadId)) return;

    if (method === 'thread/tokenUsage/updated' || method === 'thread/token_usage/updated') {
      if (updateCodexUsage(agent, params)) {
        if (agent.status === 'completed') await this.save();
        else this.publish();
      }
      return;
    }
    if (!activeRun(this.run) || agent.status !== 'running') return;
    if (method === 'turn/plan/updated') {
      updateCodexPlan(agent, params);
    } else if (method === 'item/agentMessage/delta') {
      if (!saveVisibleMessage(agent, method, params)) return;
      const itemId = params.itemId ?? params.item_id;
      if (agent.itemId !== itemId) agent.output = '';
      agent.itemId = itemId;
      agent.output += params.delta;
    } else if (method === 'item/completed' && params.item?.type === 'agentMessage') {
      saveVisibleMessage(agent, method, params);
      const { text, phase } = params.item;
      if (typeof text === 'string' && text.trim() && phase !== 'commentary') {
        agent.lastMessage = text;
        if (phase === 'final_answer' || phase === 'finalAnswer') agent.finalText = text;
        agent.output = text;
      }
    } else if (method === 'item/started' || method === 'item/completed') {
      const tool = updateCodexTools(agent, method, params.item);
      if (!tool) return;
      this.record('tool', tool.label, agent.id === 'change_analysis' ? null : agent.id);
    } else if (method === 'turn/completed') {
      const turn = params.turn;
      if (turn.status !== 'completed') {
        const message = `${agent.name} ${turn.error?.message ?? '未完成，请重试。'}`;
        if (agent.id === 'change_analysis') await this.failChange(message);
        else await this.fail(message);
        return;
      }
      const messages = (turn.items ?? []).filter((item) => item.type === 'agentMessage');
      for (const item of messages) saveVisibleMessage(agent, 'item/completed', { item });
      const finalMessages = messages.filter((item) => item.phase !== 'commentary');
      const output = agent.finalText || finalMessages.at(-1)?.text || agent.lastMessage;
      if (!output?.trim()) {
        const message = `${agent.name} 完成运行，但没有返回可用产物。`;
        if (agent.id === 'change_analysis') await this.failChange(message);
        else await this.fail(message);
        return;
      }
      if (agent.id === 'change_analysis') await this.completeChange(output);
      else await this.completeAgent(agent, output);
      return;
    } else {
      return;
    }
    this.publish();
  }

  async fail(message, status = 'failed') {
    if (!activeRun(this.run)) return;
    this.run.status = status;
    this.run.completedAt = new Date().toISOString();
    this.run.error = message;
    this.run.gate = null;
    this.record('error', status === 'interrupted' ? '任务中断' : '任务未完成', null, message);
    const running = this.run.agents.filter((agent) => agent.status === 'running');
    for (const agent of running) {
      agent.status = 'failed';
      agent.step = '任务中断';
      agent.completedAt = this.run.completedAt;
      agent.toolItems = [];
    }
    await this.save();
    await Promise.allSettled(running.filter((agent) => agent.turnId).map((agent) => (
      this.client.interrupt(agent.threadId, agent.turnId)
    )));
  }

  async writeArtifact(name, output) {
    const dir = join(this.outputRoot, this.run.id);
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${name}.md`);
    await writeFile(path, `${output.trim()}\n`, { mode: 0o600 });
    return artifactUrl(this.run.id, name);
  }

  async artifactPath(name, runId = this.run?.id) {
    const run = runId === this.run?.id ? this.run : await this.history.read(runId);
    const artifact = name === 'handoff' ? run?.handoff?.artifact : run?.agents.find((agent) => agent.id === name)?.artifact;
    return artifact ? join(this.outputRoot, run.id, `${name}.md`) : null;
  }

  async implementationSource(runId, version) {
    const agent = await this.findAgent(runId, 'implementation');
    return agent?.sourceVersions?.includes(version)
      ? join(this.outputRoot, runId, `implementation-v${version}.tar.gz`)
      : null;
  }
}
