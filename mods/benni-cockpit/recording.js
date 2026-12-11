// The recording chains: record a meeting, transcribe it locally, draft its fiche with `claude -p`,
// let Johan review it, write it into the artefact. One recording at a time (one microphone) and one
// transcription at a time; earlier chains may wait for review while a new meeting records. Plain
// values in and out: each step takes the list of chains and returns the next one, or throws a
// French reason when it does not apply.
//
// A chain: { id, meeting, source ("presentiel" | "teams"), state, startedAt, recordedMs, queuedAt,
//   terminal (address of its capture, transcription or write session terminal), writeSessionId, writeStartedAt, audioDeleted,
//   notesExisted,
//   writeAttempt (failed writes so far), error }.
// States: recording → queued → transcribing → drafting → ready → sending, then the chain is gone.
//   interrupted: the capture ended on its own, its audio kept until Johan transcribes or abandons;
//   transcription-failed and draft-failed: a step failed, its input kept until a retry or abandon;
//   failed: the write into the artefact failed, the validated fiche kept.

import { parisClock } from "./agenda.js";

export const ALREADY_RECORDING = "Un enregistrement est déjà en cours";
const GONE = "Cet enregistrement n'existe plus.";

/** The chains with a new recording of `meeting` from `source`, started at `now`. */
export function startRecording(chains, { id, meeting, source }, now) {
  if (chains.some((chain) => chain.state === "recording")) throw new Error(ALREADY_RECORDING);
  return [...chains, {
    id, meeting, source, state: "recording", startedAt: now, recordedMs: null, queuedAt: null,
    terminal: null, audioDeleted: false, notesExisted: null, writeAttempt: 0, error: "",
  }];
}

function move(chains, id, from, patch) {
  const chain = chains.find((candidate) => candidate.id === id);
  if (!chain) throw new Error(GONE);
  if (!from.includes(chain.state)) throw new Error(`Étape impossible : l'enregistrement est à l'état ${chain.state}.`);
  return chains.map((candidate) => (candidate.id === id ? { ...candidate, ...patch(chain) } : candidate));
}

// A meeting recorded without an agenda end (agenda.js unplannedMeeting) ends when its capture does.
const endedAt = (meeting, now) => (meeting.end ? meeting : { ...meeting, end: new Date(now).toISOString() });

/** Arrêter: the recording waits for its transcription. */
export const stopRecording = (chains, id, now) => move(chains, id, ["recording"], (chain) => ({
  state: "queued", recordedMs: now - chain.startedAt, queuedAt: now, terminal: null, meeting: endedAt(chain.meeting, now),
}));

/** The chain whose transcription starts now: none while one runs, else the longest queued. */
export function nextToTranscribe(chains) {
  if (chains.some((chain) => chain.state === "transcribing")) return null;
  const queued = chains.filter((chain) => chain.state === "queued").sort((a, b) => a.queuedAt - b.queuedAt);
  return queued[0]?.id ?? null;
}

/** Its transcription runs in terminal `terminal`. */
export const startTranscription = (chains, id, terminal) => move(chains, id, ["queued"], () => ({ state: "transcribing", terminal, error: "" }));

/** The transcript is written and the audio deleted: the fiche is being drafted. */
export const transcribed = (chains, id) => move(chains, id, ["transcribing"], () => ({ state: "drafting", terminal: null, audioDeleted: true, error: "" }));

/** The draft is written: the fiche waits for Johan's review. */
export const drafted = (chains, id) => move(chains, id, ["drafting"], () => ({ state: "ready", error: "" }));

/** « Valider et envoyer »: the only way to « sending »; nothing is written before. */
export const validate = (chains, id) => move(chains, id, ["ready"], () => ({ state: "sending", error: "" }));

/**
 * The write into the artefact failed with `reason`; the validated fiche is kept. Only a write the
 * session said it did not make (`refused`) takes a new idempotency key: any other failure may have
 * landed, so Réessayer sends the same key again.
 */
export const writeFailed = (chains, id, reason, { refused = false } = {}) => move(chains, id, ["sending"], (chain) => ({
  state: "failed", terminal: null, error: reason, awaitingApproval: false, writeAttempt: (chain.writeAttempt ?? 0) + (refused ? 1 : 0),
}));

/** The write's Claude session `sessionId` runs in terminal `terminal` since `now`. */
export const writeStarted = (chains, id, { terminal, sessionId }, now) => move(chains, id, ["sending"], () => ({
  terminal, writeSessionId: sessionId, writeStartedAt: now, awaitingApproval: false,
}));

/** The write's session waits for Johan to approve db_write in its terminal: the fiche window gives way to it. */
export const writeAwaitsApproval = (chains, id) => move(chains, id, ["sending"], () => ({ awaitingApproval: true }));

/**
 * db_write's idempotencyKey for the chain's write: the same until a write is refused, so a write
 * cut by a restart or a timeout and sent again lands once.
 */
export const writeKey = (chain) => `cockpit-write-${chain.id}-${chain.writeAttempt ?? 0}`;

const without = (chains, id) => chains.filter((chain) => chain.id !== id);

/**
 * The fiche is in the artefact: { chains (without it), chain (as it ended, with `notesExisted`:
 * whether the meeting already had notes, the fiche then following them) }.
 */
export function sent(chains, id, { notesExisted }) {
  const ended = move(chains, id, ["sending"], () => ({ terminal: null, notesExisted: Boolean(notesExisted) })).find((chain) => chain.id === id);
  return { chains: without(chains, id), chain: ended };
}

/** « Marquer comme envoyée » after Johan pasted the fiche himself. */
export const markSent = (chains, id) => without(move(chains, id, ["failed"], () => ({})), id);

const RETRIES = {
  "transcription-failed": (now) => ({ state: "queued", queuedAt: now }),
  "draft-failed": () => ({ state: "drafting" }),
  failed: () => ({ state: "sending", awaitingApproval: false }),
};

/** Réessayer: a failed transcription queues again, a failed draft or write runs again. */
export const retry = (chains, id, now) => move(chains, id, Object.keys(RETRIES), (chain) => ({ ...RETRIES[chain.state](now), error: "" }));

/** The transcription failed with `reason`; the audio is kept until Johan retries or abandons. */
export const transcriptionFailed = (chains, id, reason) => move(chains, id, ["transcribing"], () => ({ state: "transcription-failed", terminal: null, error: reason }));

/** The draft failed with `reason`; the transcript is kept. */
export const draftFailed = (chains, id, reason) => move(chains, id, ["drafting"], () => ({ state: "draft-failed", error: reason }));

/** The capture ended without Arrêter (its program died, its terminal went away): what it captured is kept. */
export const recordingEnded = (chains, id, reason, now) => move(chains, id, ["recording"], (chain) => ({
  state: "interrupted", recordedMs: now - chain.startedAt, terminal: null, error: reason, meeting: endedAt(chain.meeting, now),
}));

/** « Transcrire ce qui a été capté ». */
export const transcribeCaptured = (chains, id, now) => move(chains, id, ["interrupted"], () => ({ state: "queued", queuedAt: now, error: "" }));

const ABANDONABLE = ["recording", "interrupted", "queued", "transcribing", "transcription-failed", "drafting", "draft-failed", "ready", "failed"];

/** Abandonner: the chain is gone (its files are deleted by the caller); never while a write runs. */
export const abandon = (chains, id) => without(move(chains, id, ABANDONABLE, () => ({})), id);

/** The capture runs in terminal `terminal`. */
export const captureStarted = (chains, id, terminal) => move(chains, id, ["recording"], () => ({ terminal }));

export const RESTARTED_WHILE_RECORDING = "Herdr a redémarré pendant l'enregistrement.";
export const RESTARTED_WHILE_SENDING = "Herdr a redémarré pendant l'envoi : vérifie les notes de la réunion avant de réessayer.";

/**
 * At the worker's start: a capture or transcription whose terminal is still in `liveTerminals`
 * goes on; a capture without one is interrupted (its length unknown), a transcription without one
 * queues again in its place, and a write whose Claude session is gone fails, since it may have landed.
 * Drafts under way are simply run again.
 */
export function afterRestart(chains, liveTerminals) {
  return chains.map((chain) => {
    const alive = chain.terminal && liveTerminals.has(chain.terminal);
    if (chain.state === "recording" && !alive) return { ...chain, state: "interrupted", terminal: null, recordedMs: null, error: RESTARTED_WHILE_RECORDING };
    if (chain.state === "transcribing" && !alive) return { ...chain, state: "queued", terminal: null };
    if (chain.state === "sending" && !alive) return { ...chain, state: "failed", terminal: null, awaitingApproval: false, error: RESTARTED_WHILE_SENDING };
    return chain;
  });
}

/** The chains as the tab bar reads them in shared("benni.cockpit.signal").chains. */
export const chainsSignal = (chains) => chains.map((chain) => ({ id: chain.id, state: chain.state, meeting: chain.meeting?.title ?? "", startedAt: chain.startedAt }));

const SHOW_COCKPIT = { name: "layout.show", args: { id: "cockpit" } };
// A mod command takes no argument: the recorder names the chain to review in shared() first.
const REVIEW = { name: "benni-cockpit.review" };

const NOTICES = {
  ready: (chain) => ({ title: "Fiche prête à relire", body: `${chain.meeting.title} · ${parisClock(chain.meeting.start)}`, level: "info", action: REVIEW }),
  "approve-write": (chain) => ({ title: "Confirme l'écriture de la fiche", body: `${chain.meeting.title} · réponds « Yes » dans le terminal ouvert`, level: "info" }),
  sent: (chain) => ({ title: "Fiche envoyée dans l'artefact", body: `${chain.meeting.title} · transcript supprimé`, level: "success" }),
  "write-failed": (chain) => ({ title: "Fiche non envoyée", body: `${chain.error} · clique pour réessayer`, level: "error", action: REVIEW }),
  "transcription-failed": (chain) => ({ title: "Transcription impossible", body: chain.error, level: "error", action: REVIEW }),
  "draft-failed": (chain) => ({ title: "Rédaction impossible", body: chain.error, level: "error", action: REVIEW }),
  "capture-failed": (chain) => ({ title: "Enregistrement impossible", body: chain.error, level: "error", action: SHOW_COCKPIT }),
};

/** The toast of event `kind` of `chain` (posted once, when it happens). */
export const chainNotice = (kind, chain) => NOTICES[kind](chain);
