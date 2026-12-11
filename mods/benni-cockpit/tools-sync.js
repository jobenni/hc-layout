// The Cockpit's deleg tool runs from <appdir>/benni/bin/ on every machine, where a mod update never
// removes it (the installers replace the mod's folder): it is copied there from the mod's tools/
// when it differs, with a compare-and-swap write. The SessionStart hook the Cockpit once installed
// is removed there too: a Claude settings entry still naming it then runs nothing (its command ends
// in `|| true`).

import { readTextFile, appHome, exec } from "herdr";
import { readMachineFiles, writeMachineFile, machineAppDir } from "./machine-files.js";

const DELEG_FILE = "deleg.py";
const RETIRED_HOOK_FILE = "cockpit-session-start.py";
const toolPathIn = (file) => `benni/bin/${file}`;

/** Brings `machine`'s benni/bin/ up to date (null: this computer); throws when it can't. */
export async function syncTools(machine) {
  const theirs = await readMachineFiles(machine, [toolPathIn(DELEG_FILE)]);
  const mine = await readTextFile(`${appHome()}/mods/benni-cockpit/tools/${DELEG_FILE}`);
  if (mine === null) throw new Error(`${DELEG_FILE} manque dans le mod benni-cockpit`);
  if (theirs[toolPathIn(DELEG_FILE)] !== mine) await writeMachineFile(machine, toolPathIn(DELEG_FILE), mine, theirs[toolPathIn(DELEG_FILE)]);
  await removeRetiredHook(machine);
}

// Best effort: a machine without `rm` (Windows) keeps the file, and its hook keeps printing.
async function removeRetiredHook(machine) {
  await exec("rm", ["-f", `${await machineAppDir(machine)}/${toolPathIn(RETIRED_HOOK_FILE)}`], { on: machine }).catch(() => null);
}
