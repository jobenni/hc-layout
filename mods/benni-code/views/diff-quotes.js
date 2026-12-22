// Lines of a file or of a diff as Claude reads them, and their way to the message being written.
//
//   Quote  { path, start, end, side: "after" | "before", code, comment, isDiff }     "before": lines that were removed

import { addToComposer } from "../client-navigation.js";
import { languageOf } from "./diff-syntax.js";
import { isMaximized, toggleMaximized } from "./diff-tabs.js";

export const rangeLabel = ({ start, end }) => (start === end ? `L${start}` : `L${start} à L${end}`);

function fenced(code, language) {
  const longest = Math.max(0, ...Array.from(code.matchAll(/`+/g), ([ticks]) => ticks.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${code.trimEnd()}\n${fence}`;
}

/** Where, the lines, then the comment. */
export function quoteText(quote) {
  const { path, side, code, comment, isDiff = false } = quote;
  const place = `\`${path}\` (${rangeLabel(quote)}${side === "before" ? ", version d'avant" : ""})`;
  return [place, fenced(code, isDiff ? "diff" : languageOf(path) ?? ""), comment.trim()].filter(Boolean).join("\n");
}

export function quoteInComposer(quotes) {
  if (quotes.length > 0) add(quotes.map(quoteText).join("\n\n"));
}

/** What a terminal shows, with the terminal's name. */
export function outputInComposer(name, output) {
  if (output.trim() !== "") add(`Dans le terminal « ${name} » :\n${fenced(output, "")}`);
}

/** `path` as the composer's own « @file ». */
export const mentionInComposer = (path) => add(`@${path} `);

async function add(text) {
  // The composer only hears of an addition while the conversation is on screen.
  if (isMaximized()) await toggleMaximized();
  addToComposer(text);
}
