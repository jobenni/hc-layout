// File changes: counts, and hunks as colored lines with their numbers.
//
//   diffStat(added, removed, t)      « +12 −3 »
//   diffLines(diff)                  a FileDiff's lines, numbered (no host call)
//   diffView(id, diff, t, …)         the lines of one FileDiff

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { CODE_LINE, RADIUS, TEXT, monoFont } from "./tokens.js";
import { withAlpha } from "./color.js";
import { diffLines } from "./diff-lines.js";

export { diffLines };

const LINE_HEIGHT = 18;

export function diffStat(added, removed, t, { size = TEXT.note } = {}) {
  return h_flex().gap(5).flex_none().items_center().text_size(size).font_medium()
    .when(added > 0 || removed === 0, (el) => el.child(div().text_color(t.added).child(`+${added}`)))
    .when(removed > 0, (el) => el.child(div().text_color(t.removed).child(`−${removed}`)));
}

function lineOf(line, t, gutter) {
  if (line.kind === "hunk") {
    return h_flex().h(LINE_HEIGHT + 4).px(8).flex_none().items_center().bg(t.accent).text_color(t.faint).child(div().truncate().child(line.text));
  }
  const tint = { "+": t.added, "-": t.removed }[line.sign] ?? null;
  return h_flex().min_h(LINE_HEIGHT).flex_none().items_start().when(tint !== null, (el) => el.bg(withAlpha(tint, 0.12)))
    .child(div().w(gutter).flex_none().pr(8).text_right().text_color(withAlpha(tint ?? t.faint, 0.7)).child(String(line.number)))
    .child(div().w(14).flex_none().text_color(tint ?? t.faint).child(line.sign))
    .child(div().flex_1().min_w(0).pr(8).whitespace_normal().text_color(t.foreground).child(line.text === "" ? " " : line.text));
}

/** The hunks of `diff`, cut at `limit` lines with a count of the rest. */
export function diffView(id, diff, t, { limit = 400 } = {}) {
  const lines = diffLines(diff);
  const shown = lines.slice(0, limit);
  const widest = Math.max(0, ...shown.map((line) => line.number ?? 0));
  const gutter = 18 + String(widest).length * 7;
  return v_flex().id(id).w_full().overflow_hidden().rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.code)
    .font_family(monoFont()).text_size(TEXT.note).line_height(CODE_LINE)
    .children(shown.map((line) => lineOf(line, t, gutter)))
    .when(lines.length > limit, (el) => el.child(div().px(10).py(5).text_color(t.muted).child(`${lines.length - limit} lignes de plus`)));
}
