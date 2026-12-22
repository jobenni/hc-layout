// The files of a project: tree, reader, editor's save, search, and the composer's @ (protocol/files.d.ts).

import { listFolder } from "../tools/file-tree.js";
import { readProjectFile, writeProjectFile } from "../tools/file-content.js";
import { completeMention, findFiles, searchContents } from "../tools/file-search.js";

export const methods = () => ({
  "files.list": ({ folder, path }) => listFolder(folder, path),
  "files.read": ({ folder, path }) => readProjectFile(folder, path),
  "files.write": ({ folder, path, text, revision }) => writeProjectFile(folder, path, { text, revision }),
  "files.find": ({ folder, ...search }) => findFiles(folder, search),
  "files.search": ({ folder, ...search }) => searchContents(folder, search),
  "files.complete": ({ folder, ...search }) => completeMention(folder, search),
});
