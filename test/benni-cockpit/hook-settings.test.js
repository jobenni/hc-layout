import { test } from "node:test";
import assert from "node:assert/strict";
import { hasCockpitHook, hookCommand, withCockpitHook, settingsWithHookText, settingsHookState, backupPathOf, CLAUDE_SETTINGS_LIST, settingsPathsOf, homeRelative } from "../../mods/benni-cockpit/hook-settings.js";

const APP_DIR = "/Users/johan/.config/herdr-app";

const herdrEntry = {
  matcher: "^(startup|resume|clear|compact|fork)$",
  hooks: [{ type: "command", command: "bash '/Users/johan/.claude/hooks/herdr-agent-state.sh' session", timeout: 10 }],
};
const rexEntry = {
  hooks: [{ type: "command", command: "/bin/sh -c 'rex __internal session-start --agent claude 2>/dev/null || true'", timeout: 5 }],
};

function settingsOfJohan() {
  return {
    model: "opus",
    permissions: { allow: ["Bash(git status:*)"] },
    hooks: {
      SessionStart: [herdrEntry, rexEntry],
      Stop: [{ hooks: [{ type: "command", command: "afplay /System/Library/Sounds/Glass.aiff" }] }],
    },
  };
}

test("the hook command runs the script of the app folder and never fails the session", () => {
  assert.equal(
    hookCommand(APP_DIR),
    `/bin/sh -c 'python3 -I "$0" 2>/dev/null || true' '/Users/johan/.config/herdr-app/benni/bin/cockpit-session-start.py'`,
  );
});

test("the entry is added beside the existing SessionStart entries and the other keys stay", () => {
  const before = settingsOfJohan();
  const after = withCockpitHook(before, APP_DIR);

  assert.deepEqual(after.hooks.SessionStart.slice(0, 2), [herdrEntry, rexEntry]);
  assert.deepEqual(after.hooks.SessionStart[2], {
    matcher: "^(startup|resume|clear|compact)$",
    hooks: [{ type: "command", timeout: 5, command: hookCommand(APP_DIR) }],
  });
  assert.deepEqual(after.hooks.Stop, before.hooks.Stop);
  assert.equal(after.model, "opus");
  assert.deepEqual(after.permissions, { allow: ["Bash(git status:*)"] });
  assert.deepEqual(before, settingsOfJohan(), "the settings given are left as they were");
});

test("adding the entry twice changes nothing", () => {
  const once = withCockpitHook(settingsOfJohan(), APP_DIR);
  assert.deepEqual(withCockpitHook(once, APP_DIR), once);
});

test("settings without hooks get one SessionStart entry", () => {
  const after = withCockpitHook({}, APP_DIR);
  assert.equal(after.hooks.SessionStart.length, 1);
  assert.equal(hasCockpitHook(after), true);
});

test("only settings holding the cockpit entry say they have it", () => {
  assert.equal(hasCockpitHook(settingsOfJohan()), false);
  assert.equal(hasCockpitHook({}), false);
  assert.equal(hasCockpitHook(withCockpitHook(settingsOfJohan(), APP_DIR)), true);
});

test("a SessionStart that is not a list is refused rather than replaced", () => {
  assert.throws(() => withCockpitHook({ hooks: { SessionStart: { broken: true } } }, APP_DIR), /SessionStart/);
});

test("installing into a settings file's text gives the new text, 2-space JSON ending with a newline", () => {
  const text = `${JSON.stringify(settingsOfJohan(), null, 2)}\n`;
  const result = settingsWithHookText(text, APP_DIR);

  assert.equal(result.state, "installed");
  assert.ok(result.text.endsWith("}\n"));
  const written = JSON.parse(result.text);
  assert.equal(hasCockpitHook(written), true);
  assert.deepEqual(written.hooks.SessionStart.slice(0, 2), [herdrEntry, rexEntry]);
  assert.equal(written.model, "opus");
});

test("a settings file that already has the entry, does not parse or has an odd SessionStart is never rewritten", () => {
  const installed = `${JSON.stringify(withCockpitHook(settingsOfJohan(), APP_DIR), null, 2)}\n`;
  assert.deepEqual(settingsWithHookText(installed, APP_DIR), { state: "already" });
  assert.deepEqual(settingsWithHookText("{ \"model\": ", APP_DIR), { state: "refused", reason: "JSON illisible, rien n'a été écrit" });
  assert.deepEqual(settingsWithHookText("[1, 2]", APP_DIR), { state: "refused", reason: "JSON illisible, rien n'a été écrit" });
  assert.deepEqual(settingsWithHookText(JSON.stringify({ hooks: { SessionStart: {} } }), APP_DIR), {
    state: "refused",
    reason: "hooks.SessionStart n'est pas une liste, rien n'a été écrit",
  });
});

test("a settings file's hook state says installed, not installed, or why it cannot be read", () => {
  assert.deepEqual(settingsHookState(JSON.stringify(withCockpitHook(settingsOfJohan(), APP_DIR))), { installed: true, error: null });
  assert.deepEqual(settingsHookState(JSON.stringify(settingsOfJohan())), { installed: false, error: null });
  assert.deepEqual(settingsHookState("{"), { installed: false, error: "JSON illisible" });
  assert.deepEqual(settingsHookState(null), { installed: false, error: "fichier introuvable" });
});

test("the backup sits beside the file, named after the day in local time", () => {
  assert.equal(backupPathOf("/Users/johan/.claude/settings.json", new Date(2026, 11, 10, 23, 59)), "/Users/johan/.claude/settings.json.bak-cockpit-20261210");
  assert.equal(backupPathOf("/x/settings.json", new Date(2027, 0, 5, 0, 1)), "/x/settings.json.bak-cockpit-20270105");
});

test("the Claude settings files are every ~/.claude and ~/.claude-* folder holding a settings.json", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const home = mkdtempSync(`${tmpdir()}/cockpit-home-`);
  for (const dir of [".claude", ".claude-synovo", ".claude-empty", ".claudette"]) mkdirSync(`${home}/${dir}`);
  for (const dir of [".claude", ".claude-synovo", ".claudette"]) writeFileSync(`${home}/${dir}/settings.json`, "{}");
  const stdout = execFileSync("sh", ["-c", CLAUDE_SETTINGS_LIST], { env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8" });

  assert.deepEqual(settingsPathsOf(stdout), [`${home}/.claude/settings.json`, `${home}/.claude-synovo/settings.json`]);
});

test("a path under the home folder is shown with ~", () => {
  assert.equal(homeRelative("/Users/johan/.claude/settings.json", "/Users/johan"), "~/.claude/settings.json");
  assert.equal(homeRelative("/etc/claude/settings.json", "/Users/johan"), "/etc/claude/settings.json");
  assert.equal(homeRelative("/Users/johanna/x", "/Users/johan"), "/Users/johanna/x");
});
