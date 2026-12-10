import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { theme, shared, props, closeOverlay, checking } from "herdr";
import { defaultMeeting, parisDay } from "./agenda.js";
import { pickerRows, pickerDateLine, agendaNeedsRead, startProblem } from "./recording-view.js";
import { ALREADY_RECORDING } from "./recording.js";
import { RECORDING_KEY, AGENDA_KEY } from "./recorder.js";
import { sendRecordingRequest } from "./recording-open.js";
import { recordingSample } from "./recording-sample.js";
import { notice, textButton, skeletonBar } from "./ui.js";

const OUTCOME_LOOK_MS = 300;
const SOURCES = [
  { id: "presentiel", label: "Présentiel · micro" },
  { id: "teams", label: "Appel Teams · micro + Mac" },
];
const ROW_HEIGHT = 40;

const agendaOf = (value) => (value && typeof value === "object" ? value : null);

/**
 * « Enregistrer une réunion » (role "record", a 340 by 420 popup under the mic button, or a dialog
 * from the palette): today's meetings read by the worker (shared "benni.cockpit.agenda", read again
 * when older than 5 minutes), the one under way or starting within 15 minutes chosen, the sound
 * source (localStorage "record.source"), then Démarrer, which leaves a record-start request and
 * stays open until the worker answers: closed once it records, its reason shown when it cannot.
 */
export class RecordPicker {
  init(cx) {
    this.sample = checking() ? recordingSample(Date.now()) : null;
    this.picked = null; // meeting id Johan chose, until then the default
    this.source = localStorage.getItem("record.source") === "teams" ? "teams" : "presentiel";
    this.startId = null; // the record-start request waiting for its outcome
    this.problem = null; // { text, copy } once the worker refused the start
    this.meetingsScroll = ScrollHandle.new();
    this.revealed = null; // the agenda read and default meeting last brought into view
    if (this.sample) return;
    if (agendaNeedsRead(agendaOf(shared(AGENDA_KEY)), Date.now())) sendRecordingRequest("record-agenda");
    this.watch = cx.timer.every(OUTCOME_LOOK_MS, (cx) => this.followStart(cx));
  }

  async close() {
    this.watch?.cancel();
    this.meetingsScroll.release();
  }

  closePicker() {
    if (checking()) return;
    closeOverlay(props().overlay);
  }

  agenda() {
    return this.sample ? this.sample.agenda : agendaOf(shared(AGENDA_KEY));
  }

  chains() {
    if (this.sample) return [];
    const chains = shared(RECORDING_KEY)?.chains;
    return Array.isArray(chains) ? chains : [];
  }

  followStart(cx) {
    if (!this.startId) return;
    const outcome = shared(RECORDING_KEY)?.outcomes?.[this.startId];
    if (!outcome) return;
    this.startId = null;
    if (outcome.state === "done") return this.closePicker();
    this.problem = startProblem(outcome.error);
    cx.notify();
  }

  meetingsToday(now) {
    const agenda = this.agenda();
    if (!agenda) return [];
    return this.sample || agenda.day === parisDay(now) ? agenda.meetings ?? [] : [];
  }

  chosen(meetings, now) {
    const picked = meetings.find((meeting) => meeting.meetingId === this.picked);
    return picked ?? defaultMeeting(meetings, now);
  }

  start(meeting, cx) {
    if (!meeting || this.startId || this.sample) return;
    this.problem = null;
    this.startId = sendRecordingRequest("record-start", { meeting, source: this.source });
    cx.notify();
  }

  chooseSource(source, cx) {
    this.source = source;
    localStorage.setItem("record.source", source);
    cx.notify();
  }

  header(now, reading, t) {
    return v_flex().px(14).pt(12).pb(10).gap(2).border_b(1).border_color(t.border)
      .child(div().text_size(13).font_semibold().child("Enregistrer une réunion"))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(pickerDateLine(parisDay(now))))
        .when(reading, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("Mise à jour…"))));
  }

  meetingRow(row, selected, t, onPress) {
    return h_flex().id(`record-meeting-${row.meetingId}`).relative().h(ROW_HEIGHT).flex_none().px(10).gap(8).items_center().rounded(7)
      .cursor_pointer()
      .when(selected, (el) => el.bg(t.selected).child(div().absolute().left(3).top(8).bottom(8).w(2).rounded_full().bg(t.accent)))
      .when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
      .active((s) => s.bg(t.selected))
      .when(row.past && !selected, (el) => el.opacity(0.6))
      .on_click((_e, cx) => onPress(cx))
      .child(div().w(40).flex_none().text_size(12).font_semibold().child(row.time))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(row.title))
          .when(row.inProgress, (el) => el.child(div().h(16).px(5).flex_none().flex().items_center().rounded(4).text_size(10.5).font_semibold()
            .bg(t.accent + "1a").text_color(t.accent).child("en cours")))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(row.duration)))
        .child(div().truncate().text_size(11).text_color(t.dim).child(row.detail)));
  }

  skeleton(t) {
    return v_flex().gap(2)
      .children([60, 45, 70].map((width) => h_flex().h(ROW_HEIGHT).px(10).gap(8).items_center()
        .child(skeletonBar(32, t)).child(skeletonBar(`${width}%`, t))))
      .child(div().px(10).pt(4).text_size(11).text_color(t.dim).child("Lecture de l'agenda…"));
  }

  agendaProblem(agenda, t) {
    return notice("record-agenda-failed", t.ansi1)
      .child(div().whitespace_normal().child(`Agenda illisible : ${String(agenda.error ?? "").replace(/\.+$/, "")}.`))
      .child(h_flex().child(textButton("record-agenda-retry", "Réessayer", "plain", t, () => sendRecordingRequest("record-agenda"))));
  }

  list(meetings, chosen, now, t) {
    const agenda = this.agenda();
    const failed = agenda?.state === "failed";
    const blocks = [];
    if (failed) blocks.push(this.agendaProblem(agenda, t));
    if (meetings.length > 0) {
      const rows = pickerRows(meetings, now);
      this.revealDefault(agenda, chosen, blocks.length + rows.findIndex((row) => row.meetingId === chosen?.meetingId));
      blocks.push(...rows.map((row) => this.meetingRow(row, row.meetingId === chosen?.meetingId, t, (cx) => {
        this.picked = row.meetingId;
        cx.notify();
      })));
    } else if (!agenda || agenda.state === "reading") {
      blocks.push(this.skeleton(t));
    } else if (!failed) {
      blocks.push(div().px(10).py(8).text_size(12).text_color(t.muted).whitespace_normal().child("Aucune réunion aujourd'hui dans l'agenda."));
    }
    return v_flex().id("record-meetings").flex_1().min_h(0).p(6).gap(2).overflow_y_scroll()
      .when(!this.sample, (el) => el.track_scroll(this.meetingsScroll))
      .children(blocks);
  }

  // The meeting chosen by default is scrolled into view once per agenda read, until Johan picks one.
  revealDefault(agenda, chosen, index) {
    if (this.sample || this.picked || !chosen || index < 0) return;
    const key = `${agenda?.at ?? ""}|${chosen.meetingId}`;
    if (key === this.revealed) return;
    this.revealed = key;
    this.meetingsScroll.scroll_to_item(index);
  }

  sourceChoice(t) {
    const segment = ({ id, label }) => {
      const chosen = this.source === id;
      return h_flex().id(`record-source-${id}`).h(30).px(10).flex_none().items_center().rounded(7).border_1().text_size(12)
        .border_color(chosen ? t.accent : t.border).bg(chosen ? t.selected : t.surface).text_color(chosen ? t.foreground : t.muted)
        .when(!chosen, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
        .on_click((_e, cx) => this.chooseSource(id, cx))
        .child(label);
    };
    return h_flex().px(14).gap(8).items_center().flex_wrap()
      .child(div().flex_none().text_size(11).font_semibold().text_color(t.muted).child("Son"))
      .children(SOURCES.map(segment));
  }

  // « ● Démarrer »: the one button tinted with the alert colour, since it starts a recording.
  startButton(meeting, recording, t) {
    const starting = Boolean(this.startId);
    const disabled = !meeting || recording || starting;
    return h_flex().id("record-start").h(28).px(12).gap(6).flex_none().items_center().rounded(7).border_1().text_size(12).font_medium()
      .border_color(t.blocked + "55").bg(t.blocked + "1a").text_color(t.blocked)
      .when(recording, (el) => el.tooltip(ALREADY_RECORDING))
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.blocked + "33")).active((s) => s.bg(t.blocked + "40"))
        .on_click((_e, cx) => this.start(meeting, cx)))
      .child(div().size(8).flex_none().rounded_full().bg(t.blocked))
      .child(starting ? "Démarrage…" : "Démarrer");
  }

  startProblemNotice(problem, t) {
    return div().px(14).child(notice("record-start-failed", t.ansi1)
      .child(div().whitespace_normal().child(problem.text))
      .when(Boolean(problem.copy), (el) => el.child(h_flex().child(textButton("record-copy-install", "Copier", "plain", t, (cx) => cx.write_to_clipboard(problem.copy))))));
  }

  view(now, t) {
    const agenda = this.agenda();
    const meetings = this.meetingsToday(now);
    const chosen = this.chosen(meetings, now);
    const recording = this.chains().some((chain) => chain.state === "recording");
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(this.header(now, agenda?.state === "reading" && meetings.length > 0, t))
      .child(this.list(meetings, chosen, now, t))
      .child(v_flex().flex_none().pt(10).pb(12).gap(10).border_t(1).border_color(t.border)
        .child(this.sourceChoice(t))
        .when(Boolean(this.problem), (el) => el.child(this.startProblemNotice(this.problem, t)))
        .child(h_flex().px(14).justify_end().gap(8)
          .child(textButton("record-cancel", "Annuler", "plain", t, () => this.closePicker()))
          .child(this.startButton(chosen, recording, t))));
  }

  // Under `herdr-app check`: the day's list, the agenda being read, an empty day, an unreadable
  // agenda, and a start refused for a missing ffmpeg.
  checkViews(now, t) {
    const sample = this.sample;
    const views = [];
    const draw = (agenda, problem = null) => {
      this.sample = { ...sample, agenda };
      this.problem = problem;
      views.push(div().h(420).child(this.view(now, t)));
    };
    draw(sample.agenda);
    draw({ ...sample.agenda, meetings: [], state: "reading" });
    draw({ ...sample.agenda, meetings: [], state: "ready" });
    draw({ ...sample.agenda, meetings: [], state: "failed", error: "le connecteur Microsoft 365 ne répond pas" });
    draw(sample.agenda, startProblem("ffmpeg n'est pas installé. brew install ffmpeg"));
    this.sample = sample;
    this.problem = null;
    return v_flex().children(views);
  }

  render() {
    const t = theme();
    const now = Date.now();
    return div().size_full().child(this.sample ? this.checkViews(now, t) : this.view(now, t));
  }
}
