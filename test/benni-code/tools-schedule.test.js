import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.TZ = "Europe/Paris";
const { Schedule } = await import("../../mods/benni-code/engine/tools/schedule.js");
const { checkedTiming, nextTime, parseCron, upcomingTimes } = await import("../../mods/benni-code/engine/tools/timing.js");
const { importableRoutines, timingOfOldSchedule } = await import("../../mods/benni-code/engine/tools/old-routines.js");

const local = (text) => new Date(text).getTime();
const cron = (...expressions) => ({ kind: "cron", expressions });
const shown = (times) => times.map((time) => new Date(time).toLocaleString("sv-SE").slice(0, 16));
const MINUTE = 60000;

test("crons fall on the local minutes they name", () => {
  const from = local("2026-12-22T10:07:30");
  const next = (...expressions) => shown(upcomingTimes(cron(...expressions), from, 2));
  assert.deepEqual(next("*/15 * * * *"), ["2026-12-22 10:15", "2026-12-22 10:30"]);
  assert.deepEqual(next("0 9 * * 1-5"), ["2026-12-23 09:00", "2026-12-24 09:00"]);
  assert.deepEqual(next("30 8 * * 7"), ["2026-12-27 08:30", "2027-01-03 08:30"]);
  assert.deepEqual(next("0 0 29 2 *"), ["2028-02-29 00:00", "2032-02-29 00:00"]);
  assert.deepEqual(next("0 9 1 * 1"), ["2026-12-28 09:00", "2027-01-01 09:00"]);
  assert.deepEqual(next("0 9 * * *", "30 14 * * *"), ["2026-12-22 14:30", "2026-12-23 09:00"]);
});

test("a daily time runs once on the days the clocks change", () => {
  assert.deepEqual(shown(upcomingTimes(cron("30 2 * * *"), local("2027-03-27T12:00:00"), 2)), ["2027-03-28 03:30", "2027-03-29 02:30"]);
  const autumn = upcomingTimes(cron("30 2 * * *"), local("2026-10-24T12:00:00"), 2);
  assert.deepEqual(shown(autumn), ["2026-10-25 02:30", "2026-10-26 02:30"]);
  const inTheRepeatedHour = autumn[0] + 70 * MINUTE;
  assert.ok(nextTime(cron("30 2 * * *"), inTheRepeatedHour) > inTheRepeatedHour);
});

test("a wrong timing says what is wrong", () => {
  assert.throws(() => parseCron("* * *"), /5 champs/);
  assert.throws(() => parseCron("61 * * * *"), /61.*0-59/);
  assert.throws(() => checkedTiming(cron("0 0 31 2 *")), /ne tombe jamais/);
  assert.throws(() => checkedTiming({ kind: "interval", everyMinutes: 0 }), /minutes/);
  assert.throws(() => checkedTiming({ kind: "constructor" }), /inconnue/);
});

const draft = (change = {}) => ({
  title: "Veille", prompt: "Résume", project: "p1", model: null, effort: null, runtimeMode: "auto", interactionMode: "build",
  workspace: { in: "checkout" }, timing: { kind: "interval", everyMinutes: 10 }, enabled: true, ...change,
});

async function scheduleAt(t, start) {
  const folder = await mkdtemp(join(tmpdir(), "benni-schedule-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const clock = { time: local(start) };
  const started = [];
  const open = async (startThread = async (task) => { started.push(task.title); return { id: `thread-${started.length}` }; }, askGate = undefined) => {
    const schedule = new Schedule({ startThread, askGate, checkThread: (id) => { if (id !== "fil") throw new Error("Thread inconnu"); }, now: () => clock.time, file: join(folder, "schedule.json"), checkProject: (id) => { if (id !== "p1") throw new Error("Projet inconnu"); } });
    await schedule.load();
    return schedule;
  };
  return { clock, started, open, file: join(folder, "schedule.json") };
}

test("a due task starts one thread, then waits for its next time", async (t) => {
  const { clock, started, open } = await scheduleAt(t, "2026-12-22T10:00:00");
  const schedule = await open();
  const { id } = await schedule.save(draft());
  await schedule.tick();
  assert.equal(started.length, 0);
  clock.time += 10 * MINUTE + 4000;
  await Promise.all([schedule.tick(), schedule.tick()]);
  assert.equal(started.length, 1);
  const { tasks: [task] } = schedule.list();
  assert.deepEqual(shown([task.nextRunAt]), ["2026-12-22 10:20"]);
  assert.deepEqual([task.lastRun.state, task.lastRun.skipped, task.lastRun.trigger], [{ kind: "started", thread: "thread-1" }, 0, "schedule"]);
  assert.equal(schedule.history({ task: id }).runs.length, 1);
});

test("after a long sleep a task runs once, and says how many times it skipped", async (t) => {
  const { clock, started, open } = await scheduleAt(t, "2026-12-22T08:00:00");
  const schedule = await open();
  await schedule.save(draft({ title: "Intervalle" }));
  await schedule.save(draft({ title: "Chaque jour", timing: cron("0 9 * * *") }));
  clock.time = local("2026-12-24T11:05:00");
  await schedule.tick();
  await schedule.tick();
  assert.deepEqual(started.sort(), ["Chaque jour", "Intervalle"]);
  const [interval, daily] = schedule.list().tasks;
  assert.deepEqual([daily.lastRun.skipped, shown([daily.lastRun.dueAt, daily.nextRunAt])], [2, ["2026-12-22 09:00", "2026-12-25 09:00"]]);
  assert.deepEqual([interval.lastRun.skipped, shown([interval.nextRunAt])], [305, ["2026-12-24 11:10"]]);
});

test("an engine that dies while a thread starts does not start it again", async (t) => {
  const { clock, started, open } = await scheduleAt(t, "2026-12-22T10:00:00");
  let reached;
  const starting = new Promise((resolve) => { reached = resolve; });
  const dying = await open(() => { reached(); return new Promise(() => {}); });
  await dying.save(draft());
  clock.time += 10 * MINUTE;
  dying.tick();
  await starting;
  const next = await open();
  await next.tick();
  assert.equal(started.length, 0);
  assert.equal(next.history().runs[0].state.kind, "failed");
});

test("a thread that fails to start leaves its error and its next time", async (t) => {
  const { clock, open } = await scheduleAt(t, "2026-12-22T10:00:00");
  const schedule = await open(async () => { throw new Error("Dossier absent"); });
  await schedule.save(draft());
  clock.time += 10 * MINUTE;
  await schedule.tick();
  const [task] = schedule.list().tasks;
  assert.deepEqual([task.lastRun.state, shown([task.nextRunAt])], [{ kind: "failed", error: "Dossier absent" }, ["2026-12-22 10:20"]]);
});

test("an edit keeps the next time unless the timing changes, and everything survives a restart", async (t) => {
  const { clock, open, file } = await scheduleAt(t, "2026-12-22T10:00:00");
  const schedule = await open();
  const { id, nextRunAt } = await schedule.save(draft());
  clock.time += 3 * MINUTE;
  assert.equal((await schedule.save({ ...draft({ title: "Autre nom" }), id })).nextRunAt, nextRunAt);
  assert.deepEqual(shown([(await schedule.save({ ...draft({ timing: { kind: "interval", everyMinutes: 30 } }), id })).nextRunAt]), ["2026-12-22 10:33"]);
  assert.equal((await schedule.enable({ id, enabled: false })).nextRunAt, null);
  assert.equal((await schedule.runNow(id)).trigger, "hand");
  assert.deepEqual((await open()).list(), schedule.list());
  await schedule.remove(id);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { tasks: [], runs: [] });
  await assert.rejects(schedule.save(draft({ project: "p2" })), /Projet inconnu/);
  await assert.rejects(schedule.save(draft({ prompt: "  " })), /message manque/);
  await assert.rejects(schedule.save(draft({ runtimeMode: "root" })), /inconnu/);
});

test("only the last fifty runs of a task are kept", async (t) => {
  const { open } = await scheduleAt(t, "2026-12-22T10:00:00");
  const schedule = await open();
  const { id } = await schedule.save(draft());
  for (let run = 0; run < 53; run += 1) await schedule.runNow(id);
  assert.deepEqual([schedule.history().runs.length, schedule.history().runs[0].state.thread], [50, "thread-53"]);
});

test("old routines are offered as disabled drafts, once", async (t) => {
  assert.deepEqual(timingOfOldSchedule({ kind: "weekdays", times: ["09:00", "14:30"] }), cron("0 9 * * 1-5", "30 14 * * 1-5"));
  assert.deepEqual(timingOfOldSchedule({ kind: "weekly", weekday: 1, time: "07:05" }), cron("5 7 * * 1"));
  assert.deepEqual(timingOfOldSchedule({ kind: "interval", every: 30 }), { kind: "interval", everyMinutes: 30 });
  const herdrFolder = await mkdtemp(join(tmpdir(), "benni-herdr-"));
  t.after(() => rm(herdrFolder, { recursive: true, force: true }));
  await mkdir(join(herdrFolder, "data/benni-routines"), { recursive: true });
  const routine = { id: "r1", name: "Albus", prompt: "Digest", folder: "/code/albus", model: "opus", effort: "", worktree: false, enabled: true, schedule: { kind: "daily", times: ["20:30"] } };
  await writeFile(join(herdrFolder, "shared.json"), JSON.stringify({ "benni.machines.routines": { "": { routines: [routine, { ...routine, id: "r2", folder: "/ailleurs" }] } } }));
  const importable = (tasks) => importableRoutines({ tasks, herdrFolder, runtimeMode: "auto", projectOf: async (folder) => (folder === "/code/albus" ? "p1" : null) });
  const [first, second] = await importable([]);
  assert.deepEqual([first.wasEnabled, first.draft.enabled, first.draft.workspace, first.draft.timing], [true, false, { in: "folder", folder: "/code/albus" }, cron("30 20 * * *")]);
  assert.match(second.problem, /aucun projet/);
  const { open } = await scheduleAt(t, "2026-12-22T10:00:00");
  const schedule = await open();
  await schedule.save(first.draft);
  assert.deepEqual((await importable(schedule.tasks)).map(({ id }) => id), ["r2"]);
});

test("a single date runs once, late if the Mac slept, then the task is off", async (t) => {
  const { clock, started, open } = await scheduleAt(t, "2026-12-22T10:00:00");
  let schedule = await open();
  const at = new Date(clock.time + 30 * MINUTE).toISOString();
  await assert.rejects(schedule.save(draft({ timing: { kind: "once", at: new Date(clock.time - MINUTE).toISOString() } })), /déjà passée/);
  const { id } = await schedule.save(draft({ timing: { kind: "once", at } }));
  clock.time += 6 * 60 * MINUTE;
  schedule = await open();
  await schedule.tick();
  await schedule.tick();
  assert.equal(started.length, 1);
  const { tasks: [task] } = schedule.list();
  assert.deepEqual([task.enabled, task.nextRunAt, task.lastRun.dueAt, task.lastRun.skipped], [false, null, at, 0]);
  await schedule.save({ ...draft({ timing: { kind: "once", at }, title: "Autre nom", enabled: false }), id });
  await assert.rejects(schedule.enable({ id, enabled: true }), /déjà passée/);
});

test("only a gate that answers 0 starts the agent, and a slow one is not asked twice at once", async (t) => {
  const { clock, started, open } = await scheduleAt(t, "2026-12-22T10:00:00");
  const answers = [];
  const schedule = await open(undefined, () => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }));
  const { gate } = await schedule.save(draft({ gate: { command: " test -f a " } }));
  assert.deepEqual(gate, { command: "test -f a", timeoutSeconds: 60 });
  const runWith = async (settle) => { clock.time += 10 * MINUTE; const ticking = schedule.tick(); await new Promise((resolve) => { setTimeout(resolve, 20); }); settle(answers.at(-1)); await ticking; return schedule.history().runs[0].state; };
  assert.deepEqual(await runWith(({ resolve }) => resolve(1)), { kind: "skipped", exitCode: 1 });
  assert.deepEqual(await runWith(({ reject }) => reject(new Error("trop long"))), { kind: "failed", error: "trop long" });
  assert.equal(started.length, 0);
  clock.time += 10 * MINUTE;
  const slow = schedule.tick();
  clock.time += 10 * MINUTE;
  await schedule.tick();
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(answers.length, 3);
  answers.at(-1).resolve(0);
  await slow;
  assert.equal(started.length, 1);
});

test("a gate's command gives its exit code, and ends with all it started when it is late", async () => {
  const { checkedGate, gateAnswer } = await import("../../mods/benni-code/engine/tools/gate.js");
  const answer = (command, timeoutSeconds) => gateAnswer(checkedGate({ command, timeoutSeconds }), tmpdir());
  assert.deepEqual([await answer("exit 0"), await answer("echo bruit; exit 7")], [0, 7]);
  const folder = await mkdtemp(join(tmpdir(), "benni-gate-"));
  await assert.rejects(answer(`(sleep 3; touch ${folder}/trace) & wait`, 1), /pas répondu en 1 s/);
  await new Promise((resolve) => { setTimeout(resolve, 2300); });
  assert.deepEqual((await import("node:fs")).readdirSync(folder), []);
  await rm(folder, { recursive: true, force: true });
  assert.throws(() => checkedGate({ command: "true", timeoutSeconds: 601 }), /600/);
  assert.throws(() => checkedGate({ command: "  " }), /vide/);
});

test("a task may speak to one thread, which must exist when it is chosen", async (t) => {
  const { open } = await scheduleAt(t, "2026-12-22T10:00:00");
  const schedule = await open();
  await assert.rejects(schedule.save(draft({ target: { in: "thread", thread: "parti" } })), /inconnu/);
  assert.deepEqual((await schedule.save(draft({ target: { in: "thread", thread: "fil" } }))).target, { in: "thread", thread: "fil" });
  assert.deepEqual((await schedule.save(draft())).target, { in: "new" });
});
