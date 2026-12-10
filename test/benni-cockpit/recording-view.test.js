import { test } from "node:test";
import assert from "node:assert/strict";
import { lengthText, sinceText, chainStrip, stripOrder, micButton, chainToReview, pickerRows, pickerDateLine, ficheMeta, agendaNeedsRead, startProblem } from "../../mods/benni-cockpit/recording-view.js";

const MINUTE = 60000;

test("a recording's length reads in minutes, then hours and two-digit minutes; under a minute it is « < 1 min »", () => {
  assert.equal(lengthText(0), "< 1 min");
  assert.equal(lengthText(59 * 1000), "< 1 min");
  assert.equal(lengthText(MINUTE), "1 min");
  assert.equal(lengthText(12 * MINUTE + 59 * 1000), "12 min");
  assert.equal(lengthText(59 * MINUTE), "59 min");
  assert.equal(lengthText(60 * MINUTE), "1 h 00");
  assert.equal(lengthText(64 * MINUTE), "1 h 04");
  assert.equal(lengthText(2 * 60 * MINUTE + 30 * MINUTE), "2 h 30");
});

test("the time since a recording started says « à l'instant » in its first minute", () => {
  assert.equal(sinceText(30 * 1000), "à l'instant");
  assert.equal(sinceText(12 * MINUTE), "12 min");
  assert.equal(sinceText(64 * MINUTE), "1 h 04");
});

const MEETING = { meetingId: "ev-0000000000000001", outlookId: "o1", title: "Point hebdo Synovo", start: "2026-12-10T13:00:00.000Z", end: "2026-12-10T13:45:00.000Z", participants: ["a@x.fr", "b@x.fr", "c@x.fr", "d@x.fr"] };
const STARTED = Date.parse("2026-12-10T13:02:00Z"); // 14:02 in Paris
const chain = (fields) => ({
  id: "c1", meeting: MEETING, source: "presentiel", state: "recording", startedAt: STARTED, recordedMs: null, queuedAt: null,
  terminal: null, audioDeleted: false, notesExisted: null, writeAttempt: 0, error: "", ...fields,
});

test("a recording's strip names the meeting, its sound source, its Paris start time and its length, with Arrêter and an abandon in its menu", () => {
  assert.deepEqual(chainStrip(chain({}), STARTED + 12 * MINUTE), {
    kind: "recording", chainId: "c1", title: "Point hebdo Synovo",
    detail: "Présentiel · micro · depuis 14:02 · 12 min", buttons: ["stop"], menu: ["abandon"],
  });
  assert.equal(chainStrip(chain({ source: "teams" }), STARTED + 20 * 1000).detail, "Appel Teams · micro + Mac · depuis 14:02 · à l'instant");
});

test("a stopped recording becomes a checklist: recorded, then the local transcription, then the draft, the audio's fate written below", () => {
  const recorded = { mark: "done", text: "Enregistré · 47 min" };
  const draft = { mark: "pending", text: "Rédaction de la fiche" };
  const audioNote = "L'audio est supprimé dès la transcription finie.";
  const base = { kind: "checklist", chainId: "c1", title: "Point hebdo Synovo", time: "14:00", menu: ["abandon"], buttons: [] };
  assert.deepEqual(chainStrip(chain({ state: "transcribing", recordedMs: 47 * MINUTE }), STARTED), {
    ...base, lines: [recorded, { mark: "running", text: "Transcription locale…" }, draft], note: audioNote,
  });
  assert.deepEqual(chainStrip(chain({ state: "queued", recordedMs: 47 * MINUTE }), STARTED).lines[1], { mark: "pending", text: "En file : une transcription à la fois." });
  assert.deepEqual(chainStrip(chain({ state: "drafting", recordedMs: 47 * MINUTE, audioDeleted: true }), STARTED), {
    ...base, lines: [recorded, { mark: "done", text: "Transcription · audio supprimé" }, { mark: "running", text: "Rédaction de la fiche…" }], note: null,
  });
});

test("a recording of unknown length (Herdr restarted during it) is simply « Enregistré »", () => {
  assert.deepEqual(chainStrip(chain({ state: "queued", recordedMs: null }), STARTED).lines[0], { mark: "done", text: "Enregistré" });
});

test("a failed step shows ✗ with its reason, what is kept until Johan chooses, and Réessayer and Abandonner", () => {
  const failedTranscription = chainStrip(chain({ state: "transcription-failed", recordedMs: 47 * MINUTE, error: "whisper-cli a échoué (code 1)" }), STARTED);
  assert.deepEqual(failedTranscription.lines[1], { mark: "failed", text: "Transcription locale", error: "Transcription impossible : whisper-cli a échoué (code 1)." });
  assert.equal(failedTranscription.note, "L'audio est gardé jusqu'à ton choix.");
  assert.deepEqual(failedTranscription.buttons, ["retry", "abandon"]);
  assert.deepEqual(failedTranscription.menu, []);

  const failedDraft = chainStrip(chain({ state: "draft-failed", recordedMs: 47 * MINUTE, audioDeleted: true, error: "la fiche rédigée est vide." }), STARTED);
  assert.deepEqual(failedDraft.lines[2], { mark: "failed", text: "Rédaction de la fiche", error: "Rédaction impossible : la fiche rédigée est vide." });
  assert.equal(failedDraft.note, "Le transcript est gardé jusqu'à ton choix.");
  assert.deepEqual(failedDraft.buttons, ["retry", "abandon"]);
});

test("a capture that stopped on its own says why and how much was caught, and offers to transcribe it or abandon", () => {
  assert.deepEqual(chainStrip(chain({ state: "interrupted", recordedMs: 23 * MINUTE, error: "le terminal de l'enregistrement a disparu" }), STARTED), {
    kind: "interrupted", chainId: "c1", title: "Point hebdo Synovo",
    notice: "L'enregistrement s'est arrêté : le terminal de l'enregistrement a disparu. 23 min captées.",
    buttons: ["transcribe", "abandon"], menu: [],
  });
  assert.equal(chainStrip(chain({ state: "interrupted", recordedMs: null, error: "Herdr a redémarré pendant l'enregistrement." }), STARTED).notice,
    "L'enregistrement s'est arrêté : Herdr a redémarré pendant l'enregistrement.");
});

test("a drafted fiche waits for Relire; while it is sent nothing can be pressed; a failed write keeps its reason, Réessayer and a menu", () => {
  assert.deepEqual(chainStrip(chain({ state: "ready" }), STARTED), { kind: "ready", chainId: "c1", title: "Point hebdo Synovo", text: "Fiche prête", buttons: ["review"], menu: [] });
  assert.deepEqual(chainStrip(chain({ state: "sending" }), STARTED), { kind: "sending", chainId: "c1", title: "Point hebdo Synovo", text: "Envoi de la fiche…", buttons: [], menu: [] });
  assert.deepEqual(chainStrip(chain({ state: "failed", error: "version changée" }), STARTED), {
    kind: "failed", chainId: "c1", title: "Point hebdo Synovo", text: "Fiche non envoyée", error: "version changée",
    buttons: ["retry"], menu: ["review", "mark-sent", "abandon"],
  });
});

test("the strips put the recording first, then the other chains oldest first; past two, the rest fold into one line unless opened", () => {
  const chains = [
    chain({ id: "c3", state: "ready", startedAt: STARTED + 3 }),
    chain({ id: "c1", state: "transcribing", startedAt: STARTED + 1 }),
    chain({ id: "c4", state: "recording", startedAt: STARTED + 4 }),
    chain({ id: "c2", state: "queued", startedAt: STARTED + 2 }),
  ];
  assert.deepEqual(stripOrder(chains, { opened: false }), { shown: ["c4", "c1"], folded: 2, foldText: "+2 fiches en cours" });
  assert.deepEqual(stripOrder(chains.slice(0, 3), { opened: false }).foldText, "+1 fiche en cours");
  assert.deepEqual(stripOrder(chains, { opened: true }), { shown: ["c4", "c1", "c2", "c3"], folded: 0, foldText: null });
  assert.deepEqual(stripOrder([], { opened: false }), { shown: [], folded: 0, foldText: null });
});

test("a chain in a state this panel does not know draws no strip", () => {
  assert.equal(chainStrip(chain({ state: "plus-tard" }), STARTED), null);
});

test("the mic button exists on macOS only, and waits while a recording runs, earlier fiches not counting", () => {
  assert.equal(micButton([], "windows"), null);
  assert.equal(micButton([], undefined), null);
  assert.deepEqual(micButton([chain({ state: "transcribing" }), chain({ id: "c2", state: "ready" })], "macos"), { disabled: false, tooltip: "Enregistrer une réunion" });
  assert.deepEqual(micButton([chain({ state: "recording" })], "macos"), { disabled: true, tooltip: "Un enregistrement est déjà en cours" });
});

test("the fiche to review is the one asked for when it has a fiche, else the first one waiting, a failed write before a ready one", () => {
  const chains = [
    chain({ id: "c1", state: "transcription-failed", startedAt: 1 }),
    chain({ id: "c2", state: "ready", startedAt: 2 }),
    chain({ id: "c3", state: "failed", startedAt: 3 }),
    chain({ id: "c4", state: "sending", startedAt: 4 }),
  ];
  assert.equal(chainToReview(chains, "c2"), "c2");
  assert.equal(chainToReview(chains, "c4"), "c4");
  assert.equal(chainToReview(chains, "c1"), "c3");
  assert.equal(chainToReview(chains, null), "c3");
  assert.equal(chainToReview(chains.slice(0, 2), "gone"), "c2");
  assert.equal(chainToReview([chain({ state: "drafting" })], "c1"), null);
});

const meeting = (title, startIso, endIso, participants) => ({ meetingId: `ev-${title}`, title, start: startIso, end: endIso, participants });

test("the picker lists the day's meetings with their Paris time, length and participants; the one under way says « en cours », later ones how soon, past ones are marked past", () => {
  const now = Date.parse("2026-12-10T13:02:00Z"); // 14:02 in Paris
  const rows = pickerRows([
    meeting("Daily", "2026-12-10T08:30:00Z", "2026-12-10T09:00:00Z", ["a", "b", "c", "d", "e", "f"]),
    meeting("Point hebdo", "2026-12-10T13:00:00Z", "2026-12-10T13:45:00Z", ["a", "b", "c", "d"]),
    meeting("1:1 Sophie", "2026-12-10T15:00:00Z", "2026-12-10T15:30:00Z", ["s"]),
    meeting("Atelier", "2026-12-10T16:00:00Z", "2026-12-10T17:30:00Z", []),
  ], now);
  assert.deepEqual(rows, [
    { meetingId: "ev-Daily", time: "09:30", title: "Daily", duration: "30 min", detail: "6 participants", inProgress: false, past: true },
    { meetingId: "ev-Point hebdo", time: "14:00", title: "Point hebdo", duration: "45 min", detail: "4 participants", inProgress: true, past: false },
    { meetingId: "ev-1:1 Sophie", time: "16:00", title: "1:1 Sophie", duration: "30 min", detail: "1 participant · dans 1 h 58", inProgress: false, past: false },
    { meetingId: "ev-Atelier", time: "17:00", title: "Atelier", duration: "1 h 30", detail: "Aucun participant · dans 2 h 58", inProgress: false, past: false },
  ]);
});

test("the picker's date line names today in French", () => {
  assert.equal(pickerDateLine("2026-12-10"), "Aujourd'hui · jeudi 10 décembre");
  assert.equal(pickerDateLine("2027-03-01"), "Aujourd'hui · lundi 1er mars");
});

test("the fiche window's header gives the meeting's short date, Paris time, recorded length and participants", () => {
  assert.equal(ficheMeta(MEETING, 47 * MINUTE), "jeu. 10 déc. · 14:00 · 47 min · 4 participants");
  assert.equal(ficheMeta({ ...MEETING, participants: ["a"] }, null), "jeu. 10 déc. · 14:00 · 1 participant");
  assert.equal(ficheMeta({ ...MEETING, start: "2027-03-01T09:00:00.000Z" }, null), "lun. 1er mars · 10:00 · 4 participants");
});

test("opening the picker reads the agenda again unless today's was read in the last 5 minutes or a read runs", () => {
  const now = Date.parse("2026-12-10T13:02:00Z");
  assert.equal(agendaNeedsRead(null, now), true);
  assert.equal(agendaNeedsRead({ day: "2026-12-10", state: "ready", at: now - 4 * MINUTE }, now), false);
  assert.equal(agendaNeedsRead({ day: "2026-12-10", state: "ready", at: now - 6 * MINUTE }, now), true);
  assert.equal(agendaNeedsRead({ day: "2026-12-09", state: "ready", at: now - MINUTE }, now), true);
  assert.equal(agendaNeedsRead({ day: "2026-12-10", state: "reading", at: null }, now), false);
  assert.equal(agendaNeedsRead({ day: "2026-12-10", state: "failed", at: null }, now), true);
});

test("a start the worker refused shows its reason; a missing ffmpeg also offers to copy its install command", () => {
  assert.deepEqual(startProblem("ffmpeg n'est pas installé. brew install ffmpeg"), { text: "ffmpeg n'est pas installé. brew install ffmpeg", copy: "brew install ffmpeg" });
  assert.deepEqual(startProblem("Périphérique « micro + Mac » introuvable parmi les entrées audio de ce Mac."), { text: "Périphérique « micro + Mac » introuvable parmi les entrées audio de ce Mac.", copy: null });
  assert.deepEqual(startProblem(""), { text: "Enregistrement impossible.", copy: null });
});
