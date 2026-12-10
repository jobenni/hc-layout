// What the recording surfaces draw under `herdr-app check`, where nothing records: the day's agenda,
// one chain in every state the worker publishes, and a fiche, so the check renders every strip,
// picker state and review window state.

const MINUTE = 60000;
const HOUR = 60 * MINUTE;

const meeting = (id, title, start, minutes, participants) => ({
  outlookId: `o-${id}`, meetingId: `ev-000000000000000${id}`, title, start: new Date(start).toISOString(),
  end: new Date(start + minutes * MINUTE).toISOString(), organizer: null,
  participants: Array.from({ length: participants }, (_, index) => `p${index}@exemple.fr`), link: null,
});

export function recordingSample(now) {
  const meetings = [
    meeting(1, "Daily équipe plateforme", now - 5 * HOUR, 30, 6),
    meeting(2, "Point hebdo Synovo", now - 2 * MINUTE, 45, 4),
    meeting(3, "1:1 Sophie", now + 2 * HOUR, 30, 1),
  ];
  const chain = (id, state, fields = {}) => ({
    id, meeting: meetings[1], source: "presentiel", state, startedAt: now - 12 * MINUTE, recordedMs: 47 * MINUTE, queuedAt: null,
    terminal: null, audioDeleted: false, notesExisted: null, writeAttempt: 0, error: "", ...fields,
  });
  return {
    agenda: { day: null, meetings, state: "ready", error: "", at: now },
    chains: [
      chain("check-recording", "recording", { recordedMs: null }),
      chain("check-interrupted", "interrupted", { recordedMs: 23 * MINUTE, error: "le terminal de l'enregistrement a disparu" }),
      chain("check-queued", "queued"),
      chain("check-transcribing", "transcribing"),
      chain("check-transcription-failed", "transcription-failed", { error: "whisper-cli a échoué (code 1)" }),
      chain("check-drafting", "drafting", { audioDeleted: true }),
      chain("check-draft-failed", "draft-failed", { audioDeleted: true, error: "la fiche rédigée est vide" }),
      chain("check-ready", "ready", { audioDeleted: true }),
      chain("check-sending", "sending", { audioDeleted: true }),
      chain("check-failed", "failed", { audioDeleted: true, error: "version changée" }),
    ],
    leftovers: [{ id: "check-leftover", files: ["audio.wav"] }],
    fiche: "Décisions\n- On garde le format v1 en lecture jusqu'en janvier.\n\nActions\n- Johan : relire la PR du parseur avant vendredi.\n",
  };
}
