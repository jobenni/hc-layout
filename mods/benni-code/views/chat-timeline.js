// The conversation's rows from its items: work (thinking, tools) between two messages folds into one group.
// No host call here.

/** @typedef {import("../engine/protocol.d.ts").TimelineItem} TimelineItem */

const TOOL_ICONS = {
  Bash: "terminal", Read: "book-open", Write: "file-plus", Edit: "file-pen", MultiEdit: "file-pen", NotebookEdit: "file-pen",
  Grep: "search", Glob: "search", WebSearch: "globe", WebFetch: "globe", Agent: "bot", Task: "bot", Skill: "sparkles", ToolSearch: "wrench",
  AskUserQuestion: "message-circle", TodoWrite: "list-todo", TaskCreate: "list-todo", TaskUpdate: "list-todo",
};
export const toolIcon = (tool) => TOOL_ICONS[tool] ?? (tool.startsWith("mcp__") ? "plug" : "wrench");

const KINDS_OF_WORK = [
  { tools: ["Bash"], one: "commande", many: "commandes" },
  { tools: ["Edit", "MultiEdit", "Write", "NotebookEdit"], one: "modification", many: "modifications" },
  { tools: ["Read"], one: "lecture", many: "lectures" },
  { tools: ["Grep", "Glob", "ToolSearch"], one: "recherche", many: "recherches" },
  { tools: ["WebSearch", "WebFetch"], one: "page web", many: "pages web" },
  { tools: ["Agent", "Task"], one: "sous-agent", many: "sous-agents" },
];

/** « 3 commandes, 1 lecture, réflexion »: what a folded group of work says. */
export function workSummary(items) {
  const tools = items.filter((item) => item.kind === "tool");
  const counted = KINDS_OF_WORK.map((kind) => ({ ...kind, count: tools.filter((item) => kind.tools.includes(item.tool)).length })).filter((kind) => kind.count > 0);
  const others = tools.length - counted.reduce((sum, kind) => sum + kind.count, 0);
  const parts = counted.map(({ count, one, many }) => `${count} ${count > 1 ? many : one}`);
  if (others > 0) parts.push(`${others} ${others > 1 ? "autres outils" : "autre outil"}`);
  if (parts.length === 0) return "Réflexion";
  return parts.join(", ");
}

const isWork = (item) => item.kind === "tool" || item.kind === "thinking";
const isLive = (item) => (item.kind === "tool" ? item.status === "running" : item.kind === "thinking" && item.streaming);

/**
 * A "turnEnd" row carries `answer`, the last thing Claude said before it; a "user" row `isFirst`, when nothing was
 * said before it.
 * @param {TimelineItem[]} items
 * @returns {({ key: string, kind: "item", item: TimelineItem, answer?: TimelineItem | null, isFirst?: boolean } | { key: string, kind: "work", items: TimelineItem[], live: boolean, failed: number })[]}
 */
export function timelineRows(items, { hasOlder = false, tools = "all" } = {}) {
  const rows = [];
  let answer = null;
  for (const [index, item] of items.entries()) {
    const last = rows.at(-1);
    if (item.kind === "assistant") answer = item;
    if (item.kind === "turnEnd") {
      rows.push({ key: item.id, kind: "item", item, answer });
      answer = null;
    } else if (item.kind === "user") {
      rows.push({ key: item.id, kind: "item", item, isFirst: index === 0 && !hasOlder });
      answer = null;
    } else if (!isWork(item)) {
      rows.push({ key: item.id, kind: "item", item });
    } else if (last?.kind === "work") {
      last.items.push(item);
    } else {
      rows.push({ key: `work-${item.id}`, kind: "work", items: [item] });
    }
  }
  return rows.map((row) => shownWork(row, tools)).filter((row) => row.kind !== "work" || row.items.length > 0).filter((row) => tools !== "zen" || !isQuietInZen(row)).map((row) => (row.kind === "work"
    ? { ...row, live: row.items.some(isLive), failed: row.items.filter((item) => item.kind === "tool" && item.status === "failed").length }
    : row));
}

const hasFailed = (item) => item.kind === "tool" && (item.status === "failed" || item.status === "denied");
/** `tools` is the person's choice (chat-tools.js): what each keeps of a group of work. */
const KEPT_WORK = { all: () => true, failed: (item) => hasFailed(item) || isLive(item), none: () => false, zen: () => false };
const shownWork = (row, tools) => (row.kind === "work" && tools !== "all" ? { ...row, items: row.items.filter(KEPT_WORK[tools]) } : row);
const isQuietInZen = (row) => row.item?.kind === "turnEnd" || (row.item?.kind === "notice" && row.item.tone === "info");

const HITS_MAX = 200;
const isPath = (text) => /[/.]/.test(text) && !/:\s|^\s|\s{2}/.test(text) && text.length < 400;

/**
 * What a search found, from the text its tool gave back: { path, line, text }. Empty when that text is none of the
 * shapes Grep and Glob write: « path », « path:12:text », or « 12:text » for a search in a single file.
 */
export function searchHits({ tool, input, output }) {
  if (tool !== "Grep" && tool !== "Glob") return [];
  const isCount = input?.output_mode === "count";
  const single = input?.path && /\.[\w]+$/.test(input.path) ? input.path : null;
  return output.split("\n").slice(0, HITS_MAX).flatMap((line) => {
    if (/^(Found \d+|No (files|matches) found|\[?Showing results|\(Results|--$)/.test(line)) return [];
    const inFile = single && line.match(/^(\d+)[:-](.*)$/);
    if (inFile) return [{ path: single, line: Number(inFile[1]), text: inFile[2].trim() }];
    const [, path, number, text = ""] = line.match(/^(.+?)[:-](\d+)(?:[:-](.*))?$/) ?? [];
    if (path && isPath(path)) return [{ path, line: isCount ? null : Number(number), text: isCount ? `${number} fois` : text.trim() }];
    return line.trim() !== "" && isPath(line) ? [{ path: line.trim(), line: null, text: "" }] : [];
  });
}

/** What Read gave back without its line numbers, and the number of its first line. */
export function readLines(output) {
  const lines = output.split("\n");
  const numbered = /^\s*(\d+)(?:\t|→)(.*)$/;
  const first = lines[0]?.match(numbered);
  if (!first) return { code: output, from: 1 };
  return { code: lines.map((line) => line.match(numbered)?.[2] ?? line).join("\n"), from: Number(first[1]) };
}

/** Whether a row draws the same thing: its items kept their objects (see client-state mergeThreadDetail). */
export function sameRow(a, b) {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === "item") return a.item === b.item && a.answer === b.answer && a.isFirst === b.isFirst;
  return a.items.length === b.items.length && a.items.every((item, index) => item === b.items[index]);
}

/** The row to bring up for the turn before (-1) or after (1) `key`, null at either end. `key` null starts at the end. */
export function turnBeside(rows, key, direction) {
  const turns = rows.filter((row) => row.kind === "item" && row.item.kind === "user");
  const at = turns.findIndex((row) => row.key === key);
  return turns[(at < 0 ? turns.length : at) + direction]?.key ?? null;
}

/**
 * The row at the top of what is read: `heights` by row key, `offset` in the area, `above` the room before the first
 * row. Null when the heights are not all known yet.
 */
export function rowAtTop(order, heights, offset, above) {
  let bottom = above;
  for (const key of order) {
    if (!heights.has(key)) return null;
    bottom += heights.get(key);
    if (bottom > offset + 1) return key;
  }
  return null;
}

const AT_END_SLACK = 48;

/** Whether the reader is at the bottom, so new lines should keep it there. An area not laid out yet counts as such. */
export function isAtEnd({ offset, viewport, content }) {
  return viewport === 0 || offset + viewport >= content - AT_END_SLACK;
}

/** The first non-empty line, without its Markdown marks: a live thought in one row. */
export function thoughtLine(text) {
  const lines = text.split("\n").map((line) => line.replace(/^[#>*\-\s]+/, "").replace(/\*\*|`/g, "").trim()).filter(Boolean);
  return lines.at(-1) ?? "";
}

/**
 * How much room to keep at the right of a centered column so a card of `card` px does not cover it.
 * Each px kept moves the column by half; a column that fills the width gives the card all its room.
 */
export function insetForCard(width, column, card) {
  const covered = card - (width - column) / 2;
  return covered <= 0 ? 0 : Math.min(card, covered * 2);
}

/** Where a plan goes unless the person says otherwise: « plans/extraire-le-calcul.md ». */
export function planPath(title) {
  const name = title.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return `plans/${name || "plan"}.md`;
}

/** « file:///a/b.ts#L12 », « src/a.ts:12:3 » → the path and the line it names, if any. */
export function parseFileLink(url) {
  const [, path, line] = decodeURIComponent(url.replace(/^file:\/\//, "")).match(/^(.*?)(?:(?:#L?|:)(\d+)(?:[-:]L?\d+)?)?$/);
  return { path, line: line ? Number(line) : null };
}
