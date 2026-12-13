import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { buildReviewPackage } from './review-package.mjs';

const run = {
  id: 'b748351a-a45c-4305-bc28-e5eaa537804d',
  brief: '原始任务。项目目录：/Users/test/raw-project',
  revision: 2,
  approvedStages: ['design'],
  changes: [
    { status: 'accepted', revision: 1, decidedAt: '2026-11-27T10:00:00Z', feedback: '初始版反馈', analysis: {} },
    {
      status: 'accepted', revision: 2, decidedAt: '2026-12-02T10:00:00Z', feedback: '加队伍选择',
      analysis: {
        rules: [{ oldRule: '固定队伍', newRule: '可选队伍' }],
        pages: ['开始页'], interfaces: ['队伍选项'],
      },
    },
    { status: 'awaiting_decision', revision: null, feedback: '暂不带出', analysis: {} },
  ],
};

const html = (title, body) => `<!doctype html><html lang="zh-CN"><head><title>${title}</title></head><body>${body}</body></html>`;
const design = {
  version: 4, revision: 2, at: '2026-12-03T10:00:00Z',
  html: html('回声贪吃蛇 · 设计评审', '<h1>设计图</h1>'),
  summary: '## 布局\n- 棋盘在中间\n## 待确认事项\n- 标题需要短一些吗？',
};
const preview = {
  version: 3, revision: 2, at: '2026-12-04T10:00:00Z',
  html: html('回声贪吃蛇｜网页交互预览', `<p>/Users/test/raw-project</p><img src="file:///private/input.png">
<button id="start">开始</button><script>document.querySelector('#start').onclick=()=>document.body.dataset.started='yes'</script>`),
  summary: '## 原型\n- 点开始进入队伍选择\n- [本机页](http://127.0.0.1:4317/a)\n```html\nprivate-raw-source\n```',
};

function openEntries(zip) {
  const footer = zip.length - 22;
  assert.equal(zip.readUInt32LE(footer), 0x06054b50);
  const count = zip.readUInt16LE(footer + 10);
  const entries = new Map();
  let index = zip.readUInt32LE(footer + 16);
  for (let entry = 0; entry < count; entry += 1) {
    assert.equal(zip.readUInt32LE(index), 0x02014b50);
    assert.equal(zip.readUInt16LE(index + 10), 8);
    const length = zip.readUInt32LE(index + 20);
    const nameLength = zip.readUInt16LE(index + 28);
    const name = zip.toString('utf8', index + 46, index + 46 + nameLength);
    const local = zip.readUInt32LE(index + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + nameLength;
    const content = inflateRawSync(zip.subarray(start, start + length));
    assert.equal(content.byteLength, zip.readUInt32LE(index + 24));
    entries.set(name, content.toString('utf8'));
    index += 46 + nameLength;
  }
  return entries;
}

test('老板评审包含当前设计和网页版本，离线隔离浏览器不丢示例操作', () => {
  const result = buildReviewPackage({ run, projectName: 'demo2', design, preview });
  assert.equal(result.fileName, 'review-b748351a-r2-design-v4-preview-v3.zip');
  const files = openEntries(result.bytes);
  assert.deepEqual([...files.keys()], ['index.html', 'review.md', 'design.html', 'preview.html']);
  const index = files.get('index.html');
  assert.match(index, /<h1>回声贪吃蛇 · 评审包<\/h1>/);
  assert.match(index, /href="design.html">打开设计图第 4 版/);
  assert.match(index, /href="preview.html">打开网页预览第 3 版/);
  assert.match(index, /已确认/);
  assert.match(index, /待评审/);
  assert.match(index, /标题需要短一些吗？/);
  assert.match(index, /固定队伍.*可选队伍/);
  assert.match(index, /开始页/);
  assert.match(index, /队伍选项/);
  assert.doesNotMatch(index + files.get('review.md'), /初始版反馈|暂不带出|127\.0\.0\.1|\/Users\/|private-raw-source/);
  const wrapper = files.get('preview.html');
  assert.match(wrapper, /frame-src data:/);
  assert.match(wrapper, /sandbox="allow-scripts"/);
  const inner = Buffer.from(wrapper.match(/base64,([^"]+)"/)[1], 'base64').toString('utf8');
  assert.match(inner, /<head><meta http-equiv="Content-Security-Policy"/);
  assert.match(inner, /connect-src &#39;none&#39;/);
  assert.match(inner, /onclick=\(\)=>document\.body\.dataset\.started='yes'/);
  assert.doesNotMatch(inner, /\/Users\/|file:\/\/|\/private\/input\.png/);
});

test('按历史版本导出时只包含该份产物及当时的说明', () => {
  const old = { ...design, version: 1, revision: undefined, at: '2026-11-29T10:00:00Z' };
  const result = buildReviewPackage({
    run, projectName: 'demo2', design: old, preview, selected: { stage: 'design', version: 1 },
  });
  assert.equal(result.fileName, 'review-b748351a-r1-design-v1.zip');
  const files = openEntries(result.bytes);
  assert.deepEqual([...files.keys()], ['index.html', 'review.md', 'design.html']);
  assert.match(files.get('index.html'), /历史版本/);
  assert.doesNotMatch(files.get('index.html') + files.get('review.md'), /加队伍选择|网页预览第 3 版/);
});

test('没有匹配的可评审产物时拒绝生成空包', () => {
  assert.throws(() => buildReviewPackage({
    run, design, preview, selected: { stage: 'preview', version: 9 },
  }), /没有可导出的评审材料/);
});
