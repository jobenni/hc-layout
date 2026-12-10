// What the recording surfaces of the Cockpit say: the panel's strips, the mic button, the meeting
// picker and the fiche window's header, from the chains the worker publishes in
// shared("benni.cockpit.recording") and the day's meetings in shared("benni.cockpit.agenda").
// Days and times follow Europe/Paris, like the agenda. Plain values in and out.

import { parisClock, parisDay } from "./agenda.js";
import { ALREADY_RECORDING } from "./recording.js";

const MINUTE = 60000;

const two = (n) => String(n).padStart(2, "0");

/** A length: « < 1 min », « 12 min », « 1 h 04 ». */
export function lengthText(ms) {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${two(minutes % 60)}`;
}

/** The time since a recording started: « à l'instant » in its first minute, else as lengthText. */
export const sinceText = (ms) => (ms < MINUTE ? "à l'instant" : lengthText(ms));

const SOURCE_LABELS = { presentiel: "Présentiel · micro", teams: "Appel Teams · micro + Mac" };

/** The Paris wall time « 14:02 » of instant `ms`. */
const clockOf = (ms) => parisClock(new Date(ms).toISOString());

/** A reason as the end of a sentence: trimmed, with one final period. */
const sentence = (reason) => `${String(reason ?? "").trim().replace(/\.+$/, "")}.`;

const DRAFT_TO_COME = { mark: "pending", text: "Rédaction de la fiche" };
const TRANSCRIBED = { mark: "done", text: "Transcription · audio supprimé" };
const AUDIO_GOES = "L'audio est supprimé dès la transcription finie.";

const recordedLine = (chain) => ({ mark: "done", text: chain.recordedMs === null || chain.recordedMs === undefined ? "Enregistré" : `Enregistré · ${lengthText(chain.recordedMs)}` });

/** A stopped recording's steps: recorded, transcribed, drafted (design §12.4). */
const checklist = (chain, transcription, draft, note) => ({
  kind: "checklist",
  title: chain.meeting.title,
  time: parisClock(chain.meeting.start),
  lines: [recordedLine(chain), transcription, draft],
  note,
  buttons: [],
  menu: ["abandon"],
});

const failedChecklist = (chain, transcription, draft, note) => ({ ...checklist(chain, transcription, draft, note), buttons: ["retry", "abandon"], menu: [] });

const STRIPS = {
  recording: (chain, now) => ({
    title: chain.meeting.title,
    detail: `${SOURCE_LABELS[chain.source] ?? chain.source} · depuis ${clockOf(chain.startedAt)} · ${sinceText(now - chain.startedAt)}`,
    buttons: ["stop"],
    menu: ["abandon"],
  }),
  queued: (chain) => checklist(chain, { mark: "pending", text: "En file : une transcription à la fois." }, DRAFT_TO_COME, AUDIO_GOES),
  transcribing: (chain) => checklist(chain, { mark: "running", text: "Transcription locale…" }, DRAFT_TO_COME, AUDIO_GOES),
  drafting: (chain) => checklist(chain, TRANSCRIBED, { mark: "running", text: "Rédaction de la fiche…" }, null),
  "transcription-failed": (chain) => failedChecklist(chain,
    { mark: "failed", text: "Transcription locale", error: `Transcription impossible : ${sentence(chain.error)}` }, DRAFT_TO_COME, "L'audio est gardé jusqu'à ton choix."),
  "draft-failed": (chain) => failedChecklist(chain,
    TRANSCRIBED, { mark: "failed", text: "Rédaction de la fiche", error: `Rédaction impossible : ${sentence(chain.error)}` }, "Le transcript est gardé jusqu'à ton choix."),
  interrupted: (chain) => ({
    title: chain.meeting.title,
    notice: [`L'enregistrement s'est arrêté : ${sentence(chain.error)}`, typeof chain.recordedMs === "number" ? `${lengthText(chain.recordedMs)} captées.` : null].filter(Boolean).join(" "),
    buttons: ["transcribe", "abandon"],
    menu: [],
  }),
  ready: (chain) => ({ title: chain.meeting.title, text: "Fiche prête", buttons: ["review"], menu: [] }),
  sending: (chain) => ({ title: chain.meeting.title, text: "Envoi de la fiche…", buttons: [], menu: [] }),
  failed: (chain) => ({
    title: chain.meeting.title, text: "Fiche non envoyée", error: chain.error, buttons: ["retry"], menu: ["review", "mark-sent", "abandon"],
  }),
};

/**
 * What a chain's strip in the panel shows: its `kind` (the look), texts, `buttons` and `menu`
 * entries (the actions the panel wires: stop, abandon, transcribe, retry, review, mark-sent).
 */
export function chainStrip(chain, now) {
  const strip = STRIPS[chain.state];
  return strip ? { kind: chain.state, chainId: chain.id, ...strip(chain, now) } : null;
}

const STRIPS_SHOWN = 2;

/**
 * The chain ids whose strips show, the recording first, then the others oldest first: at most
 * two unless `opened`; the rest fold into one line, `foldText`.
 */
export function stripOrder(chains, { opened }) {
  const ordered = [...chains].sort((a, b) => (b.state === "recording") - (a.state === "recording") || a.startedAt - b.startedAt).map((chain) => chain.id);
  const shown = opened ? ordered : ordered.slice(0, STRIPS_SHOWN);
  const folded = ordered.length - shown.length;
  return { shown, folded, foldText: folded > 0 ? `+${folded} fiche${folded > 1 ? "s" : ""} en cours` : null };
}

/** The header's mic button: null off macOS; disabled while a recording runs (one microphone). */
export function micButton(chains, platform) {
  if (platform !== "macos") return null;
  const recording = chains.some((chain) => chain.state === "recording");
  return { disabled: recording, tooltip: recording ? ALREADY_RECORDING : "Enregistrer une réunion" };
}

// The states whose fiche the review window shows, the most urgent first.
const REVIEWABLE = ["failed", "ready", "sending"];

/**
 * The chain the review window opens on: `wanted` when it has a fiche to show, else the first
 * failed write, else the first fiche ready, else one being sent; null when none has a fiche.
 */
export function chainToReview(chains, wanted) {
  const asked = chains.find((chain) => chain.id === wanted);
  if (asked && REVIEWABLE.includes(asked.state)) return asked.id;
  for (const state of REVIEWABLE) {
    const first = chains.filter((chain) => chain.state === state).sort((a, b) => a.startedAt - b.startedAt)[0];
    if (first) return first.id;
  }
  return null;
}

const people = (count) => (count === 0 ? "Aucun participant" : `${count} participant${count > 1 ? "s" : ""}`);
const participantsOf = (meeting) => (Array.isArray(meeting.participants) ? meeting.participants.length : 0);

/**
 * The picker's rows for agenda.js' meetings at `now`: Paris start time, length, participants and,
 * for one to come, how soon it starts (« dans 1 h 58 »); `inProgress` and `past` for their looks.
 */
export function pickerRows(meetings, now) {
  return meetings.map((meeting) => {
    const start = Date.parse(meeting.start);
    const end = Date.parse(meeting.end);
    const soon = start > now ? ` · dans ${lengthText(Math.ceil((start - now) / MINUTE) * MINUTE)}` : "";
    return {
      meetingId: meeting.meetingId,
      time: parisClock(meeting.start),
      title: meeting.title,
      duration: lengthText(end - start),
      detail: `${people(participantsOf(meeting))}${soon}`,
      inProgress: start <= now && now < end,
      past: end <= now,
    };
  });
}

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const SHORT_WEEKDAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const SHORT_MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

// French writes the first day of a month « 1er ».
const dateParts = (ymd) => {
  const [year, month, day] = ymd.split("-").map(Number);
  return { weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), month: month - 1, day: day === 1 ? "1er" : String(day) };
};

/** « Aujourd'hui · jeudi 10 décembre » for Paris day `day` ("YYYY-MM-DD"). */
export function pickerDateLine(day) {
  const { weekday, month, day: date } = dateParts(day);
  return `Aujourd'hui · ${WEEKDAYS[weekday]} ${date} ${MONTHS[month]}`;
}

/** The fiche window's header line: « jeu. 10 déc. · 14:00 · 47 min · 4 participants » (the length when known). */
export function ficheMeta(meeting, recordedMs) {
  const { weekday, month, day } = dateParts(parisDay(Date.parse(meeting.start)));
  const length = typeof recordedMs === "number" ? lengthText(recordedMs) : null;
  return [`${SHORT_WEEKDAYS[weekday]} ${day} ${SHORT_MONTHS[month]}`, parisClock(meeting.start), length, people(participantsOf(meeting))].filter(Boolean).join(" · ");
}

const AGENDA_FRESH_MS = 5 * MINUTE;

/** Whether opening the picker reads the agenda again (shared "benni.cockpit.agenda" `agenda`). */
export function agendaNeedsRead(agenda, now) {
  if (agenda?.state === "reading") return false;
  if (agenda?.state !== "ready" || agenda.day !== parisDay(now)) return true;
  return !(now - (agenda.at ?? 0) < AGENDA_FRESH_MS);
}

const FFMPEG_INSTALL = "brew install ffmpeg";

/** What the picker shows when the worker refused a start (`message`, its French reason). */
export function startProblem(message) {
  const text = String(message ?? "").trim() || "Enregistrement impossible.";
  return { text, copy: text.startsWith("ffmpeg n'est pas installé") ? FFMPEG_INSTALL : null };
}
