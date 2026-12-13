import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { captureImplementationFiles, prepareImplementationTarget } from './implementation-target.mjs';
import { extractPreviewHtml, extractStagePreview } from './preview-output.mjs';

const execute = promisify(execFile);

async function workspaceFixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'codex-stage-artifacts-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return realpath(path);
}

const html = '<!doctype html><html lang="zh-CN"><head><title>预览</title></head><body><button>计算</button></body></html>';
const wrapped = `\`\`\`html\n${html}\n\`\`\``;

test('从一份完整 HTML 产物分离浏览器预览和说明', () => {
  const output = `# 设计稿\n\n${wrapped}\n\n参照手机布局。`;
  const result = extractStagePreview(output.replaceAll('\n', '\r\n'));
  assert.equal(result.html, html);
  assert.match(result.summary, /^# 设计稿[\r\n]+参照手机布局。$/u);
  assert.equal(extractPreviewHtml(output), html);
});

test('空产物、HTML 片段、多个候选和超长 HTML 都不能当作可审阅页面', () => {
  const badArtifacts = [
    null,
    '# 预览还在准备',
    wrapped.replace('<!doctype html>', ''),
    wrapped.replace('<head><title>预览</title></head>', ''),
    wrapped.replace('</html>', ''),
    `${wrapped}\n\n${wrapped}`,
    wrapped.replace('计算', '文'.repeat(250_000)),
  ];
  for (const output of badArtifacts) assert.equal(extractPreviewHtml(output), null);
});

test('指定实际子项目时只使用该目录，缺省时预留独立交付目录', async (t) => {
  const root = await workspaceFixture(t);
  const runId = randomUUID();
  const project = join(root, '现有 项目', '前端');
  await mkdir(project, { recursive: true });
  assert.deepEqual(await prepareImplementationTarget(root, runId, '支持登录。\n项目目录：.'), {
    absolutePath: root,
    relativePath: '.',
  });
  assert.deepEqual(await prepareImplementationTarget(root, runId, '支持登录。\n项目目录：现有 项目/前端'), {
    absolutePath: project,
    relativePath: '现有 项目/前端',
  });
  const target = await prepareImplementationTarget(root, runId, '支持登录。', { create: false });
  assert.deepEqual(target, {
    absolutePath: join(root, 'frontend-deliverables', runId),
    relativePath: `frontend-deliverables/${runId}`,
  });
  await assert.rejects(lstat(target.absolutePath), { code: 'ENOENT' });
  assert.deepEqual(await prepareImplementationTarget(root, runId, '支持登录。'), target);
  assert.ok((await lstat(target.absolutePath)).isDirectory());
});

test('拒绝缺失、保留和链接项目目录', async (t) => {
  const root = await workspaceFixture(t);
  const external = await workspaceFixture(t);
  await mkdir(join(root, 'codex-monitor'));
  await mkdir(join(root, 'codex-board'));
  await symlink(external, join(root, '链接项目'), 'dir');
  const runId = randomUUID();
  for (const name of ['', '不存在的项目', 'codex-monitor', 'codex-board', '链接项目', '../其他目录']) {
    await assert.rejects(prepareImplementationTarget(root, runId, `项目目录：${name}`));
  }
  await assert.rejects(prepareImplementationTarget(root, 'invalid-run-id', '新任务'));
  await assert.rejects(lstat(join(root, 'frontend-deliverables')), { code: 'ENOENT' });
});

test('按阶段版本归档真实源文件，排除敏感文件、依赖和链接', async (t) => {
  const root = await workspaceFixture(t);
  const runId = randomUUID();
  const target = await prepareImplementationTarget(root, runId, '新建账单页面。');
  const runDir = join(root, 'runs', runId);
  const sources = {
    'src/main.js': 'const screen = "V1";\n',
    'src/样式.css': 'main { color: blue; }\n',
    'src/secrets.json': '{}\n',
    '.env.js': '// excluded\n',
    'node_modules/package/index.js': '// dependency\n',
    'build/output.js': '// build\n',
    'notes.txt': 'not a source file\n',
  };
  for (const [name, contents] of Object.entries(sources)) {
    const path = join(target.absolutePath, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  await symlink(join(target.absolutePath, 'src/main.js'), join(target.absolutePath, 'src/alias.js'));
  const manifest = [
    '# 正式实现说明',
    '修改主界面。',
    '```files',
    ...Object.keys(sources),
    'src/main.js',
    'src/alias.js',
    'src/missing.css',
    '```',
  ].join('\n');
  assert.equal(await captureImplementationFiles(target, '# 没有改动', runDir, 1), null);
  const expected = { files: ['src/main.js', 'src/样式.css'] };
  assert.deepEqual(await captureImplementationFiles(target, manifest, runDir, 1), expected);
  const first = join(runDir, 'implementation-v1.tar.gz');
  assert.deepEqual((await execute('tar', ['-tzf', first])).stdout.trim().split('\n'), expected.files);

  const replacement = 'const screen = "V2";\n';
  await writeFile(join(target.absolutePath, 'src/main.js'), replacement);
  assert.deepEqual(await captureImplementationFiles(target, manifest, runDir, 2), expected);
  const second = join(runDir, 'implementation-v2.tar.gz');
  assert.equal((await execute('tar', ['-xOzf', first, 'src/main.js'])).stdout, sources['src/main.js']);
  assert.equal((await execute('tar', ['-xOzf', second, 'src/main.js'])).stdout, replacement);
});
