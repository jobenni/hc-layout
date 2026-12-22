import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addWorktree, branchCommits, branches, commit, gitDiff, gitStatus, push, slugOf } from "../../mods/benni-code/engine/git.js";
import { parseRemote } from "../../mods/benni-code/engine/projects.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "bn-git-")));
const origin = join(root, "origin.git");
const folder = join(root, "depot");
const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
execFileSync("git", ["clone", "-q", origin, folder], { stdio: "ignore" });
git("config", "user.email", "essai@exemple.fr");
git("config", "user.name", "Essai");
writeFileSync(join(folder, "a.txt"), "un\n");
git("add", ".");
git("commit", "-qm", "premier");
git("push", "-q", "-u", "origin", "main");
after(() => rmSync(root, { recursive: true, force: true }));

test("status and diff count what changed, new files included", async () => {
  writeFileSync(join(folder, "a.txt"), "un\ndeux\n");
  writeFileSync(join(folder, "été neuf.txt"), "x\n");
  const status = await gitStatus(folder);
  assert.deepEqual([status.branch, status.added, status.files.map(({ path }) => path)], ["main", 1, ["a.txt", "été neuf.txt"]]);
  const patch = await gitDiff(folder);
  assert.match(patch, /\+deux/);
  assert.match(patch, /neuf\.txt/);
});

test("a worktree's branch is pushed under its own name, never onto the branch it started from", async () => {
  const main = git("rev-parse", "origin/main");
  const made = await addWorktree({ folder, repository: "depot", branch: "neuve", worktreesFolder: join(root, "arbres") });
  writeFileSync(join(made.folder, "b.txt"), "b\n");
  await commit(made.folder, "ajout");
  await push(made.folder);
  assert.equal(git("rev-parse", "origin/main"), main);
  assert.equal((await gitStatus(made.folder)).upstream, "origin/neuve");
  const again = await addWorktree({ folder, repository: "depot", branch: "neuve", worktreesFolder: join(root, "arbres") });
  assert.equal(again.branch, "neuve-2");
  assert.equal((await branches(folder)).find(({ name }) => name === "neuve").worktree, made.folder);
});

test("a commit takes only the files chosen, a rename whole, and shows in the branch's commits", async () => {
  const { folder: tree } = await addWorktree({ folder, repository: "depot", branch: "choix", worktreesFolder: join(root, "arbres") });
  execFileSync("git", ["mv", "a.txt", "renommé.txt"], { cwd: tree });
  writeFileSync(join(tree, "autre.txt"), "autre\n");
  await commit(tree, "renomme", ["renommé.txt"]);
  assert.deepEqual((await gitStatus(tree)).files, [{ path: "autre.txt", state: "??" }]);
  await commit(tree, "ajoute autre");
  const { base, commits } = await branchCommits(tree);
  assert.equal(base, "origin/main");
  assert.deepEqual(commits.map(({ subject, added }) => [subject, added]), [["ajoute autre", 1], ["renomme", 0]]);
  assert.match(await gitDiff(tree, { scope: "commit", commit: commits[0].hash }), /\+autre/);
  assert.doesNotMatch(await gitDiff(tree, { scope: "branch", base: commits[1].hash }), /renommé/);
  await assert.rejects(gitDiff(tree, { scope: "commit", commit: "--output=/tmp/x" }), /introuvable/);
});

test("a branch name comes out of any text", () => {
  assert.equal(slugOf("Corrige l'été : où ça ?"), "corrige-l-ete-ou-ca");
  assert.equal(slugOf("🎉"), "thread");
});

test("a remote gives its host, owner and web page, without the password it may hold", () => {
  assert.deepEqual(parseRemote("git@github.com:benni/hc-layout.git"), { host: "github", owner: "benni", name: "hc-layout", url: "https://github.com/benni/hc-layout" });
  assert.deepEqual(parseRemote("git@ssh.dev.azure.com:v3/org/projet/depot"), { host: "azure", owner: "org/projet", name: "depot", url: "https://dev.azure.com/org/projet/_git/depot" });
  assert.ok(!parseRemote("https://moi:secret@git.exemple.fr/a/b.git").url.includes("secret"));
});
