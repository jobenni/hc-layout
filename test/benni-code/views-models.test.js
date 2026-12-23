import { test } from "node:test";
import assert from "node:assert/strict";
import { emptySyncState, foldSync, isEngineFree, keepTopics, reachOf, retryDelay, startPlan, syncRequest } from "../../mods/benni-code/client-state.js";
import { folderState, groupOf, monogram, projectsByUse, pullRequestMark, sameThreadRow, sidebarGroups, snoozeChoices, statusMark } from "../../mods/benni-code/views/sidebar-model.js";
import { insetForCard, isAtEnd, planPath, rowAtTop, sameRow, thoughtLine, timelineRows, workSummary } from "../../mods/benni-code/views/chat-timeline.js";
import { addAttachments, matchingCommands, matchingModels, questionAnswers, replaceTrigger, sendAction, triggerAt, withoutSubmitBreak } from "../../mods/benni-code/views/composer-model.js";
import { DETAILS_BLOCKS, blockOrder, contextParts, detailSections, movedBlock, nextGitAction } from "../../mods/benni-code/views/details-model.js";
import { diffLines } from "../../mods/benni-code/ui/diff-lines.js";
import { markdownBlocks } from "../../mods/benni-code/ui/markdown-blocks.js";
import { ago, duration, modelName, shortPath, ticking, tokenCount, until } from "../../mods/benni-code/ui/format.js";
import { withAlpha } from "../../mods/benni-code/ui/color.js";
import { fakeWorld } from "./fake-world.js";

const NOW = Date.parse("2026-12-22T14:00:00+01:00");
const { shell } = fakeWorld(NOW);
const item = (id, kind, fields = {}) => ({ id, rev: 1, kind, ...fields });
const tool = (id, name, status = "done") => item(id, "tool", { tool: name, status });

test("an answer folds only what moved, and keeps the objects of unchanged items", () => {
  const first = foldSync(emptySyncState(), { epoch: "a", topics: { "thread:1": { rev: 3, full: true, value: { order: ["x", "y"], items: [item("x", "user"), item("y", "assistant")] } }, shell: { rev: 1, full: true, value: "s" } } });
  const second = foldSync(first, { epoch: "a", topics: { "thread:1": { rev: 4, full: false, value: { order: ["x", "y", "z"], items: [item("y", "assistant", { markdown: "suite" }), item("z", "user")] } } } });
  const { items } = second.topics["thread:1"].value;
  assert.deepEqual(items.map((one) => one.id), ["x", "y", "z"]);
  assert.equal(items[0], first.topics["thread:1"].value.items[0]);
  assert.equal(items[1].markdown, "suite");
  assert.equal(second.topics.shell, first.topics.shell);
  assert.deepEqual(syncRequest(second, ["shell", "thread:1", "thread:2"]), { epoch: "a", topics: { shell: 1, "thread:1": 4, "thread:2": 0 } });
});

test("an item missing from the order goes, and another engine run replaces everything", () => {
  const state = foldSync(emptySyncState(), { epoch: "a", topics: { "thread:1": { rev: 9, full: true, value: { order: ["x"], items: [item("x", "user")] } }, shell: { rev: 5, full: true, value: "old" } } });
  const next = foldSync(state, { epoch: "b", topics: { "thread:1": { rev: 1, full: false, value: { order: ["x", "n"], items: [item("n", "user")] } } } });
  assert.deepEqual(next.topics["thread:1"].value.items.map((one) => one.id), ["n"]);
  assert.equal(next.topics.shell, undefined);
});

test("a topic the engine cannot read keeps what was shown and says why", () => {
  const state = foldSync(emptySyncState(), { epoch: "a", topics: { shell: { rev: 1, full: true, value: "s" } } });
  const next = foldSync(state, { epoch: "a", topics: { shell: { rev: 2, full: false, value: null, error: "illisible" } } });
  assert.deepEqual(next.topics.shell, { rev: 2, value: "s", error: "illisible" });
  assert.deepEqual(Object.keys(keepTopics(next, [])).sort(), ["epoch", "topics"]);
});

test("retries space out up to 8 s", () => {
  assert.deepEqual([1, 2, 3, 6, 20].map(retryDelay), [250, 500, 1000, 8000, 8000]);
});

test("the engine is never started twice, and one that still runs is never cleared away", () => {
  const engine = (startedAt, isShell = false, state = "live") => ({ address: "t9", labels: { "benni.engine": "1" }, state, isShell, startedAt });
  assert.deepEqual(startPlan([], NOW), { act: "start", clear: [] });
  assert.deepEqual(startPlan([engine(NOW - 2000, true)], NOW), { act: "wait", clear: [] }, "still starting");
  assert.deepEqual(startPlan([engine(NOW - 3600000)], NOW), { act: "wait", clear: [] }, "a thread may be at work in it");
  assert.deepEqual(startPlan([engine(NOW - 3600000, true)], NOW), { act: "start", clear: ["t9"] }, "a shell recovered after a reboot");
  assert.deepEqual(startPlan([engine(NOW, false, "finished"), { address: "t1", labels: {}, state: "live", isShell: false, startedAt: NOW }], NOW), { act: "start", clear: [] });
});

test("an engine on another machine of Herdr is not this Mac's: this one still starts its own", () => {
  const remote = { address: "mac-mini/t20z", labels: { "benni.engine": "1" }, state: "live", isShell: false, startedAt: NOW - 3600000 };
  assert.deepEqual(startPlan([remote], NOW), { act: "start", clear: [] });
  assert.deepEqual(startPlan([{ ...remote, isShell: true }], NOW), { act: "start", clear: [] }, "nor is it cleared away");
});

test("an engine too busy to answer is not taken for a stopped one, nor replaced while anything is under way", () => {
  assert.deepEqual([0, 28, 7, 52].map(reachOf), ["ready", "silent", "absent", "lost"]);
  const quiet = { status: { kind: "idle" }, queued: 0, runningSubagents: 0 };
  assert.ok(isEngineFree({ threads: [quiet, { ...quiet, status: { kind: "elsewhere" } }] }));
  for (const busy of [{ status: { kind: "waiting" } }, { queued: 1 }, { runningSubagents: 1 }]) assert.ok(!isEngineFree({ threads: [quiet, { ...quiet, ...busy }] }));
});

test("threads fall into the sidebar's groups, archived ones and hidden projects out", () => {
  const groups = sidebarGroups(shell, { now: NOW });
  assert.deepEqual(groups.map((group) => [group.id, group.threads.length]), [["attention", 4], ["pinned", 1], ["working", 1], ["recent", 5], ["snoozed", 1], ["settled", 2]]);
  const thread = shell.threads.find((one) => one.id === "t-snooze");
  assert.equal(groupOf(thread, NOW + 6 * 3600000), "recent");
  const hidden = { ...shell, projects: shell.projects.map((one) => ({ ...one, hidden: one.id === "site" })), threads: shell.threads.map((one) => (one.id === "t-done" ? { ...one, archivedAt: "x" } : one)) };
  const ids = sidebarGroups(hidden, { now: NOW }).flatMap((group) => group.threads.map((one) => one.id));
  assert.ok(!ids.includes("t-done") && !ids.includes("t-idle"));
  assert.ok(sidebarGroups(hidden, { now: NOW, chosen: ["site"] }).length > 0, "asked for by name, a hidden project shows");
});

test("search ignores accents and case, and finds a branch, a project or a pull request", () => {
  const found = (query) => sidebarGroups(shell, { now: NOW, query }).flatMap((group) => group.threads.map((one) => one.id));
  assert.deepEqual(found("CRENEAUX heure"), ["t-work"]);
  assert.deepEqual(found("#84"), ["t-failed"]);
  assert.deepEqual(found("feat/exports"), ["t-question"]);
});

test("a state is a word only when it calls for attention", () => {
  const mark = (id) => statusMark(shell.threads.find((one) => one.id === id))?.label ?? null;
  assert.deepEqual(["t-work", "t-approval", "t-question", "t-plan", "t-elsewhere", "t-compact", "t-done", "t-failed", "t-idle"].map(mark),
    ["En cours", "Autorisation", "Question", "Plan prêt", "Ailleurs", "Compaction", "Terminé", "Limite atteinte", null]);
});

test("an open pull request takes the color of its checks, a merged one does not", () => {
  const tone = (state, checks) => pullRequestMark({ number: 1, title: "t", url: "", state, checks }).tone;
  assert.deepEqual([tone("open", "passing"), tone("open", "pending"), tone("draft", "failing"), tone("merged", "failing")], ["success", "warning", "error", "question"]);
});

test("snoozing offers later today, tomorrow and next Monday", () => {
  const [hour, , tomorrow, monday] = snoozeChoices(NOW).map((choice) => new Date(choice.until));
  assert.equal(hour.getTime(), NOW + 3600000);
  assert.equal(tomorrow.getHours(), 9);
  assert.equal(monday.getDay(), 1);
  assert.ok(new Date(snoozeChoices(Date.parse("2026-12-21T10:00:00+01:00"))[3].until) > Date.parse("2026-12-22"), "on a Monday, the next one");
});

test("a project keeps its letter and color", () => {
  assert.deepEqual(monogram("agenda"), monogram("agenda"));
  assert.equal(monogram(".dotfiles").letter, "D");
});

test("work between two messages folds into one row that says what was done", () => {
  const rows = timelineRows([item("u", "user"), item("k", "thinking", { streaming: false }), tool("a", "Bash"), tool("b", "Bash", "failed"), item("m", "assistant"), tool("c", "Read", "running")]);
  assert.deepEqual(rows.map((row) => row.key), ["u", "work-k", "m", "work-c"]);
  assert.deepEqual([rows[1].live, rows[1].failed, rows[3].live], [false, 1, true]);
  assert.equal(workSummary(rows[1].items), "2 commandes");
  assert.equal(workSummary([tool("a", "Edit"), tool("b", "mcp__x__y"), tool("c", "Read")]), "1 modification, 1 lecture, 1 autre outil");
  assert.equal(workSummary([item("k", "thinking")]), "Réflexion");
});

test("a row is drawn again only when one of its items changed", () => {
  const items = [tool("a", "Bash"), tool("b", "Read")];
  const [before] = timelineRows(items);
  assert.ok(sameRow(before, timelineRows([...items])[0]));
  assert.ok(!sameRow(before, timelineRows([items[0], { ...items[1] }])[0]));
  assert.ok(!sameRow(before, timelineRows([...items, tool("c", "Read")])[0]));
});

test("the reader follows the end unless scrolled away from it", () => {
  assert.ok(isAtEnd({ offset: 0, viewport: 0, content: 0 }));
  assert.ok(isAtEnd({ offset: 960, viewport: 600, content: 1600 }));
  assert.ok(!isAtEnd({ offset: 500, viewport: 600, content: 1600 }));
});

test("the column moves just enough for the details card", () => {
  assert.equal(insetForCard(1800, 776, 304), 0);
  assert.equal(insetForCard(1300, 776, 304), 84);
  assert.equal(insetForCard(1000, 776, 304), 304);
});

test("a live thought shows its last line without marks", () => {
  assert.equal(thoughtLine("**Vérifier l'export**\n\n- lire `ical.ts`\n"), "lire ical.ts");
});

test("@ and / open only where they mean something", () => {
  assert.deepEqual(triggerAt("/rev", 4), { kind: "command", query: "rev", start: 0, end: 4 });
  assert.equal(triggerAt("voir /rev", 9), null);
  assert.deepEqual(triggerAt("voir @src/a", 11), { kind: "file", query: "src/a", start: 5, end: 11 });
  assert.equal(triggerAt("moi@exemple.com", 15), null);
  assert.equal(triggerAt("voir @src/a ici", 15), null);
});

test("a picked suggestion replaces what was typed and leaves the cursor after a space", () => {
  assert.deepEqual(replaceTrigger("voir @ic et", { start: 5, end: 8 }, "@src/ical.ts"), { text: "voir @src/ical.ts et", cursor: 18 });
  assert.deepEqual(replaceTrigger("/re", { start: 0, end: 3 }, "/review"), { text: "/review ", cursor: 8 });
});

test("commands: names that start with the query first, then names and descriptions that hold it", () => {
  const command = (name, description = "") => ({ name, description, argumentHint: "" });
  assert.deepEqual(matchingCommands([command("code-review"), command("init", "Préparer la review"), command("review"), command("compact")], "review").map((one) => one.name), ["review", "code-review", "init"]);
});

test("Enter's own line break never reaches the message, wherever the cursor was", () => {
  assert.equal(withoutSubmitBreak("bonjour", "bonjour\n"), "bonjour");
  assert.equal(withoutSubmitBreak("bonjour", "bon\njour"), "bonjour");
  assert.equal(withoutSubmitBreak("a\nb", "a\n\nb"), "a\nb");
  assert.equal(withoutSubmitBreak("bonjou", "bonjour"), "bonjour");
  assert.equal(withoutSubmitBreak("", "collé d'un coup"), "collé d'un coup");
});

test("the main button sends, queues or stops", () => {
  const action = (running, hasContent, elsewhere = false) => sendAction({ running, elsewhere, hasContent });
  assert.deepEqual([action(false, false), action(false, true), action(true, false), action(true, true), action(false, true, true)], ["none", "send", "stop", "queue", "blocked"]);
});

test("a question waits for every answer; a written one wins over the options", () => {
  const questions = [{ question: "Format ?" }, { question: "Périodes ?" }];
  assert.equal(questionAnswers(questions, { 0: ["CSV"] }, {}), null);
  assert.deepEqual(questionAnswers(questions, { 0: ["CSV"], 1: ["Mois", "Trimestre"] }, { 0: " XML " }), { "Format ?": "XML", "Périodes ?": "Mois, Trimestre" });
});

test("a file is attached once", () => {
  assert.deepEqual(addAttachments(["/a"], ["/a", "/b"]), ["/a", "/b"]);
});

test("saved block order wins, new blocks keep their neighbor, unknown ones are ignored", () => {
  const order = blockOrder(["context", "gone", "environment"]);
  assert.equal(order[0], "context");
  assert.equal(order.length, DETAILS_BLOCKS.length);
  assert.equal(order[order.indexOf("environment") + 1], "workspace");
});

test("neighbors of a group share a section, and a block without content takes no room", () => {
  const sections = detailSections({ visible: { scripts: false }, order: [] }, (id) => id !== "changes");
  assert.deepEqual(sections[0], { group: "workspace", blocks: ["environment", "workspace", "openIn"] });
  assert.deepEqual(sections[1], { group: "versionControl", blocks: ["branch", "repositories"] });
});

test("a block moves past the next one shown, over hidden ones, and stops at the ends", () => {
  const details = { visible: {}, order: [] };
  const moved = movedBlock(details, "changes", 1);
  assert.ok(moved.indexOf("changes") > moved.indexOf("repositories"), "git actions are hidden: the next shown is repositories");
  assert.equal(movedBlock(details, "environment", -1), null);
});

test("context parts go from the largest, free room last", () => {
  const { details } = fakeWorld(NOW);
  const parts = contextParts(details.get("t-work").context);
  assert.deepEqual([parts[0].name, parts.at(-1).name, Math.round(parts[0].percent)], ["Messages", "Libre", 26]);
});

test("the git row offers the next step only", () => {
  const status = { branch: "b", upstream: "origin/b", ahead: 0, behind: 0, files: [] };
  assert.equal(nextGitAction({ ...status, files: [{}] }, null).id, "commit");
  assert.equal(nextGitAction({ ...status, ahead: 2 }, null).label, "Pousser 2 commits");
  assert.equal(nextGitAction({ ...status, upstream: null }, null).label, "Publier la branche");
  assert.equal(nextGitAction(status, null).id, "pullRequest");
  assert.equal(nextGitAction(status, {}), null);
});

test("diff lines carry the number they have in their file", () => {
  const lines = diffLines({ hunks: [{ header: "@@ -10,2 +20,2 @@", lines: [{ sign: " ", text: "a" }, { sign: "-", text: "b" }, { sign: "+", text: "c" }] }] });
  assert.deepEqual(lines.map((line) => line.number ?? null), [null, 20, 11, 21]);
});

test("code fences leave the text, even one still being written", () => {
  const blocks = markdownBlocks("Avant\n```ts\nconst a = 1;\n```\nAprès\n~~~\nnon fermé");
  assert.deepEqual(blocks.map((block) => block.kind), ["text", "code", "text", "code"]);
  assert.deepEqual([blocks[1].language, blocks[1].code, blocks[3].closed], ["ts", "const a = 1;", false]);
  assert.equal(markdownBlocks("````md\n```\n````")[0].code, "```");
});

test("numbers read as French people write them", () => {
  assert.deepEqual([duration(850), duration(42000), duration(65000), duration(7500000)], ["0,9 s", "42 s", "1 min 05 s", "2 h 05"]);
  assert.deepEqual([ticking(42000), ticking(187000)], ["42s", "3m 07s"]);
  assert.deepEqual([tokenCount(950), tokenCount(84200), tokenCount(1240000)], ["950", "84,2k", "1,2M"]);
  assert.deepEqual([ago("2026-12-22T12:58:00Z", NOW), ago("2026-12-20T12:58:00Z", NOW)], ["2 min", "2 j"]);
  assert.equal(until("2026-12-22T15:30:00Z", NOW), "2 h 30");
  assert.equal(modelName("claude-opus-5-6", []), "Opus 5.6");
  assert.equal(withAlpha("#ffffff80", 0.5), "#ffffff40");
});

test("a sidebar row is left alone while its thread says the same thing", () => {
  const [thread] = shell.threads;
  assert.ok(sameThreadRow(thread, structuredClone(thread)));
  assert.ok(!sameThreadRow(thread, { ...thread, status: { kind: "idle" } }));
  assert.ok(!sameThreadRow(thread, { ...thread, title: "Autre" }));
});

test("the last project used comes first, after the pinned ones", () => {
  const project = (id, updatedAt, extra) => ({ id, updatedAt, pinned: false, hidden: false, ...extra });
  assert.deepEqual(projectsByUse([project("a", "2026-01-01"), project("b", "2026-02-01"), project("c", "2025-01-01", { pinned: true }), project("d", "2027-01-01", { hidden: true })]).map((one) => one.id), ["c", "b", "a"]);
});

test("a path reads from the thread's folder, else from home", () => {
  assert.deepEqual([shortPath("/h/app/src/a.ts", "/h/app", "/h"), shortPath("/h/b.txt", "/h/app", "/h"), shortPath("npm test", "/h/app", "/h")], ["src/a.ts", "~/b.txt", "npm test"]);
});

test("one folder per project: pinned projects first, who waits first in each, put away threads apart", () => {
  const projects = shell.projects.map((one) => ({ ...one, pinned: one.id === "site" }));
  const groups = sidebarGroups({ ...shell, projects }, { now: NOW, grouping: "project" });
  assert.deepEqual(groups.map(({ title }) => title), ["site-vitrine", "agenda", "facturation", "En veille", "Classés"]);
  assert.equal(groups[1].threads[0].id, "t-plan", "the one that waits");
  assert.deepEqual(folderState(groups[2].threads), { kind: "waiting", count: 2 });
  assert.equal(folderState([]), null);
  const two = sidebarGroups(shell, { now: NOW, chosen: ["site", "facturation"] }).flatMap(({ threads }) => threads);
  assert.ok(two.length > 0 && two.every(({ project }) => project !== "agenda"));
});

test("the conversation shows as much of the work as asked", () => {
  const items = [item("u", "user", { text: "a", attachments: [] }), tool("t1", "Bash"), tool("t2", "Bash", "failed"), item("a", "assistant", { markdown: "b" }), item("e", "turnEnd", { files: [] }), item("n", "notice", { tone: "info" }), item("w", "notice", { tone: "error" }), tool("t3", "Read", "running")];
  const kinds = (tools) => timelineRows(items, { tools }).map((row) => (row.kind === "work" ? `work ${row.items.map(({ id }) => id)}` : row.item.id));
  assert.deepEqual(kinds("all"), ["u", "work t1,t2", "a", "e", "n", "w", "work t3"]);
  assert.deepEqual(kinds("failed"), ["u", "work t2", "a", "e", "n", "w", "work t3"]);
  assert.deepEqual(kinds("none"), ["u", "a", "e", "n", "w"]);
  assert.deepEqual(kinds("zen"), ["u", "a", "w"]);
});

test("the row being read is found from the heights, once they are all known", () => {
  const heights = new Map([["a", 100], ["b", 300], ["c", 50]]);
  assert.equal(rowAtTop(["a", "b", "c"], heights, 0, 8), "a");
  assert.equal(rowAtTop(["a", "b", "c"], heights, 200, 8), "b");
  assert.equal(rowAtTop(["a", "x", "c"], heights, 200, 8), null);
});

test("a plan gets a file name from its title, and models are found by any word, favourites first", () => {
  assert.equal(planPath("Extraire le calcul des créneaux !"), "plans/extraire-le-calcul-des-creneaux.md");
  assert.equal(planPath("…"), "plans/plan.md");
  assert.deepEqual(matchingModels(shell.models, "", ["claude-haiku-5-5"]).map(({ name }) => name), ["Haiku 5.5", "Opus 5.6", "Sonnet 5.6"]);
  assert.deepEqual(matchingModels(shell.models, "equilibre rapide", []).map(({ name }) => name), ["Sonnet 5.6"]);
});
