// The command that decides whether a scheduled task starts its agent: 0 says yes. What it prints is read by
// nobody, so that no text from outside reaches the agent this way.

import { spawn } from "node:child_process";

const DEFAULT_SECONDS = 60;
const SECONDS_MAX = 600;
const COMMAND_MAX = 4000;
const KILL_AFTER_MS = 2000;

/** The gate as stored, null without one; throws with what is wrong in it. */
export function checkedGate(gate) {
  if (gate === null || gate === undefined) return null;
  const { command, timeoutSeconds = DEFAULT_SECONDS } = gate;
  if (typeof command !== "string" || !command.trim()) throw new Error("La commande de garde est vide");
  if (command.length > COMMAND_MAX || command.includes("\0")) throw new Error("La commande de garde est trop longue ou illisible");
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > SECONDS_MAX) throw new Error(`Le délai de la commande de garde va de 1 à ${SECONDS_MAX} secondes`);
  return { command: command.trim(), timeoutSeconds };
}

/** Its exit code; throws when it could not run or did not end in time, all it started ended with it. */
export function gateAnswer({ command, timeoutSeconds }, folder) {
  return new Promise((resolve, reject) => {
    // A group of its own: what the shell started ends with it.
    const child = spawn("/bin/sh", ["-c", command], { cwd: folder, stdio: "ignore", detached: true });
    const signal = (name) => { try { process.kill(-child.pid, name); } catch { /* already gone */ } };
    let killing = null;
    const late = setTimeout(() => { signal("SIGTERM"); killing = setTimeout(() => signal("SIGKILL"), KILL_AFTER_MS); }, timeoutSeconds * 1000);
    child.once("error", (error) => { clearTimeout(late); reject(new Error(`La commande de garde n'a pas pu démarrer : ${error.message}`)); });
    child.once("exit", (code, stoppedBy) => {
      const isLate = killing !== null;
      clearTimeout(late);
      clearTimeout(killing);
      if (isLate) {
        signal("SIGKILL");
        reject(new Error(`La commande de garde n'a pas répondu en ${timeoutSeconds} s`));
      } else if (code === null) reject(new Error(`La commande de garde a été arrêtée (${stoppedBy})`));
      else resolve(code);
    });
  });
}
