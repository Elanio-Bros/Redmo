import type { BookshelfDefinition } from '@/types/bookshelf';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import {
  createManualBookshelf,
  DEFAULT_BOOKSHELF_ID,
  insertBookshelf,
  isBuiltinBookshelf,
} from './definitions';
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
 * `allManagedShelfIds` (which may include `DEFAULT_BOOKSHELF_ID` and any manual
 * shelves), leaving unmanaged shelves (e.g. untouched indeterminate shelves in
 * a multi-book dialog) unchanged.
 *
 * Guard: never leaves a book in 0 shelves across `default` + manual shelves.
 */
export const computeSetBookManualShelves = (
  shelves: BookshelfDefinition[],
  bookHashes: string[],
  targetShelfIds: string[],
  allManagedShelfIds: string[],
): BookshelfDefinition[] => {
  const hashes = uniqueHashes(bookHashes);
  if (hashes.length === 0 || allManagedShelfIds.length === 0) return shelves;

  const targetSet = new Set(targetShelfIds);
  const managedSet = new Set(allManagedShelfIds);

  const defaultShelf = shelves.find((s) => s.id === DEFAULT_BOOKSHELF_ID);
  const defaultExcludedSet = new Set(defaultShelf?.excludedBookHashes ?? []);
  const manualShelves = shelves.filter((s) => s.manual);

  // Only apply changes to hashes that will still belong to >= 1 shelf after update.
  const allowedHashes = hashes.filter((hash) => {
    const inDefault = defaultShelf
      ? managedSet.has(DEFAULT_BOOKSHELF_ID)
        ? targetSet.has(DEFAULT_BOOKSHELF_ID)
        : !defaultExcludedSet.has(hash)
      : false;
    if (inDefault) return true;
    return manualShelves.some((s) =>
      managedSet.has(s.id) ? targetSet.has(s.id) : (s.bookHashes ?? []).includes(hash),
    );
  });
  if (allowedHashes.length === 0) return shelves;

  const allowedSet = new Set(allowedHashes);

  return shelves.map((shelf) => {
    if (shelf.id === DEFAULT_BOOKSHELF_ID && managedSet.has(DEFAULT_BOOKSHELF_ID)) {
      const nextExcluded = targetSet.has(DEFAULT_BOOKSHELF_ID)
        ? removeHashesFromList(shelf.excludedBookHashes, allowedSet)
        : addHashesToList(shelf.excludedBookHashes, allowedHashes);
      if (sameList(shelf.excludedBookHashes, nextExcluded)) return shelf;
      return { ...shelf, excludedBookHashes: nextExcluded };
    }
    if (!shelf.manual || !managedSet.has(shelf.id)) return shelf;
    const nextHashes = targetSet.has(shelf.id)
      ? addHashesToList(shelf.bookHashes, allowedHashes)
      : removeHashesFromList(shelf.bookHashes, allowedSet);
    if (sameList(shelf.bookHashes, nextHashes)) return shelf;
    return { ...shelf, bookHashes: nextHashes };
  });
};

/**
 * Pure helper: adds `bookHashes` to a single manual shelf without modifying `default`.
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
 * Pure helper: assigns brand-new books imported directly into a manual shelf.
 * Adds `bookHashes` to `shelfId.bookHashes` AND excludes them from `default`
 * (`default.excludedBookHashes`) so they appear ONLY in that manual shelf.
 */
export const computeAssignImportedBooksToManualShelf = (
  shelves: BookshelfDefinition[],
  shelfId: string,
  bookHashes: string[],
): BookshelfDefinition[] => {
  const hashes = uniqueHashes(bookHashes);
  if (hashes.length === 0) return shelves;
  if (!shelves.some((s) => s.id === shelfId && s.manual)) return shelves;

  return shelves.map((shelf) => {
    if (shelf.id === shelfId && shelf.manual) {
      const nextHashes = addHashesToList(shelf.bookHashes, hashes);
      if (sameList(shelf.bookHashes, nextHashes)) return shelf;
      return { ...shelf, bookHashes: nextHashes };
    }
    if (shelf.id === DEFAULT_BOOKSHELF_ID) {
      const nextExcluded = addHashesToList(shelf.excludedBookHashes, hashes);
      if (sameList(shelf.excludedBookHashes, nextExcluded)) return shelf;
      return { ...shelf, excludedBookHashes: nextExcluded };
    }
    return shelf;
  });
};

/**
 * Pure helper: removes `bookHashes` ONLY from `shelfId` (works for BOTH manual
 * shelves and `DEFAULT_BOOKSHELF_ID`). Guard: only removes a book when it
 * belongs to at least one other shelf (`default` or another manual shelf).
 */
export const computeRemoveBooksFromManualShelf = (
  shelves: BookshelfDefinition[],
  shelfId: string,
  bookHashes: string[],
): BookshelfDefinition[] => {
  const hashes = uniqueHashes(bookHashes);
  if (hashes.length === 0) return shelves;

  const defaultShelf = shelves.find((s) => s.id === DEFAULT_BOOKSHELF_ID);
  const defaultExcludedSet = new Set(defaultShelf?.excludedBookHashes ?? []);
  const manualShelves = shelves.filter((s) => s.manual);

  if (shelfId === DEFAULT_BOOKSHELF_ID) {
    if (!defaultShelf) return shelves;
    const eligible = hashes.filter((hash) =>
      manualShelves.some((s) => (s.bookHashes ?? []).includes(hash)),
    );
    if (eligible.length === 0) return shelves;
    return shelves.map((shelf) => {
      if (shelf.id !== DEFAULT_BOOKSHELF_ID) return shelf;
      const nextExcluded = addHashesToList(shelf.excludedBookHashes, eligible);
      if (sameList(shelf.excludedBookHashes, nextExcluded)) return shelf;
      return { ...shelf, excludedBookHashes: nextExcluded };
    });
  }

  const targetManual = manualShelves.find((s) => s.id === shelfId);
  if (!targetManual) return shelves;

  const eligibleSet = new Set(
    hashes.filter((hash) => {
      const inDefault = !!defaultShelf && !defaultExcludedSet.has(hash);
      if (inDefault) return true;
      return manualShelves.some((s) => s.id !== shelfId && (s.bookHashes ?? []).includes(hash));
    }),
  );
  if (eligibleSet.size === 0) return shelves;

  return shelves.map((shelf) => {
    if (shelf.id !== shelfId || !shelf.manual) return shelf;
    const nextHashes = removeHashesFromList(shelf.bookHashes, eligibleSet);
    if (sameList(shelf.bookHashes, nextHashes)) return shelf;
    return { ...shelf, bookHashes: nextHashes };
  });
};

export const computeRemoveBooksFromShelf = computeRemoveBooksFromManualShelf;

/**
 * Pure helper: removes `bookHashes` from ALL manual shelves AND from
 * `excludedBookHashes` on any shelf (used when books are permanently deleted
 * from the library).
 */
export const computePurgeBookFromAllManualShelves = (
  shelves: BookshelfDefinition[],
  bookHashes: string[],
): BookshelfDefinition[] => {
  const removeSet = new Set(uniqueHashes(bookHashes));
  if (removeSet.size === 0) return shelves;

  return shelves.map((shelf) => {
    let changed = false;
    let next = shelf;
    if (shelf.manual && shelf.bookHashes?.length) {
      const nextHashes = removeHashesFromList(shelf.bookHashes, removeSet);
      if (!sameList(shelf.bookHashes, nextHashes)) {
        next = { ...next, bookHashes: nextHashes };
        changed = true;
      }
    }
    if (shelf.excludedBookHashes?.length) {
      const nextExcluded = removeHashesFromList(shelf.excludedBookHashes, removeSet);
      if (!sameList(shelf.excludedBookHashes, nextExcluded)) {
        next = { ...next, excludedBookHashes: nextExcluded };
        changed = true;
      }
    }
    return changed ? next : shelf;
  });
};

const hasChanged = (base: BookshelfDefinition[], next: BookshelfDefinition[]): boolean =>
  base.length !== next.length || base.some((shelf, i) => shelf !== next[i]);

/**
 * Updates `bookHashes` across shelves in `allManagedShelfIds` (`default` and/or
 * manual shelves) so they belong to `targetShelfIds` and persists via
 * `saveBookshelfDraft`.
 */
export const setBookManualShelves = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  bookHashes: string[],
  targetShelfIds: string[],
  allManagedShelfIds: string[],
): Promise<BookshelfDefinition[]> => {
  const base = readBookshelves(settings);
  const next = computeSetBookManualShelves(base, bookHashes, targetShelfIds, allManagedShelfIds);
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
 * Assigns brand-new books imported directly into a manual shelf (adds to
 * `shelfId.bookHashes` and excludes from `default`) and persists via
 * `saveBookshelfDraft`.
 */
export const assignImportedBooksToManualShelf = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  shelfId: string,
  bookHashes: string[],
): Promise<BookshelfDefinition[]> => {
  const base = readBookshelves(settings);
  const next = computeAssignImportedBooksToManualShelf(base, shelfId, bookHashes);
  if (hasChanged(base, next)) {
    await saveBookshelfDraft(envConfig, base, next);
  }
  return next;
};

/**
 * Removes `bookHashes` ONLY from `shelfId` (works for both manual shelves and
 * `default` when the book belongs to at least one other shelf) and persists via
 * `saveBookshelfDraft`.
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

export const removeBooksFromShelf = removeBooksFromManualShelf;

/**
 * Purges `bookHashes` from every manual shelf and `excludedBookHashes`
 * (called when books are permanently deleted from the library) and persists
 * via `saveBookshelfDraft`.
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
 * via `saveBookshelfDraft`. Any books that belonged ONLY to the deleted shelf are
 * restored to `default` (removed from `default.excludedBookHashes`) so no book is
 * ever orphaned.
 */
export const deleteCustomBookshelfAndSave = async (
  settings: Partial<SystemSettings>,
  envConfig: EnvConfigType,
  shelfId: string,
): Promise<boolean> => {
  if (!shelfId || isBuiltinBookshelf(shelfId)) return false;
  const base = readBookshelves(settings);
  const deletedShelf = base.find((shelf) => shelf.id === shelfId);
  if (!deletedShelf) return false;

  const remaining = base.filter((shelf) => shelf.id !== shelfId);
  const deletedHashes = deletedShelf.bookHashes ?? [];
  const stillInManual = new Set<string>();
  for (const shelf of remaining) {
    if (!shelf.manual) continue;
    for (const hash of shelf.bookHashes ?? []) stillInManual.add(hash);
  }
  const orphanedSet = new Set(deletedHashes.filter((h) => !stillInManual.has(h)));

  const next =
    orphanedSet.size > 0
      ? remaining.map((shelf) => {
          if (shelf.id !== DEFAULT_BOOKSHELF_ID || !shelf.excludedBookHashes?.length) return shelf;
          const nextExcluded = removeHashesFromList(shelf.excludedBookHashes, orphanedSet);
          if (sameList(shelf.excludedBookHashes, nextExcluded)) return shelf;
          return { ...shelf, excludedBookHashes: nextExcluded };
        })
      : remaining;

  await saveBookshelfDraft(envConfig, base, next);
  return true;
};
