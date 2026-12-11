// A task's title as typed or imported: one line, without a Markdown `#`, at most MAX_TITLE characters.

export const MAX_TITLE = 70;

/** The first non-blank line of `text`, without a Markdown `#`, at most MAX_TITLE characters; null when blank. */
export function readTitle(text) {
  const firstLine = (text ?? "").split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const title = firstLine.replace(/^\s*#+\s*/, "").trim();
  if (title === "") return null;
  const characters = [...title];
  if (characters.length <= MAX_TITLE) return title;
  return characters.slice(0, MAX_TITLE - 1).join("").trimEnd() + "…";
}
