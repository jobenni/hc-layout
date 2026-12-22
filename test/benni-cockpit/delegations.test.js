import { test } from "node:test";
import assert from "node:assert/strict";
import {
  admit, startable, start, finish, cancel, requestOfFile, isSafeId, truncateOutput, prune, resultMessage, delegationRunArgs, outputOfRead, attach, markNotified,
  unmarkNotified, resultDelivery, delegationsFileOf, terminalsRunningDelegationsOn,
} from "../../mods/benni-cockpit/delegations.js";

const T0 = Date.parse("2026-12-10T14:00:00Z");
const MINUTE = 60000;

const request = (id, fields = {}) => ({
  id,
  from: { session: "c3debd8a-59fb-459c-a2a4-e3e2390948cc", terminal: "t7" },
  machine: "wsl",
  repo: "/Users/johan/Code/hc-layout",
  branch: "feat/refonte-parseur",
  upstream: { remote: "origin", branch: "feat/refonte-parseur" },
  folder: "/Users/johan/.herdr/worktrees/hc-layout/feat-refonte-parseur",
  prefix: "",
  command: "npm test",
  createdAt: new Date(T0).toISOString(),
  ...fields,
});

const admitAll = (ids, at = T0) => ids.reduce((file, id, index) => admit(file, request(id), at + index * 1000).file, null);
const statusOf = (file, id) => file.delegations.find((delegation) => delegation.id === id)?.status;

test("a third delegation stays queued while two run", () => {
  let file = admitAll(["d1", "d2", "d3"]);
  for (const delegation of startable(file.delegations, { isReady: () => true })) file = start(file, delegation.id, T0 + MINUTE);
  assert.deepEqual(file.delegations.map((delegation) => [delegation.id, delegation.status]), [["d1", "running"], ["d2", "running"], ["d3", "queued"]]);
  assert.deepEqual(startable(file.delegations, { isReady: () => true }), []);
  file = finish(file, "d1", { exitCode: 0, output: "ok\n" }, T0 + 2 * MINUTE);
  assert.deepEqual(startable(file.delegations, { isReady: () => true }).map((delegation) => delegation.id), ["d3"]);
});

test("a request sent from the terminal a delegation runs in is refused, never queued, and the refusal is kept for deleg status", () => {
  // A delegation running on wsl, recorded under its app address, and a request deleg wrote there with the bare HC_TERMINAL_ID.
  const running = attach(start(admitAll(["d0"]), "d0", T0), "d0", "wsl/t9");
  const delegationTerminals = terminalsRunningDelegationsOn(running.delegations, "wsl");
  const fromItsTerminal = admit(running, request("d1", { from: { session: null, terminal: "t9" } }), T0, { delegationTerminals });
  assert.equal(fromItsTerminal.refused, "Une délégation ne peut pas en demander une autre.");
  assert.equal(statusOf(fromItsTerminal.file, "d1"), "refused");
  assert.deepEqual(startable(fromItsTerminal.file.delegations, { isReady: () => true }).map((delegation) => delegation.id), []);
  const sameIdHere = admit(running, request("d2", { from: { session: null, terminal: "t9" } }), T0, { delegationTerminals: terminalsRunningDelegationsOn(running.delegations, null) });
  assert.equal(statusOf(sameIdHere.file, "d2"), "queued", "t9 on this computer is another terminal");
});

test("only running delegations' terminals count, as the bare ids of the machine asked about", () => {
  let file = admitAll(["a", "b", "c"]);
  file = attach(start(file, "a", T0), "a", "wsl/t9");
  file = attach(start(file, "b", T0), "b", "t3");
  file = finish(attach(start(file, "c", T0), "c", "wsl/t4"), "c", { exitCode: 0 }, T0 + MINUTE);
  assert.deepEqual([...terminalsRunningDelegationsOn(file.delegations, "wsl")], ["t9"]);
  assert.deepEqual([...terminalsRunningDelegationsOn(file.delegations, null)], ["t3"]);
});

test("a request file is read under the id of its name; one that can't run is refused with its reason", () => {
  const text = JSON.stringify(request("other-id"));
  assert.equal(requestOfFile("a1b2c3d4", text).request.id, "a1b2c3d4");
  assert.equal(requestOfFile("a1b2c3d4", "{oops").problem, "Demande illisible : ce n'est pas du JSON.");
  assert.equal(requestOfFile("a1b2c3d4", JSON.stringify(request("x", { command: "  " }))).problem, "Demande sans commande.");
  assert.equal(requestOfFile("a1b2c3d4", JSON.stringify(request("x", { machine: "" }))).problem, "Demande sans machine cible.");
  assert.equal(requestOfFile("a1b2c3d4", JSON.stringify(request("x", { from: {} }))).problem, "Demande sans terminal demandeur.");
  const refused = admit(null, requestOfFile("a1b2c3d4", "{oops").request, T0);
  assert.equal(statusOf(refused.file, "a1b2c3d4"), "refused");
  assert.equal(refused.refused, "Demande illisible : ce n'est pas du JSON.");
  assert.equal(isSafeId("a1b2c3d4"), true);
  assert.equal(isSafeId("../x"), false);
  assert.equal(isSafeId(""), false);
});

test("a delegation moves from queued to running, then to done on exit 0 or failed otherwise", () => {
  let file = start(admitAll(["d1", "d2", "d3"]), "d1", T0 + MINUTE);
  file = start(file, "d2", T0 + MINUTE);
  file = finish(file, "d1", { exitCode: 0, output: "ok\n" }, T0 + 3 * MINUTE);
  file = finish(file, "d2", { exitCode: 2, output: "1 failing\n" }, T0 + 3 * MINUTE);
  file = finish(file, "d3", { error: "wsl n'a pas de dépôt hc-layout déclaré." }, T0 + 3 * MINUTE);
  const d1 = file.delegations[0];
  assert.deepEqual([d1.status, d1.exitCode, d1.startedAt, d1.finishedAt], ["done", 0, "2026-12-10T14:01:00.000Z", "2026-12-10T14:03:00.000Z"]);
  assert.deepEqual([statusOf(file, "d2"), file.delegations[1].exitCode], ["failed", 2]);
  assert.deepEqual([statusOf(file, "d3"), file.delegations[2].error], ["failed", "wsl n'a pas de dépôt hc-layout déclaré."]);
  assert.throws(() => start(file, "d1", T0 + 4 * MINUTE), { message: "La délégation d1 n'est plus en file." });
});

test("a delegation is cancelled from queued or running; an ended one keeps how it ended", () => {
  let file = start(admitAll(["d1", "d2", "d3"]), "d1", T0 + MINUTE);
  file = cancel(file, "d1", T0 + 2 * MINUTE, { output: "building…\n" });
  file = cancel(file, "d2", T0 + 2 * MINUTE);
  file = finish(start(file, "d3", T0 + 2 * MINUTE), "d3", { exitCode: 0 }, T0 + 3 * MINUTE);
  file = cancel(file, "d3", T0 + 4 * MINUTE);
  assert.deepEqual(file.delegations.map((delegation) => delegation.status), ["cancelled", "cancelled", "done"]);
  assert.equal(file.delegations[0].output, "building…\n");
  assert.equal(file.delegations[2].finishedAt, "2026-12-10T14:03:00.000Z");
  assert.equal(finish(file, "d1", { exitCode: 0 }, T0 + 5 * MINUTE).delegations[0].status, "cancelled");
});

test("the output kept is its last 200 lines and at most 64 KiB of UTF-8, never a split character", () => {
  const lines = Array.from({ length: 250 }, (_, index) => `ligne ${index + 1}`);
  const kept = truncateOutput(`${lines.join("\n")}\n`);
  assert.equal(kept.split("\n").filter(Boolean).length, 200);
  assert.ok(kept.startsWith("ligne 51\n"));
  assert.ok(kept.endsWith("ligne 250\n"));
  const long = `début\n${"é".repeat(40000)}`; // 80 000 bytes on one line
  const cut = truncateOutput(long);
  assert.equal(Buffer.byteLength(cut, "utf8"), 65536);
  assert.equal(cut, "é".repeat(32768));
  const odd = `${"é".repeat(40000)}x`; // a cut at 65 536 bytes would split an é
  assert.equal(truncateOutput(odd), `${"é".repeat(32767)}x`);
  assert.equal(truncateOutput("rien\n\n\n"), "rien\n");
  assert.equal(truncateOutput(""), "");
  let file = start(admitAll(["d1"]), "d1", T0);
  file = finish(file, "d1", { exitCode: 1, output: `${lines.join("\n")}\n` }, T0 + MINUTE);
  assert.equal(file.delegations[0].output, kept);
});

test("ended delegations are forgotten after 7 days; queued and running ones stay", () => {
  let file = admitAll(["old", "recent", "waiting", "busy"]);
  file = finish(start(file, "old", T0), "old", { exitCode: 0 }, T0 + MINUTE);
  file = finish(start(file, "recent", T0), "recent", { exitCode: 1 }, T0 + 6 * 24 * 60 * MINUTE);
  file = start(file, "busy", T0);
  const pruned = prune(file, T0 + 7 * 24 * 60 * MINUTE + 2 * MINUTE);
  assert.deepEqual(pruned.delegations.map((delegation) => delegation.id), ["recent", "waiting", "busy"]);
});

test("the file stays far under the 1 MiB a mod can read: the oldest outputs go first", () => {
  const output = `${"x".repeat(1000)}\n`.repeat(70);
  let file = admitAll(Array.from({ length: 20 }, (_, index) => `d${index}`));
  file.delegations.forEach((delegation, index) => {
    file = finish(start(file, delegation.id, T0), delegation.id, { exitCode: 0, output }, T0 + index * MINUTE);
  });
  const pruned = prune(file, T0 + 30 * MINUTE);
  assert.ok(Buffer.byteLength(JSON.stringify(pruned, null, 2), "utf8") <= 800 * 1024);
  assert.equal(pruned.delegations.length, 20);
  assert.equal(pruned.delegations[0].output, "");
  assert.equal(pruned.delegations[19].output.length, truncateOutput(output).length);
});

test("the message typed into the requesting agent is one line: what ran, how it ended, how to read the output", () => {
  const deleg = "python3 -I /Users/johan/.config/herdr-app/benni/bin/deleg.py";
  let file = start(admitAll(["a1", "a2", "a3", "a4"]), "a1", T0);
  file = finish(file, "a1", { exitCode: 0, output: "ok\n" }, T0 + MINUTE);
  file = finish(start(file, "a2", T0), "a2", { exitCode: 2, output: "1 failing\n" }, T0 + MINUTE);
  file = finish(file, "a3", { error: "hc-layout n'a pas de dépôt déclaré sur wsl." }, T0 + MINUTE);
  file = cancel(file, "a4", T0 + MINUTE);
  const [done, failed, broken, cancelled] = file.delegations.map((delegation) => resultMessage(delegation, deleg));
  assert.equal(done, `[Cockpit] Délégation a1 sur wsl : « npm test » a réussi (code 0). Sortie : ${deleg} result a1`);
  assert.equal(failed, `[Cockpit] Délégation a2 sur wsl : « npm test » a échoué (code 2). Sortie : ${deleg} result a2`);
  assert.equal(broken, "[Cockpit] Délégation a3 sur wsl : « npm test » n'a pas pu tourner : hc-layout n'a pas de dépôt déclaré sur wsl.");
  assert.equal(cancelled, "[Cockpit] Délégation a4 sur wsl : « npm test » a été annulée.");
  const multiline = { ...file.delegations[0], command: `npm run build &&\n${"npm test ".repeat(20)}` };
  const line = resultMessage(multiline, deleg);
  assert.ok(!line.includes("\n"));
  assert.match(line, /« npm run build && npm test npm test .{0,60}… » a réussi/);
});

test("a delegation runs as its command in sh, in a background terminal of the target labelled with its id, COCKPIT_DELEGATION set", () => {
  assert.deepEqual(delegationRunArgs({ id: "a1", machine: "wsl", folder: "/home/johan/.herdr/worktrees/hc-layout/feat-x", command: "npm test && npm run lint" }), [
    "run", "--bg", "--json", "--no-parent", "--no-notify", "--on", "wsl", "--label", "cockpit.deleg=a1",
    "--cwd", "/home/johan/.herdr/worktrees/hc-layout/feat-x", "--", "env", "COCKPIT_DELEGATION=a1", "sh", "-c", "npm test && npm run lint",
  ]);
});

test("the output is the text of hc read --json; an answer that isn't one gives nothing", () => {
  // Shape captured read-only from `hc read <finished terminal> --json --lines 200` on 2026-12-10, text replaced.
  assert.equal(outputOfRead('{"complete":true,"how":"history","text":"> npm test\\n12 passing"}\n'), "> npm test\n12 passing");
  assert.equal(outputOfRead('{"complete":false,"how":"history","text":""}'), "");
  assert.equal(outputOfRead("error: no such terminal"), "");
});

test("a running delegation keeps the terminal it runs in until it ends", () => {
  let file = attach(start(admitAll(["d1"]), "d1", T0), "d1", "wsl/t42");
  assert.equal(file.delegations[0].terminal, "wsl/t42");
  file = finish(file, "d1", { exitCode: 0 }, T0 + MINUTE);
  assert.equal(file.delegations[0].terminal, null);
  assert.throws(() => attach(file, "d1", "wsl/t43"), { message: "La délégation d1 ne tourne plus." });
});

test("the result is marked as sent once, so a second worker never types it again", () => {
  let file = finish(start(admitAll(["d1", "d2"]), "d1", T0), "d1", { exitCode: 0 }, T0 + MINUTE);
  const first = markNotified(file, "d1");
  assert.equal(first.marked, true);
  assert.equal(first.file.delegations[0].notified, true);
  assert.equal(markNotified(first.file, "d1").marked, false);
  assert.equal(markNotified(file, "d2").marked, false, "a queued delegation has no result yet");
});

test("a result hc refused to type is marked unsent again, so a later look types it", () => {
  const file = finish(start(admitAll(["d1"]), "d1", T0), "d1", { exitCode: 0 }, T0 + MINUTE);
  const sent = markNotified(file, "d1").file;
  assert.equal(markNotified(unmarkNotified(sent, "d1"), "d1").marked, true);
});

test("a result waits while its agent is blocked on a prompt, goes to a live agent, and to no one once the agent is gone", () => {
  const agents = [{ address: "wsl/t7", status: "blocked" }, { address: "t8", status: "working" }];
  assert.equal(resultDelivery(agents, "wsl/t7"), "later");
  assert.equal(resultDelivery(agents, "t8"), "send");
  assert.equal(resultDelivery(agents, "t9"), "none");
});

test("a delegations.json without a « delegations » list is refused, never rewritten as an empty one", () => {
  const message = "delegations.json ne contient pas de liste « delegations ».";
  assert.throws(() => delegationsFileOf({ version: 1, delegations: {} }), { message });
  assert.throws(() => delegationsFileOf(null), { message });
  const kept = admitAll(["d1"]);
  assert.deepEqual(delegationsFileOf(kept).delegations.map((delegation) => delegation.id), ["d1"]);
});
