// Editors installed on this Mac, and how each one opens a folder, or a file of it at a line.

import { access, constants } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../run.js";

const goto = (folder, file, line) => (file ? [folder, "--goto", line ? `${file}:${line}` : file] : [folder]);
const pathWithLine = (folder, file, line) => (file ? [folder, line ? `${file}:${line}` : file] : [folder]);
const lineOption = (folder, file, line) => (file ? [...(line ? ["--line", String(line)] : []), file] : [folder]);

const EDITORS = [
  { id: "cursor", label: "Cursor", commands: ["cursor"], app: "Cursor", open: goto },
  { id: "vscode", label: "VS Code", commands: ["code"], app: "Visual Studio Code", open: goto },
  { id: "vscode-insiders", label: "VS Code Insiders", commands: ["code-insiders"], app: "Visual Studio Code - Insiders", open: goto },
  { id: "vscodium", label: "VSCodium", commands: ["codium"], app: "VSCodium", open: goto },
  { id: "windsurf", label: "Windsurf", commands: ["windsurf"], app: "Windsurf", open: goto },
  { id: "trae", label: "Trae", commands: ["trae"], app: "Trae", open: goto },
  { id: "kiro", label: "Kiro", commands: ["kiro"], app: "Kiro", open: goto },
  { id: "antigravity", label: "Antigravity", commands: ["antigravity-ide", "agy-ide"], app: "Antigravity", open: goto },
  { id: "zed", label: "Zed", commands: ["zed", "zeditor"], app: "Zed", open: pathWithLine },
  { id: "sublime", label: "Sublime Text", commands: ["subl"], app: "Sublime Text", open: pathWithLine },
  ...[["idea", "IntelliJ IDEA"], ["clion", "CLion"], ["datagrip", "DataGrip"], ["goland", "GoLand"], ["phpstorm", "PhpStorm"], ["pycharm", "PyCharm"],
    ["rider", "Rider"], ["rubymine", "RubyMine"], ["rustrover", "RustRover"], ["webstorm", "WebStorm"]].map(([id, label]) => ({ id, label, commands: [id], app: label, open: lineOption })),
  { id: "xcode", label: "Xcode", commands: ["xed"], app: "Xcode", open: lineOption, needsApp: true },
];
const FINDER = { id: "finder", label: "Finder" };
const APP_FOLDERS = ["/Applications", join(homedir(), "Applications")];

const reachable = (path, mode) => access(path, mode).then(() => path, () => null);
const firstReachable = async (paths, mode) => (await Promise.all(paths.map((path) => reachable(path, mode)))).find(Boolean) ?? null;

async function locate({ commands, app, needsApp }) {
  const searched = (process.env.PATH ?? "").split(":").filter(Boolean);
  const [command, bundle] = await Promise.all([
    firstReachable(commands.flatMap((name) => searched.map((folder) => join(folder, name))), constants.X_OK),
    firstReachable(APP_FOLDERS.map((folder) => join(folder, `${app}.app`)), constants.F_OK),
  ]);
  return needsApp && !bundle ? null : command ? { command } : bundle ? { bundle } : null;
}

export async function installedEditors() {
  const located = await Promise.all(EDITORS.map(async (editor) => ({ editor, place: await locate(editor) })));
  return [...located.filter(({ place }) => place).map(({ editor: { id, label } }) => ({ id, label })), FINDER];
}

/** The program and arguments that open it. Without its command, an app opens the file but not the line. */
export async function openingCommand({ folder, editor: id, file = null, line = null }) {
  const target = file && resolve(folder, file);
  if (id === FINDER.id) return ["open", target ? ["-R", target] : [folder]];
  const editor = EDITORS.find((candidate) => candidate.id === id);
  const place = editor && await locate(editor);
  if (!place) throw new Error(`Éditeur introuvable : ${id}`);
  return place.command ? [place.command, editor.open(folder, target, line)] : ["open", ["-a", place.bundle, target ?? folder]];
}

export async function openInEditor(request) {
  const [program, args] = await openingCommand(request);
  await run(program, args, { timeout: 20000 });
}
