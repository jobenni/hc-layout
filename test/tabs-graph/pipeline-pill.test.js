import { test } from "node:test";
import assert from "node:assert/strict";
import { pipelinePill } from "../../mods/tabs-graph/pipeline-pill.js";

const MINUTE = 60000;
const STARTED = 1_800_000_000_000;
const clockOf = (ms) => (ms === STARTED ? "14:02" : "??:??");
const chain = (id, state, startedAt = STARTED) => ({ id, state, meeting: "Point hebdo Synovo", startedAt });

test("no recording chain, no pill", () => {
  assert.equal(pipelinePill([], STARTED, clockOf), null);
  assert.equal(pipelinePill(undefined, STARTED, clockOf), null);
});

test("a recording shows its minutes in red with a stop button, and its click shows the Cockpit", () => {
  assert.deepEqual(pipelinePill([chain("c1", "recording")], STARTED + 12 * MINUTE, clockOf), {
    chainId: "c1", look: "alert", mark: "recording", text: "12 min", more: null, stop: true, click: "show",
    tooltip: "Enregistrement en cours · Point hebdo Synovo · depuis 14:02",
  });
  assert.equal(pipelinePill([chain("c1", "recording")], STARTED + 30 * 1000, clockOf).text, "< 1 min");
  assert.equal(pipelinePill([chain("c1", "recording")], STARTED + 64 * MINUTE, clockOf).text, "1 h 04");
});

test("each later stage has its own mark and word; a ready or unsent fiche opens the review, the others the Cockpit", () => {
  const pill = (state) => {
    const { look, mark, text, click, stop, tooltip } = pipelinePill([chain("c1", state)], STARTED, clockOf);
    return { look, mark, text, click, stop, tooltip };
  };
  assert.deepEqual(pill("transcribing"), { look: "neutral", mark: "spinner", text: "Transcription", click: "show", stop: false, tooltip: "Transcription · Point hebdo Synovo" });
  assert.deepEqual(pill("drafting"), { look: "neutral", mark: "spinner", text: "Rédaction", click: "show", stop: false, tooltip: "Rédaction · Point hebdo Synovo" });
  assert.deepEqual(pill("queued"), { look: "neutral", mark: "ring", text: "En attente", click: "show", stop: false, tooltip: "En attente · Point hebdo Synovo" });
  assert.deepEqual(pill("sending"), { look: "neutral", mark: "spinner", text: "Envoi…", click: "review", stop: false, tooltip: "Envoi… · Point hebdo Synovo" });
  assert.deepEqual(pill("ready"), { look: "ready", mark: "accent", text: "Fiche prête", click: "review", stop: false, tooltip: "Fiche prête · Point hebdo Synovo" });
  assert.deepEqual(pill("failed"), { look: "alert", mark: "alert", text: "Fiche non envoyée", click: "review", stop: false, tooltip: "Fiche non envoyée · Point hebdo Synovo" });
  assert.deepEqual(pill("transcription-failed"), { look: "alert", mark: "alert", text: "Transcription impossible", click: "show", stop: false, tooltip: "Transcription impossible · Point hebdo Synovo" });
  assert.deepEqual(pill("draft-failed"), { look: "alert", mark: "alert", text: "Rédaction impossible", click: "show", stop: false, tooltip: "Rédaction impossible · Point hebdo Synovo" });
  assert.deepEqual(pill("interrupted"), { look: "alert", mark: "alert", text: "Enregistrement arrêté", click: "show", stop: false, tooltip: "Enregistrement arrêté · Point hebdo Synovo" });
});

test("with several chains the pill follows the most urgent (recording, then a failure, then a ready fiche, then work under way, oldest first) and says how many more", () => {
  const shown = (chains) => {
    const pill = pipelinePill(chains, STARTED, clockOf);
    return [pill.chainId, pill.more];
  };
  assert.deepEqual(shown([chain("a", "ready"), chain("b", "transcribing"), chain("c", "recording")]), ["c", "+2"]);
  assert.deepEqual(shown([chain("a", "ready"), chain("b", "draft-failed")]), ["b", "+1"]);
  assert.deepEqual(shown([chain("a", "queued"), chain("b", "ready")]), ["b", "+1"]);
  assert.deepEqual(shown([chain("a", "queued", STARTED + 1), chain("b", "transcribing", STARTED)]), ["b", "+1"]);
  assert.deepEqual(shown([chain("a", "a-state-from-later")]), ["a", null]);
});
