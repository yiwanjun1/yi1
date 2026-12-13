import { deflateRawSync } from 'node:zlib';

const stageInfo = {
  design: { label: '设计图', file: 'design.html', prompt: '确认页面布局、操作入口和主要文案。' },
  preview: { label: '网页预览', file: 'preview.html', prompt: '走一遍主要操作，核对结果和异常提示。' },
};
const offlinePolicy = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
  'img-src data:', 'font-src data:', 'media-src data:', "connect-src 'none'",
  "base-uri 'none'", "form-action 'none'",
];
const localReferences = /file:\/\/[^\s<>"'`]+|https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/[^\s<>"'`]*)?|(?:\/(?:Users|home|private|tmp|var|Volumes|etc)\/|\b[a-z]:[\\/]+(?:Users|Windows|Program Files|Temp)[\\/]+)[^<>"'`\r\n]+/gi;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function reviewText(value, limit = 200) {
  return String(value ?? '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/(?:[a-z]+:\/\/|\/\/)[^\s]+/gi, '')
    .replace(/(?:\/(?:Users|home|private|tmp|var|Volumes|etc)\/|[a-z]:[\\/]).*$/gim, '')
    .replace(/[\x00-\x1f\x7f]+|\s{2,}/g, ' ')
    .trim()
    .slice(0, limit);
}

function dateLabel(value) {
  const date = Date.parse(value);
  return Number.isFinite(date) ? new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'short', timeStyle: 'short',
  }).format(date) : '';
}

function artifactNotes(artifacts) {
  const suggestions = [];
  const questions = [];
  for (const artifact of artifacts) {
    const lines = String(artifact.summary ?? '').replace(/```[\s\S]*?```/g, '').split(/\r?\n/);
    const details = [];
    const pending = [];
    let inPending = false;
    for (const line of lines) {
      const heading = line.match(/^\s*(?:#{1,6}\s+|\*\*|>\s*)(.*)$/);
      if (heading) {
        inPending = /待确认|需确认|评审问题/.test(heading[1]);
        continue;
      }
      const point = reviewText(line.replace(/^\s*(?:[-*+]\s+|\d+[.)、]\s*)/, ''));
      if (point) (inPending ? pending : details).push(point);
    }
    for (const point of details.slice(0, 2)) suggestions.push(`审阅${artifact.label}时，请留意「${point}」。`);
    questions.push(...(pending.length ? pending.slice(0, 3) : [artifact.prompt]));
  }
  return { suggestions, questions: [...new Set(questions)] };
}

function revisionFor(run, artifact) {
  if (!artifact) return Number.isSafeInteger(run.revision) && run.revision > 0 ? run.revision : null;
  if (Number.isSafeInteger(artifact.revision) && artifact.revision > 0) return artifact.revision;
  const artifactTime = Date.parse(artifact.at);
  if (!Number.isFinite(artifactTime)) return null;
  return Math.max(1, ...(run.changes ?? []).filter((change) =>
    change.status === 'accepted' && change.revision > 0 && Date.parse(change.decidedAt) <= artifactTime,
  ).map((change) => change.revision));
}

function revisionNotes(run, revision) {
  const changes = (run.changes ?? []).filter((change) => change.status === 'accepted' && change.revision === revision);
  const notes = [];
  for (const { analysis, feedback } of changes) {
    if (!analysis) continue;
    const request = reviewText(feedback);
    if (request) notes.push(`本轮反馈为「${request}」。`);
    for (const { oldRule, newRule } of (analysis.rules ?? []).slice(0, 4)) {
      const previous = reviewText(oldRule);
      const next = reviewText(newRule);
      if (previous && next) notes.push(`「${previous}」改为「${next}」。`);
    }
    for (const [label, values] of [['受影响的页面', analysis.pages], ['受影响的接口', analysis.interfaces]]) {
      const description = (values ?? []).slice(0, 4).map((value) => reviewText(value, 100)).filter(Boolean).join('、');
      if (description) notes.push(`${label}包括 ${description}。`);
    }
  }
  return notes;
}

function reviewTitle(artifacts, projectName) {
  for (const { html } of [...artifacts].reverse()) {
    const htmlTitle = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const title = reviewText((htmlTitle ?? '').replace(/&(?:amp|quot|lt|gt|nbsp|#39);/gi, (entity) => ({
      '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&#39;': "'",
    })[entity.toLowerCase()]), 80)
      .replace(/\s*[·｜|:：–—-]\s*(?:设计(?:评审|图|稿)|网页(?:交互)?(?:预览|原型)|交互(?:预览|原型)|评审包)$/u, '')
      .trim();
    if (title && !/^(?:前端评审|设计评审|设计图|网页(?:交互)?(?:预览|原型)|交互(?:预览|原型)|评审包)$/u.test(title)) {
      return title;
    }
  }
  return reviewText(String(projectName ?? '').split(/[\\/]/).at(-1), 80) || '前端项目';
}

function policyTag(directives) {
  return `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(directives.join('; '))}">`;
}

function offlineArtifact(artifact) {
  const html = artifact.html.replace(localReferences, '').replace(/<head(?:\s+[^>]*)?>/i, (head) => `${head}${policyTag([
    ...offlinePolicy, "frame-src 'none'", "object-src 'none'", "worker-src 'none'",
  ])}`);
  const url = `data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`;
  const title = `${artifact.label}第 ${artifact.version} 版`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
${policyTag([...offlinePolicy, 'frame-src data:', "object-src 'none'"])}
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>
body{margin:0;height:100dvh;min-height:100vh;display:flex;flex-direction:column;font:15px system-ui,sans-serif;color:#16324e;background:#edf4fc}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 16px;border-bottom:1px solid #cbdcee}a{color:#204f81}iframe{width:100%;min-height:0;flex:1;border:0;background:white}
</style></head><body>
<header><strong>${title}</strong><a href="index.html">返回评审包</a></header>
<iframe title="${title}" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${url}"></iframe>
</body></html>`;
}

function noteSection(title, notes) {
  if (!notes.length) return '';
  return `<section><h2>${title}</h2><ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul></section>`;
}

function reviewIndex(project, revision, artifacts, notes, changes) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
${policyTag(["default-src 'none'", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'"])}
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(project)} · 评审包</title>
<style>
body{margin:0;background:#edf4fc;color:#16324e;font:16px/1.6 system-ui,sans-serif}
main{width:min(720px,calc(100% - 32px));margin:clamp(24px,7vw,72px) auto}
h1{font-size:clamp(26px,5vw,42px);line-height:1.2;margin:0}h2{font-size:18px;margin:0 0 8px}
p{margin:10px 0 18px}section{background:#fff;border:1px solid #cbdcee;border-radius:12px;padding:16px;margin:14px 0}
.artifacts{padding:0;list-style:none}.artifacts li+li{margin-top:12px}.artifacts small{display:block;color:#405c77}
a{color:#204f81;font-weight:650}a:focus-visible{outline:2px solid #2462ab;outline-offset:3px}
ul{padding-left:22px;margin:0}li+li{margin-top:4px}
</style></head><body><main>
<h1>${escapeHtml(project)} · 评审包</h1>
<p>${revision ? `需求第 ${revision} 版。 ` : ''}解压后可以在浏览器里直接查看。请反馈具体页面、操作和希望的结果。</p>
<section><h2>本次评审材料</h2><ul class="artifacts">
${artifacts.map(({ file, label, version, status, at }) => {
    const date = dateLabel(at);
    return `<li><a href="${file}">打开${label}第 ${version} 版</a><small>${status}${date ? ` · ${date}` : ''}</small></li>`;
  }).join('\n')}
</ul></section>
${noteSection('本轮变更', changes)}
${noteSection('评审提示', notes.suggestions)}
${noteSection('请确认', notes.questions)}
<a href="review.md">查看文字版评审说明</a>
</main></body></html>`;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

function makeZip(files) {
  // These fixed entry names and small documents fit the standard ZIP directory without ZIP64.
  const localEntries = [];
  const centralEntries = [];
  let offset = 0;
  for (const [fileName, content] of files) {
    const name = Buffer.from(fileName);
    const plain = Buffer.from(content);
    const packed = deflateRawSync(plain);
    let crc = 0xffffffff;
    for (const byte of plain) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
    crc = (crc ^ 0xffffffff) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(plain.length, 22);
    local.writeUInt16LE(name.length, 26);
    localEntries.push(local, name, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    // The version, flags, method, dates, CRC, sizes, and name length match the local header.
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    centralEntries.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centralEntries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localEntries, directory, end]);
}

export function buildReviewPackage({ run, projectName, design, preview, selected }) {
  const artifacts = Object.entries({ design, preview }).flatMap(([stage, artifact]) => {
    if (!artifact || (selected && (selected.stage !== stage || selected.version !== artifact.version))
      || !artifact.html || !Number.isSafeInteger(artifact.version) || artifact.version < 1) return [];
    const status = artifact.approvedAt || (!selected && run.approvedStages?.includes(stage))
      ? '已确认' : selected ? '历史版本' : '待评审';
    return [{ ...artifact, ...stageInfo[stage], stage, status }];
  });
  if (!artifacts.length) throw new Error('当前没有可导出的评审材料。');
  const project = reviewTitle(artifacts, projectName);
  const revision = revisionFor(run, selected ? artifacts[0] : null);
  const notes = artifactNotes(artifacts);
  const changes = revisionNotes(run, revision);
  const reviewLines = [
    `# ${project} · 评审包`,
    ...(revision ? [`需求第 ${revision} 版。`] : []),
    '解压后，在浏览器里打开 index.html。请反馈具体页面、操作和希望的结果。',
    '## 本次评审材料',
    ...artifacts.map(({ file, label, version, status }) => `- ${label}第 ${version} 版 · ${status} · ${file}`),
    ...(changes.length ? ['## 本轮变更', ...changes.map((line) => `- ${line}`)] : []),
    ...(notes.suggestions.length ? ['## 评审提示', ...notes.suggestions.map((line) => `- ${line}`)] : []),
    '## 请确认',
    ...notes.questions.map((line) => `- ${line}`),
  ];
  const runPrefix = String(run.id ?? '').match(/^[a-f\d]{8}/i)?.[0] ?? 'frontend';
  const versionLabel = artifacts.map(({ stage, version }) => `${stage}-v${version}`).join('-');
  const fileName = `review-${runPrefix}${revision ? `-r${revision}` : ''}-${versionLabel}.zip`;
  return {
    fileName,
    bytes: makeZip([
      ['index.html', reviewIndex(project, revision, artifacts, notes, changes)],
      ['review.md', `${reviewLines.join('\n\n')}\n`],
      ...artifacts.map((artifact) => [artifact.file, offlineArtifact(artifact)]),
    ]),
  };
}
