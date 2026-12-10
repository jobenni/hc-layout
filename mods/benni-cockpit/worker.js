import { div } from "gpui-kit";
import {
  agents, spaces, terminals, machines, layout, shared, setShared, notify, playSound, run, nextCommand, checking,
  watchFolder, exec, readTextFile, openOverlay,
} from "herdr";
import { machineKey } from "./machine-files.js";
import { sessionLabel, isBatchRelevant } from "./agent-contracts.js";
import { readContractOn, localWatchRoot } from "./contract-reader.js";
import { buildAgentsModel, signalOf, askers, questionNotice, machineOfAgent, bareTerminal } from "./cockpit-model.js";
import { nextToasts, announcedSessionsOn } from "./ask-notices.js";
import { CLAUDE_SETTINGS_LIST, settingsPathsOf, settingsHookState } from "./hook-settings.js";
import { findNode, openStateStep } from "./open-state.js";
import { syncTools } from "./tools-sync.js";

export const AGENTS_KEY = "benni.cockpit.agents";
export const SIGNAL_KEY = "benni.cockpit.signal";
export const HOOK_KEY = "benni.cockpit.hook";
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

export const HOOK_DIALOG = { mod: "benni-cockpit", kind: "dialog", width: 520, height: 360, props: { role: "hook" } };

function storedList(name) {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const machineIsReady = (machine) => {
  const entry = machines().find((m) => (m.name ?? null) === machine);
  return entry ? entry.layout === "ready" : machine === null;
};

/**
 * The Cockpit's only actor, an invisible floating block of the benni layout: it reads the agents'
 * contracts on every machine, publishes them with the tab bar's signal, toasts each new question,
 * checks the Claude settings for the hook, keeps the tools in benni/bin/ and the open state.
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

    this.syncToolsOn(null, cx);
    this.checkHook(cx);
    this.watchLocal(cx);
    this.lookAtLocal(cx);
    this.keepOpenState();
    cx.timer.every(LOCAL_LOOK_MS, (cx) => this.lookAtLocal(cx));
    cx.timer.every(REMOTE_POLL_MS, (cx) => this.pollRemotes(cx));
    cx.timer.every(HOOK_CHECK_MS, (cx) => {
      this.checkHook(cx);
      this.syncToolsOn(null, cx);
    });
    cx.timer.every(OPEN_STATE_MS, () => this.keepOpenState());
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "check-hook") this.checkHook(cx);
        else if (command === "install-hook") openOverlay(HOOK_DIALOG);
        else if (command === "refresh") this.readAll(cx);
      }
    });
  }

  render() {
    return div();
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
    else this.publish(null);
  }

  pollRemotes(cx) {
    const remotes = new Set(this.liveAgents().map(({ machine }) => machine).filter(Boolean));
    for (const machine of remotes) {
      if (!machineIsReady(machine)) continue;
      this.syncToolsOn(machine, cx);
      this.readMachine(machine, cx);
    }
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
        } else if (isBatchRelevant(batch, root, this.localPaths)) {
          this.readMachine(null, cx);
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
      this.publish({ [key]: asking });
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
  publish(asksByMachine) {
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
    this.setIfChanged(SIGNAL_KEY, signalOf(live, model));
    if (asksByMachine) this.announceQuestions(asksByMachine, live, model);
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

  keepOpenState() {
    const step = openStateStep({ saved: shared(OPEN_KEY), node: findNode(layout(), COCKPIT_NODE), restored: this.openRestored });
    this.openRestored = step.restored;
    if (step.command) run(step.command, { id: COCKPIT_NODE });
    if (step.publish !== null) setShared(OPEN_KEY, step.publish);
  }
}
