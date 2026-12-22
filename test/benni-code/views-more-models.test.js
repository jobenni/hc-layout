import { test } from "node:test";
import assert from "node:assert/strict";
import { noteVisit, walkVisits, WALK_MS } from "../../mods/benni-code/client-recent.js";
import { branchForModel, coldFor, continuedLine, insertedPart, matchingSkills, skillBody, triggerAt, withoutKeys } from "../../mods/benni-code/views/composer-model.js";
import { placedProject, rowsBetween, sidebarGroups, terminalsOf, wokenEarly } from "../../mods/benni-code/views/sidebar-model.js";
import { fakeWorld } from "./fake-world.js";

const NOW = Date.parse("2026-12-22T14:00:00+01:00");
const { shell } = fakeWorld(NOW);
const idsOf = (groups) => groups.flatMap(({ threads }) => threads.map(({ id }) => id));

test("walking through the visits goes from the last to the older ones, and the order changes only once it is over", () => {
  let now = NOW;
  for (const id of ["a", "b", "c"]) noteVisit(id, now += 10000);
  const known = ["d", "c", "b", "a"];
  const press = (direction, shown, wait = 200) => { const id = walkVisits(direction, { known, shown, now: now += wait }); noteVisit(id, now); return id; };
  assert.equal(press(1, "c", 5000), "b");
  assert.equal(press(1, "b"), "a", "the second press goes further, not back to c");
  assert.equal(press(1, "a"), "d", "then those never visited, newest first");
  assert.equal(press(-1, "d"), "a");
  assert.equal(press(1, "a", WALK_MS + 1), "c", "a new walk starts from the thread it ended on");
  assert.equal(press(1, "c", WALK_MS + 1), "a", "one press goes back and forth between two threads");
});

test("Shift+Enter goes on with a list, a quote or a fence, and leaves an empty item", () => {
  const next = (line) => continuedLine(`${line}\n`, line.length + 1)?.text ?? null;
  assert.equal(next("- lait"), "- lait\n- ");
  assert.equal(next("  9. neuf"), "  9. neuf\n  10. ");
  assert.equal(next("- [x] fait"), "- [x] fait\n- [ ] ");
  assert.equal(next("> cité"), "> cité\n> ");
  assert.equal(next("```js\n  const a = 1;"), "```js\n  const a = 1;\n  ");
  assert.equal(next("Une phrase"), null);
  assert.deepEqual(continuedLine("- lait\n- \nfin", 10), { text: "- lait\nfin", cursor: 7 });
});

test("a key of a known shape never stays in what was pasted, words around it do", () => {
  const key = `sk-ant-api03-${"a1B2".repeat(10)}`;
  assert.deepEqual(withoutKeys(`ANTHROPIC_API_KEY=${key} pour le test`), { text: "ANTHROPIC_API_KEY=[clé Anthropic retirée] pour le test", found: ["clé Anthropic"] });
  assert.deepEqual(withoutKeys(`ghp_${"x".repeat(36)}`), { text: "[jeton GitHub retiré]", found: ["jeton GitHub"] });
  assert.equal(withoutKeys("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nfin").text, "[clé privée retirée]\nfin");
  assert.deepEqual(withoutKeys("sk-learn est une bibliothèque, task-ant-farm aussi").found, []);
  assert.deepEqual(insertedPart("ab cd", "ab COLLÉ cd"), { start: 3, end: 9 });
  assert.deepEqual(insertedPart("aa", "aaa"), { start: 2, end: 3 });
});

test("$ opens the skills alone, : a skill's text once a letter follows", () => {
  assert.deepEqual(triggerAt("avec $des", 9), { kind: "skill", query: "des", start: 5, end: 9 });
  assert.equal(triggerAt("ça coûte $5", 11), null);
  assert.equal(triggerAt("Voici :", 7), null);
  assert.equal(triggerAt("à 14:30", 7), null);
  assert.equal(triggerAt("Voici :rel", 10).kind, "skillText");
  const commands = [{ name: "compact", description: "" }, { name: "relire", description: "" }, { name: "__interne", description: "" }];
  assert.deepEqual(matchingSkills(commands, "").map(({ name }) => name), ["relire"]);
  assert.equal(skillBody("---\nname: relire\n---\n\nLis tout.\n"), "Lis tout.");
});

test("compacting is offered once the cache has gone and the context is worth it", () => {
  const ago = (ms) => new Date(NOW - ms).toISOString();
  assert.equal(coldFor({ context: { usedTokens: 90000 }, lastAt: ago(3 * 3600000), now: NOW }), 3 * 3600000);
  assert.equal(coldFor({ context: { usedTokens: 90000 }, lastAt: ago(600000), now: NOW }), null);
  assert.equal(coldFor({ context: { usedTokens: 9000 }, lastAt: ago(3 * 3600000), now: NOW }), null);
  assert.equal(branchForModel("Répare l'export iCal, vite et bien fait", "claude-opus-5-6"), "repare-l-export-ical-vite-et-opus-5-6");
});

test("a side chat stays out of the list until it waits for the person or is searched", () => {
  assert.ok(!idsOf(sidebarGroups(shell, { now: NOW, sideChats: ["t-side"] })).includes("t-side"));
  assert.ok(idsOf(sidebarGroups(shell, { now: NOW, sideChats: ["t-side"], query: "fuseau" })).includes("t-side"));
  assert.ok(idsOf(sidebarGroups(shell, { now: NOW, sideChats: ["t-question"] })).includes("t-question"));
});

test("the list keeps to the accounts chosen, and the folders to the order they were put in", () => {
  const projects = shell.projects.map((project) => (project.id === "site" ? { ...project, configDir: "/autre" } : project));
  assert.deepEqual([...new Set(sidebarGroups({ ...shell, projects }, { now: NOW, accounts: ["/autre"] }).flatMap(({ threads }) => threads.map(({ project }) => project)))], ["site"]);
  const folders = (projectOrder) => sidebarGroups(shell, { now: NOW, grouping: "project", projectOrder }).flatMap(({ project }) => project ?? []);
  const order = placedProject(folders([]), "site", folders([])[0], "above");
  assert.equal(order[0], "site");
  assert.deepEqual(folders(order), order);
});

test("a thread woken before its hour is told apart from one the person woke", () => {
  const before = new Map([["a", { snoozedUntil: new Date(NOW + 3600000).toISOString() }], ["b", { snoozedUntil: new Date(NOW + 3600000).toISOString() }]]);
  const after = [{ id: "a", snoozedUntil: null, unread: false, status: { kind: "waiting", for: "approval" } }, { id: "b", snoozedUntil: null, unread: false, status: { kind: "idle" } }];
  assert.deepEqual(wokenEarly(before, after, NOW), ["a"]);
});

test("a sweep takes every row between its two ends, and only a worktree owns its terminals", () => {
  assert.deepEqual(rowsBetween(["a", "b", "c", "d"], "c", "a"), ["a", "b", "c"]);
  assert.deepEqual(rowsBetween(["a", "b"], "z", "a"), []);
  const terminals = [{ address: "t1", cwd: "/w/x", state: "live" }, { address: "t2", cwd: "/w/x/src", state: "live" }, { address: "t3", cwd: "/w/xy", state: "live" }, { address: "t4", cwd: "/w/x", state: "exited" }, { address: "mac-mini/t5", cwd: "/w/x", state: "live" }];
  assert.equal(terminalsOf({ worktree: true, folder: "/w/x" }, terminals), 2);
  assert.equal(terminalsOf({ worktree: false, folder: "/w/x" }, terminals), 0);
});
