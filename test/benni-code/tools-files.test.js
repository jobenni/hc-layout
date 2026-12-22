import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childStates, listFolder } from "../../mods/benni-code/engine/tools/file-tree.js";
import { readProjectFile, writeProjectFile } from "../../mods/benni-code/engine/tools/file-content.js";
import { completeMention, findFiles, searchContents } from "../../mods/benni-code/engine/tools/file-search.js";

async function temporaryFolder(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "benni-files-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

async function repository(t) {
  const folder = await temporaryFolder(t);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: folder });
  await mkdir(join(folder, "src/deep"), { recursive: true });
  await writeFile(join(folder, ".gitignore"), "build/\n");
  await writeFile(join(folder, "src/deep/relevé.js"), "const été = 'hello';\n// Hello encore hello\n");
  await writeFile(join(folder, "src/app.js"), "hello();\n");
  await writeFile(join(folder, "README.md"), "# Projet\n");
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "--message", "début");
  return folder;
}

const byName = ({ entries }) => Object.fromEntries(entries.map((entry) => [entry.name, entry]));

test("a folder shows directories first, with git's word on each entry", async (t) => {
  const folder = await repository(t);
  await mkdir(join(folder, "build"));
  await writeFile(join(folder, "build/out.js"), "");
  await mkdir(join(folder, "neuf"));
  await writeFile(join(folder, "neuf/a.txt"), "a");
  await writeFile(join(folder, "src/deep/relevé.js"), "changé");
  const { entries } = await listFolder(folder);
  assert.deepEqual(entries.map(({ name }) => name), ["build", "neuf", "src", ".gitignore", "README.md"]);
  assert.deepEqual(entries.map(({ git, ignored }) => (ignored ? "ignored" : git)), ["ignored", "untracked", "modified", null, null]);
  const inside = byName(await listFolder(folder, "src"));
  assert.equal(inside.deep.git, "modified");
  assert.equal(inside["app.js"].git, null);
  assert.equal(byName(await listFolder(folder, "neuf"))["a.txt"].git, "untracked");
  assert.equal(byName(await listFolder(folder, "build"))["out.js"].ignored, true);
});

test("a conflict below a folder shows on the folder", () => {
  const states = childStates([{ path: "src/a.js", state: "UU" }, { path: "src/b.js", state: ".M" }], "");
  assert.equal(states.of("src"), "conflicted");
});

test("a folder outside git is listed without states, and a path cannot climb out", async (t) => {
  const folder = await temporaryFolder(t);
  await writeFile(join(folder, "seul.txt"), "x");
  assert.deepEqual((await listFolder(folder)).entries.map(({ name, git, size }) => [name, git, size]), [["seul.txt", null, 1]]);
  await assert.rejects(listFolder(folder, "../"), /sort du dossier/);
});

test("text is read whole, a big text by its beginning, the rest by kind", async (t) => {
  const folder = await temporaryFolder(t);
  await writeFile(join(folder, "bom.txt"), "\uFEFFété\r\n");
  await writeFile(join(folder, "gros.log"), "é".repeat(700000));
  await writeFile(join(folder, "photo.png"), Buffer.from([0x89, 0x50, 0, 1]));
  await writeFile(join(folder, "latin1"), Buffer.from([0xe9, 0x74, 0xe9]));
  const read = (path) => readProjectFile(folder, path);
  const text = await read("bom.txt");
  assert.deepEqual([text.kind, text.text, text.writable], ["text", "\uFEFFété\r\n", true]);
  const big = await read("gros.log");
  assert.deepEqual([big.kind, big.size, /^é+$/.test(big.beginning)], ["largeText", 1400000, true]);
  assert.deepEqual([(await read("photo.png")).kind, (await read("latin1")).kind], ["image", "binary"]);
  await assert.rejects(read("absent"), /n'existe plus/);
});

test("a save lands only on the text that was read, and keeps the file's mode", async (t) => {
  const folder = await temporaryFolder(t);
  const path = join(folder, "script.sh");
  await writeFile(path, "un");
  await chmod(path, 0o755);
  const { revision } = await readProjectFile(folder, "script.sh");
  const saved = await writeProjectFile(folder, "script.sh", { text: "deux", revision });
  assert.deepEqual([await readFile(path, "utf8"), (await stat(path)).mode & 0o777], ["deux", 0o755]);
  await assert.rejects(writeProjectFile(folder, "script.sh", { text: "trois", revision }), /a changé sur le disque/);
  await rm(path);
  await assert.rejects(writeProjectFile(folder, "script.sh", { text: "trois", revision: saved.revision }), /a changé sur le disque/);
  await writeProjectFile(folder, "nouveau/a.txt", { text: "a", revision: null });
  await assert.rejects(writeProjectFile(folder, "nouveau/a.txt", { text: "b", revision: null }), /existe déjà/);
  assert.deepEqual(await readdir(join(folder, "nouveau")), ["a.txt"]);
});

test("no write leaves the project, by its path or through a link", async (t) => {
  const folder = await temporaryFolder(t);
  const outside = await temporaryFolder(t);
  await writeFile(join(outside, "secret"), "intact");
  await mkdir(join(folder, "vrai"));
  await symlink(outside, join(folder, "dehors"));
  await symlink(join(outside, "secret"), join(folder, "lien"));
  await symlink(join(outside, "absent"), join(folder, "pendant"));
  await symlink(join(folder, "vrai"), join(folder, "dedans"));
  const { revision, writable } = await readProjectFile(folder, "lien");
  assert.equal(writable, false);
  await assert.rejects(writeProjectFile(folder, "lien", { text: "x", revision }), /hors du dossier/);
  for (const path of ["dehors/neuf", "dehors/a/b", "pendant", "pendant/x"]) {
    await assert.rejects(writeProjectFile(folder, path, { text: "x", revision: null }), /hors du dossier/, path);
  }
  await assert.rejects(writeProjectFile(folder, join(outside, "secret"), { text: "x", revision }), /sort du dossier/);
  assert.deepEqual([await readFile(join(outside, "secret"), "utf8"), await readdir(outside)], ["intact", ["secret"]]);
  await writeProjectFile(folder, "dedans/a.txt", { text: "a", revision: null });
  assert.deepEqual(await readdir(join(folder, "vrai")), ["a.txt"]);
});

test("names are found by start, word, or letters in order, accents aside", async (t) => {
  const folder = await repository(t);
  const paths = async (query) => (await findFiles(folder, { query })).entries.map(({ path }) => path.normalize("NFC"));
  assert.deepEqual(await paths("app"), ["src/app.js"]);
  assert.deepEqual(await paths("releve"), ["src/deep/relevé.js"]);
  assert.deepEqual(await paths("sdr"), ["src/deep/relevé.js"]);
  assert.deepEqual((await findFiles(folder, { query: "app" })).entries[0].matched, [4, 5, 6]);
});

test("the composer completes folders, files and typed paths", async (t) => {
  const folder = await repository(t);
  const paths = async (query) => (await completeMention(folder, { query })).entries.map(({ path, kind }) => `${path}:${kind}`);
  assert.deepEqual(await paths(""), ["src:directory", ".gitignore:file", "README.md:file"]);
  assert.deepEqual((await paths("deep"))[0], "src/deep:directory");
  assert.deepEqual(await paths(`${folder}/s`), [`${folder}/src:directory`]);
});

test("content is found with positions counted in characters", async (t) => {
  const folder = await repository(t);
  const found = await searchContents(folder, { query: "hello" });
  assert.deepEqual(found.matches.map(({ path, line, ranges }) => [path.normalize("NFC"), line, ranges]), [
    ["src/app.js", 1, [{ start: 0, end: 5 }]],
    ["src/deep/relevé.js", 1, [{ start: 13, end: 18 }]],
    ["src/deep/relevé.js", 2, [{ start: 3, end: 8 }, { start: 16, end: 21 }]],
  ]);
  assert.equal((await searchContents(folder, { query: "Hello", caseSensitive: true })).matches.length, 1);
  assert.equal((await searchContents(folder, { query: "hel", wholeWord: true })).matches.length, 0);
  assert.equal((await searchContents(folder, { query: "h.llo", regex: true })).matches.length, 3);
  const cut = await searchContents(folder, { query: "hello", limit: 1 });
  assert.deepEqual([cut.matches.length, cut.truncated], [1, true]);
  const invalid = await searchContents(folder, { query: "hello(", regex: true });
  assert.equal(invalid.matches.length, 1);
  assert.ok(invalid.regexError);
});
