import { invoke } from '@tauri-apps/api/core';

export type ComicContainerKind = 'zip' | 'rar4' | 'rar5' | '7z' | 'tar' | 'unknown';

export type ComicArchiveErrorCode =
  | 'ENCRYPTED'
  | 'CORRUPTED'
  | 'NO_IMAGES'
  | 'UNSUPPORTED_WEB'
  | 'UNSUPPORTED_METHOD'
  | 'IO_ERROR';

const DEFAULT_ERROR_MESSAGES: Record<ComicArchiveErrorCode, string> = {
  ENCRYPTED: 'This comic archive is password-protected or encrypted and cannot be opened.',
  CORRUPTED: 'This comic archive appears to be corrupted or truncated.',
  NO_IMAGES: 'This comic archive contains no supported image pages.',
  UNSUPPORTED_WEB:
    'RAR and 7z comic archives (CBR/CB7) require the desktop or mobile app. CBZ and CBT archives are supported on the web.',
  UNSUPPORTED_METHOD: 'This comic archive uses an unsupported compression method.',
  IO_ERROR: 'Failed to read the comic archive.',
};

export class ComicArchiveError extends Error {
  readonly code: ComicArchiveErrorCode;

  constructor(code: ComicArchiveErrorCode, message?: string) {
    super(message || DEFAULT_ERROR_MESSAGES[code]);
    this.name = 'ComicArchiveError';
    this.code = code;
  }
}

export interface ComicArchiveEntryMeta {
  filename: string;
  directory?: boolean;
  uncompressedSize: number;
}

export interface ComicArchiveLoader {
  entries: ComicArchiveEntryMeta[];
  loadText: (name: string) => Promise<string | null>;
  loadBlob: (name: string, type?: string) => Promise<Blob | null>;
  getSize: (name: string) => number;
  getComment: () => Promise<string | null>;
  close?: () => Promise<void> | void;
}

export const COMIC_IMAGE_EXTS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.bmp',
  '.webp',
  '.svg',
  '.jxl',
  '.avif',
] as const;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.jxl': 'image/jxl',
  '.avif': 'image/avif',
};

const comicCollator = new Intl.Collator([], { numeric: true });

export function normalizeComicEntryName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

export function compareComicPaths(a: string, b: string): number {
  const as = a.split('/');
  const bs = b.split('/');
  const len = Math.min(as.length, bs.length);
  for (let i = 0; i < len; i++) {
    const cmp = comicCollator.compare(as[i]!, bs[i]!);
    if (cmp !== 0) return cmp;
  }
  return as.length - bs.length;
}

/**
 * Matches `foliate-js/comic-book.js` and `src/utils/comicFolder.ts`:
 * excludes `__MACOSX/`, hidden dotfiles/dot-folders, directories, and non-image entries.
 */
export function isComicImageEntry(name: string): boolean {
  if (!name || name.endsWith('/')) return false;
  const normalized = normalizeComicEntryName(name);
  if (!normalized || normalized.startsWith('__MACOSX/')) return false;
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg.startsWith('.'))) return false;
  const base = segments[segments.length - 1]!.toLowerCase();
  return COMIC_IMAGE_EXTS.some((ext) => base.endsWith(ext));
}

export function sortComicEntryNames(names: string[]): string[] {
  return names.filter(isComicImageEntry).sort(compareComicPaths);
}

export function inferComicEntryMime(name: string, explicitType?: string): string {
  if (explicitType) return explicitType;
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot >= 0) {
    const mime = IMAGE_MIME_BY_EXT[lower.slice(dot)];
    if (mime) return mime;
  }
  if (lower.endsWith('.xml')) return 'application/xml';
  return '';
}

function isValidTarChecksum(header: Uint8Array): boolean {
  if (header.length < 512) return false;
  // Must have a non-empty filename
  if (header[0] === 0) return false;
  let storedOctal = '';
  for (let i = 148; i < 156; i++) {
    const c = header[i]!;
    if (c === 0 || c === 0x20) {
      if (storedOctal.length > 0) break;
      continue;
    }
    if (c < 0x30 || c > 0x37) return false;
    storedOctal += String.fromCharCode(c);
  }
  if (!storedOctal) return false;
  const stored = Number.parseInt(storedOctal, 8);
  if (!Number.isFinite(stored)) return false;

  let unsignedSum = 0;
  let signedSum = 0;
  for (let i = 0; i < 512; i++) {
    const b = i >= 148 && i < 156 ? 0x20 : header[i]!;
    unsignedSum += b;
    signedSum += b < 128 ? b : b - 256;
  }
  return stored === unsignedSum || stored === signedSum;
}

/**
 * Detects the actual container format from leading magic bytes.
 * Pass at least the first 512 bytes of the file for full TAR detection.
 */
export function detectComicContainer(headerBytes: Uint8Array): ComicContainerKind {
  // ZIP: PK\x03\x04 (or non-conformant PK\x03\x02)
  if (
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x50 &&
    headerBytes[1] === 0x4b &&
    headerBytes[2] === 0x03 &&
    (headerBytes[3] === 0x04 || headerBytes[3] === 0x02)
  ) {
    return 'zip';
  }
  // RAR5: Rar!\x1A\x07\x01\x00
  if (
    headerBytes.length >= 8 &&
    headerBytes[0] === 0x52 &&
    headerBytes[1] === 0x61 &&
    headerBytes[2] === 0x72 &&
    headerBytes[3] === 0x21 &&
    headerBytes[4] === 0x1a &&
    headerBytes[5] === 0x07 &&
    headerBytes[6] === 0x01 &&
    headerBytes[7] === 0x00
  ) {
    return 'rar5';
  }
  // RAR4: Rar!\x1A\x07\x00
  if (
    headerBytes.length >= 7 &&
    headerBytes[0] === 0x52 &&
    headerBytes[1] === 0x61 &&
    headerBytes[2] === 0x72 &&
    headerBytes[3] === 0x21 &&
    headerBytes[4] === 0x1a &&
    headerBytes[5] === 0x07 &&
    headerBytes[6] === 0x00
  ) {
    return 'rar4';
  }
  // 7z: 7z\xBC\xAF\x27\x1C
  if (
    headerBytes.length >= 6 &&
    headerBytes[0] === 0x37 &&
    headerBytes[1] === 0x7a &&
    headerBytes[2] === 0xbc &&
    headerBytes[3] === 0xaf &&
    headerBytes[4] === 0x27 &&
    headerBytes[5] === 0x1c
  ) {
    return '7z';
  }
  // POSIX USTAR / GNU TAR: "ustar" at offset 257
  if (
    headerBytes.length >= 262 &&
    headerBytes[257] === 0x75 &&
    headerBytes[258] === 0x73 &&
    headerBytes[259] === 0x74 &&
    headerBytes[260] === 0x61 &&
    headerBytes[261] === 0x72
  ) {
    return 'tar';
  }
  // Legacy V7 TAR fallback via header checksum
  if (headerBytes.length >= 512 && isValidTarChecksum(headerBytes)) {
    return 'tar';
  }
  return 'unknown';
}

export function mapNativeComicError(err: unknown): ComicArchiveError {
  if (err instanceof ComicArchiveError) return err;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  const match = /^(ENCRYPTED|CORRUPTED|NO_IMAGES|UNSUPPORTED_WEB|UNSUPPORTED_METHOD|IO_ERROR):\s*(.*)$/i.exec(
    trimmed,
  );
  if (match) {
    const code = match[1]!.toUpperCase() as ComicArchiveErrorCode;
    const detail = match[2]?.trim();
    return new ComicArchiveError(code, detail || DEFAULT_ERROR_MESSAGES[code]);
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('encrypt') || lower.includes('password') || lower.includes('passphrase')) {
    return new ComicArchiveError('ENCRYPTED');
  }
  if (lower.includes('corrupt') || lower.includes('truncat') || lower.includes('invalid archive')) {
    return new ComicArchiveError('CORRUPTED');
  }
  if (lower.includes('no supported image') || lower.includes('no image')) {
    return new ComicArchiveError('NO_IMAGES');
  }
  if (lower.includes('unsupported') && lower.includes('method')) {
    return new ComicArchiveError('UNSUPPORTED_METHOD');
  }
  return new ComicArchiveError('IO_ERROR', trimmed || DEFAULT_ERROR_MESSAGES.IO_ERROR);
}

// ---------------------------------------------------------------------------
// Pure-TypeScript TAR (CBT) reader with O(1) slice-based random access
// ---------------------------------------------------------------------------

interface TarIndexEntry {
  filename: string;
  dataOffset: number;
  size: number;
}

const TAR_BLOCK_SIZE = 512;
const utf8Decoder = new TextDecoder('utf-8');
const COMIC_PREFETCH_AHEAD = 2;
const COMIC_PREFETCH_CONCURRENCY = 2;
const COMIC_LRU_CAPACITY = 6;

interface ComicPagePrefetcher {
  get: (name: string, type?: string) => Promise<Blob>;
}

/**
 * In-memory LRU cache + best-effort next-2-pages background prefetcher with
 * in-flight promise deduplication for comic archives (CBR/CB7/CBT).
 */
function createComicPagePrefetcher(
  sortedImageNames: string[],
  fetchBlob: (name: string) => Promise<Blob>,
  options?: {
    capacity?: number;
    prefetchAhead?: number;
    maxConcurrency?: number;
  },
): ComicPagePrefetcher {
  const capacity = options?.capacity ?? COMIC_LRU_CAPACITY;
  const prefetchAhead = options?.prefetchAhead ?? COMIC_PREFETCH_AHEAD;
  const maxConcurrency = options?.maxConcurrency ?? COMIC_PREFETCH_CONCURRENCY;

  const indexByName = new Map<string, number>();
  for (let i = 0; i < sortedImageNames.length; i++) {
    indexByName.set(sortedImageNames[i]!, i);
  }

  const lru = new Map<string, Blob>();
  const inflight = new Map<string, Promise<Blob>>();
  const queue: string[] = [];
  let activePrefetches = 0;

  const putCache = (name: string, blob: Blob) => {
    if (lru.has(name)) {
      lru.delete(name);
    }
    lru.set(name, blob);
    while (lru.size > capacity) {
      const oldest = lru.keys().next().value;
      if (oldest === undefined) break;
      lru.delete(oldest);
    }
  };

  const fetchOrJoin = (name: string): Promise<Blob> => {
    const cached = lru.get(name);
    if (cached) {
      putCache(name, cached);
      return Promise.resolve(cached);
    }
    const existing = inflight.get(name);
    if (existing) return existing;

    const promise = fetchBlob(name)
      .then((blob) => {
        putCache(name, blob);
        return blob;
      })
      .finally(() => {
        if (inflight.get(name) === promise) {
          inflight.delete(name);
        }
      });
    inflight.set(name, promise);
    return promise;
  };

  const drainQueue = () => {
    while (activePrefetches < maxConcurrency && queue.length > 0) {
      const nextName = queue.shift()!;
      if (lru.has(nextName) || inflight.has(nextName)) continue;
      activePrefetches += 1;
      void fetchOrJoin(nextName)
        .catch(() => {
          // Best-effort background prefetch — never surface unhandled rejections.
        })
        .finally(() => {
          activePrefetches -= 1;
          drainQueue();
        });
    }
  };

  const schedulePrefetch = (currentName: string) => {
    const idx = indexByName.get(currentName);
    if (idx === undefined) return;
    for (let offset = 1; offset <= prefetchAhead; offset++) {
      const nextName = sortedImageNames[idx + offset];
      if (!nextName) break;
      if (lru.has(nextName) || inflight.has(nextName) || queue.includes(nextName)) continue;
      queue.push(nextName);
    }
    drainQueue();
  };

  const get = async (name: string, type?: string): Promise<Blob> => {
    const blob = await fetchOrJoin(name);
    schedulePrefetch(name);
    if (type && blob.type !== type) {
      return new Blob([blob], { type });
    }
    return blob;
  };

  return { get };
}

function isZeroBlock(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i++) {
    if (block[i] !== 0) return false;
  }
  return true;
}

function readTarString(block: Uint8Array, start: number, length: number): string {
  let end = start;
  const limit = start + length;
  while (end < limit && block[end] !== 0) end++;
  return utf8Decoder.decode(block.subarray(start, end));
}

function parseTarSize(block: Uint8Array): number | null {
  // GNU base-256 (binary) size encoding when high bit of first byte is set
  if ((block[124]! & 0x80) !== 0) {
    // Reject negative two's-complement base-256 sizes (bit 6 set)
    if ((block[124]! & 0x40) !== 0) return null;
    let val = 0;
    for (let i = 125; i < 136; i++) {
      val = val * 256 + block[i]!;
    }
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  const raw = readTarString(block, 124, 12).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parsePaxRecords(bytes: Uint8Array): { path?: string; size?: number } {
  const result: { path?: string; size?: number } = {};
  let pos = 0;
  while (pos < bytes.length) {
    const spaceIdx = bytes.indexOf(0x20, pos); // ' '
    if (spaceIdx <= pos) break;
    const lenStr = utf8Decoder.decode(bytes.subarray(pos, spaceIdx));
    const len = Number.parseInt(lenStr, 10);
    if (!Number.isFinite(len) || len <= spaceIdx - pos + 1) break;
    const end = Math.min(pos + len, bytes.length);
    let recordEnd = end;
    if (recordEnd > spaceIdx + 1 && bytes[recordEnd - 1] === 0x0a) {
      recordEnd--; // strip trailing '\n'
    }
    const record = utf8Decoder.decode(bytes.subarray(spaceIdx + 1, recordEnd));
    const eqIdx = record.indexOf('=');
    if (eqIdx > 0) {
      const key = record.slice(0, eqIdx);
      const value = record.slice(eqIdx + 1);
      if (key === 'path') result.path = value;
      else if (key === 'size') {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed >= 0) result.size = parsed;
      }
    }
    pos += len;
  }
  return result;
}

/**
 * Pure-TypeScript TAR (CBT) loader implementing the `foliate-js/comic-book.js`
 * loader interface with O(1) slice-based random access. Works on Web, Tauri, and Node.
 */
export async function makeTarLoader(file: File): Promise<ComicArchiveLoader> {
  if (file.size < TAR_BLOCK_SIZE) {
    throw new ComicArchiveError('CORRUPTED', 'TAR comic archive is truncated or empty.');
  }

  const indexed: TarIndexEntry[] = [];
  let offset = 0;
  let sawValidHeader = false;
  let nextLongName: string | undefined;
  let nextPaxPath: string | undefined;
  let nextPaxSize: number | undefined;

  while (offset + TAR_BLOCK_SIZE <= file.size) {
    const header = new Uint8Array(
      await file.slice(offset, offset + TAR_BLOCK_SIZE).arrayBuffer(),
    );
    if (isZeroBlock(header)) {
      // End-of-archive marker
      break;
    }
    if (!isValidTarChecksum(header)) {
      throw new ComicArchiveError(
        'CORRUPTED',
        sawValidHeader
          ? 'TAR comic archive contains a corrupted entry header.'
          : 'File is not a valid TAR comic archive.',
      );
    }
    sawValidHeader = true;

    const rawSize = parseTarSize(header);
    if (rawSize === null) {
      throw new ComicArchiveError('CORRUPTED', 'TAR comic archive has an invalid entry size.');
    }
    const size = nextPaxSize ?? rawSize;
    const dataOffset = offset + TAR_BLOCK_SIZE;
    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    if (dataOffset + size > file.size) {
      throw new ComicArchiveError('CORRUPTED', 'TAR comic archive is truncated.');
    }

    const typeflag = header[156]!;
    const rawName = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const ustarName = prefix ? `${prefix}/${rawName}` : rawName;

    if (typeflag === 0x4c) {
      // GNU LongName ('L')
      const bytes = new Uint8Array(await file.slice(dataOffset, dataOffset + size).arrayBuffer());
      nextLongName = utf8Decoder.decode(bytes).replace(/\0+$/, '');
    } else if (typeflag === 0x78) {
      // PAX extended header ('x')
      const bytes = new Uint8Array(await file.slice(dataOffset, dataOffset + size).arrayBuffer());
      const pax = parsePaxRecords(bytes);
      if (pax.path) nextPaxPath = pax.path;
      if (pax.size !== undefined) nextPaxSize = pax.size;
    } else {
      const resolvedName = normalizeComicEntryName(nextPaxPath ?? nextLongName ?? ustarName);
      nextLongName = undefined;
      nextPaxPath = undefined;
      nextPaxSize = undefined;

      // Regular file: '0' (0x30) or '\0' (0x00)
      const isRegularFile = typeflag === 0x30 || typeflag === 0x00;
      if (isRegularFile && resolvedName && !resolvedName.endsWith('/')) {
        indexed.push({ filename: resolvedName, dataOffset, size });
      }
    }

    offset = dataOffset + paddedSize;
  }

  if (!sawValidHeader) {
    throw new ComicArchiveError('CORRUPTED', 'File is not a valid TAR comic archive.');
  }

  const hasImage = indexed.some((e) => isComicImageEntry(e.filename));
  if (!hasImage) {
    throw new ComicArchiveError('NO_IMAGES');
  }

  const map = new Map<string, TarIndexEntry>();
  const lowerMap = new Map<string, TarIndexEntry | null>();
  for (const entry of indexed) {
    map.set(entry.filename, entry);
    const lower = entry.filename.toLowerCase();
    const prev = lowerMap.get(lower);
    lowerMap.set(lower, prev && prev.filename !== entry.filename ? null : entry);
  }
  const getEntry = (name: string) => map.get(name) ?? lowerMap.get(name.toLowerCase()) ?? null;

  const entries: ComicArchiveEntryMeta[] = indexed.map((e) => ({
    filename: e.filename,
    directory: false,
    uncompressedSize: e.size,
  }));

  const sortedImageNames = sortComicEntryNames(indexed.map((e) => e.filename));
  const prefetcher = createComicPagePrefetcher(sortedImageNames, async (filename) => {
    const entry = map.get(filename)!;
    const mime = inferComicEntryMime(entry.filename);
    const bytes = await file.slice(entry.dataOffset, entry.dataOffset + entry.size).arrayBuffer();
    return new Blob([bytes], { type: mime });
  });

  const loadBlob = async (name: string, type?: string): Promise<Blob | null> => {
    const entry = getEntry(name);
    if (!entry) return null;
    if (isComicImageEntry(entry.filename)) {
      return prefetcher.get(entry.filename, type);
    }
    const mime = inferComicEntryMime(entry.filename, type);
    return file.slice(entry.dataOffset, entry.dataOffset + entry.size, mime);
  };

  const loadText = async (name: string): Promise<string | null> => {
    const blob = await loadBlob(name);
    return blob ? blob.text() : null;
  };

  const getSize = (name: string): number => getEntry(name)?.size ?? 0;

  return {
    entries,
    loadText,
    loadBlob,
    getSize,
    getComment: async () => null,
  };
}

// ---------------------------------------------------------------------------
// Native Tauri `libarchive` loader (CBR RAR4/RAR5, CB7, CBT)
// ---------------------------------------------------------------------------

export interface NativeComicEntry {
  name: string;
  size: number;
}

function toUint8Array(payload: ArrayBuffer | Uint8Array | number[]): Uint8Array {
  if (payload instanceof Uint8Array) return payload;
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  return new Uint8Array(payload);
}

/**
 * Deterministic short hash used as the disk LRU cache key for native comic archives.
 */
export function computeComicCacheKey(filePath: string, fileSize: number): string {
  const input = `${filePath}:${fileSize}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Native Tauri `libarchive` loader implementing `{ entries, loadText, loadBlob, getSize, getComment }`.
 * Backed by `comic_archive_list` and `comic_archive_extract_entry` with disk LRU caching in Rust.
 */
export async function makeNativeComicArchiveLoader(
  filePath: string,
  cacheKey: string,
): Promise<ComicArchiveLoader> {
  let rawEntries: NativeComicEntry[];
  try {
    rawEntries = await invoke<NativeComicEntry[]>('comic_archive_list', { filePath });
  } catch (err) {
    throw mapNativeComicError(err);
  }

  const normalizedToRaw = new Map<string, string>();
  const sizeMap = new Map<string, number>();
  const lowerMap = new Map<string, string | null>();
  const entries: ComicArchiveEntryMeta[] = [];

  for (const item of rawEntries) {
    const normalized = normalizeComicEntryName(item.name);
    if (!normalized || normalized.endsWith('/')) continue;
    normalizedToRaw.set(normalized, item.name);
    sizeMap.set(normalized, item.size);
    const lower = normalized.toLowerCase();
    const prev = lowerMap.get(lower);
    lowerMap.set(lower, prev && prev !== normalized ? null : normalized);
    entries.push({
      filename: normalized,
      directory: false,
      uncompressedSize: item.size,
    });
  }

  if (!entries.some((e) => isComicImageEntry(e.filename))) {
    throw new ComicArchiveError('NO_IMAGES');
  }

  const resolveName = (name: string): string | null => {
    const normalized = normalizeComicEntryName(name);
    if (normalizedToRaw.has(normalized)) return normalized;
    return lowerMap.get(normalized.toLowerCase()) ?? null;
  };

  const inflight = new Map<string, Promise<Uint8Array>>();

  const extractBytes = (normalizedName: string): Promise<Uint8Array> => {
    const existing = inflight.get(normalizedName);
    if (existing) return existing;
    const rawName = normalizedToRaw.get(normalizedName) ?? normalizedName;
    const promise = invoke<ArrayBuffer | Uint8Array | number[]>('comic_archive_extract_entry', {
      filePath,
      entryName: rawName,
      cacheKey,
    })
      .then((res) => toUint8Array(res))
      .catch((err) => {
        throw mapNativeComicError(err);
      })
      .finally(() => {
        if (inflight.get(normalizedName) === promise) {
          inflight.delete(normalizedName);
        }
      });
    inflight.set(normalizedName, promise);
    return promise;
  };

  const sortedImageNames = sortComicEntryNames(entries.map((e) => e.filename));
  const prefetcher = createComicPagePrefetcher(sortedImageNames, async (normalizedName) => {
    const bytes = await extractBytes(normalizedName);
    const mime = inferComicEntryMime(normalizedName);
    return new Blob([bytes as BlobPart], { type: mime });
  });

  const loadBlob = async (name: string, type?: string): Promise<Blob | null> => {
    const resolved = resolveName(name);
    if (!resolved) return null;
    if (isComicImageEntry(resolved)) {
      return prefetcher.get(resolved, type);
    }
    const bytes = await extractBytes(resolved);
    const mime = inferComicEntryMime(resolved, type);
    return new Blob([bytes as BlobPart], { type: mime });
  };

  const loadText = async (name: string): Promise<string | null> => {
    const resolved = resolveName(name);
    if (!resolved) return null;
    const bytes = await extractBytes(resolved);
    return utf8Decoder.decode(bytes);
  };

  const getSize = (name: string): number => {
    const resolved = resolveName(name);
    return resolved ? (sizeMap.get(resolved) ?? 0) : 0;
  };

  return {
    entries,
    loadText,
    loadBlob,
    getSize,
    getComment: async () => null,
  };
}

export async function extractNativeComicCover(filePath: string): Promise<Blob> {
  try {
    const res = await invoke<ArrayBuffer | Uint8Array | number[]>('comic_archive_extract_cover', {
      filePath,
    });
    return new Blob([toUint8Array(res) as BlobPart]);
  } catch (err) {
    throw mapNativeComicError(err);
  }
}

export async function clearNativeComicCache(cacheKey: string): Promise<void> {
  try {
    await invoke<void>('comic_archive_clear_cache', { cacheKey });
  } catch {
    // Best-effort cache cleanup
  }
}

// ---------------------------------------------------------------------------
// WASM libarchive.js loader (MIT + libarchive BSD-2-Clause)
// Supports RAR4, RAR5, 7z (CB7), TAR, and ZIP across Android, Desktop, & Web
// with zero native vcpkg/NDK build dependencies.
// ---------------------------------------------------------------------------

let wasmArchiveInitialized = false;

async function ensureWasmArchiveInitialized() {
  const { Archive } = await import('libarchive.js');
  if (!wasmArchiveInitialized) {
    Archive.init({
      workerUrl: '/vendor/libarchive/worker-bundle.js',
    });
    wasmArchiveInitialized = true;
  }
  return Archive;
}

/**
 * Ensures `file` is a structured-cloneable browser `File` (Readest's `NativeFile`
 * cannot be posted directly to a Web Worker).
 */
async function toCloneableFile(file: File): Promise<File> {
  if (typeof File !== 'undefined' && Object.getPrototypeOf(file) === File.prototype) {
    return file;
  }
  const buf = await file.arrayBuffer();
  return new File([buf], file.name || 'comic.cbr', {
    type: file.type || 'application/octet-stream',
  });
}

/**
 * WASM `libarchive.js` loader implementing `{ entries, loadText, loadBlob, getSize, getComment }`.
 * Used automatically on Web and on Desktop/Android builds where native Rust `libarchive`
 * (`comic-archive` Cargo feature) is not compiled in.
 */
export async function makeWasmComicArchiveLoader(file: File): Promise<ComicArchiveLoader> {
  if (typeof Worker === 'undefined') {
    throw new ComicArchiveError('UNSUPPORTED_WEB');
  }
  const Archive = await ensureWasmArchiveInitialized();
  const cloneable = await toCloneableFile(file);

  let reader: Awaited<ReturnType<typeof Archive.open>>;
  try {
    reader = await Archive.open(cloneable);
  } catch (err) {
    throw mapNativeComicError(err);
  }

  let encrypted: boolean | null = null;
  try {
    encrypted = await reader.hasEncryptedData();
  } catch {
    // Some archives don't report encryption metadata upfront.
  }
  if (encrypted) {
    await reader.close().catch(() => {});
    throw new ComicArchiveError('ENCRYPTED');
  }

  let rawFiles: Array<{ file: { name?: string; size?: number }; path?: string }> = [];
  try {
    rawFiles = (await reader.getFilesArray()) ?? [];
  } catch (err) {
    await reader.close().catch(() => {});
    throw mapNativeComicError(err);
  }

  const normalizedToRawPath = new Map<string, string>();
  const sizeMap = new Map<string, number>();
  const lowerMap = new Map<string, string | null>();
  const entries: ComicArchiveEntryMeta[] = [];

  for (const item of rawFiles) {
    const fileName = item?.file?.name ?? '';
    const prefix = item?.path ? `${item.path.replace(/\/+$/, '')}/` : '';
    const rawPath = `${prefix}${fileName}`;
    const normalized = normalizeComicEntryName(rawPath);
    if (!normalized || normalized.endsWith('/')) continue;
    const size = Number(item?.file?.size ?? 0);
    normalizedToRawPath.set(normalized, rawPath);
    sizeMap.set(normalized, size);
    const lower = normalized.toLowerCase();
    const prev = lowerMap.get(lower);
    lowerMap.set(lower, prev && prev !== normalized ? null : normalized);
    entries.push({
      filename: normalized,
      directory: false,
      uncompressedSize: size,
    });
  }

  if (!entries.some((e) => isComicImageEntry(e.filename))) {
    await reader.close().catch(() => {});
    throw new ComicArchiveError('NO_IMAGES');
  }

  const resolveName = (name: string): string | null => {
    const normalized = normalizeComicEntryName(name);
    if (normalizedToRawPath.has(normalized)) return normalized;
    return lowerMap.get(normalized.toLowerCase()) ?? null;
  };

  // Serialize single-file extractions against the ArchiveReader worker.
  let extractQueue: Promise<unknown> = Promise.resolve();
  const extractFile = (normalizedName: string): Promise<File> => {
    const rawPath = normalizedToRawPath.get(normalizedName) ?? normalizedName;
    const task = extractQueue.then(async () => {
      try {
        return await reader.extractSingleFile(rawPath);
      } catch (err) {
        throw mapNativeComicError(err);
      }
    });
    extractQueue = task.catch(() => {});
    return task;
  };

  const sortedImageNames = sortComicEntryNames(entries.map((e) => e.filename));
  const prefetcher = createComicPagePrefetcher(sortedImageNames, async (normalizedName) => {
    const extracted = await extractFile(normalizedName);
    const mime = inferComicEntryMime(normalizedName, extracted.type || undefined);
    return extracted.type === mime ? extracted : new Blob([extracted], { type: mime });
  });

  const loadBlob = async (name: string, type?: string): Promise<Blob | null> => {
    const resolved = resolveName(name);
    if (!resolved) return null;
    if (isComicImageEntry(resolved)) {
      return prefetcher.get(resolved, type);
    }
    const extracted = await extractFile(resolved);
    const mime = inferComicEntryMime(resolved, type || extracted.type || undefined);
    return extracted.type === mime ? extracted : new Blob([extracted], { type: mime });
  };

  const loadText = async (name: string): Promise<string | null> => {
    const resolved = resolveName(name);
    if (!resolved) return null;
    const extracted = await extractFile(resolved);
    return extracted.text();
  };

  const getSize = (name: string): number => {
    const resolved = resolveName(name);
    return resolved ? (sizeMap.get(resolved) ?? 0) : 0;
  };

  return {
    entries,
    loadText,
    loadBlob,
    getSize,
    getComment: async () => null,
    close: () => reader.close().catch(() => {}),
  };
}

export function isNativeComicDisabledError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /disabled at build time|comic-archive|COMIC_ARCHIVE_UNAVAILABLE/i.test(msg);
}
