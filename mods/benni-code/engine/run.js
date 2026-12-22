// Programs the engine runs for a short answer (git, gh, hc).

import { execFile } from "node:child_process";

const OUTPUT_MAX = 32 * 1024 * 1024;

export function run(program, args, { cwd, timeout = 60000, okCodes = [0], input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(program, args, { cwd, timeout, maxBuffer: OUTPUT_MAX, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" } }, (error, stdout, stderr) => {
      if (error && !okCodes.includes(error.code)) {
        return reject(new Error(stderr.trim() || (error.killed ? `${program} n'a pas répondu à temps` : error.message)));
      }
      resolve(stdout);
    });
    if (input !== undefined) child.stdin.end(input);
  });
}
