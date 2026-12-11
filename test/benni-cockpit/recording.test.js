import { test } from "node:test";
import assert from "node:assert/strict";
import {
  startRecording, stopRecording, nextToTranscribe, startTranscription, transcribed, drafted, validate, writeFailed, retry, sent, markSent,
  transcriptionFailed, draftFailed, recordingEnded, transcribeCaptured, abandon, captureStarted, afterRestart, chainsSignal, writeKey, chainNotice,
  writeStarted, writeAwaitsApproval,
} from "../../mods/benni-cockpit/recording.js";

const MEETING = { meetingId: "ev-0000000000000001", outlookId: "o1", title: "Point hebdo", start: "2026-12-10T13:00:00.000Z", end: "2026-12-10T13:45:00.000Z" };
const T0 = Date.parse("2026-12-10T13:02:00Z");

test("only one recording runs at a time: a second start is refused while the first records", () => {
  const chains = startRecording([], { id: "c1", meeting: MEETING, source: "presentiel" }, T0);
  assert.equal(chains[0].state, "recording");
  assert.throws(() => startRecording(chains, { id: "c2", meeting: MEETING, source: "teams" }, T0 + 1000), { message: "Un enregistrement est déjà en cours" });
  const stopped = stopRecording(chains, "c1", T0 + 60000);
  assert.equal(startRecording(stopped, { id: "c2", meeting: MEETING, source: "teams" }, T0 + 61000).find((c) => c.id === "c2").state, "recording");
});

const recordAndStop = (chains, id, at) => stopRecording(startRecording(chains, { id, meeting: MEETING, source: "presentiel" }, at), id, at + 60000);

test("one transcription at a time: a second stopped recording waits in the queue, oldest first", () => {
  let chains = recordAndStop([], "c1", T0);
  chains = recordAndStop(chains, "c2", T0 + 120000);
  assert.equal(nextToTranscribe(chains), "c1");
  chains = startTranscription(chains, "c1", "t9");
  assert.equal(chains.find((c) => c.id === "c1").state, "transcribing");
  assert.equal(chains.find((c) => c.id === "c2").state, "queued");
  assert.equal(nextToTranscribe(chains), null);
  chains = transcribed(chains, "c1");
  assert.equal(chains.find((c) => c.id === "c1").state, "drafting");
  assert.equal(nextToTranscribe(chains), "c2");
});

test("a transcription ends with its audio deleted, which the chain says", () => {
  let chains = startTranscription(recordAndStop([], "c1", T0), "c1", "t9");
  assert.equal(chains[0].audioDeleted, false);
  chains = transcribed(chains, "c1");
  assert.equal(chains[0].audioDeleted, true);
  assert.equal(chains[0].terminal, null);
});

const readyChain = () => drafted(transcribed(startTranscription(recordAndStop([], "c1", T0), "c1", "t9"), "c1"), "c1");

test("a failed write moves the chain to failed with its reason, and a retry moves it back to sending", () => {
  let chains = validate(readyChain(), "c1");
  assert.equal(chains[0].state, "sending");
  chains = writeFailed(chains, "c1", "version changée");
  assert.equal(chains[0].state, "failed");
  assert.equal(chains[0].error, "version changée");
  chains = retry(chains, "c1", T0 + 999);
  assert.equal(chains[0].state, "sending");
  assert.equal(chains[0].error, "");
});

test("a successful write ends the chain and keeps whether notes were already there; « Marquer comme envoyée » ends a failed one", () => {
  const { chains, chain } = sent(validate(readyChain(), "c1"), "c1", { notesExisted: true });
  assert.deepEqual(chains, []);
  assert.equal(chain.notesExisted, true);
  assert.deepEqual(markSent(writeFailed(validate(readyChain(), "c1"), "c1", "x"), "c1"), []);
});

test("nothing is sent before validation: a draft still being written or a fiche not ready cannot be validated", () => {
  const drafting = transcribed(startTranscription(recordAndStop([], "c1", T0), "c1", "t9"), "c1");
  assert.throws(() => validate(drafting, "c1"), /Étape impossible/);
  assert.throws(() => validate([], "c1"), { message: "Cet enregistrement n'existe plus." });
});

test("a failed transcription keeps its audio and queues again on retry; a failed draft runs again", () => {
  let chains = transcriptionFailed(startTranscription(recordAndStop([], "c1", T0), "c1", "t9"), "c1", "modèle introuvable");
  assert.equal(chains[0].state, "transcription-failed");
  assert.equal(chains[0].audioDeleted, false);
  assert.equal(chains[0].terminal, null);
  chains = retry(chains, "c1", T0 + 5000);
  assert.equal(chains[0].state, "queued");
  assert.equal(chains[0].queuedAt, T0 + 5000);
  chains = draftFailed(transcribed(startTranscription(chains, "c1", "t9"), "c1"), "c1", "délai dépassé");
  assert.deepEqual([chains[0].state, chains[0].error], ["draft-failed", "délai dépassé"]);
  assert.equal(retry(chains, "c1", T0)[0].state, "drafting");
});

test("a capture that ends on its own keeps what it captured, and « Transcrire ce qui a été capté » queues it", () => {
  let chains = startRecording([], { id: "c1", meeting: MEETING, source: "presentiel" }, T0);
  chains = recordingEnded(chains, "c1", "ffmpeg s'est arrêté (code 1)", T0 + 23 * 60000);
  assert.deepEqual([chains[0].state, chains[0].recordedMs, chains[0].error], ["interrupted", 23 * 60000, "ffmpeg s'est arrêté (code 1)"]);
  assert.equal(startRecording(chains, { id: "c2", meeting: MEETING, source: "teams" }, T0).length, 2);
  chains = transcribeCaptured(chains, "c1", T0 + 24 * 60000);
  assert.deepEqual([chains[0].state, chains[0].queuedAt], ["queued", T0 + 24 * 60000]);
});

test("a chain can be abandoned at any step but while its fiche is being written", () => {
  const recording = startRecording([], { id: "c1", meeting: MEETING, source: "presentiel" }, T0);
  assert.deepEqual(abandon(recording, "c1"), []);
  assert.deepEqual(abandon(readyChain(), "c1"), []);
  assert.deepEqual(abandon(writeFailed(validate(readyChain(), "c1"), "c1", "x"), "c1"), []);
  assert.throws(() => abandon(validate(readyChain(), "c1"), "c1"), /Étape impossible/);
});

test("after a restart, a capture or transcription whose terminal still lives goes on; others resume safely", () => {
  const recordingLive = captureStarted(startRecording([], { id: "r1", meeting: MEETING, source: "presentiel" }, T0), "r1", "t1");
  const recordingGone = captureStarted(startRecording([], { id: "r2", meeting: MEETING, source: "presentiel" }, T0), "r2", "t2");
  const transcribingLive = startTranscription(recordAndStop([], "x1", T0), "x1", "t3");
  const transcribingGone = startTranscription(recordAndStop([], "x2", T0 + 1), "x2", "t4");
  const sending = validate(readyChain(), "c1");
  const chains = afterRestart([...recordingLive, ...recordingGone, ...transcribingLive, ...transcribingGone, ...sending], new Set(["t1", "t3"]));
  const stateOf = (id) => chains.find((chain) => chain.id === id);
  assert.equal(stateOf("r1").state, "recording");
  assert.deepEqual([stateOf("r2").state, stateOf("r2").recordedMs], ["interrupted", null]);
  assert.equal(stateOf("x1").state, "transcribing");
  assert.deepEqual([stateOf("x2").state, stateOf("x2").terminal, stateOf("x2").queuedAt], ["queued", null, T0 + 1 + 60000]);
  assert.equal(stateOf("c1").state, "failed");
  assert.match(stateOf("c1").error, /vérifie les notes de la réunion avant de réessayer/);
});

test("a write whose Claude session still lives goes on after a restart; one whose session is gone fails, its terminal let go", () => {
  const writing = writeStarted(validate(readyChain(), "c1"), "c1", { terminal: "t7", sessionId: "s1" }, T0);
  assert.deepEqual([writing[0].state, writing[0].terminal, writing[0].writeSessionId, writing[0].writeStartedAt], ["sending", "t7", "s1", T0]);
  assert.deepEqual(afterRestart(writing, new Set(["t7"])), writing);
  const gone = afterRestart(writing, new Set());
  assert.deepEqual([gone[0].state, gone[0].terminal], ["failed", null]);
});

test("the write's session terminal is let go when the write fails or lands", () => {
  const writing = writeStarted(validate(readyChain(), "c1"), "c1", { terminal: "t7", sessionId: "s1" }, T0);
  assert.equal(writeFailed(writing, "c1", "x")[0].terminal, null);
  assert.equal(sent(writing, "c1", { notesExisted: false }).chain.terminal, null);
  assert.throws(() => writeStarted(readyChain(), "c1", { terminal: "t7", sessionId: "s1" }, T0), /Étape impossible/);
});

test("a write waiting for Johan's approval says so until it fails or starts again", () => {
  const waiting = writeAwaitsApproval(writeStarted(validate(readyChain(), "c1"), "c1", { terminal: "t7", sessionId: "s1" }, T0), "c1");
  assert.deepEqual([waiting[0].state, waiting[0].awaitingApproval], ["sending", true]);
  const failed = writeFailed(waiting, "c1", "x");
  assert.equal(failed[0].awaitingApproval, false);
  assert.equal(retry([{ ...failed[0], awaitingApproval: true }], "c1", T0)[0].awaitingApproval, false);
  assert.equal(afterRestart(waiting, new Set())[0].awaitingApproval, false);
  const again = writeStarted(retry(failed, "c1", T0), "c1", { terminal: "t8", sessionId: "s2" }, T0);
  assert.equal(again[0].awaitingApproval, false);
  assert.throws(() => writeAwaitsApproval(readyChain(), "c1"), /Étape impossible/);
});

test("the tab bar's signal lists each chain's id, state, meeting title and start", () => {
  assert.deepEqual(chainsSignal(readyChain()), [{ id: "c1", state: "ready", meeting: "Point hebdo", startedAt: T0 }]);
});

test("the write's idempotency key survives a restart during the write, and changes after a reported failure", () => {
  const sending = validate(readyChain(), "c1");
  const key = writeKey(sending[0]);
  assert.match(key, /^[A-Za-z0-9_-]{16,128}$/);
  const afterCrash = retry(afterRestart(sending, new Set()), "c1", T0);
  assert.equal(writeKey(afterCrash[0]), key);
  const afterRefusal = retry(writeFailed(sending, "c1", "version changée", { refused: true }), "c1", T0);
  assert.notEqual(writeKey(afterRefusal[0]), key);
});

test("a write that failed without a refusal (no answer, a timeout) keeps its key, since it may have landed", () => {
  const sending = validate(readyChain(), "c1");
  const afterTimeout = retry(writeFailed(sending, "c1", "claude -p a échoué (code 124)"), "c1", T0);
  assert.equal(writeKey(afterTimeout[0]), writeKey(sending[0]));
});

test("each step Johan must see gives one toast, in French, and those he can act on run the review command, which takes no argument", () => {
  const chain = readyChain()[0];
  const review = { name: "benni-cockpit.review" };
  assert.deepEqual(chainNotice("ready", chain), { title: "Fiche prête à relire", body: "Point hebdo · 14:00", level: "info", action: review });
  assert.deepEqual(chainNotice("sent", chain), { title: "Fiche envoyée dans l'artefact", body: "Point hebdo · transcript supprimé", level: "success" });
  assert.deepEqual(chainNotice("write-failed", { ...chain, error: "version changée" }), {
    title: "Fiche non envoyée", body: "version changée · clique pour réessayer", level: "error", action: review,
  });
  assert.deepEqual(chainNotice("transcription-failed", { ...chain, error: "modèle introuvable" }), {
    title: "Transcription impossible", body: "modèle introuvable", level: "error", action: review,
  });
  assert.deepEqual(chainNotice("draft-failed", { ...chain, error: "délai dépassé" }), {
    title: "Rédaction impossible", body: "délai dépassé", level: "error", action: review,
  });
  assert.deepEqual(chainNotice("capture-failed", { ...chain, error: "Input/output error" }), {
    title: "Enregistrement impossible", body: "Input/output error", level: "error", action: { name: "layout.show", args: { id: "cockpit" } },
  });
  for (const notice of ["ready", "sent", "write-failed"].map((kind) => chainNotice(kind, chain))) {
    assert.doesNotMatch(JSON.stringify(notice), /[\u2013\u2014]/);
  }
});
