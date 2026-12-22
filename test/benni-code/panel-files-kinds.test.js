// Archives, notebooks, books, PDF searches and very large texts: what is read of them, on real files where a program reads.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./views-host.js";
import { archiveEntries, batchOf, bookSpine, chapterText, entriesIn, isLockedZip, literalPattern, packagePath, pagesWith, playingTime, readNotebook } from "../../mods/benni-code/views/files-kinds-model.js";
import { crumbsOf, partsOf } from "../../mods/benni-code/views/files-model.js";

const { readPart } = await import("../../mods/benni-code/views/files-parts.js");

let folder;
before(() => { folder = mkdtempSync(join(tmpdir(), "bk-")); });
after(() => rmSync(folder, { recursive: true, force: true }));

test("an archive is browsed by folder, those it does not list included, and a locked one is told apart", () => {
  const inside = join(folder, "source", "a b");
  mkdirSync(inside, { recursive: true });
  writeFileSync(join(inside, "été [1].txt"), "bonjour\n");
  writeFileSync(join(folder, "source", "z.txt"), "z");
  execFileSync("zip", ["-qrD", "open.zip", "source"], { cwd: folder });
  execFileSync("zip", ["-qrD", "-P", "secret", "locked.zip", "source"], { cwd: folder });
  const env = { ...process.env, LC_ALL: "en_US.UTF-8" };
  const entries = archiveEntries(execFileSync("tar", ["-tvf", "open.zip"], { cwd: folder, encoding: "utf8", env }));
  assert.deepEqual(entriesIn(entries, "").map(({ name, kind }) => [name, kind]), [["source", "directory"]]);
  assert.deepEqual(entriesIn(entries, "source").map(({ name, size }) => [name, size]), [["a b", 0], ["z.txt", 1]]);
  const [file] = entriesIn(entries, "source/a b");
  assert.equal(execFileSync("tar", ["-xOf", "open.zip", "--", literalPattern(file.path)], { cwd: folder, encoding: "utf8", env }), "bonjour\n");
  const locked = (name) => isLockedZip(execFileSync("zipinfo", ["-l", name], { cwd: folder, encoding: "utf8", env }));
  assert.deepEqual([locked("open.zip"), locked("locked.zip")], [false, true]);
});

test("the parts of a large text meet at line ends, nothing lost nor repeated", async () => {
  const text = `${Array.from({ length: 26000 }, (_, index) => `ligne ${index} ${"é".repeat(index % 37)}`).join("\n")}\nfin`;
  const path = join(folder, "gros.log");
  writeFileSync(path, text);
  const parts = [];
  for (let part = 0; part < partsOf(statSync(path).size); part += 1) parts.push(await readPart(path, part));
  assert.ok(parts.length > 1 && parts.slice(0, -1).every((part) => part.endsWith("\n")));
  assert.equal(parts.join(""), text);
});

test("a notebook gives its cells and what they printed; another JSON is no notebook", () => {
  const { language, cells } = readNotebook(JSON.stringify({ metadata: { kernelspec: { language: "python" } }, cells: [
    { cell_type: "markdown", source: ["# A\n", "b"] },
    { cell_type: "code", execution_count: 2, source: "1/0", outputs: [{ output_type: "stream", text: ["x\n"] }, { output_type: "display_data", data: { "image/png": "AA\nBB", "text/plain": "<fig>" } }, { output_type: "error", ename: "E", evalue: "v", traceback: ["\u001b[31mE\u001b[0m: v"] }] },
  ] }));
  assert.equal(language, "python");
  assert.deepEqual(cells[0], { kind: "markdown", text: "# A\nb" });
  assert.deepEqual(cells[1].outputs, [{ kind: "text", text: "x\n", isError: false }, { kind: "picture", base64: "AABB", type: "png" }, { kind: "text", text: "E: v", isError: true }]);
  assert.equal(readNotebook('{"cells":3}'), null);
  assert.equal(readNotebook("{"), null);
});

test("a book is read in the order of its spine", () => {
  assert.equal(packagePath('<rootfile media-type="x" full-path="OEBPS/a.opf"/>'), "OEBPS/a.opf");
  const { title, chapters } = bookSpine('<dc:title id="t">L&#8217;été</dc:title><item href="t/2%20b.xhtml" id="two"/><item id="one" href="../un.xhtml#x"/><itemref idref="one"/><itemref idref="two"/><itemref idref="gone"/>', "OEBPS/a.opf");
  assert.deepEqual([title, chapters], ["L’été", ["un.xhtml", "OEBPS/t/2 b.xhtml"]]);
  assert.equal(chapterText("<html><head><title>non</title></head><body><h2>Un</h2><p>Du <b>gras</b> &amp; <i>fin</i>.</p>\n<ul><li>a</li><li>b</li></ul><script>x()</script></body></html>"), "## Un\n\nDu **gras** & *fin*.\n\n- a\n- b");
});

test("a PDF is searched page by page, accents aside, and drawn by batches", () => {
  assert.deepEqual(pagesWith("Été\nun\f\fété, ete\f", "ete"), [1, 3, 3]);
  assert.deepEqual(pagesWith("a", " "), []);
  assert.deepEqual([batchOf(1, 9), batchOf(7, 9)], [{ from: 1, to: 6 }, { from: 7, to: 9 }]);
  assert.equal(playingTime(187.4), "3:07");
});

test("each folder above a file can be opened; a file outside the project has none", () => {
  assert.deepEqual(crumbsOf("src/ui/a.js", "projet"), [{ name: "projet", path: "" }, { name: "src", path: "src" }, { name: "ui", path: "src/ui" }]);
  assert.deepEqual(crumbsOf("/etc/hosts", "projet"), []);
});
