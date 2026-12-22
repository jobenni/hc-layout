import { test } from "node:test";
import assert from "node:assert/strict";
import { Timeline } from "../../mods/benni-code/engine/timeline.js";

const at = "2026-12-22T10:00:00.000Z";
const later = "2026-12-22T10:00:02.000Z";
const prompt = (uuid, content, extra = {}) => ({ type: "user", uuid, timestamp: at, message: { role: "user", content }, ...extra });
const said = (id, block, extra = {}) => ({ type: "assistant", uuid: `${id}-line`, timestamp: at, message: { id, content: [block] }, ...extra });
const answered = (toolId, content, extra = {}) => ({ type: "user", uuid: `${toolId}-result`, timestamp: later, message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content, is_error: extra.is_error }] }, ...extra });
const stream = (event) => ({ type: "stream_event", event });
const played = (...messages) => { const timeline = new Timeline(); messages.forEach((message) => timeline.apply(message)); return timeline; };
const kinds = (timeline) => [...timeline.items.values()].map((item) => item.kind);

test("a streamed answer grows, then its whole message leaves one single item", () => {
  const timeline = played(
    prompt("p1", "Salut"),
    stream({ type: "message_start", message: { id: "m1" } }),
    stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
    stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Bon" } }),
    stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "jour" } }),
  );
  assert.deepEqual(timeline.items.get("m1:0"), { ...timeline.items.get("m1:0"), markdown: "Bonjour", streaming: true });
  timeline.apply(said("m1", { type: "text", text: "Bonjour" }));
  timeline.apply(stream({ type: "content_block_stop", index: 0 }));
  assert.deepEqual(kinds(timeline), ["user", "assistant"]);
  assert.equal(timeline.items.get("m1:0").streaming, false);
});

test("an edit shows its diff and counts in the files of its turn", () => {
  const timeline = played(
    prompt("p1", "Corrige"),
    said("m1", { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/a/b.js", old_string: "x", new_string: "y" } }),
    answered("t1", "ok", { toolUseResult: { filePath: "/a/b.js", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-x", "+y"] }] } }),
    { type: "system", subtype: "turn_duration", uuid: "end", timestamp: later, durationMs: 2000 },
  );
  const tool = timeline.items.get("t1");
  assert.equal(tool.status, "done");
  assert.equal(tool.durationMs, 2000);
  assert.deepEqual([tool.diff.added, tool.diff.removed], [1, 1]);
  assert.deepEqual(timeline.items.get("end").files, [{ path: "/a/b.js", added: 1, removed: 1 }]);
});

test("a refused tool is not a failed one", () => {
  const timeline = played(prompt("p1", "x"), said("m1", { type: "tool_use", id: "t1", name: "Bash", input: { command: "rm" } }), answered("t1", "The user doesn't want to proceed", { is_error: true }));
  assert.equal(timeline.items.get("t1").status, "denied");
});

test("what Claude Code writes under the person's name stays out, a slash command reads as typed", () => {
  const timeline = played(
    prompt("p1", "<system-reminder>caché</system-reminder>"),
    prompt("p2", "méta", { isMeta: true }),
    prompt("p3", "<command-message>pstack:x</command-message>\n<command-name>/pstack:x</command-name>\n<command-args>fais ça</command-args>"),
  );
  assert.deepEqual([...timeline.items.values()].map((item) => item.text), ["/pstack:x fais ça"]);
});

test("tasks follow TaskCreate and TaskUpdate without cluttering the conversation", () => {
  const timeline = played(
    prompt("p1", "x"),
    said("m1", { type: "tool_use", id: "t1", name: "TaskCreate", input: { subject: "Lire" } }),
    answered("t1", "Task #7 created", {}),
    said("m2", { type: "tool_use", id: "t2", name: "TaskUpdate", input: { taskId: "7", status: "in_progress" } }),
  );
  assert.deepEqual([...timeline.tasks.values()], [{ id: "7", text: "Lire", state: "running" }]);
  assert.deepEqual(kinds(timeline), ["user"]);
});

test("a background sub-agent runs until its notification, and its own calls stay out", () => {
  const timeline = played(
    prompt("p1", "x"),
    said("m1", { type: "tool_use", id: "t1", name: "Agent", input: { description: "Chercher", subagent_type: "Explore", run_in_background: true } }),
    answered("t1", "launched", { toolUseResult: { status: "async_launched" } }),
    { type: "assistant", parent_tool_use_id: "t1", message: { id: "s1", content: [{ type: "tool_use", id: "x", name: "Grep", input: { pattern: "foo" } }] } },
  );
  assert.equal(timeline.subagents.get("t1").state, "running");
  assert.equal(timeline.subagents.get("t1").lastActivity, "Recherche · foo");
  timeline.apply({ type: "system", subtype: "task_notification", tool_use_id: "t1", status: "completed", usage: { total_tokens: 12, tool_uses: 1 } });
  assert.equal(timeline.subagents.get("t1").state, "done");
  assert.deepEqual(kinds(timeline), ["user", "tool"]);
});

test("a prompt that goes back to an earlier answer replaces what followed it", () => {
  const timeline = played(
    prompt("p1", "un"), said("m1", { type: "text", text: "a" }), { type: "system", subtype: "turn_duration", uuid: "end1", timestamp: later, durationMs: 1 },
    prompt("p2", "deux", { parentUuid: "m1-line" }), said("m2", { type: "text", text: "b" }),
    prompt("p3", "trois", { parentUuid: "m1-line" }),
  );
  assert.deepEqual(timeline.order, ["p1", "m1:0", "end1", "p3"]);
  assert.equal(timeline.totals.turns, 1);
});

test("a transcript of claude -p, which marks no end of turn, still shows one per answer", () => {
  const answer = said("m1", { type: "text", text: "a" });
  answer.message.stop_reason = "end_turn";
  const timeline = played(prompt("p1", "un"), answer, prompt("p2", "deux", { parentUuid: "m1-line" }));
  assert.deepEqual(kinds(timeline), ["user", "assistant", "turnEnd", "user"]);
});

test("a steer is part of the turn it joined, an interruption ends it", () => {
  const timeline = played(
    prompt("p1", "un"),
    { type: "attachment", uuid: "a1", timestamp: at, attachment: { type: "queued_command", commandMode: "prompt", source_uuid: "p2", prompt: [{ type: "text", text: "et ça" }] } },
    prompt("i1", [{ type: "text", text: "[Request interrupted by user]" }]),
  );
  assert.deepEqual([...timeline.items.values()].map(({ kind, text, turn }) => [kind, text, turn]), [["user", "un", "p1"], ["user", "et ça", "p1"], ["notice", "Interrompu", "p1"], ["turnEnd", undefined, "p1"]]);
});

test("a reader who saw revision N gets only what moved since", () => {
  const timeline = played(prompt("p1", "x"), said("m1", { type: "text", text: "a" }));
  const seen = timeline.rev;
  timeline.apply(said("m2", { type: "text", text: "b" }));
  assert.deepEqual(timeline.itemsSince(seen).map((item) => item.id), ["m2:0"]);
});
