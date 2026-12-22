// A conversation shown to be read, not answered: a sub-agent's, or an agent's of a workflow. Its rows are those of
// the thread's own conversation, kept between answers so that what was unfolded stays so.
//
//   this.transcript = new Transcript();
//   transcript.show(items, folder, cx)    after each answer
//   transcript.rows()                     the views, oldest first; null before the first answer
//   transcript.release()                  when it leaves the screen

import { addToComposer } from "../client-navigation.js";
import { TimelineRow } from "./chat-rows.js";
import { sameRow, timelineRows } from "./chat-timeline.js";
import { quoted } from "./composer-model.js";

const NO_MARKS = [];

/** What a row may ask of a conversation that nobody drives from here (see chat-rows.js). */
const READ_ONLY = {
  isReadOnly: true,
  canRestoreFiles: () => false,
  cite: (text) => addToComposer(quoted(text)),
  selected: () => {},
};

const isSame = (a, b) => sameRow(a, b) || JSON.stringify(a) === JSON.stringify(b);

export class Transcript {
  constructor() { this.entries = null; }

  show(items, folder, cx) {
    const known = new Map((this.entries ?? []).map((entry) => [entry.row.key, entry]));
    this.entries = timelineRows(items).map((row) => {
      const entry = known.get(row.key);
      known.delete(row.key);
      if (entry && isSame(entry.row, row)) return entry;
      const props = { row, folder, marks: NO_MARKS, thread: READ_ONLY };
      entry?.view.set_props(props);
      return { row, view: entry?.view ?? cx.new(TimelineRow, props) };
    });
    for (const { view } of known.values()) view.release();
  }

  rows() { return this.entries?.map(({ view }) => view) ?? null; }

  release() {
    for (const { view } of this.entries ?? []) view.release();
    this.entries = null;
  }
}
