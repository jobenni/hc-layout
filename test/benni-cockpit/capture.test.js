import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  audioDevicesOf, captureDevice, recordingConfigOf, captureRunArgs, transcribeRunArgs, runAddressOf, terminalOutcomeOf, failureLineOf,
  keptAtRestart, forgetCommands, killLeftNothingRunning,
} from "../../mods/benni-cockpit/capture.js";

// `ffmpeg -hide_banner -f avfoundation -list_devices true -i ""` on Johan's Mac mini (ffmpeg 9.1,
// 2026-12-10): no microphone, two loopback devices.
const LISTING = readFileSync(new URL("./fixtures/ffmpeg-avfoundation-devices.txt", import.meta.url), "utf8");
const NO_AUDIO_DEVICE = LISTING.split("\n").filter((line) => !/\] \[\d+\] /.test(line)).join("\n");

test("the audio devices ffmpeg lists are read by name, without their uid", () => {
  assert.deepEqual(audioDevicesOf(LISTING), ["BlackHole 2ch", "Microsoft Teams Audio"]);
  assert.deepEqual(audioDevicesOf(NO_AUDIO_DEVICE), []);
});

const CONFIG = recordingConfigOf(JSON.stringify({ devices: { presentiel: "MacBook Pro Microphone", teams: "Micro + BlackHole" } }), "/Users/x");

test("the device comes from recording.json and must be listed; each missing piece has its own reason", () => {
  assert.equal(captureDevice(recordingConfigOf(JSON.stringify({ devices: { teams: "BlackHole 2ch" } }), "/Users/x"), "teams", audioDevicesOf(LISTING)), "BlackHole 2ch");
  assert.throws(() => captureDevice(CONFIG, "teams", audioDevicesOf(LISTING)), { message: "Périphérique « micro + Mac » introuvable parmi les entrées audio de ce Mac." });
  assert.throws(() => captureDevice(CONFIG, "presentiel", audioDevicesOf(LISTING)), { message: "Périphérique « micro » introuvable parmi les entrées audio de ce Mac." });
  assert.throws(() => captureDevice(CONFIG, "presentiel", []), { message: "Aucun micro ni périphérique d'entrée audio sur ce Mac." });
  const withoutTeams = recordingConfigOf(JSON.stringify({ devices: { presentiel: "Micro" } }), "/Users/x");
  assert.throws(() => captureDevice(withoutTeams, "teams", ["Micro"]), { message: "Aucun périphérique « micro + Mac » dans benni/recording.json (devices.teams)." });
});

test("recording.json gives the model and the programs, ~ expanded; missing fields take their defaults", () => {
  assert.deepEqual(recordingConfigOf(null, "/Users/x"), {
    model: "/Users/x/.local/share/whisper.cpp/ggml-large-v3-turbo.bin", devices: { presentiel: null, teams: null },
    ffmpeg: "/opt/homebrew/bin/ffmpeg", whisper: "/opt/homebrew/bin/whisper-cli", artifact: null,
  });
  const config = recordingConfigOf(JSON.stringify({ model: "~/m.bin", artifact: "abc" }), "/Users/x");
  assert.deepEqual([config.model, config.artifact], ["/Users/x/m.bin", "abc"]);
  assert.throws(() => recordingConfigOf("{nope", "/Users/x"), { message: "benni/recording.json n'est pas du JSON valide." });
  assert.throws(() => recordingConfigOf("[]", "/Users/x"), { message: "benni/recording.json doit être un objet JSON." });
});

test("the capture runs ffmpeg in its own hc terminal, labelled with the chain, writing 16 kHz mono WAV from the named device", () => {
  assert.deepEqual(captureRunArgs({ ffmpeg: "/bin/ffmpeg" }, "Micro + BlackHole", "/r/c1", "c1"), [
    "run", "--bg", "--json", "--no-parent", "--no-notify", "--label", "cockpit.recording=c1", "--cwd", "/r/c1", "--",
    "/bin/ffmpeg", "-hide_banner", "-f", "avfoundation", "-i", ":Micro + BlackHole", "-ar", "16000", "-ac", "1", "/r/c1/audio.wav",
  ]);
});

test("the transcription runs whisper-cli in French on the chain's audio, writing transcript.txt beside it, its printed text discarded", () => {
  assert.deepEqual(transcribeRunArgs({ whisper: "/bin/whisper-cli", model: "/m.bin" }, "/r/c1", "c1"), [
    "run", "--bg", "--json", "--no-parent", "--no-notify", "--label", "cockpit.transcription=c1", "--cwd", "/r/c1", "--",
    "sh", "-c", 'exec "$@" > /dev/null', "sh", "/bin/whisper-cli", "-m", "/m.bin", "-l", "fr", "-f", "/r/c1/audio.wav", "-otxt", "-of", "/r/c1/transcript",
  ]);
});

// Shapes from `hc schema` (RunResult and Terminal), fields the recorder reads.
test("hc's run answer gives the terminal's address; its get answer whether it still runs and how it ended", () => {
  assert.equal(runAddressOf('{"address":"t1x2","argv":["ffmpeg"],"state":"live"}\n'), "t1x2");
  assert.throws(() => runAddressOf("error: no such program"), { message: "hc run a échoué : error: no such program" });
  assert.deepEqual(terminalOutcomeOf('{"address":"t9","state":"live","exit_code":null,"reason":null}'), { live: true, exitCode: null, reason: null, status: null, turn: 0, permissionAsked: null });
  assert.deepEqual(terminalOutcomeOf('{"address":"t9","state":"finished","exit_code":1,"reason":"exited"}'), { live: false, exitCode: 1, reason: "exited", status: null, turn: 0, permissionAsked: null });
  assert.equal(terminalOutcomeOf("not json"), null);
});

test("an agent's status and turn come with its outcome, whether hc gives the status as a word or as a report", () => {
  assert.deepEqual(terminalOutcomeOf('{"state":"live","exit_code":null,"reason":null,"status":"blocked","turn":0}'),
    { live: true, exitCode: null, reason: null, status: "blocked", turn: 0, permissionAsked: null });
  assert.deepEqual(terminalOutcomeOf('{"state":"live","status":{"app":"claude-code","msg":"fait","state":"done"},"turn":1}'),
    { live: true, exitCode: null, reason: null, status: "done", turn: 1, permissionAsked: null });
  assert.equal(terminalOutcomeOf('{"state":"live","status":{"app":"claude-code","kind":"permission","msg":"approve Claude Artifacts - Edit this artifact’s data (MCP)","state":"blocked"},"turn":1}').permissionAsked,
    "approve Claude Artifacts - Edit this artifact’s data (MCP)");
});

test("a program's failure is told by its first error line, else its last line", () => {
  assert.equal(failureLineOf(LISTING), "[in#0 @ 0x7b47020000] Error opening input: Input/output error");
  assert.equal(failureLineOf("loading model\nwhisper_init: failed to open model\n\n"), "whisper_init: failed to open model");
  assert.equal(failureLineOf("a\nb\n"), "b");
  assert.equal(failureLineOf(""), "");
});

test("at a restart a terminal hc can't read is kept, so a capture that still runs is never dropped untracked", () => {
  assert.equal(keptAtRestart(null), true);
  assert.equal(keptAtRestart(terminalOutcomeOf('{"address":"t9","state":"live"}')), true);
  assert.equal(keptAtRestart(terminalOutcomeOf('{"address":"t9","state":"finished","exit_code":0}')), false);
});

test("a finished terminal is only removed; one whose state is unknown is killed first, so ffmpeg never records on unseen", () => {
  assert.deepEqual(forgetCommands("t9", terminalOutcomeOf('{"address":"t9","state":"finished","exit_code":1}')), [["rm", "t9"]]);
  assert.deepEqual(forgetCommands("t9", null), [["kill", "t9"], ["rm", "t9"]]);
  assert.deepEqual(forgetCommands("t9", { live: true, exitCode: null, reason: null }), [["kill", "t9"], ["rm", "t9"]]);
});

test("a kill leaves nothing running when hc did it, or says the terminal is unknown or finished; any other answer may leave ffmpeg recording", () => {
  for (const code of [0, 3, 11]) assert.equal(killLeftNothingRunning({ code }), true, String(code));
  assert.equal(killLeftNothingRunning({ code: 1 }), false);
  assert.equal(killLeftNothingRunning(null), false);
});
