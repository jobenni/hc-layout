// The threads in the order they were visited, and the walk through them: each press goes one visit further, and the
// order only changes once the walk is over, as with Alt-Tab. Herdr runs a mod's modules once for all its copies.

const VISITS_MAX = 40;
const WALK_LENGTH = 9;
/** A press later than this after the last one starts a new walk. */
export const WALK_MS = 1500;

/** @type {{ ids: string[], walk: { ids: string[], index: number, at: number } | null }} */
const visits = { ids: [], walk: null };

const toFront = (id) => { visits.ids = [id, ...visits.ids.filter((one) => one !== id)].slice(0, VISITS_MAX); };

function endWalk() {
  const { walk } = visits;
  visits.walk = null;
  if (walk && walk.index >= 0) toFront(walk.ids[walk.index]);
}

export const walkShown = (now) => (visits.walk && now - visits.walk.at < WALK_MS ? visits.walk : null);

export function noteVisit(id, now) {
  const walk = walkShown(now);
  if (walk && walk.ids[walk.index] === id) return;
  endWalk();
  toFront(id);
}

/**
 * One step of the walk: 1 goes to an older visit, -1 back. `known`: the ids that can be opened, newest first, which
 * complete the visits of this run. `shown`: the thread on screen, null for none. Gives the thread to open, or null.
 */
export function walkVisits(direction, { known, shown, now }) {
  if (!walkShown(now)) {
    endWalk();
    const openable = new Set(known);
    const seen = visits.ids.filter((id) => openable.has(id));
    const ids = [...seen, ...known.filter((id) => !seen.includes(id))].filter((id) => id !== shown).slice(0, shown ? WALK_LENGTH - 1 : WALK_LENGTH);
    visits.walk = shown ? { ids: [shown, ...ids], index: 0, at: now } : { ids, index: -1, at: now };
  }
  const { walk } = visits;
  if (walk.ids.length === 0) return null;
  walk.index = walk.index < 0 ? (direction > 0 ? 0 : walk.ids.length - 1) : (walk.index + direction + walk.ids.length) % walk.ids.length;
  walk.at = now;
  return walk.ids[walk.index];
}
