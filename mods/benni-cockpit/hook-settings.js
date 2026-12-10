// The Cockpit's SessionStart entry in a Claude Code settings.json: the script it runs lives in
// <appDir>/benni/bin/, where a mod update never removes it. Settings in, settings out: reading and
// writing the file is the caller's.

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
