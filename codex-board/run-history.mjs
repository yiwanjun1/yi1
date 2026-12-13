import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const terminalStatuses = new Set(['completed', 'failed', 'interrupted']);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRunId(value) {
  return typeof value === 'string' && value.length === 36 && uuidPattern.test(value);
}

function isTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isSavedRun(run, id) {
  return isRunId(id) && run?.id === id && terminalStatuses.has(run.status)
    && typeof run.brief === 'string' && isTimestamp(run.createdAt)
    && (run.completedAt == null || isTimestamp(run.completedAt)) && Array.isArray(run.agents);
}

export class RunHistory {
  constructor(outputRoot) {
    this.outputRoot = outputRoot;
  }

  async save(run) {
    if (!isSavedRun(run, run?.id)) return;

    const directory = join(this.outputRoot, run.id);
    await mkdir(directory, { recursive: true });
    if (!(await lstat(directory)).isDirectory()) throw new Error('历史任务目录无效。');

    const temporary = join(directory, `.run-${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(run, null, 2), { flag: 'wx', mode: 0o600 });
      await rename(temporary, join(directory, 'run.json'));
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  async read(id) {
    if (!isRunId(id)) return null;

    const directory = join(this.outputRoot, id);
    const file = join(directory, 'run.json');
    try {
      if (!(await lstat(directory)).isDirectory() || !(await lstat(file)).isFile()) return null;
      const run = JSON.parse(await readFile(file, 'utf8'));
      return isSavedRun(run, id) ? run : null;
    } catch (error) {
      if (error instanceof SyntaxError || ['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
      throw error;
    }
  }

  async list() {
    let directories;
    try {
      directories = await readdir(this.outputRoot, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }

    const entries = [];
    for (const directory of directories) {
      if (!directory.isDirectory()) continue;

      const run = await this.read(directory.name);
      if (!run) continue;

      const { id, brief, status, createdAt } = run;
      const artifactCount = new Set([
        ...run.agents.map((agent) => agent?.artifact), run.handoff?.artifact,
      ].filter(Boolean)).size;
      entries.push({ id, brief, status, createdAt, completedAt: run.completedAt ?? null, artifactCount });
    }
    entries.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
    return entries.slice(0, 30);
  }
}
