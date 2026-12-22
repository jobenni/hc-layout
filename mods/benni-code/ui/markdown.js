// Markdown as the conversation shows it: text, and code in its own frame with a copy button.
//
//   markdown(id, text, t, { onLink, onSelect, marks, onRun })     the whole message, in parts Herdr can draw
//   codeBlock(id, code, t, …)                                     one frame of code or of a program's output

import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { setShared, shared } from "herdr";
import { withAlpha } from "./color.js";
import { canColor, codeLines, languageOfFence } from "./code.js";
import { BODY_LINE, CODE_LINE, RADIUS, TEXT, monoFont } from "./tokens.js";
import { iconButton } from "./controls.js";
import { markdownBlocks, tableCells, textSections, withTables } from "./markdown-blocks.js";

const WRAP_KEY = "benni-code.wrapCode";
/** Whether long lines of code go on below instead of sideways: one choice for every frame. */
const wrapsCode = () => shared(WRAP_KEY) === true;

/**
 * A frame of code. `title` (a language, a path) and the copy button sit above it; it scrolls past `tallest`.
 * `language` colors it, its lines then scroll sideways instead of wrapping. `onRun(cx)` adds a play button.
 */
export function codeBlock(id, code, t, { title = "", tallest = 420, tint = null, language = null, marks = [], onRun = null } = {}) {
  const colored = canColor(code, language);
  const wraps = colored && wrapsCode();
  return v_flex().id(id).w_full().rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.code).overflow_hidden()
    .child(h_flex().h(28).pl(12).pr(4).flex_none().items_center().text_size(TEXT.small).text_color(t.muted)
      .child(div().flex_1().min_w(0).truncate().child(title || "texte"))
      .when(onRun !== null, (el) => el.child(iconButton(`${id}-run`, "play", "Lancer dans un terminal", t, onRun, { size: 22, glyph: 12 })))
      .when(colored, (el) => el.child(iconButton(`${id}-wrap`, "corner-down-right", wraps ? "Ne plus couper les longues lignes" : "Couper les longues lignes", t, () => setShared(WRAP_KEY, !wrapsCode()), { size: 22, glyph: 12, on: wraps })))
      .child(iconButton(`${id}-copy`, "copy", "Copier", t, (cx) => cx.write_to_clipboard(code), { size: 22, glyph: 12 })))
    .child(div().id(`${id}-body`).max_h(tallest).px(12).pb(10)
      .when(colored && !wraps, (el) => el.overflow_scroll().child(codeLines(code, language, t, { marks })))
      .when(wraps, (el) => el.overflow_y_scroll().child(codeLines(code, language, t, { marks, wraps })))
      .when(!colored, (el) => el.overflow_y_scroll().font_family(monoFont()).text_size(TEXT.note).line_height(CODE_LINE).text_color(tint ?? t.foreground).whitespace_normal().child(code || " ")));
}

/** Opens the web in the browser and nothing else. */
export const openWeb = (url, cx) => { if (/^https?:/.test(url)) cx.open_url(url); };

const within = (marks, start, length) => marks.filter((mark) => mark.start < start + length && mark.end > start).map((mark) => ({ ...mark, start: Math.max(0, mark.start - start), end: Math.min(length, mark.end - start) }));

/**
 * `onSelect(text, cx)`: a passage was selected (its text), or the selection cleared (null).
 * `marks`: { start, end, current } offsets in `source` to paint. `onRun(code, cx)`: runs a shell block.
 */
export function markdown(id, source, t, { onLink = null, onSelect = null, marks = [], onRun = null } = {}) {
  const text = (block, index) => within(marks, block.start, block.markdown.length).reduce(
    (el, mark) => el.highlight_range(mark.start, mark.end, withAlpha(t.warning, mark.current ? 0.6 : 0.28)),
    TextView.markdown(`${id}-text-${index}`, block.markdown).raw_html(false).selectable(true).text_color(t.foreground))
    .when(Boolean(onLink), (el) => el.on_link_click((url, cx) => onLink(url, cx)))
    .when(Boolean(onSelect), (el) => el.on_selection_change((selection, cx) => onSelect(selection?.text ?? null, cx)));
  const code = (block, index) => {
    const language = languageOfFence(block.language);
    return codeBlock(`${id}-code-${index}`, block.code, t, {
      title: block.language, language, marks: within(marks, block.start, block.code.length),
      onRun: onRun && block.closed && language === "bash" ? (cx) => onRun(block.code, cx) : null,
    });
  };
  const table = (block, index) => v_flex().w_full().gap(2).child(text(block, index))
    .child(h_flex().w_full().justify_end().child(iconButton(`${id}-table-${index}`, "copy", "Copier le tableau, pour un tableur", t, (cx) => cx.write_to_clipboard(tableCells(block.markdown)), { size: 22, glyph: 12 })));
  const parts = markdownBlocks(source).flatMap((block) => (block.kind === "code" ? [block] : withTables(block).flatMap((part) => (part.kind === "table" ? [part] : textSections(part)))));
  const drawn = { code, table, text };
  return v_flex().w_full().min_w(0).gap(12).text_size(TEXT.body).line_height(BODY_LINE).text_color(t.foreground)
    .children(parts.map((block, index) => drawn[block.kind](block, index)));
}
