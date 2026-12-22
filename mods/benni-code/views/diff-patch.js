// A git patch as the panel reads it: one FileChange per file, each line with its numbers. No host call here.
//
//   FileChange  { path, from, state, binary, added, removed, hunks }
//   Hunk        { oldStart, newStart, oldCount, newCount, section, lines }
//   Line        { sign: " " | "+" | "-", text, before, after }     before, after: its numbers, null where it is absent

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
const ESCAPES = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };

/** Git writes a name with accents or quotes as "a/\303\251t\303\251.md". */
/** The repositories under `folder` from what find says of their .git, the folder's own first: { path, name }. */
export function repositoriesFound(listing, folder) {
  const paths = listing.split("\n").filter(Boolean).map((git) => git.replace(/\/\.git$/, "").replace(/\/\.(?=\/|$)/, "")).sort();
  return [folder, ...paths.filter((path) => path !== folder)].map((path) => ({ path, name: path === folder ? folder.split("/").at(-1) : path.slice(folder.length + 1) }));
}

export function unquotedPath(name) {
  if (!name.startsWith('"')) return name;
  const encoded = name.slice(1, -1).replace(/\\([0-7]{3}|.)|[^\\]+/gs, (piece, escape) => {
    if (escape === undefined) return encodeURIComponent(piece);
    const byte = /^[0-7]{3}$/.test(escape) ? parseInt(escape, 8) : ESCAPES[escape] ?? escape.charCodeAt(0);
    return `%${byte.toString(16).padStart(2, "0")}`;
  });
  try {
    return decodeURIComponent(encoded);
  } catch {
    return name.slice(1, -1);
  }
}

const NOWHERE = "/dev/null";
const sidePath = (written) => {
  const path = unquotedPath(written.replace(/\t$/, ""));
  return path === NOWHERE ? null : path.replace(/^[ab]\//, "");
};

/** « diff --git a/X b/X »: the only place that names a binary file or a change of mode. */
function pathOfTitle(title) {
  const quoted = title.match(/("(?:\\.|[^"\\])*")$/);
  if (quoted) return sidePath(quoted[1]);
  const names = title.slice("diff --git ".length);
  const half = names.slice(Math.floor(names.length / 2) + 1);
  return names === `a/${half.slice(2)} ${half}` ? half.slice(2) : names.slice(names.lastIndexOf(" b/") + 3);
}

const emptyChange = (path) => ({ path, from: null, state: "modified", binary: false, added: 0, removed: 0, hunks: [] });

function readHeader(change, line) {
  if (line.startsWith("new file mode")) change.state = "added";
  else if (line.startsWith("deleted file mode")) change.state = "deleted";
  else if (line.startsWith("rename from ")) { change.from = unquotedPath(line.slice(12)); change.state = "renamed"; }
  else if (line.startsWith("rename to ")) change.path = unquotedPath(line.slice(10));
  else if (line.startsWith("--- ")) change.path = sidePath(line.slice(4)) ?? change.path;
  else if (line.startsWith("+++ ")) change.path = sidePath(line.slice(4)) ?? change.path;
  else if (line.startsWith("Binary files ") || line === "GIT binary patch") change.binary = true;
}

const NUMBERED = {
  " ": (at) => ({ before: at.before++, after: at.after++ }),
  "-": (at) => ({ before: at.before++, after: null }),
  "+": (at) => ({ before: null, after: at.after++ }),
};

export function parsePatch(patch) {
  const changes = [];
  let change = null;
  let hunk = null;
  let at = null;
  let left = { before: 0, after: 0 };
  for (const raw of patch.split("\n")) {
    const isInHunk = hunk !== null && (left.before > 0 || left.after > 0);
    if (!isInHunk && raw.startsWith("diff --git ")) {
      change = emptyChange(pathOfTitle(raw));
      changes.push(change);
      hunk = null;
      continue;
    }
    if (change === null) continue;
    const opening = isInHunk ? null : raw.match(HUNK);
    if (opening) {
      const [, oldStart, oldCount = "1", newStart, newCount = "1", section] = opening;
      hunk = { oldStart: Number(oldStart), oldCount: Number(oldCount), newStart: Number(newStart), newCount: Number(newCount), section, lines: [] };
      at = { before: hunk.oldStart, after: hunk.newStart };
      left = { before: hunk.oldCount, after: hunk.newCount };
      change.hunks.push(hunk);
      continue;
    }
    if (hunk === null) { readHeader(change, raw); continue; }
    if (!isInHunk) continue;
    const sign = raw === "" ? " " : raw[0];
    if (sign === "\\") continue;
    const text = raw.slice(1).replace(/\r$/, "");
    hunk.lines.push({ sign, text, ...NUMBERED[sign](at) });
    if (sign !== "+") left.before -= 1;
    if (sign !== "-") left.after -= 1;
    if (sign === "+") change.added += 1;
    if (sign === "-") change.removed += 1;
  }
  return changes;
}

const TEST_PATH = /(^|\/)(__tests__|tests?|spec|e2e)\/|[._-](test|spec)\.[a-z0-9]+$|(^|\/)test_[^/]+\.py$|Tests?\.(cs|java|kt|swift)$/i;
export const isTestPath = (path) => TEST_PATH.test(path);

export const totalsOf = (changes) => changes.reduce((sum, { added, removed }) => ({ added: sum.added + added, removed: sum.removed + removed }), { added: 0, removed: 0 });

/** Whether `lines` (the file now) still holds what the patch says of its new side: only then can hidden lines be read from it. */
export function matchesFile(change, lines) {
  return change.hunks.every((hunk) => hunk.lines.every(({ after, text }) => after === null || lines[after - 1]?.replace(/\r$/, "") === text));
}

/** Where each hunk's hidden lines before it start and end, in the new file; `last` for those after the final hunk. */
export function hiddenRanges(change, fileLength = null) {
  const ranges = [];
  let next = 1;
  let shift = 0;
  for (const [index, hunk] of change.hunks.entries()) {
    // A hunk that adds nothing starts after the line it names.
    const start = hunk.newCount === 0 ? hunk.newStart + 1 : hunk.newStart;
    const oldStart = hunk.oldCount === 0 ? hunk.oldStart + 1 : hunk.oldStart;
    if (start > next) ranges.push({ index, start: next, end: start - 1, shift: oldStart - start });
    next = start + hunk.newCount;
    shift = oldStart + hunk.oldCount - next;
  }
  if (fileLength !== null && fileLength >= next && change.hunks.length > 0) ranges.push({ index: change.hunks.length, start: next, end: fileLength, shift });
  return ranges;
}
