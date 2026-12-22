// The diffs of a turn's edits as one patch, a section per edited file. A file edited twice has its
// hunks in the order they were made.

const NEW_FILE = "/dev/null";

const shortPath = (path, folder) => (path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);

function hunkHeader({ header, lines }) {
  if (header) return header;
  const count = (sign) => lines.filter((line) => line.sign === " " || line.sign === sign).length;
  const [before, after] = [count("-"), count("+")];
  return `@@ -${before && 1},${before} +${after && 1},${after} @@`;
}

const hunkText = (hunk) => [hunkHeader(hunk), ...hunk.lines.map(({ sign, text }) => sign + text)].join("\n");

export function patchOf(diffs, folder) {
  const files = new Map();
  for (const { path, hunks } of diffs) files.set(path, [...(files.get(path) ?? []), ...hunks]);
  return [...files].map(([path, hunks]) => {
    const name = shortPath(path, folder);
    const isNew = !hunks[0].header && hunks[0].lines.every(({ sign }) => sign === "+");
    return [`diff --git a/${name} b/${name}`, ...(isNew ? ["new file mode 100644"] : []), `--- ${isNew ? NEW_FILE : `a/${name}`}`, `+++ b/${name}`, ...hunks.map(hunkText), ""].join("\n");
  }).join("");
}
