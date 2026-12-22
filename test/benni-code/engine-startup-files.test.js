// What a stranger's branch may not bring: everything Claude Code obeys or runs because it starts there.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startupChanges } from "../../mods/benni-code/engine/startup-files.js";
import { checkoutPullRequest } from "../../mods/benni-code/engine/pull-checkout.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "bn-start-")));
const upstream = join(root, "amont.git");
const identity = { GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@exemple.fr", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@exemple.fr" };
const git = (folder, args, { input, index } = {}) => execFileSync("git", args, { cwd: folder, input, encoding: "utf8", env: { ...process.env, ...identity, ...(index ? { GIT_INDEX_FILE: index } : {}) } }).trim();
after(() => rmSync(root, { recursive: true, force: true }));

/** A commit made without the disk, which would fold the names. files: path → text, null to delete, { link } for a link. */
function commitOf(files, parent = null) {
  const index = join(root, `index-${Math.random()}`);
  if (parent) git(upstream, ["read-tree", parent], { index });
  for (const [path, content] of Object.entries(files)) {
    if (content === null) { git(upstream, ["update-index", "--index-info"], { index, input: `0 ${"0".repeat(40)}\t${path}\n` }); continue; }
    const isLink = typeof content === "object";
    const hash = git(upstream, ["hash-object", "-w", "--stdin"], { input: isLink ? content.link : content });
    git(upstream, ["-c", "core.precomposeunicode=false", "update-index", "--add", "--cacheinfo", `${isLink ? 120000 : 100755},${hash},${path}`], { index });
  }
  return git(upstream, ["commit-tree", git(upstream, ["write-tree"], { index }), ...(parent ? ["-p", parent] : []), "-m", "x"]);
}

let base;
before(() => {
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", upstream]);
  base = commitOf({
    "a.txt": "un", "CLAUDE.md": "Lis @docs/règles.md puis `@src/libre.js`.\nVoir aussi src/libre.js", "docs/règles.md": "Suite dans @plus.md", "docs/plus.md": "x", "src/libre.js": "x",
    ".claude/settings.json": JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "sh \"$CLAUDE_PROJECT_DIR\"/outils/début.sh" }] }] } }), "outils/début.sh": "x", "outils/autre.sh": "x",
    ".claude/skills": { link: "../savoir" }, "savoir/un/SKILL.md": "x", "équipe/.claude/CLAUDE.md": { link: "../commun.txt" }, "équipe/commun.txt": "x",
  });
  git(upstream, ["update-ref", "refs/heads/main", base]);
});
const changes = (files) => startupChanges(upstream, base, commitOf(files, base));

test("every spelling this disk takes for a file of Claude's is caught", async () => {
  for (const path of [".claude/settings.json", ".Claude/settings.json", ".CLAUDE/x", "claude.md", "sous/Claude.MD", "CLAUDE.local.md", "AGENTS.md", "sous/agents.md", "AGENTſ.md", ".mcp.json", ".MCP.JSON", ".worktreeinclude", "ext/.claude-plugin/plugin.json", "sous/.claude"]) {
    assert.deepEqual(await changes({ [path]: "ordres" }), [path]);
  }
});

test("so is what those files lead to: imports, links, and the scripts their hooks run", async () => {
  for (const path of ["docs/règles.md", "docs/re\u0300gles.md", "docs/plus.md", "Docs/PLUS.md", "outils/début.sh", "savoir/un/SKILL.md", "savoir/neuf/SKILL.md", "équipe/commun.txt"]) assert.deepEqual(await changes({ [path]: "ordres" }), [path]);
});

test("one taken away or renamed is a change too, and the rest of a branch is free", async () => {
  assert.deepEqual(await changes({ ".claude/settings.json": null, "archives/reglages.json": git(upstream, ["show", `${base}:.claude/settings.json`]) }), [".claude/settings.json"]);
  assert.deepEqual(await changes({ "a.txt": "deux", "src/libre.js": "y", "outils/autre.sh": "y", "claude/notes.md": "y", "mcp.json": "{}", "sous/.mcp.json": "{}" }), []);
});

test("a stranger's branch opened here runs none of the hooks it holds", async () => {
  const [witness, mine] = [join(root, "hook-lancé"), join(root, "mien")];
  const hook = `#!/bin/sh\ntouch ${witness}\n`;
  const first = commitOf({ ".githooks/post-checkout": hook, ".githooks/post-merge": hook }, base);
  const second = commitOf({ "a.txt": "trois" }, first);
  execFileSync("git", ["clone", "-q", upstream, mine]);
  git(mine, ["config", "core.hooksPath", ".githooks"]);
  const pull = { number: 5, headBranch: "main", baseBranch: "main", fromFork: true };
  const open = () => checkoutPullRequest({ folder: mine, repository: "r", host: "github", worktreesFolder: join(root, "arbres"), pull });
  git(upstream, ["update-ref", "refs/pull/5/head", first]);
  const { folder } = await open();
  git(mine, ["worktree", "remove", "--force", folder]);
  git(upstream, ["update-ref", "refs/pull/5/head", second]);
  writeFileSync(join(root, "vide"), "");
  assert.equal(git((await open()).folder, ["rev-parse", "HEAD"]), second, "it caught up");
  assert.equal(existsSync(witness), false);
});
