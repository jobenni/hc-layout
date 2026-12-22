// Where the window has been: each stop is a page of the layout and the thread it showed. Herdr runs a mod's modules
// once for all its copies, so every copy reads the same trail.

import { noteVisit } from "./client-recent.js";

const STOPS_MAX = 60;

/** @type {{ place: any, behind: { page: string, place: any }[], ahead: { page: string, place: any }[] }} */
const trail = { place: null, behind: [], ahead: [] };

export const placeNow = () => trail.place;
export function setPlace(place) {
  trail.place = place;
  if (place.kind === "thread") noteVisit(place.id, Date.now());
}

const sameStop = (a, b) => a?.page === b.page && JSON.stringify(a?.place) === JSON.stringify(b.place);

/** Call before leaving `page` for somewhere else. */
export function noteLeaving(page) {
  const stop = { page, place: trail.place };
  if (stop.place === null || sameStop(trail.behind.at(-1), stop)) return;
  trail.behind = [...trail.behind, stop].slice(-STOPS_MAX);
  trail.ahead = [];
}

/** Goes back (-1) or forward (1) from `page`: the stop to show, or null at the end of the trail. */
export function step(direction, page) {
  const [from, to] = direction < 0 ? [trail.behind, trail.ahead] : [trail.ahead, trail.behind];
  const here = { page, place: trail.place };
  let stop = from.pop();
  while (stop && sameStop(stop, here)) stop = from.pop();
  if (!stop) return null;
  to.push(here);
  setPlace(stop.place);
  return stop;
}

export const canStep = (direction) => (direction < 0 ? trail.behind : trail.ahead).length > 0;
