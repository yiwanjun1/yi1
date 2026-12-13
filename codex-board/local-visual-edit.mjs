export const MOBILE_BUTTON_MAX_WIDTH = 720;

const maxHtmlLength = 240_000;
const cssId = /^[a-z][a-z0-9_-]{0,127}$/i;
const rawElements = new Set([
  'script', 'style', 'title', 'textarea', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript',
]);
const nonTargetContainers = new Set(['template', 'select', 'datalist', 'svg', 'math']);
const namedEntities = {
  amp: '&', apos: "'", gt: '>', lt: '<', quot: '"', nbsp: ' ',
  lowbar: '_', UnderBar: '_', fjlig: 'fj', Tab: '\t', NewLine: '\n',
};

function decodedText(value) {
  return value.replace(/&#(?:x([a-f\d]+)|(\d+));?|&([a-z][a-z\d]*);/gi, (reference, hex, decimal, named) => {
    if (named) return Object.hasOwn(namedEntities, named) ? namedEntities[named] : reference;
    const point = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)
      ? String.fromCodePoint(point)
      : '\ufffd';
  });
}

function attributesOf(source) {
  const attributes = new Map();
  const attribute = /[\t\n\f\r ]+([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'=<>`]+)))?/gy;
  let offset = 0;
  while (offset < source.length) {
    const tail = source.slice(offset);
    if (/^[\t\n\f\r ]*\/?[\t\n\f\r ]*$/.test(tail)) return { attributes, selfClosing: tail.includes('/') };
    attribute.lastIndex = offset;
    const match = attribute.exec(source);
    if (!match) return null;
    const name = match[1].toLowerCase();
    if (attributes.has(name)) return null;
    attributes.set(name, decodedText(match[2] ?? match[3] ?? match[4] ?? ''));
    offset = attribute.lastIndex;
  }
  return { attributes, selfClosing: false };
}

function inspectPreview(html) {
  if (typeof html !== 'string' || html.length > maxHtmlLength) return null;
  const doctype = /^\s*<!doctype\s+html\s*>/i.exec(html);
  if (!doctype) return null;

  const open = /<([a-z][a-z\d:-]*)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/iy;
  const close = /<\/([a-z][a-z\d:-]*)[\t\n\f\r ]*>/iy;
  const structure = ['<html', '<head', '/head', '<body', '/body', '/html'];
  const ids = new Map();
  const containers = [];
  const buttons = [];
  let stage = 0;
  let headEnd = -1;
  let bodyButton = null;
  let offset = doctype[0].length;

  while (offset < html.length) {
    const start = html.indexOf('<', offset);
    const textEnd = start < 0 ? html.length : start;
    const text = html.slice(offset, textEnd);
    if (bodyButton) bodyButton.text += text;
    if (stage !== 2 && stage !== 4 && text.trim()) return null;
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      if (end < 0) return null;
      offset = end + 3;
      continue;
    }
    close.lastIndex = start;
    open.lastIndex = start;
    const closing = close.exec(html);
    const match = closing ?? open.exec(html);
    if (!match) {
      if (stage !== 4 || /[a-z!?/]/i.test(html[start + 1] ?? '')) return null;
      if (bodyButton) bodyButton.text += '<';
      offset = start + 1;
      continue;
    }

    offset = start + match[0].length;
    const name = match[1].toLowerCase();
    const parsed = closing ? null : attributesOf(match[2]);
    if (!closing && !parsed) return null;
    if (!closing && !containers.includes('template')) {
      const id = parsed.attributes.get('id');
      if (id?.includes('&')) return null;
      if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
    }
    if (!containers.length && ['html', 'head', 'body'].includes(name)) {
      if (structure[stage] !== (closing ? '/' : '<') + name || parsed?.selfClosing || bodyButton) return null;
      if (closing && name === 'head') headEnd = start;
      stage += 1;
      continue;
    }
    if (stage !== 2 && stage !== 4) return null;

    if (!closing && rawElements.has(name)) {
      if (parsed.selfClosing) return null;
      const endTag = new RegExp(`</${name}[\\t\\n\\f\\r ]*>`, 'ig');
      endTag.lastIndex = offset;
      const end = endTag.exec(html);
      if (!end) return null;
      if (bodyButton && (name === 'textarea' || name === 'title')) bodyButton.text += html.slice(offset, end.index);
      offset = endTag.lastIndex;
    } else if ((closing && rawElements.has(name)) || name === 'plaintext') {
      return null;
    }

    if (nonTargetContainers.has(name)) {
      if (closing) {
        if (containers.pop() !== name) return null;
      } else if (!parsed.selfClosing) {
        containers.push(name);
      } else if (name !== 'svg' && name !== 'math') {
        return null;
      }
      continue;
    }

    if (stage !== 4 || containers.length || name !== 'button') continue;
    if (!closing) {
      if (bodyButton || parsed.selfClosing) return null;
      const { attributes } = parsed;
      bodyButton = {
        id: attributes.get('id'),
        ariaLabel: attributes.get('aria-label'),
        text: '',
        hidden: attributes.has('hidden') || attributes.get('aria-hidden') === 'true',
      };
    } else {
      if (!bodyButton) return null;
      const { id, ariaLabel, text: buttonText, hidden } = bodyButton;
      if (!hidden && cssId.test(id ?? '')) {
        const label = (ariaLabel?.trim() || decodedText(buttonText)).replace(/\s+/g, ' ').trim();
        buttons.push({ id, label: label.slice(0, 100) || id });
      }
      bodyButton = null;
    }
  }

  if (stage !== structure.length || headEnd < 0 || containers.length || bodyButton) return null;
  return { headEnd, targets: buttons.filter(({ id }) => ids.get(id) === 1) };
}

export function localButtonTargets(html) {
  return inspectPreview(html)?.targets ?? [];
}

export function mobileButtonEmphasis(html, targetId) {
  const preview = inspectPreview(html);
  if (typeof targetId !== 'string' || !preview?.targets.some(({ id }) => id === targetId)) {
    throw new Error('在这版网页预览中找不到唯一的目标按钮。');
  }
  const style = `<style data-yi-local-edit="mobile-button-emphasis">
@media (max-width: ${MOBILE_BUTTON_MAX_WIDTH}px) {
  button#${targetId}:enabled {
    background-color: #dac9ff;
    color: #241642;
    border-color: #eee5ff;
    box-shadow: inset 0 0 0 1px #faf6ff;
  }
}
</style>\n`;
  if (html.length + style.length > maxHtmlLength) {
    throw new Error('这版网页预览过长，不能生成局部修改。');
  }
  return html.slice(0, preview.headEnd) + style + html.slice(preview.headEnd);
}
