/**
 * Registry that maps a backend kind to a concrete {@link FileSyncProvider}, so
 * the reader hook and the Sync-now form stay backend-agnostic: they ask which
 * backends are enabled and build each one by kind, never naming WebDAV or Drive
 * directly.
 *
 * The settings view here is intentionally narrow — just the `enabled` flags plus
 * the WebDAV transport config — so this PR can land the seam without depending on
 * the full Google Drive settings shape and Integrations UI (which arrive with the
 * settings-UI phase). Drive builds itself from the env-baked client id + the
 * keychain token, so it needs no settings to construct.
 */
import type { FileSyncProvider } from './provider';
import { withTransferLog } from './transferLog';
import { buildBasePath, SYNC_LIBRARY_FILE } from './layout';
import type {
  FTPSettings,
  LocalFolderSettings,
  S3Settings,
  WebDAVSettings,
} from '@/types/settings';
import { createLocalFolderProvider } from '@/services/sync/providers/local/LocalFolderProvider';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import { checkConnection as checkWebDAVConnection } from '@/services/sync/providers/webdav/client';
import { createS3Provider } from '@/services/sync/providers/s3/S3Provider';
import { createFtpProvider, testFtpConnection } from '@/services/sync/providers/ftp/FtpProvider';

export type FileSyncBackendKind = 'local' | 'webdav' | 's3' | 'ftp';

/** Minimal settings the registry reads to pick + build backends. */
export interface FileSyncBackendsSettings {
  localFolder?: LocalFolderSettings;
  webdav?: WebDAVSettings;
  s3?: S3Settings;
  ftp?: FTPSettings;
}

/**
 * One provider is memoised PER BACKEND and shared by every surface (the reader's
 * per-book sync, the library auto-sync, Sync now / pull to refresh). What makes
 * reuse worth it is the provider's path->id cache (Drive): a cold provider
 * re-resolves /Readest, books/ and library.json by name query on every engine
 * build, so one engine per book open/close/sync turned each user action into a
 * burst of redundant remote requests.
 *
 * The cache is keyed by backend kind because several backends now sync in the
 * same pass (#5062) — a single shared slot would have them evict each other on
 * every alternation. The value's `key` mirrors the connection-relevant settings,
 * so a config edit rebuilds that backend only; stale cached ids self-heal through
 * the provider's 404 eviction. Drive / OneDrive / Dropbox connect and disconnect must call
 * {@link resetFileSyncProviderCache} — their token source changes identity
 * without any key input changing. Other windows call it when they adopt the
 * provider switch (`useSettingsSync`).
 */
const providerCache = new Map<
  FileSyncBackendKind,
  { key: string; provider: FileSyncProvider; logged: FileSyncProvider }
>();

const providerCacheKey = (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): string => {
  if (kind === 'local') {
    const l = settings.localFolder;
    return `local:${l?.enabled}:${l?.folder}`;
  }
  if (kind === 'webdav') {
    const w = settings.webdav;
    return `webdav:${w?.enabled}:${w?.serverUrl}:${w?.username}:${w?.password}:${w?.rootPath}`;
  }
  if (kind === 'ftp') {
    const f = settings.ftp;
    return `ftp:${f?.enabled}:${f?.host}:${f?.port}:${f?.username}:${f?.password}:${f?.rootPath}:${f?.security}:${f?.allowSelfSignedCert}`;
  }
  const c = settings.s3;
  return `s3:${c?.enabled}:${c?.endpoint}:${c?.region}:${c?.bucket}:${c?.accessKeyId}:${c?.secretAccessKey}:${c?.rootPath}`;
};

export const resetFileSyncProviderCache = (): void => {
  providerCache.clear();
};

/**
 * Build the provider for one backend, or `null` when it cannot run here (WebDAV
 * without config, Drive without a baked client id / secure storage). Async
 * because Drive probes the keychain to assemble its token store.
 */
export const createFileSyncProvider = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
  parentTransferId?: string,
): Promise<FileSyncProvider | null> => {
  const cached = await getFileSyncProvider(kind, settings);
  if (!cached) return null;
  return parentTransferId
    ? withTransferLog(cached.provider, kind, parentTransferId)
    : cached.logged;
};

/**
 * Read-only reachability probe. HEAD resolves null for a missing library index,
 * which still proves the backend answered with a valid login; it throws otherwise.
 */
export const checkFileSyncBackend = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): Promise<boolean> => {
  if (kind === 'ftp') {
    if (!settings.ftp?.host) return false;
    return testFtpConnection(settings.ftp);
  }
  const cached = await getFileSyncProvider(kind, settings);
  if (!cached) return false;
  const { provider } = cached;
  if (kind === 'local') {
    // Check that the chosen local sync folder itself is reachable.
    await provider.list('/');
    return true;
  }
  const index = await provider.head(`${buildBasePath(provider.rootPath)}/${SYNC_LIBRARY_FILE}`);
  // WebDAV answers 404 for a missing index and a missing root alike.
  if (!index && kind === 'webdav' && settings.webdav) {
    const { serverUrl, username, password, rootPath } = settings.webdav;
    const root = await checkWebDAVConnection({ serverUrl, username, password }, rootPath);
    if (root.code === 'ROOT_NOT_FOUND') throw new Error('Root directory not found');
  }
  return true;
};

const getFileSyncProvider = async (
  kind: FileSyncBackendKind,
  settings: FileSyncBackendsSettings,
): Promise<{ key: string; provider: FileSyncProvider; logged: FileSyncProvider } | null> => {
  const key = providerCacheKey(kind, settings);
  const cached = providerCache.get(kind);
  if (cached?.key === key) return cached;
  const provider =
    kind === 'local'
      ? settings.localFolder
        ? createLocalFolderProvider(settings.localFolder)
        : null
      : kind === 'webdav'
        ? settings.webdav
          ? createWebDAVProvider(settings.webdav)
          : null
        : kind === 'ftp'
          ? settings.ftp
            ? createFtpProvider(settings.ftp)
            : null
          : settings.s3
            ? createS3Provider(settings.s3)
            : null;
  if (!provider) return null;
  const entry = { key, provider, logged: withTransferLog(provider, kind) };
  providerCache.set(kind, entry);
  return entry;
};
