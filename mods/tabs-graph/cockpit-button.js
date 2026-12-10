// What the tab bar's Cockpit button says, from shared("benni.cockpit.signal") (written by
// benni-cockpit's worker: { needsYou, others, chains }) and window().platform. Plain values in and out.

const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/** waiting: the red pill's count; otherWaits: the accent dot (a launch failed with no dialog showing it). */
export function cockpitButtonState(signal, platform) {
  const waiting = count(signal?.needsYou);
  const others = count(signal?.others);
  const shortcut = platform === "macos" ? "⌘⇧K" : "Ctrl+Maj+K";
  const news =
    waiting > 1 ? `${waiting} agents t'attendent`
    : waiting === 1 ? "1 agent t'attend"
    : others > 1 ? `${others} choses à voir`
    : others === 1 ? "1 chose à voir"
    : null;
  return { waiting, otherWaits: waiting === 0 && others > 0, tooltip: ["Cockpit", news, shortcut].filter(Boolean).join(" · ") };
}
