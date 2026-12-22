// Paths as a tree of folders, a folder that only holds one folder joined to it. No host call here.

const byName = (a, b) => a.name.localeCompare(b.name, "fr", { numeric: true });

function folderOf(root, parts) {
  let folder = root;
  for (const part of parts) {
    if (!folder.folders.has(part)) folder.folders.set(part, { name: part, path: folder.path ? `${folder.path}/${part}` : part, folders: new Map(), files: [] });
    folder = folder.folders.get(part);
  }
  return folder;
}

/** @returns rows { kind: "folder" | "file", name, path, depth, isOpen?, entry? } of `entries` ({ path, … }), closed folders skipped. */
export function treeRows(entries, closed = new Set()) {
  const root = { path: "", folders: new Map(), files: [] };
  for (const entry of entries) {
    const parts = entry.path.split("/");
    folderOf(root, parts.slice(0, -1)).files.push({ name: parts.at(-1), entry });
  }
  const rows = [];
  const visit = (folder, depth) => {
    for (let child of [...folder.folders.values()].sort(byName)) {
      let { name } = child;
      while (child.files.length === 0 && child.folders.size === 1) {
        [child] = child.folders.values();
        name += `/${child.name}`;
      }
      const isOpen = !closed.has(child.path);
      rows.push({ kind: "folder", name, path: child.path, depth, isOpen });
      if (isOpen) visit(child, depth + 1);
    }
    for (const { name, entry } of [...folder.files].sort(byName)) rows.push({ kind: "file", name, path: entry.path, depth, entry });
  };
  visit(root, 0);
  return rows;
}

/** The files in the order the tree shows them. */
export const inTreeOrder = (entries) => treeRows(entries).filter(({ kind }) => kind === "file").map(({ entry }) => entry);
