const headingPattern = /^(#{1,6})\s+(.+)$/;
const listPattern = /^\s{0,3}([-+*]|\d+[.)])\s+(.+)$/;
const fencePattern = /^\s{0,3}(```+|~~~+).*$/;
const quotePattern = /^\s{0,3}>\s?(.*)$/;

function appendInline(parent, value) {
  const tokens = /`[^`]+`|\*\*[^*]+\*\*/g;
  let end = 0;
  for (const match of value.matchAll(tokens)) {
    parent.append(value.slice(end, match.index));
    const code = match[0].startsWith("`");
    const node = document.createElement(code ? "code" : "strong");
    node.textContent = match[0].slice(code ? 1 : 2, code ? -1 : -2);
    parent.append(node);
    end = match.index + match[0].length;
  }
  parent.append(value.slice(end));
}

function node(tag, value = "") {
  const element = document.createElement(tag);
  appendInline(element, value);
  return element;
}

function cells(line) {
  return line.trim().replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

function tableStart(lines, index) {
  const line = lines[index];
  const next = lines[index + 1];
  return line?.includes("|") && next?.includes("|")
    && cells(next).every((cell) => /^:?-{3,}:?$/.test(cell))
    && cells(line).length === cells(next).length;
}

function renderTable(lines, index, fragment) {
  const columns = cells(lines[index]);
  const container = document.createElement("div");
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const body = document.createElement("tbody");
  const header = document.createElement("tr");
  container.className = "markdown-table";
  for (const title of columns) {
    const cell = node("th", title);
    cell.scope = "col";
    header.append(cell);
  }
  head.append(header);
  let cursor = index + 2;
  while (lines[cursor]?.includes("|")) {
    const values = cells(lines[cursor]);
    if (values.length !== columns.length) break;
    const row = document.createElement("tr");
    for (const value of values) row.append(node("td", value));
    body.append(row);
    cursor += 1;
  }
  table.append(head, body);
  container.append(table);
  fragment.append(container);
  return cursor;
}

function listType(marker) {
  return /^\d/.test(marker) ? "ol" : "ul";
}

export function renderMarkdown(container, markdown) {
  const fragment = document.createDocumentFragment();
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const heading = line.match(headingPattern);
    const fence = line.match(fencePattern);
    const listItem = line.match(listPattern);
    const quote = line.match(quotePattern);

    if (!line.trim()) {
      index += 1;
    } else if (fence) {
      const code = [];
      const delimiter = new RegExp(`^\\s{0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
      index += 1;
      while (index < lines.length && !delimiter.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index += 1;
      const pre = document.createElement("pre");
      const content = document.createElement("code");
      content.textContent = code.join("\n");
      pre.append(content);
      fragment.append(pre);
    } else if (heading) {
      fragment.append(node(`h${Math.min(heading[1].length + 3, 6)}`, heading[2]));
      index += 1;
    } else if (tableStart(lines, index)) {
      index = renderTable(lines, index, fragment);
    } else if (listItem) {
      const type = listType(listItem[1]);
      const list = document.createElement(type);
      if (type === "ol") list.start = Number.parseInt(listItem[1], 10);
      while (index < lines.length) {
        const item = lines[index].match(listPattern);
        if (!item || listType(item[1]) !== type) break;
        list.append(node("li", item[2]));
        index += 1;
      }
      fragment.append(list);
    } else if (quote) {
      const quoted = [];
      while (index < lines.length) {
        const item = lines[index].match(quotePattern);
        if (!item) break;
        quoted.push(item[1]);
        index += 1;
      }
      fragment.append(node("blockquote", quoted.join("\n")));
    } else {
      const paragraph = [line];
      index += 1;
      while (index < lines.length) {
        const next = lines[index];
        if (!next.trim() || headingPattern.test(next) || listPattern.test(next)
          || fencePattern.test(next) || quotePattern.test(next) || tableStart(lines, index)) break;
        paragraph.push(next);
        index += 1;
      }
      fragment.append(node("p", paragraph.join("\n")));
    }
  }

  container.replaceChildren(fragment);
}
