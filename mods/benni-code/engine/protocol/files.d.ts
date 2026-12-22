// Files of a project or of a thread's worktree. `folder` is that checkout, absolute; every `path` an
// answer holds is relative to it, except where said.

import type { Iso } from "../protocol.d.ts";

export type FileGitState = "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflicted";

export interface FileEntry {
  name: string;
  path: string;
  kind: "file" | "directory";
  link: boolean;
  /** Ignored by git: shown dimmed, left closed by "expand all". */
  ignored: boolean;
  /** A directory is "modified" as soon as something below it changed, "untracked" when all of it is new. */
  git: FileGitState | null;
  size: number | null;
}

interface FileFacts { path: string; absolutePath: string; size: number; modifiedAt: Iso }
export type FileContent =
  | (FileFacts & { kind: "text"; text: string; /** Give it back to files.write. */ revision: string; writable: boolean })
  /** Text over 1 MiB: only its first 256 KiB, read only. */
  | (FileFacts & { kind: "largeText"; beginning: string })
  | (FileFacts & { kind: "image" | "pdf" | "audio" | "video" | "document" | "archive" | "font" | "binary" });

export interface FoundPath {
  path: string;
  kind: "file" | "directory";
  /** Positions in `path` of the characters that matched, to show in bold. */
  matched: number[];
}

export interface ContentMatch {
  path: string;
  line: number;
  /** The line, or 512 characters of it around the first match. */
  text: string;
  ranges: { start: number; end: number }[];
}

export interface FilesRpc {
  /** One level, directories first; 5,000 entries at most. */
  "files.list": (p: { folder: string; path?: string }) => { entries: FileEntry[]; truncated: boolean };
  /** `path` may be absolute or start with ~/: a file outside the folder is read only. */
  "files.read": (p: { folder: string; path: string }) => FileContent;
  /** Refused when the file changed since `revision`, or leaves the folder once links are followed.
   *  revision null creates a file that must not exist. */
  "files.write": (p: { folder: string; path: string; text: string; revision: string | null }) => { revision: string };
  /** The file picker. Default limit 200. Names are read again every 5 s at most. */
  "files.find": (p: { folder: string; query: string; limit?: number }) => { entries: FoundPath[]; truncated: boolean };
  /** Default limit 500, and 100 per file. An invalid regular expression is searched as text: see regexError. */
  "files.search": (p: { folder: string; query: string; caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; limit?: number }) => { matches: ContentMatch[]; truncated: boolean; regexError: string | null };
  /** The composer's "@…": `query` is what follows the "@". Typed as /, ~/ or ../, it browses the disk and
   *  answers with paths written the same way. Default limit 50. */
  "files.complete": (p: { folder: string; query: string; limit?: number }) => { entries: FoundPath[]; truncated: boolean };
}
