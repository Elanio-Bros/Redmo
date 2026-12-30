/**
 * Local Folder implementation of {@link FileSyncProvider} over `@tauri-apps/plugin-fs`.
 *
 * Syncs inside a dedicated user-chosen folder (e.g. a Syncthing folder, Nextcloud
 * Desktop folder, external USB/SD drive, or Android shared storage directory) without
 * ever mixing with the app's internal data directory.
 *
 * Every write is atomic: bytes are written to a sibling `.readest-tmp-*` file and
 * then renamed into place, preventing half-written JSON or binaries from being
 * picked up by Syncthing or another device.
 */

import { isTauriAppPlatform } from '@/services/environment';
import type { ProgressHandler } from '@/utils/transfer';
import {
  FileSyncError,
  type FileEntry,
  type FileHead,
  type FileSyncProvider,
} from '@/services/sync/file/provider';

export interface LocalFolderProviderConfig {
  /** Absolute path to the dedicated sync folder chosen by the user. */
  folder: string;
}

const TEMP_PREFIX = '.readest-tmp-';

const isNotFoundError = (err: unknown): boolean => {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('enoent') ||
    msg.includes('no such file') ||
    msg.includes('not found') ||
    msg.includes('cannot find the path') ||
    msg.includes('cannot find the file') ||
    msg.includes('os error 2') ||
    msg.includes('os error 3')
  );
};

const isPermissionError = (err: unknown): boolean => {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('eacces') ||
    msg.includes('eperm') ||
    msg.includes('permission denied') ||
    msg.includes('access is denied') ||
    msg.includes('os error 5') ||
    msg.includes('os error 13')
  );
};

const toFileSyncError = (op: string, path: string, err: unknown): FileSyncError => {
  if (err instanceof FileSyncError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (isPermissionError(err)) {
    return new FileSyncError(`Local folder ${op} permission denied (${path}): ${msg}`, 'AUTH_FAILED');
  }
  if (isNotFoundError(err)) {
    return new FileSyncError(`Local folder ${op} not found (${path}): ${msg}`, 'NOT_FOUND');
  }
  return new FileSyncError(`Local folder ${op} failed (${path}): ${msg}`, 'UNKNOWN');
};

/** Normalize the base folder path by stripping trailing slashes/backslashes,
 *  while preserving a Windows drive root (e.g. `E:\` -> `E:\`, not `E:`). */
const normalizeFolderBase = (folder: string): string => {
  const trimmed = folder.trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(stripped)) {
    return `${stripped}\\`;
  }
  return stripped || '/';
};

/** Resolve a logical sync path (e.g. `/Readest/devices/...`) under the chosen folder. */
const resolveLocalPath = (baseFolder: string, logicalPath: string): string => {
  const segments = logicalPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s.length > 0 && s !== '.');

  for (const seg of segments) {
    if (seg === '..') {
      throw new FileSyncError(`Invalid path traversal in local sync path: ${logicalPath}`, 'UNKNOWN');
    }
  }

  const sep = baseFolder.includes('\\') && !baseFolder.includes('/') ? '\\' : '/';
  if (segments.length === 0) return baseFolder;
  const prefix = baseFolder.endsWith('/') || baseFolder.endsWith('\\') ? baseFolder : `${baseFolder}${sep}`;
  return `${prefix}${segments.join(sep)}`;
};

const parentDirOf = (fsPath: string): string => {
  const lastSlash = Math.max(fsPath.lastIndexOf('/'), fsPath.lastIndexOf('\\'));
  return lastSlash > 0 ? fsPath.slice(0, lastSlash) : fsPath;
};

const makeTempSiblingPath = (targetPath: string): string => {
  const dir = parentDirOf(targetPath);
  const sep = targetPath.includes('\\') && !targetPath.includes('/') ? '\\' : '/';
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${dir}${sep}${TEMP_PREFIX}${token}`;
};

export class LocalFolderProvider implements FileSyncProvider {
  readonly rootPath = '/';
  private readonly baseFolder: string;

  constructor(config: LocalFolderProviderConfig) {
    const normalized = normalizeFolderBase(config.folder);
    if (!normalized) {
      throw new FileSyncError('Local sync folder is not configured', 'NOT_FOUND');
    }
    this.baseFolder = normalized;
  }

  private async fs() {
    if (!isTauriAppPlatform()) {
      throw new FileSyncError('Local Folder Sync is only available on Desktop and Mobile apps', 'UNKNOWN');
    }
    return import('@tauri-apps/plugin-fs');
  }

  async readText(path: string): Promise<string | null> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    try {
      return await fs.readTextFile(abs);
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw toFileSyncError('readText', path, err);
    }
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    try {
      const bytes = await fs.readFile(abs);
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw toFileSyncError('readBinary', path, err);
    }
  }

  async head(path: string): Promise<FileHead | null> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    try {
      const info = await fs.stat(abs);
      return {
        size: info.size,
        etag: info.mtime ? String(info.mtime.getTime()) : undefined,
      };
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw toFileSyncError('head', path, err);
    }
  }

  async list(path: string): Promise<FileEntry[]> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    const normalizedLogical = path.startsWith('/') ? path.replace(/\/+$/, '') || '/' : `/${path}`;
    try {
      const entries = await fs.readDir(abs);
      const out: FileEntry[] = [];
      for (const entry of entries) {
        if (!entry.name || entry.name.startsWith(TEMP_PREFIX)) continue;
        const entryLogical =
          normalizedLogical === '/' ? `/${entry.name}` : `${normalizedLogical}/${entry.name}`;
        out.push({
          name: entry.name,
          path: entryLogical,
          isDirectory: entry.isDirectory,
        });
      }
      return out;
    } catch (err) {
      throw toFileSyncError('list', path, err);
    }
  }

  async ensureDir(paths: string[]): Promise<void> {
    const fs = await this.fs();
    for (const p of paths) {
      const abs = resolveLocalPath(this.baseFolder, p);
      try {
        await fs.mkdir(abs, { recursive: true });
      } catch (err) {
        throw toFileSyncError('ensureDir', p, err);
      }
    }
  }

  async writeText(path: string, body: string): Promise<void> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    const tmp = makeTempSiblingPath(abs);
    try {
      await fs.mkdir(parentDirOf(abs), { recursive: true });
      await fs.writeTextFile(tmp, body);
      await fs.rename(tmp, abs);
    } catch (err) {
      await fs.remove(tmp).catch(() => {});
      throw toFileSyncError('writeText', path, err);
    }
  }

  async writeBinary(path: string, body: ArrayBuffer): Promise<void> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    const tmp = makeTempSiblingPath(abs);
    try {
      await fs.mkdir(parentDirOf(abs), { recursive: true });
      await fs.writeFile(tmp, new Uint8Array(body));
      await fs.rename(tmp, abs);
    } catch (err) {
      await fs.remove(tmp).catch(() => {});
      throw toFileSyncError('writeBinary', path, err);
    }
  }

  async deleteDir(path: string): Promise<void> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, path);
    try {
      if (!(await fs.exists(abs))) return;
      await fs.remove(abs, { recursive: true });
    } catch (err) {
      if (isNotFoundError(err)) return;
      throw toFileSyncError('deleteDir', path, err);
    }
  }

  async uploadStream(remotePath: string, localPath: string): Promise<boolean> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, remotePath);
    const tmp = makeTempSiblingPath(abs);
    try {
      await fs.mkdir(parentDirOf(abs), { recursive: true });
      await fs.copyFile(localPath, tmp);
      await fs.rename(tmp, abs);
      return true;
    } catch (err) {
      await fs.remove(tmp).catch(() => {});
      console.warn('[localSync] uploadStream failed', remotePath, err);
      return false;
    }
  }

  async downloadStream(
    remotePath: string,
    localPath: string,
    onProgress?: ProgressHandler,
  ): Promise<boolean> {
    const fs = await this.fs();
    const abs = resolveLocalPath(this.baseFolder, remotePath);
    try {
      if (!(await fs.exists(abs))) return false;
      const info = await fs.stat(abs).catch(() => null);
      await fs.copyFile(abs, localPath);
      if (info && onProgress) {
        onProgress({
          progress: info.size,
          total: info.size,
          transferSpeed: 0,
        });
      }
      return true;
    } catch (err) {
      console.warn('[localSync] downloadStream failed', remotePath, err);
      return false;
    }
  }
}

export const createLocalFolderProvider = (
  config: LocalFolderProviderConfig,
): LocalFolderProvider | null => {
  if (!config.folder?.trim() || !isTauriAppPlatform()) return null;
  return new LocalFolderProvider(config);
};
