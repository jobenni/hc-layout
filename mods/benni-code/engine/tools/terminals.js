// The hc terminals of a folder. Those started from here carry a label, and only those can be ended here.

import { resolve } from "node:path";
import { run } from "../run.js";

const STARTED_HERE = "benni.engine";
const SCRIPT = "benni.script";
const scriptLabel = (project, script) => `${project}/${script}`;
const holds = (folder, path) => path === folder || path.startsWith(`${folder}/`);

async function askHc(args) {
  try {
    return await run("hc", args, { timeout: 15000 });
  } catch (error) {
    // hc explains itself in JSON, on the same stream as anything else it prints.
    throw new Error(/"message":"((?:\\.|[^"\\])*)"/.exec(error.message)?.[1]?.replace(/\\(.)/g, "$1") ?? error.message);
  }
}

function terminalOf(facts) {
  const { address, name, title, cwd, foreground, argv, state, exit_code: exitCode, labels = {}, created_ms: createdMs } = facts;
  return {
    address, name: name ?? null, title: title ?? "", folder: foreground?.cwd ?? cwd, program: foreground?.name ?? argv?.[0]?.split("/").pop() ?? "",
    state: state === "live" ? { kind: "running" } : { kind: "ended", exitCode: exitCode ?? null },
    startedAt: new Date(createdMs).toISOString(), startedHere: labels[STARTED_HERE] === "1", script: labels[SCRIPT] ?? null,
  };
}

export class Terminals {
  constructor({ hc = askHc, ownAddress = process.env.HC_TERMINAL_ID ?? null } = {}) {
    Object.assign(this, { hc, ownAddress });
  }

  async json(args) {
    return JSON.parse(await this.hc([...args, "--json"]));
  }

  async facts(address) {
    return this.json(["get", address]);
  }

  /** Those of this Mac whose launch folder matches, without the engine's own. */
  async listed(isWanted, labels = []) {
    const { terminals } = await this.json(["ls", "--all", ...labels.flatMap((label) => ["--label", label])]);
    const here = terminals.filter(({ address, cwd }) => !address.includes("/") && address !== this.ownAddress && isWanted(resolve(cwd ?? "/")));
    const facts = await Promise.all(here.map(({ address }) => this.facts(address).catch(() => null)));
    return facts.filter(Boolean).map(terminalOf);
  }

  list(folder) {
    return this.listed((cwd) => holds(resolve(folder), cwd));
  }

  async start(folder, { command = null, labels = [] } = {}) {
    const marks = [`${STARTED_HERE}=1`, ...labels].flatMap((label) => ["--label", label]);
    const { address } = await this.json(["run", "--bg", "--no-parent", "--no-notify", "--outlive-parent", "--cwd", folder, ...marks, ...(command ? ["--", "sh", "-c", command] : [])]);
    return terminalOf(await this.facts(address));
  }

  async end(address) {
    const { labels, state } = await this.facts(address);
    if (labels?.[STARTED_HERE] !== "1") throw new Error("Ce terminal n'a pas été ouvert d'ici : il ne peut pas être fermé d'ici");
    if (state === "live") await this.hc(["kill", address]);
    await this.hc(["rm", address]);
  }

  /** A project's scripts in a checkout, each with its last terminal there. */
  async scripts({ id, scripts }, folder) {
    const terminals = await this.listed((cwd) => cwd === resolve(folder), [`${STARTED_HERE}=1`]);
    const newestFirst = terminals.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return scripts.map((script) => ({ ...script, terminal: newestFirst.find((terminal) => terminal.script === scriptLabel(id, script.id)) ?? null }));
  }

  /** Ends these scripts' terminals in this checkout. */
  async endScripts(project, scripts, folder) {
    const running = (await this.scripts({ ...project, scripts }, folder)).filter(({ terminal }) => terminal?.state.kind === "running");
    await Promise.all(running.map(({ terminal }) => this.end(terminal.address)));
  }

  /** A script already running in this checkout is answered as it is, not started twice. */
  async startScript(project, scriptId, folder) {
    const script = (await this.scripts(project, folder)).find(({ id }) => id === scriptId);
    if (!script) throw new Error("Ce projet n'a pas ce script");
    if (script.terminal?.state.kind === "running") return script.terminal;
    if (script.terminal) await this.end(script.terminal.address);
    return this.start(folder, { command: script.command, labels: [`${SCRIPT}=${scriptLabel(project.id, scriptId)}`] });
  }
}
