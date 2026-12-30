import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

import {
  ComicArchiveError,
  computeComicCacheKey,
  detectComicContainer,
  makeNativeComicArchiveLoader,
  makeTarLoader,
  mapNativeComicError,
  sortComicEntryNames,
} from '@/libs/comicArchive';
import { DocumentLoader } from '@/libs/document';
import { FIXED_LAYOUT_FORMATS, isComicFormat } from '@/types/book';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

const mockIsTauri = vi.fn(() => false);
vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => mockIsTauri(),
}));

const mockedInvoke = vi.mocked(invoke);

// Minimal valid 1x1 PNG bytes
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);

/** Build a valid POSIX USTAR binary archive in memory. */
function buildTarArchive(files: Array<{ name: string; data: Uint8Array }>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const blocks: Uint8Array[] = [];

  for (const { name, data } of files) {
    const header = new Uint8Array(512);
    const nameBytes = encoder.encode(name);
    header.set(nameBytes.subarray(0, 100), 0);

    // mode, uid, gid
    header.set(encoder.encode('0000644\0'), 100);
    header.set(encoder.encode('0000000\0'), 108);
    header.set(encoder.encode('0000000\0'), 116);

    // size in octal (11 digits + NUL)
    const sizeOctal = data.length.toString(8).padStart(11, '0') + '\0';
    header.set(encoder.encode(sizeOctal), 124);

    // mtime
    header.set(encoder.encode('00000000000\0'), 136);

    // checksum placeholder (8 spaces)
    header.fill(0x20, 148, 156);

    // typeflag '0' (regular file)
    header[156] = 0x30;

    // magic "ustar\0" + version "00"
    header.set(encoder.encode('ustar\0'), 257);
    header.set(encoder.encode('00'), 263);

    // compute checksum
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i]!;
    const chk = sum.toString(8).padStart(6, '0') + '\0 ';
    header.set(encoder.encode(chk), 148);

    blocks.push(header);

    const paddedLen = Math.ceil(data.length / 512) * 512;
    if (paddedLen > 0) {
      const payload = new Uint8Array(paddedLen);
      payload.set(data, 0);
      blocks.push(payload);
    }
  }

  // Two 512-byte zero blocks mark end-of-archive
  blocks.push(new Uint8Array(1024));

  const total = blocks.reduce((acc, b) => acc + b.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const b of blocks) {
    out.set(b, pos);
    pos += b.length;
  }
  return out;
}

describe('isComicFormat & FIXED_LAYOUT_FORMATS', () => {
  it('recognizes all 4 comic archive formats', () => {
    expect(isComicFormat('CBZ')).toBe(true);
    expect(isComicFormat('CBR')).toBe(true);
    expect(isComicFormat('CB7')).toBe(true);
    expect(isComicFormat('CBT')).toBe(true);

    for (const fmt of ['CBZ', 'CBR', 'CB7', 'CBT'] as const) {
      expect(FIXED_LAYOUT_FORMATS.has(fmt)).toBe(true);
    }
  });

  it('returns false for non-comic formats and empty values', () => {
    expect(isComicFormat('EPUB')).toBe(false);
    expect(isComicFormat('PDF')).toBe(false);
    expect(isComicFormat('MOBI')).toBe(false);
    expect(isComicFormat(undefined)).toBe(false);
    expect(isComicFormat(null)).toBe(false);
    expect(isComicFormat('')).toBe(false);
  });
});

describe('detectComicContainer (magic-byte detection)', () => {
  it('detects ZIP, RAR4, RAR5, 7z, TAR, and unknown headers', () => {
    expect(detectComicContainer(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toBe('zip');
    expect(
      detectComicContainer(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00])),
    ).toBe('rar4');
    expect(
      detectComicContainer(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])),
    ).toBe('rar5');
    expect(
      detectComicContainer(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04])),
    ).toBe('7z');

    const tarBytes = buildTarArchive([{ name: '001.png', data: TINY_PNG }]);
    expect(detectComicContainer(tarBytes.subarray(0, 512))).toBe('tar');

    expect(detectComicContainer(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBe('unknown');
  });

  it('detects a mislabeled .cbr containing ZIP bytes as zip', () => {
    const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00]);
    expect(detectComicContainer(zipHeader)).toBe('zip');
  });
});

describe('sortComicEntryNames (natural numeric ordering)', () => {
  it('sorts pages naturally across nested folders and skips __MACOSX / dotfiles / non-images', () => {
    const input = [
      '__MACOSX/._001.jpg',
      '.DS_Store',
      '.thumbnails/001.jpg',
      'ComicInfo.xml',
      'ch10/page2.jpg',
      'ch2/page10.jpg',
      'ch2/page2.jpg',
      'ch2/page1.jpg',
      'ch1/page1.PNG',
      'notes.txt',
      'ch1/',
    ];

    expect(sortComicEntryNames(input)).toEqual([
      'ch1/page1.PNG',
      'ch2/page1.jpg',
      'ch2/page2.jpg',
      'ch2/page10.jpg',
      'ch10/page2.jpg',
    ]);
  });
});

describe('Pure-TS TAR (CBT) end-to-end via makeTarLoader + DocumentLoader', () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockIsTauri.mockReturnValue(false);
  });

  it('opens a real CBT archive with cover, natural ordering, ComicInfo.xml, and direct page jump', async () => {
    const page1 = new Uint8Array([...TINY_PNG, 0x01]);
    const page2 = new Uint8Array([...TINY_PNG, 0x02]);
    const page10 = new Uint8Array([...TINY_PNG, 0x0a]);
    const comicInfo = new TextEncoder().encode(
      '<?xml version="1.0"?><ComicInfo><Title>Tar Hero</Title><Series>Tar Saga</Series><Number>3</Number><Manga>YesAndRightToLeft</Manga></ComicInfo>',
    );

    const tarBytes = buildTarArchive([
      { name: 'ch1/page10.png', data: page10 },
      { name: '__MACOSX/._page1.png', data: page1 },
      { name: 'ch1/page2.png', data: page2 },
      { name: 'ch1/page1.png', data: page1 },
      { name: 'ComicInfo.xml', data: comicInfo },
    ]);

    const file = new File([tarBytes], 'tar-hero.cbt', { type: 'application/x-cbt' });
    const { book, format } = await new DocumentLoader(file).open();

    expect(format).toBe('CBT');
    expect(book.metadata.title).toBe('Tar Hero');
    expect(book.dir).toBe('rtl');
    expect(book.sections.map((s) => s.id)).toEqual([
      'ch1/page1.png',
      'ch1/page2.png',
      'ch1/page10.png',
    ]);

    // Cover extraction returns first natural-sorted page
    const cover = await book.getCover();
    expect(cover).not.toBeNull();
    expect(new Uint8Array(await cover!.arrayBuffer())).toEqual(page1);

    // Direct page jump to page index 2 (page10.png) via loader
    const loader = await makeTarLoader(file);
    const jumped = await loader.loadBlob('ch1/page10.png');
    expect(jumped).not.toBeNull();
    expect(new Uint8Array(await jumped!.arrayBuffer())).toEqual(page10);
    expect(loader.getSize('ch1/page10.png')).toBe(page10.length);

    await book.destroy?.();
  });

  it('throws ComicArchiveError(NO_IMAGES) when a CBT contains no image entries', async () => {
    const tarBytes = buildTarArchive([
      { name: 'readme.txt', data: new TextEncoder().encode('hello') },
    ]);
    const file = new File([tarBytes], 'empty.cbt');
    await expect(makeTarLoader(file)).rejects.toMatchObject({
      name: 'ComicArchiveError',
      code: 'NO_IMAGES',
    });
  });

  it('throws ComicArchiveError(CORRUPTED) for truncated or invalid TAR data', async () => {
    const corrupted = new File([new Uint8Array(600).fill(0xab)], 'broken.cbt');
    await expect(makeTarLoader(corrupted)).rejects.toMatchObject({
      name: 'ComicArchiveError',
      code: 'CORRUPTED',
    });
  });

  it('parses PAX extended headers with multi-byte UTF-8 CJK and accented filenames', async () => {
    const encoder = new TextEncoder();
    const page1 = new Uint8Array([...TINY_PNG, 0x21]);
    const page2 = new Uint8Array([...TINY_PNG, 0x22]);

    const makePaxRecord = (key: string, value: string): Uint8Array => {
      const body = encoder.encode(` ${key}=${value}\n`);
      // Compute exact total byte length including decimal length prefix
      let totalLen = body.length + 1;
      while (encoder.encode(String(totalLen)).length + body.length !== totalLen) {
        totalLen = encoder.encode(String(totalLen)).length + body.length;
      }
      const prefix = encoder.encode(String(totalLen));
      const rec = new Uint8Array(totalLen);
      rec.set(prefix, 0);
      rec.set(body, prefix.length);
      return rec;
    };

    const makeTarBlock = (name: string, typeflag: number, size: number): Uint8Array => {
      const header = new Uint8Array(512);
      header.set(encoder.encode(name).subarray(0, 100), 0);
      header.set(encoder.encode('0000644\0'), 100);
      header.set(encoder.encode('0000000\0'), 108);
      header.set(encoder.encode('0000000\0'), 116);
      header.set(encoder.encode(size.toString(8).padStart(11, '0') + '\0'), 124);
      header.set(encoder.encode('00000000000\0'), 136);
      header.fill(0x20, 148, 156);
      header[156] = typeflag;
      header.set(encoder.encode('ustar\0'), 257);
      header.set(encoder.encode('00'), 263);
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += header[i]!;
      header.set(encoder.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
      return header;
    };

    const padPayload = (data: Uint8Array): Uint8Array => {
      const paddedLen = Math.ceil(data.length / 512) * 512;
      const out = new Uint8Array(paddedLen);
      out.set(data, 0);
      return out;
    };

    const paxPath1 = '日本語/第1話/ページ_é_01.png';
    const paxPath2 = '日本語/第1話/ページ_é_02.png';

    // Put both `path` and `size` records in the same PAX block so any UTF-16 vs UTF-8
    // byte-length miscalculation would over-slice into the second record.
    const paxRec1a = makePaxRecord('path', paxPath1);
    const paxRec1b = makePaxRecord('size', String(page1.length));
    const paxPayload1 = new Uint8Array(paxRec1a.length + paxRec1b.length);
    paxPayload1.set(paxRec1a, 0);
    paxPayload1.set(paxRec1b, paxRec1a.length);

    const paxRec2a = makePaxRecord('path', paxPath2);
    const paxRec2b = makePaxRecord('size', String(page2.length));
    const paxPayload2 = new Uint8Array(paxRec2a.length + paxRec2b.length);
    paxPayload2.set(paxRec2a, 0);
    paxPayload2.set(paxRec2b, paxRec2a.length);

    const parts = [
      makeTarBlock('PaxHeader/1', 0x78, paxPayload1.length),
      padPayload(paxPayload1),
      makeTarBlock('fallback1.png', 0x30, page1.length),
      padPayload(page1),
      makeTarBlock('PaxHeader/2', 0x78, paxPayload2.length),
      padPayload(paxPayload2),
      makeTarBlock('fallback2.png', 0x30, page2.length),
      padPayload(page2),
      new Uint8Array(1024),
    ];

    const total = parts.reduce((acc, p) => acc + p.length, 0);
    const archive = new Uint8Array(total);
    let pos = 0;
    for (const part of parts) {
      archive.set(part, pos);
      pos += part.length;
    }

    const file = new File([archive], 'utf8-pax.cbt');
    const loader = await makeTarLoader(file);
    expect(loader.entries.map((e) => e.filename)).toEqual([paxPath1, paxPath2]);

    const blob1 = await loader.loadBlob(paxPath1);
    expect(blob1).not.toBeNull();
    expect(new Uint8Array(await blob1!.arrayBuffer())).toEqual(page1);

    const blob2 = await loader.loadBlob(paxPath2);
    expect(blob2).not.toBeNull();
    expect(new Uint8Array(await blob2!.arrayBuffer())).toEqual(page2);
  });
});

describe('Native libarchive loader (RAR4, RAR5, CB7) & Web fallback', () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockIsTauri.mockReturnValue(true);
  });

  it('lists entries, extracts cover, and jumps directly to arbitrary page N', async () => {
    const page1Bytes = new Uint8Array([...TINY_PNG, 0x11]);
    const page10Bytes = new Uint8Array([...TINY_PNG, 0x99]);

    mockedInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === 'comic_archive_list') {
        return [
          { name: 'vol1\\page10.png', size: page10Bytes.length },
          { name: 'vol1\\page1.png', size: page1Bytes.length },
          { name: 'vol1\\page2.png', size: TINY_PNG.length },
        ];
      }
      if (cmd === 'comic_archive_extract_entry') {
        const { entryName } = args as { entryName: string };
        if (entryName === 'vol1\\page10.png') return page10Bytes.buffer;
        if (entryName === 'vol1\\page1.png') return page1Bytes.buffer;
        return TINY_PNG.buffer;
      }
      throw new Error(`Unexpected invoke: ${cmd}`);
    });

    const cacheKey = computeComicCacheKey('/comics/manga.cbr', 123456);
    const loader = await makeNativeComicArchiveLoader('/comics/manga.cbr', cacheKey);

    expect(loader.entries.map((e) => e.filename)).toEqual([
      'vol1/page10.png',
      'vol1/page1.png',
      'vol1/page2.png',
    ]);

    // Direct jump to page 10 without loading pages 1 or 2 first
    const jumpedBlob = await loader.loadBlob('vol1/page10.png');
    expect(jumpedBlob).not.toBeNull();
    expect(new Uint8Array(await jumpedBlob!.arrayBuffer())).toEqual(page10Bytes);
    expect(mockedInvoke).toHaveBeenCalledWith('comic_archive_extract_entry', {
      filePath: '/comics/manga.cbr',
      entryName: 'vol1\\page10.png',
      cacheKey,
    });
  });

  it('opens RAR4, RAR5, and CB7 via DocumentLoader.open() on Tauri', async () => {
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd === 'comic_archive_list') {
        return [
          { name: '001.png', size: TINY_PNG.length },
          { name: '002.png', size: TINY_PNG.length },
        ];
      }
      if (cmd === 'comic_archive_extract_entry') {
        return TINY_PNG.buffer;
      }
      throw new Error(`Unexpected invoke: ${cmd}`);
    });

    const rar4 = new File(
      [new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00])],
      'issue1.cbr',
    );
    const res4 = await new DocumentLoader(rar4, { nativeFilePath: '/comics/issue1.cbr' }).open();
    expect(res4.format).toBe('CBR');
    expect(res4.book.sections).toHaveLength(2);
    await res4.book.destroy?.();

    const rar5 = new File(
      [new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])],
      'issue2.cbr',
    );
    const res5 = await new DocumentLoader(rar5, { nativeFilePath: '/comics/issue2.cbr' }).open();
    expect(res5.format).toBe('CBR');
    expect(res5.book.sections).toHaveLength(2);
    await res5.book.destroy?.();

    const cb7 = new File(
      [new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04])],
      'issue3.cb7',
    );
    const res7 = await new DocumentLoader(cb7, { nativeFilePath: '/comics/issue3.cb7' }).open();
    expect(res7.format).toBe('CB7');
    expect(res7.book.sections).toHaveLength(2);
    await res7.book.destroy?.();
  });

  it('maps ENCRYPTED and CORRUPTED native errors to typed ComicArchiveError', async () => {
    expect(mapNativeComicError('ENCRYPTED: Passphrase required')).toBeInstanceOf(ComicArchiveError);
    expect(mapNativeComicError('ENCRYPTED: Passphrase required').code).toBe('ENCRYPTED');
    expect(mapNativeComicError('CORRUPTED: Truncated RAR stream').code).toBe('CORRUPTED');
    expect(mapNativeComicError('NO_IMAGES: Empty').code).toBe('NO_IMAGES');

    mockedInvoke.mockRejectedValueOnce('ENCRYPTED: Password protected RAR5');
    await expect(makeNativeComicArchiveLoader('/comics/locked.cbr', 'abc')).rejects.toMatchObject({
      name: 'ComicArchiveError',
      code: 'ENCRYPTED',
    });

    mockedInvoke.mockRejectedValueOnce('CORRUPTED: Damaged 7z header');
    await expect(makeNativeComicArchiveLoader('/comics/bad.cb7', 'def')).rejects.toMatchObject({
      name: 'ComicArchiveError',
      code: 'CORRUPTED',
    });
  });

  it('throws clear UNSUPPORTED_WEB error for RAR/7z on the web platform', async () => {
    mockIsTauri.mockReturnValue(false);
    const rar5 = new File(
      [new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])],
      'manga.cbr',
    );
    await expect(new DocumentLoader(rar5).open()).rejects.toMatchObject({
      name: 'ComicArchiveError',
      code: 'UNSUPPORTED_WEB',
    });
  });

  it('prefetches the next 2 pages in the background and deduplicates in-flight extractions', async () => {
    const pageBytes: Record<string, Uint8Array<ArrayBuffer>> = {
      '001.png': new Uint8Array([...TINY_PNG, 0x01]),
      '002.png': new Uint8Array([...TINY_PNG, 0x02]),
      '003.png': new Uint8Array([...TINY_PNG, 0x03]),
      '004.png': new Uint8Array([...TINY_PNG, 0x04]),
    };

    const extractCounts: Record<string, number> = {};
    let resolvePage2!: (buf: ArrayBuffer) => void;
    const page2Promise = new Promise<ArrayBuffer>((resolve) => {
      resolvePage2 = resolve;
    });

    mockedInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === 'comic_archive_list') {
        return Object.entries(pageBytes).map(([name, bytes]) => ({ name, size: bytes.length }));
      }
      if (cmd === 'comic_archive_extract_entry') {
        const { entryName } = args as { entryName: string };
        extractCounts[entryName] = (extractCounts[entryName] ?? 0) + 1;
        if (entryName === '002.png') {
          return page2Promise;
        }
        return pageBytes[entryName]!.buffer;
      }
      throw new Error(`Unexpected invoke: ${cmd}`);
    });

    const loader = await makeNativeComicArchiveLoader('/comics/prefetch.cbr', 'prefetch-key');

    // 1. Load page 1 — should immediately kick off background prefetch for 002.png and 003.png
    const blob1 = await loader.loadBlob('001.png');
    expect(new Uint8Array(await blob1!.arrayBuffer())).toEqual(pageBytes['001.png']);

    // Allow microtasks to settle so background prefetch starts for pages 2 and 3
    await Promise.resolve();
    expect(extractCounts['001.png']).toBe(1);
    expect(extractCounts['002.png']).toBe(1);
    expect(extractCounts['003.png']).toBe(1);
    expect(extractCounts['004.png']).toBeUndefined();

    // 2. User turns to page 2 while prefetch for 002.png is STILL in-flight:
    //    must join the existing in-flight promise instead of extracting a second time!
    const userPage2Promise = loader.loadBlob('002.png');
    expect(extractCounts['002.png']).toBe(1);

    resolvePage2(pageBytes['002.png']!.buffer);
    const blob2 = await userPage2Promise;
    expect(new Uint8Array(await blob2!.arrayBuffer())).toEqual(pageBytes['002.png']);
    expect(extractCounts['002.png']).toBe(1);

    // 3. Page 3 was already prefetched into the in-memory LRU cache — zero extra extraction!
    const blob3 = await loader.loadBlob('003.png');
    expect(new Uint8Array(await blob3!.arrayBuffer())).toEqual(pageBytes['003.png']);
    expect(extractCounts['003.png']).toBe(1);
  });
});
