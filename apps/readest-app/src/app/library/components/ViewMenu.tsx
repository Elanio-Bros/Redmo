import {
  BOOKSHELF_GROUP_LABELS,
  BOOKSHELF_SORT_LABELS,
  resolveBookshelfLayout,
} from '@/services/bookshelves/definitions';
import { resolveBookshelfGroupBy } from '@/services/bookshelves/grouping';
import {
  METADATA_SORT_BY_ORDER,
  getGlobalBookshelfSort,
  resolveBookshelfSort,
  resolveLibrarySortOrder,
} from '@/services/bookshelves/sorting';
import { updateBookshelf } from '@/services/bookshelves/persistence';
import { readBookshelves } from '@/services/bookshelves/state';
import React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTranslation } from '@/hooks/useTranslation';
import {
  LibraryGroupByType,
  LibraryMetadataSortByType,
  LibrarySortByType,
  LibrarySortCriterion,
} from '@/types/settings';
import type { BookshelfLayout } from '@/types/bookshelf';
import { saveSysSettings } from '@/helpers/settings';
import { navigateToLibrary } from '@/utils/nav';
import NumberInput from '@/components/settings/NumberInput';
import MenuItem from '@/components/MenuItem';
import Menu from '@/components/Menu';
import SortPriorityList from './SortPriorityList';
import { ensureLibraryGroupByType, getCalibreGroupColumns } from '../utils/libraryUtils';

interface ViewMenuProps {
  setIsDropdownOpen?: (isOpen: boolean) => void;
}

const ViewMenu: React.FC<ViewMenuProps> = ({ setIsDropdownOpen }) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { envConfig, appService } = useEnv();
  const { settings } = useSettingsStore();
  const library = useLibraryStore((s) => s.library);

  const globalViewMode = searchParams?.get('view') || settings.libraryViewMode;
  const autoColumns = settings.libraryAutoColumns;
  const columns = settings.libraryColumns;
  const globalGroupBy = ensureLibraryGroupByType(
    searchParams?.get('groupBy'),
    settings.libraryGroupBy,
  );
  const globalSort = getGlobalBookshelfSort(settings, searchParams);
  const activeShelfId = searchParams?.get('shelf') || 'default';
  const activeShelf = readBookshelves(settings).find((shelf) => shelf.id === activeShelfId);
  const viewMode = activeShelf
    ? resolveBookshelfLayout(activeShelf, globalViewMode)
    : globalViewMode;
  const groupBy = activeShelf
    ? resolveBookshelfGroupBy(activeShelf, globalGroupBy)
    : globalGroupBy;
  const hasPerShelfSort = activeShelf?.useGlobalSort === false;
  const displayedSort = activeShelf ? resolveBookshelfSort(activeShelf, globalSort) : globalSort;
  const sortBy = displayedSort.by;
  const primaryIsImplicit =
    !hasPerShelfSort &&
    !searchParams?.get('sort') &&
    (settings.librarySortByAuto ?? true) &&
    globalSort.by !== settings.librarySortBy;
  const secondaryIsImplicit =
    !hasPerShelfSort &&
    !searchParams?.get('thenSort') &&
    (!settings.libraryThenSortBy || settings.libraryThenSortBy === 'none') &&
    globalSort.thenBy !== 'none';
  const autoSortKeys = [
    primaryIsImplicit && globalSort.by,
    secondaryIsImplicit && globalSort.thenBy,
  ].filter(Boolean) as LibraryMetadataSortByType[];

  const priorityOrder = resolveLibrarySortOrder(
    settings,
    displayedSort,
    hasPerShelfSort ? null : searchParams,
    hasPerShelfSort ? activeShelf?.sortOrder : undefined,
  );
  const commitQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const pendingCommitsRef = React.useRef(0);
  const latestPriorityOrderRef = React.useRef(priorityOrder);
  // A commit updates settings before router.replace lands, and the stale ?sort=&thenSort=
  // would re-promote the old criteria meanwhile: hold the committed order until it resolves.
  const awaitingResolvedOrderRef = React.useRef(false);
  const orderKey = (order: LibrarySortCriterion[]) =>
    order.map((c) => `${c.by}:${c.ascending}`).join(',');
  if (
    pendingCommitsRef.current === 0 &&
    (!awaitingResolvedOrderRef.current ||
      orderKey(priorityOrder) === orderKey(latestPriorityOrderRef.current))
  ) {
    awaitingResolvedOrderRef.current = false;
    latestPriorityOrderRef.current = priorityOrder;
  }

  const sortLabels = Object.fromEntries(
    METADATA_SORT_BY_ORDER.map((value) => [value, _(BOOKSHELF_SORT_LABELS[value])]),
  ) as Record<LibraryMetadataSortByType, string>;

  const viewOptions: Array<{ label: string; value: BookshelfLayout }> = [
    { label: _('Grid'), value: 'grid' },
    { label: _('List'), value: 'list' },
    { label: _('Masonry'), value: 'masonry' },
    { label: _('Carousel'), value: 'carousel' },
  ];

  const groupByOptions = Object.entries(BOOKSHELF_GROUP_LABELS).map(([value, label]) => ({
    value,
    label: _(label),
  }));
  const calibreGroupByOptions = React.useMemo(() => getCalibreGroupColumns(library), [library]);

  const handleSetViewMode = async (value: BookshelfLayout) => {
    const params = new URLSearchParams(window.location.search);
    const targetShelfId = params.get('shelf') || 'default';
    await updateBookshelf(envConfig, targetShelfId, (shelf) => ({
      ...shelf,
      layout: value,
    }));

    params.delete('view');
    navigateToLibrary(router, `${params.toString()}`);
  };

  const handleToggleAutoColumns = async () => {
    const newValue = !settings.libraryAutoColumns;
    await saveSysSettings(envConfig, 'libraryAutoColumns', newValue);
  };

  const handleSetColumns = async (value: number) => {
    await saveSysSettings(envConfig, 'libraryColumns', value);
    await saveSysSettings(envConfig, 'libraryAutoColumns', false);
  };

  const handleSetGroupBy = async (value: LibraryGroupByType) => {
    const params = new URLSearchParams(window.location.search);
    const targetShelfId = params.get('shelf') || 'default';
    await updateBookshelf(envConfig, targetShelfId, (shelf) => ({
      ...shelf,
      useGlobalGrouping: false,
      groupBy: value,
    }));

    params.delete('groupBy');
    params.delete('group');
    navigateToLibrary(router, `${params.toString()}`);
  };

  const clearSortParams = (params: URLSearchParams) => {
    params.delete('sort');
    params.delete('order');
    params.delete('thenSort');
    params.delete('thenOrder');
  };

  const commitSortOrder = async (next: LibrarySortCriterion[]) => {
    const [primary, secondary] = next;
    if (!primary) return;
    awaitingResolvedOrderRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const targetShelfId = params.get('shelf') || 'default';
    const nextSort = {
      by: primary.by,
      ascending: primary.ascending,
      thenBy: secondary ? secondary.by : ('none' as const),
      thenAscending: secondary ? secondary.ascending : true,
    };

    // Save sort order per bookshelf so each shelf keeps its own independent order.
    await updateBookshelf(envConfig, targetShelfId, (shelf) => ({
      ...shelf,
      useGlobalSort: false,
      sort: nextSort,
      sortOrder: next,
    }));

    clearSortParams(params);
    navigateToLibrary(router, `${params.toString()}`);
  };

  const enqueueSortCommit = (task: () => Promise<void>) => {
    pendingCommitsRef.current += 1;
    const runTask = async () => {
      try {
        await task();
      } finally {
        pendingCommitsRef.current = Math.max(0, pendingCommitsRef.current - 1);
      }
    };
    const run = commitQueueRef.current.then(runTask, runTask);
    commitQueueRef.current = run.catch(() => {});
    return run;
  };

  const handleReorder = (next: LibrarySortCriterion[]) => {
    latestPriorityOrderRef.current = next;
    return enqueueSortCommit(() => commitSortOrder(next));
  };

  const handleToggleCustom = () => {
    if (sortBy === LibrarySortByType.Custom) {
      const next = latestPriorityOrderRef.current;
      return enqueueSortCommit(() => commitSortOrder(next));
    }
    return enqueueSortCommit(async () => {
      const params = new URLSearchParams(window.location.search);
      const targetShelfId = params.get('shelf') || 'default';
      await updateBookshelf(envConfig, targetShelfId, (shelf) => ({
        ...shelf,
        useGlobalSort: false,
        customSortFallback:
          shelf.sort.by !== LibrarySortByType.Custom ? shelf.sort : shelf.customSortFallback,
        sort: { ...shelf.sort, by: LibrarySortByType.Custom },
      }));
      clearSortParams(params);
      navigateToLibrary(router, `${params.toString()}`);
    });
  };

  const handleToggleCriterionDirection = (by: LibraryMetadataSortByType) => {
    const next = latestPriorityOrderRef.current.map((criterion) =>
      criterion.by === by ? { ...criterion, ascending: !criterion.ascending } : criterion,
    );
    latestPriorityOrderRef.current = next;
    return enqueueSortCommit(() => commitSortOrder(next));
  };

  return (
    <Menu
      className='view-menu dropdown-content no-triangle z-20 mt-2 shadow-2xl'
      style={{ marginRight: appService?.isMobile || window.innerWidth < 640 ? '-40px' : 0 }}
      onCancel={() => setIsDropdownOpen?.(false)}
    >
      {/* View Mode */}
      {viewOptions.map((option) => (
        <MenuItem
          key={option.value}
          label={option.label}
          buttonClass='min-h-8 py-1!'
          toggled={viewMode === option.value}
          onClick={() => handleSetViewMode(option.value)}
          transient
        />
      ))}

      {/* Columns */}
      <hr aria-hidden='true' className='border-base-200 my-1' />
      <MenuItem
        label={_('Columns')}
        buttonClass='min-h-8 py-1!'
        labelClass='text-sm sm:text-xs'
        disabled
      />
      <MenuItem
        label={_('Auto')}
        buttonClass='min-h-10 py-2!'
        toggled={autoColumns}
        disabled={viewMode === 'list' || viewMode === 'carousel'}
        siblings={
          <NumberInput
            className='h-10! p-0! pe-1! ps-0!'
            inputClassName={`p-0! text-center text-base sm:text-sm w-10! h-6! pe-0! ${autoColumns ? 'opacity-50' : ''}`}
            label={''}
            value={columns}
            disabled={viewMode === 'list' || viewMode === 'carousel'}
            onChange={handleSetColumns}
            min={window.innerWidth < 640 ? 1 : window.innerWidth < 1024 ? 2 : 3}
            max={window.innerWidth < 640 ? 4 : window.innerWidth < 1024 ? 6 : 12}
          />
        }
        onClick={() => handleToggleAutoColumns()}
      />

      {/* Group By - Collapsible */}
      <hr aria-hidden='true' className='border-base-200 my-1' />
      <MenuItem
        label={_('Group by...')}
        detailsOpen={settings.libraryGroupByExpanded}
        onDetailsToggle={(open) => saveSysSettings(envConfig, 'libraryGroupByExpanded', open)}
        buttonClass='py-1!'
      >
        <ul className='ms-0 flex flex-col ps-0 before:hidden'>
          {groupByOptions.map((option) => (
            <MenuItem
              key={option.value}
              label={option.label}
              buttonClass='min-h-8 py-1!'
              toggled={groupBy === option.value}
              onClick={() => handleSetGroupBy(option.value as LibraryGroupByType)}
              transient
            />
          ))}
          {calibreGroupByOptions.length > 0 && (
            <>
              <hr aria-hidden='true' className='border-base-200 my-1' />
              {/* Calibre columns can share a built-in grouping's name. */}
              <MenuItem
                label='Calibre'
                buttonClass='min-h-8 py-1!'
                labelClass='text-sm sm:text-xs'
                disabled
              />
              {calibreGroupByOptions.map((option) => (
                <MenuItem
                  key={option.value}
                  label={option.label}
                  buttonClass='min-h-8 py-1!'
                  toggled={groupBy === option.value}
                  onClick={() => handleSetGroupBy(option.value)}
                  transient
                />
              ))}
            </>
          )}
        </ul>
      </MenuItem>

      {/* Sort By - Unified Priority List */}
      <hr aria-hidden='true' className='border-base-200 my-1' />
      <MenuItem
        label={_('Sort by...')}
        detailsOpen={settings.librarySortByExpanded}
        onDetailsToggle={(open) => saveSysSettings(envConfig, 'librarySortByExpanded', open)}
        buttonClass='py-1!'
      >
        <div className='ms-0 flex flex-col ps-0 before:hidden'>
          <MenuItem
            label={_(BOOKSHELF_SORT_LABELS[LibrarySortByType.Custom])}
            buttonClass='min-h-8 py-1!'
            toggled={sortBy === LibrarySortByType.Custom}
            onClick={handleToggleCustom}
          />
          <hr aria-hidden='true' className='border-base-200 my-1' />
          <SortPriorityList
            items={latestPriorityOrderRef.current}
            labels={sortLabels}
            dimmed={sortBy === LibrarySortByType.Custom}
            autoLabel={_('Auto')}
            autoKeys={autoSortKeys}
            onReorder={handleReorder}
            onToggleDirection={handleToggleCriterionDirection}
          />
        </div>
      </MenuItem>
    </Menu>
  );
};

export default ViewMenu;
