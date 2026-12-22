// How each row of the diff is drawn. Called from inside a virtual list: no handler and no state here, presses are
// placed by diff.js from the rows' heights.

import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { withAlpha } from "../ui/color.js";
import { diffStat } from "../ui/diff.js";
import { icon } from "../ui/icons.js";
import { TEXT, isDark } from "../ui/tokens.js";
import { LINE_HEIGHT, lineId, shownText } from "./diff-rows.js";
import { cutTokens, languageOf, lineTokens, markTokens } from "./diff-syntax.js";
import { codeFont } from "./settings-preferences.js";

const CODE_SIZE = 12;
/** The advance of a monospace character, as a share of its size: 0.6 for the common faces, a little more to be safe. */
const CHARACTER = CODE_SIZE * 0.605;
const EDGE = 3;
const TEXT_PADDING = 10;

const SYNTAX = {
  dark: { keyword: "#ff678d", string: "#5ecc71", comment: "#84848a", function: "#9d8cff", type: "#d568ea", number: "#68cdf2", property: "#ffa359" },
  light: { keyword: "#d5265f", string: "#18833a", comment: "#77777d", function: "#6b3be0", type: "#a32bbd", number: "#1482a3", property: "#b0611d" },
};
export const syntaxColors = () => SYNTAX[isDark() ? "dark" : "light"];

const TINTS = {
  standard: { dark: { added: "#00bc7d", removed: "#fb2c36" }, light: { added: "#00bc7d", removed: "#fb2c36" } },
  colorblind: { dark: { added: "#51a2ff", removed: "#ff8904" }, light: { added: "#155dfc", removed: "#f54900" } },
};
const STRENGTH = { dark: { line: 0.2, number: 0.3 }, light: { line: 0.16, number: 0.26 } };

/** The look of a diff: { added, removed, line, number }, the last two being how strong a line's color is. */
export function diffLook(palette) {
  const shade = isDark() ? "dark" : "light";
  return { ...TINTS[palette][shade], ...STRENGTH[shade] };
}
export const PALETTES = Object.keys(TINTS);

export const gutterWidth = (widestNumber) => EDGE + 16 + Math.max(2, String(widestNumber).length) * CHARACTER;
/** How many characters fit in a column of `width` px, numbers included. */
export const columnsIn = (width, gutter) => Math.max(12, Math.floor((width - gutter - TEXT_PADDING * 2) / CHARACTER));

const STATE_MARKS = {
  added: { icon: "file-plus", tone: "added" }, deleted: { icon: "file", tone: "removed" }, renamed: { icon: "file-pen", tone: "info" }, modified: { icon: "file-diff", tone: "info" },
};

function codeText(line, place) {
  const { t, look, columns, scrollX, matches } = place;
  const text = shownText(line.text);
  const tokens = markTokens(lineTokens(text, place.language), matches.get(lineId(line)) ?? []);
  const colors = syntaxColors();
  const rows = columns === Infinity ? [tokens] : cutTokens(tokens, columns);
  return div().flex_1().min_w(0).h_full().overflow_hidden().pl(TEXT_PADDING).children(rows.map((row) => h_flex().h(LINE_HEIGHT).ml(-scrollX).flex_none().items_center().whitespace_nowrap()
    .children(row.map((token) => div().flex_none().text_color(token.kind ? colors[token.kind] : t.foreground)
      .when(Boolean(token.mark), (el) => el.bg(token.mark === "current" ? withAlpha(t.warning, 0.75) : withAlpha(t.warning, 0.28)).when(token.mark === "current", (one) => one.text_color("#000000")))
      .child(token.text)))));
}

/** One side: the colored edge, the number, the text. `line` null draws the empty half of a pair. */
function codeCell(line, number, place) {
  const { t, look, gutter, marked } = place;
  if (line === null) return div().flex_1().min_w(0).h_full().bg(withAlpha(t.muted, 0.05));
  const tint = { "+": look.added, "-": look.removed }[line.sign] ?? null;
  const isMarked = marked.has(lineId(line));
  return h_flex().flex_1().min_w(0).h_full().items_start().overflow_hidden().font_family(codeFont()).text_size(CODE_SIZE)
    .when(tint !== null, (el) => el.bg(withAlpha(tint, look.line)))
    .when(isMarked, (el) => el.bg(withAlpha(t.primary, 0.3)))
    .child(div().w(EDGE).h_full().flex_none().when(tint !== null, (el) => el.bg(tint)).when(isMarked, (el) => el.bg(t.primary)))
    .child(h_flex().w(gutter - EDGE).h(LINE_HEIGHT).pr(8).flex_none().items_center().justify_end().text_color(tint ?? t.faint).child(String(number ?? "")))
    .child(codeText(line, place));
}

export const FILE_BUTTON = 28;

/** A file's title. In the list its two buttons are only drawn; above the list, `buttons` are real ones. */
export function fileTitle({ change, folded }, place, buttons = null) {
  const { t, look } = place;
  const mark = STATE_MARKS[change.state];
  const name = change.path.split("/").at(-1);
  const folder = change.path.slice(0, -name.length);
  const drawn = (glyph) => h_flex().size(FILE_BUTTON).flex_none().items_center().justify_center().child(icon(glyph, 13, t.faint));
  return h_flex().size_full().pl(8).pr(4).gap(7).items_center().bg(t.background).border_b_1().border_color(t.borderSoft).text_size(TEXT.row)
    .child(icon(folded ? "chevron-right" : "chevron-down", 14, t.muted))
    .child(icon(mark.icon, 14, look[mark.tone] ?? t[mark.tone]))
    .child(h_flex().flex_1().min_w(0).items_center().overflow_hidden().whitespace_nowrap()
      .child(div().flex_none().font_medium().when(change.state === "deleted", (el) => el.line_through()).child(name))
      .child(div().min_w(0).pl(7).truncate().text_size(TEXT.note).text_color(t.faint).child(change.from ? `${folder} depuis ${change.from}` : folder.slice(0, -1))))
    .child(diffStat(change.added, change.removed, { ...t, added: look.added, removed: look.removed }))
    .child(h_flex().flex_none().children(buttons ?? [drawn("copy"), drawn("ellipsis")]));
}

function gapRow({ gap }, t) {
  const text = gap.count === null ? "Autre modification" : `${gap.count} ${gap.count > 1 ? "lignes inchangées" : "ligne inchangée"}`;
  return h_flex().size_full().px(10).gap(8).items_center().bg(withAlpha(t.muted, 0.08)).text_size(TEXT.small).text_color(t.muted)
    .child(icon(gap.count === null ? "minus" : "chevrons-up-down", 12)).child(div().flex_none().child(text)).child(div().min_w(0).truncate().text_color(t.faint).font_family(codeFont()).child(gap.section));
}

function pictureRow({ picture }) {
  return h_flex().size_full().p(12).justify_center().child(image(picture).h_full().max_w("100%"));
}

/** @param place { t, look, gutter, columns, scrollX, matches: Map<id, ranges>, marked: Set<id>, language } for the row's file */
export function diffRow(row, place) {
  const { t } = place;
  const base = div().w_full().h(row.height).overflow_hidden();
  switch (row.kind) {
    case "file": return base.child(fileTitle(row, place));
    case "gap": return base.child(gapRow(row, t)).cursor_pointer();
    case "note": return base.child(h_flex().size_full().px(14).items_center().text_size(TEXT.note).text_color(t.muted).child(row.text));
    case "more": return base.child(h_flex().size_full().gap(6).items_center().justify_center().text_size(TEXT.note).text_color(t.info).child(icon("chevron-down", 13)).child(`Afficher la suite (${row.count} lignes)`)).cursor_pointer();
    case "picture": return base.child(pictureRow(row));
    case "line": return base.child(h_flex().size_full().child(codeCell(row.line, row.line.after ?? row.line.before, place)));
    case "pair": return base.child(h_flex().size_full().child(codeCell(row.left, row.left?.before, place)).child(div().w(1).h_full().flex_none().bg(t.border)).child(codeCell(row.right, row.right?.after, place)));
    default: return base;
  }
}

export const placeFor = (path, common) => ({ ...common, language: languageOf(path) });
