// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { Book } from '@/types/book';
import {
  bookshelfSchema,
  createBookshelf,
  createManualBookshelf,
  DEFAULT_BOOKSHELF_ID,
  defaultBookshelves,
} from '@/services/bookshelves/definitions';
import {
  assignBookshelfOwnership,
  evaluateBookshelves,
  matchBookshelves,
} from '@/services/bookshelves/evaluate';
import {
  computeAddBooksToManualShelf,
  computePurgeBookFromAllManualShelves,
  computeRemoveBooksFromManualShelf,
  computeSetBookManualShelves,
} from '@/services/bookshelves/manualMembership';

const makeBook = (overrides: Partial<Book> & { hash: string; title: string }): Book => ({
  format: 'EPUB',
  author: 'Author',
  createdAt: 1000,
  updatedAt: 2000,
  downloadedAt: 1000,
  ...overrides,
});

const book1 = makeBook({ hash: 'a'.repeat(32), title: 'Dune', author: 'Frank Herbert' });
const book2 = makeBook({ hash: 'b'.repeat(32), title: 'Foundation', author: 'Isaac Asimov' });
const book3 = makeBook({
  hash: 'c'.repeat(32),
  title: 'Project Hail Mary',
  author: 'Andy Weir',
  readingStatus: 'finished',
});
const allBooks = [book1, book2, book3];

describe('Manual Bookshelves (Moon+ Reader style, Option A)', () => {
  it('starts a new manual shelf empty with 0 books (does not pull books from other shelves)', () => {
    const manualShelf = createManualBookshelf('Favorites', '11111111-1111-4111-8111-111111111111');
    expect(bookshelfSchema.safeParse(manualShelf).success).toBe(true);
    expect(manualShelf.manual).toBe(true);
    expect(manualShelf.bookHashes).toEqual([]);
    expect(manualShelf.exclusive).toBe(false);
    expect(manualShelf.includeExclusiveBooks).toBe(true);

    const shelves = [...defaultBookshelves({}), manualShelf];
    const matches = matchBookshelves(allBooks, shelves);
    const evaluated = evaluateBookshelves(allBooks, shelves, '', undefined, matches);

    const favResult = evaluated.find((r) => r.definition.id === manualShelf.id);
    const defaultResult = evaluated.find((r) => r.definition.id === DEFAULT_BOOKSHELF_ID);

    expect(favResult?.books).toEqual([]);
    expect(defaultResult?.books.map((b) => b.hash).sort()).toEqual(
      allBooks.map((b) => b.hash).sort(),
    );
  });

  it('keeps a book in default (All Books) and allows belonging to Shelf A and Shelf B simultaneously (Option A)', () => {
    const shelfA = createManualBookshelf('Sci-Fi', '11111111-1111-4111-8111-111111111111');
    const shelfB = createManualBookshelf('Must Read', '22222222-2222-4222-8222-222222222222');

    let shelves = [...defaultBookshelves({}), shelfA, shelfB];
    shelves = computeAddBooksToManualShelf(shelves, shelfA.id, [book1.hash, book2.hash]);
    shelves = computeAddBooksToManualShelf(shelves, shelfB.id, [book1.hash]);

    const matches = matchBookshelves(allBooks, shelves);
    const owners = assignBookshelfOwnership(shelves, matches);
    const evaluated = evaluateBookshelves(allBooks, shelves, '', undefined, matches, owners);

    const resDefault = evaluated.find((r) => r.definition.id === DEFAULT_BOOKSHELF_ID)!;
    const resA = evaluated.find((r) => r.definition.id === shelfA.id)!;
    const resB = evaluated.find((r) => r.definition.id === shelfB.id)!;

    // Book 1 is simultaneously in default, Shelf A, and Shelf B
    expect(resDefault.books.map((b) => b.hash)).toContain(book1.hash);
    expect(resA.books.map((b) => b.hash).sort()).toEqual([book1.hash, book2.hash].sort());
    expect(resB.books.map((b) => b.hash)).toEqual([book1.hash]);
  });

  it('removes a book ONLY from Shelf A while keeping it in default and Shelf B', () => {
    const shelfA = createManualBookshelf('Sci-Fi', '11111111-1111-4111-8111-111111111111');
    const shelfB = createManualBookshelf('Must Read', '22222222-2222-4222-8222-222222222222');

    let shelves = [...defaultBookshelves({}), shelfA, shelfB];
    shelves = computeAddBooksToManualShelf(shelves, shelfA.id, [book1.hash, book2.hash]);
    shelves = computeAddBooksToManualShelf(shelves, shelfB.id, [book1.hash]);

    // Remove book1 ONLY from Shelf A
    shelves = computeRemoveBooksFromManualShelf(shelves, shelfA.id, [book1.hash]);

    const evaluated = evaluateBookshelves(allBooks, shelves);
    const resDefault = evaluated.find((r) => r.definition.id === DEFAULT_BOOKSHELF_ID)!;
    const resA = evaluated.find((r) => r.definition.id === shelfA.id)!;
    const resB = evaluated.find((r) => r.definition.id === shelfB.id)!;

    expect(resA.books.map((b) => b.hash)).toEqual([book2.hash]);
    expect(resB.books.map((b) => b.hash)).toEqual([book1.hash]);
    expect(resDefault.books.map((b) => b.hash)).toContain(book1.hash);
  });

  it('removes a deleted book from everywhere including all manual shelves', () => {
    const shelfA = createManualBookshelf('Sci-Fi', '11111111-1111-4111-8111-111111111111');
    const shelfB = createManualBookshelf('Must Read', '22222222-2222-4222-8222-222222222222');

    let shelves = [...defaultBookshelves({}), shelfA, shelfB];
    shelves = computeAddBooksToManualShelf(shelves, shelfA.id, [book1.hash, book2.hash]);
    shelves = computeAddBooksToManualShelf(shelves, shelfB.id, [book1.hash]);

    // 1. Even before purging hashes, a soft-deleted book (deletedAt set) never matches
    const booksWithDeleted = allBooks.map((b) =>
      b.hash === book1.hash ? { ...b, deletedAt: Date.now() } : b,
    );
    const evalSoftDeleted = evaluateBookshelves(booksWithDeleted, shelves);
    for (const res of evalSoftDeleted) {
      expect(res.books.map((b) => b.hash)).not.toContain(book1.hash);
    }

    // 2. Purging removes the book hash from every manual shelf definition
    const purged = computePurgeBookFromAllManualShelves(shelves, [book1.hash]);
    const purgedA = purged.find((s) => s.id === shelfA.id)!;
    const purgedB = purged.find((s) => s.id === shelfB.id)!;
    expect(purgedA.bookHashes).toEqual([book2.hash]);
    expect(purgedB.bookHashes).toEqual([]);
  });

  it('preserves untouched indeterminate shelves in computeSetBookManualShelves and deduplicates hashes', () => {
    const shelfA = {
      ...createManualBookshelf('Shelf A', '11111111-1111-4111-8111-111111111111'),
      bookHashes: [book1.hash],
    };
    const shelfB = {
      ...createManualBookshelf('Shelf B', '22222222-2222-4222-8222-222222222222'),
      bookHashes: [book1.hash],
    };
    const shelfC = createManualBookshelf('Shelf C', '33333333-3333-4333-8333-333333333333');

    const shelves = [...defaultBookshelves({}), shelfA, shelfB, shelfC];

    // Manage [book1, book2]:
    // - shelfA is indeterminate (not included in allManualShelfIds -> stays untouched!)
    // - shelfB is unchecked (in allManualShelfIds, not in targetShelfIds -> both removed)
    // - shelfC is checked (in both -> both added, deduplicated)
    const updated = computeSetBookManualShelves(
      shelves,
      [book1.hash, book2.hash, book1.hash],
      [shelfC.id],
      [shelfB.id, shelfC.id],
    );

    expect(updated.find((s) => s.id === shelfA.id)!.bookHashes).toEqual([book1.hash]);
    expect(updated.find((s) => s.id === shelfB.id)!.bookHashes).toEqual([]);
    expect(updated.find((s) => s.id === shelfC.id)!.bookHashes).toEqual([book1.hash, book2.hash]);
  });

  it('continues to evaluate smart shelves with filter rules unchanged', () => {
    const smartShelf = {
      ...createBookshelf('Asimov', '44444444-4444-4444-8444-444444444444'),
      filters: {
        type: 'group' as const,
        match: 'all' as const,
        children: [
          {
            type: 'rule' as const,
            field: 'author',
            kind: 'text' as const,
            operator: 'contains' as const,
            value: 'asimov',
          },
        ],
      },
    };
    const manualShelf = createManualBookshelf('Empty Manual', '55555555-5555-4555-8555-555555555555');

    const shelves = [...defaultBookshelves({}), smartShelf, manualShelf];
    const evaluated = evaluateBookshelves(allBooks, shelves);

    const smartResult = evaluated.find((r) => r.definition.id === smartShelf.id)!;
    const manualResult = evaluated.find((r) => r.definition.id === manualShelf.id)!;

    expect(smartResult.books.map((b) => b.hash)).toEqual([book2.hash]);
    expect(manualResult.books).toEqual([]);
  });
});
