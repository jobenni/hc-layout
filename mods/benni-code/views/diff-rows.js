// The diff as one flat list of rows with known heights, for a virtual list. No host call here.

import { hiddenRanges } from "./diff-patch.js";
import { rowStarts, withoutTabs } from "./diff-syntax.js";

export const LINE_HEIGHT = 20;
export const FILE_HEIGHT = 36;
const GAP_HEIGHT = 28;
const NOTE_HEIGHT = 44;
const PICTURE_HEIGHT = 240;
const SPACE_HEIGHT = 10;

/** Lines of one file drawn before « Afficher la suite », and how many each press adds. */
export const LINES_FIRST = 500;
export const LINES_MORE = 2000;
/** Past this many lines in all, the next files start folded. */
const LINES_UNFOLDED = 3000;
const LONGEST_LINE = 2000;
export const CONTEXT_STEP = 30;

/** @returns {Set<string>} the paths folded when a diff opens: all of them, or those past what draws quickly. */
export function firstFolds(changes, foldAll = false) {
  if (foldAll) return new Set(changes.map(({ path }) => path));
  const folded = new Set();
  let lines = 0;
  for (const { path, hunks } of changes) {
    lines += Math.min(LINES_FIRST, hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0));
    if (lines > LINES_UNFOLDED && path !== changes[0].path) folded.add(path);
  }
  return folded;
}

export const shownText = (text) => withoutTabs(text.length > LONGEST_LINE ? `${text.slice(0, LONGEST_LINE)}…` : text);
const wrappedRows = (line, columns) => (line === null ? 1 : rowStarts(shownText(line.text), columns).length);

/** What tells one line of a file from another, whatever the layout. */
export const lineId = ({ before, after }) => `${before ?? ""}:${after ?? ""}`;

/** Removed and added lines that follow each other face each other. */
export function paired(lines) {
  const pairs = [];
  let removed = [];
  let added = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1) pairs.push({ left: removed[index] ?? null, right: added[index] ?? null });
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.sign === " ") { flush(); pairs.push({ left: line, right: line }); }
    else if (line.sign === "-") { if (added.length > 0) flush(); removed.push(line); }
    else added.push(line);
  }
  flush();
  return pairs;
}

function contextLines(fileLines, start, end, shift) {
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => ({ sign: " ", text: (fileLines[start + index - 1] ?? "").replace(/\r$/, ""), before: start + index + shift, after: start + index }));
}

/** One file's body as blocks: { lines } and { gap }, hidden lines already opened included. */
function blocksOf(change, context) {
  const ranges = new Map(hiddenRanges(change, context?.lines?.length ?? null).map((range) => [range.index, range]));
  const blocks = [];
  const addRange = (range) => {
    const opened = context?.opened.get(range.index) ?? { top: 0, bottom: 0 };
    const isOpen = opened.top + opened.bottom >= range.end - range.start + 1;
    const topEnd = isOpen ? range.end : range.start + opened.top - 1;
    const bottomStart = isOpen ? range.end + 1 : range.end - opened.bottom + 1;
    if (context) blocks.push({ lines: contextLines(context.lines, range.start, topEnd, range.shift) });
    if (!isOpen) blocks.push({ gap: { index: range.index, count: bottomStart - topEnd - 1, section: change.hunks[range.index]?.section ?? "" } });
    if (context) blocks.push({ lines: contextLines(context.lines, bottomStart, range.end, range.shift) });
  };
  change.hunks.forEach((hunk, index) => {
    if (ranges.has(index)) addRange(ranges.get(index));
    // Edits of one turn may come out of order: nothing is counted between them.
    else if (index > 0) blocks.push({ gap: { index, count: null, section: hunk.section } });
    blocks.push({ lines: hunk.lines });
  });
  if (ranges.has(change.hunks.length)) addRange(ranges.get(change.hunks.length));
  return blocks.filter((block) => block.gap || block.lines.length > 0);
}

const emptyNote = ({ binary, state, from }) => {
  if (binary) return "Fichier binaire : son contenu ne se compare pas ligne à ligne.";
  if (state === "renamed") return `Renommé depuis ${from}, sans autre changement.`;
  if (state === "added") return "Nouveau fichier vide.";
  if (state === "deleted") return "Fichier supprimé.";
  return "Aucune ligne changée (droits du fichier, ou espaces ignorés).";
};

/**
 * @param view { folded: Set<path>, layout: "stacked" | "split", columns: characters in one column of text (Infinity:
 *   no wrapping), limits: Map<path, lines>, contexts: Map<path, { lines, opened: Map<index, { top, bottom }> }>,
 *   pictures: Map<path, picture> }
 */
export function diffRows(changes, view) {
  const rows = [];
  for (const change of changes) {
    const { path } = change;
    const folded = view.folded.has(path);
    const add = (kind, name, height, more) => rows.push({ kind, key: `${kind}\n${name}\n${path}`, path, height, ...more });
    add("file", "", FILE_HEIGHT, { change, folded });
    if (folded) continue;
    if (view.pictures.get(path)) add("picture", "", PICTURE_HEIGHT, { picture: view.pictures.get(path) });
    else if (change.hunks.length === 0) add("note", "", NOTE_HEIGHT, { text: emptyNote(change) });
    const limit = view.limits.get(path) ?? LINES_FIRST;
    let drawn = 0;
    let left = 0;
    for (const block of blocksOf(change, view.contexts.get(path))) {
      if (block.gap) {
        if (drawn < limit) add("gap", block.gap.index, GAP_HEIGHT, { gap: block.gap });
        continue;
      }
      const lines = view.layout === "split" ? paired(block.lines) : block.lines;
      const shown = lines.slice(0, limit - drawn);
      for (const [index, line] of shown.entries()) {
        const name = `${drawn + index}`;
        if (view.layout === "split") add("pair", name, LINE_HEIGHT * Math.max(wrappedRows(line.left, view.columns), wrappedRows(line.right, view.columns)), line);
        else add("line", name, LINE_HEIGHT * wrappedRows(line, view.columns), { line });
      }
      drawn += shown.length;
      left += lines.length - shown.length;
    }
    if (left > 0) add("more", "", GAP_HEIGHT + 8, { count: left });
    add("space", "", SPACE_HEIGHT, {});
  }
  return rows;
}

/** The start of each row in px, and the end of the last: `tops[index]` is where row `index` begins. */
export function rowTops(rows) {
  const tops = [0];
  for (const { height } of rows) tops.push(tops.at(-1) + height);
  return tops;
}

/** The row at `y` px from the top of the list, or -1 past its end. */
export function rowAt(tops, y) {
  if (y < 0 || y >= tops.at(-1)) return -1;
  let low = 0;
  let high = tops.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tops[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The lines of a row on one side ("before", "after"), or whatever it holds when stacked. */
const lineOfRow = (row, side = null) => (row.kind === "line" ? row.line : row.kind === "pair" ? (side === "before" ? row.left : row.right) : null);

/** The lines between two rows of the same file, in order. */
export function linesBetween(rows, from, to, side) {
  const [first, last] = from <= to ? [from, to] : [to, from];
  return rows.slice(first, last + 1).filter((row) => row.path === rows[from].path).map((row) => lineOfRow(row, side)).filter(Boolean);
}

/** Every place `query` is written in the diff, whatever its case: { path, id, start, end } with id from lineId. */
export function findInDiff(changes, query) {
  const wanted = query.toLowerCase();
  if (wanted === "") return [];
  const matches = [];
  for (const { path, hunks } of changes) {
    for (const hunk of hunks) {
      for (const line of hunk.lines) {
        const text = shownText(line.text).toLowerCase();
        for (let start = text.indexOf(wanted); start >= 0; start = text.indexOf(wanted, start + wanted.length)) matches.push({ path, id: lineId(line), start, end: start + wanted.length });
      }
    }
  }
  return matches;
}
