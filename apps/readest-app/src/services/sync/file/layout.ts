import { Book } from '@/types/book';
import { EXTS } from '@/libs/document';
import { makeSafeFilename } from '@/utils/misc';

/**
 * Layout convention for the "Readest" subtree under the user's configured
 * rootPath, shared by every file-based sync provider (WebDAV today; Google
 * Drive / Dropbox / FTP / SFTP in future). The whole sync feature is scoped
 * to this subtree so we never touch unrelated files in the user's storage.
 *
 * Tree:
 *   <rootPath>/
 *     Readest/
 *       library.json                                 ← shared index
 *       books/
 *         <hash>/
 *           <safe-title>.<ext>                       ← the book file
 *           cover.png                                ← optional
 *           config.json                              ← progress + booknotes
 *       fonts.json                                   ← custom font index
 *       fonts/
 *         <contentId>/<font file name>               ← one custom font
 *
 * Why hash directories: avoids title collisions and makes title edits a
 * pure metadata operation (no remote rename). The friendly file name
 * inside the directory keeps the remote browse experience readable.
 *
 * These builders are pure functions of `rootPath` — no transport knowledge.
 * The directory/file names below are a FROZEN wire layout: changing them
 * would orphan every existing remote tree, so they must stay byte-stable.
 */

export const SYNC_BASE_DIR = 'Readest';
export const SYNC_BOOKS_DIR = 'books';
export const SYNC_LIBRARY_FILE = 'library.json';
export const SYNC_BOOK_CONFIG_FILE = 'config.json';
export const SYNC_BOOK_COVER_FILE = 'cover.png';
// TTS section packs (<section>-<keysfp>.mp3 + .json sidecars) live in a
// per-book subdirectory. Additive to the frozen layout above: older clients
// simply never look inside it.
export const SYNC_BOOK_TTS_DIR = 'tts';
// X-Ray batches (#8139), additive the same way.
export const SYNC_BOOK_XRAY_DIR = 'xray';
// Translation batches (#8440), additive the same way.
export const SYNC_BOOK_TRANSLATIONS_DIR = 'translations';
// Who speaks in the book, for Read Aloud, additive the same way.
export const SYNC_BOOK_SPEAKERS_DIR = 'speakers';
// A feed's article batches (#9348), additive the same way.
export const SYNC_BOOK_ARTICLES_DIR = 'articles';
// Custom fonts (#7793): `fonts.json` lists them, each file sits in
// `fonts/<contentId>/`. Also additive: older clients never read either.
export const SYNC_FONTS_FILE = 'fonts.json';
export const SYNC_FONTS_DIR = 'fonts';

// Device-scoped conflict-free layout (Phase 4):
//   <rootPath>/Readest/
//     devices/<deviceId>/
//       library.json
//       books/<hash>.json
//       bookshelves.json
//       settings.json
//       vocabulary.json
//       fonts.json
//       dictionaries.json
//     blobs/
//       books/<hash>/<filename>
//       covers/<hash>.png
//       fonts/<contentId>/<filename>
//       dictionaries/<contentId>/<filename>
export const SYNC_DEVICES_DIR = 'devices';
export const SYNC_BLOBS_DIR = 'blobs';
export const SYNC_COVERS_DIR = 'covers';
export const SYNC_MANIFEST_FILE = 'manifest.json';
export const SYNC_BOOKSHELVES_FILE = 'bookshelves.json';
export const SYNC_SETTINGS_FILE = 'settings.json';
export const SYNC_VOCABULARY_FILE = 'vocabulary.json';
export const SYNC_DICTIONARIES_FILE = 'dictionaries.json';
export const SYNC_DICTIONARIES_DIR = 'dictionaries';

/**
 * Normalise the user-entered rootPath so the rest of the code can rely on
 * a leading slash and no trailing slash (root = "/").
 */
export const normalizeRoot = (rootPath: string | undefined): string => {
  if (!rootPath) return '/';
  let p = rootPath.trim();
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p;
};

/** Join normalised path segments with single slashes, leading-slash kept. */
const join = (...parts: string[]): string => {
  const cleaned = parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter((p) => p.length > 0);
  return `/${cleaned.join('/')}`;
};

/** Absolute path of the Readest base directory (where library.json lives). */
export const buildBasePath = (rootPath: string): string =>
  join(normalizeRoot(rootPath), SYNC_BASE_DIR);

/** Absolute path of the per-book directory keyed by hash. */
export const buildBookDirPath = (rootPath: string, bookHash: string): string =>
  join(buildBasePath(rootPath), SYNC_BOOKS_DIR, bookHash);

/** Absolute path of one kind of a book's synced data (e.g. `tts`). */
export const buildBookKindDirPath = (rootPath: string, bookHash: string, kind: string): string =>
  join(buildBookDirPath(rootPath, bookHash), kind);

/** Absolute path of the per-book TTS pack directory. */
export const buildBookTTSDirPath = (rootPath: string, bookHash: string): string =>
  buildBookKindDirPath(rootPath, bookHash, SYNC_BOOK_TTS_DIR);

/** Absolute path of one TTS pack file (or sidecar) inside the tts dir. */
export const buildBookTTSFilePath = (rootPath: string, bookHash: string, name: string): string =>
  join(buildBookTTSDirPath(rootPath, bookHash), name);

/** Absolute path of a book's config.json (progress + booknotes). */
export const buildBookConfigPath = (rootPath: string, bookHash: string): string =>
  join(buildBookDirPath(rootPath, bookHash), SYNC_BOOK_CONFIG_FILE);

/** Absolute path of the shared library.json index. */
export const buildLibraryPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_LIBRARY_FILE);

/** Absolute path of the fonts.json index. */
export const buildFontsIndexPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_FONTS_FILE);

/** Absolute path of one font's directory, keyed by its contentId. */
export const buildFontDirPath = (rootPath: string, contentId: string): string =>
  join(buildBasePath(rootPath), SYNC_FONTS_DIR, contentId);

/**
 * Friendly book file name "<sanitized title>.<ext>" used inside the
 * per-hash directory. Collisions across books are impossible because
 * each book lives in its own hash dir; collisions inside a single
 * hash dir are also impossible because there's only ever one book file.
 *
 * Re-uses readest's existing `makeSafeFilename` so naming rules are
 * consistent with the local on-disk layout (which is `<hash>/<title>.<ext>`).
 */
export const buildBookFileName = (book: Book): string => {
  const ext = EXTS[book.format] || 'bin';
  const baseName = book.sourceTitle || book.title || book.hash;
  return `${makeSafeFilename(baseName)}.${ext}`;
};

/** Absolute path of the book file, including the friendly file name. */
export const buildBookFilePath = (rootPath: string, book: Book): string =>
  join(buildBookDirPath(rootPath, book.hash), buildBookFileName(book));

/** Absolute path of the book cover image (legacy path). */
export const buildBookCoverPath = (rootPath: string, bookHash: string): string =>
  join(buildBookDirPath(rootPath, bookHash), SYNC_BOOK_COVER_FILE);

// ── Device-scoped layout builders ────────────────────────────────────────────

/** Absolute path of the `devices/` root directory under `<rootPath>/Readest`. */
export const buildDevicesDirPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_DEVICES_DIR);

/** Absolute path of one device's namespace (`devices/<deviceId>`). */
export const buildDeviceDirPath = (rootPath: string, deviceId: string): string =>
  join(buildDevicesDirPath(rootPath), deviceId);

/** Absolute path of a device's library index (`devices/<deviceId>/library.json`). */
export const buildDeviceLibraryPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_LIBRARY_FILE);

/** Absolute path of a device's incremental sync manifest (`devices/<deviceId>/manifest.json`). */
export const deviceManifestPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_MANIFEST_FILE);

/** Alias of {@link deviceManifestPath} matching the `buildDevice*Path` naming convention. */
export const buildDeviceManifestPath = deviceManifestPath;

/** Absolute path of a device's per-book state directory (`devices/<deviceId>/books`). */
export const buildDeviceBooksDirPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_BOOKS_DIR);

/** Absolute path of a device's per-book progress + notes (`devices/<deviceId>/books/<hash>.json`). */
export const buildDeviceBookPath = (rootPath: string, deviceId: string, bookHash: string): string =>
  join(buildDeviceBooksDirPath(rootPath, deviceId), `${bookHash}.json`);

/** Absolute path of a device's bookshelves snapshot (`devices/<deviceId>/bookshelves.json`). */
export const buildDeviceBookshelvesPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_BOOKSHELVES_FILE);

/** Absolute path of a device's sanitized settings (`devices/<deviceId>/settings.json`). */
export const buildDeviceSettingsPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_SETTINGS_FILE);

/** Absolute path of a device's vocabulary entries (`devices/<deviceId>/vocabulary.json`). */
export const buildDeviceVocabularyPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_VOCABULARY_FILE);

/** Absolute path of a device's custom fonts manifest (`devices/<deviceId>/fonts.json`). */
export const buildDeviceFontsPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_FONTS_FILE);

/** Absolute path of a device's local dictionaries manifest (`devices/<deviceId>/dictionaries.json`). */
export const buildDeviceDictionariesPath = (rootPath: string, deviceId: string): string =>
  join(buildDeviceDirPath(rootPath, deviceId), SYNC_DICTIONARIES_FILE);

// ── Immutable content-addressed blobs ────────────────────────────────────────

/** Absolute path of the immutable book blobs root (`blobs/books`). */
export const buildBlobBooksRootPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_BLOBS_DIR, SYNC_BOOKS_DIR);

/** Absolute path of the immutable book blob directory (`blobs/books/<hash>`). */
export const buildBlobBookDirPath = (rootPath: string, bookHash: string): string =>
  join(buildBlobBooksRootPath(rootPath), bookHash);

/** Absolute path of the immutable book binary (`blobs/books/<hash>/<filename>`). */
export const buildBlobBookFilePath = (rootPath: string, book: Book): string =>
  join(buildBlobBookDirPath(rootPath, book.hash), buildBookFileName(book));

/** Absolute path of the immutable book covers root (`blobs/covers`). */
export const buildBlobCoversRootPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_BLOBS_DIR, SYNC_COVERS_DIR);

/** Absolute path of the immutable book cover (`blobs/covers/<hash>.png`). */
export const buildBlobCoverPath = (rootPath: string, bookHash: string): string =>
  join(buildBlobCoversRootPath(rootPath), `${bookHash}.png`);

/** Absolute path of the immutable font blobs root (`blobs/fonts`). */
export const buildBlobFontsRootPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_BLOBS_DIR, SYNC_FONTS_DIR);

/** Absolute path of an immutable font blob dir (`blobs/fonts/<contentId>`). */
export const buildBlobFontDirPath = (rootPath: string, contentId: string): string =>
  join(buildBlobFontsRootPath(rootPath), contentId);

/** Absolute path of the immutable dictionary blobs root (`blobs/dictionaries`). */
export const buildBlobDictionariesRootPath = (rootPath: string): string =>
  join(buildBasePath(rootPath), SYNC_BLOBS_DIR, SYNC_DICTIONARIES_DIR);

/** Absolute path of an immutable dictionary blob dir (`blobs/dictionaries/<contentId>`). */
export const buildBlobDictionaryDirPath = (rootPath: string, contentId: string): string =>
  join(buildBlobDictionariesRootPath(rootPath), contentId);

/**
 * Walk the parents of an absolute path, top-down, so callers can
 * MKCOL each segment idempotently before writing a file. Excludes the
 * leaf itself.
 *
 * Example: ancestorsOf('/a/b/c/file.json') -> ['/a', '/a/b', '/a/b/c']
 */
export const ancestorsOf = (absolutePath: string): string[] => {
  const segments = absolutePath.split('/').filter(Boolean);
  if (segments.length <= 1) return [];
  const out: string[] = [];
  let acc = '';
  for (let i = 0; i < segments.length - 1; i += 1) {
    acc += `/${segments[i]}`;
    out.push(acc);
  }
  return out;
};
