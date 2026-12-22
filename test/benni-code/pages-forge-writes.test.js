// From the button to the command: the real dialogs and page, a real engine with its own state folder, a real git
// repository in a temporary folder, and a fake gh first on PATH. Nothing reaches a forge or a repository of anyone.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { click, context, element, eventually as eventuallyWithin, find, host, textOf } from "./views-host.js";
import { EngineUnderTest } from "./engine-harness.js";

const stub = globalThis.herdrStub["gpui-base"];
stub.VirtualListScrollHandle ??= { new: () => ({ offset: () => ({ x: 0, y: 0 }) }) };
stub.v_virtual_list ??= (id, count, _sizes, _key, render) => element("virtual_list", id).children(render({ start: 0, end: count }, context()));
registerHooks({
  resolve: (specifier, context, next) => (specifier === "gpui-base" ? { url: "herdr-stub-forge:gpui-base", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === "herdr-stub-forge:gpui-base"
    ? { format: "module", shortCircuit: true, source: Object.keys(stub).map((name) => `export const ${name} = globalThis.herdrStub["gpui-base"].${name};`).join("\n") } : next(url, context)),
});
const { EngineClient } = await import("../../mods/benni-code/client.js");
const { openCommitDialog, openPullRequestDialog } = await import("../../mods/benni-code/views/git-dialogs.js");
const { PullRequestsScreen } = await import("../../mods/benni-code/views/pull-requests.js");

/** Short of the 12 s of views-host.js: a failure must not hold the suite. */
const eventually = (check, what) => eventuallyWithin(check, what, 4000);

const HEAD = "a".repeat(40);
const NOBODY = { nodes: [] };
const PULL = {
  number: 7, title: "Une PR", url: "https://github.com/moi/un/pull/7", state: "OPEN", isDraft: false, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", additions: 1, deletions: 2, changedFiles: 1, headRefName: "b", baseRefName: "main",
  mergeable: "MERGEABLE", reviewDecision: null, viewerDidAuthor: false, totalCommentsCount: 0, author: { __typename: "User", login: "lea" }, labels: NOBODY, viewerLatestReviewRequest: null, stackEntry: null, body: "Texte", headRefOid: HEAD, baseRefOid: "def", mergedAt: null, mergedBy: null, closedAt: null,
  mergeStateStatus: "CLEAN", isCrossRepository: false, locked: false, viewerCanUpdate: true, viewerCanUpdateBranch: false, viewerCanClose: true, viewerCanReopen: false, viewerCanLabel: true, viewerCanEnableAutoMerge: false, viewerCanDisableAutoMerge: false, autoMergeRequest: null,
  latestOpinionatedReviews: NOBODY, latestReviews: NOBODY, reviewRequests: NOBODY, statusCheckRollup: { state: "SUCCESS", contexts: NOBODY },
  timelineItems: { pageInfo: { hasPreviousPage: false }, nodes: [] }, reviewThreads: { pageInfo: { hasPreviousPage: false }, nodes: [] }, commits: { pageInfo: { hasPreviousPage: false }, nodes: [] },
};
const ANSWER = { data: { viewer: { login: "moi" }, repository0: { id: "1" }, found0: { pageInfo: { hasNextPage: false }, nodes: [PULL] }, repository: { viewerPermission: "WRITE", mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: "SQUASH", defaultBranchRef: { name: "main" }, pullRequests: NOBODY, pullRequest: PULL } } };

const engine = new EngineUnderTest();
const calls = join(engine.root, "gh-calls");
const [bare, bin] = [join(engine.root, "distant.git"), join(engine.root, "bin")];
const ghCalls = () => readFileSync(calls, "utf8").split("\u001d").filter(Boolean).map((call) => { const [args, stdin] = call.split("\u001e"); return { args: args.split("\u001f").slice(0, -1), stdin }; });

before(async () => {
  mkdirSync(bin);
  writeFileSync(calls, "");
  writeFileSync(join(engine.root, "graphql.json"), JSON.stringify(ANSWER));
  // Like the real one, it reads its input only when told to: the engine leaves it open for « gh pr view ».
  writeFileSync(join(bin, "gh"), `#!/bin/sh
case " $* " in *" - "*) stdin=$(cat);; esac
printf '%s\\037' "$@" >> ${calls}
printf '\\036%s\\035' "$stdin" >> ${calls}
case "$1 $2" in
  "api graphql") cat ${engine.root}/graphql.json;;
  "pr create") echo https://github.com/moi/un/pull/8;;
  "pr view") exit 1;;
  *) printf '{}';;
esac
`);
  for (const [name, body] of [["mise", "echo '{}'"], ["az", "exit 1"]]) writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  for (const name of ["gh", "mise", "az"]) chmodSync(join(bin, name), 0o700);
  execFileSync("git", ["init", "-q", "--bare", bare]);
  engine.git("remote", "add", "origin", "https://github.com/moi/un.git");
  engine.git("remote", "set-url", "--push", "origin", bare);
  await engine.start({ PATH: `${bin}:/usr/bin:/bin` });
  await engine.rpc("project.add", { folder: engine.repository });
});
after(() => engine.end());

const client = () => new EngineClient({ engine: engine.state }, {});
const { tokens } = await import("../../mods/benni-code/ui/tokens.js");
const drawn = (dialog) => dialog.render(tokens());
const press = (render, id) => { const target = find(render(), id); assert.ok(target, `pas de ${id}`); return click(target); };

test("the commit dialog commits only the files kept, on the new branch, and pushes it", async () => {
  writeFileSync(join(engine.repository, "a.txt"), "deux\n");
  writeFileSync(join(engine.repository, "à garder dehors.txt"), "x\n");
  let result = null;
  let isOpen = true;
  const dialog = openCommitDialog(context(), client(), { folder: engine.repository, message: "Change a", onDone: (given) => { result = given; }, onClose: () => { isOpen = false; } });
  await eventually(() => textOf(drawn(dialog)).includes("Branche par défaut"), `l'état du dossier (${dialog.problem})`);
  await eventually(() => dialog.counts.size === 2, "les comptes par fichier");
  const index = dialog.status.files.findIndex(({ path }) => path !== "a.txt");
  press(() => drawn(dialog), `git-dialog-file-${index}`);
  assert.ok(textOf(drawn(dialog)).includes("1 sur 2 fichiers"));
  press(() => drawn(dialog), "git-dialog-new-branch");
  assert.equal(dialog.branchField.value(), "change-a");
  press(() => drawn(dialog), "git-dialog-commit");
  await eventually(() => result !== null, `le commit (${dialog.problem})`);
  assert.deepEqual([result, isOpen], [{ pushed: true, branch: "change-a" }, false]);
  assert.equal(engine.git("show", "--format=%s", "--name-only", "HEAD").trim(), "Change a\n\na.txt");
  assert.equal(execFileSync("git", ["log", "--format=%s", "-1", "change-a"], { cwd: bare, encoding: "utf8" }).trim(), "Change a");
  assert.equal(engine.git("log", "--format=%s", "main").trim(), "premier");
});

test("a commit git refuses keeps the dialog, its message and the reason", async () => {
  writeFileSync(join(engine.repository, ".git/hooks/pre-commit"), "#!/bin/sh\necho 'le crochet refuse' >&2\nexit 1\n", { mode: 0o755 });
  let isOpen = true;
  const dialog = openCommitDialog(context(), client(), { folder: engine.repository, message: "Refusé", push: false, onClose: () => { isOpen = false; } });
  await eventually(() => dialog.status !== null, "l'état");
  press(() => drawn(dialog), "git-dialog-commit");
  await eventually(() => dialog.problem !== null, "le refus");
  writeFileSync(join(engine.repository, ".git/hooks/pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  assert.match(dialog.problem, /le crochet refuse/);
  assert.deepEqual([isOpen, dialog.message.value()], [true, "Refusé"]);
  press(() => drawn(dialog), "git-dialog-cancel");
  assert.equal(isOpen, false);
});

test("the pull request dialog starts from the commit, warns of what stays out, and asks gh once", async () => {
  let result = null;
  const dialog = openPullRequestDialog(context(), client(), { folder: engine.repository, onDone: (given) => { result = given; }, onClose: () => {} });
  await eventually(() => dialog.status !== null, "l'état");
  assert.ok(textOf(drawn(dialog)).join("\n").includes("1 fichier non commité restera hors de la pull request."));
  assert.equal(dialog.title.value(), "Change a");
  dialog.body.set_value("Le corps");
  press(() => drawn(dialog), "git-dialog-draft");
  press(() => drawn(dialog), "git-dialog-create");
  await eventually(() => result !== null, `la création (${dialog.problem})`);
  assert.deepEqual(result, { url: "https://github.com/moi/un/pull/8" });
  assert.deepEqual(ghCalls().filter(({ args }) => args[1] === "create"), [{ args: ["pr", "create", "--title", "Change a", "--body-file", "-", "--draft"], stdin: "Le corps" }]);
});

test("the pull request dialog refuses the default branch", async () => {
  engine.git("stash", "-uq");
  engine.git("switch", "-q", "main");
  const dialog = openPullRequestDialog(context(), client(), { folder: engine.repository, onClose: () => {} });
  await eventually(() => dialog.status !== null, "l'état");
  assert.match(textOf(drawn(dialog)).join("\n"), /« main » est la branche par défaut/);
  assert.equal(dialog.canCreate, false);
});

test("a merge from the page reaches GitHub with the version read, only once confirmed", async () => {
  const screen = new PullRequestsScreen(client());
  screen.init(context());
  screen.resized({ width: 1400, height: 900 }, context());
  const render = () => screen.render(context());
  try {
    await eventually(() => screen.rows.length === 1, `la liste (${screen.problem})`);
    screen.select(screen.rows[0], context());
    await eventually(() => find(render(), "pull-merge") !== null, `le détail (${screen.detail.problem})`);
    press(render, "pull-merge");
    const merges = () => ghCalls().filter(({ args }) => args.includes("repos/moi/un/pulls/7/merge"));
    assert.deepEqual(merges(), []);
    press(render, "confirm-run");
    await eventually(() => screen.dialog === null, `la fusion (${screen.dialog?.problem})`);
    assert.deepEqual(merges().map(({ args, stdin }) => [args[2], JSON.parse(stdin)]), [["PUT", { merge_method: "squash", sha: HEAD }]]);
    assert.ok(host.notified.some(({ title }) => title === "#7 fusionnée"));
  } finally {
    screen.engine.stop();
  }
});
