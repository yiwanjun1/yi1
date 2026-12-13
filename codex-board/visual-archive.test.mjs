import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { VisualArchive } from './visual-archive.mjs';

async function outputDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'yi-visual-archive-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('设计图与网页预览按各自的版本归档，更新说明保留原归档时间', async (t) => {
  const directory = await outputDirectory(t);
  const archive = new VisualArchive(directory);
  const runId = randomUUID();
  const first = { runId, stage: 'design', version: 1, title: '回声贪吃蛇', note: '手机端', revision: 1, createdAt: '2026-12-06T08:50:00.000Z' };

  assert.deepEqual(await archive.list(), []);
  const saved = await archive.save(first);
  assert.deepEqual(saved, { ...first, archivedAt: saved.archivedAt });
  assert.ok(Number.isFinite(Date.parse(saved.archivedAt)));
  const updated = await archive.save({ ...first, note: '确认前的设计参考' });
  assert.equal(updated.archivedAt, saved.archivedAt);
  assert.equal(updated.note, '确认前的设计参考');

  const preview = await archive.save({ runId, stage: 'preview', version: 1 });
  assert.equal(preview.title, '网页预览第 1 版');
  const second = await archive.save({ runId, stage: 'design', version: 2, revision: 2 });
  assert.equal(second.title, '设计图第 2 版');
  assert.deepEqual(await new VisualArchive(directory).list(), [second, preview, updated]);
});

test('并发保存互相独立，拒绝无效版本和无法读取的档案', async (t) => {
  const directory = await outputDirectory(t);
  const archive = new VisualArchive(directory);
  const runId = randomUUID();
  await Promise.all([archive.save({ runId, stage: 'design', version: 1 }), archive.save({ runId, stage: 'preview', version: 2 })]);
  const invalidVersion = /有效的设计图或网页预览版本/;
  await assert.rejects(archive.save({ runId: '../outside', stage: 'preview', version: 1 }), invalidVersion);
  await assert.rejects(archive.save({ runId, stage: 'script', version: 1 }), invalidVersion);
  await assert.rejects(archive.save({ runId, version: 1 }), invalidVersion);
  await assert.rejects(archive.save({ runId, stage: 'preview', version: 0 }), invalidVersion);
  assert.deepEqual((await archive.list()).map((entry) => entry.version), [2, 1]);

  const path = join(directory, 'visual-archive.json');
  await writeFile(path, 'invalid');
  await assert.rejects(archive.list(), /无法读取产物档案/);
  await assert.rejects(archive.save({ runId, stage: 'preview', version: 3 }), /无法读取产物档案/);
  assert.equal(await readFile(path, 'utf8'), 'invalid');
});
