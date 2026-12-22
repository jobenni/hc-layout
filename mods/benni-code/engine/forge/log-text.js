// The end of a build log, without the timestamps and colours that make it unreadable in a panel.

const KEPT_CHARACTERS = 400 * 1024;
const TIMESTAMP = /^\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/gm;
const COLOUR = /\u001b\[[0-9;]*[A-Za-z]/g;

export function logText(raw) {
  const clean = raw.replace(TIMESTAMP, "").replace(COLOUR, "");
  if (clean.length <= KEPT_CHARACTERS) return { text: clean, truncated: false };
  const end = clean.slice(-KEPT_CHARACTERS);
  return { text: end.slice(end.indexOf("\n") + 1), truncated: true };
}
