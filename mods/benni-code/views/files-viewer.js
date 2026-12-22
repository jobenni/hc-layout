// The body of an open file, by kind: code, Markdown, table, picture, or a way to open it elsewhere. What needs a reader
// of its own (archive, PDF, book, sound) draws itself: files-readers.js.

import { div, image } from "gpui-kit";
import { h_flex, v_flex, Editor, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";
import { button, emptyState, iconButton, notice, scrollArea, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { plural } from "../ui/format.js";
import { TEXT } from "../ui/tokens.js";
import { markdown } from "../ui/markdown.js";
import { readableSize } from "./files-model.js";
import { codeFont } from "./settings-preferences.js";
import { followLink } from "./side-links.js";

const TABLE = "table-rows";
const CELL_HEIGHT = 28;
const KIND_WORDS = { image: "Image", pdf: "PDF", audio: "Son", video: "Vidéo", document: "Document", archive: "Archive", font: "Police", binary: "Fichier binaire" };

const openOutside = (file, t) => button("open-outside", "Ouvrir avec son application", "outline", t, (cx) => file.openOutside(cx), { icon: "app-window" });

const loading = (t) => v_flex().p(16).gap(12).children([260, 380, 220, 420, 310].map((width) => skeletonLine(width, t)));

function tableView({ table: { rows, widths } }, t) {
  if (rows.length === 0) return emptyState("table-empty", "layout-grid", "Tableau vide", "", t);
  const [titles, ...lines] = rows;
  const numberWidth = 20 + String(lines.length).length * 8;
  const total = numberWidth + widths.reduce((sum, width) => sum + width, 0);
  const cells = (values, isTitle) => values.map((value, column) => div().w(widths[column]).h_full().px(10).flex_none().flex().items_center().border_r_1().border_color(t.borderSoft)
    .child(div().w_full().truncate().when(isTitle, (el) => el.font_medium()).child(value.replaceAll("\n", " ⏎ "))));
  const number = (text) => h_flex().w(numberWidth).h_full().pr(8).flex_none().items_center().justify_end().text_color(t.faint).text_size(TEXT.small).border_r_1().border_color(t.border).child(text);
  return v_flex().flex_1().min_h(0)
    .child(div().id("table-sideways").flex_1().min_h(0).w_full().overflow_x_scroll().child(v_flex().w(total).min_w("100%").h_full().text_size(TEXT.note)
      .child(h_flex().h(CELL_HEIGHT + 2).flex_none().bg(t.accent).border_b_1().border_color(t.border).child(number("")).children(cells(titles, true)))
      .child(div().flex_1().min_h(0).relative()
        .child(v_virtual_list(TABLE, lines.length, CELL_HEIGHT, (index) => String(index), (range) => lines.slice(range.start, range.end).map((line, index) => h_flex().h(CELL_HEIGHT).w_full().border_b_1().border_color(t.borderSoft)
          .when((range.start + index) % 2 === 1, (el) => el.bg(withAlpha(t.muted, 0.04))).child(number(String(range.start + index + 1))).children(cells(line, false)))).absolute().inset_0())
        .child(Scrollbar.vertical(TABLE).absolute().inset_0()))))
    .child(h_flex().h(28).px(12).flex_none().items_center().border_t_1().border_color(t.borderSoft).text_size(TEXT.small).text_color(t.muted).child(`${plural(lines.length, "ligne")}, ${plural(titles.length, "colonne")}`));
}

function pictureView(file, t) {
  if (!file.picture && !file.isPreviewed) return loading(t);
  const { kind, size } = file.facts;
  const facts = `${KIND_WORDS[kind] ?? "Image"}, ${readableSize(size)}`;
  if (!file.picture) return emptyState("file-elsewhere", kind === "archive" ? "archive" : "file", facts, "Ce fichier ne s'affiche pas ici.", t, { action: openOutside(file, t) });
  return v_flex().flex_1().min_h(0).p(16).gap(12).items_center()
    .child(div().flex_1().min_h(0).w_full().relative().child(image(file.picture).absolute().inset_0().size_full()))
    .child(h_flex().gap(12).flex_none().items_center().text_size(TEXT.note).text_color(t.muted).child(facts).when(kind !== "image" && kind !== "text", (el) => el.child("Aperçu fixe")).child(openOutside(file, t)));
}

/** A very large text is read by parts, one at a time. */
function partsBar(file, t) {
  const turn = (id, glyph, hint, by) => iconButton(id, glyph, hint, t, (cx) => file.turnTo(file.part + by, cx), { size: 24, disabled: !(file.part + by >= 0 && file.part + by < file.parts) });
  return h_flex().h(34).px(12).gap(6).flex_none().items_center().border_b_1().border_color(t.borderSoft).text_size(TEXT.note).text_color(t.muted)
    .child(div().flex_1().min_w(0).truncate().child(`${readableSize(file.facts.size)}, lu par parties, en lecture seule`))
    .child(turn("part-before", "chevron-left", "Partie précédente", -1)).child(`${file.part + 1} / ${file.parts}`).child(turn("part-after", "chevron-right", "Partie suivante", 1))
    .child(openOutside(file, t));
}

/** @param {import("./files-document.js").OpenFile} file */
export function fileBody(file, t, width) {
  if (file.problem) return v_flex().p(12).gap(10).items_start().child(notice("file-problem", file.problem, "warning", t)).when(file.facts !== null, (el) => el.child(openOutside(file, t)));
  if (file.facts === null) return loading(t);
  if (file.reader) return file.reader.render(t, width);
  if (file.editor === null || file.view === "picture") return pictureView(file, t);
  if (file.view === "notebook") return file.notebook.render(t);
  if (file.view === "table") return tableView(file, t);
  if (file.view === "rendered") return scrollArea("file-rendered", v_flex().px(24).py(18).child(markdown("markdown", file.text, t, { onLink: followLink })));
  // The editor paints its numbers on the theme's background: the text stands on the same.
  return v_flex().flex_1().min_h(0)
    .when(file.facts.kind === "largeText", (el) => el.child(partsBar(file, t)))
    .child(div().flex_1().min_h(0).w_full().bg(theme().background).font_family(codeFont()).child(Editor.new(file.editor).size_full()));
}
