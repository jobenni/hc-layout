// Where a search matches in the conversation. No host call here.

const textOf = (item) => ({ user: item.text, assistant: item.markdown, plan: item.markdown, notice: item.text }[item.kind] ?? null);

/** The same text without case nor accents, each character at its own offset. */
export const folded = (text) => text.replace(/[\u00c0-\u024f]/g, (letter) => letter.normalize("NFD")[0]).toLowerCase();

/**
 * Every place `query` is said, in the order of `rows` (timelineRows). Offsets are those of the item's own text or
 * Markdown source.
 * @returns {{ key: string, start: number, end: number }[]}
 */
export function findMatches(rows, query) {
  const wanted = folded(query.trim());
  if (wanted === "") return [];
  return rows.flatMap((row) => {
    const text = row.kind === "item" ? textOf(row.item) : null;
    if (!text) return [];
    const target = folded(text);
    const found = [];
    for (let at = target.indexOf(wanted); at >= 0; at = target.indexOf(wanted, at + wanted.length)) found.push({ key: row.key, start: at, end: at + wanted.length });
    return found;
  });
}

/** The match that keeps its place when the list changed: the same one, else the last (the search starts at the end). */
export function currentMatch(matches, before) {
  const same = before ? matches.findIndex((one) => one.key === before.key && one.start === before.start) : -1;
  return same >= 0 ? same : matches.length - 1;
}

export const stepMatch = (index, count, direction) => (count === 0 ? -1 : (index + direction + count) % count);
