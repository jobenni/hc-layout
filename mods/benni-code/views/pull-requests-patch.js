// Unified diffs (what git and the forges give) as files, hunks and numbered lines. No host call here.

const pathOf = (raw) => {
  const path = raw.startsWith('"') ? raw.slice(1, -1).replace(/\\([\\"tn])/g, (_all, one) => ({ t: "\t", n: "\n" })[one] ?? one) : raw.replace(/\t$/, "");
  return path === "/dev/null" ? null : path.replace(/^[ab]\//, "");
};

/**
 * Each file of `patch`: { path, added, removed, lines }. A line is { kind: "hunk", text } or
 * { kind: "line", sign, text, old, new }, `old` and `new` being its numbers on each side, null where it is not.
 */
export function patchFiles(patch) {
  const files = [];
  let file = null;
  let before = 0;
  let after = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of patch.split("\n")) {
    if (file && (oldLeft > 0 || newLeft > 0)) {
      const sign = line[0] ?? " ";
      if (sign === "\\") continue;
      const entry = { kind: "line", sign: sign === "+" || sign === "-" ? sign : " ", text: line.slice(1), old: null, new: null };
      if (entry.sign !== "+") { entry.old = before; before += 1; oldLeft -= 1; }
      if (entry.sign !== "-") { entry.new = after; after += 1; newLeft -= 1; }
      if (entry.sign === "+") file.added += 1;
      if (entry.sign === "-") file.removed += 1;
      file.lines.push(entry);
      continue;
    }
    const header = line.match(/^diff --git (?:"?a\/.*?"?) ("?b\/.*)$/);
    if (header) {
      file = { path: pathOf(header[1]), added: 0, removed: 0, lines: [] };
      files.push(file);
      continue;
    }
    if (!file) continue;
    const named = line.match(/^\+\+\+ (.*)$/);
    if (named) { file.path = pathOf(named[1]) ?? file.path; continue; }
    const renamed = line.match(/^rename to (.*)$/);
    if (renamed) { file.path = pathOf(renamed[1]); continue; }
    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      before = Number(hunk[1]);
      oldLeft = Number(hunk[2] ?? 1);
      after = Number(hunk[3]);
      newLeft = Number(hunk[4] ?? 1);
      file.lines.push({ kind: "hunk", text: line });
    }
  }
  return files;
}

/** Path → { added, removed } for every file of a patch. */
export const patchCounts = (patch) => new Map(patchFiles(patch).map(({ path, added, removed }) => [path, { added, removed }]));

/** The number and side a comment on that line takes: the new file's, or the old one's on a removed line. */
export const lineAnchor = (line) => (line.sign === "-" ? { line: line.old, side: "old" } : { line: line.new, side: "new" });
