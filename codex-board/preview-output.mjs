const maxHtmlLength = 240_000;

export function extractStagePreview(output) {
  if (typeof output !== 'string') return null;
  const blocks = [...output.matchAll(/^```html[ \t]*\r?\n([\s\S]*?)^\s*```[ \t]*(?=\r?$)/gim)];
  if (blocks.length !== 1) return null;
  const [block] = blocks;
  const html = block[1].trim();
  if (html.length > maxHtmlLength || !/^<!doctype\s+html\s*>\s*<html\b/i.test(html)
      || !/<head(?:\s[^>]*)?>[\s\S]*<\/head>/i.test(html)
      || !/<body(?:\s[^>]*)?>[\s\S]*<\/body>\s*<\/html>$/i.test(html)) return null;
  return {
    html,
    summary: (output.slice(0, block.index) + output.slice(block.index + block[0].length)).trim(),
  };
}

export function extractPreviewHtml(output) {
  return extractStagePreview(output)?.html ?? null;
}
