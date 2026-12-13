import { createServer } from 'node:http';
import { accessSync, constants } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CodexClient } from './codex-client.mjs';
import { extractStagePreview } from './preview-output.mjs';
import { buildReviewPackage } from './review-package.mjs';
import { isRunId } from './run-history.mjs';
import { renderVersionComparison } from './version-comparison.mjs';
import { VisualArchive } from './visual-archive.mjs';
import { BoardWorkflow, WorkflowError } from './workflow.mjs';

const boardDir = dirname(fileURLToPath(import.meta.url));
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4317);
const requestedWorkspace = process.env.CODEX_BOARD_WORKSPACE;
const requestedOutput = process.env.CODEX_BOARD_OUTPUT_DIR;
const instanceId = process.env.CODEX_BOARD_INSTANCE_ID;
if (requestedWorkspace !== undefined && (!isAbsolute(requestedWorkspace) || !requestedOutput || !isAbsolute(requestedOutput))) {
  throw new Error('前端流程必须使用明确的本机项目目录和独立的记录目录。');
}
if (instanceId !== undefined && (!isRunId(instanceId) || !requestedWorkspace || port !== 0)) {
  throw new Error('无法验证桌面前端流程的启动参数。');
}
const workspace = await realpath(requestedWorkspace ?? dirname(boardDir));
if (!(await stat(workspace)).isDirectory()) throw new Error('找不到所选项目目录。');

const cliInBundle = 'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const bundledCli = [join('/Applications', cliInBundle), join(homedir(), 'Applications', cliInBundle)].find((path) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
});
const client = new CodexClient({ cwd: workspace, command: process.env.CODEX_BIN || bundledCli || 'codex' });
const workflow = new BoardWorkflow(client, {
  cwd: workspace,
  outputRoot: requestedOutput || join(boardDir, 'runs'),
});
const visualArchive = new VisualArchive(workflow.outputRoot);

const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/markdown.js': ['markdown.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};
const eventClients = new Map();
const agentNames = 'layout|interaction|review|plan|design|preview|implementation|handoff';
const sessionRoute = new RegExp(`^/api/runs/([^/]+)/agents/(${agentNames})/session$`);
const versionRoute = new RegExp(`^/api/runs/([^/]+)/agents/(${agentNames})/versions/([1-9]\\d*)$`);
const savedArtifactRoute = new RegExp(`^/api/runs/([^/]+)/artifacts/(${agentNames})$`);
const currentArtifactRoute = new RegExp(`^/api/artifacts/(${agentNames})$`);
const steerRoute = new RegExp(`^/api/agents/(${agentNames})/steer$`);
const comparisonPath = /^\/compare\/([\da-f-]{36})\/(design|preview)\/([1-9]\d*)\/([1-9]\d*)$/;
const visualPath = /^\/preview\/([\da-f-]{36})\/(design|preview)\/([1-9]\d*)$/;
let updateTimer;
let initializing;
let stopping = false;

function isLocalRequest(request, address) {
  if (!address) return false;
  const allowed = [`${host}:${address.port}`, `localhost:${address.port}`];
  return allowed.includes(request.headers.host)
    && (!request.headers.origin || request.headers.origin === `http://${request.headers.host}`);
}

async function visualVersion(runId, stage, version) {
  const artifact = await workflow.artifactVersion(runId, stage, version);
  const visual = extractStagePreview(artifact?.text);
  if (!visual) return null;
  const { at, approvedAt, revision } = artifact;
  return { version, at, approvedAt, revision, ...visual };
}

async function reviewRun(runId) {
  const live = workflow.snapshot().run;
  const run = live?.id === runId ? live : await workflow.readHistory(runId);
  return run?.workflowVersion === 2 ? run : null;
}

function previewPath(runId, stage, version) {
  return `/preview/${runId}/${stage}/${version}`;
}

function previewAddress(path) {
  return `http://${host}:${previewServer.address().port}${path}`;
}

async function comparison(match) {
  const [, runId, stage, older, newer] = match;
  const beforeVersion = Number(older);
  const afterVersion = Number(newer);
  if (!isRunId(runId) || !Number.isSafeInteger(afterVersion) || beforeVersion >= afterVersion) {
    throw new WorkflowError('请选择两个不同的版本，新版应晚于旧版。', 400);
  }
  const [run, before, after] = await Promise.all([
    reviewRun(runId), visualVersion(runId, stage, beforeVersion), visualVersion(runId, stage, afterVersion),
  ]);
  if (!run || !before || !after) throw new WorkflowError('找不到要对比的两个版本。', 404);
  return {
    run, stage, before, after,
    beforeUrl: `${previewPath(runId, stage, older)}?embed=1`,
    afterUrl: `${previewPath(runId, stage, newer)}?embed=1`,
  };
}

async function reviewPackage(runId, parameters) {
  const run = await reviewRun(runId);
  if (!run) throw new WorkflowError('找不到可导出的评审流程。', 404);
  const stage = parameters.get('stage');
  const versionText = parameters.get('version');
  const version = Number(versionText);
  const selected = stage !== null || versionText !== null ? { stage, version } : null;
  if (selected && (!['design', 'preview'].includes(stage) || !/^[1-9]\d*$/.test(versionText) || !Number.isSafeInteger(version))) {
    throw new WorkflowError('请选择要导出的设计图或网页预览版本。', 400);
  }
  const requested = selected ? [selected] : run.agents
    .filter((agent) => ['design', 'preview'].includes(agent.id) && agent.preview)
    .map((agent) => ({ stage: agent.id, version: agent.preview.version }));
  const entries = await Promise.all(requested.map(async ({ stage, version }) => (
    [stage, await visualVersion(run.id, stage, version)]
  )));
  const { design = null, preview = null } = Object.fromEntries(entries);
  if (!design && !preview) throw new WorkflowError('设计图或网页预览完成后即可导出。', 404);
  const chosen = selected && (design ?? preview);
  const changes = chosen ? run.changes.filter((change) => (
    change.status === 'accepted' && change.decidedAt && chosen.at && Date.parse(change.decidedAt) <= Date.parse(chosen.at)
  )) : run.changes;
  const review = chosen ? { ...run, changes, revision: chosen.revision ?? changes.at(-1)?.revision ?? 1 } : run;
  return buildReviewPackage({ run: review, projectName: basename(workspace), design, preview, selected });
}

// Generated pages run on an isolated port and may use inline JavaScript for mock interactions.
const previewServer = createServer(async (request, reply) => {
  reply.setHeader('Cache-Control', 'no-store');
  reply.setHeader('X-Content-Type-Options', 'nosniff');
  reply.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (!isLocalRequest(request, previewServer.address())) {
      reply.writeHead(403).end();
      return;
    }
    const url = new URL(request.url, `http://${request.headers.host}`);
    const compare = request.method === 'GET' && comparisonPath.exec(url.pathname);
    if (compare) {
      const html = renderVersionComparison(await comparison(compare));
      reply.setHeader('Content-Security-Policy', [
        "default-src 'none'", "style-src 'unsafe-inline'", "frame-src 'self'",
        "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
      ].join('; '));
      reply.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    const match = request.method === 'GET' && visualPath.exec(url.pathname);
    const visual = match && await visualVersion(match[1], match[2], Number(match[3]));
    const html = visual?.html;
    if (!html) {
      reply.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('这版预览暂不可用。');
      return;
    }
    const framed = url.searchParams.get('embed') === '1';
    reply.setHeader('Content-Security-Policy', [
      "sandbox allow-scripts", "default-src 'none'", "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:',
      "base-uri 'none'", "form-action 'none'", framed ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    ].join('; '));
    reply.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  } catch (error) {
    if (error instanceof WorkflowError) {
      reply.writeHead(error.status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(error.message);
      return;
    }
    console.error('读取网页预览失败', error.message);
    reply.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('无法读取网页预览。');
  }
});

function eventsFrame() {
  return `event: state\ndata: ${JSON.stringify(workflow.snapshot())}\n\n`;
}

workflow.on('state', () => {
  if (!eventClients.size || updateTimer) return;
  updateTimer = setTimeout(() => {
    updateTimer = undefined;
    const frame = eventsFrame();
    for (const [reply, stream] of eventClients) {
      if (reply.writableNeedDrain) stream.pending = frame;
      else reply.write(frame);
    }
  }, 75);
});

const heartbeat = setInterval(() => {
  for (const reply of eventClients.keys()) {
    if (!reply.writableNeedDrain) reply.write(': heartbeat\n\n');
  }
}, 15_000).unref();

function json(reply, status, data) {
  reply.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  reply.end(JSON.stringify(data));
}

async function requestBody(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new WorkflowError('请发送 JSON 数据。', 415);
  }
  if (Number(request.headers['content-length']) > 64_000) throw new WorkflowError('请求内容过长。', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 64_000) throw new WorkflowError('请求内容过长。', 413);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new SyntaxError();
    return body;
  } catch {
    throw new WorkflowError('请求内容格式有误。', 400);
  }
}

const server = createServer(async (request, reply) => {
  reply.setHeader('Cache-Control', 'no-store');
  reply.setHeader('X-Content-Type-Options', 'nosniff');
  reply.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  try {
    if (!isLocalRequest(request, server.address())) {
      throw new WorkflowError('请从本机打开看板。', 403);
    }
    const requestUrl = new URL(request.url, `http://${request.headers.host}`);
    const path = requestUrl.pathname;
    if (request.method === 'GET') {
      if (path === '/api/identity') return json(reply, 200, boardIdentity());
      if (path === '/api/events') {
        reply.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
        const stream = { pending: null };
        eventClients.set(reply, stream);
        reply.on('drain', () => {
          const { pending } = stream;
          stream.pending = null;
          if (pending && !reply.destroyed) reply.write(pending);
        });
        reply.on('close', () => eventClients.delete(reply));
        reply.write(eventsFrame());
        return;
      }
      if (path === '/api/state') return json(reply, 200, workflow.snapshot());
      if (path === '/api/runs') return json(reply, 200, { runs: await workflow.history.list() });
      if (path === '/api/visual-archive') return json(reply, 200, { entries: await visualArchive.list() });
      const scopeOptions = /^\/api\/runs\/([\da-f-]{36})\/changes\/([\da-f-]{36})\/local-edit$/.exec(path);
      if (scopeOptions) return json(reply, 200, await workflow.scopedOptions(scopeOptions[1], scopeOptions[2]));
      const review = /^\/api\/runs\/([\da-f-]{36})\/review-package$/.exec(path);
      if (review) {
        const { bytes, fileName } = await reviewPackage(review[1], requestUrl.searchParams);
        reply.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="review-package.zip"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        });
        reply.end(bytes);
        return;
      }
      const compare = /^\/api\/runs\/([\da-f-]{36})\/comparison\/(design|preview)\/([1-9]\d*)\/([1-9]\d*)$/.exec(path);
      if (compare) {
        await comparison(compare);
        const [, runId, stage, older, newer] = compare;
        return json(reply, 200, { url: previewAddress(`/compare/${runId}/${stage}/${older}/${newer}`) });
      }
      const sessionPath = sessionRoute.exec(path);
      if (sessionPath) {
        const session = await workflow.agentSession(sessionPath[1], sessionPath[2]);
        if (!session) throw new WorkflowError('找不到这条 Agent 会话。', 404);
        return json(reply, 200, { session });
      }
      const preview = /^\/api\/runs\/([\da-f-]{36})\/previews\/(design|preview)\/([1-9]\d*)$/i.exec(path);
      if (preview) {
        const [, runId, stage, version] = preview;
        if (!await visualVersion(runId, stage, Number(version))) throw new WorkflowError('找不到这版预览。', 404);
        const url = previewAddress(previewPath(runId, stage, version));
        if (requestUrl.searchParams.get('open') === '1') return reply.writeHead(303, { Location: url }).end();
        return json(reply, 200, { url });
      }
      const source = /^\/api\/runs\/([\da-f-]{36})\/agents\/implementation\/versions\/([1-9]\d*)\/source$/i.exec(path);
      if (source) {
        const [, runId, version] = source;
        const archive = await workflow.implementationSource(runId, Number(version));
        if (!archive) throw new WorkflowError('找不到这版前端代码。', 404);
        const body = await readFile(archive);
        reply.writeHead(200, {
          'Content-Type': 'application/gzip',
          'Content-Disposition': `attachment; filename="frontend-v${version}.tar.gz"`,
        });
        reply.end(body);
        return;
      }
      const versionPath = versionRoute.exec(path);
      if (versionPath) {
        const [, runId, name, version] = versionPath;
        const artifact = await workflow.artifactVersion(runId, name, Number(version));
        if (!artifact) throw new WorkflowError('找不到这版产物。', 404);
        reply.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}-v${artifact.version}.md"`,
        });
        reply.end(`${artifact.text.trim()}\n`);
        return;
      }
      const historyEntry = /^\/api\/runs\/([^/]+)$/.exec(path);
      if (historyEntry) {
        const run = await workflow.readHistory(historyEntry[1]);
        if (!run) throw new WorkflowError('找不到这条历史任务。', 404);
        return json(reply, 200, { run });
      }
      const asset = Object.hasOwn(staticFiles, path) ? staticFiles[path] : null;
      if (asset) {
        const [name, type] = asset;
        const body = await readFile(join(boardDir, 'public', name));
        reply.writeHead(200, { 'Content-Type': type });
        reply.end(body);
        return;
      }
      const savedArtifact = savedArtifactRoute.exec(path);
      const currentArtifact = currentArtifactRoute.exec(path);
      const name = savedArtifact?.[2] ?? currentArtifact?.[1];
      if (name) {
        const filePath = await workflow.artifactPath(name, savedArtifact?.[1]);
        if (!filePath) throw new WorkflowError('产物尚未就绪。', 404);
        const body = await readFile(filePath);
        reply.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}.md"`,
        });
        reply.end(body);
        return;
      }
    }
    if (request.method === 'POST') {
      if (path === '/api/visual-archive') {
        const { runId, stage, version, title, note } = await requestBody(request);
        if (!isRunId(runId) || !['design', 'preview'].includes(stage) || !Number.isSafeInteger(version) || version < 1) {
          throw new WorkflowError('请选择有效的设计图或网页预览版本。', 400);
        }
        if ((title !== undefined && (typeof title !== 'string' || title.length > 100))
          || (note !== undefined && (typeof note !== 'string' || note.length > 500))) {
          throw new WorkflowError('版本档案最多可填写 100 字的名称和 500 字的备注。', 400);
        }
        const artifact = await visualVersion(runId, stage, version);
        if (!artifact) throw new WorkflowError('找不到要归档的产物版本。', 404);
        const entry = await visualArchive.save({
          runId, stage, version, title: title?.trim(),
          note: note?.trim() ?? '', revision: artifact.revision ?? null, createdAt: artifact.at ?? null,
        });
        return json(reply, 200, { entry });
      }
      if (path === '/api/run') {
        const { brief, useUiUxProMax } = await requestBody(request);
        return json(reply, 200, await workflow.start(brief, { useUiUxProMax }));
      }
      if (path === '/api/approve') {
        const { token, runId } = await requestBody(request);
        return json(reply, 200, await workflow.approve(token, runId));
      }
      if (path === '/api/changes') {
        const { runId, feedback } = await requestBody(request);
        return json(reply, 200, await workflow.submitChange(runId, feedback));
      }
      if (path === '/api/retry') {
        const { runId } = await requestBody(request);
        return json(reply, 200, await workflow.retryStage(runId));
      }
      const localEdit = /^\/api\/changes\/([\da-f-]{36})\/local-edit(?:\/(approve|clear))?$/.exec(path);
      if (localEdit) {
        const { runId, targetId, scopeId } = await requestBody(request);
        const [, changeId, action] = localEdit;
        if (action === 'approve') return json(reply, 200, await workflow.approveLocalEdit(runId, changeId, scopeId));
        if (action === 'clear') return json(reply, 200, await workflow.clearLocalEdit(runId, changeId, scopeId));
        return json(reply, 200, await workflow.prepareLocalEdit(runId, changeId, targetId));
      }
      const decide = /^\/api\/changes\/([\da-f-]{36})\/decide$/i.exec(path);
      if (decide) {
        const { runId, restartStage } = await requestBody(request);
        return json(reply, 200, await workflow.decideChange(runId, decide[1], restartStage));
      }
      const agent = steerRoute.exec(path);
      if (agent) {
        const { instruction, runId } = await requestBody(request);
        return json(reply, 200, await workflow.adjust(agent[1], instruction, runId));
      }
    }
    throw new WorkflowError('未找到页面。', 404);
  } catch (error) {
    if (error instanceof WorkflowError) return json(reply, error.status, { error: error.message });
    if (error.code === 'ENOENT') return json(reply, 404, { error: '文件不存在。' });
    console.error(error);
    return json(reply, 500, { error: '看板暂时无法完成请求，请查看运行状态。' });
  }
});

function boardIdentity() {
  return instanceId
    ? { service: 'codex-board', apiVersion: 3, workspace, instanceId, port: server.address().port }
    : { service: 'codex-board', apiVersion: 2, workspace };
}

server.on('error', (error) => {
  console.error(`看板无法启动：${error.message}`);
  process.exitCode = 1;
  stop();
});
previewServer.on('error', (error) => {
  console.error(`预览服务无法启动：${error.message}`);
  process.exitCode = 1;
  stop();
});
previewServer.listen(0, host, () => {
  if (stopping) return;
  server.listen(port, host, () => {
    if (stopping) return;
    console.log(instanceId ? JSON.stringify(boardIdentity()) : `前端协作看板 http://${host}:${server.address().port}`);
    initializing = workflow.init().catch((error) => {
      console.error('初始化看板失败', error.message);
      workflow.connection = { status: 'error', message: '无法读取此项目的前端流程记录。' };
      workflow.publish();
    });
  });
});

function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(heartbeat);
  clearTimeout(updateTimer);
  for (const reply of eventClients.keys()) reply.end();
  server.close();
  previewServer.close();
  client.close();
  // Initialization may still be reading the saved run when termination begins.
  void initializing?.then(() => client.close());
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
