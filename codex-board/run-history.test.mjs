import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { isRunId, RunHistory } from './run-history.mjs';

async function historyFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'codex-history-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const outputRoot = join(directory, 'runs');
  return { outputRoot, history: new RunHistory(outputRoot) };
}

function sampleRun(fields = {}) {
  return {
    id: randomUUID(), brief: '设计搜索页', status: 'completed',
    createdAt: '2026-12-06T01:00:00.000Z', completedAt: '2026-12-06T02:00:00.000Z',
    agents: [{ id: 'layout', artifact: '/api/artifacts/layout' }, { id: 'review', artifact: null }],
    handoff: { artifact: '/api/artifacts/handoff' },
    ...fields,
  };
}

test('只归档终态，重复保存更新同一任务及其产物计数', async (t) => {
  const { history } = await historyFixture(t);
  assert.deepEqual(await history.list(), []);
  const run = sampleRun();
  await history.save({ ...run, status: 'awaiting_approval' });
  assert.equal(await history.read(run.id), null);

  await history.save(run);
  assert.deepEqual(await history.read(run.id), run);
  assert.deepEqual(await history.list(), [{
    id: run.id, brief: run.brief, status: run.status, createdAt: run.createdAt,
    completedAt: run.completedAt, artifactCount: 2,
  }]);

  const repaired = { ...run, brief: '修订搜索页', handoff: null };
  await history.save(repaired);
  assert.deepEqual(await history.read(run.id), repaired);
  assert.equal((await history.list())[0].artifactCount, 1);
  assert.equal((await history.list()).length, 1);
});

test('按创建时间返回最多三十条真实历史，略过旧目录和坏记录', async (t) => {
  const { outputRoot, history } = await historyFixture(t);
  const created = [];
  for (let minute = 35; minute > 0; minute -= 1) {
    const time = new Date(Date.UTC(2026, 11, 6, 1, minute)).toISOString();
    const run = sampleRun({ status: 'interrupted', createdAt: time, completedAt: null, handoff: null });
    created.push(run.id);
    await history.save(run);
  }

  const legacyId = randomUUID();
  const malformedId = randomUUID();
  const mismatchedId = randomUUID();
  for (const id of [legacyId, malformedId, mismatchedId]) await mkdir(join(outputRoot, id));
  await writeFile(join(outputRoot, legacyId, 'layout.md'), '# 旧产物');
  await writeFile(join(outputRoot, malformedId, 'run.json'), '{');
  await writeFile(join(outputRoot, mismatchedId, 'run.json'), JSON.stringify(sampleRun()));

  const linkedId = randomUUID();
  await symlink(join(outputRoot, created[0]), join(outputRoot, linkedId), 'dir');
  assert.equal(await history.read(linkedId), null);
  assert.equal(await history.read('../state.json'), null);
  assert.equal(isRunId(`${created[0]}\n`), false);
  assert.deepEqual((await history.list()).map(({ id }) => id), created.slice(0, 30));
});
