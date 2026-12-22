// What Claude waits for, above the composer: an authorization, answers to questions, or a decision on a plan, for the
// thread itself or for one of its sub-agents. Also the messages waiting for their turn.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { pickFiles } from "herdr";
import { setTyping } from "../client-commands.js";
import { badge, button, iconButton, kbd } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { diffView } from "../ui/diff.js";
import { icon } from "../ui/icons.js";
import { codeBlock } from "../ui/markdown.js";
import { BODY_LINE, CODE_LINE, RADIUS, TEXT, monoFont } from "../ui/tokens.js";
import { fieldsToShow, questionAnswers, trustParts } from "./composer-model.js";
import { chatWidth } from "./settings-preferences.js";

const NEWS_LINES = 6;

const card = (id, tint) => v_flex().id(id).w_full().max_w(chatWidth()).rounded(RADIUS.card).border_1().border_color(withAlpha(tint, 0.4));

export class RequestPanel {
  constructor(engine) {
    this.engine = engine;
    this.request = null;
    this.sending = false;
  }

  /** Call when the thread's requests change. The one shown stays until it is answered; a new one starts with empty answers. */
  follow(requests) {
    this.requests = requests;
    this.show(requests.find(({ id }) => id === this.request?.id) ?? requests[0] ?? null);
  }

  show(request) {
    if (request?.id === this.request?.id) return;
    this.request = request;
    this.sending = false;
    this.picked = {};
    this.written = {};
    this.page = 0;
    this.fields = [];
    const placeholders = { question: () => request.questions.map(() => "Ou écris ta propre réponse"), plan: () => ["Ce qu'il faut changer dans le plan"], approval: () => ["Dire à Claude ce qu'il doit faire à la place"], trust: () => [] };
    /** The MCP servers the person ticked among those a yes to the folder leaves off. */
    this.trustedServers = new Set();
    if (request) this.fields = placeholders[request.kind]().map((placeholder, index) => this.field(placeholder, index));
  }

  /** The request before or after the one shown, when several wait at once. */
  turnTo(direction, cx) {
    const at = this.requests.findIndex(({ id }) => id === this.request.id);
    this.show(this.requests[(at + direction + this.requests.length) % this.requests.length]);
    cx.notify();
  }

  field(placeholder, index) {
    const field = InputState.new({ placeholder });
    field.on("change", (_event, cx) => { this.written[index] = field.value(); cx.notify(); });
    field.on("submit", (_event, cx) => this.advance(cx));
    field.on("focus", () => setTyping(true));
    field.on("blur", () => setTyping(false));
    return field;
  }

  /** Files that go with an answer: Claude gets their paths in its words. */
  attach(index, paths, cx) {
    const field = this.fields[index];
    field.set_value([field.value().trim(), ...paths.map((path) => `@${path}`)].filter(Boolean).join(" "));
    this.written[index] = field.value();
    cx.notify();
  }

  attachButton(index, t) {
    return iconButton(`answer-files-${index}`, "paperclip", "Joindre des fichiers à la réponse", t, (cx) => cx.spawn(async (cx) => {
      const paths = await pickFiles({ prompt: "Joindre", multiple: true });
      if (paths) this.attach(index, paths, cx);
    }), { size: 24 });
  }

  respond(cx, decision, extra = {}) {
    if (this.sending) return;
    this.sending = true;
    const id = this.thread;
    this.engine.act(cx, "thread.respond", { id, request: this.request.id, decision, ...extra });
    cx.timer.after(4000, (cx) => { this.sending = false; cx.notify(); });
    cx.notify();
  }

  advance(cx) {
    const { request } = this;
    const words = (this.written[0] ?? "").trim();
    if (request.kind !== "question") return this.respond(cx, "deny", words ? { message: words } : {});
    if (this.page < request.questions.length - 1) { this.page += 1; return cx.notify(); }
    const answers = questionAnswers(request.questions, this.picked, this.written);
    if (answers) this.respond(cx, "allow", { answers });
  }

  pick(question, optionLabel, cx) {
    const chosen = this.picked[this.page] ?? [];
    if (question.multiple) {
      this.picked[this.page] = chosen.includes(optionLabel) ? chosen.filter((one) => one !== optionLabel) : [...chosen, optionLabel];
      return cx.notify();
    }
    this.picked[this.page] = [optionLabel];
    this.advance(cx);
    cx.notify();
  }

  /** « 3 »: the third option, from the keyboard while nothing is written. */
  pickNumber(number, cx) {
    const question = this.request?.questions?.[this.page];
    const option = question?.options[number - 1];
    if (option) this.pick(question, option.label, cx);
  }

  /** `subagents` are the thread's: a request may come from one of them. */
  render(thread, subagents, t) {
    this.thread = thread;
    const asker = this.request?.subagent ? subagents.find(({ id }) => id === this.request.subagent) : null;
    const several = (this.requests?.length ?? 0) > 1;
    if (!this.request?.subagent && !several) return this.panel(t);
    const at = this.requests.findIndex(({ id }) => id === this.request.id);
    return v_flex().w_full().max_w(chatWidth()).gap(6)
      .child(h_flex().h(24).px(6).gap(6).items_center().text_size(TEXT.note).text_color(t.muted)
        .when(Boolean(this.request.subagent), (el) => el.child(icon("bot", 14, t.info)).child(div().flex_1().min_w(0).truncate().child(`Sous-agent : ${asker?.description || asker?.name || "sans nom"}`)))
        .when(!this.request.subagent, (el) => el.child(div().flex_1().child("Claude")))
        .when(several, (el) => el.child(iconButton("request-previous", "chevron-left", "Demande précédente", t, (cx) => this.turnTo(-1, cx), { size: 22 }))
          .child(`${at + 1} sur ${this.requests.length} demandes`).child(iconButton("request-next", "chevron-right", "Demande suivante", t, (cx) => this.turnTo(1, cx), { size: 22 }))))
      .child(this.panel(t));
  }

  panel(t) {
    switch (this.request?.kind) {
      case "approval": return this.approval(this.request, t);
      case "question": return this.question(this.request, t);
      case "plan": return this.plan(t);
      case "trust": return this.trust(this.request, t);
      default: return div();
    }
  }

  words(t) {
    return h_flex().flex_1().min_w(120).h(28).px(10).items_center().rounded(RADIUS.lg).border_1().border_color(t.input).text_size(TEXT.row).on_drop((event, cx) => this.attach(0, event.paths, cx)).child(div().flex_1().min_w(0).child(Input.new(this.fields[0]))).child(this.attachButton(0, t));
  }

  approval(request, t) {
    const disabled = this.sending;
    const refusal = (this.written[0] ?? "").trim();
    return card("approval", t.warning).bg(t.card).p(14).gap(10)
      .child(h_flex().gap(8).items_center().text_size(TEXT.body).font_medium().child(icon("shield", 16, t.warning)).child(div().flex_1().min_w(0).truncate().child(request.title)).child(badge(request.tool, t.muted)))
      .when(request.detail !== "", (el) => el.child(codeBlock("approval-detail", request.detail, t, { title: request.tool, tallest: 180, language: request.tool === "Bash" ? "bash" : null })))
      .children(this.otherFields(request, t))
      .when(request.diff !== null, (el) => el.child(div().id("approval-diff").max_h(260).overflow_y_scroll().child(diffView("approval-diff-lines", request.diff, t))))
      .child(h_flex().gap(8).items_center()
        .child(this.words(t))
        .child(button("deny", "Refuser", "outline", t, (cx) => this.respond(cx, "deny", refusal ? { message: refusal } : {}), { disabled }))
        .when(request.canAlways, (el) => el.child(button("always", "Toujours autoriser", "outline", t, (cx) => this.respond(cx, "always"), { disabled })))
        .child(button("allow", "Autoriser", "primary", t, (cx) => this.respond(cx, "allow"), { disabled })))
      .when(request.canAlways, (el) => el.child(v_flex().id("always-grants").w_full().gap(2).text_size(TEXT.note).text_color(t.muted)
        .child("« Toujours autoriser » accorde aussi :").children((request.always ?? []).map((grant) => div().w_full().pl(10).whitespace_normal().child(`• ${grant}`)))));
  }

  /** Everything the tool was given that is not already shown above: a mail, an address, an option of a command. */
  otherFields({ tool, diff, input }, t) {
    const fields = fieldsToShow({ tool, diff, input });
    if (fields.length === 0) return [];
    const isCut = fields.some(({ leftOut }) => leftOut > 0);
    return [
      v_flex().id("approval-fields").w_full().max_h(260).overflow_y_scroll().p(10).gap(8).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.code)
        .children(fields.map(({ name, value }) => v_flex().w_full().gap(2)
          .child(div().text_size(TEXT.small).font_medium().text_color(t.muted).child(name))
          .child(div().w_full().whitespace_normal().font_family(monoFont()).text_size(TEXT.note).line_height(CODE_LINE).child(value || " ")))),
      ...(isCut ? [div().w_full().whitespace_normal().text_size(TEXT.note).text_color(t.warning).child("Une partie n'est pas affichée : le contenu est trop long.")] : []),
    ];
  }

  question(request, t) {
    const question = request.questions[this.page];
    const chosen = this.picked[this.page] ?? [];
    const last = this.page === request.questions.length - 1;
    const ready = last ? questionAnswers(request.questions, this.picked, this.written) !== null : chosen.length > 0 || Boolean(this.written[this.page]?.trim());
    return card("question", t.question).bg(t.card).p(14).gap(10)
      .child(h_flex().gap(8).items_center().child(badge(question.header, t.question)).child(div().flex_1())
        .when(request.questions.length > 1, (el) => el.child(div().text_size(TEXT.note).text_color(t.muted).child(`${this.page + 1} sur ${request.questions.length}`))))
      .child(div().text_size(TEXT.body).line_height(BODY_LINE).font_medium().whitespace_normal().child(question.question))
      .child(v_flex().gap(2).children(question.options.map((option, index) => {
        const on = chosen.includes(option.label);
        return h_flex().id(`option-${this.page}-${index}`).w_full().px(8).py(6).gap(10).items_start().rounded(RADIUS.lg).cursor_pointer().when(on, (el) => el.bg(t.accent)).hover((s) => s.bg(t.hover))
          .on_click((_event, cx) => this.pick(question, option.label, cx))
          .child(h_flex().mt(2).size(16).flex_none().items_center().justify_center().rounded(question.multiple ? RADIUS.sm : 8).border_1().border_color(on ? t.primary : t.muted).when(on, (el) => el.bg(t.primary).child(icon("check", 11, t.primaryForeground))))
          .child(v_flex().flex_1().min_w(0).gap(2).child(div().text_size(TEXT.body).font_medium().child(option.label))
            .when(Boolean(option.description), (el) => el.child(div().whitespace_normal().text_size(TEXT.note).text_color(t.faint).child(option.description)))
            .when(on && Boolean(option.preview), (el) => el.child(codeBlock(`preview-${index}`, option.preview, t, { title: "aperçu", tallest: 200 }))))
          .child(kbd(String(index + 1), t));
      })))
      .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().h(28).px(10).items_center().rounded(RADIUS.lg).border_1().border_color(t.input).text_size(TEXT.row).on_drop((event, cx) => this.attach(this.page, event.paths, cx)).child(div().flex_1().min_w(0).child(Input.new(this.fields[this.page]))).child(this.attachButton(this.page, t)))
        .child(button("skip", "Ignorer", "ghost", t, (cx) => this.respond(cx, "deny"), { disabled: this.sending }))
        .when(this.page > 0, (el) => el.child(button("previous", "Précédente", "outline", t, (cx) => { this.page -= 1; cx.notify(); })))
        .child(button("next", last ? "Répondre" : "Suivante", "primary", t, (cx) => this.advance(cx), { disabled: !ready || this.sending })));
  }

  /**
   * What this folder would run or make Claude obey, shown before anything of it starts. Neither answer is put forward,
   * and Enter gives none.
   */
  trust(sheet, t) {
    const disabled = this.sending;
    const allow = (cx) => this.respond(cx, "allow", this.trustedServers.size > 0 ? { servers: [...this.trustedServers] } : {});
    const parts = trustParts(sheet);
    return card("trust", t.warning).bg(t.card).p(14).gap(10)
      .child(h_flex().gap(8).items_center().text_size(TEXT.body).font_medium().child(icon("shield", 16, t.warning)).child(div().flex_1().min_w(0).child("Claude ne s'est jamais lancé dans ce dossier")))
      .child(div().whitespace_normal().text_size(TEXT.row).text_color(t.muted).child(sheet.folder))
      .when(sheet.differs.length > 0, (el) => el.child(div().whitespace_normal().text_size(TEXT.note).text_color(t.warning).child(`Ce worktree n'a pas les mêmes fichiers que le checkout du projet : ${sheet.differs.join(", ")}`)))
      .child(parts.length === 0
        ? div().text_size(TEXT.row).text_color(t.muted).child("Il n'apporte ni commande, ni serveur, ni consigne pour Claude.")
        : v_flex().id("trust-parts").w_full().max_h(320).overflow_y_scroll().p(10).gap(12).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.code).children(parts.map((part) => this.trustPart(part, t))))
      .child(h_flex().justify_end().gap(8)
        .child(button("trust-no", "Ne pas lancer", "outline", t, (cx) => this.respond(cx, "deny"), { disabled }))
        .child(button("trust-yes", "Faire confiance à ce dossier", "outline", t, allow, { disabled })));
  }

  trustPart({ title, isRun, lines }, t) {
    const tick = (name) => (_event, cx) => { cx.stop_propagation(); if (!this.trustedServers.delete(name)) this.trustedServers.add(name); cx.notify(); };
    return v_flex().w_full().gap(4)
      .child(div().text_size(TEXT.small).font_medium().text_color(isRun ? t.warning : t.muted).child(title))
      .children(lines.map(({ text, note, server }, index) => h_flex().id(`trust-${title}-${index}`).w_full().gap(8).items_start().when(Boolean(server), (el) => el.cursor_pointer().on_click(tick(server)))
        .when(Boolean(server), (el) => el.child(h_flex().mt(1).size(15).flex_none().items_center().justify_center().rounded(RADIUS.sm).border_1().border_color(t.muted).when(this.trustedServers.has(server), (box) => box.bg(t.primary).child(icon("check", 11, t.primaryForeground)))))
        .child(v_flex().flex_1().min_w(0)
          .child(div().w_full().whitespace_normal().font_family(monoFont()).text_size(TEXT.note).line_height(CODE_LINE).child(text))
          .when(Boolean(note), (el) => el.child(div().w_full().whitespace_normal().text_size(TEXT.small).text_color(t.muted).child(note))))));
  }

  plan(t) {
    const disabled = this.sending;
    const changes = (this.written[0] ?? "").trim();
    return card("plan-decision", t.question).bg(t.card).p(14).gap(10)
      .child(h_flex().gap(8).items_center().text_size(TEXT.body).font_medium().child(icon("list-checks", 16, t.question)).child("Le plan est prêt. On y va ?"))
      .child(h_flex().gap(8).items_center()
        .child(this.words(t))
        .child(button("revise", "Revoir le plan", "outline", t, (cx) => this.respond(cx, "deny", changes ? { message: changes } : {}), { disabled }))
        .child(button("implement-asking", "Appliquer, en demandant", "outline", t, (cx) => this.respond(cx, "allow", { runtimeMode: "default" }), { disabled }))
        .child(button("implement", "Appliquer", "primary", t, (cx) => this.respond(cx, "allow", { runtimeMode: "acceptEdits" }), { disabled })));
  }
}

/** Messages waiting for the turn to end: dashed, right aligned; each can be changed, sent now or taken back. */
export class Queue {
  constructor(engine) {
    this.engine = engine;
    /** { id, field } while a message is being changed. */
    this.editing = null;
    /** The news shown whole. */
    this.unfolded = null;
  }

  edit(message, cx) {
    const field = TextareaState.new({ value: message.text, rows: 2 });
    field.set_auto_grow(2, 9);
    field.on("focus", () => setTyping(true));
    field.on("blur", () => setTyping(false));
    this.editing = { id: message.id, field };
    cx.timer.after(30, () => field.focus());
    cx.notify();
  }

  editLast(queue, cx) {
    const last = queue.findLast((message) => !message.automatic);
    if (last) this.edit(last, cx);
  }

  save(thread, cx) {
    const { id, field } = this.editing;
    const text = field.value().trim();
    this.editing = null;
    if (text) this.engine.act(cx, "thread.queue.edit", { id: thread, message: id, text });
    cx.notify();
  }

  /** `news` is that of the watched pull request (PullRequestWatch.news), null when there is none. */
  render(thread, queue, news, t) {
    return v_flex().w_full().gap(4).items_end().children(queue.map((message, index) => {
      if (this.editing?.id === message.id) return this.form(thread, t);
      return message.automatic === "watch" ? this.news(thread, message, news?.message === message.id ? news : null, t) : this.message(thread, message, index, t);
    }));
  }

  /** Written by this app: read, sent now or dropped, never changed. Held, it says why and waits for the person. */
  news(thread, message, news, t) {
    const isHeld = news?.waitsFor === "person";
    const tint = isHeld ? t.warning : t.info;
    const when = { turn: "Partira à la fin du tour.", limit: "Partira à la remise à zéro de la limite." }[news?.waitsFor] ?? "";
    const key = `news-${message.id}`;
    const lines = message.text.split("\n");
    const isLong = lines.length > NEWS_LINES;
    const isOpen = this.unfolded === message.id;
    return v_flex().id(key).w_full().p(12).gap(8).rounded(RADIUS.card).border_1().border_color(withAlpha(tint, 0.4)).bg(t.card).text_size(TEXT.row)
      .child(h_flex().gap(8).items_center().child(icon("eye", 14, tint)).child(div().flex_1().min_w(0).font_medium().child(isHeld ? "Nouvelles de la pull request, en attente de ton accord" : "Nouvelles de la pull request"))
        .child(button(`${key}-send`, "Envoyer maintenant", isHeld ? "primary" : "outline", t, (cx) => this.engine.act(cx, "thread.queue.steer", { id: thread, message: message.id }), { height: 24 }))
        .child(iconButton(`${key}-drop`, "x", "Ne pas l'envoyer", t, (cx) => this.engine.act(cx, "thread.queue.drop", { id: thread, message: message.id }), { size: 24 })))
      .child(div().whitespace_normal().text_size(TEXT.note).text_color(isHeld ? t.warning : t.muted).child(isHeld ? news.why ?? "Claude ne repartira pas sans toi." : when))
      .child(div().w_full().whitespace_normal().text_color(t.muted).child(isLong && !isOpen ? `${lines.slice(0, NEWS_LINES).join("\n")}…` : message.text))
      .when(isLong, (el) => el.child(h_flex().child(button(`${key}-more`, isOpen ? "Réduire" : "Tout lire", "ghost", t, (cx) => { this.unfolded = isOpen ? null : message.id; cx.notify(); }, { height: 24 }))));
  }

  message(thread, message, index, t) {
    const act = (name, glyph, hint, press) => iconButton(`${name}-${message.id}`, glyph, hint, t, press, { size: 24 });
    return h_flex().id(`queued-${message.id}`).max_w("80%").pl(12).pr(6).py(6).gap(4).items_center().rounded(RADIUS.card).border_1().border_dashed().border_color(message.undelivered ? withAlpha(t.warning, 0.6) : withAlpha(t.muted, 0.45)).text_size(TEXT.body).text_color(t.muted)
      .child(icon(message.undelivered ? "triangle-alert" : "clock", 13, message.undelivered ? t.warning : null))
      .child(div().min_w(0).px(4).whitespace_normal().child(message.text || "Fichiers joints"))
      .when(message.undelivered === true, (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.warning).child("Pas reçu par Claude")))
      .when(message.attachments.length > 0, (el) => el.child(h_flex().gap(3).items_center().text_size(TEXT.note).child(icon("paperclip", 12)).child(String(message.attachments.length))))
      .child(act("edit", "pencil", "Modifier (Alt+Haut pour le dernier)", (cx) => this.edit(message, cx)))
      .child(act("steer", message.undelivered ? "rotate-ccw" : "corner-down-right", message.undelivered ? "Réessayer maintenant" : index === 0 ? "Envoyer maintenant, sans attendre la fin (Ctrl+Entrée)" : "Envoyer maintenant, sans attendre la fin", (cx) => this.engine.act(cx, "thread.queue.steer", { id: thread, message: message.id })))
      .child(act("drop", "x", "Retirer de la file", (cx) => this.engine.act(cx, "thread.queue.drop", { id: thread, message: message.id })));
  }

  form(thread, t) {
    return v_flex().id("queue-edit").w("80%").p(10).gap(8).rounded(RADIUS.card).border_1().border_color(t.primary).bg(t.card).text_size(TEXT.body).line_height(BODY_LINE)
      .child(Textarea.new(this.editing.field))
      .child(h_flex().justify_end().gap(6)
        .child(button("queue-cancel", "Annuler", "ghost", t, (cx) => { this.editing = null; cx.notify(); }, { height: 24 }))
        .child(button("queue-save", "Enregistrer", "primary", t, (cx) => this.save(thread, cx), { height: 24 })));
  }
}
