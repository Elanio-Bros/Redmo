import type { BookshelfDefinition, BookshelfSort } from '@/types/bookshelf';
import {
  LibrarySortByType,
  type LibraryMetadataSortByType,
  type LibrarySortCriterion,
  type SystemSettings,
} from '@/types/settings';
import {
  ensureLibraryGroupByType,
  ensureLibrarySortByType,
  ensureLibrarySecondarySortByType,
  resolveEffectivePrimarySort,
  resolveEffectiveSecondarySort,
} from '@/app/library/utils/libraryUtils';

export const METADATA_SORT_BY_ORDER: LibraryMetadataSortByType[] = [
  LibrarySortByType.Title,
  LibrarySortByType.Author,
  LibrarySortByType.Format,
  LibrarySortByType.Pages,
  LibrarySortByType.Series,
  LibrarySortByType.Updated,
  LibrarySortByType.Created,
  LibrarySortByType.Published,
  LibrarySortByType.Progress,
  LibrarySortByType.TimeRemaining,
];

const METADATA_SORT_KEY_SET = new Set<string>(METADATA_SORT_BY_ORDER);

const DEFAULT_ASCENDING_BY_KEY: Record<LibraryMetadataSortByType, boolean> = {
  [LibrarySortByType.Title]: true,
  [LibrarySortByType.Author]: true,
  [LibrarySortByType.Format]: true,
  [LibrarySortByType.Pages]: true,
  [LibrarySortByType.Series]: true,
  [LibrarySortByType.Updated]: false,
  [LibrarySortByType.Created]: false,
  [LibrarySortByType.Published]: false,
  [LibrarySortByType.Progress]: false,
  [LibrarySortByType.TimeRemaining]: true,
};

const isMetadataSortKey = (value: string): value is LibraryMetadataSortByType =>
  METADATA_SORT_KEY_SET.has(value);

/**
 * Resolve a complete, deduplicated priority list of all metadata sort criteria.
 * Preserves stored `librarySortOrder` when present and reconciles URL overrides
 * or smart-default primary/secondary picks at the front of the list.
 */
export function resolveLibrarySortOrder(
  settings: Partial<SystemSettings>,
  effectiveSort: Pick<
    BookshelfSort,
    'by' | 'ascending' | 'thenBy' | 'thenAscending'
  > = getGlobalBookshelfSort(settings),
  params?: Pick<URLSearchParams, 'get'> | null,
  storedOrderOverride?: LibrarySortCriterion[],
): LibrarySortCriterion[] {
  const seen = new Set<LibraryMetadataSortByType>();
  const result: LibrarySortCriterion[] = [];
  const baseOrder =
    Array.isArray(storedOrderOverride) && storedOrderOverride.length > 0
      ? storedOrderOverride
      : settings.librarySortOrder;

  if (Array.isArray(baseOrder)) {
    for (const item of baseOrder) {
      if (item && isMetadataSortKey(item.by) && !seen.has(item.by)) {
        seen.add(item.by);
        result.push({ by: item.by, ascending: Boolean(item.ascending) });
      }
    }
  }

  for (const key of METADATA_SORT_BY_ORDER) {
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ by: key, ascending: DEFAULT_ASCENDING_BY_KEY[key] });
    }
  }

  const promote = (key: LibraryMetadataSortByType, index: number, ascending?: boolean) => {
    const existingIdx = result.findIndex((c) => c.by === key);
    if (existingIdx === -1) return;
    const [item] = result.splice(existingIdx, 1);
    result.splice(index, 0, {
      by: item!.by,
      ascending: ascending ?? item!.ascending,
    });
  };

  const hasStoredOrder =
    Array.isArray(baseOrder) && baseOrder.length > 0;
  if (hasStoredOrder && !storedOrderOverride) {
    const parseOrder = (value?: string | null) =>
      value === 'asc' ? true : value === 'desc' ? false : undefined;
    const urlSort = params?.get('sort');
    const urlOrder = parseOrder(params?.get('order'));
    const urlThenSort = params?.get('thenSort');
    const urlThenOrder = parseOrder(params?.get('thenOrder'));

    if (urlSort && isMetadataSortKey(urlSort)) {
      promote(urlSort, 0, urlOrder);
    } else if (urlOrder !== undefined && result[0]) {
      result[0] = { ...result[0], ascending: urlOrder };
    }
    if (urlThenSort && isMetadataSortKey(urlThenSort) && urlThenSort !== result[0]?.by) {
      promote(urlThenSort, 1, urlThenOrder);
    } else if (urlThenOrder !== undefined && result[1]) {
      result[1] = { ...result[1], ascending: urlThenOrder };
    }
    return result;
  }

  const primary =
    effectiveSort.by === LibrarySortByType.Custom
      ? (settings.librarySortBy ?? LibrarySortByType.Updated)
      : effectiveSort.by;
  const secondary = effectiveSort.thenBy;

  if (isMetadataSortKey(primary)) {
    promote(primary, 0, effectiveSort.ascending);
  }
  if (secondary !== 'none' && isMetadataSortKey(secondary) && secondary !== result[0]?.by) {
    promote(secondary, 1, effectiveSort.thenAscending);
  }

  return result;
}

export function getGlobalBookshelfSort(
  settings: Partial<SystemSettings>,
  params?: Pick<URLSearchParams, 'get'> | null,
): BookshelfSort {
  const groupBy = ensureLibraryGroupByType(
    params?.get('groupBy'),
    settings.libraryGroupBy || 'group',
  );
  const order = params?.get('order');
  const thenOrder = params?.get('thenOrder');
  return {
    by: ensureLibrarySortByType(
      params?.get('sort'),
      settings.librarySortCustom
        ? 'custom'
        : resolveEffectivePrimarySort(
            settings.librarySortBy || 'updated',
            groupBy,
            settings.librarySortByAuto ?? true,
          ),
    ),
    ascending:
      order === 'asc' || order === 'desc'
        ? order === 'asc'
        : (settings.librarySortAscending ?? false),
    thenBy: resolveEffectiveSecondarySort(
      ensureLibrarySecondarySortByType(
        params?.get('thenSort'),
        settings.libraryThenSortBy || 'none',
      ),
      groupBy,
    ),
    thenAscending:
      thenOrder === 'asc' || thenOrder === 'desc'
        ? thenOrder === 'asc'
        : (settings.libraryThenSortAscending ?? true),
  };
}

export const resolveBookshelfSort = (shelf: BookshelfDefinition, globalSort: BookshelfSort) =>
  shelf.useGlobalSort === false ? shelf.sort : globalSort;

export const resolveBookshelfSortOrder = (
  shelf: Pick<BookshelfDefinition, 'useGlobalSort' | 'sort' | 'sortOrder'>,
  globalSortOrder?: LibrarySortCriterion[],
): LibrarySortCriterion[] | undefined => {
  if (shelf.sort.by === LibrarySortByType.Custom) return undefined;
  if (shelf.useGlobalSort === false) {
    return Array.isArray(shelf.sortOrder) && shelf.sortOrder.length > 0
      ? shelf.sortOrder
      : undefined;
  }
  return globalSortOrder;
};

/** Metadata still orders unpinned items when a shelf has a manual order. */
export const resolveBookshelfMetadataSort = (
  shelf: Pick<BookshelfDefinition, 'sort' | 'customSortFallback'>,
): BookshelfSort => {
  if (shelf.sort.by !== 'custom') return shelf.sort;
  const fallback = shelf.customSortFallback;
  return fallback && fallback.by !== 'custom'
    ? fallback
    : { by: 'updated', ascending: false, thenBy: 'none', thenAscending: true };
};
