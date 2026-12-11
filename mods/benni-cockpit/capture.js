// What the recorder runs and reads for a capture and a transcription: Johan's benni/recording.json,
// ffmpeg's avfoundation device list, the hc command lines, and hc's JSON answers. Device names
// always come from recording.json. Plain values in and out.

const SOURCE_LABELS = { presentiel: "micro", teams: "micro + Mac" };

const expandHome = (path, home) => String(path).replace(/^~(?=$|\/)/, home);
const textOr = (value, fallback) => (typeof value === "string" && value.trim() ? value.trim() : fallback);

/**
 * benni/recording.json (`text`, null when absent) with its defaults, paths with ~ expanded:
 * { model, devices: { presentiel, teams }, ffmpeg, whisper, artifact }.
 * Throws a French reason when the file is not JSON.
 */
export function recordingConfigOf(text, home) {
  let file = {};
  if (text !== null && text !== undefined) {
    try {
      file = JSON.parse(text);
    } catch {
      throw new Error("benni/recording.json n'est pas du JSON valide.");
    }
    if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error("benni/recording.json doit être un objet JSON.");
  }
  const devices = file.devices && typeof file.devices === "object" ? file.devices : {};
  return {
    model: expandHome(textOr(file.model, "~/.local/share/whisper.cpp/ggml-large-v3-turbo.bin"), home),
    devices: { presentiel: textOr(devices.presentiel, null), teams: textOr(devices.teams, null) },
    ffmpeg: expandHome(textOr(file.ffmpeg, "/opt/homebrew/bin/ffmpeg"), home),
    whisper: expandHome(textOr(file.whisper, "/opt/homebrew/bin/whisper-cli"), home),
    artifact: textOr(file.artifact, null),
  };
}

const DEVICE_LINE = /^\[AVFoundation [^\]]*\] \[\d+\] (.+?)(?:\s+\[uid:[^\]]*\])?\s*$/;

/** The audio device names in the output of `ffmpeg -f avfoundation -list_devices true -i ""`. */
export function audioDevicesOf(listing) {
  const lines = String(listing ?? "").split(/\r?\n/);
  const from = lines.findIndex((line) => /AVFoundation audio devices:/.test(line));
  if (from < 0) return [];
  return lines.slice(from + 1).map((line) => DEVICE_LINE.exec(line)?.[1]).filter(Boolean);
}

/** The arguments that make ffmpeg list the avfoundation devices (it then exits non-zero). */
export const LIST_DEVICES_ARGS = ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""];

/**
 * The device to capture for `source` ("presentiel" or "teams"): its name in recording.json, found
 * among `listed` (audioDevicesOf). Throws the French reason the picker shows.
 */
export function captureDevice(config, source, listed) {
  const label = SOURCE_LABELS[source];
  const name = config.devices[source];
  if (!name) throw new Error(`Aucun périphérique « ${label} » dans benni/recording.json (devices.${source}).`);
  if (listed.length === 0) throw new Error("Aucun micro ni périphérique d'entrée audio sur ce Mac.");
  if (!listed.includes(name)) throw new Error(`Périphérique « ${label} » introuvable parmi les entrées audio de ce Mac.`);
  return name;
}

const BACKGROUND_RUN = ["run", "--bg", "--json", "--no-parent", "--no-notify"];

/**
 * hc's arguments for the capture of chain `id` from `device` into <folder>/audio.wav (16 kHz mono,
 * what whisper.cpp reads). ffmpeg keeps its standard input, so `hc keys <t> q` can stop it too.
 */
export const captureRunArgs = (config, device, folder, id) => [
  ...BACKGROUND_RUN, "--label", `cockpit.recording=${id}`, "--cwd", folder, "--",
  config.ffmpeg, "-hide_banner", "-f", "avfoundation", "-i", `:${device}`, "-ar", "16000", "-ac", "1", `${folder}/audio.wav`,
];

/**
 * hc's arguments for the French transcription of chain `id`, written to <folder>/transcript.txt.
 * whisper-cli also prints the text it hears: that goes to /dev/null, never into the terminal.
 */
export const transcribeRunArgs = (config, folder, id) => [
  ...BACKGROUND_RUN, "--label", `cockpit.transcription=${id}`, "--cwd", folder, "--",
  "sh", "-c", 'exec "$@" > /dev/null', "sh", config.whisper, "-m", config.model, "-l", "fr", "-f", `${folder}/audio.wav`, "-otxt", "-of", `${folder}/transcript`,
];

const firstJsonLine = (stdout) => {
  try {
    return JSON.parse(String(stdout ?? "").split("\n")[0]);
  } catch {
    return null;
  }
};
const firstLine = (text) => String(text ?? "").split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";

/** The address in `hc run --json`'s answer (RunResult); throws a French reason. */
export function runAddressOf(stdout) {
  const result = firstJsonLine(stdout);
  if (typeof result?.address !== "string" || !result.address) throw new Error(`hc run a échoué : ${firstLine(stdout) || "réponse vide"}`);
  return result.address;
}

/** An agent's status word (idle, working, done, blocked, error): hc gives it bare or in a report. */
const statusWordOf = (status) => (typeof status === "string" ? status : typeof status?.state === "string" ? status.state : null);

/** The permission an agent asks for, as its status report words it (kind "permission"), else null. */
const permissionAskedOf = (status) => (status?.kind === "permission" && typeof status.msg === "string" ? status.msg : null);

/**
 * { live, exitCode, reason, status, turn, permissionAsked } from `hc get --json` (Terminal), or null
 * when unreadable.
 */
export function terminalOutcomeOf(stdout) {
  const terminal = firstJsonLine(stdout);
  if (!terminal || typeof terminal.state !== "string") return null;
  return {
    live: terminal.state === "live", exitCode: terminal.exit_code ?? null, reason: terminal.reason ?? null,
    status: statusWordOf(terminal.status), turn: Number.isInteger(terminal.turn) ? terminal.turn : 0,
    permissionAsked: permissionAskedOf(terminal.status),
  };
}

/** Whether a chain keeps its terminal when the worker starts: live, or unreadable (null) for now, then watched. */
export const keptAtRestart = (outcome) => !outcome || outcome.live;

/**
 * The hc commands that let go of a chain's terminal, from its last `outcome` (null: unknown): a
 * finished one is only removed (`hc rm` removes nothing else); any other is killed first, so a
 * capture hc could not read never goes on recording with no chain to stop it.
 */
export function forgetCommands(address, outcome) {
  if (outcome && !outcome.live) return [["rm", address]];
  return [["kill", address], ["rm", address]];
}

// hc's exit codes for a terminal it does not know (not_found) or that already ended (finished), per hc --skill.
const HC_NOT_FOUND = 3;
const HC_FINISHED = 11;

/** Whether `hc kill`'s result (null when it threw) leaves nothing running in the terminal. */
export const killLeftNothingRunning = (result) => [0, HC_NOT_FOUND, HC_FINISHED].includes(result?.code);

/** The line that tells why a program failed: its first error line, else its last line. */
export function failureLineOf(output) {
  const lines = String(output ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /error|erreur|failed|impossible/i.test(line)) ?? lines.at(-1) ?? "";
}
