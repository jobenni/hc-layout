/**
 * Splits Markdown at its top-level code fences: [{ kind: "text", markdown, start }, { kind: "code", language, code,
 * closed, start }]; `start` is where the block's own text begins in the source.
 * A fence still open (a message being written) runs to the end.
 */
export function markdownBlocks(markdown) {
  const blocks = [];
  let text = { lines: [], start: 0 };
  let fence = null;
  let offset = 0;
  const endText = () => {
    const joined = text.lines.join("\n");
    if (joined.trim()) blocks.push({ kind: "text", markdown: joined.trim(), start: text.start + joined.length - joined.trimStart().length });
  };
  const endFence = (closed) => blocks.push({ kind: "code", language: fence.language, code: fence.lines.join("\n"), closed, start: fence.start });
  for (const line of markdown.split("\n")) {
    offset += line.length + 1;
    if (fence === null) {
      const opening = line.match(/^(`{3,}|~{3,})\s*([^`]*)$/);
      if (!opening) { text.lines.push(line); continue; }
      endText();
      fence = { mark: opening[1], language: opening[2].trim().split(/\s+/)[0], lines: [], start: offset };
    } else if (line.trimEnd().startsWith(fence.mark) && /^[`~]+$/.test(line.trim())) {
      endFence(true);
      fence = null;
      text = { lines: [], start: offset };
    } else {
      fence.lines.push(line);
    }
  }
  if (fence) endFence(false);
  else endText();
  return blocks;
}

const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * One text block with its tables apart: { kind: "table", markdown, start } between the texts, whose shape stays the
 * same. A table is a line with bars, a rule under it, and the lines with bars that follow.
 */
export function withTables(block) {
  const lines = block.markdown.split("\n");
  const parts = [];
  let from = 0;
  let offset = 0;
  const offsets = lines.map((line) => { const at = offset; offset += line.length + 1; return at; });
  const push = (kind, first, end) => {
    const markdown = lines.slice(first, end).join("\n");
    const lead = markdown.length - markdown.trimStart().length;
    if (markdown.trim() !== "") parts.push({ kind, markdown: kind === "table" ? markdown : markdown.trim(), start: block.start + offsets[first] + (kind === "table" ? 0 : lead) });
  };
  let isInFence = false;
  for (let at = 0; at < lines.length; at += 1) {
    if (/^\s*(`{3,}|~{3,})/.test(lines[at])) isInFence = !isInFence;
    if (isInFence || !lines[at].includes("|") || !TABLE_RULE.test(lines[at + 1] ?? "") || !lines[at + 1].includes("-")) continue;
    let end = at + 2;
    while (end < lines.length && lines[end].includes("|")) end += 1;
    push("text", from, at);
    push("table", at, end);
    from = end;
    at = end - 1;
  }
  push("text", from, lines.length);
  return parts;
}

/** A table as spreadsheets paste it: cells between tabs, without Markdown's marks. */
export function tableCells(markdown) {
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.replaceAll("\\|", "|").replace(/\*\*|`/g, "").trim());
  return markdown.split("\n").filter((line, index) => index !== 1 && line.trim() !== "").map((line) => cells(line).join("\t")).join("\n");
}

/** A part longer than this ends at its next blank line, then at its next list item. */
const SECTION_LENGTH = 1500;
const LIST_LENGTH = 3000;

/**
 * One text block in parts of the same shape: Herdr draws nothing of a long text given in one piece. Cut before
 * headings and paragraphs, and in a long list before an item of its first level. A fence or a table is never cut.
 */
export function textSections({ markdown, start }) {
  const sections = [];
  let section = { lines: [], start: 0 };
  let length = 0;
  let offset = 0;
  let fence = null;
  let wasBlank = true;
  for (const line of markdown.split("\n")) {
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1] ?? null;
    const startsText = /^[^\s\-*+|>\d]/.test(line);
    const startsItem = /^([-*+]|\d+[.)])\s/.test(line);
    const isCut = fence === null && length > 0 && (/^#{1,6}\s/.test(line) || (wasBlank && startsText && length > SECTION_LENGTH) || (startsItem && length > LIST_LENGTH));
    if (isCut) {
      sections.push(section);
      section = { lines: [], start: offset };
      length = 0;
    }
    if (mark !== null) fence = fence === null ? mark : mark.startsWith(fence) ? null : fence;
    section.lines.push(line);
    length += line.length + 1;
    offset += line.length + 1;
    wasBlank = line.trim() === "";
  }
  return [...sections, section].map((one) => ({ kind: "text", markdown: one.lines.join("\n").trimEnd(), start: start + one.start })).filter((one) => one.markdown.trim() !== "");
}
