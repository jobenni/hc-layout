// The day's meetings, read through `claude -p` and the Microsoft 365 connector, for the recording
// picker: the prompt, the reading of its answer, the default choice. Days and times follow
// Europe/Paris, like the claude.ai artefact. Plain values in and out.

import { meetingIdOf } from "./meeting-id.js";

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;

// Europe/Paris is UTC+1, and UTC+2 from the last Sunday of March to the last Sunday of October,
// both at 01:00 UTC.
const lastSundayUtc = (year, monthIndex) => {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0));
  return Date.UTC(year, monthIndex, lastDay.getUTCDate() - lastDay.getUTCDay(), 1);
};

/** Minutes Paris is ahead of UTC at instant `ms`: 60 or 120. */
export function parisOffsetMinutes(ms) {
  const year = new Date(ms).getUTCFullYear();
  return ms >= lastSundayUtc(year, 2) && ms < lastSundayUtc(year, 9) ? 120 : 60;
}

const ymdOfUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The Paris calendar day of instant `ms`, "YYYY-MM-DD". */
export const parisDay = (ms) => ymdOfUtc(ms + parisOffsetMinutes(ms) * MINUTE);

const two = (n) => String(n).padStart(2, "0");

/** "14:00": the Paris wall time of an ISO instant. */
export function parisClock(iso) {
  const ms = Date.parse(iso);
  const wall = new Date(ms + parisOffsetMinutes(ms) * MINUTE);
  return `${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())}`;
}

/** The UTC instant of a Paris wall time: `ymd` at `minutes` past midnight. */
export function parisWallMs(ymd, minutes) {
  const wall = Date.parse(`${ymd}T00:00:00Z`) + minutes * MINUTE;
  const winter = wall - 60 * MINUTE;
  return parisOffsetMinutes(winter) === 60 ? winter : wall - 120 * MINUTE;
}

// The zones the artefact reads as Paris time (PARIS_RULE_ZONES); any other zone is left out.
const PARIS_ZONES = new Set(["europe/paris", "romance standard time", "w. europe standard time", "central europe standard time", "central european standard time"]);
const UTC_ZONES = new Set(["utc", "etc/utc", "gmt"]);
const OUTLOOK_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

/** The instant of an Outlook { dateTime, timeZone } (the tool's start or end), else NaN. */
export function outlookTimeMs(time) {
  const match = OUTLOOK_DATE_TIME.exec(time?.dateTime ?? "");
  if (!match) return NaN;
  const zone = String(time.timeZone || "UTC").toLowerCase();
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  if (UTC_ZONES.has(zone)) return Date.parse(`${match[1]}T00:00:00Z`) + minutes * MINUTE;
  if (PARIS_ZONES.has(zone)) return parisWallMs(match[1], minutes);
  return NaN;
}

const nextYmd = (ymd) => ymdOfUtc(Date.parse(`${ymd}T00:00:00Z`) + DAY);
const text = (value) => (typeof value === "string" ? value.trim() : "");
const emailOf = (value) => text(value).toLowerCase() || null;

/** The JSON list in the answer's text, which may come with a sentence or a code fence around it. */
function listIn(answer) {
  const from = answer.indexOf("[");
  const to = answer.lastIndexOf("]");
  if (from >= 0 && to > from) {
    try {
      const list = JSON.parse(answer.slice(from, to + 1));
      if (Array.isArray(list)) return list;
    } catch {}
  }
  throw new Error("la réponse ne contient pas de liste de réunions");
}

/**
 * The meetings of Paris day `day` ("YYYY-MM-DD") in agendaPrompt's answer, in start order:
 * [{ outlookId, meetingId, title, start, end (ISO UTC), organizer, participants (emails), link }].
 * Events with no id, a time in an unknown zone, no length, or outside the day are left out, as the
 * artefact does. Throws a French reason when the answer holds no list.
 */
export function parseAgenda(answer, day) {
  const dayStart = parisWallMs(day, 0);
  const dayEnd = parisWallMs(nextYmd(day), 0);
  const seen = new Set();
  const meetings = [];
  for (const entry of listIn(String(answer ?? ""))) {
    const outlookId = entry && typeof entry.id === "string" ? entry.id : "";
    if (!outlookId || seen.has(outlookId)) continue;
    const start = outlookTimeMs(entry.debut);
    const end = outlookTimeMs(entry.fin);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start || end <= dayStart || start >= dayEnd) continue;
    seen.add(outlookId);
    meetings.push({
      outlookId,
      meetingId: meetingIdOf(outlookId),
      title: text(entry.titre) || "(sans objet)",
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      organizer: emailOf(entry.organisateur),
      participants: [...new Set((Array.isArray(entry.participants) ? entry.participants : []).map(emailOf).filter(Boolean))],
      link: text(entry.lien) || null,
    });
  }
  return meetings.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/**
 * A meeting no agenda holds, recorded from now: the artefact's free note id (nouvelleNoteLibre:
 * « nl-YYYYMMDD-<suffix> », the Paris day), no Outlook event, no participant, its end set when the
 * recording stops (recording.js). A blank title becomes « Réunion non prévue · 14:02 ».
 */
export function unplannedMeeting({ suffix, title, now }) {
  const start = new Date(now).toISOString();
  return {
    outlookId: null, meetingId: `nl-${parisDay(now).replace(/-/g, "")}-${suffix}`, title: text(title) || `Réunion non prévue · ${parisClock(start)}`,
    start, end: null, organizer: null, participants: [], link: null,
  };
}

const SOON_MS = 15 * MINUTE;

/**
 * The meeting the picker selects first: the one in progress at `now` (the latest started when
 * several are), else the next one starting within 15 minutes, else null.
 */
export function defaultMeeting(meetings, now) {
  const startOf = (meeting) => Date.parse(meeting.start);
  const inProgress = meetings.filter((meeting) => startOf(meeting) <= now && now < Date.parse(meeting.end));
  if (inProgress.length > 0) return inProgress.reduce((latest, meeting) => (startOf(meeting) > startOf(latest) ? meeting : latest));
  const soon = meetings.filter((meeting) => startOf(meeting) > now && startOf(meeting) - now <= SOON_MS);
  return soon.reduce((first, meeting) => (first === null || startOf(meeting) < startOf(first) ? meeting : first), null);
}

/** The only tools the agenda step may call (names as `claude -p` showed them on 2026-12-10). */
export const AGENDA_TOOLS = [
  "ToolSearch",
  "mcp__claude_ai_Microsoft_365__outlook_calendar_search",
  "mcp__claude_ai_Microsoft_365__get_me",
];

const frenchDate = (ymd) => ymd.split("-").reverse().join("/");
const previousYmd = (ymd) => ymdOfUtc(Date.parse(`${ymd}T00:00:00Z`) - DAY);

/** The date line the artefact puts at the top of its prompts. */
export const dateLine = (day) => `Date du jour : ${frenchDate(day)} (${day}). Fuseau : Europe/Paris.`;

/**
 * The prompt of the agenda step for Paris day `day`: the artefact's calendar call (a window of one
 * day on each side, pages followed), events copied as the tool gives them, JSON only. parseAgenda
 * then keeps the day's events.
 */
export function agendaPrompt(day) {
  const from = `${previousYmd(day)}T00:00:00Z`;
  const to = `${nextYmd(nextYmd(day))}T00:00:00Z`;
  return [
    dateLine(day),
    "Réponds sans inventer de faits. Lecture seule : n'écris, n'envoie et ne modifie rien.",
    `Avec l'outil outlook_calendar_search du connecteur Microsoft 365, lis les événements de l'agenda : query "*", afterDateTime ${from}, beforeDateTime ${to}, limit 25. Tant que la réponse indique moreResults vrai, relis avec offset égal à son nextOffset.`,
    "Laisse de côté les événements annulés (isCancelled) et ceux d'une journée entière (isAllDay).",
    "Avec l'outil get_me, retrouve ton adresse : elle ne figure ni dans participants ni dans organisateur (null si l'organisateur est toi). Laisse aussi de côté les adresses de ressources, qui commencent par salle-, cellule-, room- ou resource-.",
    "Réponds uniquement par une liste JSON, sans phrase ni bloc de code autour, avec un objet par événement :",
    '[{"id": "<id de l\'événement, recopié caractère pour caractère>", "titre": "<subject>", "debut": <start recopié tel quel, {"dateTime": "...", "timeZone": "..."}>, "fin": <end recopié tel quel>, "organisateur": "<adresse de l\'organisateur, ou null>", "participants": ["<adresse de chaque participant>"], "lien": "<webLink, ou null>"}]',
    "Sans événement, réponds []. Un champ que l'outil ne donne pas vaut null.",
  ].join("\n");
}

/**
 * shared("benni.cockpit.agenda") at the worker's start: a read left « reading » by a restart has
 * no one to finish it, so it becomes failed, which the picker reads again (and offers Réessayer).
 */
export function agendaAfterRestart(agenda) {
  if (agenda?.state !== "reading") return agenda;
  return { ...agenda, state: "failed", error: "Herdr a redémarré pendant la lecture" };
}
