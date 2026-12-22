// Work that starts from a pull request, and texts drafted from a diff: real git, fake Claude, fake gh.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EngineUnderTest } from "./engine-harness.js";
import { Drafts } from "../../mods/benni-code/engine/drafts.js";

const FAKE_GH = fileURLToPath(new URL("./engine-fake-gh.js", import.meta.url));
chmodSync(FAKE_GH, 0o755);
const engine = new EngineUnderTest();
const bin = join(engine.root, "bin");
const worldFile = join(engine.root, "world.json");
const origin = join(engine.root, "origin.git");
const setWorld = (world) => writeFileSync(worldFile, JSON.stringify(world));
const inFolder = (folder, ...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();

/** A branch of the bare origin with one more commit, seen by nobody else. */
function remoteBranch(ref, path, from = "main") {
  const other = join(engine.root, `autre-${ref.replaceAll("/", "-")}`);
  execFileSync("git", ["clone", "-q", "-b", from, origin, other]);
  inFolder(other, "config", "user.email", "ana@exemple.fr");
  inFolder(other, "config", "user.name", "Ana");
  mkdirSync(join(other, path, ".."), { recursive: true });
  writeFileSync(join(other, path), "contenu");
  inFolder(other, "add", ".");
  inFolder(other, "commit", "-qm", `ajoute ${path}`);
  inFolder(other, "push", "-q", "origin", `HEAD:${ref}`);
  return inFolder(other, "rev-parse", "HEAD");
}

before(async () => {
  mkdirSync(bin);
  symlinkSync(FAKE_GH, join(bin, "gh"));
  writeFileSync(join(bin, "mise"), "#!/bin/sh\necho '{}'\n", { mode: 0o755 });
  setWorld({});
  execFileSync("git", ["clone", "-q", "--bare", engine.repository, origin]);
  engine.git("remote", "add", "origin", "https://github.com/moi/depot.git");
  await engine.start({ PATH: `${bin}:${process.env.PATH}`, FAKE_GH_WORLD: worldFile });
  await engine.rpc("project.add", { folder: engine.repository });
  // The engine knows the project as GitHub's; git itself only ever talks to a folder.
  engine.git("remote", "set-url", "origin", origin);
  await engine.rpc("settings.change", { worktreesFolder: join(engine.root, "arbres") });
});
after(() => engine.end());

const startOn = async (number, pull) => {
  setWorld({ pull: { number, ...pull } });
  const id = await engine.create(`PR ${number}`, { workspace: { in: "pull-request", number } });
  return engine.threadWhere(id, ({ summary: { status }, totals }) => totals.turns >= 1 || status.kind === "failed");
};

test("a thread starts in a worktree on the pull request's branch, and the next one shares it", async () => {
  const head = remoteBranch("refs/heads/feat/a", "a.js");
  const { summary } = await startOn(21, { headRefName: "feat/a" });
  assert.deepEqual([summary.status.kind, summary.branch, summary.worktree, basename(summary.folder), summary.pullRequest.number], ["idle", "feat/a", true, "feat-a", 21]);
  assert.equal(inFolder(summary.folder, "rev-parse", "HEAD"), head);
  assert.equal(inFolder(summary.folder, "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/feat/a");
  assert.equal(engine.git("branch", "--show-current").trim(), "main");
  assert.equal((await startOn(21, { headRefName: "feat/a" })).summary.folder, summary.folder);
});

test("a branch known here keeps the commits the person has on it", async () => {
  remoteBranch("refs/heads/feat/b", "b.js");
  engine.git("branch", "feat/b", "main");
  const tree = join(engine.root, "tmp-b");
  engine.git("worktree", "add", "-q", tree, "feat/b");
  writeFileSync(join(tree, "local.txt"), "x");
  inFolder(tree, "add", ".");
  inFolder(tree, "commit", "-qm", "local");
  const own = inFolder(tree, "rev-parse", "HEAD");
  engine.git("worktree", "remove", tree);
  const { summary } = await startOn(22, { headRefName: "feat/b" });
  assert.equal(inFolder(summary.folder, "rev-parse", "HEAD"), own);
});

test("a fork's pull request opens on a branch of its own, unless it brings settings for Claude", async () => {
  remoteBranch("refs/pull/23/head", "c.js");
  const { summary } = await startOn(23, { headRefName: "main", isCrossRepository: true });
  assert.deepEqual([summary.branch, existsSync(join(summary.folder, "c.js"))], ["pr-23", true]);
  for (const [number, path] of [[24, ".claude/settings.json"], [25, "sous/CLAUDE.md"], [26, ".mcp.json"], [28, ".Claude/settings.json"], [29, "AGENTS.md"]]) {
    remoteBranch(`refs/pull/${number}/head`, path);
    const { summary: { status } } = await startOn(number, { headRefName: "main", isCrossRepository: true });
    assert.equal(status.kind, "failed");
    assert.match(status.message, /change ce que Claude lit/);
    assert.equal(existsSync(join(engine.root, "arbres/depot", `pr-${number}`)), false);
  }
});

test("a name git would take for an option is refused", async () => {
  const { summary: { status } } = await startOn(27, { headRefName: "--upload-pack=touch x" });
  assert.match(status.message, /refusé par git/);
});

test("a linked pull request keeps the thread among the active ones", async () => {
  const id = await engine.create("lien");
  setWorld({ pull: { number: 30, title: "Autre" } });
  const link = await engine.rpc("thread.linkPullRequest", { id, number: 30 });
  assert.deepEqual([link.number, link.state, link.checks], [30, "open", "none"]);
  assert.equal((await engine.thread(id)).summary.linkedPullRequests.length, 1);
  await engine.rpc("thread.unlinkPullRequest", { id, number: 30 });
  assert.deepEqual((await engine.thread(id)).summary.linkedPullRequests, []);
});

test("a draft is asked of a Claude without tools, and leaves the repository as it was", async () => {
  writeFileSync(join(engine.repository, "a.txt"), "deux\n");
  writeFileSync(join(engine.repository, "neuf.txt"), "neuf\n");
  const { message } = await engine.rpc("git.draftCommit", { folder: engine.repository });
  assert.match(message, /-un[\s\S]*\+deux[\s\S]*\+neuf/, "the fake repeats what it was given");
  const call = engine.claudeCalls().findLast(({ args }) => args?.includes("--system-prompt"));
  assert.equal(call.args[call.args.indexOf("--tools") + 1], "");
  assert.ok(call.args.includes("--no-session-persistence") && call.args.includes("haiku"));
  assert.match((await engine.rpc("git.status", { folder: engine.repository })).status.files.map(({ path }) => path).join(), /a.txt,neuf.txt/);
  await assert.rejects(engine.rpc("git.draftPullRequest", { folder: engine.repository }), /ne change rien/);
});

test("only the files chosen are described, and the answer is split into title and body", async () => {
  const asked = [];
  const drafts = new Drafts({ configDirOf: async () => "/c", answer: async ({ text }) => { asked.push(text); return "```\n# feat: ajoute\n\n- un point\n```"; } });
  assert.deepEqual(await drafts.commit({ folder: engine.repository, files: ["neuf.txt"] }), { message: "feat: ajoute\n\n- un point" });
  assert.match(asked[0], /\+neuf/);
  assert.doesNotMatch(asked[0], /deux/);
  engine.git("switch", "-qc", "sujet");
  engine.git("commit", "-qam", "change a");
  assert.deepEqual(await drafts.pullRequest({ folder: engine.repository, base: "main" }), { title: "feat: ajoute", body: "- un point" });
  assert.match(asked[1], /<commits>\n- change a/);
});
