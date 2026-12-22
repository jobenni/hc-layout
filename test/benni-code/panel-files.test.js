import { test } from "node:test";
import assert from "node:assert/strict";
import { columnWidths, fileRows, foldersAbove, markedPieces, parseTable, pathIn, readableSize, searchRows, selectedLines, startOfLine, textToSave } from "../../mods/benni-code/views/files-model.js";

const directory = (path) => ({ name: path.split("/").at(-1), path, kind: "directory" });
const file = (path) => ({ name: path.split("/").at(-1), path, kind: "file" });

test("the tree shows what is open, and says what is still being read", () => {
  const listed = new Map([["", [directory("src"), directory("lib"), file("a.md")]], ["src", [file("src/x.js")]]]);
  assert.deepEqual(fileRows(listed, new Set(["src", "lib"])).map(({ entry, depth, isLoading }) => [entry.path, depth, isLoading]), [["src", 0, false], ["src/x.js", 1, false], ["lib", 0, true], ["a.md", 0, false]]);
  assert.deepEqual(foldersAbove("a/b/c.js"), ["", "a", "a/b"]);
});

test("matches are marked in a name and in a line", () => {
  assert.deepEqual(markedPieces("app.js", [4, 5, 8], 4), [{ text: "ap", isMatch: true }, { text: "p.", isMatch: false }, { text: "j", isMatch: true }, { text: "s", isMatch: false }]);
  const rows = searchRows([{ path: "a.js", line: 3, text: "    const nom = 1", ranges: [{ start: 10, end: 13 }] }, { path: "a.js", line: 9, text: `${"x".repeat(100)}nom`, ranges: [{ start: 100, end: 103 }] }]);
  assert.deepEqual(rows[0], { kind: "file", path: "a.js", count: 2, isOpen: true });
  assert.deepEqual(rows[1].pieces, [{ text: "const ", isMatch: false }, { text: "nom", isMatch: true }, { text: " = 1", isMatch: false }]);
  assert.equal(rows[2].pieces[0].text, "…");
  assert.equal(searchRows([{ path: "a.js", line: 3, text: "nom", ranges: [] }], new Set(["a.js"])).length, 1);
});

test("a table keeps quotes, line breaks inside them, and equal rows", () => {
  assert.deepEqual(parseTable('\ufeffnom;note\r\n"Durand; Zoé";"dit ""oui""\nhier"\nLi\n'), [["nom", "note"], ["Durand; Zoé", 'dit "oui"\nhier'], ["Li", ""]]);
  assert.deepEqual(parseTable("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(columnWidths([["id", "x".repeat(100)]]), [56, 320]);
});

test("a save keeps the file's own line ends", () => {
  assert.equal(textToSave("a\nb\n", "a\r\nz\r\n"), "a\r\nb\r\n");
  assert.equal(textToSave("a\nb\n", "a\nz\r\n"), "a\nb\n");
  assert.equal(textToSave("a", ""), "a");
});

test("a selection is quoted as whole lines", () => {
  const text = "un\ndeux\ntrois\n";
  assert.deepEqual(selectedLines(text, { start: 4, end: 9 }), { start: 2, end: 3, code: "deux\ntrois" });
  assert.deepEqual(selectedLines(text, { start: 8, end: 3 }), { start: 2, end: 2, code: "deux" });
  assert.deepEqual(selectedLines(text, { start: 0, end: 0 }), { start: 1, end: 1, code: "un" });
  assert.equal(startOfLine(text, 3), 8);
  assert.equal(startOfLine(text, 99), 14);
});

test("sizes and paths read as people write them", () => {
  assert.deepEqual([12, 1530, 2_400_000].map(readableSize), ["12 o", "1,5 ko", "2,4 Mo"]);
  assert.equal(pathIn("/p", "/p/a/b.js"), "a/b.js");
  assert.equal(pathIn("/p", "/pq/b.js"), "/pq/b.js");
});
