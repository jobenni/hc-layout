// What a side conversation gives back to the main one. No host call here.

import { quoted } from "./composer-model.js";

/** The last thing Claude finished saying there, quoted under the conversation's name; null when it said nothing. */
export function answerForMain(title, items) {
  const answer = items.findLast((item) => item.kind === "assistant" && !item.streaming && item.markdown.trim() !== "");
  return answer ? `D'une discussion annexe, « ${title} » :\n${quoted(answer.markdown)}\n` : null;
}
