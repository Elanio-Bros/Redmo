'use client';

import clsx from 'clsx';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  MdChevronLeft,
  MdChevronRight,
  MdClose,
  MdCollectionsBookmark,
  MdDeleteOutline,
  MdFolderCopy,
  MdEdit,
  MdFormatQuote,
  MdHeadphones,
  MdHistory,
  MdLibraryBooks,
  MdOutlinePushPin,
  MdPodcasts,
  MdPushPin,
  MdRssFeed,
  MdSettings,
  MdTaskAlt,
  MdTune,
  MdViewSidebar,
} from 'react-icons/md';
import Dialog from '@/components/Dialog';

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
  isBuiltinBookshelf,
  PODCASTS_BOOKSHELF_ID,
  RECENT_BOOKSHELF_ID,
} from '@/services/bookshelves/definitions';
import { saveBookshelfDraft, updateBookshelf } from '@/services/bookshelves/persistence';
import { eventDispatcher } from '@/utils/event';
import { getDirFromUILanguage } from '@/utils/rtl';

export const ACTIVE_BOOKSHELF_STORAGE_KEY = 'fork-active-bookshelf-id';
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'fork-bookshelf-sidebar-collapsed';
export const SIDEBAR_WIDTH_STORAGE_KEY = 'fork-bookshelf-sidebar-width';
export const SIDEBAR_MOBILE_WIDTH_STORAGE_KEY = 'fork-bookshelf-sidebar-mobile-width';
export const SIDEBAR_MOBILE_PINNED_STORAGE_KEY = 'fork-bookshelf-sidebar-mobile-pinned';

const MIN_SHELF_SIDEBAR_PX = 180;
const MAX_SHELF_SIDEBAR_PX = 480;
const DEFAULT_SHELF_SIDEBAR_PX = 240;

const MOBILE_ICON_ONLY_PX = 56;
const MOBILE_COMPACT_THRESHOLD_PX = 110;
const MAX_MOBILE_SIDEBAR_PX = 340;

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
  mobilePinned?: boolean;
  onToggleMobilePinned?: () => void;
  desktopPinned?: boolean;
  onToggleDesktopPinned?: () => void;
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
  mobilePinned: controlledMobilePinned,
  onToggleMobilePinned,
  desktopPinned = true,
  onToggleDesktopPinned,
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

  const [sidebarWidthPx, setSidebarWidthPx] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_SHELF_SIDEBAR_PX;
    const raw = Number(window.localStorage?.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
    return Number.isFinite(raw) && raw >= MIN_SHELF_SIDEBAR_PX && raw <= MAX_SHELF_SIDEBAR_PX
      ? raw
      : DEFAULT_SHELF_SIDEBAR_PX;
  });
  const [mobileWidthPx, setMobileWidthPx] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_SHELF_SIDEBAR_PX;
    const raw = Number(window.localStorage?.getItem(SIDEBAR_MOBILE_WIDTH_STORAGE_KEY));
    return Number.isFinite(raw) && raw >= MOBILE_ICON_ONLY_PX && raw <= MAX_MOBILE_SIDEBAR_PX
      ? raw
      : DEFAULT_SHELF_SIDEBAR_PX;
  });
  const [uncontrolledMobilePinned, setUncontrolledMobilePinned] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage?.getItem(SIDEBAR_MOBILE_PINNED_STORAGE_KEY) === '1';
  });
  const mobilePinned = controlledMobilePinned ?? uncontrolledMobilePinned;
  const [isResizing, setIsResizing] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    shelf: BookshelfDefinition;
    x: number;
    y: number;
  } | null>(null);
  const [renamingShelf, setRenamingShelf] = useState<BookshelfDefinition | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deletingShelf, setDeletingShelf] = useState<BookshelfDefinition | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  useEffect(() => clearLongPress, []);

  useEffect(() => {
    if (!contextMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [contextMenu]);

  const openShelfContextMenu = (shelf: BookshelfDefinition, clientX: number, clientY: number) => {
    const menuWidth = 216;
    const menuHeight = isBuiltinBookshelf(shelf.id) ? 104 : 152;
    const x =
      typeof window !== 'undefined'
        ? Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8))
        : clientX;
    const y =
      typeof window !== 'undefined'
        ? Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8))
        : clientY;
    setContextMenu({ shelf, x, y });
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingShelf) return;
    const trimmed = renameValue.trim();
    if (!trimmed && !isBuiltinBookshelf(renamingShelf.id)) return;
    const targetId = renamingShelf.id;
    setRenamingShelf(null);
    try {
      await updateBookshelf(envConfig, targetId, (s) => ({ ...s, name: trimmed }));
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to save bookshelves.'),
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingShelf) return;
    const target = deletingShelf;
    setDeletingShelf(null);
    try {
      const current = readBookshelves(useSettingsStore.getState().settings);
      const next = current.filter((s) => s.id !== target.id);
      if (!next.some((s) => s.enabled)) return;
      await saveBookshelfDraft(envConfig, current, next);
      if (activeShelfId === target.id) {
        onSelectShelf(DEFAULT_BOOKSHELF_ID);
      }
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to save bookshelves.'),
      });
    }
  };

  const toggleMobilePinned = () => {
    if (onToggleMobilePinned) {
      onToggleMobilePinned();
      return;
    }
    const next = !mobilePinned;
    setUncontrolledMobilePinned(next);
    try {
      window.localStorage?.setItem(SIDEBAR_MOBILE_PINNED_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    if (next && mobileOpen) onCloseMobile();
  };

  const prevMobileWidthRef = useRef<number | null>(null);

  const expandMobileToMax = () => {
    prevMobileWidthRef.current = mobileWidthPx;
    const maxPx =
      typeof window !== 'undefined'
        ? Math.min(MAX_MOBILE_SIDEBAR_PX, Math.round(window.innerWidth * 0.78))
        : MAX_MOBILE_SIDEBAR_PX;
    setMobileWidthPx(maxPx);
    try {
      window.localStorage?.setItem(SIDEBAR_MOBILE_WIDTH_STORAGE_KEY, String(maxPx));
    } catch {
      // Ignore storage errors
    }
  };

  const collapseMobileToPrevious = () => {
    const target =
      prevMobileWidthRef.current && prevMobileWidthRef.current < MOBILE_COMPACT_THRESHOLD_PX
        ? prevMobileWidthRef.current
        : MOBILE_ICON_ONLY_PX;
    prevMobileWidthRef.current = null;
    setMobileWidthPx(target);
    try {
      window.localStorage?.setItem(SIDEBAR_MOBILE_WIDTH_STORAGE_KEY, String(target));
    } catch {
      // Ignore storage errors
    }
  };

  const startMobileResize = (
    event: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    const startX = 'touches' in event ? event.touches[0]!.clientX : event.clientX;
    const startWidth = mobileWidthPx;
    const maxPx = Math.min(MAX_MOBILE_SIDEBAR_PX, Math.round(window.innerWidth * 0.78));
    let latestWidth = startWidth;
    setIsResizing(true);

    const onMove = (moveEvent: MouseEvent | TouchEvent) => {
      const clientX =
        'touches' in moveEvent ? moveEvent.touches[0]!.clientX : moveEvent.clientX;
      const delta = isRtl ? startX - clientX : clientX - startX;
      latestWidth = Math.max(
        MOBILE_ICON_ONLY_PX,
        Math.min(maxPx, Math.round(startWidth + delta)),
      );
      setMobileWidthPx(latestWidth);
    };

    const onEnd = () => {
      setIsResizing(false);
      // Snap cleanly to icon-only width when dragged narrow
      const snapped = latestWidth < 92 ? MOBILE_ICON_ONLY_PX : latestWidth;
      setMobileWidthPx(snapped);
      try {
        window.localStorage?.setItem(SIDEBAR_MOBILE_WIDTH_STORAGE_KEY, String(snapped));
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

  const topPadding =
    appService?.hasSafeAreaInset && insets
      ? `max(${insets.top}px, ${systemUIVisible ? statusBarHeight : 0}px)`
      : '0px';
  const bottomPadding = appService?.hasSafeAreaInset && insets ? `${insets.bottom}px` : '0px';
  const startInset =
    appService?.hasSafeAreaInset && insets ? (isRtl ? insets.right : insets.left) : 0;

  const renderSidebarContent = (
    isCompact: boolean,
    mobileMode: 'desktop' | 'mobile-drawer' | 'mobile-pinned',
  ) => (
    <div className='flex h-full min-h-0 flex-col'>
      {/* Header */}
      <div
        className={clsx(
          'border-base-300/60 flex h-[52px] shrink-0 items-center border-b px-2 sm:h-[44px]',
          isCompact ? 'justify-center' : 'justify-between px-3',
        )}
      >
        {!isCompact && (
          <span className='text-base-content/85 truncate text-sm font-semibold tracking-tight'>
            {_('Bookshelves')}
          </span>
        )}
        {mobileMode !== 'desktop' ? (
          mobileMode === 'mobile-pinned' && isCompact ? (
            <button
              type='button'
              onClick={expandMobileToMax}
              aria-label={_('Expand sidebar')}
              title={_('Expand sidebar')}
              className='btn btn-ghost btn-circle flex h-9 min-h-9 w-9 items-center justify-center p-0'
            >
              <MdViewSidebar aria-hidden='true' className='h-5 w-5 rtl:-scale-x-100' />
            </button>
          ) : (
            <div className='flex items-center gap-0.5'>
              <button
                type='button'
                onClick={() => {
                  const isDesktopViewport =
                    typeof window !== 'undefined' && window.innerWidth >= 768;
                  if (mobileMode === 'mobile-drawer' && isDesktopViewport && onToggleDesktopPinned) {
                    onToggleDesktopPinned();
                  } else {
                    toggleMobilePinned();
                  }
                }}
                aria-label={mobileMode === 'mobile-pinned' ? _('Unpin sidebar') : _('Pin sidebar')}
                title={mobileMode === 'mobile-pinned' ? _('Unpin sidebar') : _('Pin sidebar')}
                className={clsx(
                  'btn btn-ghost btn-circle flex h-9 min-h-9 w-9 items-center justify-center p-0',
                  mobileMode === 'mobile-pinned' && 'text-primary',
                )}
              >
                {mobileMode === 'mobile-pinned' ? (
                  <MdPushPin aria-hidden='true' className='h-4 w-4' />
                ) : (
                  <MdOutlinePushPin aria-hidden='true' className='h-4 w-4' />
                )}
              </button>
              {mobileMode === 'mobile-pinned' && !isCompact && (
                <button
                  type='button'
                  onClick={collapseMobileToPrevious}
                  aria-label={_('Collapse sidebar')}
                  title={_('Collapse sidebar')}
                  className='btn btn-ghost btn-circle flex h-9 min-h-9 w-9 items-center justify-center p-0'
                >
                  <MdChevronLeft aria-hidden='true' className='h-5 w-5 rtl:-scale-x-100' />
                </button>
              )}
              {mobileMode === 'mobile-drawer' && !isCompact && (
                <button
                  type='button'
                  onClick={onCloseMobile}
                  aria-label={_('Close sidebar')}
                  className='btn btn-ghost btn-circle flex h-9 min-h-9 w-9 items-center justify-center p-0'
                >
                  <MdClose aria-hidden='true' className='h-5 w-5' />
                </button>
              )}
            </div>
          )
        ) : (
          <div className='flex items-center gap-0.5'>
            {!isCompact && onToggleDesktopPinned && (
              <button
                type='button'
                onClick={onToggleDesktopPinned}
                aria-label={desktopPinned ? _('Unpin sidebar') : _('Pin sidebar')}
                title={desktopPinned ? _('Unpin sidebar') : _('Pin sidebar')}
                className={clsx(
                  'btn btn-ghost btn-circle flex h-8 min-h-8 w-8 items-center justify-center p-0',
                  desktopPinned && 'text-primary',
                )}
              >
                {desktopPinned ? (
                  <MdPushPin aria-hidden='true' className='h-4 w-4' />
                ) : (
                  <MdOutlinePushPin aria-hidden='true' className='h-4 w-4' />
                )}
              </button>
            )}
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
          </div>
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
                  onClick={() => {
                    if (suppressNextClickRef.current) {
                      suppressNextClickRef.current = false;
                      return;
                    }
                    handleShelfClick(definition.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openShelfContextMenu(definition, e.clientX, e.clientY);
                  }}
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    suppressNextClickRef.current = false;
                    clearLongPress();
                    longPressOriginRef.current = { x: e.clientX, y: e.clientY };
                    const x = e.clientX;
                    const y = e.clientY;
                    longPressTimerRef.current = setTimeout(() => {
                      suppressNextClickRef.current = true;
                      openShelfContextMenu(definition, x, y);
                    }, 1000);
                  }}
                  onPointerMove={(e) => {
                    const origin = longPressOriginRef.current;
                    if (!origin) return;
                    if (
                      Math.abs(e.clientX - origin.x) > 10 ||
                      Math.abs(e.clientY - origin.y) > 10
                    ) {
                      clearLongPress();
                    }
                  }}
                  onPointerUp={clearLongPress}
                  onPointerCancel={clearLongPress}
                  onPointerLeave={clearLongPress}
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

      {/* Footer: Manage Bookshelves */}
      <div className='border-base-300/60 flex shrink-0 flex-col gap-1 border-t p-2'>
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
      {/* Desktop & Tablet persistent collapsible sidebar (md and up, when pinned) */}
      {desktopPinned && (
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
          {renderSidebarContent(collapsed, 'desktop')}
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
      )}

      {/* Mobile pinned sidebar (< md): stays docked beside books at chosen width (down to icon-only 56px) */}
      {mobilePinned && (
        <aside
          aria-label={_('Bookshelves')}
          className={clsx(
            'bg-base-100/80 eink:bg-base-100 border-base-300/70 eink-bordered relative flex shrink-0 flex-col border-e md:hidden',
            !isResizing && 'not-eink:transition-[width] duration-150',
          )}
          style={{
            width: `${mobileWidthPx}px`,
            paddingTop: topPadding,
            paddingBottom: bottomPadding,
            paddingInlineStart: startInset ? `${startInset}px` : undefined,
          }}
        >
          {renderSidebarContent(mobileWidthPx < MOBILE_COMPACT_THRESHOLD_PX, 'mobile-pinned')}
          <div
            role='slider'
            tabIndex={0}
            aria-label={_('Resize Sidebar')}
            aria-orientation='horizontal'
            aria-valuemin={MOBILE_ICON_ONLY_PX}
            aria-valuemax={MAX_MOBILE_SIDEBAR_PX}
            aria-valuenow={mobileWidthPx}
            onMouseDown={startMobileResize}
            onTouchStart={startMobileResize}
            className={clsx(
              'group absolute top-0 z-20 flex h-full w-3 cursor-col-resize touch-none items-center justify-center bg-transparent',
              isRtl ? '-left-1.5' : '-right-1.5',
            )}
          >
            <div className='bg-base-content/25 group-active:bg-primary h-10 w-1 rounded-full transition-colors' />
          </div>
        </aside>
      )}

      {/* Slide-over drawer (mobile when !mobilePinned, or desktop when !desktopPinned) */}
      {mobileOpen && (!mobilePinned || !desktopPinned) && (
        <div
          className={clsx(
            'fixed inset-0 z-50',
            mobilePinned && !desktopPinned
              ? 'hidden md:flex'
              : !mobilePinned && desktopPinned
                ? 'flex md:hidden'
                : 'flex',
          )}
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
              'bg-base-100 border-base-300/80 eink-bordered relative z-10 flex h-full max-w-[85vw] flex-col overscroll-contain border-e shadow-xl',
            )}
            style={{
              width: `${mobileWidthPx}px`,
              paddingTop: topPadding,
              paddingBottom: bottomPadding,
              paddingInlineStart: startInset ? `${startInset}px` : undefined,
            }}
          >
            {renderSidebarContent(mobileWidthPx < MOBILE_COMPACT_THRESHOLD_PX, 'mobile-drawer')}
            <div
              role='slider'
              tabIndex={0}
              aria-label={_('Resize Sidebar')}
              aria-orientation='horizontal'
              aria-valuemin={MOBILE_ICON_ONLY_PX}
              aria-valuemax={MAX_MOBILE_SIDEBAR_PX}
              aria-valuenow={mobileWidthPx}
              onMouseDown={startMobileResize}
              onTouchStart={startMobileResize}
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

      {/* Bookshelf right-click / long-press context menu */}
      {contextMenu && (
        <div
          className='fixed inset-0 z-[70]'
          onClick={() => setContextMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu(null);
          }}
        >
          <div
            role='menu'
            aria-label={contextMenu.shelf.name || _(bookshelfName(contextMenu.shelf))}
            className='bg-base-100 border-base-300/80 eink-bordered fixed flex w-52 flex-col overflow-hidden rounded-xl border py-1 shadow-2xl'
            style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type='button'
              role='menuitem'
              className='hover:bg-base-200 flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-start text-sm'
              onClick={() => {
                const shelf = contextMenu.shelf;
                setContextMenu(null);
                setRenameValue(shelf.name || _(bookshelfName(shelf)));
                setRenamingShelf(shelf);
              }}
            >
              <MdEdit aria-hidden='true' className='h-4 w-4 shrink-0' />
              <span>{_('Rename')}</span>
            </button>
            <button
              type='button'
              role='menuitem'
              className='hover:bg-base-200 flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-start text-sm'
              onClick={() => {
                const shelf = contextMenu.shelf;
                setContextMenu(null);
                if (mobileOpen) onCloseMobile();
                eventDispatcher.dispatch('show-watched-folders', { shelfId: shelf.id });
              }}
            >
              <MdFolderCopy aria-hidden='true' className='h-4 w-4 shrink-0' />
              <span>{_('Watched Folders')}</span>
            </button>
            <button
              type='button'
              role='menuitem'
              className='hover:bg-base-200 flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-start text-sm'
              onClick={() => {
                const shelf = contextMenu.shelf;
                setContextMenu(null);
                if (mobileOpen) onCloseMobile();
                eventDispatcher.dispatch('show-bookshelves', { shelfId: shelf.id });
              }}
            >
              <MdSettings aria-hidden='true' className='h-4 w-4 shrink-0' />
              <span>{_('Shelf settings')}</span>
            </button>
            {!isBuiltinBookshelf(contextMenu.shelf.id) && (
              <>
                <div className='border-base-200 my-0.5 border-t' />
                <button
                  type='button'
                  role='menuitem'
                  className='text-error hover:bg-error/10 flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-start text-sm'
                  onClick={() => {
                    const shelf = contextMenu.shelf;
                    setContextMenu(null);
                    setDeletingShelf(shelf);
                  }}
                >
                  <MdDeleteOutline aria-hidden='true' className='h-4 w-4 shrink-0' />
                  <span>{_('Delete')}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Rename shelf dialog */}
      {renamingShelf && (
        <Dialog
          id='sidebar-rename-shelf'
          isOpen
          title={_('Rename bookshelf')}
          className='z-[75]'
          boxClassName='h-auto! max-h-[80vh]! sm:max-w-md'
          onClose={() => setRenamingShelf(null)}
        >
          <form onSubmit={(e) => void handleConfirmRename(e)} className='space-y-4 pb-2'>
            <input
              type='text'
              autoFocus
              maxLength={120}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder={_('Bookshelf name')}
              aria-label={_('Bookshelf name')}
              className='input input-bordered eink-bordered w-full text-sm'
            />
            <div className='flex justify-end gap-2'>
              <button
                type='button'
                className='btn btn-ghost eink-bordered min-h-10'
                onClick={() => setRenamingShelf(null)}
              >
                {_('Cancel')}
              </button>
              <button
                type='submit'
                disabled={!renameValue.trim() && !isBuiltinBookshelf(renamingShelf.id)}
                className='btn btn-primary btn-contrast eink-bordered min-h-10'
              >
                {_('Save')}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Delete shelf confirmation dialog */}
      {deletingShelf && (
        <Dialog
          id='sidebar-delete-shelf'
          isOpen
          title={_('Delete bookshelf?')}
          className='z-[75]'
          boxClassName='h-auto! max-h-[80vh]! sm:max-w-md'
          onClose={() => setDeletingShelf(null)}
        >
          <p className='text-sm'>
            {_('Delete “{{name}}”? Your books will stay in the library.', {
              name: deletingShelf.name,
            })}
          </p>
          <div className='mt-6 flex justify-end gap-2 pb-2'>
            <button
              type='button'
              autoFocus
              className='btn btn-ghost eink-bordered min-h-10'
              onClick={() => setDeletingShelf(null)}
            >
              {_('Cancel')}
            </button>
            <button
              type='button'
              className='btn btn-error eink-contrast min-h-10'
              onClick={() => void handleConfirmDelete()}
            >
              {_('Delete')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
};

export default BookshelfSidebar;
