// The worker's delegations: takes the requests agents drop with `deleg create` on every machine,
// keeps that machine's benni/delegations.json (this worker is its only writer), runs at most two
// at once, each in an hc terminal of its target machine, and types the result into the agent that
// asked. The state is published in shared("benni.cockpit.delegations") for the Délégations section.

import { hc, exec, agents, machines, shared, setShared } from "herdr";
import { machineKey, machineOfKey, machineAppDir, changeMachineJson, readMachineFiles, appId } from "./machine-files.js";
import { REQUEST_CLAIM_SCRIPT, claimedPaths } from "./request-claim.js";
import { bundleScript, parseBundle } from "./bundle.js";
import {
  admit, startable, start, attach, finish, cancel, prune, markNotified, unmarkNotified, resultDelivery, delegationsFileOf, terminalsRunningDelegationsOn, requestOfFile, isSafeId, resultMessage,
  delegationRunArgs, outputOfRead, truncateOutput,
} from "./delegations.js";
import { runAddressOf, terminalOutcomeOf, killLeftNothingRunning } from "./capture.js";
import { readProjects } from "./projects-store.js";
import { projectForFolder, repoOn, folderIn } from "./projects.js";
import { worktreeFolder } from "./launch-plan.js";
import { machineIsReady, worktreesDirectory, repoNameOf } from "./launcher.js";
import { runGit, checkout, currentBranch, folderExists, pruneWorktrees, addWorktree } from "./git-ops.js";

export const DELEGATIONS_KEY = "benni.cockpit.delegations";
export const DELEGATIONS_FILE = "benni/delegations.json";
const LOOK_TIMEOUT_MS = 15000;
const HC_READ_LINES = "200";
// hc get failing this many times in a row: the delegation's terminal is gone.
const UNREADABLE_LOOKS = 3;
// The panel shows this many output lines: shared() carries no more (every mod redraws when it changes).
const PUBLISHED_LINES = 12;
// A running delegation with no terminal yet after this long was being prepared by a worker that stopped.
const PREPARE_AT_MOST_MS = 5 * 60000;

const messageOf = (error) => String(error?.message ?? error);
const emptyFile = () => ({ version: 1, delegations: [] });
const delegationIdOf = (path) => path.split("/").pop().replace(/\.json(\.taking-\d+)?$/, "");
const isActive = (delegation) => delegation.status === "queued" || delegation.status === "running";
const lastLines = (text, count) => String(text ?? "").replace(/\s+$/, "").split("\n").slice(-count).join("\n");
// A requester's delegations.json can only be written while its machine answers.
const isReachable = (key) => machineIsReady(machineOfKey(key));

/** Where deleg drops its requests and cancel markers under a machine's app folder. */
const delegFolderIn = (appDir) => `${appDir}/benni/cockpit/deleg`;

/** How an agent on `machine` runs deleg. */
async function delegCommandOn(machine) {
  return `python3 -I ${await machineAppDir(machine)}/benni/bin/deleg.py`;
}

async function checked(result, what) {
  const done = await result;
  if (done.code !== 0) throw new Error(`${what} : ${(done.stderr || done.stdout).trim().split("\n")[0] || `code ${done.code}`}`);
  return done;
}

async function terminalOutcome(address) {
  const got = await hc(["get", address, "--json"]).catch(() => null);
  return got?.code === 0 ? terminalOutcomeOf(got.stdout) : null;
}

async function terminalOutput(address) {
  const read = await hc(["read", address, "--json", "--lines", HC_READ_LINES]).catch(() => null);
  return read?.code === 0 ? truncateOutput(outputOfRead(read.stdout)) : "";
}

// hc's exit code when send refuses an agent blocked on a prompt (hc --skill).
const HC_REFUSED_BLOCKED = 9;

export class Delegator {
  /** onChange(): the published delegations changed. */
  constructor({ onChange = () => {} } = {}) {
    this.onChange = onChange;
    const published = shared(DELEGATIONS_KEY);
    this.files = {}; // requester machine key -> its delegations.json as last read or written
    for (const [key, entry] of Object.entries(published && typeof published === "object" ? published : {})) {
      if (Array.isArray(entry?.delegations)) this.files[key] = { version: 1, delegations: entry.delegations };
    }
    this.tails = {}; // "<key>|<id>" -> the live output of a running delegation
    this.looking = new Set(); // requester keys being looked at
    this.preparing = new Set(); // "<key>|<id>" started here and not yet in a terminal
    this.watching = new Set(); // "<key>|<id>" whose terminal is being looked at
    this.unreadable = new Map(); // "<key>|<id>" -> hc get failures in a row
  }

  publish() {
    const next = {};
    for (const [key, file] of Object.entries(this.files)) {
      next[key] = { delegations: file.delegations.map((delegation) => {
        const tail = this.tails[`${key}|${delegation.id}`];
        const output = delegation.status === "running" && tail !== undefined ? tail : delegation.output;
        return { ...delegation, output: lastLines(output, PUBLISHED_LINES) };
      }) };
    }
    if (JSON.stringify(shared(DELEGATIONS_KEY) ?? null) !== JSON.stringify(next)) setShared(DELEGATIONS_KEY, next);
    this.onChange();
  }

  /** The requester keys with something to follow. */
  activeKeys() {
    return Object.entries(this.files).filter(([, file]) => file.delegations.some((delegation) => isActive(delegation) || !delegation.notified))
      .map(([key]) => key);
  }

  /**
   * Writes `change(file)`, pruned, into the requester's delegations.json (compare and swap) and keeps
   * what was written: every write prunes, so outputs that end never take the file past what a mod reads.
   */
  async change(key, change) {
    const written = await changeMachineJson(machineOfKey(key), DELEGATIONS_FILE, {
      initial: emptyFile,
      change: (file) => prune(change(delegationsFileOf(file)), Date.now()),
    });
    this.files[key] = written;
    this.publish();
    return written;
  }

  /**
   * One look at a requesting machine: claims its new requests and admits them, applies its cancel
   * markers, prunes, then starts what may start, follows what runs and sends what ended. Never
   * throws; one look at a time per machine.
   */
  async look(machine) {
    const key = machineKey(machine);
    if (this.looking.has(key) || !machineIsReady(machine)) return;
    this.looking.add(key);
    try {
      await this.takeRequests(machine);
      await this.advance();
    } catch (error) {
      console.log(`benni-cockpit: délégations sur ${machine ?? "cet ordinateur"} : ${messageOf(error)}`);
    } finally {
      this.looking.delete(key);
    }
  }

  async takeRequests(machine) {
    const key = machineKey(machine);
    const folder = delegFolderIn(await machineAppDir(machine));
    const claim = await checked(exec("sh", ["-c", REQUEST_CLAIM_SCRIPT, "sh", `${folder}/requests`, String(Math.floor(Date.now() / 1000))], { on: machine, timeout: LOOK_TIMEOUT_MS }), "demandes de délégation");
    const paths = claimedPaths(claim.stdout);
    const cancelled = (await checked(exec("sh", ["-c", 'cd "$1" 2>/dev/null || exit 0; ls -A', "sh", `${folder}/cancel`], { on: machine, timeout: LOOK_TIMEOUT_MS }), "annulations")).stdout
      .split("\n").filter(isSafeId);
    if (paths.length === 0 && cancelled.length === 0) {
      await this.reread(machine);
      return;
    }
    let texts = {};
    if (paths.length > 0) {
      const read = await checked(exec("sh", ["-c", bundleScript, "sh", ...paths], { on: machine, timeout: LOOK_TIMEOUT_MS }), "demandes illisibles");
      texts = parseBundle(read.stdout, paths);
    }
    const requests = paths.map((path) => ({ path, id: delegationIdOf(path) })).filter(({ id }) => isSafeId(id))
      .map(({ path, id }) => requestOfFile(id, texts[path] ?? "").request);
    const known = new Set(machines().map((entry) => entry.name).filter(Boolean));
    const delegationTerminals = terminalsRunningDelegationsOn(Object.values(this.files).flatMap((file) => file.delegations), machine);
    const now = Date.now();
    const file = await this.change(key, (current) => {
      let next = requests.reduce((file, request) => admit(file, request, now, { delegationTerminals }).file, current);
      for (const delegation of next.delegations) {
        if (delegation.status === "queued" && !known.has(delegation.machine)) {
          next = finish(next, delegation.id, { error: `« ${delegation.machine} » n'est pas une machine de Herdr (Réglages › Machines).` }, now);
        }
      }
      for (const id of cancelled) {
        if (next.delegations.find((delegation) => delegation.id === id)?.status === "queued") next = cancel(next, id, now);
      }
      return next;
    });
    const unstopped = new Set();
    for (const id of cancelled) {
      const delegation = file.delegations.find((candidate) => candidate.id === id);
      if (delegation?.status !== "running") continue;
      try {
        await this.stopRunning(key, delegation);
      } catch (error) {
        // Its marker stays, so the next look tries again.
        unstopped.add(id);
        console.log(`benni-cockpit: délégation ${id} : ${messageOf(error)}`);
      }
    }
    const leftovers = [...paths, ...cancelled.filter((id) => !unstopped.has(id)).map((id) => `${folder}/cancel/${id}`)];
    if (leftovers.length > 0) await exec("rm", ["-f", ...leftovers], { on: machine, timeout: LOOK_TIMEOUT_MS });
  }

  /** The requester's delegations.json as it is now (another Herdr window may have moved it on); nothing written. */
  async reread(machine) {
    const key = machineKey(machine);
    const text = (await readMachineFiles(machine, [DELEGATIONS_FILE]))[DELEGATIONS_FILE];
    if (text === null) {
      if (!this.files[key]) return;
      delete this.files[key];
    } else {
      this.files[key] = { version: 1, delegations: delegationsFileOf(JSON.parse(text)).delegations };
    }
    this.publish();
  }

  /**
   * Starts what the limit allows, follows the running ones, sends the results that wait. A requester
   * whose machine is away waits for its return, and one delegation's failure never holds up the others.
   */
  async advance() {
    const all = Object.entries(this.files).flatMap(([key, file]) => file.delegations.map((delegation) => ({ ...delegation, requester: key })))
      .filter((delegation) => delegation.status !== "queued" || isReachable(delegation.requester));
    for (const delegation of startable(all, { isReady: (name) => machineIsReady(name) })) await this.begin(delegation.requester, delegation);
    const each = async (delegation, step) => {
      try {
        await step();
      } catch (error) {
        console.log(`benni-cockpit: délégation ${delegation.id} : ${messageOf(error)}`);
      }
    };
    for (const [key, file] of Object.entries(this.files)) {
      if (!isReachable(key)) continue;
      for (const delegation of file.delegations) {
        const slot = `${key}|${delegation.id}`;
        if (delegation.status === "running" && delegation.terminal) await each(delegation, () => this.follow(key, delegation));
        else if (delegation.status === "running" && !this.preparing.has(slot) && Date.now() - Date.parse(delegation.startedAt) > PREPARE_AT_MOST_MS) {
          await each(delegation, () => this.change(key, (current) => finish(current, delegation.id, { error: "La préparation de la délégation a été interrompue." }, Date.now())));
        }
      }
    }
    for (const [key, file] of Object.entries(this.files)) {
      if (!isReachable(key)) continue;
      for (const delegation of file.delegations) {
        if (!isActive(delegation) && !delegation.notified) await each(delegation, () => this.sendResult(key, delegation));
      }
    }
  }

  /** Moves the delegation to running (a second worker then can't), prepares its folder and starts its terminal. */
  async begin(key, delegation) {
    const slot = `${key}|${delegation.id}`;
    try {
      await this.change(key, (current) => start(current, delegation.id, Date.now()));
    } catch {
      return;
    }
    this.preparing.add(slot);
    let address = null;
    try {
      const folder = await this.folderOnTarget(key, delegation);
      const started = await hc(delegationRunArgs({ id: delegation.id, machine: delegation.machine, folder, command: delegation.command }));
      address = appId(delegation.machine, runAddressOf(started.stdout || started.stderr));
      await this.change(key, (current) => attach(current, delegation.id, address));
    } catch (error) {
      await this.change(key, (current) => finish(current, delegation.id, { error: messageOf(error) }, Date.now())).catch(() => null);
      // Started but not recorded (cancelled meanwhile, or the write failed): it must not run outside the limit.
      if (address) {
        await hc(["kill", address]).catch(() => null);
        await hc(["rm", address]).catch(() => null);
      }
    } finally {
      this.preparing.delete(slot);
    }
  }

  /**
   * Where the command runs on the target: the requesting folder when the target is the requesting
   * machine; else the branch's worktree in Herdr's worktrees folder there, fetched from its
   * upstream and fast-forwarded (never reset), the repo taken from this computer's projects.json.
   */
  async folderOnTarget(key, delegation) {
    const target = delegation.machine;
    if (target === key) return delegation.folder;
    const { projects } = await readProjects(null);
    const project = projectForFolder(projects, key, folderIn(delegation.repo, delegation.prefix ?? ""));
    if (!project) throw new Error(`Aucun projet de benni/projects.json ne contient ${delegation.repo}.`);
    const repo = repoOn(project, target);
    if (repo.error) throw new Error(repo.error);
    const main = (await checkout(repo.path, target)).main;
    const { remote, branch: upstreamBranch } = delegation.upstream ?? { remote: "origin", branch: delegation.branch };
    const upstream = `${remote}/${upstreamBranch}`;
    await runGit(["fetch", remote, upstreamBranch], main, target);
    const root = worktreeFolder(await worktreesDirectory(target), repoNameOf(main), delegation.branch);
    if (await folderExists(root, target)) {
      if ((await currentBranch(root, target)) !== delegation.branch) throw new Error(`${root} existe sur ${target} sans être sur ${delegation.branch}.`);
    } else {
      await pruneWorktrees(main, target);
      await addWorktree(main, root, delegation.branch, upstream, target);
    }
    await runGit(["merge", "--ff-only", upstream], root, target);
    return folderIn(root, (delegation.prefix ?? "").replace(/\/+$/, ""));
  }

  /** One look at a running delegation's terminal: its live output, or how it ended. */
  async follow(key, delegation) {
    const slot = `${key}|${delegation.id}`;
    if (this.watching.has(slot) || !machineIsReady(delegation.machine)) return;
    this.watching.add(slot);
    try {
      const outcome = await terminalOutcome(delegation.terminal);
      if (!outcome) {
        const failures = (this.unreadable.get(slot) ?? 0) + 1;
        this.unreadable.set(slot, failures);
        if (failures >= UNREADABLE_LOOKS) {
          this.unreadable.delete(slot);
          // A kill that may have failed keeps it running and watched: it must not run on outside the limit.
          if (!killLeftNothingRunning(await hc(["kill", delegation.terminal]).catch(() => null))) return;
          delete this.tails[slot];
          await this.change(key, (current) => finish(current, delegation.id, { error: "Le terminal de la délégation a disparu." }, Date.now()));
          await hc(["rm", delegation.terminal]).catch(() => null);
        }
        return;
      }
      this.unreadable.delete(slot);
      const output = await terminalOutput(delegation.terminal);
      if (outcome.live) {
        if (this.tails[slot] !== output) { this.tails[slot] = output; this.publish(); }
        return;
      }
      delete this.tails[slot];
      const error = outcome.exitCode === null ? `La commande s'est arrêtée sans code de sortie (${outcome.reason ?? "raison inconnue"}).` : "";
      await this.change(key, (current) => finish(current, delegation.id, { exitCode: outcome.exitCode, output, error }, Date.now()));
      await hc(["rm", delegation.terminal]).catch(() => null);
    } finally {
      this.watching.delete(slot);
    }
  }

  /** Cancels a running delegation: its terminal ended, what it printed kept. Throws, nothing recorded, when the kill may have failed. */
  async stopRunning(key, delegation) {
    const slot = `${key}|${delegation.id}`;
    const output = delegation.terminal ? await terminalOutput(delegation.terminal) : "";
    if (delegation.terminal && !killLeftNothingRunning(await hc(["kill", delegation.terminal]).catch(() => null))) {
      throw new Error(`la délégation ${delegation.id} n'a pas pu être arrêtée : réessaie.`);
    }
    delete this.tails[slot];
    await this.change(key, (current) => cancel(current, delegation.id, Date.now(), { output }));
    if (delegation.terminal) await hc(["rm", delegation.terminal]).catch(() => null);
  }

  /** Johan's « Annuler » in the Cockpit: the same as the agent's `deleg cancel`. */
  async cancelNow(key, id) {
    const delegation = this.files[key]?.delegations.find((candidate) => candidate.id === id);
    if (!delegation || !isActive(delegation)) return;
    if (delegation.status === "queued") await this.change(key, (current) => cancel(current, id, Date.now()));
    else await this.stopRunning(key, delegation);
    await this.advance();
  }

  /**
   * Marks the result as sent (compare and swap, so only one worker wins), then types it into the
   * requesting terminal when that terminal is a live agent; a shell or a closed terminal gets nothing.
   * While the agent is blocked on a prompt nothing is marked, and a send hc refuses as blocked is
   * marked unsent again: a later look types it. Other failures stay marked, since the text may
   * have arrived.
   */
  async sendResult(key, delegation) {
    const address = appId(machineOfKey(key), delegation.from?.terminal ?? "");
    const delivery = delegation.status === "refused" ? "none" : resultDelivery(agents(), address);
    if (delivery === "later") return;
    let marked = false;
    await this.change(key, (current) => {
      const step = markNotified(current, delegation.id);
      marked = step.marked;
      return step.file;
    });
    if (!marked || delivery === "none") return;
    const message = resultMessage(delegation, await delegCommandOn(machineOfKey(key)));
    const sent = await hc(["send", address, message]).catch((error) => ({ code: 1, stderr: messageOf(error) }));
    if (sent.code === 0) return;
    console.log(`benni-cockpit: résultat de la délégation ${delegation.id} non tapé : ${(sent.stderr || sent.stdout || "").trim()}`);
    if (sent.code === HC_REFUSED_BLOCKED) await this.change(key, (current) => unmarkNotified(current, delegation.id));
  }
}
