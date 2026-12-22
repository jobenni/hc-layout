// How the recording chain asks `claude -p` for the day's agenda and a fiche (the write into the
// artefact runs in an interactive session: claude-session.js): the program line for herdr's exec, and
// the text of its `--output-format json` answer.
// Plain values in and out.

/**
 * The recording's Claude: Johan's fish function cc-synovo (keychain unlocked, the Synovo account's
 * config dir), with the arguments after `--` passed on untouched.
 */
export const RECORDING_CLAUDE = ["fish", "-c", "cc-synovo $argv", "--"];

/** cc-synovo's CLAUDE_CONFIG_DIR, under the home folder. */
export const RECORDING_CLAUDE_CONFIG_DIR = ".claude-synovo";

// Tools no step needs: nothing it runs may change a file or run a command.
const NEVER_ALLOWED = ["Bash", "Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch"];

/**
 * [program, args] for exec: `claude -p --output-format json` without HC_TERMINAL_ID (the
 * SessionStart hook then prints nothing), saved as no session (what it reads stays out of Claude's
 * projects folder), in dontAsk mode so that only `allowedTools` may run, through RECORDING_CLAUDE,
 * and the prompt after `--`. With no tool allowed it gets none at all: no
 * built-in tool and no MCP server. `stdinFile` is fed to claude's stdin by sh, so a long
 * transcript never goes through the arguments.
 */
export function claudePrintCommand({ prompt, allowedTools = [], stdinFile = null }) {
  const envArgs = [
    "-u", "HC_TERMINAL_ID",
    ...RECORDING_CLAUDE, "-p", "--output-format", "json", "--no-session-persistence", "--permission-mode", "dontAsk",
    ...(allowedTools.length > 0 ? ["--allowedTools", ...allowedTools] : ["--tools", "", "--strict-mcp-config"]),
    "--disallowedTools", ...NEVER_ALLOWED,
    "--", prompt,
  ];
  if (!stdinFile) return ["env", envArgs];
  return ["sh", ["-c", 'exec "$@" < "$0"', stdinFile, "env", ...envArgs]];
}

const firstLine = (text) => String(text ?? "").split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";

/** The answer's text from exec's result ({ code, stdout, stderr }); throws a French reason. */
export function printedResult({ code, stdout, stderr }) {
  let answer = null;
  try {
    answer = JSON.parse(stdout);
  } catch {}
  if (!answer || typeof answer !== "object") {
    const detail = firstLine(stderr) || firstLine(stdout);
    throw new Error(detail ? `claude -p a échoué : ${detail}` : `claude -p a échoué (code ${code})`);
  }
  if (answer.is_error || typeof answer.result !== "string") {
    const detail = firstLine(answer.result) || answer.subtype || `code ${code}`;
    throw new Error(`claude -p a échoué : ${detail}`);
  }
  return answer.result;
}
