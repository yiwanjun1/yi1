import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rename, rm } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { isRunId } from './run-history.mjs';

const execute = promisify(execFile);
const reservedProjects = new Set(['codex-board', 'codex-monitor']);
const sourceExtension = /\.(?:css|scss|sass|less|html?|[cm]?[jt]sx?|json|svg|vue|svelte|astro|wxml|wxss|dart|swift|kt|kts|java|xml|ya?ml|toml|md|py|cs|gradle|plist|xcconfig|pbxproj|xcstrings|storyboard|xib|png|jpe?g|webp|gif|ico|woff2?)$/i;
const excludedDirectory = /^(?:node_modules|vendor|build|dist|coverage|Pods|DerivedData)$/i;
const excludedSource = /(?:^|[._-])(?:credentials?|secrets?|tokens?|passwd|keystore|private-key)(?:[._-]|$)/i;

function pathParts(path) {
  const parts = path.split('/');
  if (parts.some((part) => !part || /^[.-]/.test(part) || /[\\\x00-\x1f]/.test(part))) return null;
  return parts;
}

export async function prepareImplementationTarget(cwd, runId, brief, { create = true } = {}) {
  if (!isRunId(runId)) throw new Error('前端实现任务编号无效。');
  const root = await realpath(cwd);
  const explicit = /^\s*项目目录\s*[:：][ \t]*(.*)$/m.exec(brief)?.[1].trim();
  if (explicit === '.') return { absolutePath: root, relativePath: '.' };
  if (explicit !== undefined) {
    const parts = pathParts(explicit);
    if (!parts || reservedProjects.has(parts[0].toLowerCase())) throw new Error('项目目录须填写工作区内现有的项目子文件夹。');
    const absolutePath = join(root, ...parts);
    const canonical = await realpath(absolutePath).catch(() => null);
    if (canonical !== absolutePath || !(await lstat(absolutePath)).isDirectory()) {
      throw new Error('项目目录不存在，或该目录指向工作区外。');
    }
    return { absolutePath, relativePath: parts.join('/') };
  }
  const parent = join(root, 'frontend-deliverables');
  const absolutePath = join(parent, runId);
  if (create) {
    await mkdir(parent).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    if (!(await lstat(parent)).isDirectory()) throw new Error('前端交付目录无效。');
    await mkdir(absolutePath).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    if (!(await lstat(absolutePath)).isDirectory()) throw new Error('任务的前端实现目录无效。');
  }
  return { absolutePath, relativePath: relative(root, absolutePath) };
}

export async function captureImplementationFiles(target, output, runDir, version) {
  const list = /^```files[ \t]*\r?\n([\s\S]*?)^```[ \t]*(?=\r?$)/m.exec(output)?.[1];
  if (!list) return null;
  const files = [];
  let totalBytes = 0;
  for (const name of new Set(list.trim().split(/\r?\n/).map((entry) => entry.trim()))) {
    const parts = pathParts(name);
    if (!parts || files.length >= 300 || parts.some((part) => excludedDirectory.test(part) || excludedSource.test(part))) continue;
    if (!sourceExtension.test(name) && name !== 'Podfile') continue;
    const path = resolve(target.absolutePath, ...parts);
    if (await realpath(path).catch(() => null) !== path) continue;
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile() || totalBytes + info.size > 24 * 1024 * 1024) continue;
    files.push(name);
    totalBytes += info.size;
  }
  if (!files.length) return null;
  await mkdir(runDir, { recursive: true });
  if (!(await lstat(runDir)).isDirectory()) throw new Error('产物存档目录无效。');
  const temporary = join(runDir, `.source-${randomUUID()}.tmp`);
  try {
    await execute('tar', ['-czf', temporary, '--', ...files], { cwd: target.absolutePath, timeout: 15_000 });
    await rename(temporary, join(runDir, `implementation-v${version}.tar.gz`));
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
  return { files };
}
