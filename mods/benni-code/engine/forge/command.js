// Host programs (gh, az, mise): unlike run.js, a failure still hands back what was printed, since gh
// prints the readable part of an answer and exits 1, and the account travels in the environment.

import { spawn } from "node:child_process";

const OUTPUT_MAX = 64 * 1024 * 1024;

/** → { code, stdout, stderr }; code is "missing" when the program is not installed, "late" past `timeout`. */
export function command(program, args, { cwd, env = process.env, input = "", timeout = 60000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    const outputs = { stdout: [], stderr: [] };
    let size = 0;
    let stopped = null;
    const stop = (code) => { stopped ??= code; child.kill("SIGKILL"); };
    const timer = setTimeout(() => stop("late"), timeout);
    const finish = (code) => {
      clearTimeout(timer);
      resolve({ code: stopped ?? code, stdout: Buffer.concat(outputs.stdout).toString("utf8"), stderr: Buffer.concat(outputs.stderr).toString("utf8") });
    };
    for (const name of ["stdout", "stderr"]) {
      child[name].on("data", (chunk) => {
        size += chunk.length;
        if (size > OUTPUT_MAX) return stop("too-large");
        outputs[name].push(chunk);
      });
    }
    child.on("error", (error) => finish(error.code === "ENOENT" ? "missing" : error.code));
    child.on("close", finish);
    // A program that exits without reading its input closes the pipe: its exit code already tells.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
