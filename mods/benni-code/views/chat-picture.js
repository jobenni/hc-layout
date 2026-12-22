// A picture above the window, as large as it fits, zoomed by a pinch, the buttons or a double click.

import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, exec, openOverlay } from "herdr";
import { iconButton } from "../ui/controls.js";
import { baseName } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { loadPicture } from "../ui/pictures.js";
import { RADIUS, TEXT, tokens, zoomOf } from "../ui/tokens.js";

const LONGEST_SIDE = 2600;
const LARGEST = 8;
const STEP = 1.4;
const BAR_HEIGHT = 44;

export const openPicture = (path) => openOverlay({ mod: "benni-code", props: { role: "picture", path }, kind: "dialog", frame: "none", width: 0.92, height: 0.92 });

export class PictureScreen {
  constructor(_engine, { path, overlay }) {
    this.path = path;
    this.overlay = overlay;
    this.picture = undefined;
    this.scale = 1;
    this.size = null;
  }

  init(cx) {
    cx.spawn(async (cx) => { this.picture = await loadPicture(this.path, LONGEST_SIDE); cx.notify(); });
  }

  zoomBy(factor, cx) {
    this.scale = Math.min(LARGEST, Math.max(1, this.scale * factor));
    cx.notify();
  }

  render() {
    const t = tokens();
    const zoom = zoomOf();
    const room = this.size && { width: this.size.width / zoom, height: this.size.height / zoom - BAR_HEIGHT };
    return v_flex().id("picture").size_full().rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.background).text_color(t.foreground).overflow_hidden()
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(h_flex().h(BAR_HEIGHT).pl(16).pr(8).gap(4).flex_none().items_center().border_b_1().border_color(t.border).text_size(TEXT.row)
        .child(div().flex_1().min_w(0).truncate().font_medium().child(baseName(this.path)))
        .child(div().w(48).text_right().text_size(TEXT.note).text_color(t.muted).child(`${Math.round(this.scale * 100)} %`))
        .child(iconButton("picture-smaller", "minus", "Réduire", t, (cx) => this.zoomBy(1 / STEP, cx), { disabled: this.scale === 1 }))
        .child(iconButton("picture-larger", "plus", "Agrandir", t, (cx) => this.zoomBy(STEP, cx), { disabled: this.scale === LARGEST }))
        .child(iconButton("picture-open", "external-link", "Ouvrir dans son application", t, () => exec("open", [this.path])))
        .child(iconButton("picture-finder", "folder-open", "Montrer dans le Finder", t, () => exec("open", ["-R", this.path])))
        .child(iconButton("picture-close", "x", "Fermer (Échap)", t, () => closeOverlay(this.overlay))))
      .child(this.body(room, t));
  }

  body(room, t) {
    if (this.picture === null) return v_flex().flex_1().items_center().justify_center().gap(8).text_color(t.muted).child(icon("image", 22)).child("Cette image ne peut pas s'afficher ici.");
    if (!this.picture || !room) return v_flex().flex_1().items_center().justify_center().child(spinner(20, t.muted));
    return div().id("picture-area").flex_1().min_h(0).w_full().overflow_scroll()
      .on_pinch((event, cx) => this.zoomBy(1 + event.delta, cx))
      .child(div().id("picture-image").w(room.width * this.scale).h(room.height * this.scale).flex_none()
        .on_click((event, cx) => { if (event.click_count === 2) this.zoomBy(this.scale === 1 ? 2 : 1 / LARGEST, cx); })
        .child(image(this.picture).size_full()));
  }
}
