// The person's settings (Settings in protocol.d.ts), over their defaults.

import { EFFORTS, RUNTIME_MODES, oneOf, yesOrNo } from "./checked.js";
import { readJson, statePath, writeJson } from "./files.js";

const SETTINGS_FILE = statePath("settings.json");
const DEFAULTS = {
  defaultModel: null,
  defaultEffort: "high",
  defaultRuntimeMode: "auto",
  newThreadIn: "checkout",
  worktreesFolder: "~/.herdr/worktrees",
  settleAfterDays: 7,
  settleWhenMerged: true,
  resumeAtReset: false,
  snoozeUntilReset: false,
  details: { visible: {}, order: [] },
  confirmDelete: true,
  suggestNextMessage: false,
  fallbackModel: null,
  compactIdleAfterMinutes: null,
  keepAwake: true,
  gitFetchMinutes: null,
  agentThreadsEach: 10,
  agentThreadsDepth: 2,
};

const from = (allowed) => (value, name) => oneOf(value, allowed, name);
const wholeFrom = (least, most) => (value, name) => { if (!Number.isInteger(value) || value < least || value > most) throw new Error(`${name} : un nombre de ${least} à ${most} est attendu`); };
const orNone = (check) => (value, name) => { if (value !== null) check(value, name); };
const modelOrNone = orNone((value, name) => { if (!/^[A-Za-z0-9][\w.:[\]/-]*$/.test(value)) throw new Error(`${name} : modèle illisible`); });
const CHOICES = {
  defaultEffort: from(EFFORTS), defaultRuntimeMode: from(RUNTIME_MODES), newThreadIn: from(["checkout", "worktree"]),
  settleWhenMerged: yesOrNo, resumeAtReset: yesOrNo, snoozeUntilReset: yesOrNo, confirmDelete: yesOrNo,
  suggestNextMessage: yesOrNo, fallbackModel: modelOrNone, compactIdleAfterMinutes: orNone(wholeFrom(5, 1440)),
  keepAwake: yesOrNo, gitFetchMinutes: orNone(wholeFrom(1, 1440)),
  agentThreadsEach: wholeFrom(0, 50), agentThreadsDepth: wholeFrom(0, 5),
};

export class SettingsStore {
  value = DEFAULTS;

  async load() {
    this.value = { ...DEFAULTS, ...await readJson(SETTINGS_FILE, {}) };
  }

  async change(change) {
    const known = Object.entries(change).filter(([name, value]) => name in DEFAULTS && value !== undefined);
    for (const [name, value] of known) CHOICES[name]?.(value, name);
    this.value = { ...this.value, ...Object.fromEntries(known) };
    await writeJson(SETTINGS_FILE, this.value);
    return this.value;
  }
}
