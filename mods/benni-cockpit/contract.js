// What an agent writes in its contract files (<appdir>/benni/cockpit/{titles,steps,reports,asks}/
// <sessionId>.md) and what the SessionStart hook writes in terminals/<terminalId>.json, read into
// plain values. Text in, values out: the files are read elsewhere.

const CHECKLIST_ITEM = /^\s*-\s\[([ xX])\]\s+(\S.*?)\s*$/;

/** Steps file: `- [ ] étape` and `- [x] étape` lines, the others ignored. */
export function readChecklist(text) {
  const items = [];
  for (const line of (text ?? "").split(/\r?\n/)) {
    const match = CHECKLIST_ITEM.exec(line);
    if (match) items.push({ text: match[2], done: match[1] !== " " });
  }
  const currentIndex = items.findIndex((item) => !item.done);
  return {
    done: items.filter((item) => item.done).length,
    total: items.length,
    current: currentIndex === -1 ? null : items[currentIndex].text,
    currentIndex: currentIndex === -1 ? null : currentIndex,
    items,
  };
}

export const MAX_TITLE = 70;

/** Titles file: its first non-blank line, without a Markdown `#`, at most MAX_TITLE characters. */
export function readTitle(text) {
  const firstLine = (text ?? "").split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const title = firstLine.replace(/^\s*#+\s*/, "").trim();
  if (title === "") return null;
  const characters = [...title];
  if (characters.length <= MAX_TITLE) return title;
  return characters.slice(0, MAX_TITLE - 1).join("").trimEnd() + "…";
}

export const MAX_REPORT_LINES = 5;

/** Reports file: its non-blank lines, at most MAX_REPORT_LINES. */
export function readReport(text) {
  const lines = (text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "");
  return { lines: lines.slice(0, MAX_REPORT_LINES), truncated: lines.length > MAX_REPORT_LINES };
}

/** Asks file: the question, or null when the file holds only blanks. */
export function readAsk(text) {
  const question = (text ?? "").trim();
  return question === "" ? null : question;
}

/** Session ids and terminal ids become file names: letters, digits, `.`, `_`, `-`, no leading dot. */
export function isSafeId(id) {
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
}

/** terminals/<terminalId>.json, as the SessionStart hook writes it. */
export function readBinding(text) {
  let binding;
  try {
    binding = JSON.parse(text);
  } catch {
    return null;
  }
  if (binding === null || typeof binding !== "object" || !isSafeId(binding.sessionId)) return null;
  const stringOrNull = (value) => (typeof value === "string" ? value : null);
  return {
    sessionId: binding.sessionId,
    source: stringOrNull(binding.source),
    cwd: stringOrNull(binding.cwd),
    at: stringOrNull(binding.at),
  };
}
