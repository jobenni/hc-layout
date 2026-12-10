import { test } from "node:test";
import assert from "node:assert/strict";
import { parisDay, outlookTimeMs, parseAgenda, defaultMeeting, agendaPrompt, agendaAfterRestart, AGENDA_TOOLS } from "../../mods/benni-cockpit/agenda.js";
import { meetingIdOf } from "../../mods/benni-cockpit/meeting-id.js";

// Node's own time zone data is the oracle for the Paris calendar day.
const PARIS_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });

test("the Paris day follows Europe/Paris across both daylight saving changes and midnight", () => {
  const instants = [
    "2026-12-10T22:59:00Z", "2026-12-10T23:00:00Z", // winter: midnight Paris is 23:00 UTC
    "2026-07-01T21:59:00Z", "2026-07-01T22:00:00Z", // summer: midnight Paris is 22:00 UTC
    "2026-03-29T00:59:00Z", "2026-03-29T01:00:00Z", "2026-03-28T22:30:00Z", "2026-03-29T22:30:00Z",
    "2026-10-25T00:59:00Z", "2026-10-25T01:00:00Z", "2026-10-24T22:30:00Z", "2026-10-25T22:30:00Z",
    "2027-03-27T23:30:00Z", "2027-03-28T22:30:00Z", "2027-10-30T22:30:00Z", "2027-10-31T22:30:00Z",
  ];
  for (const iso of instants) {
    const ms = Date.parse(iso);
    assert.equal(parisDay(ms), PARIS_DAY.format(new Date(ms)), iso);
  }
});

test("an Outlook time in UTC or in a Paris-rule zone gives its instant; any other zone is unknown", () => {
  assert.equal(outlookTimeMs({ dateTime: "2026-12-10T09:30:00.0000000", timeZone: "UTC" }), Date.parse("2026-12-10T09:30:00Z"));
  assert.equal(outlookTimeMs({ dateTime: "2026-12-10T09:30:00", timeZone: "Romance Standard Time" }), Date.parse("2026-12-10T08:30:00Z"));
  assert.equal(outlookTimeMs({ dateTime: "2026-07-02T09:30:00", timeZone: "Europe/Paris" }), Date.parse("2026-07-02T07:30:00Z"));
  assert.ok(Number.isNaN(outlookTimeMs({ dateTime: "2026-12-10T09:30:00", timeZone: "Pacific Standard Time" })));
  assert.ok(Number.isNaN(outlookTimeMs({ dateTime: "demain", timeZone: "UTC" })));
  assert.ok(Number.isNaN(outlookTimeMs(null)));
});

const event = (fields) => ({
  id: "AAMkAD-exemple=", titre: "Point hebdo", organisateur: "chef@exemple.fr", participants: ["a@exemple.fr"], lien: null,
  debut: { dateTime: "2026-12-10T14:00:00.0000000", timeZone: "UTC" }, fin: { dateTime: "2026-12-10T14:45:00.0000000", timeZone: "UTC" },
  ...fields,
});

test("the agenda answer gives the day's meetings in start order, each with its artefact id", () => {
  const answer = JSON.stringify([
    event({ id: "id-b", titre: "Après-midi" }),
    event({ id: "id-a", titre: "Matin", debut: { dateTime: "2026-12-10T08:30:00", timeZone: "UTC" }, fin: { dateTime: "2026-12-10T09:00:00", timeZone: "UTC" } }),
  ]);
  const meetings = parseAgenda(answer, "2026-12-10");
  assert.deepEqual(meetings.map((m) => m.title), ["Matin", "Après-midi"]);
  assert.deepEqual(meetings[0], {
    outlookId: "id-a", meetingId: meetingIdOf("id-a"), title: "Matin",
    start: "2026-12-10T08:30:00.000Z", end: "2026-12-10T09:00:00.000Z",
    organizer: "chef@exemple.fr", participants: ["a@exemple.fr"], link: null,
  });
});

test("events of another Paris day, in an unknown zone, without length or id, and repeats are left out", () => {
  const answer = JSON.stringify([
    event({ id: "veille", debut: { dateTime: "2026-12-09T22:00:00", timeZone: "UTC" }, fin: { dateTime: "2026-12-09T22:59:00", timeZone: "UTC" } }),
    event({ id: "minuit-paris", debut: { dateTime: "2026-12-09T23:00:00", timeZone: "UTC" }, fin: { dateTime: "2026-12-09T23:30:00", timeZone: "UTC" } }),
    event({ id: "lendemain", debut: { dateTime: "2026-12-11T00:00:00", timeZone: "Europe/Paris" }, fin: { dateTime: "2026-12-11T01:00:00", timeZone: "Europe/Paris" } }),
    event({ id: "zone", debut: { dateTime: "2026-12-10T10:00:00", timeZone: "Pacific Standard Time" } }),
    event({ id: "vide", fin: { dateTime: "2026-12-10T14:00:00", timeZone: "UTC" } }),
    event({ id: "" }),
    event({ id: "gardé " }),
    event({ id: "gardé ", titre: "doublon" }),
  ]);
  assert.deepEqual(parseAgenda(answer, "2026-12-10").map((m) => m.outlookId), ["minuit-paris", "gardé "]);
});

test("a list wrapped in a sentence or a code fence still reads; an answer without a list is refused", () => {
  const fenced = "Voici :\n```json\n" + JSON.stringify([event({ titre: "  " })]) + "\n```";
  assert.deepEqual(parseAgenda(fenced, "2026-12-10").map((m) => m.title), ["(sans objet)"]);
  assert.deepEqual(parseAgenda("[]", "2026-12-10"), []);
  assert.throws(() => parseAgenda("Je n'ai pas accès à l'agenda.", "2026-12-10"), { message: "la réponse ne contient pas de liste de réunions" });
});

test("emails are kept in lower case, once each", () => {
  const [meeting] = parseAgenda(JSON.stringify([event({ organisateur: "Chef@Exemple.fr", participants: ["A@exemple.fr", "a@exemple.fr", "", null] })]), "2026-12-10");
  assert.equal(meeting.organizer, "chef@exemple.fr");
  assert.deepEqual(meeting.participants, ["a@exemple.fr"]);
});

const meeting = (outlookId, start, end) => ({ outlookId, start: `2026-12-10T${start}:00.000Z`, end: `2026-12-10T${end}:00.000Z` });
const at = (time) => Date.parse(`2026-12-10T${time}:00Z`);

test("the default meeting is the one in progress, else the next one starting within 15 minutes, else none", () => {
  const day = [meeting("matin", "08:30", "09:00"), meeting("midi", "11:00", "12:00"), meeting("soir", "16:00", "16:30")];
  assert.equal(defaultMeeting(day, at("08:45"))?.outlookId, "matin");
  assert.equal(defaultMeeting(day, at("08:30"))?.outlookId, "matin");
  assert.equal(defaultMeeting(day, at("10:45"))?.outlookId, "midi");
  assert.equal(defaultMeeting(day, at("10:44"))?.outlookId, undefined);
  assert.equal(defaultMeeting(day, at("09:00")), null);
  assert.equal(defaultMeeting([], at("09:00")), null);
});

test("of two meetings in progress, the one that started last is chosen", () => {
  const day = [meeting("long", "09:00", "12:00"), meeting("court", "10:00", "10:30")];
  assert.equal(defaultMeeting(day, at("10:10"))?.outlookId, "court");
});

test("the agenda prompt reads the day around Paris through the calendar tool, writes nothing, and asks for JSON only", () => {
  const prompt = agendaPrompt("2026-12-10");
  assert.match(prompt, /Date du jour : 10\/12\/2026 \(2026-12-10\)\. Fuseau : Europe\/Paris\./);
  assert.match(prompt, /outlook_calendar_search/);
  assert.match(prompt, /2026-12-09T00:00:00Z/);
  assert.match(prompt, /2026-12-12T00:00:00Z/);
  assert.match(prompt, /caractère pour caractère/);
  assert.match(prompt, /sans inventer/);
  assert.match(prompt, /n'écris/);
  assert.doesNotMatch(prompt, /[\u2013\u2014]/);
  assert.ok(AGENDA_TOOLS.includes("mcp__claude_ai_Microsoft_365__outlook_calendar_search"));
  assert.ok(AGENDA_TOOLS.every((tool) => !/write|send|create|delete|update/i.test(tool)));
});

test("an agenda read cut by a restart is no longer « reading » at the worker's start, so the picker reads it again", () => {
  const meetings = [{ meetingId: "ev-1" }];
  assert.deepEqual(agendaAfterRestart({ day: "2026-12-10", meetings, state: "reading", error: "", at: 5 }),
    { day: "2026-12-10", meetings, state: "failed", error: "Herdr a redémarré pendant la lecture", at: 5 });
  const ready = { day: "2026-12-10", meetings, state: "ready", error: "", at: 5 };
  assert.equal(agendaAfterRestart(ready), ready);
  assert.equal(agendaAfterRestart(null), null);
});
