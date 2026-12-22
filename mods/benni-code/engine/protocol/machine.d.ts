// This Mac, and what runs on it for a project. Topics: "machine" holds a MachineLoad (every 5 s),
// "servers:<folder>" a { servers }, "terminals:<folder>" a { terminals }; each is read only while a view holds it.

import type { Iso, Project, ProjectId, ThreadId } from "../protocol.d.ts";

/** Whether work there stalls: plain, warning, error. */
export type PressureLevel = "none" | "elevated" | "severe";

export interface MachineLoad {
  cpu: { usedPercent: number; cores: number; loadPerCore: number; level: PressureLevel };
  /** Used: total less what macOS can give at once (free, inactive and speculative pages). */
  memory: { usedBytes: number; totalBytes: number; level: PressureLevel };
  /** The volume of the home folder. Used: total less free, so the other volumes of its container count. */
  disk: { usedBytes: number; freeBytes: number; totalBytes: number; level: PressureLevel };
}

/** A program listening on this Mac whose current folder is in a known project or thread folder. Agents are left out. */
export interface DevServer {
  port: number;
  pid: number;
  url: string;
  program: string;
  folder: string;
  project: ProjectId;
  /** The Claude session that started it, if one did. */
  thread: ThreadId | null;
  /** The hc terminal it was started from, if any. */
  terminal: string | null;
}

export interface Terminal {
  /** What hc and Herdr's own terminal element take: "t7". */
  address: string;
  name: string | null;
  title: string;
  folder: string;
  program: string;
  state: { kind: "running" } | { kind: "ended"; exitCode: number | null };
  startedAt: Iso;
  /** Started by machine.startTerminal or startScript: the only ones machine.endTerminal accepts. */
  startedHere: boolean;
  /** "<project id>/<script id>" */
  script: string | null;
}

export type ProjectScriptState = Project["scripts"][number] & { terminal: Terminal | null };

export interface MachineRpc {
  "machine.load": (p: {}) => MachineLoad;
  /** Without `folder`: those of every project. */
  "machine.servers": (p: { folder?: string }) => { servers: DevServer[] };
  /** SIGTERM to a server of the list, nothing else. `stopped`: gone within 3 s. */
  "machine.stopServer": (p: { pid: number; port: number }) => { stopped: boolean };
  /** Always ends with { id: "finder" }. */
  "machine.editors": (p: {}) => { editors: { id: string; label: string }[] };
  /** Opens the folder, or `file` in it at `line`. The Finder shows the file instead. */
  "machine.open": (p: { folder: string; editor: string; file?: string; line?: number }) => null;
  /** Every hc terminal launched in the folder or below, ended ones included. */
  "machine.terminals": (p: { folder: string }) => { terminals: Terminal[] };
  /** Without `command`: the person's shell. */
  "machine.startTerminal": (p: { folder: string; command?: string }) => Terminal;
  /** Ends and removes it. Refused for a terminal this engine did not start. */
  "machine.endTerminal": (p: { address: string }) => null;
  "machine.scripts": (p: { project: ProjectId; folder: string }) => { scripts: ProjectScriptState[] };
  /** Already running in that folder: answers with that terminal. End it with machine.endTerminal. */
  "machine.startScript": (p: { project: ProjectId; script: string; folder: string }) => Terminal;
}
