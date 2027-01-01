import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  MdAdd,
  MdArrowBackIosNew,
  MdChevronLeft,
  MdChevronRight,
  MdClose,
  MdCollectionsBookmark,
  MdDragIndicator,
  MdEdit,
  MdHistory,
  MdHeadphones,
  MdMenu,
  MdPodcasts,
  MdLibraryBooks,
  MdMoreHoriz,
  MdRssFeed,
  MdTaskAlt,
} from 'react-icons/md';
import { OverlayScrollbarsComponent, useOverlayScrollbars } from 'overlayscrollbars-react';
import Dialog from '@/components/Dialog';
import Dropdown from '@/components/Dropdown';
import Menu from '@/components/Menu';
import MenuItem from '@/components/MenuItem';
import BoxedList from '@/components/settings/primitives/BoxedList';
import NavigationRow from '@/components/settings/primitives/NavigationRow';
import SettingsRow from '@/components/settings/primitives/SettingsRow';
import SettingsSelect from '@/components/settings/primitives/SettingsSelect';
import SettingsSwitchRow from '@/components/settings/primitives/SettingsSwitchRow';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useOPDSShelfStore } from '@/store/opdsShelfStore';
import { isAbsBookOrphaned, useABSServerStore } from '@/store/absServerStore';
import { useMedianPageDurationsSecs } from '@/hooks/useMedianPageDurationSecs';
import { useBookshelfDate } from '@/hooks/useBookshelfDate';
import { useEnsureSettingsLoaded } from '@/hooks/useEnsureSettingsLoaded';
import { useEnv } from '@/context/EnvContext';
import { saveSysSettings } from '@/helpers/settings';
import { eventDispatcher } from '@/utils/event';
import {
  METADATA_SORT_BY_ORDER,
  getGlobalBookshelfSort,
  resolveBookshelfMetadataSort,
  resolveBookshelfSort,
  resolveLibrarySortOrder,
} from '@/services/bookshelves/sorting';
import { resolveBookshelfGroupBy } from '@/services/bookshelves/grouping';
import {
  ensureLibraryGroupByType,
  getCalibreGroupColumns,
  isCalibreGroupBy,
} from '../utils/libraryUtils';
import {
  LibraryMetadataSortByType,
  LibrarySortByType,
  LibrarySortCriterion,
} from '@/types/settings';
import {
  bookshelfName,
  resolveBookshelfLayout,
  bookshelfSchema,
  createBookshelf,
  createManualBookshelf,
  defaultBookshelves,
  insertBookshelf,
  isBuiltinBookshelf,
  BOOKSHELF_SORT_LABELS,
  BOOKSHELF_GROUP_LABELS,
  RECENT_BOOKSHELF_ID,
  AUDIOBOOKS_BOOKSHELF_ID,
  PODCASTS_BOOKSHELF_ID,
  DEFAULT_BOOKSHELF_ID,
  FINISHED_BOOKSHELF_ID,
} from '@/services/bookshelves/definitions';
import { readBookshelves } from '@/services/bookshelves/state';
import { saveBookshelfDraft } from '@/services/bookshelves/persistence';
import { discoverBookshelfFields } from '@/services/bookshelves/fields';
import { evaluateBookshelves, matchBookshelves } from '@/services/bookshelves/evaluate';
import { presentBookshelf } from '@/services/bookshelves/presentation';
import { getShelfEntryHash } from '@/services/opds/types';
import type { BookshelfDefinition } from '@/types/bookshelf';
import BookshelfFilterEditor from './BookshelfFilterEditor';
import BookshelfStream, { type ShelfSection } from './BookshelfStream';
import BookshelfItem from './BookshelfItem';
import OPDSShelfItem, { createOPDSShelfBooks, getOPDSShelfURL } from './OPDSShelfItem';
import SortPriorityList from './SortPriorityList';

const noop = () => {};
const noopAsync = async () => false;

const MANAGE_SIDEBAR_WIDTH_KEY = 'fork-manage-bookshelves-sidebar-width';
const MANAGE_SIDEBAR_COLLAPSED_KEY = 'fork-manage-bookshelves-sidebar-collapsed';
const MIN_MANAGE_SIDEBAR_PX = 180;
const MAX_MANAGE_SIDEBAR_PX = 400;
const DEFAULT_MANAGE_SIDEBAR_PX = 240;

function BookshelfSidebarRow({
  shelf,
  selected,
  compact,
  onSelect,
  onMove,
  onRename,
}: {
  shelf: BookshelfDefinition;
  selected: boolean;
  compact: boolean;
  onSelect: () => void;
  onMove: (direction: number) => void;
  onRename: (name: string) => void;
}) {
  const _ = useTranslation();
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({
    id: shelf.id,
    disabled: editing,
    transition: null,
  });
  const name = shelf.name || _(bookshelfName(shelf));
  const Icon =
    shelf.id === RECENT_BOOKSHELF_ID
      ? MdHistory
      : shelf.id === DEFAULT_BOOKSHELF_ID
        ? MdLibraryBooks
        : shelf.id === AUDIOBOOKS_BOOKSHELF_ID
          ? MdHeadphones
          : shelf.id === PODCASTS_BOOKSHELF_ID
            ? MdPodcasts
            : shelf.id === FINISHED_BOOKSHELF_ID
              ? MdTaskAlt
              : shelf.opds
                ? MdRssFeed
                : MdCollectionsBookmark;
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);
  const rename = () => {
    onSelect();
    setEditName(name);
    setEditing(true);
  };
  const finishRename = () => {
    const value = editName.trim();
    if (value !== name && (value || isBuiltinBookshelf(shelf.id))) onRename(value);
    setEditing(false);
  };
  return (
    <div
      ref={setNodeRef}
      data-bookshelf-control
      className={clsx(
        'group eink-bordered flex min-h-10 w-full items-center gap-1 rounded-lg transition-colors',
        selected
          ? 'bg-primary/15 text-primary font-semibold'
          : 'text-base-content/85 hover:bg-base-300/60',
        isDragging && 'bg-base-200 shadow-md',
      )}
      style={{ transform: CSS.Translate.toString(transform), zIndex: isDragging ? 20 : undefined }}
    >
      {editing && !compact ? (
        <input
          ref={inputRef}
          aria-label={_('Bookshelf name')}
          className='input input-sm eink-bordered bg-base-100 text-base-content h-10 w-full min-w-0 text-sm font-semibold'
          maxLength={120}
          value={editName}
          onChange={(e) => setEditName(e.target.value)}
          onBlur={finishRename}
          onKeyDownCapture={(e) => {
            if (e.nativeEvent.isComposing || !['Enter', 'Escape'].includes(e.key)) return;
            if (e.key === 'Enter') finishRename();
            else setEditing(false);
            e.preventDefault();
            e.stopPropagation();
            requestAnimationFrame(() => buttonRef.current?.focus());
          }}
        />
      ) : (
        <>
          <button
            ref={buttonRef}
            type='button'
            {...attributes}
            {...listeners}
            aria-pressed={selected}
            aria-keyshortcuts='F2 Alt+ArrowUp Alt+ArrowDown'
            data-bookshelf-tab={shelf.id}
            title={
              shelf.enabled
                ? _('{{name}} · Drag to reorder', { name })
                : _('{{name}} (disabled) · Drag to reorder', { name })
            }
            className={clsx(
              'flex min-h-10 min-w-0 flex-1 cursor-grab touch-pan-y select-none items-center gap-2 rounded-lg px-2 py-2 text-start text-sm active:cursor-grabbing',
              'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
              compact && 'justify-center px-0',
              !shelf.enabled && 'opacity-50 eink:opacity-100',
            )}
            onClick={onSelect}
            onDoubleClick={!compact ? rename : undefined}
            onTouchStartCapture={(e) => {
              listeners?.['onTouchStart']?.(e);
              e.stopPropagation();
            }}
            onKeyDownCapture={(e) => {
              if (e.key === 'F2' && !compact) rename();
              else if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                onMove(e.key === 'ArrowDown' ? 1 : -1);
              } else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {!compact && (
              <MdDragIndicator
                aria-hidden
                className='text-base-content/35 h-4 w-4 shrink-0 opacity-60 group-hover:opacity-100'
              />
            )}
            <Icon aria-hidden className='h-5 w-5 shrink-0' />
            {!compact && (
              <span className='min-w-0 flex-1 truncate' dir='auto'>
                {name}
              </span>
            )}
            {!shelf.enabled && <span className='sr-only'>({_('Disabled')})</span>}
          </button>
          {selected && !compact && (
            <button
              type='button'
              aria-label={_('Rename bookshelf')}
              title={_('Rename bookshelf')}
              className='btn btn-ghost h-8 min-h-8 w-8 shrink-0 px-0 focus-visible:ring-2 focus-visible:ring-base-content/15'
              onClick={rename}
            >
              <MdEdit aria-hidden className='h-4 w-4' />
            </button>
          )}
        </>
      )}
    </div>
  );
}

// Strips the one-shot editBookshelf/t widget-request params (see
// useOpenLaunchLinks) from the URL - shared by BookshelvesEditor, once it has
// acted on them, and BookshelvesDialog, when it closes before the editor ever
// mounted to do so itself - so a dismissed or already-handled request is
// never misapplied to a later, unrelated open of this dialog.
const clearWidgetRequestParams = (
  router: ReturnType<typeof useRouter>,
  searchParams: ReturnType<typeof useSearchParams>,
) => {
  const params = new URLSearchParams(searchParams?.toString());
  params.delete('editBookshelf');
  params.delete('t');
  router.replace(params.size ? `/library?${params}` : '/library');
};

export interface BookshelvesEditorHandle {
  flush: () => Promise<boolean>;
}
export function BookshelvesEditor({
  ref,
  initialShelfId,
  onShowCatalogs,
}: {
  ref?: Ref<BookshelvesEditorHandle>;
  initialShelfId?: string | null;
  tabsSlot?: HTMLElement | null;
  onShowCatalogs?: () => void;
}) {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const router = useRouter();
  const searchParams = useSearchParams();
  const settings = useSettingsStore((s) => s.settings);
  const viewMode = searchParams?.get('view') || settings.libraryViewMode;
  const globalSort = useMemo(
    () => getGlobalBookshelfSort(settings, searchParams),
    [settings, searchParams],
  );
  const globalGroupBy = ensureLibraryGroupByType(
    searchParams?.get('groupBy'),
    settings.libraryGroupBy,
  );
  const uiLanguage = localStorage.getItem('i18nextLng') || '';
  const library = useLibraryStore((s) => s.library);
  const servers = useABSServerStore((s) => s.servers);
  const [base] = useState(() => readBookshelves(settings));
  const [draft, setDraft] = useState(base);
  const [selectedId, setSelectedId] = useState(() => {
    if (initialShelfId && base.some((shelf) => shelf.id === initialShelfId)) {
      return initialShelfId;
    }
    const lastTab = localStorage.getItem('lastBookshelfTab');
    return base.find((shelf) => shelf.id === lastTab)?.id ?? base[0]!.id;
  });
  useEffect(() => {
    localStorage.setItem('lastBookshelfTab', selectedId);
  }, [selectedId]);
  // The widget configure dialog's Edit button (readest://widget-edit-shelf/{id})
  // lands here as /library?editBookshelf={id}&t=.... `t` is a per-tap nonce (see
  // useOpenLaunchLinks) that's always a real dependency change, so a repeat tap -
  // even for the same shelf, or one that arrives while this editor is already
  // open - is never missed (this editor otherwise only computes selectedId once,
  // at mount).
  const editBookshelfId = searchParams?.get('editBookshelf');
  const widgetRequestNonce = searchParams?.get('t');
  useEffect(() => {
    if (!editBookshelfId) return;
    // The draft, not the saved shelves: a shelf deleted in this open editor is
    // still saved until its removal lands, and selecting it would crash.
    setSelectedId((id) => draft.find((shelf) => shelf.id === editBookshelfId)?.id ?? id);
    clearWidgetRequestParams(router, searchParams);
  }, [draft, editBookshelfId, widgetRequestNonce]);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const [sidebarWidthPx, setSidebarWidthPx] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_MANAGE_SIDEBAR_PX;
    const raw = Number(window.localStorage?.getItem(MANAGE_SIDEBAR_WIDTH_KEY));
    return Number.isFinite(raw) && raw >= MIN_MANAGE_SIDEBAR_PX && raw <= MAX_MANAGE_SIDEBAR_PX
      ? raw
      : DEFAULT_MANAGE_SIDEBAR_PX;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage?.getItem(MANAGE_SIDEBAR_COLLAPSED_KEY) === 'true';
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [mobileShelvesOpen, setMobileShelvesOpen] = useState(false);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(MANAGE_SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const startSidebarResize = (
    event: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    const startX = 'touches' in event ? event.touches[0]!.clientX : event.clientX;
    const startWidth = sidebarWidthPx;
    const rtl =
      typeof document !== 'undefined' && getComputedStyle(document.documentElement).direction === 'rtl';
    const maxPx = Math.min(MAX_MANAGE_SIDEBAR_PX, Math.round(window.innerWidth * 0.45));
    let latestWidth = startWidth;
    setIsResizingSidebar(true);

    const onMove = (moveEvent: MouseEvent | TouchEvent) => {
      const clientX =
        'touches' in moveEvent ? moveEvent.touches[0]!.clientX : moveEvent.clientX;
      const delta = rtl ? startX - clientX : clientX - startX;
      latestWidth = Math.max(
        MIN_MANAGE_SIDEBAR_PX,
        Math.min(maxPx, Math.round(startWidth + delta)),
      );
      setSidebarWidthPx(latestWidth);
    };

    const onEnd = () => {
      setIsResizingSidebar(false);
      try {
        window.localStorage?.setItem(MANAGE_SIDEBAR_WIDTH_KEY, String(latestWidth));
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
  const [debounced, setDebounced] = useState(draft);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const saved = useRef(base);
  const latestValid = useRef(base);
  const lastValidShelf = useRef(new Map(base.map((s) => [s.id, s])));
  const includeBeforeExclusive = useRef(new Map<string, boolean>());
  const saveQueue = useRef(Promise.resolve(true));
  const mounted = useRef(true);
  const saveContext = useRef({ envConfig, _ });
  saveContext.current = { envConfig, _ };
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<{
    shelf: BookshelfDefinition;
    action: 'reset' | 'delete';
  } | null>(null);
  const [previewScroller, setPreviewScroller] = useState<HTMLElement | null>(null);
  const [initializePreviewScroll, previewScrollInstance] = useOverlayScrollbars({
    defer: true,
    options: {
      overflow: { x: 'hidden', y: 'scroll' },
      scrollbars: { autoHide: 'scroll', clickScroll: true },
      showNativeOverlaidScrollbars: false,
    },
    events: {
      initialized(instance) {
        const { viewport } = instance.elements();
        viewport.style.overflowX = 'var(--os-viewport-overflow-x)';
        viewport.style.overflowY = 'var(--os-viewport-overflow-y)';
      },
    },
  });
  useEffect(() => {
    const root = previewScroller?.parentElement;
    if (previewScroller && root)
      initializePreviewScroll({ target: root, elements: { viewport: previewScroller } });
    return () => previewScrollInstance()?.destroy();
  }, [previewScroller, initializePreviewScroll, previewScrollInstance]);
  const handlePreviewScrollerRef = useCallback((element: HTMLElement | Window | null) => {
    setPreviewScroller(element instanceof HTMLElement ? element : null);
  }, []);
  const actionsButtonRef = useRef<HTMLSpanElement>(null);
  const [renamingInHeader, setRenamingInHeader] = useState(false);
  const [headerEditName, setHeaderEditName] = useState('');
  const headerRenameInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setRenamingInHeader(false);
  }, [selectedId]);
  useEffect(() => {
    if (renamingInHeader) {
      headerRenameInputRef.current?.focus();
      headerRenameInputRef.current?.select();
    }
  }, [renamingInHeader]);
  const startHeaderRename = () => {
    setHeaderEditName(tabName(selectedId));
    setRenamingInHeader(true);
  };
  const finishHeaderRename = () => {
    const value = headerEditName.trim();
    const currentName = tabName(selectedId);
    if (value !== currentName && (value || isBuiltinBookshelf(selectedId))) {
      update({ name: value });
    }
    setRenamingInHeader(false);
  };
  const cancelConfirmation = (focus?: HTMLElement | null) => {
    setConfirmation(null);
    (focus ?? actionsButtonRef.current)?.focus();
  };
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const tabName = (id: string | number) => {
    const shelf = draft.find((s) => s.id === id);
    return shelf ? shelf.name || _(bookshelfName(shelf)) : '';
  };
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(draft), 180);
    return () => clearTimeout(timer);
  }, [draft]);
  const selected = draft.find((s) => s.id === selectedId)!;
  const useGlobalGrouping = selected.useGlobalGrouping !== false;
  const selectedGroupBy = resolveBookshelfGroupBy(selected, globalGroupBy);
  const useGlobalSort = selected.useGlobalSort !== false;
  const selectedSort = resolveBookshelfSort(selected, globalSort);
  const books = useMemo(
    () => library.filter((b) => !b.deletedAt && !isAbsBookOrphaned(b)),
    [library, servers, settings],
  );
  const fields = useMemo(() => discoverBookshelfFields(books), [books]);
  const previewDefinitions = useMemo(
    () =>
      debounced.map((s) => ({
        ...s,
        enabled: s.id === selectedId || s.enabled,
        sort: resolveBookshelfSort(s, globalSort),
      })),
    [debounced, selectedId, globalSort],
  );
  const pageDurations = useMedianPageDurationsSecs(
    library,
    previewDefinitions.some((s) => {
      const sort = resolveBookshelfMetadataSort(s);
      return s.enabled && (sort.by === 'timeRemaining' || sort.thenBy === 'timeRemaining');
    }),
  );
  const today = useBookshelfDate(previewDefinitions);
  const preview = useMemo(
    () =>
      evaluateBookshelves(
        books,
        previewDefinitions,
        uiLanguage,
        pageDurations,
        matchBookshelves(books, previewDefinitions, today),
      ).find((s) => s.definition.id === selectedId),
    [books, previewDefinitions, selectedId, uiLanguage, pageDurations, today],
  );
  const opdsList = useOPDSShelfStore((s) => (selected.opds ? s.lists[selected.id] : undefined));
  const previewSections = useMemo<ShelfSection[]>(
    () =>
      preview
        ? [
            {
              definition: {
                ...preview.definition,
                layout: resolveBookshelfLayout(preview.definition, viewMode),
              },
              items: preview.definition.opds
                ? createOPDSShelfBooks(opdsList?.entries ?? [], books)
                : presentBookshelf(
                    preview,
                    { ...settings, libraryGroupBy: globalGroupBy },
                    uiLanguage,
                    pageDurations,
                  ),
            },
          ]
        : [],
    [preview, opdsList, books, settings, globalGroupBy, viewMode, uiLanguage, pageDurations],
  );
  const results = draft.map((s) => ({ shelf: s, result: bookshelfSchema.safeParse(s) }));
  const invalid = results.find((s) => !s.result.success);
  const enabledCount = draft.filter((s) => s.enabled).length;
  const priorityShelf = draft.find(
    (s) => s.id === FINISHED_BOOKSHELF_ID && s.enabled && s.exclusive,
  );
  const validation =
    invalid && !invalid.result.success
      ? `${invalid.shelf.name || _(bookshelfName(invalid.shelf))}: ${_(invalid.result.error.issues[0]?.message || 'Complete every filter condition.')}`
      : !enabledCount
        ? _('Keep at least one bookshelf enabled.')
        : '';
  const update = (patch: Partial<BookshelfDefinition>) => {
    setError('');
    setDraft((shelves) => shelves.map((s) => (s.id === selectedId ? { ...s, ...patch } : s)));
  };
  const move = (id: string, target: number) => {
    const index = draft.findIndex((s) => s.id === id);
    if (index < 0 || target < 0 || target >= draft.length) return;
    const next = arrayMove(draft, index, target);
    setDraft(next);
    setDebounced(next);
  };
  // One incomplete shelf must not freeze the others: each shelf falls back to its own last valid
  // version, and a shelf that was never valid is left out of the snapshot.
  results.forEach(({ shelf, result }) => {
    if (result.success) lastValidShelf.current.set(shelf.id, shelf);
  });
  const validDraft = draft.flatMap((s) => lastValidShelf.current.get(s.id) ?? []);
  if (enabledCount && validDraft.some((s) => s.enabled)) latestValid.current = validDraft;
  const flush = useCallback(() => {
    const snapshot = latestValid.current;
    const persist = async () => {
      if (JSON.stringify(saved.current) === JSON.stringify(snapshot)) return true;
      const { envConfig, _ } = saveContext.current;
      if (mounted.current) {
        setSaving(true);
        setSavedNotice(false);
        setError('');
      }
      try {
        await saveBookshelfDraft(envConfig, saved.current, snapshot);
        saved.current = snapshot;
        if (mounted.current) {
          setSavedNotice(true);
        }
        return true;
      } catch (cause) {
        if (mounted.current)
          setError(cause instanceof Error ? _(cause.message) : _('Failed to save bookshelves.'));
        return false;
      } finally {
        if (mounted.current) setSaving(false);
      }
    };
    saveQueue.current = saveQueue.current.then(persist, persist);
    return saveQueue.current;
  }, []);
  useImperativeHandle(ref, () => ({ flush }), [flush]);
  useEffect(() => {
    setSavedNotice(false);
    const timer = setTimeout(() => void flush(), 180);
    return () => clearTimeout(timer);
  }, [draft, flush]);
  useEffect(() => {
    if (!savedNotice) return;
    const timer = setTimeout(() => setSavedNotice(false), 2000);
    return () => clearTimeout(timer);
  }, [savedNotice]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void flush();
    };
  }, [flush]);
  const [showSortOptionsPicker, setShowSortOptionsPicker] = useState(false);
  const visibleSortCriteria = useMemo(() => {
    const raw =
      settings.libraryVisibleSortCriteria && settings.libraryVisibleSortCriteria.length > 0
        ? settings.libraryVisibleSortCriteria
        : [LibrarySortByType.Title, LibrarySortByType.Updated, LibrarySortByType.Author];
    const set = new Set<LibraryMetadataSortByType>(raw);
    set.add(LibrarySortByType.Title);
    return set;
  }, [settings.libraryVisibleSortCriteria]);
  const toggleVisibleSortCriterion = async (key: LibraryMetadataSortByType) => {
    if (key === LibrarySortByType.Title) return;
    const next = new Set(visibleSortCriteria);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    next.add(LibrarySortByType.Title);
    await saveSysSettings(envConfig, 'libraryVisibleSortCriteria', Array.from(next));
  };
  const sortLabels = Object.fromEntries(
    METADATA_SORT_BY_ORDER.map((value) => [value, _(BOOKSHELF_SORT_LABELS[value])]),
  ) as Record<LibraryMetadataSortByType, string>;
  const calibreGroupByOptions = useMemo(() => getCalibreGroupColumns(library), [library]);
  const shelfPriorityOrder = useMemo(
    () =>
      resolveLibrarySortOrder(
        settings,
        selectedSort,
        useGlobalSort ? searchParams : null,
        useGlobalSort ? undefined : selected.sortOrder,
      ),
    [settings, selectedSort, useGlobalSort, searchParams, selected.sortOrder],
  );
  const applyShelfSortOrder = (next: LibrarySortCriterion[]) => {
    const [primary, secondary] = next;
    if (!primary) return;
    update({
      useGlobalSort: false,
      sort: {
        by: primary.by,
        ascending: primary.ascending,
        thenBy: secondary ? secondary.by : 'none',
        thenAscending: secondary ? secondary.ascending : true,
      },
      sortOrder: next,
    });
  };
  const toggleShelfSortDirection = (by: LibraryMetadataSortByType) => {
    const next = shelfPriorityOrder.map((c) =>
      c.by === by ? { ...c, ascending: !c.ascending } : c,
    );
    applyShelfSortOrder(next);
  };
  const renderPreview = useCallback<React.ComponentProps<typeof BookshelfStream>['renderItem']>(
    (item, mode, shelf) => {
      const book = shelf.opds && 'hash' in item && item;
      const entry = book && opdsList?.entries.find((e) => getShelfEntryHash(e) === book.hash);
      return (
        <div inert className='pointer-events-none h-full select-none'>
          {entry ? (
            <OPDSShelfItem book={book} entry={entry} shelf={shelf} mode={mode} onOpen={noop} />
          ) : (
            <BookshelfItem
              item={item}
              mode={mode}
              masonry={shelf.layout === 'masonry'}
              coverFit={shelf.coverFit || 'crop'}
              skeuomorphicCovers={shelf.skeuomorphicCovers}
              showPageCount={shelf.showPageCount}
              coverOnly={!!shelf.coverOnly && mode === 'grid'}
              isSelectMode={false}
              itemSelected={false}
              transferProgress={null}
              setLoading={noop}
              toggleSelection={noop}
              handleGroupBooks={noop}
              handleBookUpload={noopAsync}
              handleBookDownload={noopAsync}
              handleBookDelete={noopAsync}
              handleSetSelectMode={noop}
              handleShowDetailsBook={noop}
              handleLibraryNavigation={noop}
              handleUpdateReadingStatus={noop}
              showTimeRemaining={
                resolveBookshelfMetadataSort(shelf).by === 'timeRemaining' ||
                resolveBookshelfMetadataSort(shelf).thenBy === 'timeRemaining'
              }
            />
          )}
        </div>
      );
    },
    [opdsList],
  );
  const addBookshelf = () => {
    let number = 1;
    while (draft.some((s) => s.name === _('New bookshelf {{number}}', { number }))) number++;
    const shelf = createManualBookshelf(_('New bookshelf {{number}}', { number }));
    setDraft(insertBookshelf(draft, shelf));
    setSelectedId(shelf.id);
  };
  const renderSidebarBody = (compact: boolean, isMobileDrawer: boolean) => (
    <div ref={isMobileDrawer ? undefined : sidebarRef} className='flex h-full min-h-0 flex-col'>
      <div
        className={clsx(
          'border-base-300/60 flex h-11 shrink-0 items-center border-b px-2.5',
          compact ? 'justify-center' : 'justify-between',
        )}
      >
        {!compact && (
          <span className='text-base-content/75 truncate text-xs font-semibold uppercase tracking-wider'>
            {_('Bookshelves')}
          </span>
        )}
        {isMobileDrawer ? (
          <button
            type='button'
            onClick={() => setMobileShelvesOpen(false)}
            aria-label={_('Close')}
            className='btn btn-ghost btn-circle flex h-8 min-h-8 w-8 items-center justify-center p-0'
          >
            <MdClose aria-hidden className='h-4 w-4' />
          </button>
        ) : (
          <button
            type='button'
            onClick={toggleSidebarCollapsed}
            aria-label={compact ? _('Expand sidebar') : _('Collapse sidebar')}
            title={compact ? _('Expand sidebar') : _('Collapse sidebar')}
            className='btn btn-ghost btn-circle flex h-8 min-h-8 w-8 items-center justify-center p-0'
          >
            {compact ? (
              <MdChevronRight aria-hidden className='h-5 w-5 rtl:-scale-x-100' />
            ) : (
              <MdChevronLeft aria-hidden className='h-5 w-5 rtl:-scale-x-100' />
            )}
          </button>
        )}
      </div>

      <div
        className='flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2'
        role='group'
        aria-label={_('Bookshelves')}
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{
            announcements: {
              onDragStart: ({ active }) => _('Picked up {{name}}.', { name: tabName(active.id) }),
              onDragOver: ({ active, over }) =>
                over
                  ? _('{{name}}: position {{position}}.', {
                      name: tabName(active.id),
                      position: draft.findIndex((s) => s.id === over.id) + 1,
                    })
                  : undefined,
              onDragEnd: ({ active }) => _('Dropped {{name}}.', { name: tabName(active.id) }),
              onDragCancel: () => _('Reordering cancelled.'),
            },
            screenReaderInstructions: {
              draggable: _(
                'Drag to reorder, or use Alt + Up or Down arrow keys. Press F2 to rename.',
              ),
            },
          }}
          onDragEnd={({ active, over }) => {
            if (over && active.id !== over.id)
              move(
                String(active.id),
                draft.findIndex((s) => s.id === over.id),
              );
          }}
        >
          <SortableContext items={draft.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            {draft.map((s, index) => (
              <BookshelfSidebarRow
                key={s.id}
                shelf={s}
                selected={s.id === selectedId}
                compact={compact}
                onSelect={() => {
                  setSelectedId(s.id);
                  if (isMobileDrawer) setMobileShelvesOpen(false);
                }}
                onMove={(direction) => move(s.id, index + direction)}
                onRename={(name) =>
                  setDraft((shelves) =>
                    shelves.map((current) =>
                      current.id === s.id ? { ...current, name } : current,
                    ),
                  )
                }
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>

      <div className='border-base-300/60 shrink-0 border-t p-2'>
        <Dropdown
          label={_('Add bookshelf')}
          className='dropdown-top w-full'
          buttonClassName={clsx(
            'eink-bordered text-primary hover:bg-primary/10 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
            compact && 'justify-center px-0',
          )}
          toggleButton={
            <>
              <MdAdd aria-hidden className='h-5 w-5 shrink-0' />
              {!compact && <span className='truncate'>{_('New bookshelf')}</span>}
            </>
          }
        >
          <Menu className='dropdown-content no-triangle z-30 mb-2 w-64 shadow-2xl'>
            <MenuItem
              noIcon
              transient
              label={_('New bookshelf')}
              description={_('Books from your library')}
              onClick={() => {
                addBookshelf();
                if (isMobileDrawer) setMobileShelvesOpen(false);
              }}
            />
            <MenuItem
              noIcon
              transient
              label={_('From an OPDS catalog')}
              description={_('A list from a catalog, kept up to date')}
              onClick={onShowCatalogs}
            />
          </Menu>
        </Dropdown>
      </div>
    </div>
  );

  return (
    <fieldset className='flex h-full min-h-0 min-w-0 flex-col gap-3'>
      {/* Sub-header: selected shelf title, mobile controls, status, and shelf actions menu */}
      <div className='flex shrink-0 flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 flex-1 items-center gap-2'>
          <button
            type='button'
            onClick={() => setMobileShelvesOpen(true)}
            aria-label={_('Bookshelves')}
            className='btn btn-ghost btn-sm eink-bordered h-9 min-h-9 shrink-0 gap-1.5 px-2.5 md:hidden'
          >
            <MdMenu aria-hidden className='h-4 w-4' />
            {!renamingInHeader && (
              <span className='max-w-[160px] truncate'>{tabName(selectedId)}</span>
            )}
          </button>
          {renamingInHeader ? (
            <input
              ref={headerRenameInputRef}
              type='text'
              aria-label={_('Bookshelf name')}
              maxLength={120}
              value={headerEditName}
              onChange={(e) => setHeaderEditName(e.target.value)}
              onBlur={finishHeaderRename}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  finishHeaderRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setRenamingInHeader(false);
                }
              }}
              className='input input-sm eink-bordered bg-base-100 h-9 w-full max-w-xs min-w-0 text-sm font-semibold'
            />
          ) : (
            <span
              data-bookshelf-title
              className='hidden truncate text-base font-semibold md:inline'
              dir='auto'
            >
              {tabName(selectedId)}
            </span>
          )}
        </div>

        <div className='flex shrink-0 items-center gap-2'>
          <div className='flex min-h-5 items-center justify-end gap-2 text-end text-sm'>
            <p
              role={error || validation ? 'alert' : 'status'}
              aria-label={_('Bookshelf status')}
              className={error || validation ? 'text-error' : 'text-base-content/65'}
            >
              {error || validation || (saving ? _('Saving...') : savedNotice ? _('Saved') : '')}
            </p>
            {error && (
              <button
                type='button'
                className='btn btn-ghost eink-bordered h-9 min-h-9'
                onClick={() => void flush()}
              >
                {_('Retry')}
              </button>
            )}
          </div>

          <Dropdown
            label={_('Bookshelf actions')}
            className='dropdown-bottom dropdown-end'
            buttonClassName='btn btn-ghost btn-circle eink-bordered h-9 min-h-9 w-9 p-0 focus-visible:ring-2 focus-visible:ring-base-content/15'
            toggleButton={
              <span ref={actionsButtonRef} className='flex items-center justify-center'>
                <MdMoreHoriz aria-hidden className='h-5 w-5' />
              </span>
            }
          >
            <Menu className='dropdown-content no-triangle z-30 mt-1 w-48 shadow-2xl'>
              <MenuItem noIcon transient label={_('Rename')} onClick={startHeaderRename} />
              <MenuItem
                noIcon
                transient
                label={_('Reset')}
                onClick={() => setConfirmation({ shelf: selected, action: 'reset' })}
              />
              {!isBuiltinBookshelf(selected.id) && (
                <MenuItem
                  noIcon
                  transient
                  label={_('Delete')}
                  disabled={selected.enabled && enabledCount === 1}
                  labelClass='text-error'
                  onClick={() => setConfirmation({ shelf: selected, action: 'delete' })}
                />
              )}
            </Menu>
          </Dropdown>
        </div>
      </div>

      {/* Main 3-column workspace: [Resizable/Collapsible Sidebar] | [Settings] | [Live Preview] */}
      <div className='flex min-h-0 min-w-0 flex-1 gap-4'>
        {/* Column 1: Resizable & collapsible vertical Bookshelves sidebar (md+) */}
        <aside
          aria-label={_('Bookshelves')}
          className={clsx(
            'eink-bordered border-base-200 bg-base-100/70 relative hidden shrink-0 flex-col rounded-lg border md:flex',
            !isResizingSidebar && 'not-eink:transition-[width] duration-200',
            sidebarCollapsed && 'w-14',
          )}
          style={{ width: sidebarCollapsed ? undefined : `${sidebarWidthPx}px` }}
        >
          {renderSidebarBody(sidebarCollapsed, false)}
          {!sidebarCollapsed && (
            <div
              role='slider'
              tabIndex={0}
              aria-label={_('Resize Sidebar')}
              aria-orientation='horizontal'
              aria-valuemin={MIN_MANAGE_SIDEBAR_PX}
              aria-valuemax={MAX_MANAGE_SIDEBAR_PX}
              aria-valuenow={sidebarWidthPx}
              onMouseDown={startSidebarResize}
              onTouchStart={startSidebarResize}
              className='group absolute -right-1.5 top-0 z-20 flex h-full w-3 cursor-col-resize touch-none items-center justify-center bg-transparent rtl:-left-1.5 rtl:right-auto'
            >
              <div className='bg-base-content/20 group-hover:bg-primary/60 group-active:bg-primary h-10 w-1 rounded-full transition-colors' />
            </div>
          )}
        </aside>

        {/* Mobile slide-over drawer for selecting/reordering bookshelves */}
        {mobileShelvesOpen && (
          <div className='fixed inset-0 z-50 flex md:hidden' role='dialog' aria-modal='true'>
            <div
              className='fixed inset-0 bg-black/40'
              aria-hidden='true'
              onClick={() => setMobileShelvesOpen(false)}
            />
            <aside className='bg-base-100 border-base-300/80 eink-bordered relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-e shadow-xl'>
              {renderSidebarBody(false, true)}
            </aside>
          </div>
        )}

        {/* Columns 2 & 3: Settings + Live Preview (stacked on mobile, side-by-side on lg+) */}
        <div className='grid min-h-0 min-w-0 flex-1 grid-rows-2 gap-4 lg:grid-cols-2 lg:grid-rows-1 lg:gap-5'>
          <OverlayScrollbarsComponent
            role='region'
            aria-label={_('Bookshelf settings')}
            className='-me-3 h-full min-h-0 min-w-0'
            options={{
              overflow: { x: 'hidden', y: 'scroll' },
              scrollbars: { autoHide: 'scroll', clickScroll: true },
              showNativeOverlaidScrollbars: false,
            }}
            onTouchStart={(e) => e.stopPropagation()}
          >
          <div className='space-y-4 pb-2 pe-4'>
            {selected.opds && (
              <BoxedList>
                <SettingsRow
                  label={_('Catalog')}
                  className='py-4'
                  description={<bdi>{selected.opds.catalogName}</bdi>}
                />
                <NavigationRow
                  title={_('List')}
                  status={selected.opds.title}
                  onClick={() =>
                    router.push(getOPDSShelfURL(selected.opds!, settings.opdsCatalogs))
                  }
                />
              </BoxedList>
            )}
            <BoxedList>
              <SettingsSwitchRow
                label={_('Enabled')}
                checked={selected.enabled}
                disabled={selected.enabled && enabledCount === 1}
                onChange={() => update({ enabled: !selected.enabled })}
              />
              <SettingsRow label={_('Layout')}>
                <SettingsSelect
                  ariaLabel={_('Layout')}
                  value={resolveBookshelfLayout(selected, viewMode)}
                  options={[
                    { value: 'grid', label: _('Grid') },
                    { value: 'list', label: _('List') },
                    { value: 'masonry', label: _('Masonry') },
                    { value: 'carousel', label: _('Carousel') },
                  ]}
                  onChange={(e) =>
                    update({
                      layout: e.target.value as BookshelfDefinition['layout'],
                    })
                  }
                />
              </SettingsRow>
              <SettingsSwitchRow
                label={_('Hide covers')}
                checked={!!selected.hideCovers}
                onChange={() => update({ hideCovers: !selected.hideCovers })}
              />
              <SettingsRow label={_('Book covers')}>
                <SettingsSelect
                  ariaLabel={_('Book covers')}
                  value={selected.coverFit || 'crop'}
                  options={[
                    { value: 'crop', label: _('Crop') },
                    { value: 'fit', label: _('Fit') },
                  ]}
                  onChange={(e) =>
                    update({ coverFit: e.target.value as BookshelfDefinition['coverFit'] })
                  }
                />
              </SettingsRow>
              <SettingsSwitchRow
                label={_('Skeuomorphic covers')}
                checked={!!selected.skeuomorphicCovers}
                onChange={() => update({ skeuomorphicCovers: !selected.skeuomorphicCovers })}
              />
              <SettingsSwitchRow
                label={_('Plain placeholder covers')}
                checked={!!selected.plainPlaceholderCovers}
                // Off clears the key: older app versions reject a definition carrying it.
                onChange={() =>
                  update({
                    plainPlaceholderCovers: selected.plainPlaceholderCovers ? undefined : true,
                  })
                }
              />
              <SettingsSwitchRow
                label={_('Cover only')}
                checked={!!selected.coverOnly}
                // Off clears the key: older app versions reject a definition carrying it.
                onChange={() => update({ coverOnly: selected.coverOnly ? undefined : true })}
              />
              {!selected.opds && (
                <SettingsSwitchRow
                  label={_('Show page count')}
                  checked={!!selected.showPageCount}
                  // Off clears the key: older app versions reject a definition carrying it.
                  onChange={() =>
                    update({ showPageCount: selected.showPageCount ? undefined : true })
                  }
                />
              )}
            </BoxedList>
            {/* The catalog picks the books of its list, and their order. */}
            {!selected.opds && (
              <>
                {!isBuiltinBookshelf(selected.id) && (
                  <BoxedList>
                    <SettingsRow
                      label={_('Shelf type')}
                      description={
                        selected.manual
                          ? _('Only shows books you explicitly add')
                          : _('Automatically matches books using filter rules')
                      }
                    >
                      <SettingsSelect
                        ariaLabel={_('Shelf type')}
                        value={selected.manual ? 'manual' : 'smart'}
                        options={[
                          { value: 'manual', label: _('Manual') },
                          { value: 'smart', label: _('Smart (Filter rules)') },
                        ]}
                        onChange={(e) => {
                          if (e.target.value === 'manual') {
                            update({
                              manual: true,
                              bookHashes: selected.bookHashes ?? [],
                              exclusive: false,
                              includeExclusiveBooks: true,
                            });
                          } else {
                            update({
                              manual: undefined,
                              bookHashes: undefined,
                            });
                          }
                        }}
                      />
                    </SettingsRow>
                    {selected.manual && (
                      <SettingsRow
                        label={_('Books in this shelf')}
                        description={_(
                          'Right-click or long-press any book to add or remove it from this shelf.',
                        )}
                        asLabel={false}
                      >
                        <span className='text-base-content/75 text-sm font-medium tabular-nums'>
                          {selected.bookHashes?.length ?? 0}
                        </span>
                      </SettingsRow>
                    )}
                  </BoxedList>
                )}
                {!selected.manual && (
                  <BookshelfFilterEditor
                    group={selected.filters}
                    fields={fields}
                    onChange={(filters) => update({ filters })}
                  />
                )}
                <fieldset className='eink-bordered border-base-200 min-w-0 rounded-lg border ps-4'>
                  <legend className='-ms-1 px-1 text-sm'>{_('Grouping')}</legend>
                  <div className='divide-base-200 divide-y'>
                    <SettingsSwitchRow
                      label={_('Use global grouping')}
                      checked={useGlobalGrouping}
                      onChange={() => update({ useGlobalGrouping: !useGlobalGrouping })}
                    />
                    <SettingsRow label={_('Group by')} disabled={useGlobalGrouping}>
                      <SettingsSelect
                        ariaLabel={_('Group by')}
                        value={selectedGroupBy}
                        disabled={useGlobalGrouping}
                        options={[
                          ...Object.entries(BOOKSHELF_GROUP_LABELS).map(([value, label]) => ({
                            value,
                            label: _(label),
                          })),
                          ...calibreGroupByOptions.map((option) => ({
                            value: option.value,
                            label: `Calibre: ${option.label}`,
                          })),
                          ...(isCalibreGroupBy(selectedGroupBy) &&
                          !calibreGroupByOptions.some((o) => o.value === selectedGroupBy)
                            ? [
                                {
                                  value: selectedGroupBy,
                                  label:
                                    fields.find((f) => f.id === selectedGroupBy)?.label ??
                                    selectedGroupBy.slice('calibre:'.length),
                                },
                              ]
                            : []),
                        ]}
                        onChange={(e) =>
                          update({ groupBy: e.target.value as BookshelfDefinition['groupBy'] })
                        }
                      />
                    </SettingsRow>
                  </div>
                </fieldset>
                <fieldset className='eink-bordered border-base-200 min-w-0 rounded-lg border ps-4'>
                  <legend className='-ms-1 px-1 text-sm'>{_('Sorting')}</legend>
                  <div className='divide-base-200 divide-y'>
                    <SettingsSwitchRow
                      label={_('Use global sorting')}
                      checked={useGlobalSort}
                      onChange={() => update({ useGlobalSort: !useGlobalSort })}
                    />
                    <div
                      className={clsx(
                        'py-2 pe-4',
                        useGlobalSort && 'pointer-events-none opacity-50',
                      )}
                    >
                      <div className='mb-2 flex items-center justify-between gap-2'>
                        <button
                          type='button'
                          onClick={() => {
                            applyShelfSortOrder(shelfPriorityOrder);
                            update({ manualOrder: undefined, manualOrderUpdatedAt: undefined });
                          }}
                          className='text-primary hover:bg-primary/10 rounded-md px-2 py-1 text-xs font-semibold transition-colors'
                        >
                          {_('Reorganize')}
                        </button>
                      </div>
                      <SortPriorityList
                        items={shelfPriorityOrder.filter((item) => visibleSortCriteria.has(item.by))}
                        labels={sortLabels}
                        dimmed={useGlobalSort}
                        autoLabel={_('Auto')}
                        onReorder={(nextVisible) => {
                          const visibleSet = new Set(nextVisible.map((c) => c.by));
                          const hiddenTail = shelfPriorityOrder.filter(
                            (c) => !visibleSet.has(c.by),
                          );
                          applyShelfSortOrder([...nextVisible, ...hiddenTail]);
                        }}
                        onToggleDirection={toggleShelfSortDirection}
                      />
                      <button
                        type='button'
                        onClick={() => setShowSortOptionsPicker((prev) => !prev)}
                        className='text-base-content/70 hover:text-base-content hover:bg-base-200 mt-2 flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-medium transition-colors'
                      >
                        <span>{_('Choose sort options...')}</span>
                        <span>{showSortOptionsPicker ? '▴' : '▾'}</span>
                      </button>
                      {showSortOptionsPicker && (
                        <div className='mt-1 grid grid-cols-2 gap-1 px-1 pb-1'>
                          {METADATA_SORT_BY_ORDER.map((key) => {
                            const isTitle = key === LibrarySortByType.Title;
                            const checked = visibleSortCriteria.has(key);
                            return (
                              <label
                                key={key}
                                className={clsx(
                                  'flex items-center gap-1.5 rounded px-1.5 py-1 text-xs',
                                  isTitle
                                    ? 'cursor-default opacity-65'
                                    : 'hover:bg-base-200 cursor-pointer',
                                )}
                              >
                                <input
                                  type='checkbox'
                                  className='checkbox checkbox-xs'
                                  checked={checked}
                                  disabled={isTitle}
                                  onChange={() => void toggleVisibleSortCriterion(key)}
                                />
                                <span className='truncate'>{sortLabels[key]}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </fieldset>
                <BoxedList>
                  {!selected.manual && (
                    <>
                      <SettingsSwitchRow
                        label={_('Exclusive')}
                        description={
                          selected.id === FINISHED_BOOKSHELF_ID
                            ? _('Matching books take priority over other exclusive shelves')
                            : priorityShelf
                              ? _(
                                  '“{{name}}” takes priority, then exclusive shelves follow tab order',
                                  {
                                    name: priorityShelf.name || _(bookshelfName(priorityShelf)),
                                  },
                                )
                              : _('Matching books belong to the first enabled exclusive shelf')
                        }
                        checked={selected.exclusive}
                        disabled={
                          !selected.exclusive &&
                          !bookshelfSchema.safeParse({
                            ...selected,
                            exclusive: true,
                            includeExclusiveBooks: false,
                          }).success
                        }
                        onChange={() => {
                          // Exclusive shelves cannot include other exclusive shelves, so remember the
                          // choice while it is forced off and restore it when Exclusive goes off again.
                          if (selected.exclusive)
                            update({
                              exclusive: false,
                              includeExclusiveBooks:
                                includeBeforeExclusive.current.get(selected.id) ??
                                selected.includeExclusiveBooks,
                            });
                          else {
                            includeBeforeExclusive.current.set(
                              selected.id,
                              selected.includeExclusiveBooks,
                            );
                            update({ exclusive: true, includeExclusiveBooks: false });
                          }
                        }}
                      />
                      <SettingsSwitchRow
                        label={_('Include books from exclusive shelves')}
                        checked={selected.includeExclusiveBooks}
                        disabled={selected.exclusive}
                        onChange={() =>
                          update({ includeExclusiveBooks: !selected.includeExclusiveBooks })
                        }
                      />
                    </>
                  )}
                  {!isBuiltinBookshelf(selected.id) && (
                    <SettingsSwitchRow
                      label={_('Share X-Ray across bookshelf')}
                      description={_('Only when Spoiler-Free is off')}
                      checked={!!selected.shareXRay}
                      // Off clears the key: older app versions reject a definition carrying it.
                      onChange={() => update({ shareXRay: selected.shareXRay ? undefined : true })}
                    />
                  )}
                </BoxedList>
              </>
            )}
          </div>
          </OverlayScrollbarsComponent>
          <section
            aria-label={_('Bookshelf preview')}
            className='eink-bordered border-base-200 flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border'
            onTouchStart={(e) => e.stopPropagation()}
          >
            <div className='shrink-0 space-y-1 px-4 pt-3'>
              <h3 className='font-semibold'>{_('Live preview')}</h3>
              <p aria-live='polite' className='text-base-content/70 text-sm'>
                {selected.opds
                  ? opdsList &&
                    [
                      _('{{count}} items', { count: opdsList.entries.length }),
                      _('Last synced {{when}}', { when: dayjs(opdsList.checkedAt).fromNow() }),
                    ].join(' · ')
                  : _('{{displayed}} displayed · {{matching}} matching · {{excluded}} excluded', {
                      displayed: preview?.books.length || 0,
                      matching: preview?.matching || 0,
                      excluded: preview?.excluded || 0,
                    })}
              </p>
            </div>
            <div className='relative flex min-h-0 flex-1 flex-col px-2 sm:px-1'>
              <BookshelfStream
                scale={0.5}
                onScrollerRef={handlePreviewScrollerRef}
                pageDurations={pageDurations}
                sections={previewSections}
                autoColumns={settings.libraryAutoColumns}
                fixedColumns={settings.libraryColumns || 3}
                renderItem={renderPreview}
              />
            </div>
          </section>
        </div>
      </div>
      {confirmation && (
        <Dialog
          id='bookshelf-action-confirm'
          isOpen
          title={confirmation.action === 'reset' ? _('Reset bookshelf?') : _('Delete bookshelf?')}
          className='z-[60]'
          boxClassName='h-auto! max-h-[80vh]! sm:max-w-md'
          onClose={() => cancelConfirmation()}
        >
          <p className='text-sm'>
            {confirmation.action === 'reset'
              ? _(
                  'Restore the settings for “{{name}}”? Its name and position will stay the same. Your books will not change.',
                  {
                    name: confirmation.shelf.name || _(bookshelfName(confirmation.shelf)),
                  },
                )
              : _('Delete “{{name}}”? Your books will stay in the library.', {
                  name: confirmation.shelf.name,
                })}
          </p>
          <div className='mt-6 flex justify-end gap-2 pb-2'>
            <button
              type='button'
              className='btn btn-ghost eink-bordered min-h-11'
              autoFocus
              onClick={() => cancelConfirmation()}
            >
              {_('Cancel')}
            </button>
            <button
              type='button'
              className={`btn min-h-11 ${confirmation.action === 'reset' ? 'btn-contrast' : 'btn-error eink-contrast'}`}
              onClick={() => {
                const { shelf, action } = confirmation;
                let nextFocus: HTMLElement | null = null;
                if (action === 'delete') {
                  setDraft((shelves) => shelves.filter((s) => s.id !== shelf.id));
                  setSelectedId(DEFAULT_BOOKSHELF_ID);
                  // The Delete button goes away with the shelf, so hand focus to the new selection.
                  nextFocus =
                    sidebarRef.current?.querySelector<HTMLElement>(
                      `[data-bookshelf-tab='${DEFAULT_BOOKSHELF_ID}']`,
                    ) ?? null;
                } else {
                  const builtin = defaultBookshelves({}).find((s) => s.id === shelf.id);
                  setDraft((shelves) =>
                    shelves.map((s) => {
                      if (s.id !== shelf.id) return s;
                      // A custom shelf is defined by its filters (or manual membership); only display settings reset.
                      const defaults = builtin || {
                        ...(s.manual
                          ? createManualBookshelf(s.name, s.id)
                          : createBookshelf(s.name, s.id)),
                        filters: s.filters,
                        exclusive: s.exclusive,
                        includeExclusiveBooks: s.includeExclusiveBooks,
                        shareXRay: s.shareXRay,
                        ...(s.manual ? { manual: true, bookHashes: s.bookHashes ?? [] } : {}),
                        opds: s.opds,
                      };
                      return {
                        ...defaults,
                        name: s.name,
                        enabled:
                          defaults.enabled ||
                          !shelves.some((other) => other.id !== s.id && other.enabled),
                      };
                    }),
                  );
                }
                setError('');
                cancelConfirmation(nextFocus);
              }}
            >
              {confirmation.action === 'reset' ? _('Reset') : _('Delete')}
            </button>
          </div>
        </Dialog>
      )}
    </fieldset>
  );
}
export default function BookshelvesDialog({ onShowCatalogs }: { onShowCatalogs?: () => void }) {
  const _ = useTranslation();
  const [open, setOpen] = useState(false);
  const [initialShelfId, setInitialShelfId] = useState<string | null>(null);
  const editor = useRef<BookshelvesEditorHandle>(null);
  const router = useRouter();
  useEffect(() => {
    const show = (event?: CustomEvent) => {
      const requested =
        event && typeof event.detail?.shelfId === 'string' ? event.detail.shelfId : null;
      setInitialShelfId(requested);
      setOpen(true);
    };
    eventDispatcher.on('show-bookshelves', show);
    return () => eventDispatcher.off('show-bookshelves', show);
  }, []);
  // The widget configure dialog's Edit button (readest://widget-edit-shelf/{id})
  // lands here as /library?editBookshelf={id}&t=.... BookshelvesEditor selects the
  // shelf itself (it owns selectedId); this just needs to open the dialog -
  // including reopening it for a repeat tap on the same shelf, which `t` (a
  // per-tap nonce, see useOpenLaunchLinks) is what signals.
  const searchParams = useSearchParams();
  const editBookshelfId = searchParams?.get('editBookshelf');
  const widgetRequestNonce = searchParams?.get('t');
  useEffect(() => {
    if (editBookshelfId) setOpen(true);
  }, [editBookshelfId, widgetRequestNonce]);
  // False when a failed save keeps the dialog open.
  const close = async () => {
    if (!editor.current) {
      // No editor to flush - e.g. still waiting on settingsHydrated below, so
      // it never got to consume/clear these itself - clear them here instead,
      // so a dismissed widget request isn't misapplied the next time this
      // dialog opens normally.
      if (editBookshelfId) clearWidgetRequestParams(router, searchParams);
      setOpen(false);
      return true;
    }
    // The controls stay live while the first save runs, so flush again for anything edited
    // meanwhile; the second flush is a no-op when nothing changed.
    const saved = (await editor.current.flush()) && (await editor.current.flush());
    if (saved) setOpen(false);
    return saved;
  };
  // BookshelvesEditor snapshots settings once, at mount, so it must not mount
  // before they've actually loaded - which a widget deep link can't assume,
  // unlike the normal 'show-bookshelves' trigger (only reachable once the
  // Library page, and its settings load, already has). Without this, opening
  // cold shows only built-in shelves and Edit can't find a custom one.
  const settingsHydrated = useEnsureSettingsLoaded();
  return (
    <Dialog
      isOpen={open}
      title={_('Manage Bookshelves')}
      header={
        <div className='flex w-full min-w-0 items-center justify-between gap-2 py-2'>
          <div className='flex min-w-0 items-center gap-2'>
            <button
              type='button'
              aria-label={_('Close')}
              onClick={() => void close()}
              className='btn btn-ghost btn-circle flex h-8 min-h-8 w-8 shrink-0 hover:bg-transparent focus:outline-hidden sm:hidden'
            >
              <MdArrowBackIosNew size={22} className='rtl:-scale-x-100' />
            </button>
            <h2 className='truncate text-base font-bold sm:text-lg'>{_('Manage Bookshelves')}</h2>
          </div>
          <button
            type='button'
            aria-label={_('Close')}
            onClick={() => void close()}
            className='bg-base-300/65 eink:bg-transparent btn btn-ghost btn-circle flex h-8 min-h-8 w-8 shrink-0 focus:outline-hidden sm:h-7 sm:min-h-7 sm:w-7'
          >
            <MdClose aria-hidden className='h-4 w-4' />
          </button>
        </div>
      }
      onClose={() => void close()}
      fullScreen
      contentClassName='min-h-0 flex-1 overflow-hidden! sm:px-6!'
    >
      {open && settingsHydrated && (
        <BookshelvesEditor
          ref={editor}
          initialShelfId={initialShelfId}
          onShowCatalogs={async () => {
            if (await close()) onShowCatalogs?.();
          }}
        />
      )}
    </Dialog>
  );
}
