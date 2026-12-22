// A notebook as it reads: its cells in order, code with what it printed and drew.

import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { scrollArea } from "../ui/controls.js";
import { codeBlock, markdown } from "../ui/markdown.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { readNotebook } from "./files-kinds-model.js";
import { embeddedPicture } from "./files-pictures.js";
import { followLink } from "./side-links.js";

const CELLS_FIRST = 80;
const PICTURE_HEIGHT = 320;

export class NotebookView {
  /** Null when the text is no notebook. */
  static of(text, cx) {
    const notebook = readNotebook(text);
    return notebook ? new NotebookView(notebook, cx) : null;
  }

  constructor(notebook, cx) {
    this.notebook = notebook;
    this.pictures = new Map();
    const drawn = notebook.cells.flatMap((cell) => (cell.outputs ?? []).filter(({ kind }) => kind === "picture"));
    cx.spawn(async (cx) => {
      for (const output of drawn) {
        this.pictures.set(output, await embeddedPicture(output.base64).catch(() => null));
        cx.notify();
      }
    });
  }

  output(output, id, t) {
    if (output.kind === "markdown") return markdown(id, output.text, t, { onLink: followLink });
    if (output.kind === "text") return codeBlock(id, output.text, t, { title: output.isError ? "erreur" : "résultat", tallest: 320, tint: output.isError ? t.error : null });
    const picture = this.pictures.get(output);
    return div().id(id).w_full().h(PICTURE_HEIGHT).relative().rounded(RADIUS.lg).bg("#ffffff").overflow_hidden().when(Boolean(picture), (el) => el.child(image(picture).absolute().inset_0().size_full()));
  }

  render(t) {
    const { cells, language } = this.notebook;
    return scrollArea("notebook", v_flex().px(20).py(16).gap(14).children(cells.slice(0, CELLS_FIRST).map((cell, index) => (cell.kind === "markdown" ? markdown(`cell-${index}`, cell.text, t, { onLink: followLink })
      : v_flex().w_full().gap(6)
        .child(h_flex().w_full().gap(8).items_start().child(div().w(34).pt(8).flex_none().text_right().text_size(TEXT.small).text_color(t.faint).child(cell.count === null ? "[ ]" : `[${cell.count}]`)).child(div().flex_1().min_w(0).child(codeBlock(`cell-${index}`, cell.text, t, { title: language, language }))))
        .children(cell.outputs.map((output, at) => div().w_full().pl(42).child(this.output(output, `cell-${index}-out-${at}`, t)))))))
      .when(cells.length > CELLS_FIRST, (el) => el.child(div().py(8).text_color(t.muted).child(`${cells.length - CELLS_FIRST} cellules de plus : la source les montre toutes.`))));
  }
}
