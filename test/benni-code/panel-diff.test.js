import { test } from "node:test";
import assert from "node:assert/strict";
import { repositoriesFound, hiddenRanges, isTestPath, matchesFile, parsePatch, totalsOf, unquotedPath } from "../../mods/benni-code/views/diff-patch.js";
import { LINES_FIRST, diffRows, findInDiff, firstFolds, linesBetween, paired, rowAt, rowTops } from "../../mods/benni-code/views/diff-rows.js";
import { cutTokens, languageOf, lineTokens, markTokens } from "../../mods/benni-code/views/diff-syntax.js";
import { treeRows } from "../../mods/benni-code/views/diff-tree.js";
import { turnsWithChanges } from "../../mods/benni-code/views/diff-turns.js";

const PATCH = String.raw`diff --git a/src/app.js b/src/app.js
index 111..222 100644
--- a/src/app.js
+++ b/src/app.js
@@ -10,4 +10,5 @@ function start() {
 un
-deux
+DEUX
+deux et demi
 trois
 quatre
@@ -40,3 +41,2 @@
 a
--- b
 c
\ No newline at end of file
diff --git "a/docs/\303\251t\303\251.md" "b/docs/\303\251t\303\251.md"
new file mode 100644
--- /dev/null
+++ "b/docs/\303\251t\303\251.md"
@@ -0,0 +1 @@
+bonjour
diff --git a/vieux nom.txt b/nouveau nom.txt
similarity index 100%
rename from vieux nom.txt
rename to nouveau nom.txt
diff --git a/img/logo.png b/img/logo.png
index 1..2 100644
Binary files a/img/logo.png and b/img/logo.png differ
diff --git a/fini.txt b/fini.txt
deleted file mode 100644
--- a/fini.txt
+++ /dev/null
@@ -1 +0,0 @@
-adieu
`;
const changes = parsePatch(PATCH);
const view = (more = {}) => ({ folded: new Set(), layout: "stacked", columns: Infinity, limits: new Map(), contexts: new Map(), pictures: new Map(), ...more });

test("a patch gives each file its state, its counts and the numbers of its lines", () => {
  assert.deepEqual(changes.map(({ path, state, binary, added, removed }) => [path, state, binary, added, removed]), [
    ["src/app.js", "modified", false, 2, 2], ["docs/été.md", "added", false, 1, 0], ["nouveau nom.txt", "renamed", false, 0, 0], ["img/logo.png", "modified", true, 0, 0], ["fini.txt", "deleted", false, 0, 1],
  ]);
  assert.deepEqual(changes[0].hunks[0].lines.map(({ sign, before, after }) => [sign, before, after]), [[" ", 10, 10], ["-", 11, null], ["+", null, 11], ["+", null, 12], [" ", 12, 13], [" ", 13, 14]]);
  assert.equal(changes[0].hunks[1].lines[1].text, "-- b", "a removed line that starts with dashes is no header");
  assert.equal(changes[2].from, "vieux nom.txt");
  assert.deepEqual(totalsOf(changes), { added: 3, removed: 3 });
  assert.equal(unquotedPath(String.raw`"a/\"x\"\\100%.txt"`), 'a/"x"\\100%.txt');
});

test("hidden lines are counted from the new file, and only opened when it still matches", () => {
  assert.deepEqual(hiddenRanges(changes[0], 60), [{ index: 0, start: 1, end: 9, shift: 0 }, { index: 1, start: 15, end: 40, shift: -1 }, { index: 2, start: 43, end: 60, shift: 0 }]);
  const file = Array.from({ length: 60 }, (_, index) => `ligne ${index + 1}`);
  assert.equal(matchesFile(changes[0], file), false);
  file.splice(9, 5, "un", "DEUX", "deux et demi", "trois", "quatre");
  file.splice(40, 2, "a", "c");
  assert.equal(matchesFile(changes[0], file), true);
  const contexts = new Map([["src/app.js", { lines: file, opened: new Map([[1, { top: 2, bottom: 1 }]]) }]]);
  const rows = diffRows([changes[0]], view({ contexts }));
  assert.deepEqual(rows.filter(({ kind }) => kind === "gap").map(({ gap }) => gap.count), [9, 23, 18]);
  assert.ok(rows.some((row) => row.line?.text === "ligne 15" && row.line.before === 14), "an opened line carries both numbers");
});

test("side by side, what was removed faces what was added", () => {
  assert.deepEqual(paired(changes[0].hunks[0].lines).map(({ left, right }) => [left?.text ?? null, right?.text ?? null]), [["un", "un"], ["deux", "DEUX"], [null, "deux et demi"], ["trois", "trois"], ["quatre", "quatre"]]);
});

test("folded files keep their title only, and a long file is cut until asked", () => {
  assert.deepEqual(diffRows([changes[0]], view({ folded: new Set(["src/app.js"]) })).map(({ kind }) => kind), ["file"]);
  const long = parsePatch(`diff --git a/long.txt b/long.txt\n--- a/long.txt\n+++ b/long.txt\n@@ -0,0 +1,900 @@\n${Array.from({ length: 900 }, (_, index) => `+${index}`).join("\n")}\n`);
  assert.equal(diffRows(long, view()).find(({ kind }) => kind === "more").count, 900 - LINES_FIRST);
  assert.equal(diffRows(long, view({ limits: new Map([["long.txt", 2500]]) })).some(({ kind }) => kind === "more"), false);
  assert.deepEqual([...firstFolds(changes, true)].length, changes.length);
  assert.equal(firstFolds(changes).size, 0);
});

test("a press finds its row from the heights, wrapped lines included", () => {
  const rows = diffRows([changes[0]], view({ columns: 4 }));
  const tops = rowTops(rows);
  const wrapped = rows.findIndex((row) => row.line?.text === "deux et demi");
  assert.equal(rows[wrapped].height, 60);
  assert.equal(rowAt(tops, tops[wrapped] + 59), wrapped);
  assert.equal(rowAt(tops, tops[wrapped] + 60), wrapped + 1);
  assert.equal(rowAt(tops, tops.at(-1)), -1);
  assert.deepEqual(linesBetween(rows, wrapped, wrapped - 1, null).map(({ text }) => text), ["DEUX", "deux et demi"]);
});

test("search finds every place, whatever the case", () => {
  assert.deepEqual(findInDiff(changes, "DEUX").map(({ path, id, start }) => [path, id, start]), [["src/app.js", "11:", 0], ["src/app.js", ":11", 0], ["src/app.js", ":12", 0]]);
});

test("a line keeps its text once colored, cut and marked", () => {
  const line = 'const name = "déjà vu"; // fin';
  const tokens = lineTokens(line, languageOf("a.ts"));
  assert.deepEqual(tokens.filter(({ kind }) => kind).map(({ text, kind }) => [text, kind]), [["const", "keyword"], ['"déjà vu"', "string"], ["// fin", "comment"]]);
  const rows = cutTokens(tokens, 7);
  assert.ok(rows.every((row) => row.reduce((length, { text }) => length + text.length, 0) <= 7));
  assert.equal(rows.flat().map(({ text }) => text).join(""), line);
  assert.deepEqual(cutTokens([{ text: "un mot long", kind: null }], 8).map((row) => row.map(({ text }) => text).join("")), ["un mot ", "long"]);
  const marked = markTokens(tokens, [{ start: 3, end: 8, current: true }]);
  assert.equal(marked.map(({ text }) => text).join(""), line);
  assert.equal(marked.filter(({ mark }) => mark === "current").map(({ text }) => text).join(""), "st na");
});

test("the tree joins a folder to its only folder and can close one", () => {
  const entries = ["a/b/c.js", "a/b/d.js", "z.md"].map((path) => ({ path }));
  assert.deepEqual(treeRows(entries).map(({ name, depth }) => [name, depth]), [["a/b", 0], ["c.js", 1], ["d.js", 1], ["z.md", 0]]);
  assert.deepEqual(treeRows(entries, new Set(["a/b"])).map(({ name }) => name), ["a/b", "z.md"]);
});

test("test files are told by their path", () => {
  assert.deepEqual(["test/a.js", "src/a.test.ts", "src/contest.js", "app/FooTests.cs"].map(isTestPath), [true, true, false, true]);
});

test("the turns offered are those that changed files, the one under way included", () => {
  const edit = (turn, path, status = "done") => ({ kind: "tool", turn, at: `${turn}-fin`, status, diff: { path } });
  const items = [{ kind: "user", turn: "a", at: "a", text: "Corrige\nle reste" }, edit("a", "x.js"), edit("a", "x.js"), edit("a", "y.js"), { kind: "user", turn: "b", at: "b", text: "Explique" }, { kind: "user", turn: "c", at: "c", text: "Encore" }, edit("c", "z.js"), edit("c", "w.js", "failed")];
  assert.deepEqual(turnsWithChanges(items), [{ turn: "c", at: "c-fin", asked: "Encore", files: 1 }, { turn: "a", at: "a-fin", asked: "Corrige", files: 2 }]);
});

test("the repositories below a folder are named from it, the folder first", () => {
  assert.deepEqual(repositoriesFound("/x/a/./.git\n/x/a/./libs/deux/.git\n/x/a/./.git\n", "/x/a"), [{ path: "/x/a", name: "a" }, { path: "/x/a/libs/deux", name: "libs/deux" }]);
});
