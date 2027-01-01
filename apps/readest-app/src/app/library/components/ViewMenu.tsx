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

  const [showSortOptionsPicker, setShowSortOptionsPicker] = React.useState(false);
  const [draftPriorityOrder, setDraftPriorityOrder] = React.useState<LibrarySortCriterion[]>(
    () => latestPriorityOrderRef.current,
  );
  const defaultVisibleCriteria: LibraryMetadataSortByType[] = [
    LibrarySortByType.Title,
    LibrarySortByType.Updated,
    LibrarySortByType.Author,
  ];
  const visibleSortCriteria = React.useMemo(() => {
    const raw =
      settings.libraryVisibleSortCriteria && settings.libraryVisibleSortCriteria.length > 0
        ? settings.libraryVisibleSortCriteria
        : defaultVisibleCriteria;
    const set = new Set<LibraryMetadataSortByType>(raw);
    set.add(LibrarySortByType.Title);
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.libraryVisibleSortCriteria]);

  const toggleVisibleCriterion = async (key: LibraryMetadataSortByType) => {
    if (key === LibrarySortByType.Title) return;
    const next = new Set(visibleSortCriteria);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    next.add(LibrarySortByType.Title);
    await saveSysSettings(envConfig, 'libraryVisibleSortCriteria', Array.from(next));
  };

  const displayedPriorityOrder = draftPriorityOrder.filter((item) =>
    visibleSortCriteria.has(item.by),
  );

  // Dragging criteria only updates the local draft; sorting applies only when clicking Reorganize.
  const handleReorderVisible = (nextVisible: LibrarySortCriterion[]) => {
    const visibleSet = new Set(nextVisible.map((c) => c.by));
    const hiddenTail = draftPriorityOrder.filter((c) => !visibleSet.has(c.by));
    setDraftPriorityOrder([...nextVisible, ...hiddenTail]);
  };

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

    // Apply strictly to the currently open view:
    // - Inside a group (?group=X): clear ONLY that group's manual drag order.
    // - Outside a group (root): clear ONLY the root scope manual drag order,
    //   preserving any custom manual order inside groups.
    const currentGroupParam = params.get('group');
    const resolvedGroupName = currentGroupParam
      ? useLibraryStore.getState().getGroupName(currentGroupParam)
      : undefined;
    const rootScopeKey = `${groupBy}:`;
    const activeGroupScopeKey = currentGroupParam
      ? `${groupBy}:${resolvedGroupName || currentGroupParam}`
      : null;

    await updateBookshelf(envConfig, targetShelfId, (shelf) => {
      const nextManualOrder = shelf.manualOrder ? { ...shelf.manualOrder } : undefined;
      const nextManualTimes = shelf.manualOrderUpdatedAt
        ? { ...shelf.manualOrderUpdatedAt }
        : undefined;
      if (nextManualOrder) {
        const keyToDelete = activeGroupScopeKey ?? rootScopeKey;
        delete nextManualOrder[keyToDelete];
        if (nextManualTimes) delete nextManualTimes[keyToDelete];
        if (currentGroupParam) {
          for (const key of Object.keys(nextManualOrder)) {
            if (key === `${groupBy}:${currentGroupParam}`) {
              delete nextManualOrder[key];
              if (nextManualTimes) delete nextManualTimes[key];
            }
          }
        }
      }
      return {
        ...shelf,
        useGlobalSort: false,
        sort: nextSort,
        sortOrder: next,
        manualOrder: nextManualOrder,
        manualOrderUpdatedAt: nextManualTimes,
      };
    });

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

  const handleToggleCriterionDirection = (by: LibraryMetadataSortByType) => {
    setDraftPriorityOrder((prev) =>
      prev.map((criterion) =>
        criterion.by === by ? { ...criterion, ascending: !criterion.ascending } : criterion,
      ),
    );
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
        label={_('Group by')}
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

      {/* Sort - Unified Option A layout */}
      <hr aria-hidden='true' className='border-base-200 my-1' />
      <MenuItem
        label={_('Sort')}
        detailsOpen={settings.librarySortByExpanded}
        onDetailsToggle={(open) => saveSysSettings(envConfig, 'librarySortByExpanded', open)}
        buttonClass='py-1!'
      >
        <div className='ms-0 flex flex-col ps-0 before:hidden'>
          <div className='flex items-center justify-between gap-1 px-1'>
            <button
              type='button'
              onClick={(e) => {
                e.stopPropagation();
                latestPriorityOrderRef.current = draftPriorityOrder;
                void enqueueSortCommit(() => commitSortOrder(draftPriorityOrder));
              }}
              className='text-primary hover:bg-primary/10 flex min-h-8 items-center rounded-md px-2 py-1 text-xs font-semibold transition-colors'
            >
              {_('Reorganize')}
            </button>
            <button
              type='button'
              onClick={(e) => {
                e.stopPropagation();
                setShowSortOptionsPicker((prev) => !prev);
              }}
              aria-label={_('Criteria')}
              title={_('Criteria')}
              className={`shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                showSortOptionsPicker
                  ? 'bg-primary/15 text-primary'
                  : 'text-base-content/70 hover:bg-base-200 hover:text-base-content'
              }`}
            >
              {_('Criteria')} {showSortOptionsPicker ? '▴' : '▾'}
            </button>
          </div>
          {showSortOptionsPicker && (
            <div className='bg-base-200/40 mx-1 my-1.5 rounded-lg p-2'>
              <div className='grid grid-cols-2 gap-1'>
                {METADATA_SORT_BY_ORDER.map((key) => {
                  const isTitle = key === LibrarySortByType.Title;
                  const checked = visibleSortCriteria.has(key);
                  return (
                    <label
                      key={key}
                      onClick={(e) => e.stopPropagation()}
                      className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-xs ${
                        isTitle ? 'cursor-default opacity-65' : 'hover:bg-base-200 cursor-pointer'
                      }`}
                    >
                      <input
                        type='checkbox'
                        className='checkbox checkbox-xs'
                        checked={checked}
                        disabled={isTitle}
                        onChange={() => void toggleVisibleCriterion(key)}
                      />
                      <span className='truncate'>{sortLabels[key]}</span>
                    </label>
                  );
                })}
              </div>
              <button
                type='button'
                onClick={(e) => {
                  e.stopPropagation();
                  void saveSysSettings(envConfig, 'libraryVisibleSortCriteria', undefined);
                }}
                className='text-base-content/60 hover:text-base-content mt-1.5 px-1 text-[11px] underline'
              >
                {_('Reset to Default')}
              </button>
            </div>
          )}
          <hr aria-hidden='true' className='border-base-200 my-1' />
          <SortPriorityList
            items={displayedPriorityOrder}
            labels={sortLabels}
            dimmed={false}
            autoLabel={_('Auto')}
            autoKeys={autoSortKeys}
            onReorder={handleReorderVisible}
            onToggleDirection={handleToggleCriterionDirection}
          />
        </div>
      </MenuItem>

      {/* Group average progress toggle */}
      <hr aria-hidden='true' className='border-base-200 my-1' />
      <MenuItem
        label={_('Show group average progress (%)')}
        buttonClass='min-h-8 py-1!'
        toggled={settings.libraryShowGroupProgress !== false}
        onClick={() =>
          saveSysSettings(
            envConfig,
            'libraryShowGroupProgress',
            settings.libraryShowGroupProgress === false,
          )
        }
      />
    </Menu>
  );
};

export default ViewMenu;
