import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

import { extractPreviewHtml } from './preview-output.mjs';
import { BoardWorkflow } from './workflow.mjs';

class FakeCodex extends EventEmitter {
  threads = new Map();
  threadOptions = new Map();
  turns = [];
  steers = [];
  interrupts = [];
  skillRequests = [];
  skill = null;

  async connect() {
    return { ready: true, message: '测试连接' };
  }

  async startThread(options) {
    const threadId = `thread-${this.threads.size + 1}`;
    this.threads.set(threadId, options.name);
    this.threadOptions.set(threadId, options);
    return threadId;
  }

  async findSkill(name) {
    this.skillRequests.push(name);
    return this.skill;
  }

  async startTurn(threadId, text, skill) {
    const turnId = `turn-${this.turns.length + 1}`;
    this.turns.push({ threadId, turnId, text, skill });
    return turnId;
  }

  async steer(threadId, turnId, text) {
    this.steers.push({ threadId, turnId, text });
  }

  async interrupt(threadId, turnId) {
    this.interrupts.push({ threadId, turnId });
  }

  turnFor(name) {
    const turn = this.turns.findLast(({ threadId }) => this.threads.get(threadId) === name);
    assert.ok(turn, `找不到 Agent 的运行记录：${name}`);
    return turn;
  }

  notify({ threadId, turnId }, method, params) {
    this.emit('notification', { method, params: { threadId, turnId, ...params } });
  }

  stream(turn, delta) {
    this.notify(turn, 'item/agentMessage/delta', { itemId: `${turn.turnId}-message`, delta });
  }

  finish(turn, text) {
    const { threadId, turnId } = turn;
    this.emit('notification', {
      method: 'item/completed',
      params: {
        threadId,
        turnId,
        item: { type: 'agentMessage', id: `${turnId}-message`, text, phase: 'final_answer' },
      },
    });
    this.emit('notification', {
      method: 'turn/completed',
      params: { threadId, turn: { id: turnId, status: 'completed', items: [] } },
    });
  }
}

async function createWorkflow(t) {
  const outputRoot = await mkdtemp(join(tmpdir(), 'codex-board-test-'));
  const codex = new FakeCodex();
  const workflow = new BoardWorkflow(codex, { cwd: outputRoot, outputRoot });
  t.after(async () => {
    await workflow.queue;
    await rm(outputRoot, { recursive: true, force: true });
  });
  await workflow.init();
  return { codex, outputRoot, workflow };
}

async function waitFor(condition, message) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const result = await condition();
    if (result) return result;
    await delay(10);
  }
  assert.fail(message);
}

function agent(workflow, id) {
  return workflow.snapshot().run.agents.find((entry) => entry.id === id);
}

function gate(workflow, id) {
  const current = workflow.snapshot().run.gate;
  return current?.id === id ? current : null;
}

async function startDrafts(workflow, codex) {
  await workflow.start('设计客户搜索页，移动端单列。', { legacy: true });
  await waitFor(() => codex.turns.length === 2, '两项草稿工作应在收到任何完成事件前开始');
  return {
    layout: codex.turnFor(agent(workflow, 'layout').name),
    interaction: codex.turnFor(agent(workflow, 'interaction').name),
  };
}

test('按 Codex App Server 通知显示实际计划、用量和工具状态', async (t) => {
  const { codex, workflow } = await createWorkflow(t);
  const { layout } = await startDrafts(workflow, codex);
  const plan = [
    { step: '检查布局', status: 'inProgress' },
    { step: '完成草稿', status: 'pending' },
  ];
  codex.notify(layout, 'turn/plan/updated', { explanation: '先核对现有项目，再画页面草稿。', plan });
  const tokenCounts = { totalTokens: 100, inputTokens: 80, cachedInputTokens: 40, outputTokens: 20, reasoningOutputTokens: 5 };
  const lastTokenCounts = { totalTokens: 90, inputTokens: 70, cachedInputTokens: 10, outputTokens: 20, reasoningOutputTokens: 2 };
  codex.notify(layout, 'thread/tokenUsage/updated', {
    tokenUsage: { total: tokenCounts, last: lastTokenCounts, modelContextWindow: 200 },
  });
  const item = {
    id: 'command-1', type: 'commandExecution', command: 'rg --files', cwd: '/tmp',
    processId: null, commandActions: [], aggregatedOutput: null,
    exitCode: null, durationMs: null, status: 'inProgress',
  };
  codex.notify(layout, 'item/started', { item });
  await waitFor(() => agent(workflow, 'layout').activeTools.length, '运行中的工具应显示在布局 Agent 内');
  assert.deepEqual(agent(workflow, 'layout').plan, plan);
  assert.equal(agent(workflow, 'layout').planExplanation, '先核对现有项目，再画页面草稿。');
  assert.equal(agent(workflow, 'layout').step, '检查布局');
  assert.deepEqual(agent(workflow, 'layout').usage, {
    totalTokens: 100, inputTokens: 80, outputTokens: 20, cachedInputTokens: 40,
    reasoningOutputTokens: 5, contextWindow: 200, contextTokens: 90, contextFreePercent: 55,
  });
  assert.deepEqual(agent(workflow, 'layout').activeTools, ['检查项目文件']);
  assert.deepEqual(agent(workflow, 'interaction').activeTools, []);

  codex.notify(layout, 'item/completed', {
    item: { ...item, status: 'completed', exitCode: 0, durationMs: 12, aggregatedOutput: 'README.md' },
  });
  await waitFor(() => !agent(workflow, 'layout').activeTools.length, '完成的工具不应仍显示为运行中');
  const tools = workflow.snapshot().run.activity.filter(({ kind }) => kind === 'tool');
  assert.deepEqual(tools.map(({ agentId, label }) => [agentId, label]), [
    ['layout', '开始检查项目文件'], ['layout', '检查项目文件完成'],
  ]);
});

test('布局与交互并行，走查和交付分别等待两次确认', async (t) => {
  const { codex, outputRoot, workflow } = await createWorkflow(t);
  const { layout, interaction } = await startDrafts(workflow, codex);

  codex.stream(layout, '正在梳理移动端布局');
  await waitFor(
    () => agent(workflow, 'layout').output.includes('正在梳理移动端布局'),
    '布局输出应在 Agent 完成前显示',
  );
  codex.finish(layout, '# 布局草稿\n移动端单列');
  const layoutGate = await waitFor(() => gate(workflow, 'layout'), '布局草稿完成后应出现确认点');
  assert.ok(agent(workflow, 'layout').artifact);
  const firstRunId = workflow.snapshot().run.id;
  const runDirectory = join(outputRoot, firstRunId);
  assert.match(await readFile(join(runDirectory, 'layout.md'), 'utf8'), /移动端单列/u);
  assert.equal(agent(workflow, 'interaction').status, 'running');
  assert.equal(codex.turns.length, 2);

  await workflow.approve(layoutGate.token);
  assert.equal(codex.turns.length, 2, '交互稿仍在运行时不可启动走查');
  codex.finish(interaction, '# 交互与数据\n空数据提供提示');
  await waitFor(() => codex.turns.length === 3, '布局已确认且两份草稿齐备后应启动走查');

  const review = codex.turnFor(agent(workflow, 'review').name);
  codex.finish(review, '# 联调验收点\n验证空搜索结果');
  const handoffGate = await waitFor(() => gate(workflow, 'handoff'), '走查完成后应等待交付确认');
  assert.equal(workflow.snapshot().run.handoff, null);
  const handoffPath = join(runDirectory, 'handoff.md');
  await assert.rejects(readFile(handoffPath), { code: 'ENOENT' });
  assert.equal(await workflow.artifactPath('handoff', firstRunId), null);

  await workflow.adjust('review', '请补充验证错误提示的步骤');
  await waitFor(() => codex.turns.length === 4, '交接前应允许修改走查结果');
  await assert.rejects(workflow.approve(handoffGate.token));
  await assert.rejects(readFile(handoffPath), { code: 'ENOENT' });
  assert.equal(await workflow.artifactPath('handoff', firstRunId), null);
  const reviewRevision = codex.turnFor(agent(workflow, 'review').name);
  codex.finish(reviewRevision, '# 联调验收点\n分别验证空搜索结果和错误提示');
  const updatedHandoffGate = await waitFor(() => gate(workflow, 'handoff'), '修改后应重新等待交接确认');
  assert.notEqual(updatedHandoffGate.token, handoffGate.token);
  await workflow.approve(updatedHandoffGate.token);
  const { run } = workflow.snapshot();
  assert.equal(run.status, 'completed');
  assert.equal(run.handoff.artifact, `/api/runs/${firstRunId}/artifacts/handoff`);
  assert.match(await readFile(handoffPath, 'utf8'), /分别验证空搜索结果和错误提示/u);

  const milestoneLabels = run.activity.filter(({ kind }) => ['artifact', 'approval'].includes(kind)).map(({ label }) => label);
  assert.deepEqual(milestoneLabels, [
    '产物已就绪', '等待确认布局草稿', '布局草稿已确认', '产物已就绪', '产物已就绪',
    '等待确认联调交接', '产物已就绪', '等待确认联调交接', '联调交接已确认', '联调交接稿可下载',
  ]);

  await workflow.start('设计设置页。', { legacy: true });
  const newRunId = workflow.snapshot().run.id;
  assert.notEqual(newRunId, firstRunId);
  const [archived] = await workflow.history.list();
  assert.equal(archived.id, firstRunId);
  assert.equal(archived.status, 'completed');
  assert.equal(archived.artifactCount, 4);
  const saved = await workflow.readHistory(firstRunId);
  assert.deepEqual(saved.activity.map(({ label }) => label), run.activity.map(({ label }) => label));
  assert.equal(saved.handoff.artifact, run.handoff.artifact);
  assert.equal(await workflow.artifactPath('handoff', firstRunId), handoffPath);
  assert.equal(await workflow.artifactPath('handoff', newRunId), null);

  codex.finish(layout, '# 迟到的旧布局');
  const newLayout = codex.turnFor(agent(workflow, 'layout').name);
  codex.stream(newLayout, '正在设计设置页');
  await waitFor(() => agent(workflow, 'layout').output === '正在设计设置页', '新任务应正常接收新回合流式输出');
  assert.equal(agent(workflow, 'layout').status, 'running');
  assert.equal(gate(workflow, 'layout'), null);
  assert.match(await readFile(join(runDirectory, 'layout.md'), 'utf8'), /移动端单列/u);
});

test('运行中调整送到现有回合，重做后的布局需要重新确认', async (t) => {
  const { codex, workflow } = await createWorkflow(t);
  const { layout, interaction } = await startDrafts(workflow, codex);

  const instruction = '补上无权限时的页面状态';
  await workflow.adjust('interaction', instruction);
  assert.deepEqual(codex.steers, [{
    threadId: interaction.threadId,
    turnId: interaction.turnId,
    text: instruction,
  }]);
  assert.equal(codex.turns.length, 2, '运行中调整沿用原回合');

  codex.finish(layout, '# 初版布局');
  codex.finish(interaction, '# 交互与数据');
  const oldGate = await waitFor(() => gate(workflow, 'layout'), '应有初版的布局确认点');
  assert.equal(codex.turns.length, 2, '两份草稿齐备后仍须等布局确认');

  await workflow.adjust('layout', '移动端分组改用可展开列表');
  await waitFor(() => codex.turns.length === 3, '已完成的布局修改应启动新回合');
  assert.notEqual(gate(workflow, 'layout')?.token, oldGate.token);
  const layoutRevision = codex.turnFor(agent(workflow, 'layout').name);
  assert.notEqual(layoutRevision.turnId, layout.turnId);
  codex.finish(layoutRevision, '# 第二版布局');
  const newGate = await waitFor(() => gate(workflow, 'layout'), '修订版布局应产生新的确认点');
  assert.notEqual(newGate.token, oldGate.token);
  await assert.rejects(workflow.approve(oldGate.token));
  assert.equal(codex.turns.length, 3, '旧确认不能启动走查');
  assert.equal(gate(workflow, 'layout')?.token, newGate.token);

  await workflow.approve(newGate.token);
  await waitFor(() => codex.turns.length === 4, '确认修订版布局后才启动走查');
});

test('会话保留流式过程和通过的调整，布局重做后仍可回看走查旧版', async (t) => {
  const { codex, workflow } = await createWorkflow(t);
  const { layout, interaction } = await startDrafts(workflow, codex);
  const runId = workflow.snapshot().run.id;
  const initialRevision = agent(workflow, 'layout').sessionRevision;
  const progress = { type: 'agentMessage', id: 'commentary-1', phase: 'commentary', text: '' };
  codex.notify(layout, 'item/started', { item: progress });
  codex.notify(layout, 'item/agentMessage/delta', { itemId: progress.id, delta: '正在检查' });
  codex.notify(layout, 'item/agentMessage/delta', { itemId: progress.id, delta: '现有布局' });
  await waitFor(async () => {
    const session = await workflow.agentSession(runId, 'layout');
    return session?.messages.some(({ text }) => text === '正在检查现有布局');
  }, '会话应合并同一消息的多个流式片段');
  assert.ok(agent(workflow, 'layout').sessionRevision > initialRevision);
  codex.notify(layout, 'item/completed', { item: { ...progress, text: '现有布局已检查。' } });
  await workflow.adjust('layout', '请补充键盘导航。', runId);
  codex.finish(layout, '# 布局第一版');
  codex.finish(interaction, '# 交互与数据');
  const layoutGate = await waitFor(() => gate(workflow, 'layout'), '首版布局应等待确认');

  const layoutSession = await workflow.agentSession(runId, 'layout');
  const progressMessages = layoutSession.messages.filter(({ kind }) => kind === 'progress');
  assert.deepEqual(progressMessages.map(({ text, attempt }) => [text, attempt]), [['现有布局已检查。', 1]]);
  assert.ok(layoutSession.messages.some(({ kind, text }) => kind === 'instruction' && text === '请补充键盘导航。'));
  assert.ok(layoutSession.messages.some(({ kind, text }) => kind === 'final' && text === '# 布局第一版'));
  const [layoutVersion] = layoutSession.versions;
  assert.equal(layoutVersion.artifact, `/api/runs/${runId}/agents/layout/versions/${layoutVersion.version}`);
  assert.equal((await workflow.artifactVersion(runId, 'layout', layoutVersion.version)).text, '# 布局第一版');
  assert.equal(await workflow.artifactVersion(runId, 'handoff', 1), null);

  await workflow.approve(layoutGate.token);
  const review = codex.turnFor(agent(workflow, 'review').name);
  codex.finish(review, '# 走查第一版');
  const oldHandoff = await waitFor(() => gate(workflow, 'handoff'), '首版走查应等待交付确认');
  const [reviewVersion] = (await workflow.agentSession(runId, 'review')).versions;

  await workflow.adjust('layout', '更新移动端布局。', runId);
  assert.equal((await workflow.artifactVersion(runId, 'review', reviewVersion.version)).text, '# 走查第一版');
  await assert.rejects(workflow.approve(oldHandoff.token));
  assert.equal(await workflow.artifactPath('handoff', runId), null);
  const newLayout = codex.turnFor(agent(workflow, 'layout').name);
  codex.finish(newLayout, '# 布局第二版');
  const newLayoutGate = await waitFor(() => gate(workflow, 'layout'), '第二版布局需要重新确认');
  await workflow.approve(newLayoutGate.token);
  const newReview = codex.turnFor(agent(workflow, 'review').name);
  assert.notEqual(newReview.turnId, review.turnId);
  codex.finish(newReview, '# 走查第二版');
  const newHandoff = await waitFor(() => gate(workflow, 'handoff'), '第二版走查需要重新确认交付');
  await workflow.approve(newHandoff.token);
  await workflow.start('设计设置页。', { legacy: true });

  const archivedSession = await workflow.agentSession(runId, 'review');
  const versions = archivedSession.versions.toSorted((left, right) => left.version - right.version);
  assert.deepEqual(versions.map(({ text }) => text), ['# 走查第一版', '# 走查第二版']);
  assert.deepEqual(archivedSession.messages.filter(({ kind }) => kind === 'final').map(({ attempt }) => attempt), [1, 2]);
  assert.equal((await workflow.artifactVersion(runId, 'layout', layoutVersion.version)).text, '# 布局第一版');
  assert.equal(await workflow.artifactVersion(runId, 'review', versions.length + 1), null);
});

const fiveStages = ['plan', 'design', 'preview', 'implementation', 'handoff'];

function finishStage(codex, workflow, id, output) {
  const turn = codex.turnFor(agent(workflow, id).name);
  codex.finish(turn, output);
  return turn;
}

function htmlArtifact(title) {
  return [
    `# ${title}`,
    '',
    '```html',
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><button>计算</button></body></html>`,
    '```',
  ].join('\n');
}

async function startDesign(workflow, codex, brief = '设计平分账单。') {
  await workflow.start(brief);
  await waitFor(() => codex.turns.length === 1, '只应先启动项目策划');
  finishStage(codex, workflow, 'plan', '# 项目策划\n按人数平分，精确到分。');
  await waitFor(() => codex.turns.length === 2, '项目策划完成后应自动启动设计');
}

const changeAnalysis = {
  rules: [{ oldRule: '所有参与人员平分', newRule: '只选择部分人员分账' }],
  pages: ['参与人员选择页', '分账结果页'],
  interfaces: ['分账请求增加 selectedParticipantIds'],
  recommendedStage: 'plan',
  reason: '参加分账的人由固定名单改为主动选择。',
};

test('单次输入依次流转五个阶段，三个确认点都阻止开始后续工作', async (t) => {
  const { codex, outputRoot, workflow } = await createWorkflow(t);
  const brief = '设计平分账单，支持桌面端和手机端。';
  await startDesign(workflow, codex, brief);
  const { run } = workflow.snapshot();
  assert.equal(run.workflowVersion, 2);
  assert.equal(run.revision, 1);
  assert.equal(run.brief, brief);
  assert.deepEqual(run.agents.map(({ id }) => id), fiveStages);
  assert.equal(run.useUiUxProMax, undefined);
  assert.deepEqual(codex.skillRequests, []);
  assert.equal(codex.turnFor(agent(workflow, 'design').name).skill, null);
  assert.match(codex.turnFor(agent(workflow, 'design').name).text, /按人数平分/u);

  finishStage(codex, workflow, 'design', htmlArtifact('桌面和手机设计图'));
  const design = await waitFor(() => gate(workflow, 'design'), '设计图需要确认');
  assert.equal(codex.turns.length, 2);
  assert.equal(agent(workflow, 'preview').status, 'pending');
  await assert.rejects(workflow.approve('irrelevant-token'));
  await workflow.approve(design.token);
  await waitFor(() => codex.turns.length === 3, '确认设计图后才可制作网页预览');
  assert.match(codex.turnFor(agent(workflow, 'preview').name).text, /桌面和手机设计图/u);

  finishStage(codex, workflow, 'preview', htmlArtifact('可操作网页预览'));
  const preview = await waitFor(() => gate(workflow, 'preview'), '网页预览需要确认');
  assert.equal(codex.turns.length, 3);
  assert.equal(agent(workflow, 'implementation').status, 'pending');
  await assert.rejects(workflow.approve(design.token));
  await assert.rejects(lstat(join(outputRoot, 'frontend-deliverables')), { code: 'ENOENT' });
  assert.match((await workflow.artifactVersion(run.id, 'preview', 1)).text, /可操作网页预览/u);
  await workflow.approve(preview.token);
  await waitFor(() => codex.turns.length === 4, '确认网页预览后才可写前端项目');
  assert.match(codex.turnFor(agent(workflow, 'implementation').name).text, /可操作网页预览/u);

  const implementation = codex.turnFor(agent(workflow, 'implementation').name);
  const { cwd: implementationDirectory } = codex.threadOptions.get(implementation.threadId);
  await writeFile(join(implementationDirectory, 'bill.js'), 'export const route = "/split";\n');
  codex.finish(implementation, '# 前端实现说明\n预留分账接口。\n\n```files\nbill.js\n```');
  const handoff = await waitFor(() => gate(workflow, 'handoff'), '实施后需要明确确认交接');
  assert.equal(codex.turns.length, 4);
  assert.equal(agent(workflow, 'handoff').status, 'pending');
  assert.equal(workflow.snapshot().run.handoff, null);
  assert.equal(await workflow.artifactPath('handoff', run.id), null);
  assert.deepEqual(
    [...codex.threadOptions.entries()].filter(([, options]) => options.write).map(([threadId]) => threadId),
    [implementation.threadId],
    '只有确认网页预览后的正式实现 Agent 有项目写入模式',
  );
  await workflow.approve(handoff.token);
  await waitFor(() => codex.turns.length === 5, '确认交接后才开始整理交接稿');
  finishStage(codex, workflow, 'handoff', '# 联调交接\n用100元验证分摊结果。');
  await waitFor(() => workflow.snapshot().run.status === 'completed', '交接稿产出后完成流程');
  assert.match(await readFile(await workflow.artifactPath('handoff', run.id), 'utf8'), /用100元验证/u);
  const archived = await waitFor(() => workflow.readHistory(run.id), '项目应归档');
  assert.equal(archived.revision, 1);
  assert.equal(archived.agents.filter(({ artifact }) => artifact).length, fiveStages.length);
  assert.equal((await workflow.history.list())[0].artifactCount, fiveStages.length);

  await workflow.start('另一个项目，设计个人设置页。');
  assert.notEqual(workflow.snapshot().run.id, run.id);
  assert.match((await workflow.artifactVersion(run.id, 'preview', 1)).text, /可操作网页预览/u);
  const [archivedPreview] = (await workflow.agentSession(run.id, 'preview')).versions;
  assert.equal(archivedPreview.preview.url, `/api/runs/${run.id}/previews/preview/1`);
  const [archivedImplementation] = (await workflow.agentSession(run.id, 'implementation')).versions;
  assert.equal(archivedImplementation.source, true);
  assert.ok((await lstat(await workflow.implementationSource(run.id, 1))).isFile());
});

test('中途暂停处理反馈，确认回退阶段前不继续，保持过期确认和旧版产物独立', async (t) => {
  const { codex, workflow } = await createWorkflow(t);
  await startDesign(workflow, codex);
  finishStage(codex, workflow, 'design', htmlArtifact('原设计图'));
  const firstDesign = await waitFor(() => gate(workflow, 'design'), '应等待确认原设计图');
  await workflow.approve(firstDesign.token);
  await waitFor(() => codex.turns.length === 3, '原设计确认后开始旧预览');
  const interruptedPreview = codex.turnFor(agent(workflow, 'preview').name);
  const runId = workflow.snapshot().run.id;
  const feedback = '老板想从全部人参与改成选择部分人参与分账。';
  await assert.rejects(workflow.submitChange('outdated-run', feedback));
  await workflow.submitChange(runId, feedback);
  await waitFor(() => codex.turns.length === 4, '收到变更后只应启动变更分析');
  assert.deepEqual(codex.interrupts, [{
    threadId: interruptedPreview.threadId,
    turnId: interruptedPreview.turnId,
  }]);
  const changeTurn = codex.turnFor('需求变更 Agent');
  assert.ok(!codex.threadOptions.get(changeTurn.threadId).write);
  assert.match(changeTurn.text, /老板想从全部人参与/u);
  assert.equal(workflow.snapshot().run.status, 'awaiting_change');
  assert.equal(workflow.snapshot().run.changes.at(-1).status, 'analyzing');

  codex.finish(interruptedPreview, htmlArtifact('失效的预览'));
  codex.finish(changeTurn, JSON.stringify(changeAnalysis));
  const changed = await waitFor(() => {
    const change = workflow.snapshot().run.changes.at(-1);
    return change.status === 'awaiting_decision' && change;
  }, '分析旧新规则、页面和接口后应等待用户决定');
  assert.equal(workflow.snapshot().run.revision, 1);
  assert.deepEqual(changed.analysis, changeAnalysis);
  assert.equal(codex.turns.length, 4, '分析完成不可自行重启');
  assert.equal(await workflow.artifactVersion(runId, 'preview', 1), null);
  await assert.rejects(workflow.approve(firstDesign.token));
  await assert.rejects(workflow.decideChange(runId, changed.id, 'handoff'));
  assert.equal(codex.turns.length, 4);

  await workflow.decideChange(runId, changed.id, 'design');
  await waitFor(() => codex.turns.length === 5, '从用户选择的设计阶段继续');
  const revised = workflow.snapshot().run;
  assert.equal(revised.revision, 2);
  assert.equal(revised.phase, 'design');
  assert.equal(revised.changes.at(-1).status, 'accepted');
  assert.equal(revised.changes.at(-1).restartStage, 'design');
  assert.equal(revised.changes.at(-1).revision, 2);
  assert.match(codex.turnFor(agent(workflow, 'design').name).text, /只选择部分人员分账/u);
  await assert.rejects(workflow.decideChange(runId, changed.id, 'plan'));
  assert.equal(codex.turns.length, 5, '同一变更不可审批多次');
  assert.match((await workflow.artifactVersion(runId, 'plan', 1)).text, /按人数平分/u);
  assert.match((await workflow.artifactVersion(runId, 'design', 1)).text, /原设计图/u);

  finishStage(codex, workflow, 'design', htmlArtifact('选择部分人员的新设计图'));
  const revisitedGate = await waitFor(() => gate(workflow, 'design'), '改版设计应重新确认');
  assert.notEqual(revisitedGate.token, firstDesign.token);
  await assert.rejects(workflow.approve(firstDesign.token));
  assert.equal(codex.turns.length, 5);
  const designVersions = (await workflow.agentSession(runId, 'design')).versions;
  assert.equal(designVersions.length, 2);
  assert.match((await workflow.artifactVersion(runId, 'design', 2)).text, /选择部分人员的新设计图/u);
});

test('在设计确认点收到变更后，重开也只恢复待决策记录', async (t) => {
  const { codex, outputRoot, workflow } = await createWorkflow(t);
  await startDesign(workflow, codex);
  finishStage(codex, workflow, 'design', htmlArtifact('待确认设计稿'));
  const obsolete = await waitFor(() => gate(workflow, 'design'), '初版设计应有确认点');
  const runId = workflow.snapshot().run.id;
  await workflow.submitChange(runId, '老板要求先选择参与分账的人。');
  await assert.rejects(workflow.approve(obsolete.token));
  codex.finish(codex.turnFor('需求变更 Agent'), JSON.stringify(changeAnalysis));
  await waitFor(async () => {
    const stored = JSON.parse(await readFile(join(outputRoot, 'state.json'), 'utf8'));
    return stored.changes.at(-1).status === 'awaiting_decision';
  }, '待决定的需求规则需落盘');
  const pending = workflow.snapshot().run.changes.at(-1);

  const offlineCodex = new FakeCodex();
  const restarted = new BoardWorkflow(offlineCodex, { cwd: outputRoot, outputRoot });
  await restarted.init();
  assert.equal(restarted.snapshot().run.status, 'awaiting_change');
  assert.equal(restarted.snapshot().run.gate, null);
  assert.deepEqual(restarted.snapshot().run.changes.at(-1), pending);
  assert.equal(offlineCodex.turns.length, 0, '重启后也必须等待用户选阶段');
  await assert.rejects(restarted.approve(obsolete.token));
  await restarted.decideChange(runId, pending.id, 'plan');
  await waitFor(() => offlineCodex.turns.length === 1, '批准后才可重做项目策划');
  assert.match(offlineCodex.turnFor(agent(restarted, 'plan').name).text, /只选择部分人员分账/u);
});

test('局部修改范围需要独立确认，随后只生成手机按钮样式新版并仍等待确认网页预览', async (t) => {
  const { codex, outputRoot, workflow } = await createWorkflow(t);
  const brief = '设计可在手机上操作的贪吃蛇。';
  await startDesign(workflow, codex, brief);
  const runId = workflow.snapshot().run.id;
  finishStage(codex, workflow, 'design', htmlArtifact('桌面和手机设计图'));
  const design = await waitFor(() => gate(workflow, 'design'), '设计图需要先确认');
  await workflow.approve(design.token, runId);
  const oldPreview = htmlArtifact('可操作网页预览').replace('<button>计算</button>', [
    '<button id="rewind" disabled>回溯</button><button id="pause">暂停</button>',
    '<script>document.getElementById("pause").onclick = () => window.paused = true;</script>',
  ].join(''));
  finishStage(codex, workflow, 'preview', oldPreview);
  const initialGate = await waitFor(() => gate(workflow, 'preview'), '初版网页预览需要确认');
  const oldDesignVersion = await workflow.artifactVersion(runId, 'design', 1);
  await workflow.submitChange(runId, '手机端的回溯按钮再醒目一点');
  codex.finish(codex.turnFor('需求变更 Agent'), JSON.stringify({
    rules: [{ oldRule: '手机端按钮使用基础样式', newRule: '增加手机端回溯按钮的视觉强调' }],
    pages: ['手机端游戏页'], interfaces: [], recommendedStage: 'design', reason: '反馈只涉及移动端视觉呈现。',
  }));
  const change = await waitFor(() => {
    const pending = workflow.snapshot().run.changes.at(-1);
    return pending.status === 'awaiting_decision' && pending;
  }, '变更分析后应等待决定');
  assert.equal(change.localEditAvailable, true);
  assert.deepEqual(workflow.scopedOptions(runId, change.id), {
    baseVersion: 1, targets: [{ id: 'rewind', label: '回溯' }, { id: 'pause', label: '暂停' }], maxWidth: 720,
  });
  await assert.rejects(workflow.prepareLocalEdit(runId, change.id, 'missing'), { status: 400 });
  await workflow.prepareLocalEdit(runId, change.id, 'pause');
  const discarded = workflow.snapshot().run.changes.at(-1).localEdit;
  await assert.rejects(workflow.clearLocalEdit(runId, change.id, 'stale-scope'), { status: 409 });
  await workflow.clearLocalEdit(runId, change.id, discarded.id);
  await workflow.prepareLocalEdit(runId, change.id, 'rewind');
  const scope = workflow.snapshot().run.changes.at(-1).localEdit;
  assert.deepEqual(scope, {
    id: scope.id, baseVersion: 1, targetId: 'rewind', targetLabel: '回溯', maxWidth: 720, status: 'awaiting_confirmation',
  });
  assert.equal(await workflow.artifactVersion(runId, 'preview', 2), null);
  assert.equal(workflow.snapshot().run.revision, 1);
  await assert.rejects(workflow.decideChange(runId, change.id, 'preview'), { status: 409 });
  await assert.rejects(workflow.approve(initialGate.token, runId), { status: 409 });
  await assert.rejects(workflow.approveLocalEdit(runId, change.id, discarded.id), { status: 409 });
  assert.equal(codex.turns.length, 4, '确认局部范围前只能运行已有分析');

  const restartedCodex = new FakeCodex();
  const restarted = new BoardWorkflow(restartedCodex, { cwd: outputRoot, outputRoot });
  await restarted.init();
  assert.deepEqual(restarted.snapshot().run.changes.at(-1).localEdit, scope);
  const confirmed = await Promise.allSettled([
    restarted.approveLocalEdit(runId, change.id, scope.id),
    restarted.approveLocalEdit(runId, change.id, scope.id),
  ]);
  assert.deepEqual(confirmed.map(({ status }) => status), ['fulfilled', 'rejected']);
  const result = restarted.snapshot().run;
  assert.equal(result.status, 'awaiting_approval');
  assert.equal(result.gate.id, 'preview');
  assert.notEqual(result.gate.token, initialGate.token);
  assert.equal(result.revision, 2);
  assert.deepEqual(result.approvedStages, ['design']);
  assert.equal(result.changes.at(-1).localEdit.version, 2);
  assert.equal(result.changes.at(-1).localEdit.status, 'applied');
  assert.equal(agent(restarted, 'implementation').status, 'pending');
  assert.equal(restartedCodex.turns.length, 0, '确定的局部样式无需重新运行 Agent');
  assert.deepEqual(await restarted.artifactVersion(runId, 'design', 1), oldDesignVersion);
  assert.equal((await restarted.artifactVersion(runId, 'preview', 1)).text, oldPreview);
  const revised = await restarted.artifactVersion(runId, 'preview', 2);
  assert.equal(revised.revision, 2);
  assert.match(revised.text, /@media\s*\(max-width:\s*720px\)/u);
  assert.match(revised.text, /#rewind/u);
  assert.equal(
    extractPreviewHtml(revised.text).replace(/<style data-yi-local-edit="mobile-button-emphasis">[\s\S]*?<\/style>\n/u, ''),
    extractPreviewHtml(oldPreview),
    '移除注入的样式后应逐字恢复原页面，包括按钮及游戏脚本',
  );
  await assert.rejects(lstat(join(outputRoot, 'frontend-deliverables')), { code: 'ENOENT' });
  const persisted = JSON.parse(await readFile(join(outputRoot, 'state.json'), 'utf8'));
  assert.equal(persisted.gate.token, result.gate.token);
});

test('变更分析无法解析时仍然暂停，重试保留原记录', async (t) => {
  const { codex, workflow } = await createWorkflow(t);
  await startDesign(workflow, codex);
  const runId = workflow.snapshot().run.id;
  const feedback = '修改参与分账的人数规则。';
  await workflow.submitChange(runId, feedback);
  codex.finish(codex.turnFor('需求变更 Agent'), '建议调整功能');
  const failed = await waitFor(() => {
    const change = workflow.snapshot().run.changes.at(-1);
    return change.status === 'failed' && change;
  }, '无效变更分析应标记失败');
  assert.equal(workflow.snapshot().run.status, 'awaiting_change');
  assert.equal(workflow.snapshot().run.gate, null);
  assert.equal(workflow.snapshot().run.revision, 1);
  await assert.rejects(workflow.decideChange(runId, failed.id, 'plan'));
  assert.equal(codex.turns.length, 3);

  await workflow.submitChange(runId, feedback);
  codex.finish(codex.turnFor('需求变更 Agent'), JSON.stringify(changeAnalysis));
  await waitFor(
    () => workflow.snapshot().run.changes.at(-1).status === 'awaiting_decision',
    '重试后有效的变更分析应等待决定',
  );
  const { changes, revision } = workflow.snapshot().run;
  assert.equal(revision, 1);
  assert.deepEqual(changes.map(({ status }) => status), ['failed', 'awaiting_decision']);
  assert.equal(changes[0].id, failed.id);
  assert.equal(codex.turns.length, 4);
});

test('勾选 UI/UX Pro Max 后仅设计阶段和设计重试明确调用技能', async (t) => {
  const { codex, outputRoot, workflow } = await createWorkflow(t);
  const name = 'ui-ux-pro-max';
  const brief = '设计平分账单。';
  const options = { useUiUxProMax: true };

  await assert.rejects(workflow.start(brief, options), { status: 400, message: /未找到已启用/u });
  assert.equal(workflow.snapshot().run, null);
  assert.equal(codex.turns.length, 0);
  await assert.rejects(workflow.start(brief, { useUiUxProMax: 'true' }), { status: 400 });

  codex.skill = { name, path: join(outputRoot, 'skill', 'SKILL.md') };
  await workflow.start(brief, options);
  const runId = workflow.snapshot().run.id;
  assert.equal(workflow.snapshot().run.useUiUxProMax, true);
  assert.equal(JSON.parse(await readFile(workflow.statePath, 'utf8')).useUiUxProMax, true);
  assert.deepEqual(codex.skillRequests, [name, name]);
  assert.equal(codex.turns[0].skill, null);
  finishStage(codex, workflow, 'plan', '# 确认项目策划');
  await waitFor(() => codex.turns.length === 2, '策划结束后开始设计');
  assert.deepEqual(codex.turns[1].skill, codex.skill);
  assert.match(codex.turns[1].text, /使用随本回合提供的 UI\/UX Pro Max 技能/u);

  finishStage(codex, workflow, 'design', '# 设计图未就绪');
  await waitFor(() => workflow.snapshot().run.status === 'failed', '无效设计图停止流程');
  await workflow.retryStage(runId);
  assert.deepEqual(codex.turns[2].skill, codex.skill);
  finishStage(codex, workflow, 'design', htmlArtifact('设计图'));
  const design = await waitFor(() => gate(workflow, 'design'), '等待确认设计');
  await workflow.approve(design.token);
  await waitFor(() => codex.turns.length === 4, '确认后制作网页预览');
  assert.equal(codex.turns[3].skill, null);
  assert.deepEqual(codex.skillRequests, [name, name, name, name]);
});

test('不可打开的设计图不能进入确认，重试沿用已完成的策划', async (t) => {
  const { codex, workflow } = await createWorkflow(t);
  await startDesign(workflow, codex);
  const runId = workflow.snapshot().run.id;
  finishStage(codex, workflow, 'design', '# 设计说明\n尚未生成设计图。');
  await waitFor(() => workflow.snapshot().run.status === 'failed', '无 HTML 设计图应标记失败');
  assert.equal(workflow.snapshot().run.gate, null);
  assert.equal(await workflow.artifactVersion(runId, 'design', 1), null);
  assert.equal(codex.turns.length, 2, '失败时停止流程');

  await workflow.retryStage(runId);
  await waitFor(() => codex.turns.length === 3, '重试应只重做失败阶段');
  assert.equal(workflow.snapshot().run.phase, 'design');
  assert.equal(workflow.snapshot().run.revision, 1);
  assert.match((await workflow.artifactVersion(runId, 'plan', 1)).text, /按人数平分/u);
  finishStage(codex, workflow, 'design', htmlArtifact('重试生成有效设计图'));
  await waitFor(() => gate(workflow, 'design'), '设计图重新生成后应等待确认');
});
