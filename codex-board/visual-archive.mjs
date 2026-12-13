import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRunId } from './run-history.mjs';

const validVersion = (value) => Number.isSafeInteger(value) && value > 0;
const validDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const stageLabels = { design: '设计图', preview: '网页预览' };

function metadata({ runId, stage, version, title, note, revision, createdAt }) {
  if (!isRunId(runId) || typeof stage !== 'string' || !Object.hasOwn(stageLabels, stage) || !validVersion(version)) {
    throw new Error('请选择有效的设计图或网页预览版本。');
  }
  if ((title != null && (typeof title !== 'string' || title.length > 120))
    || (note != null && (typeof note !== 'string' || note.length > 1000))
    || (revision != null && !validVersion(revision))
    || (createdAt != null && !validDate(createdAt))) {
    throw new Error('产物档案信息有误。');
  }
  return {
    runId: runId.toLowerCase(),
    stage,
    version,
    title: title?.trim() || `${stageLabels[stage]}第 ${version} 版`,
    note: note?.trim() || '',
    revision: revision ?? null,
    createdAt: createdAt ?? null,
  };
}

export class VisualArchive {
  #pending = Promise.resolve();

  constructor(outputRoot) {
    this.outputRoot = outputRoot;
    this.file = join(outputRoot, 'visual-archive.json');
  }

  async #read() {
    let value;
    try {
      if (!(await lstat(this.file)).isFile()) throw new Error('产物档案文件无效。');
      value = JSON.parse(await readFile(this.file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      if (error instanceof SyntaxError) throw new Error('无法读取产物档案。', { cause: error });
      throw error;
    }
    if (!Array.isArray(value) || value.some((item) => !item || !validDate(item.archivedAt))) {
      throw new Error('产物档案格式无效。');
    }
    return value.map((item) => ({ ...metadata(item), archivedAt: item.archivedAt }));
  }

  async list() {
    await this.#pending;
    return this.#read();
  }

  async save(input) {
    const entry = metadata(input ?? {});
    const write = this.#pending.then(async () => {
      const entries = await this.#read();
      const index = entries.findIndex((item) => (
        item.runId === entry.runId && item.stage === entry.stage && item.version === entry.version
      ));
      const saved = { ...entry, archivedAt: entries[index]?.archivedAt ?? new Date().toISOString() };
      if (index < 0) entries.unshift(saved);
      else entries[index] = saved;

      await mkdir(this.outputRoot, { recursive: true });
      if (!(await lstat(this.outputRoot)).isDirectory()) throw new Error('产物档案目录无效。');
      const temporary = join(this.outputRoot, `.visual-archive-${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, JSON.stringify(entries, null, 2), { flag: 'wx', mode: 0o600 });
        await rename(temporary, this.file);
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
      return saved;
    });
    this.#pending = write.catch(() => {});
    return write;
  }
}
