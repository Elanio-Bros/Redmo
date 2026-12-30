'use client';

import clsx from 'clsx';
import dayjs from 'dayjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import {
  MdClose,
  MdFormatQuote,
  MdMenuBook,
  MdOpenInNew,
  MdSearch,
  MdSort,
  MdViewAgenda,
} from 'react-icons/md';

import type { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import {
  backfillNotesIndexIfNeeded,
  getGlobalNoteFacets,
  type GlobalNoteFacets,
  type IndexedBookNote,
  queryGlobalNotes,
  withNotesIndexDb,
} from '@/services/database/notesIndex';
import {
  getHighlightColorHex,
  getHighlightColorLabel,
} from '@/app/reader/utils/annotatorUtil';

export interface GlobalNotesViewProps {
  libraryBooks: Book[];
  onOpenNote: (book: Book, cfi: string) => void;
  onNotesCountChange?: (count: number) => void;
}

type VirtualRow =
  | {
      kind: 'book-header';
      key: string;
      bookHash: string;
      bookTitle: string;
      bookAuthor: string;
      count: number;
    }
  | {
      kind: 'note';
      key: string;
      note: IndexedBookNote;
    };

const STYLE_LABELS: Record<string, string> = {
  highlight: 'Highlight',
  underline: 'Underline',
  squiggly: 'Squiggly',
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
  const [selectedBookHash, setSelectedBookHash] = useState<string>('');
  const [groupByBook, setGroupByBook] = useState(false);

  const [notes, setNotes] = useState<IndexedBookNote[]>([]);
  const [facets, setFacets] = useState<GlobalNoteFacets | null>(null);
  const [loading, setLoading] = useState(true);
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

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Backfill unindexed books once when view opens or library changes
  const backfillInFlightRef = useRef(false);
  useEffect(() => {
    if (!appService || backfillInFlightRef.current) return;
    let cancelled = false;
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

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService, libraryBooks.length]);

  // Load facets + filtered notes whenever filters or refreshTick change
  useEffect(() => {
    if (!appService) return;
    let cancelled = false;
    setLoading(true);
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
          groupByBook,
        }),
      ]);
      return { nextFacets, nextNotes };
    })
      .then(({ nextFacets, nextNotes }) => {
        if (cancelled) return;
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
    groupByBook,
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
    kindFilter !== 'all' ||
    selectedBookHash !== '';

  const resetFilters = useCallback(() => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedColors([]);
    setSelectedStyles([]);
    setKindFilter('all');
    setSelectedBookHash('');
  }, []);

  // Build flat virtualized rows (including book group headers when groupByBook is true)
  const virtualRows = useMemo<VirtualRow[]>(() => {
    if (!groupByBook) {
      return notes.map((note) => ({
        kind: 'note',
        key: `${note.bookHash}:${note.noteId}`,
        note,
      }));
    }

    const countsByBook = new Map<string, number>();
    for (const note of notes) {
      countsByBook.set(note.bookHash, (countsByBook.get(note.bookHash) ?? 0) + 1);
    }

    const rows: VirtualRow[] = [];
    let lastBookHash: string | null = null;
    for (const note of notes) {
      if (note.bookHash !== lastBookHash) {
        lastBookHash = note.bookHash;
        rows.push({
          kind: 'book-header',
          key: `book-header:${note.bookHash}`,
          bookHash: note.bookHash,
          bookTitle: note.bookTitle,
          bookAuthor: note.bookAuthor,
          count: countsByBook.get(note.bookHash) ?? 0,
        });
      }
      rows.push({
        kind: 'note',
        key: `${note.bookHash}:${note.noteId}`,
        note,
      });
    }
    return rows;
  }, [notes, groupByBook]);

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
              placeholder={_('Search highlights, notes, books, or authors...')}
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

          {/* Kind toggle: All / With notes */}
          <div
            role='group'
            aria-label={_('Filter by note kind')}
            className='border-base-300/80 eink-bordered inline-flex shrink-0 overflow-hidden rounded-lg border'
          >
            <button
              type='button'
              onClick={() => setKindFilter('all')}
              aria-pressed={kindFilter === 'all'}
              className={clsx(
                'h-9 px-3 text-xs font-medium',
                kindFilter === 'all'
                  ? 'bg-primary/15 text-primary btn-contrast font-semibold'
                  : 'bg-base-100 text-base-content/75 hover:bg-base-200/70',
              )}
            >
              {_('All')}
              {facets ? ` (${facets.total})` : ''}
            </button>
            <button
              type='button'
              onClick={() => setKindFilter('notes')}
              aria-pressed={kindFilter === 'notes'}
              className={clsx(
                'border-base-300/80 h-9 border-s px-3 text-xs font-medium',
                kindFilter === 'notes'
                  ? 'bg-primary/15 text-primary btn-contrast font-semibold'
                  : 'bg-base-100 text-base-content/75 hover:bg-base-200/70',
              )}
            >
              {_('With notes')}
              {facets ? ` (${facets.withNotes})` : ''}
            </button>
          </div>

          {/* Grouping toggle: Recent / By Book */}
          <div
            role='group'
            aria-label={_('Group notes')}
            className='border-base-300/80 eink-bordered inline-flex shrink-0 overflow-hidden rounded-lg border'
          >
            <button
              type='button'
              onClick={() => setGroupByBook(false)}
              aria-pressed={!groupByBook}
              className={clsx(
                'flex h-9 items-center gap-1.5 px-3 text-xs font-medium',
                !groupByBook
                  ? 'bg-primary/15 text-primary btn-contrast font-semibold'
                  : 'bg-base-100 text-base-content/75 hover:bg-base-200/70',
              )}
            >
              <MdSort aria-hidden='true' className='h-4 w-4' />
              {_('Recent')}
            </button>
            <button
              type='button'
              onClick={() => setGroupByBook(true)}
              aria-pressed={groupByBook}
              className={clsx(
                'border-base-300/80 flex h-9 items-center gap-1.5 border-s px-3 text-xs font-medium',
                groupByBook
                  ? 'bg-primary/15 text-primary btn-contrast font-semibold'
                  : 'bg-base-100 text-base-content/75 hover:bg-base-200/70',
              )}
            >
              <MdViewAgenda aria-hidden='true' className='h-4 w-4' />
              {_('By Book')}
            </button>
          </div>

          {/* Optional Book filter dropdown */}
          {facets && facets.books.length > 1 && (
            <select
              value={selectedBookHash}
              onChange={(e) => setSelectedBookHash(e.target.value)}
              aria-label={_('Filter by book')}
              className='select select-sm bg-base-100 border-base-300/80 eink-bordered h-9 max-w-[220px] rounded-lg text-xs'
            >
              <option value=''>{_('All Books')}</option>
              {facets.books.map((book) => (
                <option key={book.bookHash} value={book.bookHash}>
                  {book.bookTitle || _('Untitled')} ({book.count})
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Dynamic Color Chips + Style Filter Chips */}
        {facets && (facets.colors.length > 0 || facets.styles.length > 1) && (
          <div className='flex flex-wrap items-center gap-1.5'>
            {facets.colors.map(({ color, count }) => {
              const hex = resolveColorHex(color);
              const isSelected = selectedColors.includes(color.toLowerCase());
              const label = resolveColorName(color);
              return (
                <button
                  key={color}
                  type='button'
                  onClick={() => toggleColor(color)}
                  aria-pressed={isSelected}
                  title={label}
                  className={clsx(
                    'eink-bordered not-eink:transition-colors inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium',
                    isSelected
                      ? 'border-primary bg-primary/15 text-primary btn-contrast font-semibold'
                      : 'border-base-300/80 bg-base-100 text-base-content/80 hover:bg-base-200/80',
                  )}
                >
                  <span
                    aria-hidden='true'
                    className='border-base-content/20 h-3 w-3 shrink-0 rounded-full border'
                    style={{ backgroundColor: hex }}
                  />
                  <span className='max-w-[100px] truncate'>{label}</span>
                  <span className='text-base-content/55 tabular-nums'>{count}</span>
                </button>
              );
            })}

            {facets.styles.length > 1 && (
              <>
                <span className='bg-base-300 mx-1 h-4 w-[1px]' aria-hidden='true' />
                {facets.styles.map(({ style, count }) => {
                  const isSelected = selectedStyles.includes(style.toLowerCase());
                  const label = _(STYLE_LABELS[style] ?? style);
                  return (
                    <button
                      key={style}
                      type='button'
                      onClick={() => toggleStyle(style)}
                      aria-pressed={isSelected}
                      className={clsx(
                        'eink-bordered not-eink:transition-colors inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium',
                        isSelected
                          ? 'border-primary bg-primary/15 text-primary btn-contrast font-semibold'
                          : 'border-base-300/80 bg-base-100 text-base-content/75 hover:bg-base-200/80',
                      )}
                    >
                      <span>{label}</span>
                      <span className='text-base-content/55 tabular-nums'>{count}</span>
                    </button>
                  );
                })}
              </>
            )}

            {hasActiveFilters && (
              <button
                type='button'
                onClick={resetFilters}
                className='text-primary hover:underline ms-auto px-2 py-1 text-xs font-medium'
              >
                {_('Reset filters')}
              </button>
            )}
          </div>
        )}

        {/* Backfill indexing indicator */}
        {indexingProgress && (
          <div className='text-base-content/65 flex items-center gap-2 text-xs'>
            <span className='truncate'>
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
        ) : virtualRows.length === 0 ? (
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
                      'Highlights and notes you create in your books will appear here for quick search and navigation.',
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
            data={virtualRows}
            computeItemKey={(_index, row) => row.key}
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
            itemContent={(_index, row) => {
              if (row.kind === 'book-header') {
                return (
                  <div className='px-4 pt-4 pb-1.5'>
                    <div className='border-base-300/70 flex items-center gap-2 border-b pb-1.5'>
                      <MdMenuBook
                        aria-hidden='true'
                        className='text-base-content/55 h-4 w-4 shrink-0'
                      />
                      <span className='text-base-content truncate text-sm font-semibold' dir='auto'>
                        {row.bookTitle || _('Untitled')}
                      </span>
                      {row.bookAuthor && (
                        <span
                          className='text-base-content/60 truncate text-xs'
                          dir='auto'
                        >
                          — {row.bookAuthor}
                        </span>
                      )}
                      <span className='bg-base-300/70 text-base-content/65 ms-auto shrink-0 rounded-full px-2 py-0.5 text-xs tabular-nums'>
                        {row.count}
                      </span>
                    </div>
                  </div>
                );
              }

              const { note } = row;
              const book = booksByHash.get(note.bookHash);
              const hex = resolveColorHex(note.color);
              const dateLabel = note.updatedAt
                ? dayjs(note.updatedAt).format('YYYY-MM-DD HH:mm')
                : '';

              return (
                <div className='px-4 py-1.5'>
                  <article
                    className={clsx(
                      'bg-base-100 border-base-300/70 eink-bordered rounded-xl border p-3.5 shadow-xs',
                      'not-eink:transition-colors hover:border-base-content/25',
                    )}
                  >
                    {/* Header row: book info + jump button */}
                    <div className='mb-2 flex items-start justify-between gap-2'>
                      <div className='min-w-0 flex-1'>
                        {!groupByBook && (
                          <div className='flex flex-wrap items-baseline gap-x-1.5'>
                            <h3
                              className='text-base-content truncate text-sm font-semibold'
                              dir='auto'
                            >
                              {note.bookTitle || _('Untitled')}
                            </h3>
                            {note.bookAuthor && (
                              <span
                                className='text-base-content/60 truncate text-xs'
                                dir='auto'
                              >
                                {note.bookAuthor}
                              </span>
                            )}
                          </div>
                        )}
                        <div className='text-base-content/55 flex flex-wrap items-center gap-x-2 text-xs'>
                          {note.chapter && (
                            <span className='truncate' dir='auto'>
                              {note.chapter}
                            </span>
                          )}
                          {dateLabel && <span className='tabular-nums'>{dateLabel}</span>}
                        </div>
                      </div>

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

                    {/* Excerpt with colored accent bar */}
                    {note.text && (
                      <blockquote
                        dir='auto'
                        className='rounded-e-md border-s-4 py-1.5 ps-3 pe-2 text-sm leading-relaxed select-text'
                        style={{
                          borderInlineStartColor: `color-mix(in srgb, ${hex} 85%, transparent)`,
                          backgroundColor: `color-mix(in srgb, ${hex} 12%, transparent)`,
                        }}
                      >
                        {note.text}
                      </blockquote>
                    )}

                    {/* User note */}
                    {note.note && (
                      <p
                        dir='auto'
                        className={clsx(
                          'text-base-content/90 text-sm leading-relaxed whitespace-pre-wrap select-text',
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
