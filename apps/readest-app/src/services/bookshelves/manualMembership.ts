import type { BookshelfDefinition } from '@/types/bookshelf';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import { createManualBookshelf, insertBookshelf, isBuiltinBookshelf } from './definitions';
import { readBookshelves } from './state';
import { saveBookshelfDraft } from './persistence';

const uniqueHashes = (hashes: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hash of hashes) {
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    out.push(hash);
  }
  return out;
};

const sameList = (a: string[] | undefined, b: string[]): boolean => {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== b[i]) return false;
  }
  return true;
};

const addHashesToList = (current: string[] | undefined, toAdd: string[]): string[] => {
  const next = uniqueHashes(current ?? []);
  const existing = new Set(next);
  for (const hash of toAdd) {
    if (!existing.has(hash)) {
      existing.add(hash);
      next.push(hash);
    }
  }
  return next;
};

const removeHashesFromList = (current: string[] | undefined, toRemove: Set<string>): string[] =>
  uniqueHashes(current ?? []).filter((hash) => !toRemove.has(hash));

/**
 * Pure helper: assigns `bookHashes` to `targetShelfIds` across the set of
 * `allManualShelfIds`, leaving non-manual shelves and unmanaged manual shelves
 * (e.g. untouched indeterminate shelves in a multi-book dialog) unchanged.
 */
export const computeSetBookManualShelves = (
  shelves: BookshelfDefinition[],
  bookHashes: string[],
  targetShelfIds: string[],
  allManualShelfIds: string[],
): BookshelfDefinition[] => {
  const hashes = uniqueHashes(bookHashes);
  if (hashes.length === 0 || allManualShelfIds.length === 0) return shelves;

  const targetSet = new Set(targetShelfIds);
  const managedSet = new Set(allManualShelfIds);
  const removeSet = new Set(hashes);

  return shelves.map((shelf) => {
    if (!shelf.manual || !managedSet.has(shelf.id)) return shelf;
    const nextHashes = targetSet.has(shelf.id)
      ? addHashesToList(shelf.bookHashes, hashes)
      : removeHashesFromList(shelf.bookHashes, removeSet);
    if (sameList(shelf.bookHashes, nextHashes)) return shelf;
    return { ...shelf, bookHashes: nextHashes };
  });
};

/**
 * Pure helper: adds `bookHashes` to a single manual shelf.
 */
export const computeAddBooksToManualShelf = (
  shelves: BookshelfDefinition[],
  shelfId: string,
  bookHashes: string[],
): BookshelfDefinition[] => {
  const hashes = uniqueHashes(bookHashes);
  if (hashes.length === 0) return shelves;

  return shelves.map((shelf) => {
    if (shelf.id !== shelfId || !shelf.manual) return shelf;
    const nextHashes = addHashesToList(shelf.bookHashes, hashes);
    if (sameList(shelf.bookHashes, nextHashes)) return shelf;
    return { ...shelf, bookHashes: nextHashes };
  });
};

/**
 * Pure helper: removes `bookHashes` ONLY from the specified manual shelf.
 * The books remain in All Books (`default`) and any other shelves.
 */
export const computeRemoveBooksFromManualShelf = (
  shelves: BookshelfDefinition[],
  shelfId: string,
  bookHashes: string[],
): BookshelfDefinition[] => {
  const removeSet = new Set(uniqueHashes(bookHashes));
  if (removeSet.size === 0) return shelves;

  return shelves.map((shelf) => {
    if (shelf.id !== shelfId || !shelf.manual) return shelf;
    const nextHashes = removeHashesFromList(shelf.bookHashes, removeSet);
    if (sameList(shelf.bookHashes, nextHashes)) return shelf;
    return { ...shelf, bookHashes: nextHashes };
  });
};

/**
 * Pure helper: removes `bookHashes` from ALL manual shelves (used when books
 * are permanently deleted from the library).
 */
export const computePurgeBookFromAllManualShelves = (
  shelves: BookshelfDefinition[],
  bookHashes: string[],
): BookshelfDefinition[] => {
  const removeSet = new Set(uniqueHashes(bookHashes));
  if (removeSet.size === 0) return shelves;

  return shelves.map((shelf) => {
    if (!shelf.manual || !shelf.bookHashes?.length) return shelf;
    const nextHashes = removeHashesFromList(shelf.bookHashes, removeSet);
    if (sameList(shelf.bookHashes, nextHashes)) return shelf;
    return { ...shelf, bookHashes: nextHashes };
  });
};

const hasChanged = (base: BookshelfDefinition[], next: BookshelfDefinition[]): boolean =>
  base.length !== next.length || base.some((shelf, i) => shelf !== next[i]);

/**
 * Updates `bookHashes` across manual shelves in `allManualShelfIds` so they
 * belong to `targetShelfIds` and persists via `saveBookshelfDraft`.
 */
export const setBookManualShelves = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  bookHashes: string[],
  targetShelfIds: string[],
  allManualShelfIds: string[],
): Promise<BookshelfDefinition[]> => {
  const base = readBookshelves(settings);
  const next = computeSetBookManualShelves(base, bookHashes, targetShelfIds, allManualShelfIds);
  if (hasChanged(base, next)) {
    await saveBookshelfDraft(envConfig, base, next);
  }
  return next;
};

/**
 * Adds `bookHashes` to a specific manual shelf and persists via `saveBookshelfDraft`.
 */
export const addBooksToManualShelf = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  shelfId: string,
  bookHashes: string[],
): Promise<BookshelfDefinition[]> => {
  const base = readBookshelves(settings);
  const next = computeAddBooksToManualShelf(base, shelfId, bookHashes);
  if (hasChanged(base, next)) {
    await saveBookshelfDraft(envConfig, base, next);
  }
  return next;
};

/**
 * Removes `bookHashes` ONLY from `shelfId` (books stay in Library / All Books / other shelves)
 * and persists via `saveBookshelfDraft`.
 */
export const removeBooksFromManualShelf = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  shelfId: string,
  bookHashes: string[],
): Promise<BookshelfDefinition[]> => {
  const base = readBookshelves(settings);
  const next = computeRemoveBooksFromManualShelf(base, shelfId, bookHashes);
  if (hasChanged(base, next)) {
    await saveBookshelfDraft(envConfig, base, next);
  }
  return next;
};

/**
 * Purges `bookHashes` from every manual shelf (called when books are permanently
 * deleted from the library) and persists via `saveBookshelfDraft`.
 */
export const purgeBookFromAllManualShelves = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  bookHashes: string[],
): Promise<BookshelfDefinition[]> => {
  const base = readBookshelves(settings);
  const next = computePurgeBookFromAllManualShelves(base, bookHashes);
  if (hasChanged(base, next)) {
    await saveBookshelfDraft(envConfig, base, next);
  }
  return next;
};

/**
 * Creates a new empty manual bookshelf and persists it immediately via `saveBookshelfDraft`.
 */
export const createManualBookshelfAndSave = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  name: string,
  initialBookHashes: string[] = [],
): Promise<BookshelfDefinition | null> => {
  const trimmed = name.trim().slice(0, 120);
  if (!trimmed) return null;
  const base = readBookshelves(settings);
  const shelf: BookshelfDefinition = {
    ...createManualBookshelf(trimmed),
    bookHashes: uniqueHashes(initialBookHashes),
  };
  const next = insertBookshelf(base, shelf);
  await saveBookshelfDraft(envConfig, base, next);
  return shelf;
};

/**
 * Deletes a user-created (non-builtin) bookshelf and persists the deletion tombstone
 * via `saveBookshelfDraft`. Books remain untouched in the library.
 */
export const deleteCustomBookshelfAndSave = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  shelfId: string,
): Promise<boolean> => {
  if (!shelfId || isBuiltinBookshelf(shelfId)) return false;
  const base = readBookshelves(settings);
  const next = base.filter((shelf) => shelf.id !== shelfId);
  if (next.length === base.length) return false;
  await saveBookshelfDraft(envConfig, base, next);
  return true;
};
