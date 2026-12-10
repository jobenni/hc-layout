import { test } from "node:test";
import assert from "node:assert/strict";
import { hasCockpitHook, hookCommand, withCockpitHook } from "../../mods/benni-cockpit/hook-settings.js";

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
