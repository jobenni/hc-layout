// Which Claude session runs in which Herdr terminal, and its name. Claude Code keeps one file per
// running session in <config dir>/sessions/<pid>.json (sessionId, name, nameSource, updatedAt), in
// ~/.claude and every ~/.claude-*; the process's environment holds the terminal Herdr started it
// in (HC_TERMINAL_ID). The worker runs CLAUDE_SESSIONS_SCRIPT on each machine with `sh` and
// publishes what parseClaudeSessions makes of its output in shared(SESSIONS_KEY):
//   { [machineKey]: { [terminal on that machine]: { sessionId, name } } }

export const SESSIONS_KEY = "benni.cockpit.sessions";

// One line per live session started in a Herdr terminal: `<terminal>\t<its sessions file on one line>`.
// The environment comes from /proc on Linux, from `ps eww` on macOS (own processes only, either way).
export const CLAUDE_SESSIONS_SCRIPT = [
  'for dir in "$HOME"/.claude/sessions "$HOME"/.claude-*/sessions; do',
  '  [ -d "$dir" ] || continue',
  '  for file in "$dir"/*.json; do',
  '    [ -f "$file" ] || continue',
  '    pid=${file##*/}; pid=${pid%.json}',
  '    case "$pid" in ""|*[!0-9]*) continue ;; esac',
  '    if [ -r "/proc/$pid/environ" ]; then',
  '      terminal=$(tr "\\000" "\\n" < "/proc/$pid/environ" | sed -n "s/^HC_TERMINAL_ID=//p" | head -n 1)',
  '    else',
  '      terminal=$(ps eww -o command= -p "$pid" 2>/dev/null | tr " " "\\n" | sed -n "s/^HC_TERMINAL_ID=//p" | head -n 1)',
  '    fi',
  '    [ -n "$terminal" ] || continue',
  '    printf "%s\\t%s\\n" "$terminal" "$(tr -d "\\n" < "$file")"',
  '  done',
  'done',
  'exit 0',
].join("\n");

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// A name Claude Code made up from the folder (« hc-layout-05 ») says nothing the row doesn't.
const UNTELLING_NAME_SOURCES = new Set(["derived"]);

function sessionOfLine(line) {
  const tab = line.indexOf("\t");
  if (tab === -1) return null;
  const terminal = line.slice(0, tab);
  let file;
  try {
    file = JSON.parse(line.slice(tab + 1));
  } catch {
    return null;
  }
  if (!SAFE_ID.test(terminal) || typeof file?.sessionId !== "string" || file.sessionId === "") return null;
  const name = typeof file.name === "string" && !UNTELLING_NAME_SOURCES.has(file.nameSource) ? file.name.trim() : "";
  return { terminal, sessionId: file.sessionId, name: name || null, updatedAt: Number(file.updatedAt) || 0 };
}

/** The script's output as { [terminal]: { sessionId, name } }: the most recently updated session of each terminal. */
export function parseClaudeSessions(stdout) {
  const latest = {};
  for (const line of stdout.split("\n")) {
    const session = sessionOfLine(line);
    if (session && !(latest[session.terminal]?.updatedAt > session.updatedAt)) latest[session.terminal] = session;
  }
  return Object.fromEntries(Object.entries(latest).map(([terminal, { sessionId, name }]) => [terminal, { sessionId, name }]));
}
