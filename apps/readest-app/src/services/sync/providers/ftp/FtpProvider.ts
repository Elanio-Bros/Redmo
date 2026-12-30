/**
 * FTP / FTPS implementation of {@link FileSyncProvider} over the native Rust
 * `suppaftp` + `rustls` Tauri commands (`src-tauri/src/ftp_sync.rs`).
 *
 * Desktop and Mobile (Tauri) only — browsers cannot open raw TCP sockets.
 */

import { isTauriAppPlatform } from '@/services/environment';
import { normalizeRoot } from '@/services/sync/file/layout';
import type { FTPSecurityMode } from '@/types/settings';
import type { ProgressHandler } from '@/utils/transfer';
import {
  FileSyncError,
  type FileEntry,
  type FileHead,
  type FileSyncErrorCode,
  type FileSyncProvider,
} from '@/services/sync/file/provider';

export interface FtpProviderConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  rootPath: string;
  security: FTPSecurityMode;
  allowSelfSignedCert?: boolean;
}

interface RustFtpConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  security: FTPSecurityMode;
  allowSelfSignedCert: boolean;
}

interface RustFtpListEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size?: number;
  lastModified?: string;
}

interface RustFtpStatResult {
  size?: number;
}

const mapFtpInvokeError = (err: unknown): FileSyncError => {
  if (err instanceof FileSyncError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  let code: FileSyncErrorCode = 'UNKNOWN';
  let message = raw;
  if (raw.startsWith('AUTH_FAILED:')) {
    code = 'AUTH_FAILED';
    message = raw.slice('AUTH_FAILED:'.length).trim();
  } else if (raw.startsWith('NOT_FOUND:')) {
    code = 'NOT_FOUND';
    message = raw.slice('NOT_FOUND:'.length).trim();
  } else if (raw.startsWith('NETWORK:')) {
    code = 'NETWORK';
    message = raw.slice('NETWORK:'.length).trim();
  } else if (raw.startsWith('UNKNOWN:')) {
    message = raw.slice('UNKNOWN:'.length).trim();
  }
  return new FileSyncError(message || raw, code);
};

const invokeFtp = async <T>(cmd: string, args: Record<string, unknown>): Promise<T> => {
  if (!isTauriAppPlatform()) {
    throw new FileSyncError('FTP/FTPS sync requires the Desktop or Mobile app', 'UNKNOWN');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw mapFtpInvokeError(err);
  }
};

const toRustConfig = (config: FtpProviderConfig): RustFtpConfig => ({
  host: config.host.trim(),
  port: Number(config.port) || (config.security === 'ftps-implicit' ? 990 : 21),
  username: config.username.trim(),
  password: config.password,
  security: config.security || 'ftps-explicit',
  allowSelfSignedCert: !!config.allowSelfSignedCert,
});

/** Test connection and optional root directory reachability. */
export const testFtpConnection = async (config: FtpProviderConfig): Promise<boolean> => {
  const rootPath = normalizeRoot(config.rootPath);
  return invokeFtp<boolean>('ftp_test_connection', {
    config: toRustConfig(config),
    rootPath,
  });
};

export class FtpProvider implements FileSyncProvider {
  readonly rootPath: string;
  private readonly rustConfig: RustFtpConfig;

  constructor(config: FtpProviderConfig) {
    this.rootPath = normalizeRoot(config.rootPath);
    this.rustConfig = toRustConfig(config);
  }

  async readText(path: string): Promise<string | null> {
    const bytes = await this.readBinary(path);
    if (!bytes) return null;
    return new TextDecoder('utf-8').decode(bytes);
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    const raw = await invokeFtp<number[] | null>('ftp_read_bytes', {
      config: this.rustConfig,
      path,
    });
    if (raw === null || raw === undefined) return null;
    const u8 = new Uint8Array(raw);
    return u8.buffer;
  }

  async head(path: string): Promise<FileHead | null> {
    const stat = await invokeFtp<RustFtpStatResult | null>('ftp_stat', {
      config: this.rustConfig,
      path,
    });
    if (!stat) return null;
    return { size: stat.size };
  }

  async list(path: string): Promise<FileEntry[]> {
    const entries = await invokeFtp<RustFtpListEntry[]>('ftp_list', {
      config: this.rustConfig,
      path,
    });
    return entries.map((e) => ({
      name: e.name,
      path: e.path,
      isDirectory: e.isDirectory,
      size: e.size,
      lastModified: e.lastModified,
    }));
  }

  async ensureDir(paths: string[]): Promise<void> {
    if (!paths.length) return;
    await invokeFtp<void>('ftp_mkdir_p', {
      config: this.rustConfig,
      paths,
    });
  }

  async writeText(path: string, body: string): Promise<void> {
    const encoded = new TextEncoder().encode(body);
    await invokeFtp<void>('ftp_write_bytes', {
      config: this.rustConfig,
      path,
      data: Array.from(encoded),
    });
  }

  async writeBinary(path: string, body: ArrayBuffer): Promise<void> {
    await invokeFtp<void>('ftp_write_bytes', {
      config: this.rustConfig,
      path,
      data: Array.from(new Uint8Array(body)),
    });
  }

  async deleteDir(path: string): Promise<void> {
    await invokeFtp<void>('ftp_remove_dir_all', {
      config: this.rustConfig,
      path,
    });
  }

  async uploadStream(remotePath: string, localPath: string): Promise<boolean> {
    try {
      return await invokeFtp<boolean>('ftp_upload_file', {
        config: this.rustConfig,
        remotePath,
        localPath,
      });
    } catch (err) {
      console.warn('[ftpSync] uploadStream failed', remotePath, err);
      return false;
    }
  }

  async downloadStream(
    remotePath: string,
    localPath: string,
    _onProgress?: ProgressHandler,
  ): Promise<boolean> {
    try {
      return await invokeFtp<boolean>('ftp_download_file', {
        config: this.rustConfig,
        remotePath,
        localPath,
      });
    } catch (err) {
      console.warn('[ftpSync] downloadStream failed', remotePath, err);
      return false;
    }
  }
}

export const createFtpProvider = (config: FtpProviderConfig): FtpProvider | null => {
  if (!config.host?.trim() || !isTauriAppPlatform()) return null;
  return new FtpProvider(config);
};
