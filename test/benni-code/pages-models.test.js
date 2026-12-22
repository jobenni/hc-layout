import { test } from "node:test";
import assert from "node:assert/strict";
import { familyOf, groupedByFamily, calendarWeeks, activityLevels, usageColumns, distinctLogins, kindParts, limitState, maskedEmail, money, niceScale, percentText, readingPercent, seriesOf, tokensText, withNewModels, dayBeside, parsedPrice } from "../../mods/benni-code/views/usage-model.js";
import { dailyOfCron, draftProblem, momentLabel, parsedTime, runLabel, timingFields, timingLabel, timingOfFields } from "../../mods/benni-code/views/schedule-model.js";
import { canResume, elapsed, filteredRuns, phaseSummary, resultText, resumePrompt, runFacts, waitingRuns, workflowNames } from "../../mods/benni-code/views/workflows-model.js";
import { commandParts, emptyValues, inOrder, namedValues, serverOfForm } from "../../mods/benni-code/views/settings-tools-model.js";
import { SEARCHABLE, actionLabel, changedKeys, changedSettings, chordOf, githubAccounts, installState, isNewer, keyConflicts, keyGroups, keySigns, matchingArchives, searchSettings, sectionOf, themePair, threadsAtWork } from "../../mods/benni-code/views/settings-model.js";

const totals = (totalTokens, costUsd) => ({ totalTokens, costUsd, messages: totalTokens > 0 ? 1 : 0 });
const summary = {
  models: [{ model: "a", ...totals(100, 1) }, { model: "b", ...totals(50, 9) }, { model: "x", ...totals(5, null) }],
  days: [
    { day: "2026-12-21", ...totals(0, null), models: [] },
    { day: "2026-12-22", ...totals(155, 10), models: [{ model: "a", ...totals(100, 1) }, { model: "b", ...totals(50, 9) }, { model: "x", ...totals(5, null) }] },
  ],
};

test("a model keeps its color when others come or the ranking changes", () => {
  assert.deepEqual(withNewModels(["b"], ["a", "b", "c"]), ["b", "a", "c"]);
  assert.equal(withNewModels(["1", "2", "3", "4", "5", "6", "7", "8"], ["9"]).length, 8);
  assert.deepEqual(seriesOf(summary, "tokens", ["b", "a"]), [{ id: "b", slot: 0 }, { id: "a", slot: 1 }, { id: "autres", slot: null }]);
});

test("a day's column adds up to its total, and a model without a price is not drawn as free", () => {
  const tokens = usageColumns(summary, "tokens", seriesOf(summary, "tokens", ["b", "a"]))[1];
  assert.deepEqual(tokens.parts.map(({ id, value }) => [id, value]), [["b", 50], ["a", 100], ["autres", 5]]);
  assert.equal(tokens.total, 155);
  const cost = usageColumns(summary, "cost", seriesOf(summary, "cost", ["b", "a"]))[1];
  assert.deepEqual(cost.parts.map(({ id }) => id), ["b", "a"]);
  const unpriced = { models: [{ model: "x", ...totals(5, null) }], days: [{ day: "2026-12-22", ...totals(5, null), models: [{ model: "x", ...totals(5, null) }] }] };
  assert.equal(usageColumns(unpriced, "cost", seriesOf(unpriced, "cost", ["x"]))[0].known, false);
});

test("the chart's ticks are round and cover the highest day", () => {
  assert.deepEqual(niceScale(893).ticks, [0, 250, 500, 750, 1000]);
  assert.equal(niceScale(1000).max, 1000);
  assert.deepEqual(niceScale(0), { max: 1, ticks: [0] });
});

test("figures read in French", () => {
  assert.equal(money(6377.2), "6\u202f377 $");
  assert.equal(money(2.824), "2,82 $");
  assert.equal(tokensText(16_951_000_000), "16,95 Md");
  assert.equal(percentText(0.0004), "< 0,1 %");
  assert.equal(percentText(0.081), "8,1 %");
  assert.equal(maskedEmail("jane@exemple.co.uk"), "j•••@•••.uk");
});

test("kinds without use are left out", () => {
  assert.deepEqual(kindParts({ tokens: { input: 1, cacheRead: 5, cacheWrite: 0, output: 2 } }, "tokens").map(({ id }) => id), ["cacheRead", "input", "output"]);
});

test("the calendar begins on a Monday and grades days by quarter", () => {
  const days = Array.from({ length: 10 }, (_, index) => ({ day: `2026-12-${String(index + 2).padStart(2, "0")}`, totalTokens: index * 10 }));
  const weeks = calendarWeeks(days);
  assert.equal(weeks[0].indexOf(weeks[0].find(Boolean)), 2, "2 December 2026 is a Wednesday");
  assert.ok(weeks.every((week) => week.length === 7));
  const levels = activityLevels(days);
  assert.equal(levels[0], 0);
  assert.equal(levels.at(-1), 4);
  assert.deepEqual([...levels].sort(), levels);
});

const HOUR = 3600 * 1000;
test("a limit's pace compares the use with the time gone by, and a reset already passed voids it", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const limit = (usedPercent, hoursLeft) => ({ id: "five_hour", usedPercent, resetsAt: new Date(now + hoursLeft * HOUR).toISOString() });
  assert.deepEqual(limitState(limit(80, 2.5), now), { over: false, elapsed: 50, pace: "fast" });
  assert.equal(limitState(limit(20, 2.5), now).pace, "slow");
  assert.equal(limitState(limit(52, 2.5), now).pace, "even");
  assert.equal(limitState(limit(80, -1), now).over, true);
  assert.equal(limitState({ id: "autre", usedPercent: 3, resetsAt: new Date(now + HOUR).toISOString() }, now).pace, null);
});

test("two folders of one login make one card, with the latest reading", () => {
  const account = (name, email, readAt, windows = [1]) => ({ configDir: name, name, email, readAt, windows });
  const logins = distinctLogins([account("vide", null, null, []), account("a", "x@y.fr", "2026-12-22T10:00:00Z"), account("b", "x@y.fr", "2026-12-22T11:00:00Z")]);
  assert.deepEqual(logins.map(({ name, readAt }) => [name, readAt]), [["a, b", "2026-12-22T11:00:00Z"], ["vide", null]]);
});

test("a reading says how far it is, or nothing once done", () => {
  assert.equal(readingPercent(null), null);
  assert.equal(readingPercent({ readBytes: 999, totalBytes: 1000 }), 99);
  assert.equal(readingPercent({ readBytes: 0, totalBytes: 0 }), 0);
});

test("a daily cron opens as an hour and days, and is written back the same", () => {
  assert.deepEqual(dailyOfCron("30 9 * * 1-5"), { time: "09:30", days: [1, 2, 3, 4, 5] });
  assert.deepEqual(dailyOfCron("0 8 * * 7").days, [0]);
  for (const cron of ["*/5 9 * * *", "0 8 1 * *", "0 8 * * 1/2"]) assert.equal(dailyOfCron(cron), null, cron);
  for (const expression of ["30 9 * * 1,2,3,4,5", "0 20 * * *", "5 7 * * 0,6"]) {
    assert.deepEqual(timingOfFields(timingFields({ kind: "cron", expressions: [expression] })).timing, { kind: "cron", expressions: [expression] });
  }
  const several = { kind: "cron", expressions: ["0 8 1 * *", "0 8 15 * *"] };
  assert.equal(timingFields(several).mode, "cron");
  assert.deepEqual(timingOfFields(timingFields(several)).timing, several);
});

test("an interval keeps its largest whole unit", () => {
  assert.deepEqual([90, 120, 2880].map((everyMinutes) => { const { every, unit } = timingFields({ kind: "interval", everyMinutes }); return [every, unit]; }), [["90", 1], ["2", 60], ["2", 1440]]);
  assert.deepEqual(timingOfFields(timingFields({ kind: "interval", everyMinutes: 120 })).timing, { kind: "interval", everyMinutes: 120 });
});

test("a timing that cannot run says what to put right", () => {
  const fields = timingFields(null);
  assert.match(timingOfFields({ ...fields, time: "25:00" }).problem, /heure/);
  assert.match(timingOfFields({ ...fields, days: [] }).problem, /jour/);
  assert.match(timingOfFields({ ...fields, mode: "interval", every: "1,5" }).problem, /entier/);
  assert.match(timingOfFields({ ...fields, mode: "cron", crons: " \n" }).problem, /cron/);
  assert.deepEqual(["9h30", "9:05", " 18h ", "7"].map(parsedTime), [{ hour: 9, minute: 30 }, { hour: 9, minute: 5 }, { hour: 18, minute: 0 }, { hour: 7, minute: 0 }]);
});

test("timings and moments read as people say them", () => {
  const cron = (...expressions) => timingLabel({ kind: "cron", expressions });
  assert.deepEqual([cron("0 9 * * *"), cron("30 8 * * 1-5"), cron("0 10 * * 0,6"), cron("0 7 * * 1"), cron("0 7 * * 1,3"), cron("0 8 1 * *")],
    ["Tous les jours à 09:00", "En semaine à 08:30", "Le week-end à 10:00", "Chaque lundi à 07:00", "Lun., mer. à 07:00", "Cron 0 8 1 * *"]);
  assert.deepEqual([30, 60, 120, 1440].map((everyMinutes) => timingLabel({ kind: "interval", everyMinutes })), ["Toutes les 30 minutes", "Toutes les heures", "Toutes les 2 heures", "Tous les jours"]);
  const now = new Date(2026, 11, 22, 12).getTime();
  assert.deepEqual([22, 23, 21, 28].map((day) => momentLabel(new Date(2026, 11, day, 9, 5).toISOString(), now)), ["Aujourd'hui à 09:05", "Demain à 09:05", "Hier à 09:05", "Lun. 28 déc. à 09:05"]);
});

test("a late run says what it stood for", () => {
  assert.equal(runLabel({ trigger: "schedule", skipped: 3, state: { kind: "started", thread: "t" } }), "Thread lancé · 3 passages manqués");
  assert.equal(runLabel({ trigger: "hand", skipped: 0, state: { kind: "failed", error: "x" } }), "Échec · à la main");
});

test("a draft names the first thing it lacks", () => {
  const draft = { title: "Tri", prompt: "Trie", project: "p", workspace: { in: "checkout" } };
  assert.equal(draftProblem(draft), null);
  assert.match(draftProblem({ ...draft, title: " " }), /nom/);
  assert.match(draftProblem({ ...draft, project: null }), /projet/);
  assert.match(draftProblem({ ...draft, workspace: { in: "folder", folder: "relatif" } }), /chemin/);
  assert.match(draftProblem({ ...draft, prompt: "" }), /message/);
});

const agent = (state, startedAt, durationMs) => ({ state, startedAt, durationMs });
test("a phase tells its state and the time from its first agent to its last", () => {
  const now = Date.parse("2026-12-22T10:10:00Z");
  const done = phaseSummary({ agents: [agent("done", "2026-12-22T10:00:00Z", 60000), agent("done", "2026-12-22T10:00:30Z", 60000)] }, now);
  assert.deepEqual([done.state, done.took], ["done", 90000]);
  const running = phaseSummary({ agents: [agent("done", "2026-12-22T10:00:00Z", 60000), agent("running", "2026-12-22T10:05:00Z", null), agent("queued", null, null)] }, now);
  assert.deepEqual([running.state, running.running, running.took], ["running", 1, 600000]);
  assert.equal(phaseSummary({ agents: [] }, now).state, "queued");
});

test("a run's facts leave out what is not known yet", () => {
  const now = Date.parse("2026-12-22T10:01:05Z");
  const run = { status: "running", startedAt: "2026-12-22T10:00:00Z", durationMs: null, tokens: null, toolCalls: null, agents: { total: 8, done: 6, failed: 1 } };
  assert.equal(runFacts(run, now), "6/8 agents · 1 échec · 1 min 05 s");
  assert.equal(elapsed({ ...run, status: "interrupted" }, now), null);
  assert.deepEqual([filteredRuns([run], "running").length, filteredRuns([run], "ended").length], [1, 0]);
  assert.deepEqual([resultText(null), resultText("déjà du texte"), resultText({ a: 1 })], ["", "déjà du texte", '{\n  "a": 1\n}']);
});

test("the search finds a setting by its name, its words or its section, accents aside", () => {
  assert.equal(searchSettings("modele")[0].id, "default-model");
  assert.ok(searchSettings("NUIT").some(({ id }) => id === "appearance"));
  assert.deepEqual(searchSettings("xyz"), []);
  assert.deepEqual(searchSettings("  "), []);
  assert.ok(SEARCHABLE.every(({ section }) => sectionOf(section) !== null));
  assert.equal(new Set(SEARCHABLE.map(({ id }) => id)).size, SEARCHABLE.length);
});

test("changing one Herdr setting keeps the others, and a broken file is refused", () => {
  assert.deepEqual(JSON.parse(changedSettings('{"zoom":1.1,"appearance":"dark"}', { appearance: null, ui_font: "Geist" })), { zoom: 1.1, ui_font: "Geist" });
  assert.deepEqual(JSON.parse(changedSettings(null, { zoom: 1 })), { zoom: 1 });
  assert.throws(() => changedSettings("{zoom", { zoom: 1 }), /JSON/);
  assert.deepEqual([themePair("jarvis"), themePair(undefined)], [{ light: "jarvis", dark: "jarvis" }, { light: null, dark: null }]);
});

test("shortcuts show their signs and what they do, two keys for one action on one line", () => {
  assert.deepEqual(["cmd-shift-p", "cmd--", "ctrl-tab", "f2"].map(keySigns), ["⌘⇧P", "⌘-", "⌃⇥", "F2"]);
  assert.deepEqual(["tab.select:3", "layout.toggle:sidebar", "autre.chose:x"].map(actionLabel), ["Aller à l'onglet 3", "Afficher ou masquer la barre latérale", "autre.chose:x"]);
  const bindings = [{ section: "global", keys: "cmd-/", action: "app.help" }, { section: "global", keys: "cmd-shift-/", action: "app.help" }, { section: "terminal", keys: "cmd-c", action: "terminal.copy" }];
  const groups = keyGroups(bindings);
  assert.deepEqual(groups.map(({ title, rows }) => [title, rows.length]), [["Partout", 1], ["Dans un terminal", 1]]);
  assert.equal(groups[0].rows[0].keys.length, 2);
  assert.deepEqual(keyGroups(bindings, "copier").map(({ id }) => id), ["terminal"]);
});

test("archives are searched by title, project and branch, the latest first", () => {
  const thread = (id, title, project, branch, archivedAt) => ({ id, title, project, branch, archivedAt });
  const threads = [thread("1", "Écrans", "p", "main", "2026-12-01"), thread("2", "Factures", "p", null, "2026-12-02")];
  const projects = [{ id: "p", name: "Agenda" }];
  assert.deepEqual(matchingArchives(threads, projects, "agenda").map(({ thread }) => thread.id), ["2", "1"]);
  assert.deepEqual(matchingArchives(threads, projects, "ecrans main").map(({ thread }) => thread.id), ["1"]);
});

test("a thread another program drives is not at work for the engine", () => {
  assert.equal(threadsAtWork(["idle", "working", "waiting", "elsewhere"].map((kind) => ({ status: { kind } }))).length, 2);
});

test("a single date is written, read back, and refused once past", () => {
  const now = new Date(2026, 11, 22, 15, 0).getTime();
  const at = new Date(2026, 11, 24, 9, 30).toISOString();
  const fields = timingFields({ kind: "once", at });
  assert.equal(fields.once, "24/12/2026 09:30");
  assert.deepEqual(timingOfFields(fields, now).timing, { kind: "once", at });
  assert.match(timingOfFields({ ...fields, once: "24/12/2020 09:30" }, now).problem, /passée/);
  assert.equal(timingLabel({ kind: "once", at }), "Une fois, le 24/12/2026 09:30");
});

test("a task into a thread needs one, a gate needs a time, and a run it stopped says why", () => {
  const draft = { title: "a", prompt: "b", project: "p", workspace: { in: "checkout" } };
  assert.match(draftProblem({ ...draft, target: { in: "thread", thread: null } }), /thread/);
  assert.match(draftProblem({ ...draft, gate: { command: "true", timeoutSeconds: 0 } }), /secondes/);
  assert.equal(draftProblem({ ...draft, target: { in: "new" }, gate: null }), null);
  assert.equal(runLabel({ state: { kind: "skipped", exitCode: 1 }, trigger: "schedule", skipped: 0 }), "Passé son tour · la commande préalable a répondu 1");
});

test("a day of usage is drawn by hour, the days around it are found, and a price is read as people write it", () => {
  const slice = { models: [{ model: "a", totalTokens: 5, costUsd: 1 }], totalTokens: 5, costUsd: 1, messages: 1 };
  const summary = { since: "2026-12-22", models: [{ model: "a", totalTokens: 5, costUsd: 1 }], days: [], hours: [{ at: new Date(2026, 11, 22, 9).toISOString(), ...slice }] };
  const [column] = usageColumns(summary, "tokens", seriesOf(summary, "tokens", ["a"]));
  assert.deepEqual([column.label, column.total], ["9 h", 5]);
  assert.deepEqual([dayBeside("2026-12-31", 1), dayBeside("2026-03-01", -1)], ["2027-01-01", "2026-02-28"]);
  assert.deepEqual(["0,25", "5", "", "x", "-1"].map(parsedPrice), [0.25, 5, null, null, null]);
});

test("runs are kept by workflow and by how they ended, and those held up by a question are named", () => {
  const runs = [{ id: "1", thread: "a", name: "revue", status: "running" }, { id: "2", thread: "a", name: "revue", status: "failed" }, { id: "3", thread: "b", name: "audit", status: "completed" }];
  assert.deepEqual(filteredRuns(runs, "all", "revue").map(({ id }) => id), ["1", "2"]);
  assert.deepEqual(filteredRuns(runs, "wrong").map(({ id }) => id), ["2"]);
  assert.deepEqual(workflowNames(runs), [{ name: "audit", count: 1 }, { name: "revue", count: 2 }]);
  const threads = [{ id: "a", title: "Un", status: { kind: "waiting", for: "answer" } }, { id: "b", title: "Deux", status: { kind: "waiting", for: "plan" } }];
  assert.deepEqual(waitingRuns(runs, threads), [{ thread: "a", title: "Un", text: "pose une question" }], "a finished workflow waits for nobody");
  assert.deepEqual(runs.map(canResume), [false, true, false]);
  assert.ok(resumePrompt(runs[1]).includes('resumeFromRunId "2"'));
});

test("a model's versions are counted together without losing what has no price", () => {
  const tokens = (input) => ({ input, cacheRead: 0, cacheWrite: 0, output: 1, thinking: 0 });
  const model = (name, input, costUsd) => ({ model: name, tokens: tokens(input), totalTokens: input + 1, messages: 1, threads: 1, costUsd, costByKind: { input: costUsd ?? 0, cacheRead: 0, cacheWrite: 0, output: 0 }, cacheSavingsUsd: 0, unpricedMessages: 0, unpricedTokens: 0 });
  assert.deepEqual(["claude-opus-5-6", "claude-3-5-sonnet-20241022", "gpt-x"].map(familyOf), ["Opus", "Sonnet", "gpt-x"]);
  const slice = { day: "2026-12-22", models: [{ model: "claude-opus-5-6", totalTokens: 3, costUsd: null }, { model: "claude-opus-5-5", totalTokens: 4, costUsd: 2 }] };
  const { models, days, hours } = groupedByFamily({ models: [model("claude-opus-5-6", 10, 1), model("claude-haiku-5-5", 30, null), model("claude-opus-5-5", 5, null)], days: [slice], hours: null });
  assert.deepEqual(models.map(({ model, totalTokens, costUsd, messages, threads }) => [model, totalTokens, costUsd, messages, threads]), [["Haiku", 31, null, 1, null], ["Opus", 17, 1, 2, null]]);
  assert.equal(models[1].tokens.input, 15);
  assert.deepEqual(days[0].models, [{ model: "Opus", totalTokens: 7, costUsd: 2 }]);
  assert.equal(hours, null);
});

test("a shortcut is written in one order, and keys.json changes only where it was asked", () => {
  assert.deepEqual(["Shift-CMD-k", "cmd--", "f2", "cmd-enter", "cmd", "cmd-cmd-k", "hyper-k", "cmd-kk k", ""].map(chordOf), ["shift-cmd-k", "cmd--", "f2", "cmd-enter", null, null, null, null, null]);
  const text = JSON.stringify({ global: { "cmd-a": "x", "cmd-b": { command: "layout.resize", args: { px: 2 } } }, "layout:l": { "shift-cmd-k": "y" } });
  assert.deepEqual(JSON.parse(changedKeys(text, { section: "global", from: "cmd-b", to: "cmd-a" })).global, { "cmd-a": { command: "layout.resize", args: { px: 2 } } });
  assert.deepEqual(JSON.parse(changedKeys(text, { section: "layout:l", from: "cmd-shift-k", to: null }))["layout:l"], {});
  assert.throws(() => changedKeys("{", { section: "global", from: "a", to: "b" }), /JSON valide/);
  const bindings = [{ section: "global", keys: "cmd-shift-k", action: "a" }, { section: "layout:m", keys: "shift-cmd-k", action: "b" }];
  assert.deepEqual(keyConflicts(bindings, "layout:l", "shift-cmd-k").map(({ action, isSame }) => [action, isSame]), [["a", false]], "two layouts never show together");
});

test("what programs answer is read without their secrets", () => {
  const said = "github.com\n  ✓ Logged in to github.com account lea (keyring)\n  - Active account: true\n  - Token: gho_secret\n\n  X Failed to log in to github.com account sam (default)\n  - Active account: false\n";
  assert.deepEqual(githubAccounts(said), [{ name: "lea", host: "github.com", isValid: true, isActive: true }, { name: "sam", host: "github.com", isValid: false, isActive: false }]);
  assert.deepEqual([isNewer("2.1.354 (Claude Code)", "2.1.355"), isNewer("2.2.0", "2.1.355"), isNewer("2.1.355", "2.1.355")], [true, false, false]);
  assert.deepEqual(installState("install-start 100\n\u001b[31mraté\u001b[0m\ninstall-exit 1\n", 101000), { isRunning: false, code: 1, lastLines: "raté" });
  assert.deepEqual([installState("install-start 100\n", 101000).isRunning, installState("install-start 100\n", 9e6).isRunning], [true, false]);
});

test("the form of an MCP server becomes what the engine takes, or says what is wrong", () => {
  assert.deepEqual([commandParts(`npx -y "un deux" ''`), commandParts('a "b'), commandParts("")], [["npx", "-y", "un deux", ""], null, []]);
  assert.deepEqual([namedValues("A=1=2\n\nX-Cle: v"), namedValues("rien")], [{ A: "1=2", "X-Cle": "v" }, null]);
  const form = { name: "linear", transport: "stdio", target: "npx -y serveur", values: "CLE=x", scope: "local" };
  assert.deepEqual(serverOfForm(form), { name: "linear", scope: "local", server: { transport: "stdio", command: "npx", args: ["-y", "serveur"], env: { CLE: "x" } } });
  assert.deepEqual(serverOfForm({ ...form, transport: "http", target: "https://exemple.fr/mcp", values: "" }).server, { transport: "http", url: "https://exemple.fr/mcp" });
  for (const wrong of [{ name: "a b" }, { target: "" }, { target: 'a "' }, { values: "x" }, { transport: "http", target: "exemple.fr" }]) assert.equal(typeof serverOfForm({ ...form, ...wrong }).problem, "string", JSON.stringify(wrong));
  const changed = { transport: "stdio", env: ["CLE", "AUTRE"], headers: [] };
  assert.equal(emptyValues(changed), "CLE=\nAUTRE=", "the names, never a value");
  assert.deepEqual(serverOfForm({ ...form, values: "CLE=\nAUTRE=neuf\nVIDE=", kept: changed.env }).server.env, { CLE: null, AUTRE: "neuf", VIDE: "" }, "null keeps the value the engine has");
  assert.deepEqual(inOrder([{ name: "a", state: "connected" }, { name: "b", state: "failed" }, { name: "c", state: "needs-sign-in" }]).map(({ name }) => name), ["c", "b", "a"]);
});
