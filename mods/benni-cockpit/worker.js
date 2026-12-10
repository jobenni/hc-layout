import { div } from "gpui-kit";
import {
  agents, spaces, terminals, machines, layout, shared, setShared, notify, playSound, run, nextCommand, checking,
  watchFolder, exec, readTextFile, openOverlay,
} from "herdr";
import { machineKey, machineOfKey, machineAppDir } from "./machine-files.js";
import { sessionLabel, isBatchRelevant, contractFolder } from "./agent-contracts.js";
import { readContractOn, localWatchRoot } from "./contract-reader.js";
import { buildAgentsModel, signalOf, askers, questionNotice, machineOfAgent, bareTerminal } from "./cockpit-model.js";
import { nextToasts, announcedSessionsOn } from "./ask-notices.js";
import { CLAUDE_SETTINGS_LIST, settingsPathsOf, settingsHookState } from "./hook-settings.js";
import { findNode, openStateStep } from "./open-state.js";
import { syncTools } from "./tools-sync.js";
import { syncTasks, changeTasks, changeTask, tasksCache } from "./tasks-store.js";
import { createTask } from "./tasks.js";
import { topOfGroup } from "./tasks-view.js";
import { linkAgents, linkInputs, tasksByMachine, splitTaskKey, tabNameFor, titleToFollow } from "./task-links.js";
import { parseInbox, sessionOfInboxFile } from "./inbox.js";
import { INBOX_CLAIM_SCRIPT, claimedPaths } from "./inbox-claim.js";
import { bundleScript, parseBundle } from "./bundle.js";
import { Launcher, machineIsReady } from "./launcher.js";
import { syncProjects } from "./projects-store.js";
import { openLaunchDialog } from "./launch-open.js";
import { readDiskSpace, DISK_READ_EVERY_MS } from "./disk.js";
import { LEFTOVERS_KEY, LEFTOVERS_LOOK_AGAIN_MS, LINKED_WORKTREES_SCRIPT, leftoverCandidates, leftoverKeys, withMachineLeftovers } from "./leftover-worktrees.js";
import { Recorder, REVIEW_KEY } from "./recorder.js";
import { chainToReview } from "./recording-view.js";
import { openRecordPicker, openFicheWindow } from "./recording-open.js";
import { Delegator } from "./delegator.js";

export const AGENTS_KEY = "benni.cockpit.agents";
export const SIGNAL_KEY = "benni.cockpit.signal";
export const HOOK_KEY = "benni.cockpit.hook";
export const DISKS_KEY = "benni.cockpit.disks";
const OPEN_KEY = "benni.cockpit.open";
const COCKPIT_NODE = "cockpit";

// This computer is read again when a watched file changes; these timers catch what a watch can miss.
const LOCAL_LOOK_MS = 2000;
const LOCAL_SAFETY_MS = 30000;
const LOCAL_POLL_WITHOUT_WATCH_MS = 3000;
const REMOTE_POLL_MS = 10000;
const HOOK_CHECK_MS = 60000;
const OPEN_STATE_MS = 1000;
const EMPTY_BATCHES_GAP_MS = 1000;
const TASKS_POLL_MS = 20000;
const INBOX_TIMEOUT_MS = 15000;
const TAB_RENAME_AGAIN_MS = 10000;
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

export const HOOK_DIALOG = { mod: "benni-cockpit", kind: "dialog", width: 520, height: 360, props: { role: "hook" } };

function storedList(name) {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/**
 * The Cockpit's only actor, an invisible floating block of the benni layout: it reads the agents'
 * contracts on every machine, publishes them with the tab bar's signal, toasts each new question,
 * checks the Claude settings for the hook, keeps the tools in benni/bin/ and the open state. It
 * also reads each machine's tasks.json, imports the agents' proposals from their inbox, and keeps
 * a linked task's session, title and tab name in step with its agent, reads every machine's
 * free disk space, runs the meeting recording chains (recorder.js) and the agents' delegations
 * (delegator.js).
 */
export class CockpitWorker {
  init(cx) {
    if (checking()) return;
    this.contracts = {}; // machineKey -> the last contract read there
    this.reading = new Set();
    this.readAgain = new Set(); // machines that changed while being read
    this.localPaths = [];
    this.localLook = null;
    this.localReadAt = 0;
    this.watching = false;
    this.toolsSynced = new Set();
    this.openRestored = false;
    this.published = {};
    this.announced = storedList("asks.announced");
    this.lastToastAt = Number(localStorage.getItem("asks.lastToastAt")) || 0;
    this.tasksReading = new Set(); // machine keys whose tasks.json is being read
    this.projectsReading = new Set();
    this.inboxImporting = new Set();
    this.taskWrites = new Set(); // task keys with a write under way
    this.tabRenames = new Map(); // tab id -> { name, at } last asked for
    this.unseenFailures = new Set(); // launch requests that failed with no dialog showing them, until the column shows
    this.recorder = new Recorder({ onChange: () => this.publish(null, null) });
    this.delegator = new Delegator();
    this.launcher = new Launcher({
      agentsModel: () => shared(AGENTS_KEY),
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
    this.leftoverLooks = new Map(); // machineKey -> { folders (joined), at } of the last look for leftover worktrees

    this.syncToolsOn(null, cx);
    this.checkHook(cx);
    this.watchLocal(cx);
    this.lookAtLocal(cx);
    this.keepOpenState();
    this.pollTasks(cx);
    this.readDisksOfReturningMachines(cx);
    cx.timer.every(MACHINES_LOOK_MS, (cx) => this.readDisksOfReturningMachines(cx));
    cx.timer.every(DISK_READ_EVERY_MS, (cx) => this.readAllDisks(cx));
    cx.timer.every(TASKS_POLL_MS, (cx) => this.pollTasks(cx));
    cx.timer.every(LOCAL_LOOK_MS, (cx) => this.lookAtLocal(cx));
    cx.timer.every(REMOTE_POLL_MS, (cx) => this.pollRemotes(cx));
    cx.timer.every(HOOK_CHECK_MS, (cx) => {
      this.checkHook(cx);
      this.syncToolsOn(null, cx);
    });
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
        if (command === "check-hook") this.checkHook(cx);
        else if (command === "install-hook") openOverlay(HOOK_DIALOG);
        else if (command === "refresh") {
          this.readAll(cx);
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

  liveAgents() {
    const spaceMachines = new Map(spaces().map((space) => [space.id, space.machine ?? null]));
    return agents().map((agent) => ({ agent, machine: machineOfAgent(agent, spaceMachines) }));
  }

  terminalRequests(machine, live) {
    const terminalsByAddress = new Map(terminals().map((terminal) => [terminal.address, terminal]));
    return live
      .filter((entry) => entry.machine === machine)
      .map(({ agent }) => ({ terminal: bareTerminal(machine, agent.address), labelSession: sessionLabel(terminalsByAddress.get(agent.address)) }));
  }

  // Every LOCAL_LOOK_MS: the signal follows agents' statuses, and this computer is read again when
  // its agents or their labels changed, or when nothing watches its files.
  lookAtLocal(cx) {
    const live = this.liveAgents();
    const look = JSON.stringify(this.terminalRequests(null, live));
    const sinceRead = Date.now() - this.localReadAt;
    const due = look !== this.localLook || sinceRead > LOCAL_SAFETY_MS || (!this.watching && sinceRead > LOCAL_POLL_WITHOUT_WATCH_MS);
    if (due && this.readMachine(null, cx)) this.localLook = look;
    else this.publish(null, cx);
  }

  pollRemotes(cx) {
    const remotes = new Set(this.liveAgents().map(({ machine }) => machine).filter(Boolean));
    for (const machine of remotes) {
      if (!machineIsReady(machine)) continue;
      this.syncToolsOn(machine, cx);
      this.readMachine(machine, cx);
    }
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

  readAll(cx) {
    this.readMachine(null, cx);
    this.pollRemotes(cx);
  }

  watchLocal(cx) {
    const root = localWatchRoot();
    cx.spawn(async (cx) => {
      try {
        await exec("mkdir", ["-p", `${root}/cockpit`]);
      } catch {}
      let emptyAt = 0;
      for (;;) {
        this.watching = true;
        let batch;
        try {
          batch = await watchFolder(root);
        } catch (error) {
          console.log(`benni-cockpit: surveillance de ${root} impossible : ${error?.message ?? error}`);
          this.watching = false;
          return;
        }
        if (batch.length === 0) {
          // A watch given back resolves empty: read again, and stop rather than spin if it keeps doing so.
          if (Date.now() - emptyAt < EMPTY_BATCHES_GAP_MS) { this.watching = false; return; }
          emptyAt = Date.now();
          this.readMachine(null, cx);
          this.syncTasksOn(null, cx);
          this.syncProjectsOn(null, cx);
        } else {
          if (isBatchRelevant(batch, root, this.localPaths)) this.readMachine(null, cx);
          if (batch.some((path) => path === root || path === `${root}/tasks.json`)) this.syncTasksOn(null, cx);
          if (batch.some((path) => path === root || path === `${root}/projects.json`)) this.syncProjectsOn(null, cx);
          if (batch.some((path) => path === root || path.startsWith(`${root}/cockpit/inbox`))) this.importInbox(null, cx);
          if (batch.some((path) => path === root || path.startsWith(`${root}/cockpit/deleg`))) this.lookAtDelegations(null, cx);
        }
      }
    });
  }

  /** Starts a read of `machine` unless it is not connected or one runs (it then reads again after). */
  readMachine(machine, cx) {
    const key = machineKey(machine);
    if (!machineIsReady(machine)) return false;
    if (this.reading.has(key)) {
      this.readAgain.add(key);
      return false;
    }
    this.reading.add(key);
    if (!machine) this.localReadAt = Date.now();
    const live = this.liveAgents();
    const knownSessions = Object.fromEntries(
      Object.entries(this.contracts[key]?.sessions ?? {}).map(([terminal, { sessionId }]) => [terminal, sessionId]),
    );
    cx.spawn(async (cx) => {
      let asking = null;
      try {
        const contract = await readContractOn(machine, {
          terminals: this.terminalRequests(machine, live),
          knownSessions,
          announcedSessions: announcedSessionsOn(this.announced, key),
        });
        this.contracts[key] = contract;
        if (!machine) this.localPaths = contract.paths;
        asking = contract.asking;
      } catch (error) {
        console.log(`benni-cockpit: suivi sur ${machine ?? "cet ordinateur"} : ${error?.message ?? error}`);
      } finally {
        this.reading.delete(key);
      }
      this.publish({ [key]: asking }, cx);
      if (this.readAgain.delete(key)) this.readMachine(machine, cx);
    });
    return true;
  }

  setIfChanged(key, value) {
    const text = JSON.stringify(value);
    if (this.published[key] === undefined) this.published[key] = JSON.stringify(shared(key) ?? null);
    if (this.published[key] === text) return;
    this.published[key] = text;
    setShared(key, value);
  }

  /** asksByMachine: { [machineKey]: sessions with a question, or null when that read failed }; null: no read. */
  publish(asksByMachine, cx) {
    const live = agents();
    const spaceMachines = new Map(spaces().map((space) => [space.id, space.machine ?? null]));
    const previous = shared(AGENTS_KEY);
    const awayMachines = new Set(machines().filter((m) => m.name && m.layout !== "ready").map((m) => m.name));
    const model = buildAgentsModel(live, {
      machineOf: (agent) => machineOfAgent(agent, spaceMachines),
      contracts: this.contracts,
      previous: previous && typeof previous === "object" ? previous : {},
      now: Date.now(),
      awayMachines,
    });
    this.setIfChanged(AGENTS_KEY, model);
    this.setIfChanged(SIGNAL_KEY, signalOf(live, model, { failedLaunches: this.unseenFailures.size, chains: this.recorder.signalChains() }));
    if (asksByMachine) this.announceQuestions(asksByMachine, live, model);
    this.followAgents(live, model, cx);
  }

  announceQuestions(asksByMachine, live, model) {
    const { toasts, announced, lastToastAt } = nextToasts(this.announced, asksByMachine, Date.now(), { lastToastAt: this.lastToastAt });
    if (JSON.stringify(announced) !== JSON.stringify(this.announced)) localStorage.setItem("asks.announced", JSON.stringify(announced));
    if (lastToastAt !== this.lastToastAt) localStorage.setItem("asks.lastToastAt", String(lastToastAt));
    this.announced = announced;
    this.lastToastAt = lastToastAt;
    const byKey = askers(live, model);
    for (const toast of toasts) {
      const notice = questionNotice(toast, byKey);
      if (!notice) continue;
      const { sound, ...spec } = notice;
      notify(spec);
      if (sound) playSound("blocked");
    }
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

  // This computer's Claude config dirs (~/.claude, ~/.claude-*) and whether each has the hook entry.
  checkHook(cx) {
    cx.spawn(async () => {
      try {
        const listing = await exec("sh", ["-c", CLAUDE_SETTINGS_LIST]);
        const dirs = await Promise.all(settingsPathsOf(listing.stdout).map(async (path) => {
          try {
            return { path, ...settingsHookState(await readTextFile(path)) };
          } catch (error) {
            return { path, installed: false, error: error?.message ?? String(error) };
          }
        }));
        const current = shared(HOOK_KEY);
        const all = current && typeof current === "object" ? current : {};
        if (JSON.stringify(all[""]?.dirs) === JSON.stringify(dirs)) return;
        this.setIfChanged(HOOK_KEY, { ...all, "": { dirs, checkedAt: Date.now() } });
      } catch (error) {
        console.log(`benni-cockpit: réglages Claude illisibles : ${error?.message ?? error}`);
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

  // Every TASKS_POLL_MS: each machine's tasks.json and projects.json, then its inbox. This computer
  // is also read when the watch sees one of those files or an inbox file change.
  pollTasks(cx) {
    const named = machines().filter((machine) => machine.name).map((machine) => machine.name);
    for (const machine of [null, ...named]) {
      this.syncTasksOn(machine, cx);
      this.syncProjectsOn(machine, cx);
      if (machineIsReady(machine)) {
        this.importInbox(machine, cx);
        this.lookAtDelegations(machine, cx);
        this.lookForLeftoverWorktrees(machine, cx);
      }
    }
  }

  /**
   * Which done tasks of `machine` still have their worktree on disk, published in LEFTOVERS_KEY:
   * looked at when their folders change, else every LEFTOVERS_LOOK_AGAIN_MS. A failed look keeps the last answer.
   */
  lookForLeftoverWorktrees(machine, cx) {
    const key = machineKey(machine);
    const tasks = tasksCache()[key]?.tasks ?? [];
    const folders = leftoverCandidates(tasks);
    const signature = folders.join("\n");
    const last = this.leftoverLooks.get(key);
    if (last && last.folders === signature && Date.now() - last.at < LEFTOVERS_LOOK_AGAIN_MS) return;
    this.leftoverLooks.set(key, { folders: signature, at: Date.now() });
    cx.spawn(async () => {
      let stdout = "";
      if (folders.length > 0) {
        const result = await exec("sh", ["-c", LINKED_WORKTREES_SCRIPT, "sh", ...folders], { on: machine }).catch(() => null);
        if (!result || result.code !== 0) return;
        stdout = result.stdout;
      }
      // Nettoyer also writes this key (launcher.forgetLeftover): compare with it, not with setIfChanged's memory.
      const leftovers = withMachineLeftovers(shared(LEFTOVERS_KEY), key, leftoverKeys(key, tasks, stdout));
      if (JSON.stringify(leftovers) !== JSON.stringify(shared(LEFTOVERS_KEY) ?? {})) setShared(LEFTOVERS_KEY, leftovers);
    });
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

  /**
   * Imports what agents proposed in `machine`'s inbox: claims the files (renamed `.taking-<s>`, so
   * only one Herdr client takes each), adds their proposals to tasks.json, then deletes them. A
   * failed write leaves them claimed; they are taken again once the claim is stale.
   */
  importInbox(machine, cx) {
    const key = machineKey(machine);
    if (this.inboxImporting.has(key)) return;
    this.inboxImporting.add(key);
    cx.spawn(async () => {
      try {
        const folder = `${contractFolder(await machineAppDir(machine))}/inbox`;
        const claim = await exec("sh", ["-c", INBOX_CLAIM_SCRIPT, "sh", folder, String(Math.floor(Date.now() / 1000))], { on: machine, timeout: INBOX_TIMEOUT_MS });
        const paths = claimedPaths(claim.stdout);
        if (paths.length === 0) return;
        const read = await exec("sh", ["-c", bundleScript, "sh", ...paths], { on: machine, timeout: INBOX_TIMEOUT_MS });
        if (read.code !== 0) throw new Error(read.stderr.trim() || "boîte de propositions illisible");
        const texts = parseBundle(read.stdout, paths);
        const proposals = paths.flatMap((path) => parseInbox(texts[path] ?? "").map((proposal) => ({ ...proposal, addedBy: sessionOfInboxFile(path) })));
        if (proposals.length > 0) {
          const now = new Date().toISOString();
          // Added last line first, so the first line ends on top of its group.
          await changeTasks(machine, (file) => [...proposals].reverse().reduce((next, proposal) => createTask(next, {
            title: proposal.title, status: proposal.status, machine: key, now, addedBy: proposal.addedBy,
            order: topOfGroup(tasksCache(), key, next, proposal.status),
          }).file, file), now);
        }
        await exec("rm", ["-f", ...paths], { on: machine, timeout: INBOX_TIMEOUT_MS });
      } catch (error) {
        console.log(`benni-cockpit: propositions sur ${machine ?? "cet ordinateur"} : ${error?.message ?? error}`);
      } finally {
        this.inboxImporting.delete(key);
      }
    });
  }

  // A linked agent's task takes its session when the task had none, and its title when the agent
  // writes one; its tab is renamed « <id> · <titre> » unless someone named it otherwise.
  followAgents(live, model, cx) {
    if (!cx) return;
    const cache = tasksCache();
    const tasks = tasksByMachine(cache);
    const { byAgent } = linkAgents(linkInputs(live, model), tasks);
    for (const agent of live) {
      const link = byAgent[agent.address];
      if (!link || link.sessionChanged) continue;
      const entry = model[agent.address];
      const { machine, id } = splitTaskKey(link.key);
      const task = tasks[machine]?.find((candidate) => candidate.id === id);
      if (!task || cache[machine]?.state !== "ready") continue;
      if (link.adopt) {
        // Its terminal too when the task has none (a Claude that showed after its launch stopped waiting), so /clear there still finds the task.
        const terminal = bareTerminal(machineOfKey(machine), agent.address);
        this.writeTask(machine, id, (current) => (current.sessionId ? current : {
          ...current, sessionId: entry.sessionId, launchSessionId: null, terminal: current.terminal || terminal, updatedAt: new Date().toISOString(),
        }), cx);
      } else {
        const title = titleToFollow(task, entry.title);
        if (title) this.writeTask(machine, id, (current) => (current.title === title ? current : { ...current, title, updatedAt: new Date().toISOString() }), cx);
      }
      if (entry.title) this.renameTab(agent.tab, id, entry.title);
    }
  }

  /** One write at a time per task; `update(task)` returns it unchanged when there is nothing to do. */
  writeTask(machine, id, update, cx) {
    const key = `${machine}|${id}`;
    if (this.taskWrites.has(key)) return;
    this.taskWrites.add(key);
    cx.spawn(async () => {
      try {
        await changeTask(machineOfKey(machine), id, update, new Date().toISOString());
      } catch (error) {
        console.log(`benni-cockpit: tâche ${id} sur ${machine || "cet ordinateur"} : ${error?.message ?? error}`);
      } finally {
        this.taskWrites.delete(key);
      }
    });
  }

  renameTab(tabId, taskId, title) {
    const tab = spaces().flatMap((space) => space.tabs ?? []).find((candidate) => candidate.id === tabId);
    const name = tab ? tabNameFor(tab, taskId, title) : null;
    if (!name) return;
    const last = this.tabRenames.get(tabId);
    if (last?.name === name && Date.now() - last.at < TAB_RENAME_AGAIN_MS) return;
    this.tabRenames.set(tabId, { name, at: Date.now() });
    run("tab.rename", { id: tabId, name });
  }
}
