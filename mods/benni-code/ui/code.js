// Lines of code in color, for the conversation's code frames. The tokens come from views/diff-syntax.js.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { languageOf, lineTokens, markTokens } from "../views/diff-syntax.js";
import { withAlpha } from "./color.js";
import { CODE_LINE, TEXT, isDark, monoFont } from "./tokens.js";

const DARK = { keyword: "#c084fc", string: "#86d9a0", comment: "#7d7d86", number: "#f5a97f", function: "#7cb7ff", type: "#e8c46b", property: "#8bd5ea" };
const LIGHT = { keyword: "#7c3aed", string: "#0f7b45", comment: "#85858f", number: "#b4530a", function: "#1d5fd6", type: "#8a6100", property: "#0b7285" };
/** Fence names that are neither a file extension nor the language's own name. */
const ALIASES = { shell: "bash", console: "bash", shellsession: "bash", golang: "go", "c++": "cpp", "c#": "csharp", node: "javascript", tsx: "typescript", jsx: "javascript", patch: "diff" };
/** Past this, a frame is plain text: every token is an element to lay out. */
const LINES_COLORED = 300;

export const syntaxColors = () => (isDark() ? DARK : LIGHT);

/** The language of a fence such as « ```ts », or null. */
export function languageOfFence(name) {
  const wanted = name.toLowerCase();
  return ALIASES[wanted] ?? languageOf(`x.${wanted}`) ?? (/^[a-z]+$/.test(wanted) && lineTokens("return 1", wanted).length > 0 ? wanted : null);
}

const DIFF_INK = (line, t) => (line.startsWith("+") ? t.added : line.startsWith("-") ? t.removed : line.startsWith("@@") ? t.info : null);

/** `marks` are { start, end, current } offsets in `code`: the matches of a search. `wraps`: a long line goes on below. */
export function codeLines(code, language, t, { marks = [], wraps = false } = {}) {
  const colors = syntaxColors();
  let offset = 0;
  const lines = code.split("\n").map((line) => {
    const start = offset;
    offset += line.length + 1;
    const own = marks.filter((mark) => mark.start < offset && mark.end > start).map((mark) => ({ ...mark, start: Math.max(0, mark.start - start), end: Math.min(line.length, mark.end - start) }));
    const tokens = language === "diff" ? [{ text: line, kind: null }] : lineTokens(line, language);
    const ink = language === "diff" ? DIFF_INK(line, t) : null;
    const row = wraps ? h_flex().w_full().min_h(CODE_LINE).flex_none().flex_wrap().whitespace_normal() : h_flex().h(CODE_LINE).flex_none().whitespace_nowrap();
    return row.children(markTokens(tokens, own).filter((token) => token.text !== "").map((token) => div().when(!wraps, (el) => el.flex_none()).when(wraps, (el) => el.min_w(0)).text_color(colors[token.kind] ?? ink ?? t.foreground)
      .when(Boolean(token.mark), (el) => el.bg(withAlpha(t.warning, token.mark === "current" ? 0.6 : 0.28))).child(token.text)));
  });
  return v_flex().font_family(monoFont()).text_size(TEXT.note).line_height(CODE_LINE).children(lines);
}

export const canColor = (code, language) => language !== null && code.split("\n").length <= LINES_COLORED;
