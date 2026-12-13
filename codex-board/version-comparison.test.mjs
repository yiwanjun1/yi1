import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { renderVersionComparison } from './version-comparison.mjs';
import { BoardWorkflow } from './workflow.mjs';

const runId = 'c350489c-246c-4f0d-a357-29d2b7cc00ce';
const created = '2026-12-01T01:00:00.000Z';
const firstAt = '2026-12-01T01:30:00.000Z';
const firstApproval = '2026-12-01T01:50:00.000Z';
const decided = '2026-12-02T02:00:00.000Z';
const secondAt = '2026-12-02T02:30:00.000Z';
const fullHtml = (content) => `<!DOCTYPE html><html><head><title>测试</title></head><body>${content}</body></html>`;
const htmlArtifact = (content) => `## 评审说明\n\n\`\`\`html\n${fullHtml(content)}\n\`\`\``;

function acceptedChange(revision, decidedAt, page) {
  return {
    revision,
    decidedAt,
    status: 'accepted',
    feedback: '<看一下规则>',
    analysis: {
      rules: [{ oldRule: '不展示旧标签', newRule: '新增 <重要> 标签' }],
      pages: [page],
      interfaces: ['GET /checkout'],
    },
  };
}

const before = {
  version: 1, at: firstAt, approvedAt: firstApproval, revision: 1,
  html: fullHtml('<h1>旧版文字</h1><button>继续<strong>下单</strong></button><p>未变标题</p><svg><text>不比对 SVG 描述</text></svg>'),
};
const after = {
  version: 2, at: secondAt, revision: 2,
  html: fullHtml(`<h1>新版文字</h1><button>去付款</button><p>未变标题</p>
    <input title="字串中出现 aria-label='不应算标签'" aria-label="选择金额 &amp; 数量">
    <span hidden>&lt;外包装&gt;</span><script>const hiddenText = '不比对脚本';</script>`),
};
const options = {
  run: {
    id: runId,
    changes: [
      acceptedChange(1, firstAt, '更早的页面'),
      acceptedChange(2, decided, '结算页面'),
      { ...acceptedChange(2, decided, '待确认的页面'), status: 'awaiting_decision' },
      acceptedChange(3, '2026-12-03T02:00:00.000Z', '下一轮的页面'),
    ],
  },
  stage: 'design',
  before,
  after,
  beforeUrl: `/preview/${runId}/design/1?embed=1`,
  afterUrl: `/preview/${runId}/design/2?embed=1`,
};

test('并排对比选中的产物，显示新旧文案和对应的已确认需求', () => {
  const html = renderVersionComparison(options);
  assert.match(html, /旧版 · 设计图第 1 版/);
  assert.match(html, /新版 · 设计图第 2 版/);
  assert.equal((html.match(/<iframe[^>]+sandbox="allow-scripts"/g) ?? []).length, 2);
  assert.match(html, /<li>旧版文字<\/li>/);
  assert.match(html, /<li>继续下单<\/li>/);
  assert.match(html, /<li>新版文字<\/li>/);
  assert.match(html, /<li>选择金额 &amp; 数量<\/li>/);
  assert.match(html, /&lt;外包装&gt;/);
  assert.match(html, /&lt;看一下规则&gt;/);
  assert.match(html, /新增 &lt;重要&gt; 标签/);
  assert.doesNotMatch(html, /未变标题|不比对 SVG|不比对脚本|不应算标签|<外包装>/);
  assert.match(html, /结算页面/);
  assert.match(html, /GET \/checkout/);
  assert.doesNotMatch(html, /更早的页面|待确认的页面|下一轮的页面/);
});

test('旧产物没有需求版本号时，按两份产物之间的确认时间显示变更', () => {
  const html = renderVersionComparison({
    ...options,
    before: { ...before, revision: null },
    after: { ...after, revision: null },
  });
  assert.match(html, /结算页面/);
  assert.doesNotMatch(html, /更早的页面|待确认的页面|下一轮的页面/);
});

test('对比只加载本任务该阶段所选的两个版本', () => {
  assert.throws(() => renderVersionComparison({ ...options, beforeUrl: '//other.test/design/1' }));
  assert.throws(() => renderVersionComparison({ ...options, stage: 'preview' }));
  assert.throws(() => renderVersionComparison({ ...options, after: before }));
});

class TestConnection extends EventEmitter {
  async connect() {
    return { ready: true, message: '测试连接' };
  }

  async startThread() { return 'thread'; }
  async startTurn() { return 'turn'; }
}

test('旧流程的确认记录归到旧版，新确认只写入当前产物版本', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-review-versions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const statePath = join(dir, 'state.json');
  const run = {
    id: runId,
    brief: '设计一个页面',
    workflowVersion: 2,
    revision: 2,
    status: 'awaiting_approval',
    phase: 'design',
    createdAt: created,
    changes: [acceptedChange(2, decided, '结算页面')],
    approvedStages: [],
    gate: { id: 'design', token: 'design-approval-token' },
    activity: [
      { kind: 'approval', agentId: 'design', label: '确认设计图已通过', at: firstApproval },
      { kind: 'approval', agentId: 'design', label: '等待确认设计图', at: secondAt },
    ],
    agents: ['plan', 'design', 'preview', 'implementation', 'handoff'].map((id) => ({
      id,
      name: id,
      status: id === 'design' || id === 'plan' ? 'completed' : 'pending',
      ...(id === 'design' ? {
        artifact: 'design.md',
        output: '新版设计',
        previewVersion: 2,
        session: { revision: 2, messages: [], versions: [
          { version: 1, at: firstAt, text: htmlArtifact('旧版') },
          { version: 2, at: secondAt, text: htmlArtifact('新版') },
        ] },
      } : {}),
    })),
  };
  await writeFile(statePath, JSON.stringify(run));
  const workflow = new BoardWorkflow(new TestConnection(), { cwd: dir, outputRoot: dir });
  await workflow.init();

  const old = await workflow.artifactVersion(runId, 'design', 1);
  assert.equal(old.approvedAt, firstApproval);
  assert.equal(old.revision, 1);
  assert.equal(old.at, firstAt);
  assert.match(old.text, /旧版/);
  const recent = await workflow.artifactVersion(runId, 'design', 2);
  assert.equal(recent.approvedAt, null);
  assert.equal(recent.revision, 2);

  await workflow.approve(run.gate.token, runId);
  const session = await workflow.agentSession(runId, 'design');
  assert.equal(session.versions[0].approvedAt, firstApproval);
  assert.ok(Date.parse(session.versions[1].approvedAt) > Date.parse(secondAt));
  const saved = JSON.parse(await readFile(statePath, 'utf8')).agents.find((agent) => agent.id === 'design');
  assert.equal(saved.session.versions[0].approvedAt, firstApproval);
  assert.equal(saved.session.versions[1].approvedAt, session.versions[1].approvedAt);
});
