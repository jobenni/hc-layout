// The two pages over a made-up engine in memory: what they show, and what a click asks. Nothing leaves this file.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { click, context, element, eventually, find, host, textOf, findByText } from "./views-host.js";

// The virtual list is not among the pieces views-host.js knows: here it draws every row.
const stub = globalThis.herdrStub["gpui-base"];
stub.VirtualListScrollHandle ??= { new: () => ({ offset: () => ({ x: 0, y: 0 }) }) };
stub.v_virtual_list ??= (id, count, _sizes, key, render) => { for (let index = 0; index < count; index += 1) key(index); return element("virtual_list", id).children(render({ start: 0, end: count }, context())); };
registerHooks({
  resolve: (specifier, context, next) => (specifier === "gpui-base" ? { url: "herdr-stub-forge:gpui-base", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === "herdr-stub-forge:gpui-base"
    ? { format: "module", shortCircuit: true, source: Object.keys(stub).map((name) => `export const ${name} = globalThis.herdrStub["gpui-base"].${name};`).join("\n") } : next(url, context)),
});

const { PullRequestsScreen } = await import("../../mods/benni-code/views/pull-requests.js");
const { IssuesScreen } = await import("../../mods/benni-code/views/issues.js");
const { filesOpenedAtFirst } = await import("../../mods/benni-code/views/pull-requests-code.js");
const { currentPlace, takeDraft } = await import("../../mods/benni-code/client-navigation.js");

const AT = "2026-12-20T10:00:00Z";
const person = (id, name = id) => ({ id, login: id, name, avatarUrl: null, kind: "person" });
const pull = (number, change = {}) => ({
  project: "p1", host: "github", repository: "moi/un", number, title: `Titre ${number}`, url: `https://exemple.fr/pull/${number}`, state: "open", author: person("lea", "Léa"), headBranch: `branche-${number}`, baseBranch: "main",
  mergeable: "yes", checks: "failing", review: null, added: 3, removed: 1, files: 1, comments: 2, labels: [{ name: "bug", color: "ff0000", description: null }], mine: false, reviewRequested: false, stack: null, createdAt: AT, updatedAt: AT, ...change,
});
const PATCH = "diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1,2 +1,3 @@\n un\n-deux\n+DEUX\n+trois\n";
const thread = (id, change = {}) => ({ id, path: "src/a.js", line: 2, startLine: null, side: "new", resolved: false, outdated: false, canReply: true, canResolve: true, diffHunk: "@@ -1 +1 @@\n+DEUX", comments: [{ id: `${id}-1`, author: person("sam", "Sam"), body: "Pourquoi en majuscules ?", at: AT, editedAt: null, url: null, reactions: [], canEdit: false }], ...change });
const detailOf = (row, change = {}) => ({
  ...row, reactions: [{ name: "heart", count: 2, mine: false }], fromFork: false, canDeleteBranch: false, queue: "none", body: "Une **description**.", headSha: "aaaaaaa1", baseSha: "b", mergedAt: null, mergedBy: null, closedAt: null, blockedBy: null, reviewers: [{ ...person("max", "Max"), verdict: "requested", required: false }],
  checkRuns: [{ id: "k1", name: "tests", group: "CI", outcome: "failure", description: null, required: true, url: "https://exemple.fr/k1", startedAt: AT, endedAt: AT, hasLog: true }],
  autoMerge: null, stackLayers: null, actions: ["merge", "close", "draft"], mergeMethods: ["squash", "merge"], can: { comment: true, resolve: true, requestReviewers: true, label: true, edit: true, verdicts: ["comment", "approve", "request-changes"] }, ...change,
});
const issue = (number, change = {}) => ({ project: "p1", host: "github", repository: "moi/un", number, title: `Issue ${number}`, url: `https://exemple.fr/issues/${number}`, state: "open", stateName: "Ouverte", type: null, author: person("lea", "Léa"), assignees: [person("max", "Max")], labels: [], comments: 1, createdAt: AT, updatedAt: AT, closedAt: null, ...change });

let asked;
let answers;
const engine = () => ({
  owner: undefined, state: { topics: {} }, shell: { projects: [{ id: "p1", name: "Un", hidden: false }], threads: [] },
  follow(_cx, _topics, onChange) { this.onChange = onChange; },
  move() { this.state.topics.forge = { rev: (this.state.topics.forge?.rev ?? 0) + 1 }; this.onChange(context()); },
  async rpc(method, params) { asked.push([method, params]); const answer = answers[method]; if (answer instanceof Error) throw answer; return typeof answer === "function" ? answer(params) : answer ?? null; },
});
const list = (rows, change = {}) => ({ problems: [], waitingFor: [], hasMore: false, readAt: AT, pullRequests: rows, issues: rows, ...change });
const writesAsked = () => asked.filter(([method]) => !["forge.pulls", "forge.issues", "forge.pull", "forge.issue", "forge.pull.activity", "forge.pull.diff", "forge.pull.checkLog", "forge.pull.viewedFiles", "forge.candidates", "forge.repositories"].includes(method));

beforeEach(() => {
  asked = [];
  host.notified.length = 0;
  for (const key of ["pull-requests.views", "issues.views", "review:https://exemple.fr/pull/7", "viewed:https://exemple.fr/pull/7", "merge.method", "merge.deleteBranch"]) localStorage.removeItem(key);
  answers = {
    "forge.repositories": { repositories: [{ projects: ["p1"], host: "github", repository: "moi/un", url: "" }, { projects: ["p2"], host: "azure", repository: "boite/projet/deux", url: "" }], problems: [] },
    "forge.pulls": ({ involvement }) => list(involvement === "mine" ? [pull(3, { mine: true, checks: "passing", review: "approved" })] : involvement === "review" ? [] : [pull(7), pull(3, { mine: true })]),
    "forge.pull": ({ number }) => detailOf(pull(number)),
    "forge.pull.activity": { timeline: [{ kind: "commit", id: "c", at: AT, author: person("lea", "Léa"), sha: "aaaaaaa1", title: "Premier commit", url: null }, { kind: "comment", id: "m", at: AT, author: person("sam", "Sam"), body: "Beau travail", editedAt: null, url: null, thread: null, reactions: [], canEdit: true }], threads: [thread("t1"), thread("t2", { resolved: true })], commits: [{ sha: "aaaaaaa1", title: "Premier commit", body: "", author: "Léa", at: AT, url: null, added: 2, removed: 1, files: 1, checks: null }], truncated: false },
    "forge.pull.diff": { files: [{ path: "src/a.js", previousPath: null, change: "modified", added: 2, removed: 1, patch: PATCH, withheld: null }, { path: "gros.bin", previousPath: null, change: "added", added: null, removed: null, patch: null, withheld: "binary" }], hasMoreFiles: false },
    "forge.pull.checkLog": { steps: [{ name: "Lancer les tests", outcome: "failure", durationMs: 1200 }], text: "AssertionError: 1 !== 2", truncated: true, url: null },
    "forge.candidates": { people: [person("max", "Max"), person("zoe", "Zoé")], labels: [{ name: "bug", color: null, description: null }, { name: "urgent", color: null, description: null }], issueTypes: [] },
    "forge.issues": list([issue(12), issue(13, { host: "azure", stateName: "In Progress", type: "Bug" })]),
    "forge.issue": ({ number }) => ({ ...issue(number), reactions: [], body: "Ça casse.", timeline: [{ kind: "comment", id: "m", at: AT, author: person("sam", "Sam"), body: "Vu aussi", editedAt: null, url: null, thread: null, reactions: [{ name: "+1", count: 1, mine: true }], canEdit: true }, { kind: "event", id: "e", at: AT, author: person("sam", "Sam"), event: "labeled", text: "a ajouté l'étiquette bug" }], pullRequests: [{ number: 7, title: "Répare", url: "https://exemple.fr/pull/7", state: "open", repository: "moi/un" }], states: [{ id: "open", name: "Ouverte", closes: false }, { id: "done", name: "Terminée", closes: true }], can: { comment: true, edit: true, setState: true, label: true, assign: true, editBody: true }, truncated: false }),
  };
});

const shown = (screen) => textOf(screen.render(context())).join("\n");
const shows = (screen, text) => eventually(() => shown(screen).includes(text), `« ${text} » dans\n${shown(screen)}`, 900);
const press = (screen, id, event) => { const target = find(screen.render(context()), id); assert.ok(target, `pas de ${id}`); return click(target, event); };
/** A list of rows has one click handler, given the row's key. */
function pressRow(screen, number) {
  const findList = (shown) => (shown?.isElement ? (shown.target.kind === "virtual_list" ? shown : shown.target.children.map(findList).find(Boolean)) : null);
  const key = `github:moi/un${number}`;
  findList(screen.render(context())).target.calls.find(([name]) => name === "on_item_click")[1](key, context());
}

function mount(Screen, width = 1400) {
  const screen = new Screen(engine());
  screen.init(context());
  screen.resized({ width, height: 900 }, context());
  screen.engine.move();
  return screen;
}
async function openPull(number = 7) {
  const screen = mount(PullRequestsScreen);
  await shows(screen, "Titre 7");
  pressRow(screen, `#${number}`);
  await shows(screen, "Beau travail");
  return screen;
}

test("the list groups the rows, mine as the narrower answer gives them, and says what each waits for", async () => {
  const screen = mount(PullRequestsScreen);
  await shows(screen, "Prête à fusionner");
  const text = shown(screen);
  assert.ok(text.indexOf("Les miennes") < text.indexOf("Titre 3") && text.indexOf("Titre 3") < text.indexOf("Autres") && text.indexOf("Autres") < text.indexOf("Titre 7"));
  assert.ok(text.includes("Checks en échec") && text.includes("bug") && text.includes("Léa"));
});

test("repositories still answering and those that failed are named, and the topic brings the rest", async () => {
  answers["forge.pulls"] = list([pull(7)], { waitingFor: ["boite/projet/lent"], problems: [{ reason: "signed-out", message: "Aucun compte connecté.", projects: ["p2"], repository: "boite/deux" }] });
  const screen = mount(PullRequestsScreen);
  await shows(screen, "Encore en lecture : lent");
  assert.ok(shown(screen).includes("1 dépôt non lu") && !shown(screen).includes("Aucun compte connecté."));
  press(screen, "page-problems");
  assert.ok(shown(screen).includes("Aucun compte connecté. (deux)"));
  answers["forge.pulls"] = list([pull(7), pull(8)]);
  screen.engine.move();
  await shows(screen, "Titre 8");
  assert.ok(!shown(screen).includes("Encore en lecture"));
});

test("a list that cannot be read says why, and retries past the cache", async () => {
  answers["forge.pulls"] = new Error("gh n'est pas installé");
  const screen = mount(PullRequestsScreen);
  await shows(screen, "gh n'est pas installé");
  answers["forge.pulls"] = list([pull(7)]);
  press(screen, "page-retry");
  await shows(screen, "Titre 7");
  assert.ok(asked.some(([method, params]) => method === "forge.pulls" && params.refresh === true));
});

test("a filter asks the forge again, counts, survives a restart and can be saved as a view", async () => {
  const screen = mount(PullRequestsScreen);
  await shows(screen, "Titre 7");
  press(screen, "pull-requests-filters");
  press(screen, "pull-requests-filter-list-1");
  press(screen, "pull-requests-filter-choices-3");
  assert.equal(asked.at(-1)[1].involvement, "review");
  await shows(screen, "Filtres (1)");
  screen.viewName.set_value("À relire");
  screen.saveView(context());
  const next = mount(PullRequestsScreen);
  assert.equal(next.view.involvement, "review");
  assert.equal(next.views.shown, "À relire");
});

test("typing narrows at once, then the forge is asked for the text", async () => {
  const screen = mount(PullRequestsScreen);
  await shows(screen, "Titre 7");
  await eventually(() => !screen.reading, "la lecture");
  screen.search.type("titre 3");
  await eventually(() => asked.at(-1)[1]?.text === "titre 3" || asked.some(([, params]) => params?.text === "titre 3"), "la recherche");
});

test("the detail shows the summary, and a check's log on demand", async () => {
  const screen = await openPull();
  const text = shown(screen);
  for (const expected of ["Une **description**.", "Max", "1 en échec", "Pourquoi en majuscules ?", "gh pr checkout 7", "main", "branche-7", "Obligatoire"]) assert.ok(text.includes(expected), expected);
  press(screen, "check-0");
  await shows(screen, "AssertionError: 1 !== 2");
});

test("fixing a check, a comment, a conflict or everything opens a new thread with its prompt, and sends nothing", async () => {
  const screen = await openPull();
  press(screen, "check-0");
  await shows(screen, "AssertionError");
  for (const [id, expected] of [["check-fix-0", /AssertionError: 1 !== 2/], ["thread-t1-fix", /`src\/a\.js`, ligne 2[\s\S]*> Pourquoi en majuscules \?/], ["entry-m-fix", /> Beau travail/]]) {
    press(screen, id);
    assert.match(takeDraft().text, expected);
    assert.deepEqual(currentPlace(), { kind: "new", project: "p1" });
  }
  screen.detail.detail.mergeable = "conflicts";
  press(screen, "pull-conflicts");
  assert.match(takeDraft().text, /en conflit avec sa base `main`/);
  assert.deepEqual(writesAsked(), []);
});

test("only what the account may do is offered", async () => {
  answers["forge.pull"] = ({ number }) => detailOf(pull(number), { actions: [], can: { comment: false, resolve: false, requestReviewers: false, label: false, edit: false, verdicts: [] } });
  const screen = await openPull();
  press(screen, "pull-more");
  const text = shown(screen);
  for (const absent of ["Fusionner", "Fermer sans fusionner…", "Repasser en brouillon"]) assert.ok(!text.includes(absent), absent);
  for (const id of ["title-edit", "body-edit", "reviewer-add", "label-add", "compose-open", "pull-merge"]) assert.equal(find(screen.render(context()), id), null, id);
});

test("a merge and a close wait for their confirmation", async () => {
  const screen = await openPull();
  press(screen, "pull-merge");
  assert.deepEqual(writesAsked(), []);
  press(screen, "merge-method-merge");
  press(screen, "merge-delete-line");
  press(screen, "confirm-run");
  await eventually(() => screen.dialog === null, "la fin de la fusion");
  assert.deepEqual(writesAsked(), [["forge.pull.act", { project: "p1", number: 7, action: "merge", method: "merge", deleteBranch: true, expectedHead: "aaaaaaa1" }]]);
  screen.detail.closePull(context());
  press(screen, "confirm-cancel");
  assert.equal(writesAsked().length, 1);
  answers["forge.pull.act"] = new Error("La forge refuse");
  screen.detail.closePull(context());
  press(screen, "confirm-run");
  await shows(screen, "La forge refuse");
  assert.notEqual(screen.dialog, null);
});

test("new commits do not replace what is read, and a merge keeps the version read", async () => {
  const screen = await openPull();
  answers["forge.pull"] = ({ number }) => detailOf(pull(number), { headSha: "bbbbbbb2" });
  screen.engine.move();
  await shows(screen, "De nouveaux commits sont arrivés. Une fusion ou une revue porte encore sur aaaaaaa.");
  assert.equal(screen.detail.shownHead, "aaaaaaa1");
  press(screen, "pull-load");
  await eventually(() => !shown(screen).includes("De nouveaux commits"), "la nouvelle version");
  assert.equal(screen.detail.shownHead, "bbbbbbb2");
});

test("a line comment waits in the draft, and leaves with the review only", async () => {
  const screen = await openPull();
  press(screen, "pull-tabs-code");
  await shows(screen, "DEUX");
  screen.detail.code.reveal("gros.bin", context());
  assert.ok(shown(screen).includes("Fichier binaire."));
  press(screen, "line-3");
  const { editor } = screen.detail.code.rowOf("src/a.js").blocks[0].view;
  editor.text.field.type("À revoir");
  editor.text.submit(context());
  await shows(screen, "En attente");
  assert.deepEqual(writesAsked(), []);
  assert.match(localStorage.getItem("review:https://exemple.fr/pull/7"), /À revoir/);
  screen.detail.composer.open(context());
  await shows(screen, "Revue (1)");
  press(screen, "compose-request-changes");
  await eventually(() => writesAsked().length === 1, "l'envoi");
  assert.deepEqual(writesAsked()[0], ["forge.pull.review", { project: "p1", number: 7, verdict: "request-changes", expectedHead: "aaaaaaa1", body: "", comments: [{ path: "src/a.js", line: 2, side: "new", body: "À revoir" }] }]);
  await eventually(() => localStorage.getItem("review:https://exemple.fr/pull/7") === null, "le brouillon vidé");
});

test("a long file comes in blocks, a step at a time, and closing it lets them go", async () => {
  const lines = Array.from({ length: 700 }, (_none, index) => `+ligne ${index}`).join("\n");
  answers["forge.pull.diff"] = { files: [{ path: "long.js", previousPath: null, change: "added", added: 700, removed: 0, withheld: null, patch: `diff --git a/long.js b/long.js\n--- /dev/null\n+++ b/long.js\n@@ -0,0 +1,700 @@\n${lines}\n` }], hasMoreFiles: false };
  const screen = await openPull();
  press(screen, "pull-tabs-code");
  await shows(screen, "ligne 398");
  const row = screen.detail.code.rowOf("long.js");
  assert.equal(row.blocks.length, 5);
  assert.ok(!shown(screen).includes("ligne 400"));
  press(screen, "file-more");
  assert.ok(shown(screen).includes("ligne 699"));
  press(screen, "file-head");
  assert.equal(row.blocks.length, 0);
  assert.ok(!shown(screen).includes("ligne 0"));
});

test("a file is found by its name and opened", async () => {
  const screen = await openPull();
  press(screen, "pull-tabs-code");
  await shows(screen, "DEUX");
  press(screen, "code-file");
  screen.detail.code.fileMenu.query.type("gros");
  press(screen, "code-tree-list-0");
  assert.ok(screen.detail.code.opened.has("gros.bin"));
});

test("a refused review keeps its draft", async () => {
  const screen = await openPull();
  answers["forge.pull.review"] = new Error("La branche a changé");
  screen.detail.composer.open(context(), "review");
  screen.detail.composer.review.type("Résumé");
  press(screen, "compose-comment", undefined);
  await eventually(() => host.notified.some(({ body }) => body === "La branche a changé"), "le refus");
  assert.equal(screen.detail.composer.review.value(), "Résumé");
  assert.equal(screen.detail.draft.body, "Résumé");
});

test("a thread is answered and resolved from the summary and from the code", async () => {
  const screen = await openPull();
  press(screen, "thread-t1-answer");
  screen.detail.replyTo.editor.field.type("Parce que");
  press(screen, "thread-t1-reply-save");
  await eventually(() => writesAsked().length === 1, "la réponse");
  assert.deepEqual(writesAsked()[0], ["forge.pull.reply", { project: "p1", number: 7, thread: "t1", body: "Parce que" }]);
  press(screen, "pull-tabs-code");
  await shows(screen, "DEUX");
  press(screen, "thread-t1-resolve");
  await eventually(() => writesAsked().length === 2, "la résolution");
  assert.deepEqual(writesAsked()[1], ["forge.pull.resolve", { project: "p1", number: 7, thread: "t1", resolved: true }]);
});

test("reviewers, labels, title and description change through their own method", async () => {
  const screen = await openPull();
  press(screen, "reviewer-add");
  await shows(screen, "Zoé");
  press(screen, "reviewer-menu-list-1");
  await eventually(() => writesAsked().length === 1 && screen.detail.pending === null, "la relecture");
  press(screen, "label-add");
  press(screen, "label-menu-list-0");
  await eventually(() => writesAsked().length === 2 && screen.detail.pending === null, "l'étiquette");
  press(screen, "title-edit");
  screen.detail.editor.field.set_value("Nouveau titre");
  press(screen, "title-save");
  await eventually(() => writesAsked().length === 3 && screen.detail.pending === null, "le titre");
  press(screen, "body-edit");
  screen.detail.editor.text.field.set_value("");
  press(screen, "body-editor-save");
  await eventually(() => writesAsked().length === 4, "la description");
  assert.deepEqual(writesAsked().map(([method, { project: _project, number: _number, ...params }]) => [method, params]), [["forge.pull.reviewers", { add: ["zoe"] }], ["forge.pull.labels", { remove: ["bug"] }], ["forge.pull.edit", { title: "Nouveau titre" }], ["forge.pull.edit", { body: "" }]]);
});

test("the timeline shows commits and opens one in the code", async () => {
  const screen = await openPull();
  press(screen, "pull-tabs-timeline");
  assert.ok(shown(screen).includes("Premier commit"));
  press(screen, "event-c");
  await eventually(() => asked.some(([method, params]) => method === "forge.pull.diff" && params.commit === "aaaaaaa1"), "le diff du commit");
  assert.equal(screen.detail.code.canComment, false);
});

test("a stack's layer opens the pull request it names", async () => {
  answers["forge.pull"] = ({ number }) => detailOf(pull(number), { stackLayers: [{ number: 6, title: "Dessous", state: "open", headBranch: "bas", current: number === 6 }, { number: 7, title: "Dessus", state: "open", headBranch: "haut", current: number === 7 }] });
  const screen = await openPull();
  press(screen, "pull-stack");
  assert.ok(shown(screen).includes("2/2"));
  press(screen, "pull-stack-list-2");
  await shows(screen, "1/2");
  assert.equal(screen.detail.target.number, 6);
});

test("narrow, the detail takes the page and closes back to the list", async () => {
  const screen = mount(PullRequestsScreen, 600);
  await shows(screen, "Titre 3");
  pressRow(screen, "#7");
  await shows(screen, "Beau travail");
  assert.ok(!shown(screen).includes("Titre 3"));
  press(screen, "pull-close");
  assert.ok(shown(screen).includes("Titre 3"));
});

test("a big diff opens only its first files, and read ones stay closed", () => {
  const file = (path, added, patch = "x") => ({ path, added, removed: 0, patch });
  const opened = filesOpenedAtFirst([file("lu", 5), file("a", 300), file("b", 350), file("c", 400), file("d", 10), file("binaire", null, null)], ({ path }) => path === "lu");
  assert.deepEqual([...opened], ["a", "b", "d"]);
});

test("issues: the list, the detail, and a thread started from one", async () => {
  const screen = mount(IssuesScreen);
  await shows(screen, "Issue 12");
  assert.ok(shown(screen).includes("In Progress") && shown(screen).includes("Bug"));
  pressRow(screen, "#12");
  await shows(screen, "Vu aussi");
  for (const expected of ["Ça casse.", "Répare", "a ajouté l'étiquette bug", "Assignée à"]) assert.ok(shown(screen).includes(expected), expected);
  press(screen, "issue-start");
  assert.match(takeDraft().text, /Traite l'issue #12[\s\S]*> Ça casse\./);
  assert.deepEqual(writesAsked(), []);
});

test("a pull request linked to an issue opens in the pull requests page, whatever the list holds", async () => {
  const issues = mount(IssuesScreen);
  await shows(issues, "Issue 12");
  await eventually(() => issues.repositories.length > 0, "les dépôts");
  pressRow(issues, "#12");
  await shows(issues, "Vu aussi");
  press(issues, "linked-0");
  assert.ok(host.ran.some(([name, given]) => name === "layout.select" && given.child === "pull-requests"));
  const pulls = mount(PullRequestsScreen);
  await shows(pulls, "Beau travail");
  assert.deepEqual(pulls.detail.target, { project: "p1", number: 7 });
});

test("issues: comment, state, people and text each ask their own method", async () => {
  const screen = mount(IssuesScreen);
  await shows(screen, "Issue 12");
  pressRow(screen, "#12");
  await shows(screen, "Vu aussi");
  screen.detail.composer.open(context());
  screen.detail.composer.comment.type("Je regarde");
  press(screen, "compose-send");
  await eventually(() => writesAsked().length === 1 && screen.detail.composer.sending === null, "le commentaire");
  press(screen, "issue-state");
  press(screen, "issue-state-list-1");
  await eventually(() => writesAsked().length === 2 && screen.detail.pending === null, "l'état");
  press(screen, "issue-assignee-add");
  await shows(screen, "Zoé");
  press(screen, "issue-assignees-list-1");
  await eventually(() => writesAsked().length === 3 && screen.detail.pending === null, "la personne");
  press(screen, "issue-body-edit");
  screen.detail.editor.text.field.set_value("Mieux dit");
  press(screen, "issue-body-editor-save");
  await eventually(() => writesAsked().length === 4, "la description");
  assert.deepEqual(writesAsked().map(([method, { project: _project, number: _number, ...params }]) => [method, params]), [["forge.issue.comment", { body: "Je regarde" }], ["forge.issue.setState", { state: "done" }], ["forge.issue.edit", { addAssignees: ["zoe"] }], ["forge.issue.edit", { body: "Mieux dit" }]]);
});

test("a new issue is created with its labels, then opened", async () => {
  answers["forge.issue.create"] = { number: 99, url: "https://exemple.fr/issues/99" };
  const screen = mount(IssuesScreen);
  await shows(screen, "Issue 12");
  await eventually(() => screen.repositories.length > 0, "les dépôts");
  press(screen, "issue-new");
  screen.dialog.pick(screen.dialog.projects.find(({ id }) => id === "p1"), context());
  await eventually(() => screen.dialog.candidates.labels.length > 0, "les étiquettes");
  screen.dialog.title.type("Bouton cassé");
  press(screen, "issue-new-labels");
  press(screen, "issue-new-labels-menu-list-1");
  press(screen, "issue-new-create");
  await eventually(() => screen.dialog === null, "la création");
  assert.deepEqual(writesAsked(), [["forge.issue.create", { project: "p1", title: "Bouton cassé", body: "", labels: ["urgent"] }]]);
  assert.equal(screen.detail.target.number, 99);
});

test("a reaction is added and taken back, and one's own comment is changed in place", async () => {
  const screen = await openPull();
  press(screen, "react-pull-body-has-heart");
  await eventually(() => writesAsked().length === 1, "la réaction");
  assert.deepEqual(writesAsked()[0], ["forge.pull.react", { project: "p1", number: 7, comment: null, reaction: "heart", on: true }]);
  await eventually(() => screen.detail.talk.sending === null, "la fin de l'envoi");
  press(screen, "react-m");
  press(screen, "react-m-rocket");
  await eventually(() => writesAsked().length === 2, "la seconde");
  assert.deepEqual(writesAsked()[1][1], { project: "p1", number: 7, comment: "m", reaction: "rocket", on: true });
  press(screen, "edit-comment-m");
  screen.detail.talk.editing.text.field.set_value("Très beau travail");
  press(screen, "edit-text-m-save");
  await eventually(() => writesAsked().length === 3, "le texte");
  assert.deepEqual(writesAsked()[2], ["forge.pull.editComment", { project: "p1", number: 7, comment: "m", body: "Très beau travail" }]);
});

test("files read on GitHub show as read here, and a refusal takes the mark back", async () => {
  answers["forge.pull.viewedFiles"] = { files: [{ path: "src/a.js", viewed: false, changedSince: true }] };
  answers["forge.pull.setViewed"] = new Error("Droits insuffisants");
  const screen = await openPull();
  const { detail } = screen;
  await eventually(() => detail.viewed.stateOf({ path: "src/a.js" }) === "changed", "les marques de GitHub");
  detail.pickTab("code", context());
  await eventually(() => detail.code.diff !== null, "le diff");
  detail.code.flipViewed(detail.code.diff.files[0], context());
  assert.equal(detail.viewed.stateOf({ path: "src/a.js" }), "viewed");
  await eventually(() => host.notified.some(({ body }) => body === "Droits insuffisants"), "le refus");
  assert.equal(detail.viewed.stateOf({ path: "src/a.js" }), "changed");
});

test("a merged pull request offers to delete its branch and to undo it, each after a question", async () => {
  answers["forge.pull"] = ({ number }) => detailOf(pull(number, { state: "merged" }), { actions: [], canDeleteBranch: true });
  const screen = await openPull();
  press(screen, "pull-more");
  click(findByText(screen.render(context()), "Supprimer la branche…"));
  assert.equal(writesAsked().length, 0);
  press(screen, "confirm-run");
  await eventually(() => writesAsked().some(([method]) => method === "forge.pull.deleteBranch"), "la suppression");
  answers["forge.pull.revert"] = { number: 9, url: "https://exemple.fr/pull/9" };
  press(screen, "pull-more");
  click(findByText(screen.render(context()), "Annuler cette fusion…"));
  press(screen, "confirm-run");
  await eventually(() => writesAsked().some(([method]) => method === "forge.pull.revert"), "la pull request inverse");
});

test("several pull requests chosen by dragging with Shift held close after one question, and a refusal says which", async () => {
  answers["forge.pulls"] = ({ involvement }) => list(involvement === "all" ? [pull(7), pull(8), pull(9, { state: "merged" })] : []);
  answers["forge.pull.act"] = ({ number }) => { if (number === 8) throw new Error("Pas le droit"); return null; };
  const screen = mount(PullRequestsScreen);
  await shows(screen, "Titre 9");
  const at = (y, change = {}) => ({ local_position: { x: 10, y }, modifiers: { shift: true }, pressed_button: "left", ...change });
  const on = (name, event) => find(screen.render(context()), "pull-requests-rows-sweep").target.calls.find(([method]) => method === name).at(-1)(event, context());
  on("on_mouse_down", at(40, { modifiers: { shift: false } }));
  assert.ok(!shown(screen).includes("choisie"), "without Shift, nothing is chosen");
  on("on_mouse_down", at(40));
  on("on_mouse_move", at(34 + 58 * 3 - 5));
  assert.ok(shown(screen).includes("3 choisies : #7, #8, #9"));
  const before = screen.selected;
  pressRow(screen, "#9");
  assert.equal(screen.selected, before, "the end of a drag opens nothing");
  on("on_mouse_down", at(40));
  on("on_mouse_move", at(34 + 58 * 3 - 5));
  on("on_mouse_down", at(40, { modifiers: { shift: false } }));
  pressRow(screen, "#8");
  assert.ok(screen.selected.endsWith("8"), "a drag that ended elsewhere does not swallow the next click");
  press(screen, "chosen-close");
  assert.deepEqual(writesAsked(), [], "asked first");
  press(screen, "confirm-run");
  await shows(screen, "#8 : Pas le droit");
  assert.deepEqual(writesAsked().map(([, { number, action }]) => [number, action]), [[7, "close"], [8, "close"]], "the merged one is left alone");
  assert.deepEqual(screen.chosen.map(({ number }) => number), [8]);
});
