import { div } from "gpui-kit";
import { agents, spaces, terminals, machines, layout, shared, setShared, run, nextCommand, checking, watchFolder, exec, appHome } from "herdr";
import { machineKey, machineOfKey } from "./machine-files.js";
import { signalOf, machineOfAgent } from "./cockpit-model.js";
import { findNode, openStateStep } from "./open-state.js";
import { syncTools } from "./tools-sync.js";
import { syncTasks, changeTask, tasksCache } from "./tasks-store.js";
import { linkAgents, linkInputs, tasksByMachine, splitTaskKey } from "./task-links.js";
import { Launcher, machineIsReady } from "./launcher.js";
import { syncProjects } from "./projects-store.js";
import { openLaunchDialog } from "./launch-open.js";
import { readDiskSpace, DISK_READ_EVERY_MS } from "./disk.js";
import { Recorder, REVIEW_KEY } from "./recorder.js";
import { chainToReview } from "./recording-view.js";
import { openRecordPicker, openFicheWindow } from "./recording-open.js";
import { Delegator } from "./delegator.js";
import { SESSIONS_KEY, CLAUDE_SESSIONS_SCRIPT, parseClaudeSessions } from "./claude-sessions.js";

export const SIGNAL_KEY = "benni.cockpit.signal";
export const DISKS_KEY = "benni.cockpit.disks";
const OPEN_KEY = "benni.cockpit.open";
const COCKPIT_NODE = "cockpit";

// The tab bar's signal follows the agents' statuses this often.
const SIGNAL_LOOK_MS = 2000;
// deleg is brought up to date on the machines that run agents this often.
const REMOTE_TOOLS_LOOK_MS = 10000;
const LOCAL_TOOLS_LOOK_MS = 60000;
// Which Claude session runs in each terminal, and its name, is read again this often.
const LOCAL_SESSIONS_LOOK_MS = 5000;
const REMOTE_SESSIONS_LOOK_MS = 15000;
const SESSIONS_TIMEOUT_MS = 15000;
const OPEN_STATE_MS = 1000;
const EMPTY_BATCHES_GAP_MS = 1000;
const TASKS_POLL_MS = 20000;
// Requests are taken when a command says so, and on this timer in case a command never arrives.
const REQUESTS_LOOK_MS = 2000;
// A machine that comes back has its disk read within this delay.
const MACHINES_LOOK_MS = 2000;
const REQUEST_COMMANDS = new Set(["launch-now", "pause", "resume", "clean-check", "clean", "record-now", "deleg-now"]);
// A running capture or transcription is looked at this often.
const RECORDING_WATCH_MS = 3000;
// Machines with a delegation queued, running or not yet answered are looked at this often; every
// ready machine on the tasks' timer, and this computer as soon as an agent drops a file there.
const DELEGATIONS_LOOK_MS = 5000;

/**
 * The Cockpit's only actor, an invisible floating block of the benni layout: it publishes the tab
 * bar's signal and the Claude session of each agent's terminal (claude-sessions.js), keeps deleg
 * in benni/bin/ and the open state. It also reads each machine's
 * tasks.json, gives a linked task its agent's session when it had none, reads every machine's
 * free disk space, runs the meeting recording chains (recorder.js) and the agents' delegations
 * (delegator.js).
 */
export class CockpitWorker {
  init(cx) {
    if (checking()) return;
    this.toolsSynced = new Set();
    this.openRestored = false;
    this.published = {};
    this.tasksReading = new Set(); // machine keys whose tasks.json is being read
    this.projectsReading = new Set();
    this.taskWrites = new Set(); // task keys with a write under way
    this.unseenFailures = new Set(); // launch requests that failed with no dialog showing them, until the column shows
    this.recorder = new Recorder({ onChange: () => this.publish(null) });
    this.delegator = new Delegator();
    this.launcher = new Launcher({
      onUnseenFailure: (id) => this.unseenFailures.add(id),
      runOther: (request) => {
        if (request.kind.startsWith("record-")) return this.recorder.run(request);
        if (request.kind === "deleg-cancel") return this.delegator.cancelNow(request.requester ?? "", request.delegationId);
        return null;
      },
    });
    this.launcher.startUp();
    const disks = shared(DISKS_KEY);
    this.disks = disks && typeof disks === "object" ? { ...disks } : {}; // machineKey -> { totalBytes, freeBytes, at, error }
    this.disksReading = new Set();
    this.readyMachines = new Set(); // machine keys seen ready at the last look
    this.sessions = {}; // machineKey -> { [terminal]: { sessionId, name } }
    this.sessionsReading = new Set();
    this.sessionErrors = new Map(); // machineKey -> the last error logged, so a machine that keeps failing logs once

    this.syncToolsOn(null, cx);
    this.watchLocal(cx);
    this.publish(cx);
    this.lookAtSessions(cx, { remote: true });
    this.keepOpenState();
    this.pollTasks(cx);
    this.readDisksOfReturningMachines(cx);
    cx.timer.every(MACHINES_LOOK_MS, (cx) => this.readDisksOfReturningMachines(cx));
    cx.timer.every(DISK_READ_EVERY_MS, (cx) => this.readAllDisks(cx));
    cx.timer.every(TASKS_POLL_MS, (cx) => this.pollTasks(cx));
    cx.timer.every(SIGNAL_LOOK_MS, (cx) => this.publish(cx));
    cx.timer.every(REMOTE_TOOLS_LOOK_MS, (cx) => this.syncRemoteTools(cx));
    cx.timer.every(LOCAL_TOOLS_LOOK_MS, (cx) => this.syncToolsOn(null, cx));
    cx.timer.every(LOCAL_SESSIONS_LOOK_MS, (cx) => this.lookAtSessions(cx, { remote: false }));
    cx.timer.every(REMOTE_SESSIONS_LOOK_MS, (cx) => this.lookAtSessions(cx, { remote: true }));
    cx.timer.every(OPEN_STATE_MS, () => this.keepOpenState());
    cx.timer.every(REQUESTS_LOOK_MS, (cx) => this.takeRequests(cx));
    cx.spawn(async () => this.recorder.startUp());
    cx.timer.every(DELEGATIONS_LOOK_MS, (cx) => {
      for (const key of this.delegator.activeKeys()) this.lookAtDelegations(machineOfKey(key), cx);
    });
    cx.timer.every(RECORDING_WATCH_MS, (cx) => {
      if (this.recorder.chains.some((chain) => chain.terminal)) cx.spawn(async () => this.recorder.watch());
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") {
          this.pollTasks(cx);
          this.readAllDisks(cx);
        }
        else if (command === "launch") openLaunchDialog(null);
        else if (command === "resume-all") this.takeRequests(cx, { resumeAll: true });
        else if (command === "stop-recording") cx.spawn(async () => this.recorder.stop(null).catch(() => null));
        else if (command === "record") openRecordPicker(null);
        else if (command === "review") this.review();
        else if (REQUEST_COMMANDS.has(command)) this.takeRequests(cx);
      }
    });
  }

  render() {
    return div();
  }

  // « Relire la fiche » (a toast, the palette, the tab bar's pill): the fiche named in
  // shared(REVIEW_KEY) when it has one, else the most urgent; with none, the Cockpit's strips.
  review() {
    const chainId = chainToReview(this.recorder.chains, shared(REVIEW_KEY));
    if (chainId) openFicheWindow(chainId);
    else run("layout.show", { id: COCKPIT_NODE });
  }

  /** The launcher's requests, each run in its own task of this copy. */
  takeRequests(cx, options) {
    this.launcher.takeRequests((operation) => cx.spawn(async () => {
      try {
        await operation();
      } catch (error) {
        console.log(`benni-cockpit: opération sur une tâche : ${error?.message ?? error}`);
      }
    }), options);
  }

  // deleg on every machine an agent runs on, once each until a sync fails.
  syncRemoteTools(cx) {
    const spaceMachines = new Map(spaces().map((space) => [space.id, space.machine ?? null]));
    const remotes = new Set(agents().map((agent) => machineOfAgent(agent, spaceMachines)).filter(Boolean));
    for (const machine of remotes) {
      if (machineIsReady(machine)) this.syncToolsOn(machine, cx);
    }
  }

  // The machines that run agents have their sessions read (this computer only, unless `remote`);
  // the others' are forgotten.
  lookAtSessions(cx, { remote }) {
    const spaceMachines = new Map(spaces().map((space) => [space.id, space.machine ?? null]));
    const withAgents = new Set(agents().map((agent) => machineKey(machineOfAgent(agent, spaceMachines))));
    let forgot = false;
    for (const key of Object.keys(this.sessions)) {
      if (!withAgents.has(key)) { delete this.sessions[key]; forgot = true; }
    }
    if (forgot) this.setIfChanged(SESSIONS_KEY, { ...this.sessions });
    for (const key of withAgents) {
      if (key === "" || remote) this.readSessionsOn(machineOfKey(key), cx);
    }
  }

  /** One read at a time per machine; a failure keeps what was known. */
  readSessionsOn(machine, cx) {
    const key = machineKey(machine);
    if (this.sessionsReading.has(key) || !machineIsReady(machine)) return;
    this.sessionsReading.add(key);
    cx.spawn(async () => {
      try {
        const result = await exec("sh", ["-c", CLAUDE_SESSIONS_SCRIPT], { on: machine, timeout: SESSIONS_TIMEOUT_MS });
        if (result.code !== 0) throw new Error(result.stderr.trim() || `code ${result.code}`);
        this.sessions[key] = parseClaudeSessions(result.stdout);
        this.sessionErrors.delete(key);
        this.setIfChanged(SESSIONS_KEY, { ...this.sessions });
      } catch (error) {
        const message = error?.message ?? String(error);
        if (this.sessionErrors.get(key) !== message) console.log(`benni-cockpit: sessions Claude sur ${machine ?? "cet ordinateur"} : ${message}`);
        this.sessionErrors.set(key, message);
      } finally {
        this.sessionsReading.delete(key);
      }
    });
  }

  // This computer and every machine whose layout is ready (others show « hors ligne »).
  readyMachineKeys() {
    const ready = machines().filter((machine) => machine.layout === "ready").map((machine) => machineKey(machine.name));
    return new Set(["", ...ready]);
  }

  readAllDisks(cx) {
    for (const key of this.readyMachineKeys()) this.readDiskOn(machineOfKey(key), cx);
  }

  // At start every ready machine counts as returning; a machine still loading is read once ready.
  readDisksOfReturningMachines(cx) {
    const ready = this.readyMachineKeys();
    for (const key of ready) if (!this.readyMachines.has(key)) this.readDiskOn(machineOfKey(key), cx);
    this.readyMachines = ready;
  }

  /** One read at a time per machine; a failure keeps the last figures and says why. Never awaited by a command. */
  readDiskOn(machine, cx) {
    const key = machineKey(machine);
    if (this.disksReading.has(key)) return;
    this.disksReading.add(key);
    cx.spawn(async () => {
      try {
        const space = await readDiskSpace(exec, machine);
        this.disks[key] = { ...space, at: Date.now(), error: "" };
      } catch (error) {
        const last = this.disks[key];
        this.disks[key] = { totalBytes: last?.totalBytes ?? null, freeBytes: last?.freeBytes ?? null, at: last?.at ?? null, error: error?.message ?? String(error) };
      } finally {
        this.disksReading.delete(key);
      }
      this.setIfChanged(DISKS_KEY, { ...this.disks });
    });
  }

  watchLocal(cx) {
    const root = `${appHome()}/benni`;
    cx.spawn(async (cx) => {
      try {
        await exec("mkdir", ["-p", `${root}/cockpit`]);
      } catch {}
      let emptyAt = 0;
      for (;;) {
        let batch;
        try {
          batch = await watchFolder(root);
        } catch (error) {
          console.log(`benni-cockpit: surveillance de ${root} impossible : ${error?.message ?? error}`);
          return;
        }
        if (batch.length === 0) {
          // A watch given back resolves empty: read again, and stop rather than spin if it keeps doing so.
          if (Date.now() - emptyAt < EMPTY_BATCHES_GAP_MS) return;
          emptyAt = Date.now();
          this.syncTasksOn(null, cx);
          this.syncProjectsOn(null, cx);
        } else {
          if (batch.some((path) => path === root || path === `${root}/tasks.json`)) this.syncTasksOn(null, cx);
          if (batch.some((path) => path === root || path === `${root}/projects.json`)) this.syncProjectsOn(null, cx);
          if (batch.some((path) => path === root || path.startsWith(`${root}/cockpit/deleg`))) this.lookAtDelegations(null, cx);
        }
      }
    });
  }

  setIfChanged(key, value) {
    const text = JSON.stringify(value);
    if (this.published[key] === undefined) this.published[key] = JSON.stringify(shared(key) ?? null);
    if (this.published[key] === text) return;
    this.published[key] = text;
    setShared(key, value);
  }

  /** The tab bar's signal, then the linked tasks that take their agent's session (with cx only). */
  publish(cx) {
    const live = agents();
    this.setIfChanged(SIGNAL_KEY, signalOf(live, { failedLaunches: this.unseenFailures.size, chains: this.recorder.signalChains() }));
    this.followAgents(live, cx);
  }

  syncToolsOn(machine, cx) {
    const key = machineKey(machine);
    if (this.toolsSynced.has(key)) return;
    this.toolsSynced.add(key);
    cx.spawn(async () => {
      try {
        await syncTools(machine);
      } catch (error) {
        this.toolsSynced.delete(key);
        console.log(`benni-cockpit: outils sur ${machine ?? "cet ordinateur"} : ${error?.message ?? error}`);
      }
    });
  }

  // Also forgets the failed launches once the column shows: their lines are under their tasks.
  keepOpenState() {
    const node = findNode(layout(), COCKPIT_NODE);
    if (node && !node.hidden) this.unseenFailures.clear();
    const step = openStateStep({ saved: shared(OPEN_KEY), node, restored: this.openRestored });
    this.openRestored = step.restored;
    if (step.command) run(step.command, { id: COCKPIT_NODE });
    if (step.publish !== null) setShared(OPEN_KEY, step.publish);
  }

  // Every TASKS_POLL_MS: each machine's tasks.json and projects.json, then its delegations. This
  // computer is also read when the watch sees one of those files change.
  pollTasks(cx) {
    const named = machines().filter((machine) => machine.name).map((machine) => machine.name);
    for (const machine of [null, ...named]) {
      this.syncTasksOn(machine, cx);
      this.syncProjectsOn(machine, cx);
      if (machineIsReady(machine)) this.lookAtDelegations(machine, cx);
    }
  }

  lookAtDelegations(machine, cx) {
    cx.spawn(async () => this.delegator.look(machine));
  }

  syncTasksOn(machine, cx) {
    const key = machineKey(machine);
    if (this.tasksReading.has(key)) return;
    this.tasksReading.add(key);
    cx.spawn(async () => {
      try {
        await syncTasks(machine);
      } finally {
        this.tasksReading.delete(key);
      }
    });
  }

  syncProjectsOn(machine, cx) {
    const key = machineKey(machine);
    if (this.projectsReading.has(key)) return;
    this.projectsReading.add(key);
    cx.spawn(async () => {
      try {
        await syncProjects(machine);
      } finally {
        this.projectsReading.delete(key);
      }
    });
  }

  // A task linked to an agent takes that agent's session (and its terminal when it has none) when
  // the task had no session, so a later resume finds the conversation.
  followAgents(live, cx) {
    if (!cx) return;
    const cache = tasksCache();
    const tasks = tasksByMachine(cache);
    const inputs = linkInputs(live, { spaces: spaces(), terminals: terminals(), sessions: shared(SESSIONS_KEY) ?? {} });
    const { byAgent } = linkAgents(inputs, tasks);
    for (const agent of inputs) {
      const link = byAgent[agent.address];
      if (!link?.adopt) continue;
      const { machine, id } = splitTaskKey(link.key);
      if (cache[machine]?.state !== "ready") continue;
      this.writeTask(machine, id, (current) => (current.sessionId ? current : {
        ...current, sessionId: agent.sessionId, launchSessionId: null, terminal: current.terminal || agent.terminal, updatedAt: new Date().toISOString(),
      }), cx);
    }
  }

  /** One write at a time per task; `update(task)` returns it unchanged when there is nothing to do. */
  writeTask(machine, id, update, cx) {
    const key = `${machine}|${id}`;
    if (this.taskWrites.has(key)) return;
    this.taskWrites.add(key);
    cx.spawn(async () => {
      try {
        await changeTask(machineOfKey(machine), id, update);
      } catch (error) {
        console.log(`benni-cockpit: tâche ${id} sur ${machine || "cet ordinateur"} : ${error?.message ?? error}`);
      } finally {
        this.taskWrites.delete(key);
      }
    });
  }
}
