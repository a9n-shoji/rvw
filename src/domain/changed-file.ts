import type { ChangedFile, ChangeKind } from "./models.js";

export function changedFilePath(change: ChangedFile): string | null {
  return change.newPath ?? change.oldPath;
}

/**
 * The change that a path names in the selected tree.
 * A destination path wins over a rename that merely left that path.
 * The previous path is used only when no change currently occupies it.
 */
export function changeForPath(
  path: string,
  changes: readonly ChangedFile[] | undefined,
): ChangedFile | undefined {
  if (!changes) return undefined;
  return (
    changes.find((change) => changedFilePath(change) === path) ??
    changes.find((change) => change.oldPath === path)
  );
}

export function changeKindsByPath(changes: readonly ChangedFile[]): Map<string, ChangeKind> {
  const kinds = new Map<string, ChangeKind>();
  for (const change of changes) {
    const path = changedFilePath(change);
    if (path !== null && !kinds.has(path)) kinds.set(path, change.kind);
  }
  for (const change of changes) {
    if (change.oldPath !== null && !kinds.has(change.oldPath)) {
      kinds.set(change.oldPath, change.kind);
    }
  }
  return kinds;
}
