'use client';

import clsx from 'clsx';
import dayjs from 'dayjs';
import * as CFI from 'foliate-js/epubcfi.js';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import {
  MdArrowBack,
  MdCheck,
  MdCheckBox,
  MdCheckBoxOutlineBlank,
  MdChevronRight,
  MdClose,
  MdCollectionsBookmark,
  MdContentCopy,
  MdDeleteOutline,
  MdDownload,
  MdFormatQuote,
  MdMenuBook,
  MdOpenInNew,
  MdSearch,
  MdSelectAll,
} from 'react-icons/md';

import { DEFAULT_HIGHLIGHT_COLORS, type Book, type HighlightColor } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import { useEnv } from '@/context/EnvContext';
import { useBookCoverUrl } from '@/hooks/useBookCoverUrl';
import { useTranslation } from '@/hooks/useTranslation';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import { eventDispatcher } from '@/utils/event';
import { readBookshelves } from '@/services/bookshelves/state';
import {
  bookshelfName,
  RECENT_BOOKSHELF_ID,
} from '@/services/bookshelves/definitions';
import {
  assignBookshelfOwnership,
  evaluateBookshelves,
  matchBookshelves,
} from '@/services/bookshelves/evaluate';
import {
  backfillNotesIndexIfNeeded,
  getGlobalNoteFacets,
  type GlobalNoteFacets,
  type IndexedBookNote,
  queryGlobalNotes,
  upsertBookNotesIndex,
  withNotesIndexDb,
} from '@/services/database/notesIndex';
import {
  getHighlightColorHex,
  getHighlightColorLabel,
  isDefaultHighlightColor,
} from '@/app/reader/utils/annotatorUtil';

export interface GlobalNotesViewProps {
  libraryBooks: Book[];
  onOpenNote: (book: Book, cfi: string) => void;
  onNotesCountChange?: (count: number) => void;
}

interface BookNoteSummary {
  bookHash: string;
  bookTitle: string;
  bookAuthor: string;
  totalCount: number;
  withNoteCount: number;
  latestUpdatedAt: number;
  colors: string[];
}

const STYLE_LABELS: Record<string, string> = {
  highlight: 'Highlight',
  underline: 'Underline',
  squiggly: 'Squiggly',
};

function compareCfiSafe(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (a.startsWith('epubcfi(') && b.startsWith('epubcfi(')) {
    try {
      return CFI.compare(a, b);
    } catch {
      // Fallback to natural lexical comparison for non-standard CFIs
    }
  }
  return a.localeCompare(b, undefined, { numeric: true });
}

function formatSingleNoteClipboard(note: IndexedBookNote): string {
  const parts: string[] = [];
  if (note.text.trim()) {
    parts.push(`> ${note.text.trim().replace(/\n/g, '\n> ')}`);
  }
  if (note.note.trim()) {
    parts.push(note.note.trim());
  }
  return parts.join('\n\n');
}

function formatDocumentNotesMarkdown(
  title: string,
  author: string,
  notesList: IndexedBookNote[],
): string {
  const lines: string[] = [`# ${title}`];
  if (author.trim()) {
    lines.push(`*${author.trim()}*`);
  }
  lines.push('');

  for (const note of notesList) {
    const meta: string[] = [];
    if (note.chapter?.trim()) meta.push(note.chapter.trim());
    if (note.updatedAt) meta.push(dayjs(note.updatedAt).format('YYYY-MM-DD HH:mm'));
    if (meta.length > 0) {
      lines.push(`### ${meta.join(' — ')}`);
      lines.push('');
    }
    if (note.text.trim()) {
      lines.push(`> ${note.text.trim().replace(/\n/g, '\n> ')}`);
      lines.push('');
    }
    if (note.note.trim()) {
      lines.push(note.note.trim());
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

function sanitizeMarkdownFilename(title: string): string {
  const cleaned = title
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'book'}-notes.md`;
}

const BookCoverThumb: React.FC<{ book?: Book }> = React.memo(({ book }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const coverUrl = useBookCoverUrl(book, containerRef);

  return (
    <div
      ref={containerRef}
      className='bg-base-200/80 border-base-300/70 eink-bordered flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border'
    >
      {coverUrl ? (
        <img
          src={coverUrl}
          alt=''
          loading='lazy'
          className='h-full w-full object-cover'
        />
      ) : (
        <MdMenuBook aria-hidden='true' className='text-base-content/55 h-5 w-5' />
      )}
    </div>
  );
});
BookCoverThumb.displayName = 'BookCoverThumb';

let cachedGlobalNotes: { facets: GlobalNoteFacets; notes: IndexedBookNote[] } | null = null;
let sessionBackfilledCount = -1;
let warmInFlight = false;

/**
 * Pre-warms the notes index and in-memory cache in the background while the
 * library is idle, so opening the Notes tab renders instantaneously.
 */
export const warmGlobalNotesCache = async (
  appService: AppService,
  libraryBooks: Book[],
  settings: SystemSettings,
): Promise<number | null> => {
  if (warmInFlight) return cachedGlobalNotes?.facets.total ?? null;
  warmInFlight = true;
  try {
    return await withNotesIndexDb(appService, async (db) => {
      if (sessionBackfilledCount !== libraryBooks.length) {
        await backfillNotesIndexIfNeeded(db, appService, libraryBooks, settings);
        sessionBackfilledCount = libraryBooks.length;
      }
      const [facets, notes] = await Promise.all([
        getGlobalNoteFacets(db),
        queryGlobalNotes(db, { kind: 'all', groupByBook: false }),
      ]);
      cachedGlobalNotes = { facets, notes };
      return facets.total;
    });
  } catch {
    return cachedGlobalNotes?.facets.total ?? null;
  } finally {
    warmInFlight = false;
  }
};

const GlobalNotesView: React.FC<GlobalNotesViewProps> = ({
  libraryBooks,
  onOpenNote,
  onNotesCountChange,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { settings } = useSettingsStore();
  const { safeAreaInsets } = useThemeStore();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedColors, setSelectedColors] = useState<string[]>([]);
  const [selectedStyles, setSelectedStyles] = useState<string[]>([]);
  const [kindFilter, setKindFilter] = useState<'all' | 'notes'>('all');
  const [noteSortOrder, setNoteSortOrder] = useState<'recent' | 'book'>('recent');
  const [bookSortOrder, setBookSortOrder] = useState<'recent' | 'title'>('recent');
  const [selectedBookHash, setSelectedBookHash] = useState<string>('');
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string> | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const selectingNotes = selectedNoteIds !== null;
  const [copiedNoteKey, setCopiedNoteKey] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const copyAllTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (copyAllTimerRef.current !== null) window.clearTimeout(copyAllTimerRef.current);
    };
  }, []);

  const [notes, setNotes] = useState<IndexedBookNote[]>(() => cachedGlobalNotes?.notes ?? []);
  const [facets, setFacets] = useState<GlobalNoteFacets | null>(
    () => cachedGlobalNotes?.facets ?? null,
  );
  const [loading, setLoading] = useState(() => !cachedGlobalNotes);
  const [indexingProgress, setIndexingProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const booksByHash = useMemo(() => {
    const map = new Map<string, Book>();
    for (const book of libraryBooks) {
      if (!book.deletedAt) map.set(book.hash, book);
    }
    return map;
  }, [libraryBooks]);

  const deferredBooks = useDeferredValue(libraryBooks);

  // Map each book hash -> enabled shelf labels (excluding transient "Recently read")
  const shelvesByBookHash = useMemo(() => {
    const map = new Map<string, string[]>();
    const activeBooks = deferredBooks.filter((b) => !b.deletedAt);
    if (activeBooks.length === 0) return map;
    const definitions = readBookshelves({
      bookshelves: settings.bookshelves,
      libraryRecentShelfEnabled: settings.libraryRecentShelfEnabled,
    });
    const matches = matchBookshelves(activeBooks, definitions);
    const ownership = assignBookshelfOwnership(definitions, matches);
    const evaluated = evaluateBookshelves(activeBooks, definitions, '', undefined, matches, ownership);
    for (const { definition, books } of evaluated) {
      if (!definition.enabled || definition.opds || definition.id === RECENT_BOOKSHELF_ID) continue;
      const label = definition.name || _(bookshelfName(definition));
      for (const book of books) {
        const list = map.get(book.hash);
        if (list) {
          if (!list.includes(label)) list.push(label);
        } else {
          map.set(book.hash, [label]);
        }
      }
    }
    return map;
  }, [deferredBooks, settings.bookshelves, settings.libraryRecentShelfEnabled, _]);

  // Escape / Android Back exits selection or returns to the list of annotated documents
  useKeyDownActions({
    onCancel: () => {
      if (selectingNotes) {
        setSelectedNoteIds(null);
        setConfirmDeleteSelected(false);
      } else {
        setSelectedBookHash('');
      }
    },
    enabled: !!selectedBookHash || selectingNotes,
  });

  useEffect(() => {
    setSelectedNoteIds(null);
    setConfirmDeleteSelected(false);
  }, [selectedBookHash]);

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Backfill unindexed books in background after initial query completes
  const backfillInFlightRef = useRef(false);
  useEffect(() => {
    if (!appService || backfillInFlightRef.current) return;
    if (sessionBackfilledCount === libraryBooks.length) return;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      if (cancelled || backfillInFlightRef.current) return;
      backfillInFlightRef.current = true;
      void withNotesIndexDb(appService, async (db) => {
        const indexedCount = await backfillNotesIndexIfNeeded(
          db,
          appService,
          libraryBooks,
          settings,
          (done, total) => {
            if (!cancelled) {
              setIndexingProgress(done < total ? { done, total } : null);
            }
          },
        );
        sessionBackfilledCount = libraryBooks.length;
        return indexedCount;
      })
        .then((indexedCount) => {
          if (!cancelled) {
            setIndexingProgress(null);
            if (indexedCount > 0) {
              setRefreshTick((t) => t + 1);
            }
          }
        })
        .catch((err) => {
          console.warn('Global notes backfill failed:', err);
          if (!cancelled) {
            setIndexingProgress(null);
          }
        })
        .finally(() => {
          backfillInFlightRef.current = false;
        });
    }, 600);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService, libraryBooks.length]);

  // Load facets + filtered notes whenever filters or refreshTick change
  useEffect(() => {
    if (!appService) return;
    let cancelled = false;
    const isUnfiltered =
      !debouncedQuery &&
      selectedColors.length === 0 &&
      kindFilter === 'all' &&
      selectedStyles.length === 0 &&
      !selectedBookHash;
    if (!cachedGlobalNotes || !isUnfiltered) {
      setLoading(true);
    }
    setErrorMessage(null);

    void withNotesIndexDb(appService, async (db) => {
      const [nextFacets, nextNotes] = await Promise.all([
        getGlobalNoteFacets(db),
        queryGlobalNotes(db, {
          query: debouncedQuery || undefined,
          colors: selectedColors.length > 0 ? selectedColors : undefined,
          kind: kindFilter,
          styles: selectedStyles.length > 0 ? selectedStyles : undefined,
          bookHash: selectedBookHash || undefined,
          groupByBook: false,
        }),
      ]);
      return { nextFacets, nextNotes };
    })
      .then(({ nextFacets, nextNotes }) => {
        if (cancelled) return;
        if (isUnfiltered) {
          cachedGlobalNotes = { facets: nextFacets, notes: nextNotes };
        }
        setFacets(nextFacets);
        setNotes(nextNotes);
        onNotesCountChange?.(nextFacets.total);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to query global notes:', err);
        setErrorMessage(_('Unable to load notes index.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    appService,
    debouncedQuery,
    selectedColors,
    kindFilter,
    selectedStyles,
    selectedBookHash,
    refreshTick,
    onNotesCountChange,
    _,
  ]);

  const toggleColor = useCallback((color: string) => {
    const normalized = color.toLowerCase();
    setSelectedColors((prev) =>
      prev.includes(normalized) ? prev.filter((c) => c !== normalized) : [...prev, normalized],
    );
  }, []);

  const toggleStyle = useCallback((style: string) => {
    const normalized = style.toLowerCase();
    setSelectedStyles((prev) =>
      prev.includes(normalized) ? prev.filter((s) => s !== normalized) : [...prev, normalized],
    );
  }, []);

  const hasActiveFilters =
    debouncedQuery.length > 0 ||
    selectedColors.length > 0 ||
    selectedStyles.length > 0 ||
    kindFilter !== 'all';

  const resetFilters = useCallback(() => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedColors([]);
    setSelectedStyles([]);
    setKindFilter('all');
  }, []);

  // Group matching notes by document for the top-level list of marked documents
  const bookSummaries = useMemo<BookNoteSummary[]>(() => {
    if (selectedBookHash) return [];
    const byBook = new Map<string, BookNoteSummary>();
    for (const note of notes) {
      let entry = byBook.get(note.bookHash);
      if (!entry) {
        entry = {
          bookHash: note.bookHash,
          bookTitle: note.bookTitle,
          bookAuthor: note.bookAuthor,
          totalCount: 0,
          withNoteCount: 0,
          latestUpdatedAt: note.updatedAt,
          colors: [],
        };
        byBook.set(note.bookHash, entry);
      }
      entry.totalCount += 1;
      if (note.note.trim().length > 0) entry.withNoteCount += 1;
      const colorKey = note.color.toLowerCase();
      if (colorKey && !entry.colors.includes(colorKey)) {
        entry.colors.push(colorKey);
      }
      if (note.updatedAt > entry.latestUpdatedAt) {
        entry.latestUpdatedAt = note.updatedAt;
      }
    }
    const list = Array.from(byBook.values());
    if (bookSortOrder === 'title') {
      return list.sort((a, b) =>
        (a.bookTitle || '').localeCompare(b.bookTitle || '', undefined, { sensitivity: 'base' }),
      );
    }
    return list.sort((a, b) => b.latestUpdatedAt - a.latestUpdatedAt);
  }, [notes, selectedBookHash, bookSortOrder]);

  // Selected document metadata for the detail header
  const selectedBookMeta = useMemo(() => {
    if (!selectedBookHash) return null;
    const book = booksByHash.get(selectedBookHash);
    const facetBook = facets?.books.find((b) => b.bookHash === selectedBookHash);
    const firstNote = notes[0];
    return {
      title: book?.title || facetBook?.bookTitle || firstNote?.bookTitle || _('Untitled'),
      author: book?.author || facetBook?.bookAuthor || firstNote?.bookAuthor || '',
    };
  }, [selectedBookHash, booksByHash, facets, notes, _]);

  // Notes sorted by either Most recent or Book order (CFI) when inside a document
  const sortedNotes = useMemo(() => {
    if (!selectedBookHash) return notes;
    const copy = [...notes];
    if (noteSortOrder === 'book') {
      copy.sort(
        (a, b) => compareCfiSafe(a.cfi, b.cfi) || a.updatedAt - b.updatedAt,
      );
    } else {
      copy.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return copy;
  }, [notes, selectedBookHash, noteSortOrder]);

  const toggleNoteSelection = useCallback((noteId: string) => {
    setConfirmDeleteSelected(false);
    setSelectedNoteIds((prev) => {
      if (!prev) return null;
      const next = new Set(prev);
      if (!next.delete(noteId)) next.add(noteId);
      return next;
    });
  }, []);

  const colorOptions = useMemo<HighlightColor[]>(() => {
    const custom = Object.keys(settings.globalReadSettings?.customHighlightColors ?? {});
    const merged: string[] = [...DEFAULT_HIGHLIGHT_COLORS];
    for (const c of custom) {
      if (!merged.some((m) => m.toLowerCase() === c.toLowerCase())) merged.push(c);
    }
    return merged as HighlightColor[];
  }, [settings.globalReadSettings?.customHighlightColors]);

  const handleRecolorSelected = useCallback(
    async (color: HighlightColor) => {
      if (!appService || !selectedBookHash || !selectedNoteIds || selectedNoteIds.size === 0) return;
      const book = booksByHash.get(selectedBookHash);
      if (!book) return;
      try {
        const config = await appService.loadBookConfig(book, settings);
        const now = Date.now();
        const nextNotes = (config.booknotes ?? []).map((n) =>
          selectedNoteIds.has(n.id) ? { ...n, color, updatedAt: now } : n,
        );
        const updatedConfig = { ...config, booknotes: nextNotes };
        await appService.saveBookConfig(book, updatedConfig, settings);
        await withNotesIndexDb(appService, (db) => upsertBookNotesIndex(db, book, nextNotes));
        setSelectedNoteIds(null);
        setRefreshTick((t) => t + 1);
      } catch (err) {
        console.error('Failed to recolor selected notes:', err);
        eventDispatcher.dispatch('toast', {
          type: 'error',
          message: _('Failed to update notes'),
        });
      }
    },
    [appService, selectedBookHash, selectedNoteIds, booksByHash, settings, _],
  );

  const handleDeleteSelected = useCallback(async () => {
    if (!appService || !selectedBookHash || !selectedNoteIds || selectedNoteIds.size === 0) return;
    const book = booksByHash.get(selectedBookHash);
    if (!book) return;
    try {
      const config = await appService.loadBookConfig(book, settings);
      const now = Date.now();
      const nextNotes = (config.booknotes ?? []).map((n) =>
        selectedNoteIds.has(n.id) ? { ...n, deletedAt: now, updatedAt: now } : n,
      );
      const updatedConfig = { ...config, booknotes: nextNotes };
      await appService.saveBookConfig(book, updatedConfig, settings);
      await withNotesIndexDb(appService, (db) => upsertBookNotesIndex(db, book, nextNotes));
      setSelectedNoteIds(null);
      setConfirmDeleteSelected(false);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      console.error('Failed to delete selected notes:', err);
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to delete notes'),
      });
    }
  }, [appService, selectedBookHash, selectedNoteIds, booksByHash, settings, _]);

  const handleCopyNote = useCallback(
    async (note: IndexedBookNote) => {
      const text = formatSingleNoteClipboard(note);
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        const key = `${note.bookHash}:${note.noteId}`;
        setCopiedNoteKey(key);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedNoteKey(null);
          copyTimerRef.current = null;
        }, 1500);
      } catch {
        eventDispatcher.dispatch('toast', {
          type: 'error',
          message: _('Failed to copy to clipboard.'),
        });
      }
    },
    [_],
  );

  const handleCopyAllNotes = useCallback(async () => {
    if (!selectedBookMeta || sortedNotes.length === 0) return;
    const markdown = formatDocumentNotesMarkdown(
      selectedBookMeta.title,
      selectedBookMeta.author,
      sortedNotes,
    );
    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedAll(true);
      if (copyAllTimerRef.current !== null) window.clearTimeout(copyAllTimerRef.current);
      copyAllTimerRef.current = window.setTimeout(() => {
        setCopiedAll(false);
        copyAllTimerRef.current = null;
      }, 1500);
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to copy to clipboard.'),
      });
    }
  }, [selectedBookMeta, sortedNotes, _]);

  const handleExportMarkdown = useCallback(async () => {
    if (!selectedBookMeta || sortedNotes.length === 0) return;
    const markdown = formatDocumentNotesMarkdown(
      selectedBookMeta.title,
      selectedBookMeta.author,
      sortedNotes,
    );
    const filename = sanitizeMarkdownFilename(selectedBookMeta.title);
    try {
      if (appService) {
        const saved = await appService.saveFile(filename, markdown, {
          mimeType: 'text/markdown;charset=utf-8',
        });
        if (saved) {
          eventDispatcher.dispatch('toast', {
            type: 'info',
            message: _('Notes exported'),
          });
        }
        return;
      }
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: _('Notes exported'),
      });
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to export notes.'),
      });
    }
  }, [selectedBookMeta, sortedNotes, appService, _]);

  // Color chips: when inside a document, compute counts for that document if no color filter is active
  const visibleColors = useMemo(() => {
    if (!selectedBookHash) {
      return facets?.colors ?? [];
    }
    const counts = new Map<string, number>();
    for (const note of notes) {
      const key = note.color.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const c of selectedColors) {
      if (!counts.has(c)) counts.set(c, 0);
    }
    return Array.from(counts.entries())
      .map(([color, count]) => ({ color, count }))
      .sort((a, b) => b.count - a.count || a.color.localeCompare(b.color));
  }, [selectedBookHash, facets, notes, selectedColors]);

  const resolveColorHex = useCallback(
    (color: string): string => {
      return getHighlightColorHex(settings, color) ?? (color.startsWith('#') ? color : '#facc15');
    },
    [settings],
  );

  const resolveColorName = useCallback(
    (color: string): string => {
      const customLabel = getHighlightColorLabel(settings, color);
      if (customLabel) return customLabel;
      if (color.startsWith('#')) return color.toUpperCase();
      return _(color.charAt(0).toUpperCase() + color.slice(1));
    },
    [settings, _],
  );

  return (
    <section
      aria-label={_('Notes & Highlights')}
      className='flex min-h-0 flex-1 flex-col overflow-hidden'
    >
      {/* Selected document breadcrumb header */}
      {selectedBookHash && selectedBookMeta && (
        <div className='border-base-300/60 bg-base-100/80 eink:bg-base-100 flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2.5'>
          <button
            type='button'
            onClick={() => setSelectedBookHash('')}
            aria-label={_('Back to documents with notes')}
            className='btn btn-ghost btn-sm eink-bordered h-9 min-h-9 gap-1.5 rounded-lg px-2.5'
          >
            <MdArrowBack aria-hidden='true' className='h-4 w-4 rtl:-scale-x-100' />
            <span>{_('Back')}</span>
          </button>
          <div className='min-w-0 flex-1'>
            <h2 className='text-base-content truncate text-sm font-semibold' dir='auto'>
              {selectedBookMeta.title}
            </h2>
          </div>
          <span className='bg-base-300/70 text-base-content/70 shrink-0 rounded-full px-2.5 py-0.5 text-xs tabular-nums'>
            {sortedNotes.length}
          </span>
          {sortedNotes.length > 0 && (
            <div className='flex shrink-0 items-center gap-1.5'>
              {!selectingNotes && (
                <button
                  type='button'
                  onClick={() => setSelectedNoteIds(new Set())}
                  aria-label={_('Select')}
                  className='btn btn-ghost btn-sm eink-bordered h-9 min-h-9 gap-1.5 rounded-lg px-2.5 text-xs font-medium'
                >
                  <MdCheckBoxOutlineBlank aria-hidden='true' className='h-4 w-4' />
                  <span>{_('Select')}</span>
                </button>
              )}
              <button
                type='button'
                onClick={() => void handleCopyAllNotes()}
                aria-label={_('Copy all notes as Markdown')}
                className='btn btn-ghost btn-sm eink-bordered h-9 min-h-9 gap-1.5 rounded-lg px-2.5 text-xs font-medium'
              >
                {copiedAll ? (
                  <>
                    <MdCheck aria-hidden='true' className='text-success h-4 w-4' />
                    <span>{_('Copied')}</span>
                  </>
                ) : (
                  <>
                    <MdContentCopy aria-hidden='true' className='h-3.5 w-3.5' />
                    <span>{_('Copy all')}</span>
                  </>
                )}
              </button>
              <button
                type='button'
                onClick={() => void handleExportMarkdown()}
                aria-label={_('Export notes as Markdown')}
                className='btn btn-ghost btn-sm eink-bordered h-9 min-h-9 gap-1.5 rounded-lg px-2.5 text-xs font-medium'
              >
                <MdDownload aria-hidden='true' className='h-4 w-4' />
                <span>{_('Export .md')}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className='border-base-300/60 bg-base-100/50 eink:bg-base-100 flex shrink-0 flex-col gap-2.5 border-b px-4 py-3'>
        <div className='flex flex-wrap items-center gap-2'>
          {/* Search input */}
          <div className='relative flex min-w-[200px] flex-1 items-center'>
            <MdSearch
              aria-hidden='true'
              className='text-base-content/50 pointer-events-none absolute start-3 h-4 w-4'
            />
            <input
              type='text'
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={
                selectedBookHash
                  ? _('Search highlights and notes in this document...')
                  : _('Search highlights, notes, books, or authors...')
              }
              aria-label={_('Search highlights and notes')}
              spellCheck='false'
              className={clsx(
                'input input-sm bg-base-200/80 eink:bg-base-100 eink-bordered h-9 w-full rounded-lg ps-9 pe-8 text-sm',
                'placeholder:text-base-content/50 focus:outline-hidden',
              )}
            />
            {searchInput && (
              <button
                type='button'
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                }}
                aria-label={_('Clear search')}
                className='text-base-content/50 hover:text-base-content absolute end-2 flex h-6 w-6 items-center justify-center rounded-full'
              >
                <MdClose aria-hidden='true' className='h-4 w-4' />
              </button>
            )}
          </div>

          {/* Kind filter: All / With notes */}
          <div
            role='group'
            aria-label={_('Filter by type')}
            className='eink-bordered border-base-300/80 bg-base-200/60 eink:bg-base-100 inline-flex rounded-lg border p-0.5'
          >
            <button
              type='button'
              onClick={() => setKindFilter('all')}
              aria-pressed={kindFilter === 'all'}
              className={clsx(
                'h-8 rounded-md px-2.5 text-xs font-medium',
                kindFilter === 'all'
                  ? 'bg-base-100 text-base-content btn-contrast shadow-xs'
                  : 'text-base-content/70 hover:text-base-content',
              )}
            >
              {_('All')}
            </button>
            <button
              type='button'
              onClick={() => setKindFilter('notes')}
              aria-pressed={kindFilter === 'notes'}
              className={clsx(
                'h-8 rounded-md px-2.5 text-xs font-medium',
                kindFilter === 'notes'
                  ? 'bg-base-100 text-base-content btn-contrast shadow-xs'
                  : 'text-base-content/70 hover:text-base-content',
              )}
            >
              {_('With notes')}
            </button>
          </div>

          {/* Sort toggle: inside book (Most recent / Book order) or book list (Most recent / Title) */}
          {selectedBookHash ? (
            <div
              role='group'
              aria-label={_('Sort notes')}
              className='eink-bordered border-base-300/80 bg-base-200/60 eink:bg-base-100 inline-flex rounded-lg border p-0.5'
            >
              <button
                type='button'
                onClick={() => setNoteSortOrder('recent')}
                aria-pressed={noteSortOrder === 'recent'}
                className={clsx(
                  'h-8 rounded-md px-2.5 text-xs font-medium',
                  noteSortOrder === 'recent'
                    ? 'bg-base-100 text-base-content btn-contrast shadow-xs'
                    : 'text-base-content/70 hover:text-base-content',
                )}
              >
                {_('Most recent')}
              </button>
              <button
                type='button'
                onClick={() => setNoteSortOrder('book')}
                aria-pressed={noteSortOrder === 'book'}
                className={clsx(
                  'h-8 rounded-md px-2.5 text-xs font-medium',
                  noteSortOrder === 'book'
                    ? 'bg-base-100 text-base-content btn-contrast shadow-xs'
                    : 'text-base-content/70 hover:text-base-content',
                )}
              >
                {_('Book order')}
              </button>
            </div>
          ) : (
            <div
              role='group'
              aria-label={_('Sort notes')}
              className='eink-bordered border-base-300/80 bg-base-200/60 eink:bg-base-100 inline-flex rounded-lg border p-0.5'
            >
              <button
                type='button'
                onClick={() => setBookSortOrder('recent')}
                aria-pressed={bookSortOrder === 'recent'}
                className={clsx(
                  'h-8 rounded-md px-2.5 text-xs font-medium',
                  bookSortOrder === 'recent'
                    ? 'bg-base-100 text-base-content btn-contrast shadow-xs'
                    : 'text-base-content/70 hover:text-base-content',
                )}
              >
                {_('Most recent')}
              </button>
              <button
                type='button'
                onClick={() => setBookSortOrder('title')}
                aria-pressed={bookSortOrder === 'title'}
                className={clsx(
                  'h-8 rounded-md px-2.5 text-xs font-medium',
                  bookSortOrder === 'title'
                    ? 'bg-base-100 text-base-content btn-contrast shadow-xs'
                    : 'text-base-content/70 hover:text-base-content',
                )}
              >
                {_('Title')}
              </button>
            </div>
          )}
        </div>

        {/* Color & Style Filter Chips */}
        <div className='flex flex-wrap items-center gap-1.5'>
          {visibleColors.map(({ color, count }) => {
            const normalized = color.toLowerCase();
            const isSelected = selectedColors.includes(normalized);
            const hex = resolveColorHex(color);
            const colorLabel = resolveColorName(color);
            return (
              <button
                key={normalized}
                type='button'
                onClick={() => toggleColor(normalized)}
                aria-pressed={isSelected}
                title={colorLabel}
                className={clsx(
                  'eink-bordered inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                  isSelected
                    ? 'border-primary bg-primary/15 text-primary btn-contrast'
                    : 'border-base-300/80 bg-base-100 text-base-content/80 hover:border-base-content/30',
                )}
              >
                <span
                  aria-hidden='true'
                  className='h-3 w-3 shrink-0 rounded-full border border-black/15'
                  style={{ backgroundColor: hex }}
                />
                <span className='max-w-24 truncate'>{colorLabel}</span>
                <span className='text-[11px] opacity-65 tabular-nums'>{count}</span>
              </button>
            );
          })}

          {facets && facets.styles.length > 1 && (
            <div className='bg-base-300/70 mx-1 h-4 w-px' aria-hidden='true' />
          )}

          {facets &&
            facets.styles.length > 1 &&
            facets.styles.map(({ style, count }) => {
              const normalized = style.toLowerCase();
              const isSelected = selectedStyles.includes(normalized);
              const label = _(STYLE_LABELS[normalized] ?? style);
              return (
                <button
                  key={normalized}
                  type='button'
                  onClick={() => toggleStyle(normalized)}
                  aria-pressed={isSelected}
                  className={clsx(
                    'eink-bordered inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                    isSelected
                      ? 'border-primary bg-primary/15 text-primary btn-contrast'
                      : 'border-base-300/80 bg-base-100 text-base-content/75 hover:border-base-content/30',
                  )}
                >
                  <span>{label}</span>
                  <span className='text-[11px] opacity-65 tabular-nums'>{count}</span>
                </button>
              );
            })}

          {hasActiveFilters && (
            <button
              type='button'
              onClick={resetFilters}
              className='btn btn-ghost btn-xs text-base-content/70 ms-auto h-7 gap-1 px-2 text-xs'
            >
              <MdClose aria-hidden='true' className='h-3.5 w-3.5' />
              <span>{_('Clear filters')}</span>
            </button>
          )}
        </div>

        {/* Batch selection bar (inside selected book) */}
        {selectedBookHash && selectingNotes && (
          <div className='bg-base-200/70 eink-bordered flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2'>
            <span className='text-base-content/75 text-xs font-medium tabular-nums'>
              {_('{{count}} selected', { count: selectedNoteIds.size })}
            </span>
            <button
              type='button'
              onClick={() => setSelectedNoteIds(new Set(sortedNotes.map((n) => n.noteId)))}
              className='btn btn-ghost btn-xs h-7 gap-1 px-2 text-xs'
            >
              <MdSelectAll aria-hidden='true' className='h-4 w-4' />
              <span>{_('Select All')}</span>
            </button>
            <div className='flex flex-wrap items-center gap-1'>
              {colorOptions.map((color) => {
                const label =
                  getHighlightColorLabel(settings, color) ||
                  (isDefaultHighlightColor(color) ? _(color) : color);
                return (
                  <button
                    key={color}
                    type='button'
                    title={label}
                    aria-label={label}
                    disabled={selectedNoteIds.size === 0}
                    onClick={() => void handleRecolorSelected(color)}
                    className='btn btn-ghost h-6 min-h-6 w-6 rounded-full p-0'
                  >
                    <span
                      className='h-4 w-4 rounded-full border border-black/15'
                      style={{ backgroundColor: getHighlightColorHex(settings, color) ?? color }}
                    />
                  </button>
                );
              })}
            </div>
            <div className='ms-auto flex items-center gap-1.5'>
              {confirmDeleteSelected && selectedNoteIds.size > 0 ? (
                <>
                  <button
                    type='button'
                    onClick={() => setConfirmDeleteSelected(false)}
                    className='btn btn-ghost btn-xs h-7 px-2'
                  >
                    {_('Cancel')}
                  </button>
                  <button
                    type='button'
                    onClick={() => void handleDeleteSelected()}
                    className='btn btn-error btn-xs h-7 px-2'
                  >
                    {_('Confirm Delete')}
                  </button>
                </>
              ) : (
                <button
                  type='button'
                  disabled={selectedNoteIds.size === 0}
                  onClick={() => setConfirmDeleteSelected(true)}
                  className='btn btn-ghost btn-xs text-error h-7 gap-1 px-2'
                >
                  <MdDeleteOutline aria-hidden='true' className='h-4 w-4' />
                  <span>{_('Delete')}</span>
                </button>
              )}
              <button
                type='button'
                onClick={() => {
                  setSelectedNoteIds(null);
                  setConfirmDeleteSelected(false);
                }}
                className='btn btn-ghost btn-xs h-7 px-2'
              >
                {_('Done')}
              </button>
            </div>
          </div>
        )}

        {/* Indexing Progress Banner */}
        {indexingProgress && (
          <div
            role='status'
            className='text-base-content/70 flex items-center gap-2 text-xs'
          >
            <span>
              {_('Indexing notes ({{done}} / {{total}})...', {
                done: indexingProgress.done,
                total: indexingProgress.total,
              })}
            </span>
            <progress
              className='progress progress-primary h-1.5 w-28'
              value={indexingProgress.done}
              max={indexingProgress.total}
            />
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className='min-h-0 flex-1'>
        {errorMessage ? (
          <div className='flex h-full flex-col items-center justify-center gap-2 p-6 text-center'>
            <p className='text-error text-sm font-medium'>{errorMessage}</p>
            <button
              type='button'
              onClick={() => setRefreshTick((t) => t + 1)}
              className='btn btn-sm btn-outline eink-bordered'
            >
              {_('Retry')}
            </button>
          </div>
        ) : loading && notes.length === 0 ? (
          <div className='text-base-content/60 flex h-full items-center justify-center p-6 text-sm'>
            {_('Loading notes & highlights...')}
          </div>
        ) : !selectedBookHash ? (
          /* Level 1: Documents/Books with Notes */
          bookSummaries.length === 0 ? (
            <div className='flex h-full flex-col items-center justify-center gap-3 p-6 text-center'>
              <MdFormatQuote aria-hidden='true' className='text-base-content/30 h-12 w-12' />
              <div className='space-y-1'>
                <p className='text-base-content/85 text-base font-medium'>
                  {hasActiveFilters
                    ? _('No matching highlights or notes')
                    : _('No highlights or notes yet')}
                </p>
                <p className='text-base-content/60 max-w-md text-sm'>
                  {hasActiveFilters
                    ? _('Try adjusting your search query or clearing active filters.')
                    : _(
                        'Documents with highlights and notes will appear here. Open any document to view its marked passages.',
                      )}
                </p>
              </div>
              {hasActiveFilters && (
                <button
                  type='button'
                  onClick={resetFilters}
                  className='btn btn-sm btn-outline eink-bordered btn-contrast'
                >
                  {_('Clear filters')}
                </button>
              )}
            </div>
          ) : (
            <Virtuoso
              data={bookSummaries}
              computeItemKey={(_index, summary) => summary.bookHash}
              style={{ height: '100%' }}
              components={{
                Footer: () => (
                  <div
                    style={{
                      height: `${Math.max(24, (safeAreaInsets?.bottom ?? 0) + 16)}px`,
                    }}
                  />
                ),
              }}
              itemContent={(_index, summary) => {
                const dateLabel = summary.latestUpdatedAt
                  ? dayjs(summary.latestUpdatedAt).format('YYYY-MM-DD HH:mm')
                  : '';
                const visibleDots = summary.colors.slice(0, 6);
                const extraColorCount = Math.max(0, summary.colors.length - visibleDots.length);
                const bookShelves = shelvesByBookHash.get(summary.bookHash) ?? [];

                return (
                  <div className='px-4 py-1.5'>
                    <button
                      type='button'
                      onClick={() => setSelectedBookHash(summary.bookHash)}
                      className={clsx(
                        'bg-base-100 border-base-300/70 eink-bordered w-full rounded-xl border p-3.5 text-start shadow-xs',
                        'not-eink:transition-colors hover:border-base-content/30 hover:bg-base-200/30',
                        'focus-visible:ring-base-content/20 focus-visible:outline-hidden focus-visible:ring-2',
                      )}
                    >
                      <div className='flex items-start gap-3'>
                        <BookCoverThumb book={booksByHash.get(summary.bookHash)} />
                        <div className='min-w-0 flex-1'>
                          <div className='flex items-center justify-between gap-2'>
                            <h3
                              className='text-base-content truncate text-sm font-semibold'
                              dir='auto'
                            >
                              {summary.bookTitle || _('Untitled')}
                            </h3>
                            <MdChevronRight
                              aria-hidden='true'
                              className='text-base-content/45 h-5 w-5 shrink-0 rtl:-scale-x-100'
                            />
                          </div>

                          <div className='mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs'>
                            <span className='bg-base-200/90 text-base-content/80 rounded-full px-2 py-0.5 font-medium tabular-nums'>
                              {_('{{count}} highlight(s)', { count: summary.totalCount })}
                            </span>
                            {summary.withNoteCount > 0 && (
                              <span className='text-base-content/65 tabular-nums'>
                                {_('{{count}} note(s)', { count: summary.withNoteCount })}
                              </span>
                            )}
                            {visibleDots.length > 0 && (
                              <span className='inline-flex items-center gap-1'>
                                {visibleDots.map((c) => (
                                  <span
                                    key={c}
                                    aria-hidden='true'
                                    className='h-2.5 w-2.5 rounded-full border border-black/15'
                                    style={{ backgroundColor: resolveColorHex(c) }}
                                  />
                                ))}
                                {extraColorCount > 0 && (
                                  <span className='text-base-content/55 text-[11px] tabular-nums'>
                                    +{extraColorCount}
                                  </span>
                                )}
                              </span>
                            )}
                            {dateLabel && (
                              <span className='text-base-content/50 ms-auto tabular-nums'>
                                {dateLabel}
                              </span>
                            )}
                          </div>

                          {bookShelves.length > 0 && (
                            <div className='mt-2 flex flex-wrap items-center gap-1.5'>
                              {bookShelves.map((shelfLabel) => (
                                <span
                                  key={shelfLabel}
                                  className='eink-bordered border-base-300/80 bg-base-200/70 text-base-content/75 inline-flex max-w-44 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium'
                                >
                                  <MdCollectionsBookmark
                                    aria-hidden='true'
                                    className='h-3 w-3 shrink-0 opacity-70'
                                  />
                                  <span className='truncate' dir='auto'>
                                    {shelfLabel}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              }}
            />
          )
        ) : sortedNotes.length === 0 ? (
          /* Level 2: Empty state inside selected document */
          <div className='flex h-full flex-col items-center justify-center gap-3 p-6 text-center'>
            <MdFormatQuote aria-hidden='true' className='text-base-content/30 h-12 w-12' />
            <p className='text-base-content/85 text-base font-medium'>
              {_('No matching highlights or notes in this document')}
            </p>
            {hasActiveFilters && (
              <button
                type='button'
                onClick={resetFilters}
                className='btn btn-sm btn-outline eink-bordered btn-contrast'
              >
                {_('Clear filters')}
              </button>
            )}
          </div>
        ) : (
          /* Level 2: Notes & Highlights marked in the selected document */
          <Virtuoso
            data={sortedNotes}
            computeItemKey={(_index, note) => `${note.bookHash}:${note.noteId}`}
            style={{ height: '100%' }}
            components={{
              Footer: () => (
                <div
                  style={{
                    height: `${Math.max(24, (safeAreaInsets?.bottom ?? 0) + 16)}px`,
                  }}
                />
              ),
            }}
            itemContent={(_index, note) => {
              const book = booksByHash.get(note.bookHash);
              const hex = resolveColorHex(note.color);
              const dateLabel = note.updatedAt
                ? dayjs(note.updatedAt).format('YYYY-MM-DD HH:mm')
                : '';
              const noteKey = `${note.bookHash}:${note.noteId}`;
              const isCopied = copiedNoteKey === noteKey;
              const isNoteSelected = Boolean(selectedNoteIds?.has(note.noteId));

              return (
                <div className='px-4 py-1.5'>
                  <article
                    onClick={selectingNotes ? () => toggleNoteSelection(note.noteId) : undefined}
                    className={clsx(
                      'bg-base-100 border-base-300/70 eink-bordered rounded-xl border p-3.5 shadow-xs',
                      'not-eink:transition-colors hover:border-base-content/25',
                      selectingNotes && 'cursor-pointer',
                      isNoteSelected && 'border-primary bg-primary/5',
                    )}
                  >
                    <div className='mb-2 flex items-start justify-between gap-2'>
                      <div className='text-base-content/55 flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-xs'>
                        {selectingNotes && (
                          <span className='text-primary shrink-0'>
                            {isNoteSelected ? (
                              <MdCheckBox aria-hidden='true' className='h-4 w-4' />
                            ) : (
                              <MdCheckBoxOutlineBlank
                                aria-hidden='true'
                                className='text-base-content/45 h-4 w-4'
                              />
                            )}
                          </span>
                        )}
                        {note.chapter && (
                          <span className='truncate font-medium' dir='auto'>
                            {note.chapter}
                          </span>
                        )}
                        {dateLabel && <span className='tabular-nums'>{dateLabel}</span>}
                      </div>

                      <div className='flex shrink-0 items-center gap-1.5'>
                        <button
                          type='button'
                          onClick={() => void handleCopyNote(note)}
                          aria-label={_('Copy note')}
                          title={isCopied ? _('Copied') : _('Copy')}
                          className={clsx(
                            'btn btn-ghost btn-xs eink-bordered shrink-0 gap-1 rounded-md px-2 font-medium',
                            'min-h-8',
                          )}
                        >
                          {isCopied ? (
                            <>
                              <MdCheck aria-hidden='true' className='text-success h-3.5 w-3.5' />
                              <span>{_('Copied')}</span>
                            </>
                          ) : (
                            <>
                              <MdContentCopy aria-hidden='true' className='h-3.5 w-3.5' />
                              <span>{_('Copy')}</span>
                            </>
                          )}
                        </button>

                        {book && note.cfi && (
                          <button
                            type='button'
                            onClick={() => onOpenNote(book, note.cfi)}
                            className={clsx(
                              'btn btn-ghost btn-xs eink-bordered btn-contrast text-primary shrink-0 gap-1 rounded-md px-2 font-medium',
                              'min-h-8',
                            )}
                            title={_('Jump to Passage')}
                          >
                            <MdOpenInNew aria-hidden='true' className='h-3.5 w-3.5' />
                            <span>{_('Jump to Passage')}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {note.text && (
                      <blockquote
                        dir='auto'
                        className={clsx(
                          'rounded-e-md border-s-4 py-1.5 ps-3 pe-2 text-sm leading-relaxed select-text',
                          settings.truncateNotes && 'line-clamp-3',
                        )}
                        style={{
                          borderInlineStartColor: `color-mix(in srgb, ${hex} 85%, transparent)`,
                          backgroundColor: `color-mix(in srgb, ${hex} 12%, transparent)`,
                        }}
                      >
                        {note.text}
                      </blockquote>
                    )}

                    {note.note && (
                      <p
                        dir='auto'
                        className={clsx(
                          'text-base-content/90 text-sm leading-relaxed whitespace-pre-wrap select-text',
                          settings.truncateNotes && 'line-clamp-3',
                          note.text && 'mt-2',
                        )}
                      >
                        {note.note}
                      </p>
                    )}
                  </article>
                </div>
              );
            }}
          />
        )}
      </div>
    </section>
  );
};

export default GlobalNotesView;
