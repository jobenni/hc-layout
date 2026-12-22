// One review thread: the comments on a line, answering them, resolving them, handing them to Claude.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { badge, button } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { CODE_LINE, RADIUS, TEXT, monoFont } from "../ui/tokens.js";
import { commentCard, foldedText, personLabel, readable, since } from "./pull-requests-parts.js";
import { codeFont } from "./settings-preferences.js";

const HUNK_LINES = 6;

const placeOf = ({ path, line, startLine }) => (line === null ? path : `${path}:${startLine && startLine !== line ? `${startLine}-` : ""}${line}`);

/** The end of the diff a thread was written on. */
export function hunkLines(diffHunk, t) {
  return v_flex().w_full().rounded(RADIUS.md).border_1().border_color(t.border).bg(t.code).overflow_hidden().font_family(codeFont()).text_size(TEXT.small).line_height(CODE_LINE)
    .children(diffHunk.split("\n").filter((line) => !line.startsWith("@@")).slice(-HUNK_LINES).map((line) => {
      const tint = { "+": t.added, "-": t.removed }[line[0]] ?? null;
      return h_flex().w_full().items_start().px(8).when(tint !== null, (el) => el.bg(withAlpha(tint, 0.11))).child(div().w(12).flex_none().text_color(tint ?? t.faint).child(line[0] ?? " ")).child(div().flex_1().min_w(0).whitespace_normal().text_color(t.foreground).child(line.slice(1) || " "));
    }));
}

/**
 * `host`: replyTo → { thread, editor } or null, startReply(thread, cx), resolve(thread, cx), fix(thread, cx),
 * talk (CommentActions), forge ("github" or "azure"), openInCode?(thread, cx), busy → a Set of thread ids. `open` holds the ids shown whole; a resolved thread starts folded.
 */
export function reviewThreadCard(thread, t, host, { open, onFlip, withPlace = true }) {
  const now = Date.now();
  const [first, ...replies] = thread.comments;
  if (!first) return div();
  const id = `thread-${thread.id}`;
  if (thread.resolved && !open.has(id)) {
    return h_flex().id(id).w_full().min_h(36).px(12).gap(8).items_center().rounded(RADIUS.lg).border_1().border_color(t.border).cursor_pointer().hover((s) => s.bg(t.accent)).on_click((_event, cx) => onFlip(id, cx)).text_size(TEXT.note).text_color(t.muted)
      .child(icon("chevron-right", 12)).child(icon("circle-check", 13, t.success)).child(div().flex_none().max_w(150).child(personLabel(first.author, t)))
      .child(div().flex_1().min_w(0).truncate().child(readable(first.body).split("\n")[0]))
      .when(replies.length > 0, (el) => el.child(div().flex_none().child(plural(replies.length, "réponse"))));
  }
  const isBusy = host.busy.has(thread.id);
  const replying = host.replyTo?.thread === thread.id ? host.replyTo.editor : null;
  const { talk } = host;
  const tools = [
    ...talk.editButton(first, t),
    ...(thread.outdated ? [badge("Ancienne version", t.muted)] : []),
    ...(thread.resolved ? [button(`${id}-fold`, "Replier", "ghost", t, (cx) => onFlip(id, cx), { height: 24 })] : [button(`${id}-fix`, "Corriger", "ghost", t, (cx) => host.fix(thread, cx), { icon: "hammer", height: 24, hint: "Ouvrir un thread qui corrige ce point" })]),
    ...(thread.canResolve ? [button(`${id}-resolve`, isBusy ? "…" : thread.resolved ? "Rouvrir" : "Résoudre", "ghost", t, (cx) => host.resolve(thread, cx), { icon: thread.resolved ? "rotate-ccw" : "check", height: 24, disabled: isBusy })] : []),
  ];
  const text = (comment) => v_flex().w_full().gap(8).child(talk.body(comment, () => foldedText(`comment-${comment.id}`, comment.body, t, { open, onFlip }), t)).child(talk.reactions(comment.id, comment.id, comment.reactions, t, { host: host.forge }));
  const place = withPlace && thread.path !== null ? h_flex().id(`${id}-place`).w_full().px(12).pt(8).gap(6).items_center().text_size(TEXT.note).text_color(t.muted).font_family(monoFont())
    .when(Boolean(host.openInCode), (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => host.openInCode(thread, cx))).child(icon("file-code", 12)).child(div().min_w(0).truncate().child(placeOf(thread))) : null;
  const below = [
    ...replies.map((reply) => v_flex().w_full().px(12).py(8).gap(6).border_t_1().border_color(t.borderSoft)
      .child(h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted).child(div().min_w(0).text_color(t.foreground).font_medium().child(personLabel(reply.author, t))).child(since(reply.at, now)).children(talk.editButton(reply, t)))
      .child(text(reply))),
    ...(replying ? [div().w_full().px(12).py(10).border_t_1().border_color(t.borderSoft).child(replying.render(`${id}-reply`, t))]
      : thread.canReply ? [h_flex().w_full().px(8).py(4).border_t_1().border_color(t.borderSoft).child(button(`${id}-answer`, "Répondre", "ghost", t, (cx) => host.startReply(thread, cx), { icon: "reply", height: 24 }))] : []),
  ];
  const body = v_flex().w_full().gap(8).when(withPlace && Boolean(thread.diffHunk), (el) => el.child(hunkLines(thread.diffHunk, t))).child(text(first));
  return commentCard(id, { author: first.author, at: first.at, url: first.url }, t, now, { right: tools, body: v_flex().w_full().gap(8).when(place !== null, (el) => el.child(place.px(0).pt(0))).child(body), below });
}
