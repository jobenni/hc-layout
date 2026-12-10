// Reads a machine's contract for its live agents: here each file through readTextFile, on another
// machine every file in one `sh` call (bundle.js). The worker watches LOCAL_WATCH_ROOT to read this
// computer again when an agent writes, and polls other machines.

import { exec, readTextFile, appHome } from "herdr";
import { bundleScript, parseBundle } from "./bundle.js";
import { machineAppDir } from "./machine-files.js";
import { contractFolder, readMachineContract } from "./agent-contracts.js";

const REMOTE_READ_TIMEOUT_MS = 15000;

export const localWatchRoot = () => `${appHome()}/benni`;

async function readLocalFiles(paths) {
  const texts = {};
  await Promise.all(paths.map(async (path) => {
    try {
      texts[path] = await readTextFile(path);
    } catch (error) {
      texts[path] = new Error(error?.message ?? String(error));
    }
  }));
  return texts;
}

const readFilesOn = (machine) => async (paths) => {
  const result = await exec("sh", ["-c", bundleScript, "sh", ...paths], { on: machine, timeout: REMOTE_READ_TIMEOUT_MS });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `lecture des fichiers de suivi impossible sur ${machine}`);
  return parseBundle(result.stdout, paths);
};

/**
 * readMachineContract on `machine` (null: this computer), plus `paths`: every path it read, which
 * the worker matches watch batches against. Throws when the machine cannot be read.
 */
export async function readContractOn(machine, request) {
  const folder = contractFolder(await machineAppDir(machine));
  const read = machine ? readFilesOn(machine) : readLocalFiles;
  const paths = [];
  const contract = await readMachineContract(async (list) => {
    paths.push(...list);
    return read(list);
  }, { folder, ...request });
  return { ...contract, paths };
}
