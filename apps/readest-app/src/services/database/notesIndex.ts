import type { Book, BookNote } from '@/types/book';
import type { DatabaseRow, DatabaseService } from '@/types/database';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import { runWithConcurrency } from '@/utils/concurrency';

export const NOTES_INDEX_SCHEMA = 'notes-index';
export const NOTES_INDEX_DB_NAME = 'notes-index.db';

const INDEXABLE_NOTE_TYPES = new Set(['annotation', 'excerpt', 'notebook']);
const BACKFILL_READ_CONCURRENCY = 4;

export interface IndexedBookNote {
  noteId: string;
  bookHash: string;
  bookTitle: string;
  bookAuthor: string;
  cfi: string;
  text: string;
  note: string;
  color: string;
  style: string;
  chapter: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface GlobalNotesFilter {
  query?: string;
  /** Highlight colors to include (exact `#rrggbb` or default color name, case-insensitive). */
  colors?: string[];
  /** `'all'` returns all highlights & notes; `'notes'` returns only items with non-empty user note text. */
  kind?: 'all' | 'notes';
  /** Highlight styles to include (e.g. `'highlight'`, `'underline'`, `'squiggly'`). */
  styles?: string[];
  bookHash?: string;
  groupByBook?: boolean;
  limit?: number;
  offset?: number;
}

export interface GlobalNoteColorFacet {
  color: string;
  count: number;
}

export interface GlobalNoteStyleFacet {
  style: string;
  count: number;
}

export interface GlobalNoteBookFacet {
  bookHash: string;
  bookTitle: string;
  bookAuthor: string;
  count: number;
}

export interface GlobalNoteFacets {
  total: number;
  withNotes: number;
  colors: GlobalNoteColorFacet[];
  styles: GlobalNoteStyleFacet[];
  books: GlobalNoteBookFacet[];
}

interface NoteRow extends DatabaseRow {
  note_id: string;
  book_hash: string;
  book_title: string;
  book_author: string;
  cfi: string;
  text: string;
  note: string;
  color: string;
  style: string;
  chapter: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export const normalizeNoteColor = (color?: string | null): string => {
  const trimmed = (color ?? '').trim().toLowerCase();
  return trimmed || 'yellow';
};

export const normalizeNoteStyle = (style?: string | null): string => {
  const trimmed = (style ?? '').trim().toLowerCase();
  return trimmed || 'highlight';
};

export const isIndexableBookNote = (note: BookNote): boolean => {
  if (!note || !note.id || !INDEXABLE_NOTE_TYPES.has(note.type)) return false;
  const hasContent = Boolean((note.text && note.text.trim()) || (note.note && note.note.trim()));
  // Keep tombstoned notes so upsert can record deleted_at; skip empty active notes.
  return hasContent || note.deletedAt != null;
};

const extractNoteChapter = (note: BookNote): string | null => {
  const maybeChapter = (note as BookNote & { chapter?: string }).chapter;
  if (typeof maybeChapter === 'string' && maybeChapter.trim()) {
    return maybeChapter.trim();
  }
  const crosspointChapter = note.crosspoint?.['chapter'];
  if (typeof crosspointChapter === 'string' && crosspointChapter.trim()) {
    return crosspointChapter.trim();
  }
  return null;
};

const escapeLikePattern = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

const mapRowToIndexedNote = (row: NoteRow): IndexedBookNote => ({
  noteId: row.note_id,
  bookHash: row.book_hash,
  bookTitle: row.book_title,
  bookAuthor: row.book_author,
  cfi: row.cfi,
  text: row.text,
  note: row.note,
  color: row.color,
  style: row.style,
  chapter: row.chapter ?? null,
  createdAt: Number(row.created_at ?? 0),
  updatedAt: Number(row.updated_at ?? 0),
  deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
});

// Serialize DB access so OPFS on web and shared connections never race.
let dbQueue: Promise<unknown> = Promise.resolve();

export const openNotesIndexDb = (
  appService: Pick<AppService, 'openDatabase'>,
): Promise<DatabaseService> =>
  appService.openDatabase(NOTES_INDEX_SCHEMA, NOTES_INDEX_DB_NAME, 'Data');

export const withNotesIndexDb = <T>(
  appService: Pick<AppService, 'openDatabase'>,
  fn: (db: DatabaseService) => Promise<T>,
): Promise<T> => {
  const run = dbQueue.then(async () => {
    const db = await openNotesIndexDb(appService);
    try {
      return await fn(db);
    } finally {
      await db.close();
    }
  });
  dbQueue = run.catch(() => {});
  return run;
};

/**
 * Upserts all indexable highlights/notes for a single book and removes any
 * previously-indexed notes for that book that are no longer present.
 */
export async function upsertBookNotesIndex(
  db: DatabaseService,
  book: Pick<Book, 'hash' | 'title' | 'author'>,
  booknotes: BookNote[],
): Promise<void> {
  const indexable = booknotes.filter(isIndexableBookNote);
  const incomingIds = new Set(indexable.map((n) => n.id));
  const activeCount = indexable.filter((n) => n.deletedAt == null).length;
  const bookTitle = book.title || '';
  const bookAuthor = book.author || '';
  const now = Date.now();

  await db.execute('BEGIN');
  try {
    const existingRows = await db.select<{ note_id: string }>(
      'SELECT note_id FROM book_notes_index WHERE book_hash = ?',
      [book.hash],
    );

    for (const row of existingRows) {
      if (!incomingIds.has(row.note_id)) {
        await db.execute('DELETE FROM book_notes_index WHERE book_hash = ? AND note_id = ?', [
          book.hash,
          row.note_id,
        ]);
      }
    }

    for (const note of indexable) {
      await db.execute(
        `
          INSERT OR REPLACE INTO book_notes_index (
            note_id, book_hash, book_title, book_author, cfi,
            text, note, color, style, chapter,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          note.id,
          book.hash,
          bookTitle,
          bookAuthor,
          note.cfi || '',
          note.text || '',
          note.note || '',
          normalizeNoteColor(note.color),
          normalizeNoteStyle(note.style),
          extractNoteChapter(note),
          Number(note.createdAt || now),
          Number(note.updatedAt || note.createdAt || now),
          note.deletedAt != null ? Number(note.deletedAt) : null,
        ],
      );
    }

    await db.execute(
      `
        INSERT OR REPLACE INTO book_notes_index_meta (book_hash, indexed_at, note_count)
        VALUES (?, ?, ?)
      `,
      [book.hash, now, activeCount],
    );

    await db.execute('COMMIT');
  } catch (err) {
    await db.execute('ROLLBACK').catch(() => {});
    throw err;
  }
}

/**
 * Removes all indexed notes and index metadata for a deleted/purged book.
 */
export async function removeBookFromNotesIndex(
  db: DatabaseService,
  bookHash: string,
): Promise<void> {
  if (!bookHash) return;
  await db.execute('BEGIN');
  try {
    await db.execute('DELETE FROM book_notes_index WHERE book_hash = ?', [bookHash]);
    await db.execute('DELETE FROM book_notes_index_meta WHERE book_hash = ?', [bookHash]);
    await db.execute('COMMIT');
  } catch (err) {
    await db.execute('ROLLBACK').catch(() => {});
    throw err;
  }
}

/**
 * Incrementally indexes books that are not yet present in `book_notes_index_meta`,
 * reading `Books/<hash>/config.json` with bounded concurrency and writing serially
 * to SQLite. Also prunes books that have been deleted from the library.
 *
 * Returns the number of newly indexed books.
 */
export async function backfillNotesIndexIfNeeded(
  db: DatabaseService,
  appService: Pick<AppService, 'loadBookConfig'>,
  books: Book[],
  settings: SystemSettings,
  onProgress?: (indexed: number, total: number) => void,
): Promise<number> {
  const existingMeta = await db.select<{ book_hash: string }>(
    'SELECT book_hash FROM book_notes_index_meta',
  );
  const indexedSet = new Set(existingMeta.map((row) => row.book_hash));

  const deletedHashes = new Set(books.filter((b) => !!b.deletedAt).map((b) => b.hash));
  const liveHashes = books.length > 0 ? new Set(books.filter((b) => !b.deletedAt).map((b) => b.hash)) : null;
  for (const hash of indexedSet) {
    if (deletedHashes.has(hash) || (liveHashes !== null && !liveHashes.has(hash))) {
      await removeBookFromNotesIndex(db, hash);
      indexedSet.delete(hash);
    }
  }

  const pendingBooks = books.filter((b) => !b.deletedAt && !indexedSet.has(b.hash));
  if (pendingBooks.length === 0) return 0;

  let completed = 0;
  onProgress?.(0, pendingBooks.length);

  // Process in bounded batches: load configs concurrently, write to SQLite serially.
  const batchSize = BACKFILL_READ_CONCURRENCY;
  for (let i = 0; i < pendingBooks.length; i += batchSize) {
    const batch = pendingBooks.slice(i, i + batchSize);
    const loaded: Array<{ book: Book; booknotes: BookNote[] }> = [];

    await runWithConcurrency(batch, BACKFILL_READ_CONCURRENCY, async (book) => {
      try {
        const config = await appService.loadBookConfig(book, settings);
        loaded.push({ book, booknotes: config.booknotes ?? [] });
      } catch {
        // Missing or unreadable config.json (e.g. not yet opened) -> mark indexed with 0 notes.
        loaded.push({ book, booknotes: [] });
      }
    });

    for (const item of loaded) {
      await upsertBookNotesIndex(db, item.book, item.booknotes);
      completed += 1;
      onProgress?.(completed, pendingBooks.length);
    }
  }

  return completed;
}

/**
 * Queries active (non-deleted) global highlights and notes with search,
 * case-insensitive color filtering, kind/style/book filters, and ordering.
 */
export async function queryGlobalNotes(
  db: DatabaseService,
  filter: GlobalNotesFilter = {},
): Promise<IndexedBookNote[]> {
  const conditions: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];

  const trimmedQuery = filter.query?.trim().toLowerCase();
  if (trimmedQuery) {
    const like = `%${escapeLikePattern(trimmedQuery)}%`;
    conditions.push(
      `(LOWER(text) LIKE ? ESCAPE '\\' OR LOWER(note) LIKE ? ESCAPE '\\' OR LOWER(book_title) LIKE ? ESCAPE '\\' OR LOWER(book_author) LIKE ? ESCAPE '\\')`,
    );
    params.push(like, like, like, like);
  }

  if (filter.colors && filter.colors.length > 0) {
    const normalizedColors = Array.from(
      new Set(filter.colors.map((c) => c.trim().toLowerCase()).filter(Boolean)),
    );
    if (normalizedColors.length > 0) {
      conditions.push(`LOWER(color) IN (${normalizedColors.map(() => '?').join(', ')})`);
      params.push(...normalizedColors);
    }
  }

  if (filter.kind === 'notes') {
    conditions.push(`TRIM(note) != ''`);
  }

  if (filter.styles && filter.styles.length > 0) {
    const normalizedStyles = Array.from(
      new Set(filter.styles.map((s) => s.trim().toLowerCase()).filter(Boolean)),
    );
    if (normalizedStyles.length > 0) {
      conditions.push(`LOWER(style) IN (${normalizedStyles.map(() => '?').join(', ')})`);
      params.push(...normalizedStyles);
    }
  }

  if (filter.bookHash) {
    conditions.push('book_hash = ?');
    params.push(filter.bookHash);
  }

  const orderBy = filter.groupByBook
    ? 'ORDER BY LOWER(book_title) ASC, book_hash ASC, updated_at DESC, created_at DESC'
    : 'ORDER BY updated_at DESC, created_at DESC';

  let limitClause = '';
  if (typeof filter.limit === 'number' && filter.limit > 0) {
    limitClause = ' LIMIT ?';
    params.push(filter.limit);
    if (typeof filter.offset === 'number' && filter.offset > 0) {
      limitClause += ' OFFSET ?';
      params.push(filter.offset);
    }
  }

  const sql = `
    SELECT
      note_id, book_hash, book_title, book_author, cfi,
      text, note, color, style, chapter,
      created_at, updated_at, deleted_at
    FROM book_notes_index
    WHERE ${conditions.join(' AND ')}
    ${orderBy}${limitClause}
  `;

  const rows = await db.select<NoteRow>(sql, params);
  return rows.map(mapRowToIndexedNote);
}

/**
 * Returns aggregate counts for colors, styles, and books across all active notes.
 */
export async function getGlobalNoteFacets(db: DatabaseService): Promise<GlobalNoteFacets> {
  const [totals] = await db.select<{ total: number; with_notes: number | null }>(
    `
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN TRIM(note) != '' THEN 1 ELSE 0 END) AS with_notes
      FROM book_notes_index
      WHERE deleted_at IS NULL
    `,
  );

  const colorRows = await db.select<{ color: string; count: number }>(
    `
      SELECT LOWER(color) AS color, COUNT(*) AS count
      FROM book_notes_index
      WHERE deleted_at IS NULL
      GROUP BY LOWER(color)
      ORDER BY count DESC, color ASC
    `,
  );

  const styleRows = await db.select<{ style: string; count: number }>(
    `
      SELECT LOWER(style) AS style, COUNT(*) AS count
      FROM book_notes_index
      WHERE deleted_at IS NULL
      GROUP BY LOWER(style)
      ORDER BY count DESC, style ASC
    `,
  );

  const bookRows = await db.select<{
    book_hash: string;
    book_title: string;
    book_author: string;
    count: number;
  }>(
    `
      SELECT book_hash, book_title, book_author, COUNT(*) AS count
      FROM book_notes_index
      WHERE deleted_at IS NULL
      GROUP BY book_hash, book_title, book_author
      ORDER BY LOWER(book_title) ASC
    `,
  );

  return {
    total: Number(totals?.total ?? 0),
    withNotes: Number(totals?.with_notes ?? 0),
    colors: colorRows.map((row) => ({
      color: row.color,
      count: Number(row.count),
    })),
    styles: styleRows.map((row) => ({
      style: row.style,
      count: Number(row.count),
    })),
    books: bookRows.map((row) => ({
      bookHash: row.book_hash,
      bookTitle: row.book_title,
      bookAuthor: row.book_author,
      count: Number(row.count),
    })),
  };
}

// Coalesce rapid background saves per bookHash and skip unchanged notes on page turns.
const pendingBackgroundSaves = new Map<
  string,
  { book: Pick<Book, 'hash' | 'title' | 'author'>; booknotes: BookNote[]; signature: string }
>();
const scheduledBackgroundHashes = new Set<string>();
const lastIndexedSignatures = new Map<string, string>();

const computeBookNotesSignature = (
  book: Pick<Book, 'hash' | 'title' | 'author'>,
  booknotes: BookNote[],
): string => {
  const parts: string[] = [book.title || '', book.author || ''];
  for (const note of booknotes) {
    if (!isIndexableBookNote(note)) continue;
    parts.push(
      `${note.id}:${note.updatedAt ?? 0}:${note.deletedAt ?? ''}:${note.color ?? ''}:${note.style ?? ''}:${note.text?.length ?? 0}:${note.note?.length ?? 0}`,
    );
  }
  return parts.join('|');
};

/**
 * Non-blocking best-effort background index update called from `saveBookConfig`.
 */
export function indexBookNotesInBackground(
  appService: Pick<AppService, 'openDatabase'>,
  book: Pick<Book, 'hash' | 'title' | 'author'>,
  booknotes: BookNote[],
): void {
  if (!book?.hash || typeof appService.openDatabase !== 'function') return;
  const signature = computeBookNotesSignature(book, booknotes);
  if (lastIndexedSignatures.get(book.hash) === signature && !pendingBackgroundSaves.has(book.hash)) {
    return;
  }
  pendingBackgroundSaves.set(book.hash, { book, booknotes, signature });
  if (scheduledBackgroundHashes.has(book.hash)) return;
  scheduledBackgroundHashes.add(book.hash);

  void Promise.resolve().then(async () => {
    const payload = pendingBackgroundSaves.get(book.hash);
    pendingBackgroundSaves.delete(book.hash);
    scheduledBackgroundHashes.delete(book.hash);
    if (!payload) return;
    if (lastIndexedSignatures.get(book.hash) === payload.signature) return;
    try {
      await withNotesIndexDb(appService, (db) =>
        upsertBookNotesIndex(db, payload.book, payload.booknotes),
      );
      lastIndexedSignatures.set(book.hash, payload.signature);
    } catch (err) {
      console.warn('Failed to index book notes in background:', err);
    }
  });
}

/**
 * Non-blocking best-effort removal when a book is deleted or purged.
 */
export function removeBookFromNotesIndexInBackground(
  appService: Pick<AppService, 'openDatabase'>,
  bookHash: string,
): void {
  if (!bookHash || typeof appService.openDatabase !== 'function') return;
  pendingBackgroundSaves.delete(bookHash);
  lastIndexedSignatures.delete(bookHash);
  void withNotesIndexDb(appService, (db) => removeBookFromNotesIndex(db, bookHash)).catch((err) => {
    console.warn('Failed to remove book from notes index:', err);
  });
}
