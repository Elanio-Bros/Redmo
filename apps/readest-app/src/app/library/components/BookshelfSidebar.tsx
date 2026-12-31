'use client';

import clsx from 'clsx';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  MdAdd,
  MdCheck,
  MdChevronLeft,
  MdChevronRight,
  MdClose,
  MdCollectionsBookmark,
  MdFormatQuote,
  MdHeadphones,
  MdHistory,
  MdLibraryBooks,
  MdPodcasts,
  MdRssFeed,
  MdTaskAlt,
  MdTune,
} from 'react-icons/md';

import { Book } from '@/types/book';
import type { BookshelfDefinition } from '@/types/bookshelf';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import { isAbsBookOrphaned, useABSServerStore } from '@/store/absServerStore';
import { useOPDSShelfStore } from '@/store/opdsShelfStore';
import { useBookshelfDate } from '@/hooks/useBookshelfDate';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { readBookshelves } from '@/services/bookshelves/state';
import {
  assignBookshelfOwnership,
  evaluateBookshelves,
  matchBookshelves,
} from '@/services/bookshelves/evaluate';
import {
  AUDIOBOOKS_BOOKSHELF_ID,
  bookshelfName,
  DEFAULT_BOOKSHELF_ID,
  FINISHED_BOOKSHELF_ID,
  PODCASTS_BOOKSHELF_ID,
  RECENT_BOOKSHELF_ID,
} from '@/services/bookshelves/definitions';
import { createManualBookshelfAndSave } from '@/services/bookshelves/manualMembership';
import { eventDispatcher } from '@/utils/event';
import { getDirFromUILanguage } from '@/utils/rtl';

export const ACTIVE_BOOKSHELF_STORAGE_KEY = 'fork-active-bookshelf-id';
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'fork-bookshelf-sidebar-collapsed';
export const SIDEBAR_WIDTH_STORAGE_KEY = 'fork-bookshelf-sidebar-width';

const MIN_SHELF_SIDEBAR_PX = 180;
const MAX_SHELF_SIDEBAR_PX = 480;
const DEFAULT_SHELF_SIDEBAR_PX = 240;

export type LibraryActiveTab = 'books' | 'notes';

export interface BookshelfSidebarItem {
  definition: BookshelfDefinition;
  count: number;
}

export interface BookshelfSidebarProps {
  libraryBooks: Book[];
  activeShelfId: string;
  activeTab: LibraryActiveTab;
  onSelectShelf: (shelfId: string) => void;
  onSelectTab: (tab: LibraryActiveTab) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  notesCount?: number | null;
}

const getShelfIcon = (shelf: BookshelfDefinition) => {
  if (shelf.opds) return MdRssFeed;
  switch (shelf.id) {
    case RECENT_BOOKSHELF_ID:
      return MdHistory;
    case DEFAULT_BOOKSHELF_ID:
      return MdLibraryBooks;
    case AUDIOBOOKS_BOOKSHELF_ID:
      return MdHeadphones;
    case PODCASTS_BOOKSHELF_ID:
      return MdPodcasts;
    case FINISHED_BOOKSHELF_ID:
      return MdTaskAlt;
    default:
      return MdCollectionsBookmark;
  }
};

const BookshelfSidebar: React.FC<BookshelfSidebarProps> = ({
  libraryBooks,
  activeShelfId,
  activeTab,
  onSelectShelf,
  onSelectTab,
  mobileOpen,
  onCloseMobile,
  collapsed,
  onToggleCollapse,
  notesCount,
}) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings } = useSettingsStore();
  const { safeAreaInsets: insets, systemUIVisible, statusBarHeight } = useThemeStore();
  const absServers = useABSServerStore((s) => s.servers);
  const opdsLists = useOPDSShelfStore((s) => s.lists);
  const isRtl = getDirFromUILanguage() === 'rtl';

  const [creatingShelf, setCreatingShelf] = useState(false);
  const [newShelfName, setNewShelfName] = useState('');
  const [savingNewShelf, setSavingNewShelf] = useState(false);
  const [sidebarWidthPx, setSidebarWidthPx] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_SHELF_SIDEBAR_PX;
    const raw = Number(window.localStorage?.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
    return Number.isFinite(raw) && raw >= MIN_SHELF_SIDEBAR_PX && raw <= MAX_SHELF_SIDEBAR_PX
      ? raw
      : DEFAULT_SHELF_SIDEBAR_PX;
  });
  const [isResizing, setIsResizing] = useState(false);
  const newShelfInputRef = useRef<HTMLInputElement>(null);
  const prevMobileOpenRef = useRef(mobileOpen);

  const startResize = (
    event: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    const startX = 'touches' in event ? event.touches[0]!.clientX : event.clientX;
    const startWidth = sidebarWidthPx;
    const maxPx = Math.min(MAX_SHELF_SIDEBAR_PX, Math.round(window.innerWidth * 0.85));
    let latestWidth = startWidth;
    setIsResizing(true);

    const onMove = (moveEvent: MouseEvent | TouchEvent) => {
      const clientX =
        'touches' in moveEvent ? moveEvent.touches[0]!.clientX : moveEvent.clientX;
      const delta = isRtl ? startX - clientX : clientX - startX;
      latestWidth = Math.max(MIN_SHELF_SIDEBAR_PX, Math.min(maxPx, Math.round(startWidth + delta)));
      setSidebarWidthPx(latestWidth);
    };

    const onEnd = () => {
      setIsResizing(false);
      try {
        window.localStorage?.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(latestWidth));
      } catch {
        // Ignore storage errors
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
  };

  useEffect(() => {
    if (creatingShelf) {
      requestAnimationFrame(() => newShelfInputRef.current?.focus());
    }
  }, [creatingShelf]);

  useEffect(() => {
    if (prevMobileOpenRef.current && !mobileOpen) {
      setCreatingShelf(false);
      setNewShelfName('');
    }
    prevMobileOpenRef.current = mobileOpen;
  }, [mobileOpen]);

  const definitions = useMemo(
    () => readBookshelves(settings),
    [
      settings.bookshelves,
      settings.libraryViewMode,
      settings.libraryHideCovers,
      settings.libraryCoverFit,
      settings.librarySkeuomorphicCovers,
      settings.librarySortBy,
      settings.librarySortAscending,
      settings.libraryThenSortBy,
      settings.libraryThenSortAscending,
      settings.libraryRecentShelfEnabled,
      settings.libraryGroupBy,
      settings.librarySortByAuto,
    ],
  );

  const deferredLibraryBooks = useDeferredValue(libraryBooks);

  const visibleBooks = useMemo(
    () => deferredLibraryBooks.filter((book) => !book.deletedAt && !isAbsBookOrphaned(book)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deferredLibraryBooks, absServers, settings.absServers],
  );

  const today = useBookshelfDate(definitions);
  const uiLanguage =
    typeof window !== 'undefined' ? window.localStorage?.getItem('i18nextLng') || '' : '';

  const shelfItems = useMemo<BookshelfSidebarItem[]>(() => {
    const rawMatches = matchBookshelves(visibleBooks, definitions, today);
    const ownership = assignBookshelfOwnership(definitions, rawMatches);
    const evaluated = evaluateBookshelves(
      visibleBooks,
      definitions,
      uiLanguage,
      undefined,
      rawMatches,
      ownership,
    );
    return evaluated.map(({ definition, books }) => ({
      definition,
      count: definition.opds ? (opdsLists[definition.id]?.entries?.length ?? 0) : books.length,
    }));
  }, [visibleBooks, definitions, today, uiLanguage, opdsLists]);

  const resolvedActiveShelfId = useMemo(() => {
    if (shelfItems.some(({ definition }) => definition.id === activeShelfId)) {
      return activeShelfId;
    }
    if (shelfItems.some(({ definition }) => definition.id === DEFAULT_BOOKSHELF_ID)) {
      return DEFAULT_BOOKSHELF_ID;
    }
    return shelfItems[0]?.definition.id ?? DEFAULT_BOOKSHELF_ID;
  }, [shelfItems, activeShelfId]);

  useKeyDownActions({
    onCancel: onCloseMobile,
    enabled: mobileOpen,
  });

  const handleShelfClick = (shelfId: string) => {
    onSelectShelf(shelfId);
    if (mobileOpen) onCloseMobile();
  };

  const handleNotesClick = () => {
    onSelectTab('notes');
    if (mobileOpen) onCloseMobile();
  };

  const handleManageBookshelves = () => {
    if (mobileOpen) onCloseMobile();
    eventDispatcher.dispatch('show-bookshelves');
  };

  const handleStartNewShelf = (isCompact: boolean) => {
    if (isCompact) onToggleCollapse();
    setNewShelfName('');
    setCreatingShelf(true);
  };

  const handleCancelNewShelf = () => {
    setCreatingShelf(false);
    setNewShelfName('');
  };

  const handleCreateNewShelf = async () => {
    const trimmed = newShelfName.trim();
    if (!trimmed || savingNewShelf) return;
    setSavingNewShelf(true);
    try {
      const created = await createManualBookshelfAndSave(
        useSettingsStore.getState().settings,
        envConfig,
        trimmed,
      );
      if (created) {
        setCreatingShelf(false);
        setNewShelfName('');
        onSelectShelf(created.id);
        if (mobileOpen) onCloseMobile();
      }
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to create bookshelf.'),
      });
    } finally {
      setSavingNewShelf(false);
    }
  };

  const topPadding =
    appService?.hasSafeAreaInset && insets
      ? `max(${insets.top}px, ${systemUIVisible ? statusBarHeight : 0}px)`
      : '0px';
  const bottomPadding = appService?.hasSafeAreaInset && insets ? `${insets.bottom}px` : '0px';
  const startInset =
    appService?.hasSafeAreaInset && insets ? (isRtl ? insets.right : insets.left) : 0;

  const renderSidebarContent = (isCompact: boolean, isMobileDrawer: boolean) => (
    <div className='flex h-full min-h-0 flex-col'>
      {/* Header */}
      <div
        className={clsx(
          'border-base-300/60 flex h-[52px] shrink-0 items-center border-b px-3 sm:h-[44px]',
          isCompact ? 'justify-center' : 'justify-between',
        )}
      >
        {!isCompact && (
          <span className='text-base-content/85 truncate text-sm font-semibold tracking-tight'>
            {_('Bookshelves')}
          </span>
        )}
        {isMobileDrawer ? (
          <button
            type='button'
            onClick={onCloseMobile}
            aria-label={_('Close sidebar')}
            className='btn btn-ghost btn-circle flex h-11 min-h-11 w-11 items-center justify-center p-0'
          >
            <MdClose aria-hidden='true' className='h-5 w-5' />
          </button>
        ) : (
          <button
            type='button'
            onClick={onToggleCollapse}
            aria-label={isCompact ? _('Expand sidebar') : _('Collapse sidebar')}
            title={isCompact ? _('Expand sidebar') : _('Collapse sidebar')}
            className='btn btn-ghost btn-circle flex h-8 min-h-8 w-8 items-center justify-center p-0'
          >
            {isCompact ? (
              <MdChevronRight aria-hidden='true' className='h-5 w-5 rtl:-scale-x-100' />
            ) : (
              <MdChevronLeft aria-hidden='true' className='h-5 w-5 rtl:-scale-x-100' />
            )}
          </button>
        )}
      </div>

      {/* Scrollable Navigation */}
      <nav
        aria-label={_('Bookshelves navigation')}
        className='flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 py-2'
      >
        {/* Dedicated Views Section: Notes & Highlights */}
        <div className='mb-1'>
          {!isCompact && (
            <div className='text-base-content/50 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider'>
              {_('Views')}
            </div>
          )}
          <button
            type='button'
            onClick={handleNotesClick}
            aria-current={activeTab === 'notes' ? 'page' : undefined}
            title={isCompact ? _('Notes & Highlights') : undefined}
            className={clsx(
              'not-eink:transition-colors flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium duration-150',
              'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
              isCompact && 'justify-center px-0',
              activeTab === 'notes'
                ? 'bg-primary/15 text-primary eink-bordered btn-contrast font-semibold'
                : 'text-base-content/80 hover:bg-base-300/60 hover:text-base-content',
            )}
          >
            <MdFormatQuote aria-hidden='true' className='h-5 w-5 shrink-0' />
            {!isCompact && (
              <>
                <span className='min-w-0 flex-1 truncate'>{_('Notes & Highlights')}</span>
                {typeof notesCount === 'number' && (
                  <span
                    className={clsx(
                      'ms-auto shrink-0 rounded-full px-2 py-0.5 text-xs tabular-nums',
                      activeTab === 'notes'
                        ? 'bg-primary/20 text-primary'
                        : 'bg-base-300/70 text-base-content/65',
                    )}
                  >
                    {notesCount}
                  </span>
                )}
              </>
            )}
          </button>
        </div>

        <div className='border-base-300/60 my-1 border-t' />

        {/* Bookshelves List */}
        {!isCompact && (
          <div className='text-base-content/50 px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider'>
            {_('Shelves')}
          </div>
        )}
        <ul className='flex flex-col gap-0.5'>
          {shelfItems.map(({ definition, count }) => {
            const Icon = getShelfIcon(definition);
            const label = definition.name || _(bookshelfName(definition));
            const isSelected = activeTab === 'books' && resolvedActiveShelfId === definition.id;
            return (
              <li key={definition.id}>
                <button
                  type='button'
                  onClick={() => handleShelfClick(definition.id)}
                  aria-current={isSelected ? 'page' : undefined}
                  title={isCompact ? `${label} (${count})` : undefined}
                  className={clsx(
                    'not-eink:transition-colors flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm duration-150',
                    'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
                    isCompact && 'justify-center px-0',
                    isSelected
                      ? 'bg-primary/15 text-primary eink-bordered btn-contrast font-semibold'
                      : 'text-base-content/80 hover:bg-base-300/60 hover:text-base-content font-medium',
                  )}
                >
                  <Icon aria-hidden='true' className='h-5 w-5 shrink-0' />
                  {!isCompact && (
                    <>
                      <span className='min-w-0 flex-1 truncate' dir='auto'>
                        {label}
                      </span>
                      <span
                        className={clsx(
                          'ms-auto shrink-0 rounded-full px-2 py-0.5 text-xs tabular-nums',
                          isSelected
                            ? 'bg-primary/20 text-primary'
                            : 'bg-base-300/70 text-base-content/65',
                        )}
                      >
                        {count}
                      </span>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Footer: Quick + New Bookshelf & Manage Bookshelves */}
      <div className='border-base-300/60 flex shrink-0 flex-col gap-1 border-t p-2'>
        {!isCompact && creatingShelf ? (
          <form
            className='eink-bordered border-base-300 bg-base-200/50 flex flex-col gap-1.5 rounded-lg border p-2'
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateNewShelf();
            }}
          >
            <input
              ref={newShelfInputRef}
              type='text'
              value={newShelfName}
              maxLength={120}
              disabled={savingNewShelf}
              placeholder={_('Bookshelf name')}
              aria-label={_('New bookshelf name')}
              className='input input-sm eink-bordered bg-base-100 h-9 w-full text-sm'
              onChange={(e) => setNewShelfName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleCancelNewShelf();
                }
              }}
            />
            <div className='flex items-center justify-end gap-1.5'>
              <button
                type='button'
                disabled={savingNewShelf}
                onClick={handleCancelNewShelf}
                aria-label={_('Cancel')}
                className='btn btn-ghost btn-xs eink-bordered h-9 min-h-9 px-2.5'
              >
                <MdClose aria-hidden='true' className='h-4 w-4' />
                <span>{_('Cancel')}</span>
              </button>
              <button
                type='submit'
                disabled={!newShelfName.trim() || savingNewShelf}
                aria-label={_('Create bookshelf')}
                className='btn btn-primary btn-xs btn-contrast eink-bordered h-9 min-h-9 px-2.5'
              >
                <MdCheck aria-hidden='true' className='h-4 w-4' />
                <span>{_('Create')}</span>
              </button>
            </div>
          </form>
        ) : (
          <button
            type='button'
            onClick={() => handleStartNewShelf(isCompact)}
            title={isCompact ? _('New Bookshelf') : undefined}
            className={clsx(
              'eink-bordered not-eink:transition-colors text-primary hover:bg-primary/10',
              'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium duration-150',
              'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
              isCompact && 'justify-center px-0',
            )}
          >
            <MdAdd aria-hidden='true' className='h-5 w-5 shrink-0' />
            {!isCompact && <span className='truncate'>{_('New Bookshelf')}</span>}
          </button>
        )}
        <button
          type='button'
          onClick={handleManageBookshelves}
          title={isCompact ? _('Manage Bookshelves') : undefined}
          className={clsx(
            'eink-bordered not-eink:transition-colors text-base-content/80 hover:bg-base-300/60 hover:text-base-content',
            'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium duration-150',
            'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
            isCompact && 'justify-center px-0',
          )}
        >
          <MdTune aria-hidden='true' className='h-5 w-5 shrink-0' />
          {!isCompact && <span className='truncate'>{_('Manage Bookshelves')}</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop & Tablet persistent collapsible sidebar (md and up) */}
      <aside
        aria-label={_('Bookshelves')}
        className={clsx(
          'bg-base-100/70 eink:bg-base-100 border-base-300/70 eink-bordered relative hidden shrink-0 border-e md:flex md:flex-col',
          !isResizing && 'not-eink:transition-[width] duration-200',
          collapsed && 'w-14',
        )}
        style={{
          width: collapsed ? undefined : `${sidebarWidthPx}px`,
          paddingTop: topPadding,
          paddingBottom: bottomPadding,
          paddingInlineStart: startInset ? `${startInset}px` : undefined,
        }}
      >
        {renderSidebarContent(collapsed, false)}
        {!collapsed && (
          <div
            role='slider'
            tabIndex={0}
            aria-label={_('Resize Sidebar')}
            aria-orientation='horizontal'
            aria-valuemin={MIN_SHELF_SIDEBAR_PX}
            aria-valuemax={MAX_SHELF_SIDEBAR_PX}
            aria-valuenow={sidebarWidthPx}
            onMouseDown={startResize}
            onTouchStart={startResize}
            className={clsx(
              'group absolute top-0 z-20 flex h-full w-3 cursor-col-resize touch-none items-center justify-center bg-transparent',
              isRtl ? '-left-1.5' : '-right-1.5',
            )}
          >
            <div className='bg-base-content/20 group-hover:bg-primary/60 group-active:bg-primary h-10 w-1 rounded-full transition-colors' />
          </div>
        )}
      </aside>

      {/* Mobile slide-over drawer (< md) */}
      {mobileOpen && (
        <div
          className='fixed inset-0 z-50 flex md:hidden'
          role='dialog'
          aria-modal='true'
          aria-label={_('Bookshelves')}
        >
          <div
            className='fixed inset-0 bg-black/40'
            aria-hidden='true'
            onClick={onCloseMobile}
          />
          <aside
            className={clsx(
              'bg-base-100 border-base-300/80 eink-bordered relative z-10 flex h-full max-w-[85vw] flex-col border-e shadow-xl',
            )}
            style={{
              width: `${Math.max(220, sidebarWidthPx)}px`,
              paddingTop: topPadding,
              paddingBottom: bottomPadding,
              paddingInlineStart: startInset ? `${startInset}px` : undefined,
            }}
          >
            {renderSidebarContent(false, true)}
            <div
              role='slider'
              tabIndex={0}
              aria-label={_('Resize Sidebar')}
              aria-orientation='horizontal'
              aria-valuemin={MIN_SHELF_SIDEBAR_PX}
              aria-valuemax={MAX_SHELF_SIDEBAR_PX}
              aria-valuenow={sidebarWidthPx}
              onMouseDown={startResize}
              onTouchStart={startResize}
              className={clsx(
                'group absolute top-0 z-20 flex h-full w-3 cursor-col-resize touch-none items-center justify-center bg-transparent',
                isRtl ? '-left-1.5' : '-right-1.5',
              )}
            >
              <div className='bg-base-content/25 group-active:bg-primary h-10 w-1 rounded-full transition-colors' />
            </div>
          </aside>
        </div>
      )}
    </>
  );
};

export default BookshelfSidebar;
