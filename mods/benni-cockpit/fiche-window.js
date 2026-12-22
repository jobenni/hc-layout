import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { theme, shared, props, closeOverlay, readTextFile, writeTextFile, appHome, window, checking } from "herdr";
import { ficheMeta } from "./recording-view.js";
import { consigneOf } from "./fiche.js";
import { CHAIN_FILES, RECORDINGS_FOLDER, chainFile } from "./recording-files.js";
import { RECORDING_KEY } from "./recorder.js";
import { sendRecordingRequest } from "./recording-open.js";
import { recordingSample } from "./recording-sample.js";
import { ICONS, notice, stepButton, textButton } from "./ui.js";

const SAVE_AFTER_MS = 1000;
const STATE_LOOK_MS = 400;
const ABANDON_CONFIRM_MS = 4000;
const SIDE_WIDTH = 240;

const reasonOf = (error) => String(error?.message ?? error);

/**
 * The fiche's review window (role "fiche", over the work column, props { chainId }): the draft the
 * worker wrote (<appHome>/cockpit-recordings/<chain>/draft.md) in an editor saved to that file
 * 1 s after the last keystroke, then « Valider et envoyer », the only way to a write into the
 * artefact, or « Abandonner ». A failed write keeps the validated fiche, with « Réessayer » and
 * « Copier la fiche ». The fiche never goes into shared() or props.
 */
export class FicheWindow {
  init(cx) {
    this.sample = checking() ? recordingSample(Date.now()) : null;
    this.chainId = this.sample ? "check-ready" : props()?.chainId ?? null;
    this.editor = TextareaState.new({ value: this.sample?.fiche ?? "" });
    this.text = this.sample?.fiche ?? ""; // what the editor holds
    this.onDisk = null; // the draft file's text as last read or written
    this.loaded = Boolean(this.sample);
    this.loadError = "";
    this.saveState = "idle"; // idle, saving, saved, failed
    this.saveError = "";
    this.saveTimer = null;
    this.saving = Promise.resolve();
    this.validated = false; // « Valider et envoyer » pressed: the chain's disappearance means sent
    this.abandoned = false; // « Abandonner » confirmed: the worker deletes the draft, nothing is saved any more
    this.armedAbandon = false;
    this.consigne = "fiche.md";
    this.handle = cx.focus_handle();
    this.editor.on("change", (_e, cx) => {
      if (this.validated || this.abandoned) return;
      this.text = this.editor.value();
      this.scheduleSave(cx);
      cx.notify();
    });
    this.editor.on("submit", (event, cx) => { if (event?.secondary) this.validate(cx); });
    if (this.sample) return;
    this.load(cx);
    this.watch = cx.timer.every(STATE_LOOK_MS, () => this.closeOnceSent());
  }

  draftPath() {
    return chainFile(`${appHome()}/${RECORDINGS_FOLDER}`, this.chainId, CHAIN_FILES.draft);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(this.draftPath());
        if (text === null) throw new Error("le brouillon n'existe plus");
        this.onDisk = text;
        this.text = text;
        this.editor.set_value(text);
        this.editor.set_selected_range({ start: text.length, end: text.length });
        this.loaded = true;
      } catch (error) {
        this.loadError = reasonOf(error);
      }
      // The keyboard goes to the editor while the fiche can change, else to the window (Esc, ⌘↵).
      if (this.loaded && this.chain()?.state === "ready") this.editor.focus();
      else this.handle.focus();
      this.consigne = consigneOf(await readTextFile(`${appHome()}/benni/fiche.md`).catch(() => null)).source === "fiche.md" ? "fiche.md" : "par défaut";
      cx.notify();
    });
  }

  chain() {
    if (this.sample) return this.sample.chains.find((chain) => chain.id === this.chainId) ?? null;
    const chains = shared(RECORDING_KEY)?.chains;
    return Array.isArray(chains) ? chains.find((chain) => chain.id === this.chainId) ?? null : null;
  }

  scheduleSave(cx) {
    this.saveTimer?.cancel();
    this.saveTimer = cx.timer.after(SAVE_AFTER_MS, async (cx) => {
      this.saveTimer = null;
      await this.saveNow();
      cx.notify();
    });
  }

  /** Writes the editor's text to draft.md when it differs, after any save under way. */
  saveNow() {
    this.saving = this.saving.then(async () => {
      if (this.sample || !this.loaded || this.abandoned || this.text === this.onDisk) return;
      const text = this.text;
      this.saveState = "saving";
      try {
        await writeTextFile(this.draftPath(), text, this.onDisk);
        this.onDisk = text;
        this.saveState = "saved";
        this.saveError = "";
      } catch (error) {
        this.saveState = "failed";
        this.saveError = reasonOf(error);
      }
    });
    return this.saving;
  }

  async flush() {
    this.saveTimer?.cancel();
    this.saveTimer = null;
    await this.saveNow();
  }

  // Herdr closes the window: what was typed is kept.
  async close() {
    this.watch?.cancel();
    await this.flush();
  }

  closeWindow() {
    if (checking()) return;
    closeOverlay(props().overlay);
  }

  // Also gives way to the write's terminal, where Johan approves db_write (Recorder.showWriteApproval).
  closeOnceSent() {
    const chain = this.chain();
    if (this.validated && (!chain || chain.awaitingApproval)) this.closeWindow();
  }

  // The editor gives way before the last save, so what is sent is what was on screen.
  validate(cx) {
    if (this.sample || this.validated || this.chain()?.state !== "ready" || !this.loaded) return;
    this.validated = true;
    this.editor.blur();
    this.handle.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      await this.flush();
      if (this.saveState === "failed") this.validated = false;
      else sendRecordingRequest("record-validate", { chainId: this.chainId });
      cx.notify();
    });
  }

  retry(cx) {
    this.validated = true;
    sendRecordingRequest("record-retry", { chainId: this.chainId });
    cx.notify();
  }

  abandon(cx) {
    if (!this.armedAbandon) {
      this.armedAbandon = true;
      cx.timer.after(ABANDON_CONFIRM_MS, (cx) => { this.armedAbandon = false; cx.notify(); });
      cx.notify();
      return;
    }
    this.armedAbandon = false;
    this.abandoned = true;
    this.saveTimer?.cancel();
    sendRecordingRequest("record-abandon", { chainId: this.chainId });
    this.closeWindow();
  }

  onKey(event, cx) {
    if (event.keystroke === "cmd-enter") {
      cx.stop_propagation();
      this.validate(cx);
    } else if (event.key === "escape") {
      cx.stop_propagation();
      cx.spawn(async () => { await this.flush(); this.closeWindow(); });
    }
  }

  header(chain, t) {
    return h_flex().h(42).flex_none().px(14).gap(10).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().flex_none().max_w(420).truncate().text_size(14).font_semibold().child(`Fiche · ${chain?.meeting?.title ?? ""}`))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(chain?.meeting ? ficheMeta(chain.meeting, chain.recordedMs) : ""))
      .child(h_flex().id("fiche-close").size(26).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
        .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).active((s) => s.bg(t.selected)).tooltip("Fermer (Esc)")
        .on_click((_e, cx) => { cx.stop_propagation(); cx.spawn(async () => { await this.flush(); this.closeWindow(); }); })
        .child(svg(ICONS.close).size(12)));
  }

  writeFailure(chain, t) {
    const reason = String(chain.error ?? "").trim().replace(/\.+$/, "");
    return notice("fiche-write-failed", t.ansi1)
      .child(div().whitespace_normal().child(`L'écriture dans l'artefact a échoué : ${reason}. La fiche validée est gardée.`))
      .child(h_flex().gap(8).justify_end()
        .child(stepButton("fiche-copy", "Copier la fiche", t.muted, (cx) => cx.write_to_clipboard(this.text)))
        .child(stepButton("fiche-retry", "Réessayer", t.accent, (cx) => this.retry(cx))));
  }

  // The editor while the fiche can change; once validated, the same text, plain and dimmed.
  editorCard(chain, t) {
    const editable = chain?.state === "ready" && !this.validated;
    const card = v_flex().id("fiche-editor").flex_1().min_h(0).rounded(10).bg(t.background).border_1().border_color(t.border).p(16);
    if (this.loadError) return card.child(div().text_size(12).text_color(t.ansi1).whitespace_normal().child(`Brouillon illisible : ${this.loadError}`));
    if (editable) return card.child(Textarea.new(this.editor).size_full().text_size(13).line_height("20px").text_color(t.foreground));
    return card.child(div().id("fiche-text").size_full().overflow_y_scroll().opacity(0.7).text_size(13).line_height("20px").whitespace_normal().child(this.text));
  }

  sideColumn(t) {
    const line = (text) => div().text_size(12).text_color(t.muted).whitespace_normal().child(text);
    return v_flex().w(SIDE_WIDTH).flex_none().p(14).gap(12).rounded(10).bg(t.background).border_1().border_color(t.border)
      .child(div().text_size(11).font_semibold().text_color(t.muted).child("À savoir"))
      .child(line("Rien n'est envoyé avant « Valider et envoyer »."))
      .child(line("Les sujets personnels ont été écartés."))
      .child(line("Après l'envoi, le transcript et ce brouillon sont supprimés."))
      .child(div().flex_1())
      .child(div().text_size(11).text_color(t.dim).child(`Consigne : ${this.consigne}`));
  }

  saveLine(t) {
    const text = { saving: "Enregistrement du brouillon…", saved: "Brouillon gardé", failed: `Brouillon non gardé : ${this.saveError}` }[this.saveState];
    if (!text) return null;
    return div().flex_none().text_size(11).text_color(this.saveState === "failed" ? t.ansi1 : t.dim).child(text);
  }

  footer(chain, t) {
    const state = chain?.state;
    const sending = state === "sending" || (this.validated && state === "ready");
    const shortcut = window()?.platform === "macos" ? "⌘↵" : "Ctrl+↵";
    const abandon = h_flex().id("fiche-abandon-wrap").tooltip("Supprime le transcript et le brouillon.")
      .child(textButton("fiche-abandon", this.armedAbandon ? "Confirmer l'abandon" : "Abandonner", this.armedAbandon ? "danger" : "plain", t, (cx) => this.abandon(cx)));
    return h_flex().h(48).flex_none().px(14).gap(10).items_center().border_t(1).border_color(t.border).bg(t.chrome)
      .when(state !== "sending" && !sending, (el) => el.child(abandon))
      .child(div().flex_1())
      .children([this.saveLine(t)].filter(Boolean))
      .when(state === "ready" || sending, (el) => el.child(textButton("fiche-validate", sending ? "Envoi…" : "Valider et envoyer", "primary", t, (cx) => this.validate(cx),
        { disabled: sending || !this.loaded, shortcut: sending ? null : shortcut })));
  }

  gone(t) {
    return v_flex().flex_1().items_center().justify_center().gap(10)
      .child(div().text_size(13).text_color(t.muted).child("Cette fiche n'existe plus."))
      .child(textButton("fiche-gone-close", "Fermer", "plain", t, () => this.closeWindow()));
  }

  view(chain, t) {
    const body = !chain
      ? this.gone(t)
      : h_flex().flex_1().min_h(0).p(8).gap(8).items_start()
        .child(v_flex().flex_1().min_w(0).h_full().gap(8)
          .when(chain.state === "failed", (el) => el.child(this.writeFailure(chain, t)))
          .child(this.editorCard(chain, t)))
        .child(this.sideColumn(t).h_full());
    return v_flex().id("fiche-window").size_full().bg(t.canvas).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((event, cx) => this.onKey(event, cx))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(this.header(chain, t))
      .child(body)
      .when(Boolean(chain), (el) => el.child(this.footer(chain, t)));
  }

  // Under `herdr-app check`: the fiche to review, being sent, not sent, and gone.
  checkViews(t) {
    const views = [];
    for (const id of ["check-ready", "check-sending", "check-failed", null]) {
      this.chainId = id;
      views.push(div().h(480).child(this.view(this.chain(), t)));
    }
    this.chainId = "check-ready";
    return v_flex().children(views);
  }

  render() {
    const t = theme();
    return div().size_full().child(this.sample ? this.checkViews(t) : this.view(this.chain(), t));
  }
}
