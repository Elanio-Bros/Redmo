import { beforeEach, describe, it, expect } from 'vitest';
import type { Book, BookConfig, BookNote } from '@/types/book';
import type { BookshelfState, BookshelfReplicaRow } from '@/types/bookshelf';
import { createBookshelf } from '@/services/bookshelves/definitions';
import { hlcPack } from '@/libs/crdt';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import {
  FileSyncError,
  type FileEntry,
  type FileHead,
  type FileSyncProvider,
} from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import {
  clearPeerManifestCache,
  DEFAULT_DEVICE_SYNC_CATEGORIES,
  DeviceScopedSyncEngine,
  resolveSyncCategories,
  type DeviceScopedLocalAdapter,
} from '@/services/sync/file/deviceScopedSync';
import {
  buildBlobBookFilePath,
  buildBookConfigPath,
  buildDeviceBookPath,
  buildLibraryPath,
  deviceManifestPath,
} from '@/services/sync/file/layout';

/**
 * In-memory FileSyncProvider that tracks every write path so tests can assert
 * strict device-namespace isolation (`devices/<myDeviceId>/...` only).
 */
class MemoryFileSyncProvider implements FileSyncProvider {
  readonly rootPath: string;
  private textFiles = new Map<string, string>();
  private binaryFiles = new Map<string, ArrayBuffer>();
  public writeLog: string[] = [];
  public readLog: string[] = [];

  constructor(rootPath = '/') {
    this.rootPath = rootPath;
  }

  private norm(p: string): string {
    const cleaned = p.replace(/\/+/g, '/').replace(/\/$/, '');
    return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  }

  async readText(path: string): Promise<string | null> {
    const key = this.norm(path);
    this.readLog.push(key);
    return this.textFiles.get(key) ?? null;
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    return this.binaryFiles.get(this.norm(path)) ?? null;
  }

  async head(path: string): Promise<FileHead | null> {
    const key = this.norm(path);
    const bin = this.binaryFiles.get(key);
    if (bin) return { size: bin.byteLength };
    const txt = this.textFiles.get(key);
    if (txt !== undefined) return { size: new TextEncoder().encode(txt).byteLength };
    return null;
  }

  async list(path: string): Promise<FileEntry[]> {
    const prefix = this.norm(path);
    const prefixWithSlash = prefix === '/' ? '/' : `${prefix}/`;
    const children = new Map<string, FileEntry>();

    const visit = (fullPath: string, size?: number) => {
      if (!fullPath.startsWith(prefixWithSlash)) return;
      const rest = fullPath.slice(prefixWithSlash.length);
      if (!rest) return;
      const slashIdx = rest.indexOf('/');
      if (slashIdx >= 0) {
        const name = rest.slice(0, slashIdx);
        if (!children.has(name)) {
          children.set(name, {
            name,
            path: `${prefix === '/' ? '' : prefix}/${name}`,
            isDirectory: true,
          });
        }
      } else {
        children.set(rest, {
          name: rest,
          path: fullPath,
          isDirectory: false,
          size,
        });
      }
    };

    for (const [k, v] of this.textFiles) visit(k, new TextEncoder().encode(v).byteLength);
    for (const [k, v] of this.binaryFiles) visit(k, v.byteLength);

    if (children.size === 0) {
      throw new FileSyncError(`Not found: ${path}`, 'NOT_FOUND', 404);
    }
    return Array.from(children.values());
  }

  async writeText(path: string, body: string): Promise<void> {
    const key = this.norm(path);
    this.textFiles.set(key, body);
    this.writeLog.push(key);
  }

  async writeBinary(path: string, body: ArrayBuffer): Promise<void> {
    const key = this.norm(path);
    this.binaryFiles.set(key, body.slice(0));
    this.writeLog.push(key);
  }

  async ensureDir(_paths: string[]): Promise<void> {
    // Directories are virtual in the in-memory store.
  }

  async deleteDir(path: string): Promise<void> {
    const norm = this.norm(path);
    const prefix = `${norm}/`;
    for (const k of Array.from(this.textFiles.keys())) {
      if (k === norm || k.startsWith(prefix)) this.textFiles.delete(k);
    }
    for (const k of Array.from(this.binaryFiles.keys())) {
      if (k === norm || k.startsWith(prefix)) this.binaryFiles.delete(k);
    }
  }

  clearWriteLog() {
    this.writeLog = [];
  }

  clearReadLog() {
    this.readLog = [];
  }
}

interface FakeDeviceState {
  books: Book[];
  configs: Map<string, BookConfig>;
  bookFiles: Map<string, ArrayBuffer>;
  covers: Map<string, ArrayBuffer>;
  bookshelves?: BookshelfState;
  vocabulary: VocabularyEntry[];
  settingsSnapshot?: { settings: Record<string, unknown>; updatedAt: number };
  appliedSettings: Record<string, unknown>[];
  notesIndexedCalls: Array<{ hash: string; count: number }>;
  deletedNotesIndexHashes: string[];
  uploadedHashesMarked: string[];
}

function createFakeDevice(initial?: Partial<FakeDeviceState>) {
  const state: FakeDeviceState = {
    books: initial?.books ? [...initial.books] : [],
    configs: initial?.configs ?? new Map(),
    bookFiles: initial?.bookFiles ?? new Map(),
    covers: initial?.covers ?? new Map(),
    bookshelves: initial?.bookshelves,
    vocabulary: initial?.vocabulary ? [...initial.vocabulary] : [],
    settingsSnapshot: initial?.settingsSnapshot,
    appliedSettings: [],
    notesIndexedCalls: [],
    deletedNotesIndexHashes: [],
    uploadedHashesMarked: [],
  };

  const localStore: LocalStore = {
    loadConfig: async (book) => state.configs.get(book.hash) ?? null,
    saveBookConfig: async (book, config) => {
      state.configs.set(book.hash, config);
    },
    loadBookFile: async (book) => {
      const bytes = state.bookFiles.get(book.hash);
      return bytes ? { bytes, size: bytes.byteLength } : null;
    },
    resolveLocalBookPath: async () => null,
    saveBookFile: async (book, bytes) => {
      state.bookFiles.set(book.hash, bytes);
    },
    prepareLocalBookPath: async (book) => `/tmp/${book.hash}.epub`,
    hasBookCover: async (book) => state.covers.has(book.hash),
    loadBookCover: async (book) => {
      const bytes = state.covers.get(book.hash);
      return bytes ? { bytes, size: bytes.byteLength } : null;
    },
    saveBookCover: async (book, bytes) => {
      state.covers.set(book.hash, bytes);
    },
    addBookToLibrary: async (book) => {
      const idx = state.books.findIndex((b) => b.hash === book.hash);
      if (idx >= 0) state.books[idx] = { ...book };
      else state.books.push({ ...book });
    },
    updateBookMetadata: async (book) => {
      const idx = state.books.findIndex((b) => b.hash === book.hash);
      if (idx >= 0) state.books[idx] = { ...book };
    },
    markBooksUploaded: async (hashes) => {
      state.uploadedHashesMarked.push(...hashes);
    },
    deleteBookLocally: async (book) => {
      const idx = state.books.findIndex((b) => b.hash === book.hash);
      if (idx >= 0) state.books[idx] = { ...book };
    },
  };

  const adapter: DeviceScopedLocalAdapter = {
    localStore,
    onNotesUpdated: (book, notes) => {
      state.notesIndexedCalls.push({ hash: book.hash, count: notes.length });
    },
    onBookDeleted: (hash) => {
      state.deletedNotesIndexHashes.push(hash);
    },
    loadBookshelves: async () => state.bookshelves,
    saveBookshelves: async (s) => {
      state.bookshelves = s;
    },
    loadVocabulary: async () => state.vocabulary,
    saveVocabulary: async (entries) => {
      state.vocabulary = entries;
    },
    loadSanitizedSettings: async () =>
      state.settingsSnapshot
        ? {
            settings: state.settingsSnapshot.settings as Record<string, never>,
            updatedAt: state.settingsSnapshot.updatedAt,
          }
        : null,
    applyRemoteSettings: async (remote) => {
      state.appliedSettings.push(remote as Record<string, unknown>);
    },
  };

  return { state, adapter };
}

const makeBook = (overrides: Partial<Book> & { hash: string; title: string }): Book => ({
  format: 'EPUB',
  author: 'Author',
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
});

const makeNote = (overrides: Partial<BookNote> & { id: string }): BookNote => ({
  type: 'annotation',
  cfi: 'epubcfi(/6/2!/4/2)',
  text: 'Highlighted passage',
  note: '',
  color: 'yellow',
  style: 'highlight',
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
});

const SHELF_A_ID = '11111111-1111-4111-8111-111111111111';
const SHELF_B_ID = '22222222-2222-4222-8222-222222222222';
const SHELF_1_ID = '33333333-3333-4333-8333-333333333333';
const PEER_SHELF_ID = '44444444-4444-4444-8444-444444444444';

const makeShelfRow = (
  id: string,
  name: string,
  physicalMs: number,
  deviceId: string,
  deletedMs: number | null = null,
): BookshelfReplicaRow => {
  const stamped = hlcPack(physicalMs, 0, deviceId);
  const deleted = deletedMs !== null ? hlcPack(deletedMs, 0, deviceId) : null;
  return {
    replica_id: id,
    kind: 'bookshelf',
    user_id: '',
    schema_version: 1,
    manifest_jsonb: null,
    reincarnation: null,
    fields_jsonb: {
      definition: {
        v: createBookshelf(name, id),
        t: stamped,
        s: deviceId,
      },
      position: { v: 1024, t: stamped, s: deviceId },
    },
    updated_at_ts: stamped,
    deleted_at_ts: deleted,
  };
};

const makeVocab = (id: string, word: string, modifiedAt: number): VocabularyEntry => ({
  id,
  lang: 'en',
  key: word.toLowerCase(),
  word,
  state: 'learning',
  occurrences: [],
  createdAt: 1000,
  modifiedAt,
  deletedAt: null,
});

describe('DeviceScopedSyncEngine', () => {
  beforeEach(() => {
    clearPeerManifestCache();
  });

  it('merges 2 devices offline edits cleanly with ZERO writes to peer device namespaces', async () => {
    const provider = new MemoryFileSyncProvider('/sync');

    const book1 = makeBook({ hash: 'book-1', title: 'Dune', updatedAt: 2000 });
    const book2 = makeBook({ hash: 'book-2', title: 'Foundation', updatedAt: 2500 });

    const devA = createFakeDevice({
      books: [book1],
      configs: new Map([
        [
          'book-1',
          {
            location: 'cfi-40',
            progress: [40, 100],
            updatedAt: 2000,
            booknotes: [makeNote({ id: 'note-a', text: 'Note from A', updatedAt: 2000 })],
          },
        ],
      ]),
      bookshelves: {
        rows: {
          [SHELF_A_ID]: makeShelfRow(SHELF_A_ID, 'Sci-Fi', 2000, 'device-a'),
        },
      },
      vocabulary: [makeVocab('en:arrakis', 'Arrakis', 2000)],
    });

    const devB = createFakeDevice({
      books: [{ ...book1, updatedAt: 3000 }, book2],
      configs: new Map([
        [
          'book-1',
          {
            location: 'cfi-65',
            progress: [65, 100],
            updatedAt: 3000,
            booknotes: [makeNote({ id: 'note-b', text: 'Note from B', updatedAt: 3000 })],
          },
        ],
      ]),
      bookshelves: {
        rows: {
          [SHELF_B_ID]: makeShelfRow(SHELF_B_ID, 'Favorites', 3000, 'device-b'),
        },
      },
      vocabulary: [makeVocab('en:psychohistory', 'Psychohistory', 3000)],
    });

    const engineA = new DeviceScopedSyncEngine(provider, devA.adapter);
    const engineB = new DeviceScopedSyncEngine(provider, devB.adapter);

    // 1. Device A syncs first
    provider.clearWriteLog();
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.writeLog.every((p) => !p.includes('/devices/device-b/'))).toBe(true);
    expect(provider.writeLog.some((p) => p.startsWith('/sync/Readest/devices/device-a/'))).toBe(true);

    // 2. Device B syncs — reads Device A, writes ONLY to devices/device-b/
    provider.clearWriteLog();
    const resB = await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(resB.peerDevicesFound).toBe(1);
    expect(provider.writeLog.every((p) => !p.includes('/devices/device-a/'))).toBe(true);
    expect(provider.writeLog.some((p) => p.startsWith('/sync/Readest/devices/device-b/'))).toBe(true);

    // Device B should now have both notes, both shelves, both vocab words, and progress 65
    const bNotes = devB.state.configs.get('book-1')?.booknotes ?? [];
    expect(bNotes.map((n) => n.id).sort()).toEqual(['note-a', 'note-b']);
    expect(devB.state.configs.get('book-1')?.location).toBe('cfi-65');
    expect(Object.keys(devB.state.bookshelves?.rows ?? {}).sort()).toEqual([SHELF_A_ID, SHELF_B_ID]);
    expect(devB.state.vocabulary.map((v) => v.id).sort()).toEqual([
      'en:arrakis',
      'en:psychohistory',
    ]);
    // Notes index callback was invoked when Device B's merged notes changed!
    expect(devB.state.notesIndexedCalls).toContainEqual({ hash: 'book-1', count: 2 });

    // 3. Device A syncs again — converges with Device B's edits
    provider.clearWriteLog();
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.writeLog.every((p) => !p.includes('/devices/device-b/'))).toBe(true);
    expect(devA.state.books.map((b) => b.hash).sort()).toEqual(['book-1', 'book-2']);
    expect(devA.state.configs.get('book-1')?.location).toBe('cfi-65');
    expect(devA.state.configs.get('book-1')?.booknotes?.map((n) => n.id).sort()).toEqual([
      'note-a',
      'note-b',
    ]);
    expect(Object.keys(devA.state.bookshelves?.rows ?? {}).sort()).toEqual([SHELF_A_ID, SHELF_B_ID]);
    expect(devA.state.vocabulary.map((v) => v.id).sort()).toEqual([
      'en:arrakis',
      'en:psychohistory',
    ]);
  });

  it('propagates deletedAt tombstones for books, notes, and bookshelves', async () => {
    const provider = new MemoryFileSyncProvider('/');

    const liveBook1 = makeBook({ hash: 'b1', title: 'Book One', updatedAt: 1000 });
    const liveBook2 = makeBook({ hash: 'b2', title: 'Book Two', updatedAt: 1000 });

    // Device A deleted book b1 and deleted shelf-1
    const devA = createFakeDevice({
      books: [
        { ...liveBook1, deletedAt: 5000, updatedAt: 5000 },
        liveBook2,
      ],
      configs: new Map([
        [
          'b2',
          {
            updatedAt: 5000,
            booknotes: [makeNote({ id: 'n1', text: 'To delete', updatedAt: 5000, deletedAt: 5000 })],
          },
        ],
      ]),
      bookshelves: {
        rows: {
          [SHELF_1_ID]: makeShelfRow(SHELF_1_ID, 'Old Shelf', 5000, 'device-a', 5000),
        },
      },
    });

    // Device B still has b1 live, note n1 live, and shelf-1 live
    const devB = createFakeDevice({
      books: [liveBook1, liveBook2],
      configs: new Map([
        [
          'b2',
          {
            updatedAt: 1000,
            booknotes: [makeNote({ id: 'n1', text: 'To delete', updatedAt: 1000 })],
          },
        ],
      ]),
      bookshelves: {
        rows: {
          [SHELF_1_ID]: makeShelfRow(SHELF_1_ID, 'Old Shelf', 1000, 'device-b', null),
        },
      },
    });

    const engineA = new DeviceScopedSyncEngine(provider, devA.adapter);
    const engineB = new DeviceScopedSyncEngine(provider, devB.adapter);

    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    const resB = await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });

    // Book tombstone propagated + notes index notified of deletion
    expect(resB.booksDeleted).toBe(1);
    expect(devB.state.books.find((b) => b.hash === 'b1')?.deletedAt).toBe(5000);
    expect(devB.state.deletedNotesIndexHashes).toContain('b1');

    // Note tombstone propagated
    const n1 = devB.state.configs.get('b2')?.booknotes?.find((n) => n.id === 'n1');
    expect(n1?.deletedAt).toBe(5000);

    // Bookshelf tombstone propagated
    expect(devB.state.bookshelves?.rows[SHELF_1_ID]?.deleted_at_ts).toBe(
      hlcPack(5000, 0, 'device-a'),
    );
  });

  it('respects granular category toggles (syncBooks, syncNotes, syncProgress, syncBookshelves, syncSettings)', async () => {
    const provider = new MemoryFileSyncProvider('/');

    const book = makeBook({ hash: 'h1', title: 'Test Book', updatedAt: 2000 });
    const binary = new Uint8Array([1, 2, 3, 4]).buffer;

    const devA = createFakeDevice({
      books: [book],
      bookFiles: new Map([['h1', binary]]),
      configs: new Map([
        [
          'h1',
          {
            location: 'cfi-peer',
            progress: [80, 100],
            updatedAt: 5000,
            booknotes: [makeNote({ id: 'peer-note', text: 'From peer', updatedAt: 5000 })],
          },
        ],
      ]),
      bookshelves: {
        rows: {
          [PEER_SHELF_ID]: makeShelfRow(PEER_SHELF_ID, 'Peer Shelf', 5000, 'device-a'),
        },
      },
      settingsSnapshot: { settings: { globalViewSettings: { fontSize: 20 } }, updatedAt: 5000 },
    });

    const devB = createFakeDevice({
      books: [{ ...book, updatedAt: 1000 }],
      bookFiles: new Map([['h1', binary]]),
      configs: new Map([
        [
          'h1',
          {
            location: 'cfi-local',
            progress: [10, 100],
            updatedAt: 1000,
            booknotes: [makeNote({ id: 'local-note', text: 'Local only', updatedAt: 1000 })],
          },
        ],
      ]),
      bookshelves: { rows: {} },
      settingsSnapshot: { settings: { globalViewSettings: { fontSize: 16 } }, updatedAt: 1000 },
    });

    // Device A pushes everything with syncBooks: false
    const engineA = new DeviceScopedSyncEngine(provider, devA.adapter);
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      categories: resolveSyncCategories({
        syncBooks: false,
        syncNotes: true,
        syncProgress: true,
        syncBookshelves: true,
        syncSettings: true,
      }),
    });

    // No book binary uploaded when syncBooks is false
    expect(await provider.head(buildBlobBookFilePath('/', book))).toBeNull();

    // Device B syncs with syncProgress: true, syncNotes: false, syncBookshelves: true, syncBooks: true, syncSettings: true
    const engineB = new DeviceScopedSyncEngine(provider, devB.adapter);
    await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      categories: resolveSyncCategories({
        syncBooks: true,
        syncProgress: true,
        syncNotes: false,
        syncBookshelves: true,
        syncSettings: true,
      }),
    });

    // Progress merged, but local notes were NOT overwritten by peer notes
    expect(devB.state.configs.get('h1')?.location).toBe('cfi-peer');
    expect(devB.state.configs.get('h1')?.booknotes?.map((n) => n.id)).toEqual(['local-note']);

    // Bookshelves & settings merged
    expect(Object.keys(devB.state.bookshelves?.rows ?? {})).toContain(PEER_SHELF_ID);
    expect(devB.state.appliedSettings.length).toBe(1);

    // Book binary WAS uploaded when syncBooks is true
    expect(await provider.head(buildBlobBookFilePath('/', book))).not.toBeNull();
    expect(devB.state.uploadedHashesMarked).toContain('h1');
  });

  it('reads legacy library.json and books/<hash>/config.json as read-only migration fallback', async () => {
    const provider = new MemoryFileSyncProvider('/');

    const legacyBook = makeBook({ hash: 'legacy-1', title: 'Legacy Book', updatedAt: 4000 });
    await provider.writeText(
      buildLibraryPath('/'),
      JSON.stringify({
        schemaVersion: 1,
        books: [legacyBook],
        updatedAt: 4000,
      }),
    );
    await provider.writeText(
      buildBookConfigPath('/', 'legacy-1'),
      JSON.stringify({
        schemaVersion: 1,
        bookHash: 'legacy-1',
        config: { location: 'legacy-cfi', progress: [55, 100], updatedAt: 4000 },
        booknotes: [makeNote({ id: 'legacy-note', text: 'From legacy WebDAV', updatedAt: 4000 })],
        writerDeviceId: 'old-client',
        writerVersion: 'readest-webdav-1',
        updatedAt: 4000,
      }),
    );
    provider.clearWriteLog();

    const devA = createFakeDevice({ books: [] });
    const engineA = new DeviceScopedSyncEngine(provider, devA.adapter);
    const res = await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });

    expect(res.booksAdded).toBe(1);
    expect(devA.state.books.map((b) => b.hash)).toEqual(['legacy-1']);
    expect(devA.state.configs.get('legacy-1')?.location).toBe('legacy-cfi');
    expect(devA.state.configs.get('legacy-1')?.booknotes?.map((n) => n.id)).toEqual([
      'legacy-note',
    ]);

    // Legacy root library.json was NEVER overwritten
    expect(provider.writeLog).not.toContain(buildLibraryPath('/'));
    expect(provider.writeLog).toContain('/Readest/devices/device-a/library.json');
  });

  it('skips redundant peer books/<hash>.json reads on incremental sync when manifest.json is unchanged', async () => {
    const provider = new MemoryFileSyncProvider('/sync');

    const book1 = makeBook({ hash: 'inc-1', title: 'Book One', updatedAt: 2000 });
    const book2 = makeBook({ hash: 'inc-2', title: 'Book Two', updatedAt: 2000 });

    const devA = createFakeDevice({
      books: [book1, book2],
      configs: new Map([
        ['inc-1', { location: 'cfi-a1', progress: [10, 100], updatedAt: 2000, booknotes: [] }],
        ['inc-2', { location: 'cfi-a2', progress: [20, 100], updatedAt: 2500, booknotes: [] }],
      ]),
    });

    const devB = createFakeDevice({
      books: [book1, book2],
      configs: new Map([
        ['inc-1', { location: 'cfi-b1', progress: [5, 100], updatedAt: 1000, booknotes: [] }],
        ['inc-2', { location: 'cfi-b2', progress: [5, 100], updatedAt: 1000, booknotes: [] }],
      ]),
    });

    const engineA = new DeviceScopedSyncEngine(provider, devA.adapter);
    const engineB = new DeviceScopedSyncEngine(provider, devB.adapter);

    // 1. Device A pushes both books + writes its manifest.json
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      backendId: 'webdav',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.writeLog).toContain(deviceManifestPath('/sync', 'device-a'));

    // 2. Device B performs first sync — reads Device A's manifest AND both book files
    provider.clearReadLog();
    await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      backendId: 'webdav',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.readLog).toContain(deviceManifestPath('/sync', 'device-a'));
    expect(provider.readLog).toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-1'));
    expect(provider.readLog).toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-2'));
    expect(devB.state.configs.get('inc-1')?.location).toBe('cfi-a1');
    expect(devB.state.configs.get('inc-2')?.location).toBe('cfi-a2');

    // 3. Second incremental sync on Device B with NO peer changes — MUST skip both peer book files!
    provider.clearReadLog();
    await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      backendId: 'webdav',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.readLog).toContain(deviceManifestPath('/sync', 'device-a'));
    expect(provider.readLog).not.toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-1'));
    expect(provider.readLog).not.toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-2'));

    // 4. Device A updates ONLY inc-1 and syncs -> Device B's next incremental sync reads ONLY inc-1
    devA.state.configs.set('inc-1', {
      location: 'cfi-a1-v2',
      progress: [50, 100],
      updatedAt: 4000,
      booknotes: [],
    });
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      backendId: 'webdav',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });

    provider.clearReadLog();
    await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      backendId: 'webdav',
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.readLog).toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-1'));
    expect(provider.readLog).not.toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-2'));
    expect(devB.state.configs.get('inc-1')?.location).toBe('cfi-a1-v2');

    // 5. fullSync: true bypasses manifest short-circuiting and reads every peer book file
    provider.clearReadLog();
    await engineB.sync(devB.state.books, {
      deviceId: 'device-b',
      backendId: 'webdav',
      fullSync: true,
      categories: DEFAULT_DEVICE_SYNC_CATEGORIES,
    });
    expect(provider.readLog).toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-1'));
    expect(provider.readLog).toContain(buildDeviceBookPath('/sync', 'device-a', 'inc-2'));
  });

  it('prunes disabled category files and unreferenced blobs from the sync folder', async () => {
    const provider = new MemoryFileSyncProvider('/sync');
    const book1 = makeBook({ hash: 'prune-1', title: 'Prune Book', updatedAt: 2000 });
    const devA = createFakeDevice({
      books: [book1],
      configs: new Map([
        [
          'prune-1',
          {
            location: 'cfi-10',
            progress: [10, 100],
            updatedAt: 2000,
            booknotes: [makeNote({ id: 'n1', text: 'Note', updatedAt: 2000 })],
          },
        ],
      ]),
      bookshelves: {
        rows: {
          [SHELF_A_ID]: makeShelfRow(SHELF_A_ID, 'Shelf', 2000, 'device-a'),
        },
      },
      vocabulary: [makeVocab('en:prune', 'Prune', 2000)],
      bookFiles: new Map([['prune-1', new TextEncoder().encode('epub-bytes').buffer]]),
    });

    const engineA = new DeviceScopedSyncEngine(provider, devA.adapter);

    // First sync with everything enabled
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      backendId: 'local',
      categories: {
        ...DEFAULT_DEVICE_SYNC_CATEGORIES,
        syncBooks: true,
        syncBookshelves: true,
        syncVocabulary: true,
        syncProgress: true,
        syncNotes: true,
      },
    });
    expect(await provider.head('/sync/Readest/devices/device-a/bookshelves.json')).not.toBeNull();
    expect(await provider.head('/sync/Readest/devices/device-a/vocabulary.json')).not.toBeNull();
    expect(await provider.head('/sync/Readest/devices/device-a/books/prune-1.json')).not.toBeNull();
    expect((await provider.list('/sync/Readest/blobs/books')).length).toBeGreaterThan(0);

    // Disable books, bookshelves, vocabulary, progress, and notes -> sync should prune them
    await engineA.sync(devA.state.books, {
      deviceId: 'device-a',
      backendId: 'local',
      categories: {
        ...DEFAULT_DEVICE_SYNC_CATEGORIES,
        syncBooks: false,
        syncBookshelves: false,
        syncVocabulary: false,
        syncProgress: false,
        syncNotes: false,
      },
    });
    expect(await provider.head('/sync/Readest/devices/device-a/bookshelves.json')).toBeNull();
    expect(await provider.head('/sync/Readest/devices/device-a/vocabulary.json')).toBeNull();
    expect(await provider.head('/sync/Readest/devices/device-a/books/prune-1.json')).toBeNull();
    await expect(provider.list('/sync/Readest/blobs/books')).rejects.toThrow();
  });
});
