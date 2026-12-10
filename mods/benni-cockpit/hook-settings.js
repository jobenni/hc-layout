// The Cockpit's SessionStart entry in a Claude Code settings.json: the script it runs lives in
// <appDir>/benni/bin/, where a mod update never removes it. Settings or their text in, values out:
// reading and writing the files is the caller's.

export const HOOK_FILE = "cockpit-session-start.py";
const HOOK_PATH_TAIL = `/benni/bin/${HOOK_FILE}`;
const SESSION_SOURCES = "^(startup|resume|clear|compact)$";

const quoteForShell = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

/** `|| true`: a broken hook must never stop a session from starting. */
export function hookCommand(appDir) {
  return `/bin/sh -c 'python3 -I "$0" 2>/dev/null || true' ${quoteForShell(appDir + HOOK_PATH_TAIL)}`;
}

function sessionStartEntries(settings) {
  const entries = settings?.hooks?.SessionStart;
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) throw new Error("hooks.SessionStart n'est pas une liste");
  return entries;
}

export function hasCockpitHook(settings) {
  return sessionStartEntries(settings).some((entry) =>
    (entry?.hooks ?? []).some((hook) => typeof hook?.command === "string" && hook.command.includes(HOOK_PATH_TAIL)),
  );
}

/** The settings with the Cockpit entry after the existing SessionStart entries; unchanged when it is there. */
export function withCockpitHook(settings, appDir) {
  if (hasCockpitHook(settings)) return settings;
  const entry = { matcher: SESSION_SOURCES, hooks: [{ type: "command", timeout: 5, command: hookCommand(appDir) }] };
  return {
    ...settings,
    hooks: { ...settings.hooks, SessionStart: [...sessionStartEntries(settings), entry] },
  };
}

const UNPARSEABLE = "JSON illisible";
const NOTHING_WRITTEN = "rien n'a été écrit";

function parseSettings(text) {
  try {
    const settings = JSON.parse(text);
    return settings !== null && typeof settings === "object" && !Array.isArray(settings) ? settings : null;
  } catch {
    return null;
  }
}

/** { installed, error } for a settings.json's text (null: the file is gone). */
export function settingsHookState(text) {
  if (text === null) return { installed: false, error: "fichier introuvable" };
  const settings = parseSettings(text);
  if (!settings) return { installed: false, error: UNPARSEABLE };
  try {
    return { installed: hasCockpitHook(settings), error: null };
  } catch (error) {
    return { installed: false, error: error.message };
  }
}

/**
 * The text to write for the Cockpit entry: { state: "installed", text }, { state: "already" }, or
 * { state: "refused", reason } when the file must not be touched.
 */
export function settingsWithHookText(text, appDir) {
  const settings = parseSettings(text);
  if (!settings) return { state: "refused", reason: `${UNPARSEABLE}, ${NOTHING_WRITTEN}` };
  try {
    if (hasCockpitHook(settings)) return { state: "already" };
    return { state: "installed", text: `${JSON.stringify(withCockpitHook(settings, appDir), null, 2)}\n` };
  } catch (error) {
    return { state: "refused", reason: `${error.message}, ${NOTHING_WRITTEN}` };
  }
}

const twoDigits = (n) => String(n).padStart(2, "0");

/** <file>.bak-cockpit-<AAAAMMJJ>, the day in local time. */
export const backupPathOf = (path, date) =>
  `${path}.bak-cockpit-${date.getFullYear()}${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}`;

/** `sh` script listing the settings.json of ~/.claude and of every ~/.claude-* folder, one per line. */
export const CLAUDE_SETTINGS_LIST = `for dir in "$HOME/.claude" "$HOME"/.claude-*; do
  if [ -f "$dir/settings.json" ]; then printf '%s\\n' "$dir/settings.json"; fi
done
`;

export const settingsPathsOf = (stdout) => stdout.split("\n").filter((line) => line.trim() !== "");

export const homeRelative = (path, home) => (path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);
