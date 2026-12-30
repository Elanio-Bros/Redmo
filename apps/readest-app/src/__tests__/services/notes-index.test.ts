// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book, BookConfig, BookNote } from '@/types/book';
import type { DatabaseService } from '@/types/database';
import type { SystemSettings } from '@/types/settings';
import { NodeDatabaseService } from '@/services/database/nodeDatabaseService';
import { migrate } from '@/services/database/migrate';
import { getMigrations } from '@/services/database/migrations';
import {
  backfillNotesIndexIfNeeded,
  getGlobalNoteFacets,
  NOTES_INDEX_SCHEMA,
  queryGlobalNotes,
  removeBookFromNotesIndex,
  upsertBookNotesIndex,
} from '@/services/database/notesIndex';

const makeBook = (overrides: Partial<Book> = {}): Book =>
  ({
    hash: 'book-1',
    format: 'EPUB',
    title: 'Dune',
    author: 'Frank Herbert',
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  }) as Book;

const makeNote = (overrides: Partial<BookNote> = {}): BookNote => ({
  id: 'note-1',
  type: 'annotation',
  cfi: 'epubcfi(/6/2!/4/2/1:0)',
  text: 'Fear is the mind-killer.',
  note: '',
  color: 'yellow',
  style: 'highlight',
  createdAt: 1000,
  updatedAt: 2000,
  ...overrides,
});

describe('notesIndex (SQLite local global notes index)', () => {
  let db: DatabaseService;

  beforeEach(async () => {
    db = await NodeDatabaseService.open(':memory:');
    await migrate(db, getMigrations(NOTES_INDEX_SCHEMA));
  });

  afterEach(async () => {
    await db.close();
  });

  it('upserts notes, ignores non-indexable types, and removes dropped notes', async () => {
    const book = makeBook();
    await upsertBookNotesIndex(db, book, [
      makeNote({ id: 'n1', text: 'First highlight', color: '#FF8800', updatedAt: 3000 }),
      makeNote({ id: 'n2', text: 'Second highlight', note: 'Great line', color: 'blue', updatedAt: 4000 }),
      makeNote({ id: 'bm1', type: 'bookmark', text: 'Bookmark label' }),
      makeNote({ id: 'form1', type: 'form', text: 'Form answer' }),
    ]);

    let results = await queryGlobalNotes(db);
    expect(results).toHaveLength(2);
    expect(results.map((r) => r.noteId)).toEqual(['n2', 'n1']);
    expect(results[1]!.color).toBe('#ff8800');

    // Update n1 and drop n2 from booknotes
    await upsertBookNotesIndex(db, book, [
      makeNote({ id: 'n1', text: 'Updated highlight', note: 'Edited note', color: '#ff8800', updatedAt: 5000 }),
    ]);

    results = await queryGlobalNotes(db);
    expect(results).toHaveLength(1);
    expect(results[0]!.noteId).toBe('n1');
    expect(results[0]!.text).toBe('Updated highlight');
    expect(results[0]!.note).toBe('Edited note');
  });

  it('excludes tombstoned (deletedAt) notes from queries and facets', async () => {
    const book = makeBook();
    await upsertBookNotesIndex(db, book, [
      makeNote({ id: 'active', text: 'Still here', updatedAt: 2000 }),
      makeNote({ id: 'tombstone', text: 'Deleted note', deletedAt: 3000, updatedAt: 3000 }),
    ]);

    const results = await queryGlobalNotes(db);
    expect(results).toHaveLength(1);
    expect(results[0]!.noteId).toBe('active');

    const facets = await getGlobalNoteFacets(db);
    expect(facets.total).toBe(1);
  });

  it('filters by search query (text, note, title, author) including LIKE wildcards', async () => {
    await upsertBookNotesIndex(db, makeBook({ hash: 'b1', title: 'Dune', author: 'Frank Herbert' }), [
      makeNote({ id: 'n1', text: 'Fear is the mind-killer', note: '100% iconic', updatedAt: 1000 }),
    ]);
    await upsertBookNotesIndex(db, makeBook({ hash: 'b2', title: 'Foundation', author: 'Isaac Asimov' }), [
      makeNote({ id: 'n2', text: 'Violence is the last refuge', note: 'Salvor Hardin', updatedAt: 2000 }),
    ]);

    expect((await queryGlobalNotes(db, { query: 'mind-killer' })).map((r) => r.noteId)).toEqual(['n1']);
    expect((await queryGlobalNotes(db, { query: 'salvor' })).map((r) => r.noteId)).toEqual(['n2']);
    expect((await queryGlobalNotes(db, { query: 'asimov' })).map((r) => r.noteId)).toEqual(['n2']);
    expect((await queryGlobalNotes(db, { query: '100%' })).map((r) => r.noteId)).toEqual(['n1']);
    expect(await queryGlobalNotes(db, { query: '100x' })).toHaveLength(0);
  });

  it('filters by exact hex color case-insensitively, kind, style, bookHash, and grouping', async () => {
    await upsertBookNotesIndex(db, makeBook({ hash: 'b2', title: 'Zebra Book', author: 'Author Z' }), [
      makeNote({ id: 'z1', color: '#a1b2c3', style: 'underline', note: 'Has note', updatedAt: 5000 }),
      makeNote({ id: 'z2', color: 'yellow', style: 'highlight', note: '', updatedAt: 2000 }),
    ]);
    await upsertBookNotesIndex(db, makeBook({ hash: 'b1', title: 'Alpha Book', author: 'Author A' }), [
      makeNote({ id: 'a1', color: '#A1B2C3', style: 'squiggly', note: '', updatedAt: 3000 }),
    ]);

    // Case-insensitive hex color filter
    const hexFiltered = await queryGlobalNotes(db, { colors: ['#A1B2C3'] });
    expect(hexFiltered.map((r) => r.noteId)).toEqual(['z1', 'a1']);

    // Kind = notes
    const notesOnly = await queryGlobalNotes(db, { kind: 'notes' });
    expect(notesOnly.map((r) => r.noteId)).toEqual(['z1']);

    // Style filter
    const squigglyOnly = await queryGlobalNotes(db, { styles: ['squiggly'] });
    expect(squigglyOnly.map((r) => r.noteId)).toEqual(['a1']);

    // Book filter
    const bookFiltered = await queryGlobalNotes(db, { bookHash: 'b1' });
    expect(bookFiltered.map((r) => r.noteId)).toEqual(['a1']);

    // Group by book orders by title ascending, then updated_at DESC
    const grouped = await queryGlobalNotes(db, { groupByBook: true });
    expect(grouped.map((r) => r.noteId)).toEqual(['a1', 'z1', 'z2']);

    // Facets aggregate accurately
    const facets = await getGlobalNoteFacets(db);
    expect(facets.total).toBe(3);
    expect(facets.withNotes).toBe(1);
    expect(facets.colors).toEqual([
      { color: '#a1b2c3', count: 2 },
      { color: 'yellow', count: 1 },
    ]);
    expect(facets.books.map((b) => ({ hash: b.bookHash, count: b.count }))).toEqual([
      { hash: 'b1', count: 1 },
      { hash: 'b2', count: 2 },
    ]);
  });

  it('removes all notes for a book on removeBookFromNotesIndex', async () => {
    await upsertBookNotesIndex(db, makeBook({ hash: 'b1', title: 'Book 1' }), [
      makeNote({ id: 'n1', text: 'One' }),
    ]);
    await upsertBookNotesIndex(db, makeBook({ hash: 'b2', title: 'Book 2' }), [
      makeNote({ id: 'n2', text: 'Two' }),
    ]);

    await removeBookFromNotesIndex(db, 'b1');

    const results = await queryGlobalNotes(db);
    expect(results.map((r) => r.noteId)).toEqual(['n2']);
  });

  it('backfills only unindexed non-deleted books and prunes deleted books', async () => {
    const book1 = makeBook({ hash: 'b1', title: 'Book 1' });
    const book2 = makeBook({ hash: 'b2', title: 'Book 2' });
    const deletedBook = makeBook({ hash: 'b3', title: 'Deleted Book', deletedAt: 9999 });

    // Pre-index deletedBook to verify backfill prunes it
    await upsertBookNotesIndex(db, deletedBook, [makeNote({ id: 'd1', text: 'Old note' })]);

    const loadBookConfig = vi.fn(async (book: Book): Promise<BookConfig> => {
      if (book.hash === 'b1') {
        return { booknotes: [makeNote({ id: 'n1', text: 'From book 1' })] } as BookConfig;
      }
      throw new Error('config.json not found');
    });

    const settings = {} as SystemSettings;
    const indexedFirstRun = await backfillNotesIndexIfNeeded(
      db,
      { loadBookConfig },
      [book1, book2, deletedBook],
      settings,
    );

    expect(indexedFirstRun).toBe(2);
    expect(loadBookConfig).toHaveBeenCalledTimes(2);

    const results = await queryGlobalNotes(db);
    expect(results.map((r) => r.noteId)).toEqual(['n1']);

    // Second run should skip already-indexed books (even book2 which had 0 notes / missing config)
    const indexedSecondRun = await backfillNotesIndexIfNeeded(
      db,
      { loadBookConfig },
      [book1, book2, deletedBook],
      settings,
    );
    expect(indexedSecondRun).toBe(0);
    expect(loadBookConfig).toHaveBeenCalledTimes(2);

    // Pruning a book completely absent from the library list
    await backfillNotesIndexIfNeeded(db, { loadBookConfig }, [book2], settings);
    expect(await queryGlobalNotes(db)).toHaveLength(0);
  });

  it('isolates identical note IDs across different books via composite primary key', async () => {
    const book1 = makeBook({ hash: 'b1', title: 'Book One' });
    const book2 = makeBook({ hash: 'b2', title: 'Book Two' });

    await upsertBookNotesIndex(db, book1, [makeNote({ id: 'shared-id', text: 'From book 1', updatedAt: 1000 })]);
    await upsertBookNotesIndex(db, book2, [makeNote({ id: 'shared-id', text: 'From book 2', updatedAt: 2000 })]);

    let results = await queryGlobalNotes(db);
    expect(results).toHaveLength(2);
    expect(results.map((r) => `${r.bookHash}:${r.noteId}`)).toEqual(['b2:shared-id', 'b1:shared-id']);

    // Removing shared-id from book1 must leave book2's note intact
    await upsertBookNotesIndex(db, book1, []);
    results = await queryGlobalNotes(db);
    expect(results).toHaveLength(1);
    expect(results[0]!.bookHash).toBe('b2');
    expect(results[0]!.text).toBe('From book 2');
  });
});
