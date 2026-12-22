import { test } from "node:test";
import assert from "node:assert/strict";
import { unplannedMeeting } from "../../mods/benni-cockpit/agenda.js";
import { startRecording, stopRecording, recordingEnded } from "../../mods/benni-cockpit/recording.js";
import { fichePrompt, newMeetingDocument } from "../../mods/benni-cockpit/fiche.js";

const NOW = Date.parse("2026-12-10T13:02:00Z"); // 14:02 in Paris
const MINUTE = 60000;

test("an unplanned meeting starts now, with no event, no participant and no end yet", () => {
  const meeting = unplannedMeeting({ suffix: "a1b2c3", title: "  Point imprévu ", now: NOW });
  assert.deepEqual(meeting, {
    outlookId: null, meetingId: "nl-20261210-a1b2c3", title: "Point imprévu", start: "2026-12-10T13:02:00.000Z", end: null,
    organizer: null, participants: [], link: null,
  });
  assert.equal(unplannedMeeting({ suffix: "x", title: "", now: NOW }).title, "Réunion non prévue · 14:02");
});

test("its end is the moment its capture stops or ends; an agenda end is kept", () => {
  const meeting = unplannedMeeting({ suffix: "a1b2c3", title: "x", now: NOW });
  const started = startRecording([], { id: "c", meeting, source: "presentiel" }, NOW);
  assert.equal(stopRecording(started, "c", NOW + 30 * MINUTE)[0].meeting.end, "2026-12-10T13:32:00.000Z");
  assert.equal(recordingEnded(started, "c", "fin", NOW + 5 * MINUTE)[0].meeting.end, "2026-12-10T13:07:00.000Z");
  const planned = { ...meeting, outlookId: "o", end: "2026-12-10T14:00:00.000Z" };
  const plannedChains = startRecording([], { id: "p", meeting: planned, source: "presentiel" }, NOW);
  assert.equal(stopRecording(plannedChains, "p", NOW + MINUTE)[0].meeting.end, planned.end);
});

test("its fiche says it was off the agenda, and its document is libre", () => {
  const meeting = { ...unplannedMeeting({ suffix: "a1b2c3", title: "Point imprévu", now: NOW }), end: "2026-12-10T13:32:00.000Z" };
  assert.match(fichePrompt({ consigne: "c", meeting, recordedMs: 30 * MINUTE }), /Réunion non prévue : « Point imprévu », commencée à 14:02, hors agenda/);
  const document = newMeetingDocument(meeting, "2026-12-10T13:40:00.000Z");
  assert.equal(document.id, "nl-20261210-a1b2c3");
  assert.equal(document.libre, true);
  assert.equal(document.evenement_id, null);
  assert.equal(document.fin, "2026-12-10T13:32:00.000Z");
  assert.deepEqual(document.participants, []);
});
