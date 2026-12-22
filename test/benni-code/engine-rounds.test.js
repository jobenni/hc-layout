// The engine's own rounds on pull requests and issues, with a forge that only counts what it is asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PullRounds } from "../../mods/benni-code/engine/pull-rounds.js";
import { parseWorktrees } from "../../mods/benni-code/engine/worktrees.js";

const row = (change) => ({ project: "p", repository: "moi/depot", number: 7, title: "PR", url: "u", state: "open", checks: "passing", headBranch: "sujet", baseBranch: "main", ...change });

function world({ rows = [], details = {}, threads = [] }) {
  const asked = [];
  const known = new Map();
  const issues = [];
  const forge = {
    describe: () => ({ repositories: [{ repository: "moi/depot", projects: ["p", "copie"] }] }),
    list: async (_kind, { projects }) => { asked.push(`list ${projects}`); return { rows }; },
    read: async (kind, _part, { number }) => { asked.push(`${kind} ${number}`); return details[number]; },
  };
  const clock = { time: 10 * 3600 * 1000 };
  const rounds = new PullRounds({
    forge: () => forge, now: () => clock.time, projects: { get: (id) => ({ repository: id === "local" ? null : { host: "github" } }) },
    threads: { list: () => threads, pullRequestOf: ({ folder, branch }) => known.get(`${folder} ${branch}`) ?? null, knowPullRequest: ({ folder, branch }, ref) => known.set(`${folder} ${branch}`, ref), linkRead: async (_field, issue) => issues.push(issue) },
  });
  return { rounds, asked, known, issues, clock };
}
const thread = (change) => ({ project: "p", folder: "/d", branch: "sujet", settledAt: null, issues: [], linkedPullRequests: [], ...change });

test("one question covers every thread, and a copy of the repository shares its answer", async () => {
  const { rounds, asked, known } = world({
    rows: [row({ state: "merged", number: 9 }), row({}), row({ headBranch: "main", number: 3 })],
    threads: [thread(), thread({ project: "copie", folder: "/c" }), thread({ branch: "main" }), thread({ settledAt: "2026", folder: "/s" }), thread({ project: "local", folder: "/l" })],
  });
  await rounds.round();
  assert.deepEqual(asked, ["list p,copie"]);
  assert.deepEqual([...known].map(([where, { number }]) => [where, number]), [["/d sujet", 7], ["/c sujet", 7]], "the open one of a branch counts, never the base branch");
});

test("a known pull request missing from the person's own is asked by its number until it ends", async () => {
  const { rounds, asked, known } = world({ threads: [thread()], details: { 7: { ...row({ state: "merged" }), headSha: "abc" } } });
  known.set("/d sujet", { number: 7, state: "open", checks: "none" });
  await rounds.round();
  await rounds.round();
  assert.deepEqual(asked, ["list p", "pulls 7", "list p"]);
  assert.equal(await rounds.mergedHead({ project: "p", folder: "/d", branch: "sujet" }), "abc");
});

test("a linked issue is read again every quarter of an hour while it is open", async () => {
  const issue = { project: "p", number: 4, title: "a", url: "u", state: "open" };
  const { rounds, asked, issues, clock } = world({ threads: [thread({ issues: [issue, { ...issue, number: 5, state: "closed" }] })], details: { 4: { title: "b", url: "u", state: "closed", body: "" } } });
  await rounds.round();
  clock.time += 5 * 60000;
  await rounds.round();
  assert.deepEqual(asked.filter((question) => question.startsWith("issues")), ["issues 4"]);
  assert.deepEqual(issues, [{ project: "p", number: 4, title: "b", url: "u", state: "closed" }]);
});

test("git's list of worktrees keeps spaces, detached and locked ones", () => {
  const text = ["worktree /d", "HEAD aa", "branch refs/heads/main", "", "worktree /a b", "HEAD bb", "detached", "locked en cours", "", ""].join("\0");
  assert.deepEqual(parseWorktrees(text).map(({ folder, branch, isLocked }) => [folder, branch, isLocked]), [["/d", "main", false], ["/a b", null, true]]);
});
