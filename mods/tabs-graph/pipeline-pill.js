// The tab bar's pipeline pill: one slot for the meeting recording chains of benni-cockpit
// (shared("benni.cockpit.signal").chains = [{ id, state, meeting (title), startedAt (ms) }]),
// showing the most urgent one. Plain values in and out.

const MINUTE = 60000;

const two = (n) => String(n).padStart(2, "0");

// Repeated from benni-cockpit recording-view.js lengthText (Herdr refuses imports between mods).
function lengthText(ms) {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${two(minutes % 60)}`;
}

// look: alert (blocked tint), ready (foreground), neutral (muted). mark: recording (pulsing dot),
// spinner, ring (idle), accent (dot), alert (the `!` square). click: review (the fiche window) or
// show (the Cockpit). rank: lower is more urgent.
const STAGES = {
  recording: { rank: 0, look: "alert", mark: "recording", click: "show" },
  failed: { rank: 1, look: "alert", mark: "alert", text: "Fiche non envoyée", click: "review" },
  "transcription-failed": { rank: 1, look: "alert", mark: "alert", text: "Transcription impossible", click: "show" },
  "draft-failed": { rank: 1, look: "alert", mark: "alert", text: "Rédaction impossible", click: "show" },
  interrupted: { rank: 1, look: "alert", mark: "alert", text: "Enregistrement arrêté", click: "show" },
  ready: { rank: 2, look: "ready", mark: "accent", text: "Fiche prête", click: "review" },
  sending: { rank: 3, look: "neutral", mark: "spinner", text: "Envoi…", click: "review" },
  transcribing: { rank: 3, look: "neutral", mark: "spinner", text: "Transcription", click: "show" },
  drafting: { rank: 3, look: "neutral", mark: "spinner", text: "Rédaction", click: "show" },
  queued: { rank: 3, look: "neutral", mark: "ring", text: "En attente", click: "show" },
};
const UNKNOWN_STAGE = { rank: 4, look: "neutral", mark: "ring", text: "En cours", click: "show" };

const stageOf = (chain) => STAGES[chain.state] ?? UNKNOWN_STAGE;

/**
 * What the pill shows at `now`, or null without chains: { chainId, look, mark, text, more ("+1"
 * when other chains exist), stop (the ■ button), click, tooltip }. clockOf(ms): « 14:02 ».
 */
export function pipelinePill(chains, now, clockOf) {
  const list = Array.isArray(chains) ? chains.filter((chain) => chain && chain.id) : [];
  if (list.length === 0) return null;
  const shown = [...list].sort((a, b) => stageOf(a).rank - stageOf(b).rank || a.startedAt - b.startedAt)[0];
  const { look, mark, click, text } = stageOf(shown);
  const recording = shown.state === "recording";
  return {
    chainId: shown.id,
    look,
    mark,
    text: recording ? lengthText(now - shown.startedAt) : text,
    more: list.length > 1 ? `+${list.length - 1}` : null,
    stop: recording,
    click,
    tooltip: recording ? `Enregistrement en cours · ${shown.meeting} · depuis ${clockOf(shown.startedAt)}` : `${text} · ${shown.meeting}`,
  };
}
