import type { Book, BookConfig, BookNote } from '@/types/book';
import type { BookshelfState } from '@/types/bookshelf';
import type {
  DeviceSyncMode,
  FileSyncCategorySettings,
  SyncConflictResolution,
  SystemSettings,
} from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import type { AppService } from '@/types/system';
import type { CustomFont } from '@/styles/fonts';
import { getFontFormat, getMimeType } from '@/styles/fonts';
import type { ImportedDictionary } from '@/services/dictionaries/types';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import { mergeBookshelfStates } from '@/services/bookshelves/state';
import { mergeEntries } from '@/services/vocabulary/entry';
import { sanitizeSettingsForBackup, mergeRestoredSettings } from '@/services/backupService';
import {
  indexBookNotesInBackground,
  removeBookFromNotesIndexInBackground,
} from '@/services/database/notesIndex';
import { runWithConcurrency } from '@/utils/concurrency';
import { getFilename } from '@/utils/path';
import { uniqueId } from '@/utils/misc';
import { useSettingsStore } from '@/store/settingsStore';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { migrateLegacyFonts, useCustomFontStore } from '@/store/customFontStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { createAppLocalStore } from './appLocalStore';
import type { LocalStore } from './localStore';
import { FileSyncError, type FileSyncProvider } from './provider';
import type { SyncFailureEntry, SyncLibraryResult, SyncStrategy } from './engine';
import {
  ancestorsOf,
  buildBlobBookDirPath,
  buildBlobBookFilePath,
  buildBlobBooksRootPath,
  buildBlobCoverPath,
  buildBlobCoversRootPath,
  buildBlobDictionariesRootPath,
  buildBlobDictionaryDirPath,
  buildBlobFontDirPath,
  buildBlobFontsRootPath,
  buildBookConfigPath,
  buildBookCoverPath,
  buildDeviceBookPath,
  buildDeviceBooksDirPath,
  buildDeviceBookshelvesPath,
  buildDeviceDictionariesPath,
  buildDeviceFontsPath,
  buildDeviceLibraryPath,
  buildDeviceSettingsPath,
  buildDeviceVocabularyPath,
  buildDevicesDirPath,
  buildLibraryPath,
  deviceManifestPath,
} from './layout';
import {
  configChanged,
  isRemoteCoverNewer,
  mergeBookConfig,
  mergeBookMetadata,
  mergeNotes,
  shouldApplyRemoteBookMetadata,
} from './merge';
import {
  buildRemotePayload,
  parseRemoteLibraryIndex,
  parseRemotePayload,
  stripDeviceLocalFields,
  type RemoteBookConfig,
  type RemoteLibraryIndex,
} from './wire';

export interface DeviceSyncCategories {
  syncBooks: boolean;
  syncCovers: boolean;
  syncProgress: boolean;
  syncNotes: boolean;
  syncBookshelves: boolean;
  syncFonts: boolean;
  syncDictionaries: boolean;
  syncSettings: boolean;
  syncVocabulary: boolean;
}

export const DEFAULT_DEVICE_SYNC_CATEGORIES: DeviceSyncCategories = {
  syncBooks: false,
  syncCovers: true,
  syncProgress: true,
  syncNotes: true,
  syncBookshelves: true,
  syncFonts: true,
  syncDictionaries: false,
  syncSettings: false,
  syncVocabulary: true,
};

export const resolveSyncCategories = (
  slice?: FileSyncCategorySettings | null,
): DeviceSyncCategories => ({
  syncBooks: slice?.syncBooks ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncBooks,
  syncCovers: slice?.syncCovers ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncCovers,
  syncProgress: slice?.syncProgress ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncProgress,
  syncNotes: slice?.syncNotes ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncNotes,
  syncBookshelves: slice?.syncBookshelves ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncBookshelves,
  syncFonts: slice?.syncFonts ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncFonts,
  syncDictionaries: slice?.syncDictionaries ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncDictionaries,
  syncSettings: slice?.syncSettings ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncSettings,
  syncVocabulary: slice?.syncVocabulary ?? DEFAULT_DEVICE_SYNC_CATEGORIES.syncVocabulary,
});

// ── Wire envelopes for device-scoped non-book categories ─────────────────────

export interface DeviceBookshelvesEnvelope {
  schemaVersion: 1;
  deviceId: string;
  state: BookshelfState;
  updatedAt: number;
}

export interface DeviceSettingsEnvelope {
  schemaVersion: 1;
  deviceId: string;
  settings: Partial<SystemSettings>;
  updatedAt: number;
}

export interface DeviceVocabularyEnvelope {
  schemaVersion: 1;
  deviceId: string;
  entries: VocabularyEntry[];
  updatedAt: number;
}

export interface DeviceFontRecord {
  contentId: string;
  filename: string;
  name: string;
  family?: string;
  style?: string;
  weight?: number;
  variable?: boolean;
  byteSize?: number;
  addedAt: number;
  deletedAt?: number;
}

export interface DeviceFontsEnvelope {
  schemaVersion: 1;
  deviceId: string;
  fonts: DeviceFontRecord[];
  updatedAt: number;
}

export interface DeviceDictionaryRecord {
  contentId: string;
  id: string;
  name: string;
  kind: ImportedDictionary['kind'];
  lang?: string;
  files: ImportedDictionary['files'];
  addedAt: number;
  deletedAt?: number;
}

export interface DeviceDictionariesEnvelope {
  schemaVersion: 1;
  deviceId: string;
  dictionaries: DeviceDictionaryRecord[];
  updatedAt: number;
}

export interface DeviceSyncManifest {
  version: 1;
  deviceId: string;
  updatedAt: number;
  /** Maps each bookHash to its latest config/notes updatedAt timestamp. */
  books: Record<string, number>;
}

const PEER_MANIFEST_STORAGE_PREFIX = 'fork-sync-peer-manifests:';

/**
 * In-memory mirror of last-seen peer manifest timestamps, keyed by
 * `backendId -> scopeKey (root::deviceId) -> peerId -> bookHash -> timestamp`.
 * Backed by `localStorage` under `fork-sync-peer-manifests:<backend>` when available.
 */
const peerManifestMemoryCache = new Map<
  string,
  Record<string, Record<string, Record<string, number>>>
>();

const readBackendManifestStore = (
  backendKey: string,
): Record<string, Record<string, Record<string, number>>> => {
  const inMem = peerManifestMemoryCache.get(backendKey);
  if (inMem) return inMem;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${PEER_MANIFEST_STORAGE_PREFIX}${backendKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<
          string,
          Record<string, Record<string, number>>
        >;
        if (parsed && typeof parsed === 'object') {
          peerManifestMemoryCache.set(backendKey, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Ignore storage errors (SSR / restricted environments)
  }
  const empty: Record<string, Record<string, Record<string, number>>> = {};
  peerManifestMemoryCache.set(backendKey, empty);
  return empty;
};

const loadLastSeenPeerManifests = (
  backendKey: string,
  scopeKey: string,
): Record<string, Record<string, number>> => {
  const store = readBackendManifestStore(backendKey);
  const scoped = store[scopeKey];
  if (!scoped) return {};
  const clone: Record<string, Record<string, number>> = {};
  for (const [peerId, books] of Object.entries(scoped)) {
    clone[peerId] = { ...books };
  }
  return clone;
};

const saveLastSeenPeerManifests = (
  backendKey: string,
  scopeKey: string,
  seen: Record<string, Record<string, number>>,
): void => {
  const store = readBackendManifestStore(backendKey);
  store[scopeKey] = seen;
  peerManifestMemoryCache.set(backendKey, store);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        `${PEER_MANIFEST_STORAGE_PREFIX}${backendKey}`,
        JSON.stringify(store),
      );
    }
  } catch {
    // Ignore storage errors
  }
};

const LOCAL_PUSHED_STORAGE_PREFIX = 'fork-sync-pushed-state:';

interface LocalPushedState {
  categoriesSig: string;
  booksConfigTs: Record<string, number>;
  uploadedCovers: Record<string, number>;
  uploadedBooks: string[];
  libraryHash?: string;
  bookshelvesHash?: string;
}

const localPushedMemoryCache = new Map<string, Record<string, LocalPushedState>>();

const readBackendPushedStore = (backendKey: string): Record<string, LocalPushedState> => {
  const inMem = localPushedMemoryCache.get(backendKey);
  if (inMem) return inMem;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${LOCAL_PUSHED_STORAGE_PREFIX}${backendKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, LocalPushedState>;
        if (parsed && typeof parsed === 'object') {
          localPushedMemoryCache.set(backendKey, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Ignore storage errors
  }
  const empty: Record<string, LocalPushedState> = {};
  localPushedMemoryCache.set(backendKey, empty);
  return empty;
};

const loadLastPushedState = (backendKey: string, scopeKey: string): LocalPushedState => {
  const existing = readBackendPushedStore(backendKey)[scopeKey];
  if (!existing) {
    return {
      categoriesSig: '',
      booksConfigTs: {},
      uploadedCovers: {},
      uploadedBooks: [],
    };
  }
  return {
    categoriesSig: existing.categoriesSig ?? '',
    booksConfigTs: { ...(existing.booksConfigTs ?? {}) },
    uploadedCovers: { ...(existing.uploadedCovers ?? {}) },
    uploadedBooks: Array.isArray(existing.uploadedBooks) ? [...existing.uploadedBooks] : [],
    libraryHash: existing.libraryHash,
    bookshelvesHash: existing.bookshelvesHash,
  };
};

const saveLastPushedState = (
  backendKey: string,
  scopeKey: string,
  state: LocalPushedState,
): void => {
  const store = readBackendPushedStore(backendKey);
  store[scopeKey] = state;
  localPushedMemoryCache.set(backendKey, store);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LOCAL_PUSHED_STORAGE_PREFIX}${backendKey}`, JSON.stringify(store));
    }
  } catch {
    // Ignore storage errors
  }
};

const yieldToUi = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export const clearPeerManifestCache = (backendKey?: string): void => {
  if (backendKey) {
    peerManifestMemoryCache.delete(backendKey);
    localPushedMemoryCache.delete(backendKey);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${PEER_MANIFEST_STORAGE_PREFIX}${backendKey}`);
        localStorage.removeItem(`${LOCAL_PUSHED_STORAGE_PREFIX}${backendKey}`);
      }
    } catch {
      // Ignore storage errors
    }
    return;
  }
  for (const key of Array.from(peerManifestMemoryCache.keys())) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${PEER_MANIFEST_STORAGE_PREFIX}${key}`);
      }
    } catch {
      // Ignore storage errors
    }
  }
  for (const key of Array.from(localPushedMemoryCache.keys())) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${LOCAL_PUSHED_STORAGE_PREFIX}${key}`);
      }
    } catch {
      // Ignore storage errors
    }
  }
  peerManifestMemoryCache.clear();
  localPushedMemoryCache.clear();
};

const computeBookConfigVersion = (config: BookConfig): number => {
  let latest = config.updatedAt ?? 0;
  for (const note of config.booknotes ?? []) {
    if ((note.updatedAt ?? 0) > latest) latest = note.updatedAt ?? 0;
    if ((note.deletedAt ?? 0) > latest) latest = note.deletedAt ?? 0;
  }
  return latest;
};

const parseDeviceSyncManifest = (raw: string | null): DeviceSyncManifest | null => {
  const parsed = safeParseJson<DeviceSyncManifest>(raw);
  if (
    !parsed ||
    parsed.version !== 1 ||
    typeof parsed.deviceId !== 'string' ||
    !parsed.books ||
    typeof parsed.books !== 'object'
  ) {
    return null;
  }
  return parsed;
};

// ── Local adapter abstraction (testable in-memory + wired to AppService) ─────

export interface DeviceScopedLocalAdapter {
  localStore: LocalStore;
  onNotesUpdated?: (book: Book, notes: BookNote[]) => void;
  onBookDeleted?: (bookHash: string) => void;

  loadBookshelves?: () => Promise<BookshelfState | undefined>;
  saveBookshelves?: (state: BookshelfState) => Promise<void>;

  loadSanitizedSettings?: () => Promise<{
    settings: Partial<SystemSettings>;
    updatedAt: number;
  } | null>;
  applyRemoteSettings?: (remote: Partial<SystemSettings>) => Promise<void>;

  loadVocabulary?: () => Promise<VocabularyEntry[]>;
  saveVocabulary?: (entries: VocabularyEntry[]) => Promise<void>;

  loadFonts?: () => Promise<CustomFont[]>;
  readFontBinary?: (font: CustomFont) => Promise<ArrayBuffer | null>;
  applyRemoteFont?: (record: DeviceFontRecord) => Promise<void>;
  deleteLocalFont?: (contentId: string, deletedAt: number) => Promise<void>;

  loadDictionaries?: () => Promise<ImportedDictionary[]>;
  readDictionaryFile?: (dict: ImportedDictionary, filename: string) => Promise<ArrayBuffer | null>;
  writeDictionaryFile?: (bundleDir: string, filename: string, bytes: ArrayBuffer) => Promise<void>;
  applyRemoteDictionary?: (record: DeviceDictionaryRecord) => Promise<void>;
  markDictionaryAvailable?: (contentId: string) => Promise<void>;
  deleteLocalDictionary?: (contentId: string, deletedAt: number) => Promise<void>;
}

export interface DeviceScopedSyncOptions {
  deviceId: string;
  strategy?: SyncStrategy;
  syncMode?: DeviceSyncMode;
  conflictResolution?: SyncConflictResolution;
  categories: DeviceSyncCategories;
  concurrency?: number;
  /** When true, bypasses incremental manifest short-circuiting and reads every peer book file. */
  fullSync?: boolean;
  /** Stable backend identifier (e.g. 'webdav', 's3', 'ftp', 'local') for local manifest caching. */
  backendId?: string;
  onProgress?: (info: {
    book: Book;
    index: number;
    total: number;
    action: 'uploading' | 'downloading';
  }) => void;
}

export interface DeviceScopedSyncResult extends SyncLibraryResult {
  peerDevicesFound: number;
  bookshelvesSynced: boolean;
  vocabularySynced: boolean;
  settingsSynced: boolean;
  fontsSynced: boolean;
  dictionariesSynced: boolean;
}

// ── Pure merge helpers ───────────────────────────────────────────────────────

const isPlainSegment = (name: unknown): name is string =>
  typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[\\/]/.test(name);

/**
 * Deterministically merge two Book rows (handling both live rows and deletedAt
 * tombstones). A live row revives a tombstone only when its `updatedAt` is
 * strictly newer than `deletedAt`; otherwise the newer tombstone wins.
 */
export const mergeDeviceBookRows = (acc: Book, incoming: Book): Book => {
  const accDeleted = acc.deletedAt ?? 0;
  const incDeleted = incoming.deletedAt ?? 0;

  if (accDeleted > 0 && incDeleted > 0) {
    if (incDeleted > accDeleted) {
      return {
        ...acc,
        deletedAt: incoming.deletedAt,
        fileSyncDeletionRequestedAt: incoming.fileSyncDeletionRequestedAt,
        updatedAt: Math.max(acc.updatedAt ?? 0, incoming.updatedAt ?? 0),
      };
    }
    if (incDeleted === accDeleted) {
      return {
        ...acc,
        fileSyncDeletionRequestedAt:
          Math.max(
            acc.fileSyncDeletionRequestedAt ?? 0,
            incoming.fileSyncDeletionRequestedAt ?? 0,
          ) || undefined,
        updatedAt: Math.max(acc.updatedAt ?? 0, incoming.updatedAt ?? 0),
      };
    }
    return acc;
  }

  if (accDeleted > 0 && !incDeleted) {
    // Incoming is live: revives only if strictly newer than the tombstone.
    if ((incoming.updatedAt ?? 0) > accDeleted) {
      const revived = stripDeviceLocalFields({ ...incoming });
      delete revived.deletedAt;
      delete revived.fileSyncDeletionRequestedAt;
      return revived;
    }
    return acc;
  }

  if (!accDeleted && incDeleted > 0) {
    // Incoming is a tombstone: deletes acc unless acc was updated strictly later.
    if ((acc.updatedAt ?? 0) > incDeleted) {
      return acc;
    }
    return {
      ...acc,
      deletedAt: incoming.deletedAt,
      fileSyncDeletionRequestedAt: incoming.fileSyncDeletionRequestedAt,
      updatedAt: Math.max(acc.updatedAt ?? 0, incoming.updatedAt ?? 0),
    };
  }

  return mergeBookMetadata(acc, incoming);
};

/**
 * Merge a remote book config envelope into `local`, strictly honouring the
 * `syncProgress` and `syncNotes` category flags.
 */
export const mergeDeviceBookConfig = (
  local: BookConfig,
  remote: RemoteBookConfig,
  opts: {
    syncProgress: boolean;
    syncNotes: boolean;
    conflictResolution?: SyncConflictResolution;
  },
): { config: BookConfig; notes: BookNote[] } => {
  const conflict = opts.conflictResolution ?? 'merge';
  const localTs = local.updatedAt ?? 0;
  const remoteTs = remote.config.updatedAt ?? remote.updatedAt ?? 0;

  if ((conflict === 'newest' || conflict === 'oldest') && localTs > 0 && remoteTs > 0) {
    const keepLocal = conflict === 'newest' ? localTs >= remoteTs : localTs <= remoteTs;
    if (keepLocal) {
      return { config: local, notes: local.booknotes ?? [] };
    }
    const nextConfig: BookConfig = { ...local };
    if (opts.syncProgress) {
      if (remote.config.progress !== undefined) nextConfig.progress = remote.config.progress;
      if (remote.config.location !== undefined) nextConfig.location = remote.config.location;
      if (remote.config.xpointer !== undefined) nextConfig.xpointer = remote.config.xpointer;
      nextConfig.updatedAt = remoteTs;
    }
    if (opts.syncNotes) {
      nextConfig.booknotes = remote.booknotes ?? [];
    }
    return { config: nextConfig, notes: nextConfig.booknotes ?? [] };
  }

  if (opts.syncProgress && opts.syncNotes) {
    return mergeBookConfig(local, remote);
  }
  if (opts.syncProgress && !opts.syncNotes) {
    const { config } = mergeBookConfig(local, { ...remote, booknotes: [] });
    const preservedNotes = local.booknotes ?? [];
    config.booknotes = preservedNotes;
    return { config, notes: preservedNotes };
  }
  if (!opts.syncProgress && opts.syncNotes) {
    const notes = mergeNotes(local.booknotes ?? [], remote.booknotes ?? []);
    return {
      config: { ...local, booknotes: notes },
      notes,
    };
  }
  return { config: local, notes: local.booknotes ?? [] };
};

/**
 * Build the per-book JSON payload written to `devices/<myDeviceId>/books/<hash>.json`,
 * stripping disabled categories so they are never leaked or overwritten on peers.
 */
const buildCategoryFilteredPayload = (
  book: Book,
  config: BookConfig,
  deviceId: string,
  opts: { syncProgress: boolean; syncNotes: boolean },
): RemoteBookConfig => {
  const full = buildRemotePayload(book, config, deviceId);
  if (!opts.syncProgress) {
    full.config = {};
  }
  if (!opts.syncNotes) {
    full.booknotes = [];
  }
  return full;
};

const safeParseJson = <T>(raw: string | null): T | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const writeJson = async (provider: FileSyncProvider, path: string, data: unknown): Promise<void> => {
  await provider.ensureDir(ancestorsOf(path));
  await provider.writeText(path, JSON.stringify(data), 'application/json');
};

const listPeerDeviceIds = async (
  provider: FileSyncProvider,
  myDeviceId: string,
): Promise<string[]> => {
  const dir = buildDevicesDirPath(provider.rootPath);
  try {
    const entries = await provider.list(dir);
    return entries
      .filter((e) => e.isDirectory && isPlainSegment(e.name) && e.name !== myDeviceId)
      .map((e) => e.name)
      .sort();
  } catch (e) {
    if (e instanceof FileSyncError && e.code === 'NOT_FOUND') return [];
    // Many backends (e.g. WebDAV) throw 404 before `devices/` is created on first sync.
    if (e instanceof FileSyncError && e.status === 404) return [];
    return [];
  }
};

// ── Per-book device-scoped helpers (shared with reader useFileSync & runLibrarySync) ──

/** Push one book's progress/notes to `devices/<deviceId>/books/<hash>.json`. */
export const pushDeviceBookConfig = async (
  provider: FileSyncProvider,
  book: Book,
  config: BookConfig,
  deviceId: string,
  opts: { syncProgress?: boolean; syncNotes?: boolean } = {},
): Promise<void> => {
  const payload = buildCategoryFilteredPayload(book, config, deviceId, {
    syncProgress: opts.syncProgress ?? true,
    syncNotes: opts.syncNotes ?? true,
  });
  await writeJson(provider, buildDeviceBookPath(provider.rootPath, deviceId, book.hash), payload);

  // Best-effort update of this device's incremental manifest so peers notice reader pushes.
  try {
    const manifestPath = deviceManifestPath(provider.rootPath, deviceId);
    const existing = parseDeviceSyncManifest(await provider.readText(manifestPath));
    const nextManifest: DeviceSyncManifest = {
      version: 1,
      deviceId,
      updatedAt: Date.now(),
      books: {
        ...(existing?.books ?? {}),
        [book.hash]: computeBookConfigVersion(config),
      },
    };
    await writeJson(provider, manifestPath, nextManifest);
  } catch {
    // Non-fatal: peers fall back cleanly when manifest is absent or stale.
  }
};

/**
 * Read and merge all peer devices' `devices/<peerId>/books/<hash>.json` into a
 * single `RemoteBookConfig`, falling back read-only to legacy `books/<hash>/config.json`
 * when no peer device file exists.
 */
export const readMergedPeerBookConfig = async (
  provider: FileSyncProvider,
  book: Book,
  myDeviceId: string,
): Promise<RemoteBookConfig | null> => {
  const root = provider.rootPath;
  const peerIds = await listPeerDeviceIds(provider, myDeviceId);
  let merged: RemoteBookConfig | null = null;

  const fold = (incoming: RemoteBookConfig) => {
    if (!merged) {
      merged = incoming;
      return;
    }
    const baseConfig: BookConfig = {
      ...merged.config,
      booknotes: merged.booknotes,
      updatedAt: merged.config.updatedAt ?? merged.updatedAt,
    };
    const { config, notes } = mergeBookConfig(baseConfig, incoming);
    const newerUpdated = Math.max(merged.updatedAt, incoming.updatedAt);
    merged = {
      ...merged,
      config: {
        progress: config.progress,
        location: config.location,
        xpointer: config.xpointer,
        updatedAt: config.updatedAt,
      },
      booknotes: notes,
      ...(config.viewSettings?.referencePageCount
        ? { referencePageCount: config.viewSettings.referencePageCount }
        : {}),
      ...(config.ttsPacks ? { ttsPacks: config.ttsPacks } : {}),
      ...(config.viewSettings?.userStylesheetsUpdatedAt
        ? {
            userStylesheets: {
              userStylesheet: config.viewSettings.userStylesheet,
              userUIStylesheet: config.viewSettings.userUIStylesheet,
              userStylesheetsUpdatedAt: config.viewSettings.userStylesheetsUpdatedAt,
            },
          }
        : {}),
      ...(config.viewSettings?.ttsRoles ? { ttsRoles: config.viewSettings.ttsRoles } : {}),
      writerDeviceId:
        incoming.updatedAt >= merged.updatedAt ? incoming.writerDeviceId : merged.writerDeviceId,
      updatedAt: newerUpdated,
    };
  };

  for (const peerId of peerIds) {
    const raw = await provider.readText(buildDeviceBookPath(root, peerId, book.hash));
    const parsed = parseRemotePayload(raw);
    if (parsed) fold(parsed);
  }

  if (!merged) {
    const legacyRaw = await provider.readText(buildBookConfigPath(root, book.hash));
    const legacyParsed = parseRemotePayload(legacyRaw);
    if (legacyParsed) fold(legacyParsed);
  }

  return merged;
};

/** Upload one book binary to immutable `blobs/books/<hash>/<filename>` with HEAD short-circuit. */
export const pushBlobBookFile = async (
  provider: FileSyncProvider,
  localStore: LocalStore,
  book: Book,
): Promise<{ uploaded: boolean; reason?: 'remote-matches' | 'no-source' }> => {
  const root = provider.rootPath;
  const blobPath = buildBlobBookFilePath(root, book);
  if (await provider.head(blobPath)) {
    return { uploaded: false, reason: 'remote-matches' };
  }
  const localSource = await localStore.resolveLocalBookPath(book);
  if (localSource && provider.uploadStream) {
    await provider.ensureDir([...ancestorsOf(blobPath), buildBlobBookDirPath(root, book.hash)]);
    const ok = await provider.uploadStream(blobPath, localSource.path);
    if (ok) return { uploaded: true };
  }
  const bytes = await localStore.loadBookFile(book);
  if (!bytes) return { uploaded: false, reason: 'no-source' };
  await provider.ensureDir([...ancestorsOf(blobPath), buildBlobBookDirPath(root, book.hash)]);
  await provider.writeBinary(blobPath, bytes.bytes);
  return { uploaded: true };
};

/** Upload one book cover to immutable `blobs/covers/<hash>.png` with HEAD short-circuit. */
export const pushBlobBookCover = async (
  provider: FileSyncProvider,
  localStore: LocalStore,
  book: Book,
): Promise<{ uploaded: boolean }> => {
  const blobCoverPath = buildBlobCoverPath(provider.rootPath, book.hash);
  const localCover = await localStore.loadBookCover(book);
  if (!localCover) return { uploaded: false };
  const existingHead = await provider.head(blobCoverPath);
  if (existingHead && existingHead.size === localCover.size) {
    return { uploaded: false };
  }
  await provider.ensureDir(ancestorsOf(blobCoverPath));
  await provider.writeBinary(blobCoverPath, localCover.bytes, 'image/png');
  return { uploaded: true };
};

// ── Main Device-Scoped Sync Engine ───────────────────────────────────────────

export class DeviceScopedSyncEngine {
  constructor(
    private readonly provider: FileSyncProvider,
    private readonly adapter: DeviceScopedLocalAdapter,
  ) {}

  async sync(
    localBooks: Book[],
    options: DeviceScopedSyncOptions,
  ): Promise<DeviceScopedSyncResult> {
    const {
      deviceId,
      strategy: rawStrategy = 'silent',
      syncMode = 'merge',
      conflictResolution = 'merge',
      categories,
      concurrency = 4,
      fullSync = false,
      backendId,
      onProgress,
    } = options;
    const strategy: SyncStrategy = syncMode === 'replace' ? 'send' : rawStrategy;
    const root = this.provider.rootPath;
    const { localStore } = this.adapter;
    const backendKey = backendId || 'default';
    const manifestScopeKey = `${root}::${deviceId}`;

    const result: DeviceScopedSyncResult = {
      totalBooks: localBooks.filter((b) => !b.deletedAt).length,
      configsUploaded: 0,
      configsDownloaded: 0,
      filesUploaded: 0,
      filesAlreadyInSync: 0,
      coversUploaded: 0,
      coversDownloaded: 0,
      booksAdded: 0,
      booksDeleted: 0,
      metadataUpdated: 0,
      booksSynced: 0,
      failures: 0,
      failedBooks: [],
      indexPushFailed: false,
      peerDevicesFound: 0,
      bookshelvesSynced: false,
      vocabularySynced: false,
      settingsSynced: false,
      fontsSynced: false,
      dictionariesSynced: false,
    };

    const peerIds =
      syncMode === 'replace' ? [] : await listPeerDeviceIds(this.provider, deviceId);
    result.peerDevicesFound = peerIds.length;

    const categoriesSig = `${categories.syncProgress ? 1 : 0}:${categories.syncNotes ? 1 : 0}`;
    const lastPushed: LocalPushedState = fullSync
      ? { categoriesSig: '', booksConfigTs: {}, uploadedCovers: {}, uploadedBooks: [] }
      : loadLastPushedState(backendKey, manifestScopeKey);
    const categoriesChanged = lastPushed.categoriesSig !== categoriesSig;
    const nextPushed: LocalPushedState = {
      categoriesSig,
      booksConfigTs: categoriesChanged ? {} : { ...lastPushed.booksConfigTs },
      uploadedCovers: { ...lastPushed.uploadedCovers },
      uploadedBooks: [...lastPushed.uploadedBooks],
      libraryHash: lastPushed.libraryHash,
      bookshelvesHash: lastPushed.bookshelvesHash,
    };
    const pushedBooksSet = new Set<string>(nextPushed.uploadedBooks);
    let manifestDirty = false;

    // ── 0. Bookshelves FIRST (`devices/<deviceId>/bookshelves.json`) ─────────
    // Sync bookshelves BEFORE adding newly discovered remote books so manual
    // shelf memberships (`bookHashes`) and `default.excludedBookHashes` are
    // already in place and remote books land in their right shelf, not Default.
    if (categories.syncBookshelves && this.adapter.loadBookshelves) {
      try {
        const stripLocalOnly = (state?: BookshelfState): BookshelfState | undefined => {
          if (!state) return undefined;
          const rows: BookshelfState['rows'] = {};
          for (const [id, row] of Object.entries(state.rows || {})) {
            const { localOnly: _localOnly, ...cleanRow } = row;
            rows[id] = cleanRow;
          }
          return {
            rows,
            ...(state.legacySettingsMigrated ? { legacySettingsMigrated: true } : {}),
          };
        };

        let mergedShelves = stripLocalOnly(await this.adapter.loadBookshelves());
        for (const peerId of peerIds) {
          const env = safeParseJson<DeviceBookshelvesEnvelope>(
            await this.provider.readText(buildDeviceBookshelvesPath(root, peerId)),
          );
          if (env?.schemaVersion === 1 && env.state) {
            mergedShelves = mergeBookshelfStates(mergedShelves, stripLocalOnly(env.state));
          }
        }
        if (mergedShelves) {
          const cleanMerged = stripLocalOnly(mergedShelves)!;
          if (strategy !== 'send' && this.adapter.saveBookshelves) {
            await this.adapter.saveBookshelves(cleanMerged);
          }
          if (strategy !== 'receive') {
            const shelvesHash = fnv1aHash(JSON.stringify(cleanMerged));
            if (fullSync || shelvesHash !== nextPushed.bookshelvesHash) {
              const out: DeviceBookshelvesEnvelope = {
                schemaVersion: 1,
                deviceId,
                state: cleanMerged,
                updatedAt: Date.now(),
              };
              await writeJson(this.provider, buildDeviceBookshelvesPath(root, deviceId), out);
              nextPushed.bookshelvesHash = shelvesHash;
            }
          }
          result.bookshelvesSynced = true;
        }
      } catch (e) {
        console.warn('[deviceSync] bookshelves sync failed', e);
      }
    }

    // ── 1. Library index (books + tombstones) ────────────────────────────────
    const localByHash = new Map<string, Book>();
    for (const b of localBooks) localByHash.set(b.hash, b);

    const peerLibraries: RemoteLibraryIndex[] = [];
    for (const peerId of peerIds) {
      const raw = await this.provider.readText(buildDeviceLibraryPath(root, peerId));
      const parsed = parseRemoteLibraryIndex(raw);
      if (parsed) peerLibraries.push(parsed);
    }

    // Read-only legacy migration fallback (`<base>/library.json`) if present.
    const legacyIndex = parseRemoteLibraryIndex(
      await this.provider.readText(buildLibraryPath(root)),
    );
    if (legacyIndex) {
      peerLibraries.push(legacyIndex);
    }

    // Build merged book map across local + all peers + legacy fallback.
    const mergedByHash = new Map<string, Book>();
    for (const b of localBooks) {
      mergedByHash.set(b.hash, { ...b });
    }
    const remoteUploadedHashes = new Set<string>();
    for (const peerLib of peerLibraries) {
      for (const h of peerLib.uploadedHashes ?? []) remoteUploadedHashes.add(h);
      for (const remoteBook of peerLib.books) {
        const cleanRemote = stripDeviceLocalFields(remoteBook);
        const existing = mergedByHash.get(cleanRemote.hash);
        if (!existing) {
          mergedByHash.set(cleanRemote.hash, cleanRemote);
        } else {
          mergedByHash.set(cleanRemote.hash, mergeDeviceBookRows(existing, cleanRemote));
        }
      }
    }

    const touchedHashes = new Set<string>();

    // Apply merged library changes locally when receiving is allowed.
    if (strategy !== 'send') {
      const pendingAddedBooks: Book[] = [];
      for (const [hash, mergedBook] of mergedByHash) {
        const localBook = localByHash.get(hash);
        if (mergedBook.deletedAt) {
          if (localBook && !localBook.deletedAt) {
            await localStore.deleteBookLocally({
              ...localBook,
              deletedAt: mergedBook.deletedAt,
              fileSyncDeletionRequestedAt: mergedBook.fileSyncDeletionRequestedAt,
              updatedAt: mergedBook.updatedAt,
            });
            this.adapter.onBookDeleted?.(hash);
            result.booksDeleted += 1;
            touchedHashes.add(hash);
          }
          continue;
        }

        if (!localBook || localBook.deletedAt) {
          const added: Book = { ...stripDeviceLocalFields(mergedBook), downloadedAt: null };
          pendingAddedBooks.push(added);
          result.booksAdded += 1;
          touchedHashes.add(hash);
        } else if (shouldApplyRemoteBookMetadata(localBook, mergedBook)) {
          await localStore.updateBookMetadata(mergedBook);
          result.metadataUpdated += 1;
          touchedHashes.add(hash);
        }
      }
      if (pendingAddedBooks.length > 0) {
        if (localStore.addBooksToLibrary) {
          await localStore.addBooksToLibrary(pendingAddedBooks);
        } else {
          for (const added of pendingAddedBooks) {
            await localStore.addBookToLibrary(added);
          }
        }
      }
    }

    // ── 2. Per-book progress, notes, covers, and binaries ────────────────────
    const liveBooks = Array.from(mergedByHash.values()).filter((b) => !b.deletedAt);
    const newlyUploadedHashes: string[] = [];
    const failedBooks: SyncFailureEntry[] = [];

    const wantsConfigSync = categories.syncProgress || categories.syncNotes;
    const totalWork = liveBooks.length;
    let completedWork = 0;

    // Incremental manifest optimization: fetch each peer's `manifest.json` once
    // before the per-book loop so unchanged books skip `readText(deviceBookPath)`.
    const peerManifests = new Map<string, DeviceSyncManifest>();
    const lastSeenByPeer = wantsConfigSync
      ? loadLastSeenPeerManifests(backendKey, manifestScopeKey)
      : {};
    const nextSeenByPeer: Record<string, Record<string, number>> = {};
    for (const [peerId, books] of Object.entries(lastSeenByPeer)) {
      nextSeenByPeer[peerId] = { ...books };
    }

    if (wantsConfigSync && !fullSync) {
      for (const peerId of peerIds) {
        try {
          const rawManifest = await this.provider.readText(deviceManifestPath(root, peerId));
          const parsed = parseDeviceSyncManifest(rawManifest);
          if (parsed) {
            peerManifests.set(peerId, parsed);
          }
        } catch {
          // Peer has no readable manifest yet — fall back to reading book files directly.
        }
      }
    }

    const myManifestBooks: Record<string, number> = {};

    await runWithConcurrency(liveBooks, concurrency, async (book) => {
      const idx = completedWork++;

      // 2a. Progress & notes merge
      if (wantsConfigSync) {
        try {
          const localConfig: BookConfig = (await localStore.loadConfig(book)) ?? {
            booknotes: [],
            updatedAt: 0,
          };
          let workingConfig = localConfig;
          let workingNotes: BookNote[] = localConfig.booknotes ?? [];
          let foundPeerConfig = false;
          const pendingSeenUpdates: Array<{ peerId: string; ts: number }> = [];

          for (const peerId of peerIds) {
            const peerManifest = !fullSync ? peerManifests.get(peerId) : undefined;
            const manifestTs = peerManifest?.books[book.hash];
            const lastAppliedTs = lastSeenByPeer[peerId]?.[book.hash];

            if (
              peerManifest &&
              typeof manifestTs === 'number' &&
              typeof lastAppliedTs === 'number' &&
              manifestTs === lastAppliedTs
            ) {
              // Peer manifest confirms this book has not changed since we last applied it.
              foundPeerConfig = true;
              continue;
            }

            const raw = await this.provider.readText(buildDeviceBookPath(root, peerId, book.hash));
            const remote = parseRemotePayload(raw);
            if (!remote) continue;
            foundPeerConfig = true;
            const merged = mergeDeviceBookConfig(workingConfig, remote, {
              syncProgress: categories.syncProgress,
              syncNotes: categories.syncNotes,
              conflictResolution,
            });
            workingConfig = merged.config;
            workingNotes = merged.notes;
            if (typeof manifestTs === 'number') {
              pendingSeenUpdates.push({ peerId, ts: manifestTs });
            }
          }

          // Legacy fallback: `<base>/books/<hash>/config.json` (read-only)
          if (!foundPeerConfig && legacyIndex) {
            const legacyRaw = await this.provider.readText(buildBookConfigPath(root, book.hash));
            const legacyRemote = parseRemotePayload(legacyRaw);
            if (legacyRemote) {
              const merged = mergeDeviceBookConfig(workingConfig, legacyRemote, {
                syncProgress: categories.syncProgress,
                syncNotes: categories.syncNotes,
                conflictResolution,
              });
              workingConfig = merged.config;
              workingNotes = merged.notes;
            }
          }

          if (strategy !== 'send' && configChanged(localConfig, workingConfig)) {
            onProgress?.({ book, index: idx, total: totalWork, action: 'downloading' });
            await localStore.saveBookConfig(book, workingConfig);
            if (categories.syncNotes) {
              this.adapter.onNotesUpdated?.(book, workingNotes);
            }
            result.configsDownloaded += 1;
            touchedHashes.add(book.hash);
          }

          // Record applied peer manifest timestamps only after local save succeeds.
          for (const { peerId, ts } of pendingSeenUpdates) {
            if (!nextSeenByPeer[peerId]) nextSeenByPeer[peerId] = {};
            nextSeenByPeer[peerId][book.hash] = ts;
          }

          if (strategy !== 'receive') {
            const version = computeBookConfigVersion(workingConfig);
            myManifestBooks[book.hash] = version;
            const prevPushedVersion = nextPushed.booksConfigTs[book.hash];
            if (fullSync || prevPushedVersion !== version) {
              onProgress?.({ book, index: idx, total: totalWork, action: 'uploading' });
              const payload = buildCategoryFilteredPayload(book, workingConfig, deviceId, {
                syncProgress: categories.syncProgress,
                syncNotes: categories.syncNotes,
              });
              await writeJson(
                this.provider,
                buildDeviceBookPath(root, deviceId, book.hash),
                payload,
              );
              nextPushed.booksConfigTs[book.hash] = version;
              manifestDirty = true;
              result.configsUploaded += 1;
              touchedHashes.add(book.hash);
            }
          }
        } catch (e) {
          failedBooks.push({
            hash: book.hash,
            title: book.title,
            reason: e instanceof Error ? e.message : String(e),
            phase: 'upload-config',
          });
        }
      }

      // 2b. Covers (immutable blobs/covers/<hash>.png)
      if (categories.syncCovers) {
        try {
          const blobCoverPath = buildBlobCoverPath(root, book.hash);
          const localBook = localByHash.get(book.hash);
          const hasLocalCover = localStore.hasBookCover
            ? await localStore.hasBookCover(book)
            : (await localStore.loadBookCover(book)) !== null;

          if (strategy !== 'send' && (!hasLocalCover || (localBook && isRemoteCoverNewer(localBook, book)))) {
            const bytes =
              (await this.provider.readBinary(blobCoverPath)) ??
              (await this.provider.readBinary(buildBookCoverPath(root, book.hash)));
            if (bytes) {
              await localStore.saveBookCover(book, bytes);
              result.coversDownloaded += 1;
              touchedHashes.add(book.hash);
            }
          }

          const coverStamp = book.coverUpdatedAt ?? book.updatedAt ?? 1;
          if (
            strategy !== 'receive' &&
            hasLocalCover &&
            (fullSync || nextPushed.uploadedCovers[book.hash] !== coverStamp)
          ) {
            const localCover = await localStore.loadBookCover(book);
            if (localCover) {
              const existingHead = await this.provider.head(blobCoverPath);
              if (!existingHead || existingHead.size !== localCover.size) {
                await this.provider.ensureDir(ancestorsOf(blobCoverPath));
                await this.provider.writeBinary(blobCoverPath, localCover.bytes, 'image/png');
                result.coversUploaded += 1;
                touchedHashes.add(book.hash);
              }
              nextPushed.uploadedCovers[book.hash] = coverStamp;
            }
          }
        } catch (e) {
          failedBooks.push({
            hash: book.hash,
            title: book.title,
            reason: e instanceof Error ? e.message : String(e),
            phase: 'upload-cover',
          });
        }
      }

      // 2c. Book binaries (immutable blobs/books/<hash>/<filename>)
      if (categories.syncBooks) {
        const blobBookPath = buildBlobBookFilePath(root, book);

        // Background pre-cache: download missing local book binaries from sync storage.
        if (strategy !== 'send') {
          try {
            const hasLocalFile = (await localStore.resolveLocalBookPath(book)) !== null;
            if (!hasLocalFile) {
              const remoteHead = await this.provider.head(blobBookPath);
              if (remoteHead) {
                onProgress?.({ book, index: idx, total: totalWork, action: 'downloading' });
                let downloaded = false;
                if (this.provider.downloadStream && localStore.prepareLocalBookPath) {
                  const destPath = await localStore.prepareLocalBookPath(book);
                  downloaded = await this.provider.downloadStream(blobBookPath, destPath);
                }
                if (!downloaded) {
                  const bytes = await this.provider.readBinary(blobBookPath);
                  if (bytes) {
                    await localStore.saveBookFile(book, bytes);
                    downloaded = true;
                  }
                }
                if (downloaded) {
                  await localStore.updateBookMetadata({
                    ...book,
                    downloadedAt: Date.now(),
                  });
                  touchedHashes.add(book.hash);
                }
              }
            }
          } catch (e) {
            failedBooks.push({
              hash: book.hash,
              title: book.title,
              reason: e instanceof Error ? e.message : String(e),
              phase: 'download',
            });
          }
        }

        if (strategy !== 'receive') {
          try {
            if (!fullSync && pushedBooksSet.has(book.hash)) {
              result.filesAlreadyInSync += 1;
              newlyUploadedHashes.push(book.hash);
            } else {
              const existingHead = await this.provider.head(blobBookPath);
              if (existingHead) {
                result.filesAlreadyInSync += 1;
                newlyUploadedHashes.push(book.hash);
                pushedBooksSet.add(book.hash);
              } else {
                const localSource = await localStore.resolveLocalBookPath(book);
                if (localSource && this.provider.uploadStream) {
                  await this.provider.ensureDir([
                    ...ancestorsOf(blobBookPath),
                    buildBlobBookDirPath(root, book.hash),
                  ]);
                  const ok = await this.provider.uploadStream(blobBookPath, localSource.path);
                  if (ok) {
                    result.filesUploaded += 1;
                    newlyUploadedHashes.push(book.hash);
                    pushedBooksSet.add(book.hash);
                    touchedHashes.add(book.hash);
                  }
                } else {
                  const bytes = await localStore.loadBookFile(book);
                  if (bytes) {
                    await this.provider.ensureDir([
                      ...ancestorsOf(blobBookPath),
                      buildBlobBookDirPath(root, book.hash),
                    ]);
                    await this.provider.writeBinary(blobBookPath, bytes.bytes);
                    result.filesUploaded += 1;
                    newlyUploadedHashes.push(book.hash);
                    pushedBooksSet.add(book.hash);
                    touchedHashes.add(book.hash);
                  }
                }
              }
            }
          } catch (e) {
            failedBooks.push({
              hash: book.hash,
              title: book.title,
              reason: e instanceof Error ? e.message : String(e),
              phase: 'upload-file',
            });
          }
        }
      }

      // Yield between books so the UI stays responsive on mobile during large syncs.
      await yieldToUi();
    });

    if (newlyUploadedHashes.length > 0) {
      await localStore.markBooksUploaded(newlyUploadedHashes, Date.now());
    }

    if (wantsConfigSync && peerIds.length > 0 && strategy !== 'send') {
      saveLastSeenPeerManifests(backendKey, manifestScopeKey, nextSeenByPeer);
    }

    // Write THIS device's incremental manifest.json only when configs changed or fullSync.
    if (strategy !== 'receive' && wantsConfigSync && (fullSync || manifestDirty)) {
      try {
        const myManifest: DeviceSyncManifest = {
          version: 1,
          deviceId,
          updatedAt: Date.now(),
          books: myManifestBooks,
        };
        await writeJson(this.provider, deviceManifestPath(root, deviceId), myManifest);
      } catch (e) {
        console.warn('[deviceSync] manifest write failed', e);
      }
    }

    // Write THIS device's consolidated library.json only when its content changed.
    if (strategy !== 'receive') {
      try {
        const uploadedSet = new Set([...remoteUploadedHashes, ...newlyUploadedHashes]);
        const cleanBooks = Array.from(mergedByHash.values()).map(stripDeviceLocalFields);
        const uploadedList = Array.from(uploadedSet).sort();
        const libHash = fnv1aHash(JSON.stringify({ books: cleanBooks, uploadedHashes: uploadedList }));
        if (fullSync || libHash !== nextPushed.libraryHash) {
          const myLibrary: RemoteLibraryIndex = {
            schemaVersion: 1,
            books: cleanBooks,
            uploadedHashes: uploadedList,
            updatedAt: Date.now(),
          };
          await writeJson(this.provider, buildDeviceLibraryPath(root, deviceId), myLibrary);
          nextPushed.libraryHash = libHash;
        }
      } catch {
        result.indexPushFailed = true;
      }
    }

    if (strategy !== 'receive') {
      nextPushed.uploadedBooks = Array.from(pushedBooksSet);
      saveLastPushedState(backendKey, manifestScopeKey, nextPushed);
    }

    // ── 4. Vocabulary (`devices/<deviceId>/vocabulary.json`) ─────────────────
    if (categories.syncVocabulary && this.adapter.loadVocabulary) {
      try {
        const byId = new Map<string, VocabularyEntry>();
        for (const entry of await this.adapter.loadVocabulary()) {
          byId.set(entry.id, entry);
        }
        for (const peerId of peerIds) {
          const env = safeParseJson<DeviceVocabularyEnvelope>(
            await this.provider.readText(buildDeviceVocabularyPath(root, peerId)),
          );
          if (env?.schemaVersion !== 1 || !Array.isArray(env.entries)) continue;
          for (const remoteEntry of env.entries) {
            const existing = byId.get(remoteEntry.id);
            byId.set(remoteEntry.id, existing ? mergeEntries(existing, remoteEntry) : remoteEntry);
          }
        }
        const mergedEntries = Array.from(byId.values());
        if (strategy !== 'send' && this.adapter.saveVocabulary) {
          await this.adapter.saveVocabulary(mergedEntries);
        }
        if (strategy !== 'receive') {
          const out: DeviceVocabularyEnvelope = {
            schemaVersion: 1,
            deviceId,
            entries: mergedEntries,
            updatedAt: Date.now(),
          };
          await writeJson(this.provider, buildDeviceVocabularyPath(root, deviceId), out);
        }
        result.vocabularySynced = true;
      } catch (e) {
        console.warn('[deviceSync] vocabulary sync failed', e);
      }
    }

    // ── 5. App & reading settings (`devices/<deviceId>/settings.json`) ───────
    if (categories.syncSettings && this.adapter.loadSanitizedSettings) {
      try {
        const localSnap = await this.adapter.loadSanitizedSettings();
        let newestPeer: DeviceSettingsEnvelope | null = null;
        for (const peerId of peerIds) {
          const env = safeParseJson<DeviceSettingsEnvelope>(
            await this.provider.readText(buildDeviceSettingsPath(root, peerId)),
          );
          if (env?.schemaVersion === 1 && env.settings) {
            if (!newestPeer || env.updatedAt > newestPeer.updatedAt) {
              newestPeer = env;
            }
          }
        }
        if (
          strategy !== 'send' &&
          newestPeer &&
          newestPeer.updatedAt > (localSnap?.updatedAt ?? 0) &&
          this.adapter.applyRemoteSettings
        ) {
          await this.adapter.applyRemoteSettings(newestPeer.settings);
        }
        if (strategy !== 'receive' && localSnap) {
          const latestSnap = (await this.adapter.loadSanitizedSettings()) ?? localSnap;
          const out: DeviceSettingsEnvelope = {
            schemaVersion: 1,
            deviceId,
            settings: latestSnap.settings,
            updatedAt: latestSnap.updatedAt,
          };
          await writeJson(this.provider, buildDeviceSettingsPath(root, deviceId), out);
        }
        result.settingsSynced = true;
      } catch (e) {
        console.warn('[deviceSync] settings sync failed', e);
      }
    }

    // ── 6. Custom fonts (`devices/<deviceId>/fonts.json` + `blobs/fonts/`) ───
    if (categories.syncFonts && this.adapter.loadFonts) {
      try {
        await this.syncDeviceFonts(deviceId, peerIds, strategy);
        result.fontsSynced = true;
      } catch (e) {
        console.warn('[deviceSync] fonts sync failed', e);
      }
    }

    // ── 7. Local dictionaries (`devices/<deviceId>/dictionaries.json`) ───────
    if (categories.syncDictionaries && this.adapter.loadDictionaries) {
      try {
        await this.syncDeviceDictionaries(deviceId, peerIds, strategy);
        result.dictionariesSynced = true;
      } catch (e) {
        console.warn('[deviceSync] dictionaries sync failed', e);
      }
    }

    // ── 8. Prune files belonging to disabled categories ──────────────────────
    if (strategy !== 'receive') {
      try {
        await pruneDisabledSyncCategories(this.provider, deviceId, categories, peerIds);
      } catch (e) {
        console.warn('[deviceSync] prune disabled categories failed', e);
      }
    }

    result.failedBooks = failedBooks;
    result.failures = failedBooks.length;
    result.booksSynced = touchedHashes.size;
    return result;
  }

  private async syncDeviceFonts(
    deviceId: string,
    peerIds: string[],
    strategy: SyncStrategy,
  ): Promise<void> {
    const root = this.provider.rootPath;
    const localFonts = (await this.adapter.loadFonts?.()) ?? [];
    const byContentId = new Map<string, DeviceFontRecord>();

    const eventAt = (r: DeviceFontRecord) => Math.max(r.addedAt, r.deletedAt ?? 0);
    const mergeRecord = (incoming: DeviceFontRecord) => {
      if (!isPlainSegment(incoming.contentId) || !isPlainSegment(incoming.filename)) return;
      const existing = byContentId.get(incoming.contentId);
      if (!existing || eventAt(incoming) > eventAt(existing)) {
        byContentId.set(incoming.contentId, incoming);
      }
    };

    for (const font of localFonts) {
      if (!font.contentId) continue;
      mergeRecord({
        contentId: font.contentId,
        filename: getFilename(font.path),
        name: font.name,
        family: font.family,
        style: font.style,
        weight: font.weight,
        variable: font.variable,
        byteSize: font.byteSize,
        addedAt: font.downloadedAt ?? 0,
        deletedAt: font.deletedAt,
      });
    }

    for (const peerId of peerIds) {
      const env = safeParseJson<DeviceFontsEnvelope>(
        await this.provider.readText(buildDeviceFontsPath(root, peerId)),
      );
      if (env?.schemaVersion !== 1 || !Array.isArray(env.fonts)) continue;
      for (const rec of env.fonts) mergeRecord(rec);
    }

    const localByContentId = new Map<string, CustomFont>();
    for (const f of localFonts) {
      if (f.contentId) localByContentId.set(f.contentId, f);
    }

    if (strategy !== 'receive' && this.adapter.readFontBinary) {
      for (const rec of byContentId.values()) {
        if (rec.deletedAt) continue;
        const local = localByContentId.get(rec.contentId);
        if (!local || local.deletedAt || local.unavailable) continue;
        const blobDir = buildBlobFontDirPath(root, rec.contentId);
        const blobPath = `${blobDir}/${rec.filename}`;
        if (!(await this.provider.head(blobPath))) {
          const bytes = await this.adapter.readFontBinary(local);
          if (bytes) {
            await this.provider.ensureDir([...ancestorsOf(blobPath), blobDir]);
            await this.provider.writeBinary(
              blobPath,
              bytes,
              getMimeType(getFontFormat(rec.filename)),
            );
          }
        }
      }
    }

    if (strategy !== 'send') {
      for (const rec of byContentId.values()) {
        const local = localByContentId.get(rec.contentId);
        if (rec.deletedAt) {
          if (local && !local.deletedAt && rec.deletedAt > (local.downloadedAt ?? 0)) {
            await this.adapter.deleteLocalFont?.(rec.contentId, rec.deletedAt);
          }
        } else if (!local || (local.deletedAt && rec.addedAt > local.deletedAt)) {
          await this.adapter.applyRemoteFont?.(rec);
        }
      }
    }

    if (strategy !== 'receive') {
      const out: DeviceFontsEnvelope = {
        schemaVersion: 1,
        deviceId,
        fonts: Array.from(byContentId.values()),
        updatedAt: Date.now(),
      };
      await writeJson(this.provider, buildDeviceFontsPath(root, deviceId), out);
    }
  }

  private async syncDeviceDictionaries(
    deviceId: string,
    peerIds: string[],
    strategy: SyncStrategy,
  ): Promise<void> {
    const root = this.provider.rootPath;
    const localDicts = (await this.adapter.loadDictionaries?.()) ?? [];
    const byContentId = new Map<string, DeviceDictionaryRecord>();

    const eventAt = (r: DeviceDictionaryRecord) => Math.max(r.addedAt, r.deletedAt ?? 0);
    const mergeRecord = (incoming: DeviceDictionaryRecord) => {
      if (!isPlainSegment(incoming.contentId)) return;
      const existing = byContentId.get(incoming.contentId);
      if (!existing || eventAt(incoming) > eventAt(existing)) {
        byContentId.set(incoming.contentId, incoming);
      }
    };

    for (const dict of localDicts) {
      if (!dict.contentId) continue;
      mergeRecord({
        contentId: dict.contentId,
        id: dict.id,
        name: dict.name,
        kind: dict.kind,
        lang: dict.lang,
        files: dict.files,
        addedAt: dict.addedAt ?? 0,
        deletedAt: dict.deletedAt,
      });
    }

    for (const peerId of peerIds) {
      const env = safeParseJson<DeviceDictionariesEnvelope>(
        await this.provider.readText(buildDeviceDictionariesPath(root, peerId)),
      );
      if (env?.schemaVersion !== 1 || !Array.isArray(env.dictionaries)) continue;
      for (const rec of env.dictionaries) mergeRecord(rec);
    }

    const localByContentId = new Map<string, ImportedDictionary>();
    for (const d of localDicts) {
      if (d.contentId) localByContentId.set(d.contentId, d);
    }

    if (strategy !== 'receive' && this.adapter.readDictionaryFile) {
      for (const rec of byContentId.values()) {
        if (rec.deletedAt) continue;
        const local = localByContentId.get(rec.contentId);
        if (!local || local.deletedAt || local.unavailable) continue;
        const blobDir = buildBlobDictionaryDirPath(root, rec.contentId);
        const filenames: string[] = [];
        for (const val of Object.values(rec.files)) {
          if (typeof val === 'string') filenames.push(val);
          else if (Array.isArray(val)) {
            for (const item of val) {
              if (typeof item === 'string') filenames.push(item);
            }
          }
        }
        for (const filename of filenames) {
          if (!isPlainSegment(filename)) continue;
          const blobPath = `${blobDir}/${filename}`;
          if (!(await this.provider.head(blobPath))) {
            const bytes = await this.adapter.readDictionaryFile(local, filename);
            if (bytes) {
              await this.provider.ensureDir([...ancestorsOf(blobPath), blobDir]);
              await this.provider.writeBinary(blobPath, bytes);
            }
          }
        }
      }
    }

    if (strategy !== 'send') {
      for (const rec of byContentId.values()) {
        const local = localByContentId.get(rec.contentId);
        if (rec.deletedAt) {
          if (local && !local.deletedAt && rec.deletedAt > (local.addedAt ?? 0)) {
            await this.adapter.deleteLocalDictionary?.(rec.contentId, rec.deletedAt);
          }
          continue;
        }
        const needsMetadata = !local || (local.deletedAt && rec.addedAt > local.deletedAt);
        if (needsMetadata) {
          await this.adapter.applyRemoteDictionary?.(rec);
        }
        // Download missing dictionary binary files from blobs/dictionaries/<contentId>/
        if ((needsMetadata || local?.unavailable) && this.adapter.writeDictionaryFile) {
          const blobDir = buildBlobDictionaryDirPath(root, rec.contentId);
          const bundleDir = local?.bundleDir || rec.id;
          const filenames: string[] = [];
          for (const val of Object.values(rec.files)) {
            if (typeof val === 'string') filenames.push(val);
            else if (Array.isArray(val)) {
              for (const item of val) {
                if (typeof item === 'string') filenames.push(item);
              }
            }
          }
          let allDownloaded = filenames.length > 0;
          for (const filename of filenames) {
            if (!isPlainSegment(filename)) continue;
            const bytes = await this.provider.readBinary(`${blobDir}/${filename}`);
            if (!bytes) {
              allDownloaded = false;
              continue;
            }
            await this.adapter.writeDictionaryFile(bundleDir, filename, bytes);
          }
          if (allDownloaded) {
            await this.adapter.markDictionaryAvailable?.(rec.contentId);
          }
        }
      }
    }

    if (strategy !== 'receive') {
      const out: DeviceDictionariesEnvelope = {
        schemaVersion: 1,
        deviceId,
        dictionaries: Array.from(byContentId.values()),
        updatedAt: Date.now(),
      };
      await writeJson(this.provider, buildDeviceDictionariesPath(root, deviceId), out);
    }
  }
}

const SETTINGS_META_STORAGE_KEY = 'fork-sync-settings-meta';

const safeRemove = async (provider: FileSyncProvider, path: string): Promise<void> => {
  try {
    await provider.deleteDir(path);
  } catch {
    // Ignore missing files or directories during cleanup.
  }
};

/**
 * Removes files in the sync folder / remote storage that belong to categories
 * the user has disabled (`false`). Device-scoped JSON files under
 * `devices/<deviceId>/` are always removed; shared `blobs/<kind>/` directories
 * are removed only when no other peer device references that category.
 */
export const pruneDisabledSyncCategories = async (
  provider: FileSyncProvider,
  deviceId: string,
  categories: DeviceSyncCategories,
  knownPeerIds?: string[],
): Promise<void> => {
  const root = provider.rootPath;
  const peerIds = knownPeerIds ?? (await listPeerDeviceIds(provider, deviceId));

  if (!categories.syncBookshelves) {
    await safeRemove(provider, buildDeviceBookshelvesPath(root, deviceId));
  }
  if (!categories.syncVocabulary) {
    await safeRemove(provider, buildDeviceVocabularyPath(root, deviceId));
  }
  if (!categories.syncSettings) {
    await safeRemove(provider, buildDeviceSettingsPath(root, deviceId));
  }
  if (!categories.syncProgress && !categories.syncNotes) {
    await safeRemove(provider, buildDeviceBooksDirPath(root, deviceId));
    await safeRemove(provider, deviceManifestPath(root, deviceId));
  }
  if (!categories.syncFonts) {
    await safeRemove(provider, buildDeviceFontsPath(root, deviceId));
    let anyPeerHasFonts = false;
    for (const peerId of peerIds) {
      if (await provider.head(buildDeviceFontsPath(root, peerId))) {
        anyPeerHasFonts = true;
        break;
      }
    }
    if (!anyPeerHasFonts) {
      await safeRemove(provider, buildBlobFontsRootPath(root));
    }
  }
  if (!categories.syncDictionaries) {
    await safeRemove(provider, buildDeviceDictionariesPath(root, deviceId));
    let anyPeerHasDicts = false;
    for (const peerId of peerIds) {
      if (await provider.head(buildDeviceDictionariesPath(root, peerId))) {
        anyPeerHasDicts = true;
        break;
      }
    }
    if (!anyPeerHasDicts) {
      await safeRemove(provider, buildBlobDictionariesRootPath(root));
    }
  }
  if (!categories.syncBooks) {
    // Strip uploadedHashes from this device's index and remove blobs/books if no peer uses them.
    try {
      const libPath = buildDeviceLibraryPath(root, deviceId);
      const parsed = parseRemoteLibraryIndex(await provider.readText(libPath));
      if (parsed && parsed.uploadedHashes && parsed.uploadedHashes.length > 0) {
        await writeJson(provider, libPath, {
          ...parsed,
          uploadedHashes: [],
          updatedAt: Date.now(),
        });
      }
    } catch {
      // Non-fatal
    }
    let anyPeerHasBooks = false;
    for (const peerId of peerIds) {
      const peerLib = parseRemoteLibraryIndex(
        await provider.readText(buildDeviceLibraryPath(root, peerId)),
      );
      if (peerLib?.uploadedHashes && peerLib.uploadedHashes.length > 0) {
        anyPeerHasBooks = true;
        break;
      }
    }
    if (!anyPeerHasBooks) {
      await safeRemove(provider, buildBlobBooksRootPath(root));
    }
  }
  if (!categories.syncCovers && peerIds.length === 0) {
    await safeRemove(provider, buildBlobCoversRootPath(root));
  }
};

/** Simple deterministic FNV-1a 32-bit hex hash for comparing sanitized settings snapshots. */
const fnv1aHash = (input: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const readSettingsMeta = (): { hash: string; updatedAt: number } | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SETTINGS_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { hash?: unknown; updatedAt?: unknown };
    if (typeof parsed.hash === 'string' && typeof parsed.updatedAt === 'number') {
      return { hash: parsed.hash, updatedAt: parsed.updatedAt };
    }
  } catch {
    // Ignore storage errors (SSR / restricted environments)
  }
  return null;
};

const saveSettingsTimestamp = (serialized: string, updatedAt: number): void => {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      SETTINGS_META_STORAGE_KEY,
      JSON.stringify({ hash: fnv1aHash(serialized), updatedAt }),
    );
  } catch {
    // Ignore storage errors
  }
};

/**
 * Returns a stable timestamp for the current sanitized settings snapshot,
 * advancing `updatedAt` ONLY when the snapshot content actually changed.
 * This ensures a fresh or unchanged device can pull newer peer settings.
 */
const getOrUpdateSettingsTimestamp = (serialized: string): number => {
  const hash = fnv1aHash(serialized);
  const existing = readSettingsMeta();
  if (existing && existing.hash === hash) {
    return existing.updatedAt;
  }
  const nextUpdatedAt = Date.now();
  saveSettingsTimestamp(serialized, nextUpdatedAt);
  return nextUpdatedAt;
};

/**
 * Production local adapter bridging {@link DeviceScopedSyncEngine} to
 * Readest's AppService, Zustand stores, and SQLite notes index.
 */
export const createAppDeviceSyncAdapter = ({
  appService,
  settings,
  envConfig,
}: {
  appService: AppService;
  settings: SystemSettings;
  envConfig: EnvConfigType;
}): DeviceScopedLocalAdapter => {
  const localStore = createAppLocalStore({ appService, settings, envConfig });

  return {
    localStore,
    onNotesUpdated: (book, notes) => {
      indexBookNotesInBackground(appService, book, notes);
    },
    onBookDeleted: (bookHash) => {
      removeBookFromNotesIndexInBackground(appService, bookHash);
    },

    loadBookshelves: async () => useSettingsStore.getState().settings.bookshelves,
    saveBookshelves: async (state) => {
      const store = useSettingsStore.getState();
      const merged = mergeBookshelfStates(store.settings.bookshelves, state);
      const next = { ...store.settings, bookshelves: merged };
      store.setSettings(next);
      await appService.saveSettings(next);
    },

    loadSanitizedSettings: async () => {
      const current = useSettingsStore.getState().settings;
      const sanitized = sanitizeSettingsForBackup(current, { includeCredentials: false });
      const serialized = JSON.stringify(sanitized);
      const updatedAt = getOrUpdateSettingsTimestamp(serialized);
      return { settings: sanitized, updatedAt };
    },
    applyRemoteSettings: async (remote) => {
      const store = useSettingsStore.getState();
      const merged = mergeRestoredSettings(store.settings, remote);
      store.setSettings(merged);
      await appService.saveSettings(merged);
      const mergedSanitized = sanitizeSettingsForBackup(merged, { includeCredentials: false });
      saveSettingsTimestamp(JSON.stringify(mergedSanitized), Date.now());
    },

    loadVocabulary: async () => {
      await useVocabularyStore.getState().load(appService);
      return Object.values(useVocabularyStore.getState().entries);
    },
    saveVocabulary: async (entries) => {
      const vocab = useVocabularyStore.getState();
      vocab.applyRemote(entries);
      await vocab.flush();
    },

    loadFonts: async () => {
      await useCustomFontStore.getState().loadCustomFonts(envConfig);
      await migrateLegacyFonts(envConfig);
      return useCustomFontStore.getState().fonts;
    },
    readFontBinary: async (font) => {
      try {
        return (await appService.readFile(font.path, 'Fonts', 'binary')) as ArrayBuffer;
      } catch {
        return null;
      }
    },
    applyRemoteFont: async (rec) => {
      const bundleDir = uniqueId();
      useCustomFontStore.getState().applyRemoteFont({
        id: bundleDir,
        name: rec.name,
        family: rec.family,
        style: rec.style,
        weight: rec.weight,
        variable: rec.variable,
        byteSize: rec.byteSize,
        contentId: rec.contentId,
        bundleDir,
        path: `${bundleDir}/${rec.filename}`,
        downloadedAt: rec.addedAt,
        unavailable: true,
      });
    },
    deleteLocalFont: async (contentId, deletedAt) => {
      useCustomFontStore.getState().softDeleteByContentId(contentId, deletedAt);
    },

    loadDictionaries: async () => {
      await useCustomDictionaryStore.getState().loadCustomDictionaries(envConfig);
      return useCustomDictionaryStore.getState().dictionaries;
    },
    readDictionaryFile: async (dict, filename) => {
      try {
        const relPath = dict.bundleDir ? `${dict.bundleDir}/${filename}` : filename;
        return (await appService.readFile(relPath, 'Dictionaries', 'binary')) as ArrayBuffer;
      } catch {
        return null;
      }
    },
    writeDictionaryFile: async (bundleDir, filename, bytes) => {
      await appService.createDir(bundleDir, 'Dictionaries', true);
      await appService.writeFile(`${bundleDir}/${filename}`, 'Dictionaries', bytes);
    },
    applyRemoteDictionary: async (rec) => {
      useCustomDictionaryStore.getState().applyRemoteDictionary({
        id: rec.id,
        name: rec.name,
        kind: rec.kind,
        lang: rec.lang,
        files: rec.files,
        contentId: rec.contentId,
        bundleDir: rec.id,
        addedAt: rec.addedAt,
        unavailable: true,
      });
    },
    markDictionaryAvailable: async (contentId) => {
      useCustomDictionaryStore.getState().markAvailableByContentId(contentId);
    },
    deleteLocalDictionary: async (contentId) => {
      const store = useCustomDictionaryStore.getState();
      const existing = store.findByContentId(contentId);
      if (existing) {
        store.softDeleteByContentId?.(contentId);
      }
    },
  };
};

/**
 * Convenience entry point for syncing a library using the device-scoped engine.
 */
export const runDeviceScopedSync = async (
  provider: FileSyncProvider,
  adapter: DeviceScopedLocalAdapter,
  localBooks: Book[],
  options: DeviceScopedSyncOptions,
): Promise<DeviceScopedSyncResult> => {
  const engine = new DeviceScopedSyncEngine(provider, adapter);
  return engine.sync(localBooks, options);
};
