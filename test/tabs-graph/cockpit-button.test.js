import { test } from "node:test";
import assert from "node:assert/strict";
import { cockpitButtonState } from "../../mods/tabs-graph/cockpit-button.js";

test("the Cockpit button counts the agents waiting and says it in its tooltip, with the shortcut of the platform", () => {
  assert.deepEqual(cockpitButtonState({ needsYou: 2, others: 0, chains: [] }, "macos"), { waiting: 2, otherWaits: false, tooltip: "Cockpit · 2 agents t'attendent · ⌘⇧K" });
  assert.deepEqual(cockpitButtonState({ needsYou: 1, others: 0, chains: [] }, "macos"), { waiting: 1, otherWaits: false, tooltip: "Cockpit · 1 agent t'attend · ⌘⇧K" });
  assert.deepEqual(cockpitButtonState({ needsYou: 0, others: 0, chains: [] }, "windows"), { waiting: 0, otherWaits: false, tooltip: "Cockpit · Ctrl+Maj+K" });
  assert.deepEqual(cockpitButtonState(undefined, undefined), { waiting: 0, otherWaits: false, tooltip: "Cockpit · Ctrl+Maj+K" });
  assert.deepEqual(cockpitButtonState({ needsYou: "x" }, "macos"), { waiting: 0, otherWaits: false, tooltip: "Cockpit · ⌘⇧K" });
});

test("other waits show as the accent dot only while no agent waits", () => {
  assert.deepEqual(cockpitButtonState({ needsYou: 0, others: 1, chains: [] }, "macos"), { waiting: 0, otherWaits: true, tooltip: "Cockpit · 1 chose à voir · ⌘⇧K" });
  assert.deepEqual(cockpitButtonState({ needsYou: 0, others: 3, chains: [] }, "macos"), { waiting: 0, otherWaits: true, tooltip: "Cockpit · 3 choses à voir · ⌘⇧K" });
  assert.equal(cockpitButtonState({ needsYou: 1, others: 3, chains: [] }, "macos").otherWaits, false);
});
