import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const serverScript = fileURLToPath(new URL('./server.mjs', import.meta.url));

async function mockCodex() {
  const { readFile, writeFile } = await import('node:fs/promises');
  const { createInterface } = await import('node:readline');
  const { randomUUID } = await import('node:crypto');
  const { join } = await import('node:path');
  const workspace = process.cwd();
  const marker = await readFile(join(workspace, 'project-marker.txt'), 'utf8');
  const designSkill = { type: 'skill', name: 'ui-ux-pro-max', path: join(workspace, 'fake-skill', 'SKILL.md') };
  const threads = new Map();
  const send = (message) => console.log(JSON.stringify(message));
  const textBlock = (type, text) => ['```' + type, text, '```'].join('\n');
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    if (method === 'initialize') send({ id, result: {} });
    else if (method === 'account/read') send({ id, result: { requiresOpenaiAuth: false } });
    else if (method === 'skills/list') {
      if (params.cwds?.length !== 1 || params.cwds[0] !== workspace) {
        send({ id, error: { message: 'Incorrect skill workspace' } });
      } else {
        const skills = marker === 'north' ? [{ ...designSkill, scope: 'user', enabled: true }] : [];
        send({ id, result: { data: [{ cwd: workspace, skills, errors: [] }] } });
      }
    } else if (method === 'thread/start') {
      const threadId = randomUUID();
      threads.set(threadId, params);
      send({ id, result: { thread: { id: threadId } } });
    } else if (method === 'turn/start') {
      const thread = threads.get(params.threadId);
      const turnId = randomUUID();
      try {
        const prompt = params.input[0].text;
        const stage = prompt.match(/现在只完成「([^」]+)」/u)?.[1];
        const skills = params.input.slice(1);
        const expectedSkills = stage === '设计图与评审' && marker === 'north' ? [designSkill] : [];
        if (JSON.stringify(skills) !== JSON.stringify(expectedSkills)) throw new Error('Incorrect skill input');
        let text = marker + ' ' + stage;
        if (prompt.includes('最新老板反馈')) {
          if (thread.cwd !== workspace || thread.sandbox !== 'read-only') throw new Error('Incorrect workspace');
          text = JSON.stringify({
            rules: [{ oldRule: '按钮叫开始', newRule: '按钮改成开始闯关' }],
            pages: ['开局页'], interfaces: ['游戏状态字段'],
            recommendedStage: 'design', reason: '更新开局按钮文案',
          });
        } else if (stage === '正式前端实现') {
          const expectedTarget = prompt.includes('项目目录：.')
            ? thread.cwd === workspace
            : thread.cwd.startsWith(workspace + '/');
          if (thread.sandbox !== 'workspace-write' || params.cwd !== thread.cwd || !expectedTarget
              || params.sandboxPolicy.writableRoots.join() !== thread.cwd) {
            throw new Error('Incorrect write scope');
          }
          await writeFile(join(thread.cwd, 'delivery.js'), '// ' + marker);
          text += '\n\n' + textBlock('files', 'delivery.js');
        } else {
          if (thread.cwd !== workspace || thread.sandbox !== 'read-only') throw new Error('Incorrect workspace');
          if (['设计图与评审', '网页交互预览'].includes(stage)) {
            const label = prompt.includes('按钮改成开始闯关') ? '<button>开始闯关</button>' : '';
            const previewButton = stage === '网页交互预览' ? '<button id="rewind">回溯</button>' : '';
            text += '\n\n' + textBlock('html', `<!doctype html><html><head><title>${marker}</title></head><body>${marker}${label}${previewButton}</body></html>`);
          }
        }
        send({ id, result: { turn: { id: turnId } } });
        const item = { id: randomUUID(), type: 'agentMessage', phase: 'final_answer', text };
        send({
          method: 'turn/completed',
          params: { threadId: params.threadId, turn: { id: turnId, status: 'completed', items: [item] } },
        });
      } catch (error) {
        send({ id, error: { message: error.message } });
      }
    }
  }
}

async function waitFor(check, message) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const found = await check();
    if (found) return found;
    await delay(20);
  }
  assert.fail(message);
}

async function startManagedServer(children, { workspace, outputRoot, command }) {
  const instanceId = randomUUID();
  const child = spawn(process.execPath, [serverScript], {
    env: {
      ...process.env,
      PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
      PORT: '0',
      CODEX_BIN: command,
      CODEX_BOARD_WORKSPACE: workspace,
      CODEX_BOARD_OUTPUT_DIR: outputRoot,
      CODEX_BOARD_INSTANCE_ID: instanceId,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = createInterface({ input: child.stdout });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
  const exit = once(child, 'exit');
  // Consume process errors during cleanup even if startup fails first.
  exit.catch(() => {});
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exit.catch(() => {});
  };
  children.push(stop);
  const startup = await Promise.race([
    once(stdout, 'line').then(([line]) => JSON.parse(line)),
    exit.then(() => assert.fail(`看板在启动前退出：${stderr}`)),
    delay(5000, null, { ref: false }).then(() => assert.fail(`等待看板启动超时：${stderr}`)),
  ]);
  assert.equal(startup.service, 'codex-board');
  assert.equal(startup.apiVersion, 3);
  assert.equal(startup.workspace, workspace);
  assert.equal(startup.instanceId, instanceId);
  assert.ok(Number.isInteger(startup.port) && startup.port > 0);
  const base = `http://127.0.0.1:${startup.port}`;
  const send = (path, body) => fetch(base + path, {
    signal: AbortSignal.timeout(2500),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const read = async (path, body) => {
    const response = await send(path, body);
    assert.equal(response.status, 200, `${path}: ${stderr}`);
    return response.json();
  };
  assert.deepEqual(await read('/api/identity'), startup);
  const state = () => read('/api/state');
  await waitFor(async () => (await state()).connection.status === 'ready', '模拟 Codex 应就绪');
  return { startup, stop, send, read, state };
}

async function waitAt(board, phase) {
  return waitFor(async () => {
    const run = (await board.state()).run;
    assert.notEqual(run?.status, 'failed', run?.error);
    return run?.gate?.id === phase ? run : null;
  }, `没有等到 ${phase} 确认点`);
}

test('同名本机项目分别运行，审批、产物以及重启后的记录相互独立', {
  timeout: 25_000,
  skip: process.platform === 'win32' ? '测试用 Codex 启动脚本要求类 Unix 系统' : false,
}, async (t) => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'codex-board-workspaces-')));
  const children = [];
  t.after(async () => {
    await Promise.all(children.map((stop) => stop()));
    await rm(temp, { recursive: true, force: true });
  });
  const command = join(temp, 'mock-codex.mjs');
  await writeFile(command, `#!/usr/bin/env node\nawait (${mockCodex})();\n`, { mode: 0o700 });
  const projects = await Promise.all(['north', 'south'].map(async (marker) => {
    const workspace = join(temp, marker, '同名项目');
    await mkdir(workspace, { recursive: true });
    await writeFile(join(workspace, 'project-marker.txt'), marker);
    return { workspace, outputRoot: join(temp, 'app-data', marker), command };
  }));
  const [north, south] = await Promise.all(projects.map((project) => startManagedServer(children, project)));
  assert.notEqual(north.startup.port, south.startup.port);
  for (const { workspace } of projects) assert.deepEqual(await readdir(workspace), ['project-marker.txt']);
  assert.equal((await south.state()).run, null);
  assert.equal((await north.send('/api/run', { brief: '前端需求', useUiUxProMax: 'true' })).status, 400);
  await north.read('/api/run', { brief: '北部工作区的前端需求\n项目目录：.', useUiUxProMax: true });
  const northDesign = await waitAt(north, 'design');
  assert.equal(northDesign.useUiUxProMax, true);
  const unavailable = await south.send('/api/run', { brief: '前端需求', useUiUxProMax: true });
  assert.equal(unavailable.status, 400);
  assert.match((await unavailable.json()).error, /未找到已启用的 UI\/UX Pro Max/u);
  assert.equal((await south.state()).run, null);
  await south.read('/api/run', { brief: '南部工作区的前端需求' });
  const southDesign = await waitAt(south, 'design');
  assert.equal(southDesign.useUiUxProMax, undefined);
  assert.notEqual(northDesign.id, southDesign.id);
  assert.notEqual(northDesign.gate.token, southDesign.gate.token);
  const northDesignUrl = `/api/runs/${northDesign.id}/previews/design/1`;
  assert.equal((await south.send(northDesignUrl)).status, 404);
  assert.equal((await south.send(`/api/runs/${northDesign.id}/agents/design/session`)).status, 404);
  assert.equal((await south.send('/api/approve', { runId: southDesign.id, token: northDesign.gate.token })).status, 409);
  assert.equal((await south.state()).run.gate.token, southDesign.gate.token);
  const { url } = await north.read(northDesignUrl);
  assert.notEqual(Number(new URL(url).port), north.startup.port);
  assert.match(await (await fetch(url, { signal: AbortSignal.timeout(2500) })).text(), /<body>north<\/body>/u);
  const reviewPath = `/api/runs/${northDesign.id}/review-package`;
  const designPackage = await north.send(reviewPath);
  assert.equal(designPackage.status, 200);
  assert.equal(designPackage.headers.get('content-type'), 'application/zip');
  assert.match(designPackage.headers.get('content-disposition'), /attachment.*\.zip/u);
  assert.deepEqual(Buffer.from(await designPackage.arrayBuffer()).subarray(0, 4), Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  assert.equal((await south.send(reviewPath)).status, 404);
  assert.equal((await north.send(`${reviewPath}?stage=design`)).status, 400);
  const { entry: archivedDesign } = await north.read('/api/visual-archive', {
    runId: northDesign.id, stage: 'design', version: 1, title: '首轮设计评审', note: '保留老板第一次看的版本。',
  });
  assert.equal(archivedDesign.title, '首轮设计评审');
  assert.deepEqual((await north.read('/api/visual-archive')).entries, [archivedDesign]);
  assert.deepEqual((await south.read('/api/visual-archive')).entries, []);
  await north.read('/api/approve', { runId: northDesign.id, token: northDesign.gate.token });
  await waitAt(north, 'preview');
  const { entry: archivedPreview } = await north.read('/api/visual-archive', {
    runId: northDesign.id, stage: 'preview', version: 1, title: '首轮可操作预览', note: '保留初版操作。',
  });
  assert.equal(archivedPreview.stage, 'preview');
  assert.deepEqual((await north.read('/api/visual-archive')).entries, [archivedPreview, archivedDesign]);
  await north.read('/api/changes', { runId: northDesign.id, feedback: '开局按钮改一下。' });
  const analyzed = await waitFor(async () => {
    const change = (await north.state()).run.changes.at(-1);
    return change?.status === 'awaiting_decision' ? change : null;
  }, '变更记录应该准备好重新设计');
  await north.read(`/api/changes/${analyzed.id}/decide`, { runId: northDesign.id, restartStage: 'design' });
  const newDesign = await waitAt(north, 'design');
  const { session } = await north.read(`/api/runs/${northDesign.id}/agents/design/session`);
  assert.deepEqual(session.versions.map(({ version }) => version), [1, 2]);
  assert.ok(session.versions[0].approvedAt);
  assert.equal(session.versions[1].approvedAt, null);
  const comparePath = `/api/runs/${northDesign.id}/comparison/design/1/2`;
  const { url: compareUrl } = await north.read(comparePath);
  assert.equal(new URL(compareUrl).port, new URL(url).port);
  const compareResponse = await fetch(compareUrl, { signal: AbortSignal.timeout(2500) });
  assert.equal(compareResponse.status, 200);
  assert.match(compareResponse.headers.get('content-security-policy'), /frame-src 'self'/u);
  const comparison = await compareResponse.text();
  assert.match(comparison, /开始闯关/u);
  assert.match(comparison, /游戏状态字段/u);
  const embed = await fetch(`${url}?embed=1`, { signal: AbortSignal.timeout(2500) });
  assert.match(embed.headers.get('content-security-policy'), /sandbox allow-scripts.*frame-ancestors 'self'/u);
  assert.equal((await north.send(comparePath.replace('/1/2', '/2/1'))).status, 400);
  assert.equal((await south.send(comparePath)).status, 404);
  assert.equal((await north.send(`${reviewPath}?stage=design&version=1`)).status, 200);
  await north.read('/api/approve', { runId: newDesign.id, token: newDesign.gate.token });
  const northPreview = await waitAt(north, 'preview');
  const previewVersion = northPreview.agents.find(({ id }) => id === 'preview').preview.version;
  const { url: originalPreviewUrl } = await north.read(`/api/runs/${northPreview.id}/previews/preview/${previewVersion}`);
  const originalPreview = await (await fetch(originalPreviewUrl, { signal: AbortSignal.timeout(2500) })).text();
  await north.read('/api/changes', { runId: northPreview.id, feedback: '手机端回溯按钮更醒目。' });
  const localChange = await waitFor(async () => {
    const change = (await north.state()).run.changes.at(-1);
    return change?.status === 'awaiting_decision' ? change : null;
  }, '局部修改范围应该可准备');
  const scopePath = `/api/changes/${localChange.id}/local-edit`;
  const options = await north.read(`/api/runs/${northPreview.id}/changes/${localChange.id}/local-edit`);
  assert.equal(options.baseVersion, previewVersion);
  assert.deepEqual(options.targets, [{ id: 'rewind', label: '回溯' }]);
  const prepared = await north.read(scopePath, { runId: northPreview.id, targetId: 'rewind' });
  assert.equal(prepared.run.status, 'awaiting_change');
  const { localEdit } = prepared.run.changes.at(-1);
  assert.equal(localEdit.status, 'awaiting_confirmation');
  assert.equal(prepared.run.agents.find(({ id }) => id === 'preview').preview.version, previewVersion);
  assert.equal((await north.send(`${scopePath}/approve`, { runId: northPreview.id, scopeId: randomUUID() })).status, 409);
  await north.read(`${scopePath}/approve`, { runId: northPreview.id, scopeId: localEdit.id });
  const revisedPreview = await waitAt(north, 'preview');
  assert.notEqual(revisedPreview.gate.token, northPreview.gate.token);
  const revisedVersion = revisedPreview.agents.find(({ id }) => id === 'preview').preview.version;
  assert.equal(revisedVersion, previewVersion + 1);
  const { url: revisedUrl } = await north.read(`/api/runs/${northPreview.id}/previews/preview/${revisedVersion}`);
  const revisedPage = await (await fetch(revisedUrl, { signal: AbortSignal.timeout(2500) })).text();
  assert.match(revisedPage, /@media \(max-width: 720px\) \{\s*button#rewind:enabled/u);
  assert.equal(revisedPage.replace(/<style data-yi-local-edit="mobile-button-emphasis">[\s\S]*?<\/style>\n/u, ''), originalPreview);
  const { url: localCompare } = await north.read(`/api/runs/${northPreview.id}/comparison/preview/${previewVersion}/${revisedVersion}`);
  const comparePage = await (await fetch(localCompare, { signal: AbortSignal.timeout(2500) })).text();
  assert.match(comparePage, /<input[^>]+id="comparison-phone" checked/u);
  assert.match(comparePage, /已应用的局部修改/u);
  for (const { workspace } of projects) assert.deepEqual(await readdir(workspace), ['project-marker.txt']);
  await north.read('/api/approve', { runId: revisedPreview.id, token: revisedPreview.gate.token });
  const northHandoff = await waitAt(north, 'handoff');
  await north.read('/api/approve', { runId: northHandoff.id, token: northHandoff.gate.token });
  await waitFor(async () => (await north.state()).run.status === 'completed', '联调交接稿应该已经保存');
  assert.match(await readFile(join(projects[0].workspace, 'delivery.js'), 'utf8'), /north/u);
  assert.deepEqual(await readdir(projects[1].workspace), ['project-marker.txt']);
  assert.deepEqual((await north.read('/api/runs')).runs.map(({ id }) => id), [northDesign.id]);
  assert.deepEqual((await south.read('/api/runs')).runs, []);

  await Promise.all([north.stop(), south.stop()]);
  const [northReloaded, southReloaded] = await Promise.all(projects.map((project) => startManagedServer(children, project)));
  assert.equal((await northReloaded.state()).run.id, northDesign.id);
  assert.equal((await northReloaded.read(`/api/runs/${northDesign.id}`)).run.status, 'completed');
  assert.deepEqual((await northReloaded.read('/api/visual-archive')).entries, [archivedPreview, archivedDesign]);
  assert.equal((await northReloaded.send(northDesignUrl)).status, 200);
  assert.equal((await southReloaded.send(`/api/runs/${northDesign.id}`)).status, 404);
  const savedSouth = (await southReloaded.state()).run;
  assert.equal(savedSouth.id, southDesign.id);
  assert.equal(savedSouth.status, 'awaiting_approval');
  assert.equal(savedSouth.gate.token, southDesign.gate.token);
  assert.equal(savedSouth.agents.find(({ id }) => id === 'preview').status, 'pending');
});
