import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localButtonTargets, mobileButtonEmphasis, MOBILE_BUTTON_MAX_WIDTH } from './local-visual-edit.mjs';

function page(body, head = '<title>游戏预览</title>') {
  return `<!doctype html><html lang="zh-CN"><head>${head}</head><body>${body}</body></html>`;
}

test('读取真正可定位的按钮，并忽略 HTML 字符串与非活动模板', () => {
  const html = page(`
    <!-- <button id="comment">注释</button> -->
    <script>const markup = '<button id="script">脚本字符串</button>';</script>
    <style>.example::after {content:"<button id='style'>样式字符串</button>";}</style>
    <template><button id="template">模板按钮</button></template>
    <div title="<button id='attribute'>属性字符串</button>"></div>
    <button id="rewind" aria-describedby="rewind-status" type="button" disabled><span>回溯</span></button>
    <button id="pause" aria-label="暂停 &amp; 继续">暂停</button>
    <button id="hidden-control" hidden>隐藏</button>
  `);

  assert.deepEqual(localButtonTargets(html), [
    { id: 'rewind', label: '回溯' },
    { id: 'pause', label: '暂停 & 继续' },
  ]);
});

test('手机版按钮样式可去除，原有 HTML 与游戏脚本逐字保留', () => {
  const html = page(
    '<button id="rewind" disabled>回溯</button><script>let score = 0; let stackedMoves = [];</script>',
    '<style>.sample { content: "</head>"; }</style><script>const example = "</head>";</script>',
  );
  const edited = mobileButtonEmphasis(html, 'rewind');
  const patch = /<style data-yi-local-edit="mobile-button-emphasis">[\s\S]*?<\/style>\n/.exec(edited)?.[0];

  assert.ok(patch);
  assert.match(patch, new RegExp(`@media \\(max-width: ${MOBILE_BUTTON_MAX_WIDTH}px\\)`));
  assert.match(patch, /button#rewind:enabled/);
  assert.doesNotMatch(patch, /^\s*(?:padding|margin|width|height|position|display|font-size)\s*:/im);
  assert.ok(edited.includes(`</script>${patch}</head>`));
  assert.equal(edited.replace(patch, ''), html);
  assert.deepEqual(localButtonTargets(edited), localButtonTargets(html));
});

test('拒绝重复 ID、不支持的选择器、损坏的按钮与脚本中的假按钮', () => {
  const badDocuments = [
    page('<button id="rewind">回溯</button><button id="rewind">另一个</button>'),
    page('<button id="rewind">回溯</button><div id="rewi&#110;d"></div>'),
    page('<button id="rewind">回溯</button>').replace('<html ', '<html id="rewind" '),
    page('<button id="rewind" id="duplicate">重复属性</button>'),
    page('<button id="rewind">缺失结束标签'),
    page('<span id="rewind">回溯</span>'),
    page('<script>const target = "<button id=rewind>回溯</button>";</script>'),
    page('<button id="rewind">回溯</button>').replace('</head>', ''),
  ];
  for (const html of badDocuments) {
    assert.throws(() => mobileButtonEmphasis(html, 'rewind'), /唯一的目标按钮/);
  }
  assert.throws(() => mobileButtonEmphasis(page('<button id="rewind">回溯</button>'), 'rewind, body'), /唯一的目标按钮/);
});
