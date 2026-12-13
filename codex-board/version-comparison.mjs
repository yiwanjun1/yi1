import { isRunId } from './run-history.mjs';

const stageLabels = { design: '设计图', preview: '网页预览' };
const blockElements = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'button', 'caption', 'dd', 'div', 'dt',
  'figcaption', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'label',
  'legend', 'li', 'main', 'nav', 'ol', 'option', 'output', 'p', 'section', 'summary', 'td', 'th',
  'tr', 'ul',
]);
const entities = {
  amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"', middot: '·', ndash: '–', mdash: '—',
};
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const snippetLimit = 16;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function decodeText(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (!name.startsWith('#')) return Object.hasOwn(entities, name) ? entities[name] : entity;
    const point = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    if (point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return entity;
    return String.fromCodePoint(point);
  }).replace(/\s+/g, ' ').trim();
}

function pageSnippets(html) {
  const body = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(html)?.[1] ?? '';
  const source = body.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    '',
  );
  const snippets = new Set();
  let text = '';
  const add = (value) => {
    const snippet = decodeText(value);
    if (snippet) snippets.add(snippet);
  };
  const flush = () => {
    add(text);
    text = '';
  };
  for (const token of source.matchAll(/<(\/?)([a-z][\w:-]*)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>|([^<]+|<)/gi)) {
    if (token[4] !== undefined) {
      text += token[4];
      continue;
    }
    if (blockElements.has(token[2].toLowerCase())) flush();
    if (token[1]) continue;
    for (const attribute of token[3].matchAll(/([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
      const [, name, doubleQuoted, singleQuoted, bare] = attribute;
      if (/^(?:aria-label|placeholder|alt)$/i.test(name)) add(doubleQuoted ?? singleQuoted ?? bare ?? '');
    }
  }
  flush();
  return snippets;
}

function comparePageText(before, after) {
  const oldText = pageSnippets(before.html);
  const newText = pageSnippets(after.html);
  return {
    removed: [...oldText].filter((text) => !newText.has(text)),
    added: [...newText].filter((text) => !oldText.has(text)),
  };
}

function changesBetween(run, before, after) {
  const beforeTime = Date.parse(before.at);
  const afterTime = Date.parse(after.at);
  return (run.changes ?? []).filter((change) => {
    if (change.status !== 'accepted' || !change.analysis) return false;
    if (Number.isSafeInteger(before.revision) && Number.isSafeInteger(after.revision)) {
      return change.revision > before.revision && change.revision <= after.revision;
    }
    const confirmedTime = Date.parse(change.decidedAt);
    return confirmedTime > beforeTime && confirmedTime <= afterTime;
  });
}

function limitedText(value) {
  const characters = Array.from(value);
  return escapeHtml(characters.length > 180 ? `${characters.slice(0, 180).join('')}…` : value);
}

function renderSnippets(title, snippets, tone) {
  const items = snippets.slice(0, snippetLimit).map((snippet) => `<li>${limitedText(snippet)}</li>`).join('');
  const rest = snippets.length > snippetLimit
    ? `<p class="muted">另外还有 ${snippets.length - snippetLimit} 条，可在上方打开页面查看。</p>`
    : '';
  return `<div class="snippet-card ${tone}">
    <h3>${title}<span class="count">${snippets.length}</span></h3>
    ${items ? `<ul>${items}</ul>` : '<p class="muted">无</p>'}
    ${rest}
  </div>`;
}

function renderImpacts(label, items) {
  return `<div>
    <h4>${label}</h4>
    ${items?.length ? `<ul>${items.map((value) => `<li>${escapeHtml(value)}</li>`).join('')}</ul>`
    : '<p class="muted">记录中没有列出影响。</p>'}
  </div>`;
}

function renderChange(change) {
  const { analysis } = change;
  const title = Number.isSafeInteger(change.revision) ? `需求第 ${change.revision} 版` : '已确认变更';
  const local = change.localEdit?.status === 'applied' ? change.localEdit : null;
  const rules = (analysis.rules ?? []).map(({ oldRule, newRule }) => `<dl class="rule">
    <div><dt>原规则</dt><dd>${escapeHtml(oldRule)}</dd></div>
    <div><dt>新规则</dt><dd>${escapeHtml(newRule)}</dd></div>
  </dl>`).join('');
  return `<article class="change-card">
    <h3>${title}</h3>
    ${change.feedback ? `<p>${escapeHtml(change.feedback)}</p>` : ''}
    ${local ? `<p><strong>已应用的局部修改</strong> 手机端的「${escapeHtml(local.targetLabel)}」按钮在可用时以高对比配色突出显示，适用宽度不超过 ${escapeHtml(local.maxWidth)} px。</p>` : ''}
    ${rules}
    <div class="columns">
      ${renderImpacts('受影响的页面或操作', analysis.pages)}
      ${renderImpacts('受影响的接口', analysis.interfaces)}
    </div>
  </article>`;
}

function renderPane(label, stage, artifact, url) {
  const completed = Date.parse(artifact.at);
  const approved = Date.parse(artifact.approvedAt);
  const time = Number.isFinite(completed) ? dateFormat.format(completed) : '';
  const confirmation = Number.isFinite(approved) ? `已确认 · ${dateFormat.format(approved)}` : '暂无确认记录';
  const title = `${label} · ${stage}第 ${artifact.version} 版`;
  return `<article class="pane">
    <header class="pane-header">
      <div>
        <h2>${title}</h2>
        <p class="muted">${time ? `产出于 ${escapeHtml(time)} · ` : ''}${escapeHtml(confirmation)}</p>
      </div>
      <a href="${escapeHtml(url.split('?')[0])}" target="_blank" rel="noopener noreferrer">单独打开</a>
    </header>
    <iframe title="${title}" src="${escapeHtml(url)}" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
  </article>`;
}

export function renderVersionComparison({ run, stage, before, after, beforeUrl, afterUrl }) {
  const label = Object.hasOwn(stageLabels, stage) ? stageLabels[stage] : null;
  const validVersion = (artifact) => Number.isSafeInteger(artifact?.version) && artifact.version > 0
    && typeof artifact.html === 'string';
  const expectedUrl = (artifact) => `/preview/${run.id}/${stage}/${artifact.version}?embed=1`;
  if (!label || !isRunId(run?.id) || !validVersion(before) || !validVersion(after)
    || before.version >= after.version || beforeUrl !== expectedUrl(before) || afterUrl !== expectedUrl(after)) {
    throw new Error('无法对比所选版本。');
  }
  const { removed, added } = comparePageText(before, after);
  const changes = changesBetween(run, before, after);
  const narrowReview = changes.some((change) => change.localEdit?.status === 'applied');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${label}版本对比</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #edf5fd; color: #162b47; font: 15px/1.6 system-ui, sans-serif; }
    main { width: min(100% - 48px, 1640px); margin-inline: auto; padding-block: 32px 64px; }
    h1, h2, h3, h4, p { margin: 0; }
    h1 { font-size: clamp(25px, 3vw, 42px); line-height: 1.2; }
    h2 { font-size: 20px; }
    h3 { font-size: 16px; }
    h4 { font-size: 14px; }
    p + p, h1 + p, h2 + p, h3 + p { margin-top: 6px; }
    a { color: #1759a1; text-underline-offset: 3px; }
    a:focus-visible, iframe:focus-visible { outline: 3px solid #287bc8; outline-offset: 3px; }
    .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
    .comparison-view { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 16px; align-items: center; }
    .comparison-view label { display: inline-flex; align-items: center; gap: 5px; }
    main:has(#comparison-phone:checked) iframe { width: min(100%, 390px); margin-inline: auto; }
    .muted { color: #48617e; font-size: 13px; }
    .columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .panes, .section { margin-top: 24px; }
    .pane, .snippet-card, .change-card { background: #fbfdff; border: 1px solid #bfd6ed; border-radius: 13px; }
    .pane { overflow: hidden; }
    .pane-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; padding: 12px 16px; }
    iframe { display: block; width: 100%; height: 68vh; min-height: 420px; border: 0; border-top: 1px solid #d3e3f3; background: #fff; }
    .section > p { margin-bottom: 12px; }
    .snippet-card, .change-card { padding: 14px 16px; overflow-wrap: anywhere; }
    .count { margin-left: 8px; font-size: 12px; color: #48617e; }
    .removed h3 { color: #a13131; }
    .added h3 { color: #176744; }
    ul { margin: 8px 0 0; padding-left: 22px; }
    li + li { margin-top: 4px; }
    .change-card + .change-card { margin-top: 12px; }
    .rule { margin: 10px 0 14px; padding: 10px 12px; border-radius: 8px; background: #edf5fd; }
    .rule div + div { border-top: 1px solid #d3e3f3; }
    .rule div { padding: 4px 0; }
    dt { font-weight: 600; }
    dd { margin: 0; }
    @media (max-width: 860px) {
      main { width: calc(100% - 24px); padding-top: 16px; }
      .columns { grid-template-columns: minmax(0, 1fr); }
    }
  </style>
</head>
<body>
  <main>
    <header class="top">
      <div><h1>${label}版本对比</h1><p class="muted">两侧可以独立滚动和操作。</p></div>
      <a href="#page-changes">查看变更摘要</a>
    </header>
    ${narrowReview ? `<div class="comparison-view" role="group" aria-label="对比宽度">
      <label><input name="comparison-width" type="radio" id="comparison-phone" checked> 手机宽度（390 px）</label>
      <label><input name="comparison-width" type="radio"> 随窗口宽度</label>
    </div>` : ''}
    <section class="columns panes" aria-label="新旧版本">
      ${renderPane('旧版', label, before, beforeUrl)}
      ${renderPane('新版', label, after, afterUrl)}
    </section>
    <section class="section" id="page-changes" aria-labelledby="page-changes-title">
      <h2 id="page-changes-title">页面文案变化</h2>
      <p class="muted">从两版的静态文字、按钮和控件标签提取。脚本动态生成的内容可以在上方操作对照。</p>
      <div class="columns">
        ${renderSnippets('旧版独有', removed, 'removed')}
        ${renderSnippets('新版新增', added, 'added')}
      </div>
    </section>
    <section class="section" aria-labelledby="recorded-changes-title">
      <h2 id="recorded-changes-title">已确认的需求变更</h2>
      <p class="muted">页面、操作和接口的影响来自看板中已确认的需求变更记录。</p>
      ${changes.length ? changes.map(renderChange).join('') : '<p class="muted">两版之间没有已确认的变更记录。</p>'}
    </section>
  </main>
</body>
</html>`;
}
