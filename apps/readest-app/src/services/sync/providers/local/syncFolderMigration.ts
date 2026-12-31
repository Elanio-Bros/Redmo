import { SYNC_BASE_DIR } from '@/services/sync/file/layout';

export type SyncFolderMigrationMode = 'move' | 'copy' | 'merge';

export interface SyncMigrationFsEntry {
  name: string;
  isDirectory?: boolean;
}

export interface SyncMigrationFs {
  exists: (path: string) => Promise<boolean>;
  readDir: (path: string) => Promise<SyncMigrationFsEntry[]>;
  mkdir: (path: string, opts?: { recursive?: boolean }) => Promise<void>;
  copyFile: (from: string, to: string) => Promise<void>;
  remove: (path: string, opts?: { recursive?: boolean }) => Promise<void>;
}

const getDefaultFs = async (): Promise<SyncMigrationFs> => {
  const fs = await import('@tauri-apps/plugin-fs');
  return {
    exists: (p) => fs.exists(p),
    readDir: async (p) => {
      const entries = await fs.readDir(p);
      return entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory }));
    },
    mkdir: (p, opts) => fs.mkdir(p, opts),
    copyFile: (from, to) => fs.copyFile(from, to),
    remove: (p, opts) => fs.remove(p, opts),
  };
};

const joinPath = (base: string, ...parts: string[]): string => {
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  const cleanedBase = base.replace(/[\\/]+$/, '');
  const cleanedParts = parts.map((p) => p.replace(/^[\\/]+|[\\/]+$/g, '')).filter(Boolean);
  return [cleanedBase, ...cleanedParts].join(sep);
};

export const getSyncSubfolderPath = (folder: string): string =>
  joinPath(folder, SYNC_BASE_DIR);

export const normalizeFolderForCompare = (folder: string): string =>
  folder.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * Checks whether `<folder>/Readest` already contains synchronization files
 * (`devices/`, `blobs/`, `library.json`, etc.).
 */
export const hasSyncFilesInFolder = async (
  folder: string,
  fsOverride?: SyncMigrationFs,
): Promise<boolean> => {
  const trimmed = folder.trim();
  if (!trimmed) return false;
  const fs = fsOverride ?? (await getDefaultFs());
  const syncRoot = getSyncSubfolderPath(trimmed);
  try {
    if (!(await fs.exists(syncRoot))) return false;
    const entries = await fs.readDir(syncRoot);
    return entries.some(
      (e) =>
        e.name === 'devices' ||
        e.name === 'blobs' ||
        e.name === 'library.json' ||
        e.name === 'books' ||
        e.name === 'fonts.json',
    );
  } catch {
    return false;
  }
};

async function copyTreeRecursive(
  fs: SyncMigrationFs,
  srcDir: string,
  destDir: string,
  overwriteExisting: boolean,
): Promise<number> {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readDir(srcDir);
  let copied = 0;

  for (const entry of entries) {
    if (!entry.name || entry.name === '.' || entry.name === '..') continue;
    const srcPath = joinPath(srcDir, entry.name);
    const destPath = joinPath(destDir, entry.name);

    if (entry.isDirectory) {
      copied += await copyTreeRecursive(fs, srcPath, destPath, overwriteExisting);
    } else {
      if (!overwriteExisting && (await fs.exists(destPath))) {
        continue;
      }
      await fs.copyFile(srcPath, destPath);
      copied += 1;
    }
  }
  return copied;
}

/**
 * Migrates `<fromFolder>/Readest` into `<toFolder>/Readest`:
 * - `move`: copies all files (overwriting destination) and deletes `<fromFolder>/Readest`.
 * - `copy`: copies all files (overwriting destination) and keeps `<fromFolder>/Readest`.
 * - `merge`: copies only non-existing files into `<toFolder>/Readest`, preserving existing
 *   peer/device files at the destination (and keeps `<fromFolder>/Readest` intact).
 */
export const migrateSyncFolderFiles = async (
  fromFolder: string,
  toFolder: string,
  mode: SyncFolderMigrationMode,
  fsOverride?: SyncMigrationFs,
): Promise<{ copiedFiles: number }> => {
  if (normalizeFolderForCompare(fromFolder) === normalizeFolderForCompare(toFolder)) {
    return { copiedFiles: 0 };
  }
  const fs = fsOverride ?? (await getDefaultFs());
  const srcRoot = getSyncSubfolderPath(fromFolder);
  const destRoot = getSyncSubfolderPath(toFolder);

  if (!(await fs.exists(srcRoot))) {
    return { copiedFiles: 0 };
  }

  const overwriteExisting = mode !== 'merge';
  const copiedFiles = await copyTreeRecursive(fs, srcRoot, destRoot, overwriteExisting);

  if (mode === 'move') {
    await fs.remove(srcRoot, { recursive: true });
  }

  return { copiedFiles };
};
