import React, { useEffect, useMemo, useState } from 'react';
import { PiNotePencil } from 'react-icons/pi';
import { RiDeleteBinLine } from 'react-icons/ri';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookConfig, useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { useBookProgress } from '@/store/readerProgressStore';
import { BookNote, isComicFormat } from '@/types/book';
import { uniqueId } from '@/utils/misc';
import { getCurrentPage } from '@/utils/book';
import { eventDispatcher } from '@/utils/event';
import Button from '@/components/Button';
import Dialog from '@/components/Dialog';

interface ComicPageNoteButtonProps {
  bookKey: string;
}

const getPageNotes = (
  booknotes: BookNote[] | undefined,
  location: string | undefined,
  page: number | undefined,
): BookNote[] => {
  if (!booknotes?.length || (!location && page === undefined)) return [];
  return booknotes.filter(
    (n) =>
      n.type === 'annotation' &&
      !n.deletedAt &&
      ((location && n.cfi === location) || (page !== undefined && n.page === page)),
  );
};

export const ComicPageNoteBadge: React.FC<ComicPageNoteButtonProps> = ({ bookKey }) => {
  const _ = useTranslation();
  const bookData = useBookDataStore((s) => s.getBookData(bookKey));
  const config = useBookConfig(bookKey);
  const progress = useBookProgress(bookKey);

  const isComic = isComicFormat(bookData?.docFormat ?? bookData?.book?.format);
  const pageNotes = useMemo(
    () => (isComic ? getPageNotes(config?.booknotes, progress?.location, progress?.page) : []),
    [isComic, config?.booknotes, progress?.location, progress?.page],
  );

  if (!isComic || pageNotes.length === 0) return null;

  const openDialog = (e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    eventDispatcher.dispatch('open-comic-page-note', { bookKey });
  };

  return (
    <button
      type='button'
      onPointerDown={(e) => e.stopPropagation()}
      onClick={openDialog}
      title={_('Add Page Note')}
      aria-label={_('Add Page Note')}
      className='bg-warning/90 text-warning-content hover:bg-warning absolute right-3 top-14 z-20 flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold shadow-md backdrop-blur-sm transition-transform active:scale-95'
    >
      <PiNotePencil size={14} />
      <span>{pageNotes.length}</span>
    </button>
  );
};

const ComicPageNoteButton: React.FC<ComicPageNoteButtonProps> = ({ bookKey }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const getBookData = useBookDataStore((s) => s.getBookData);
  const getConfig = useBookDataStore((s) => s.getConfig);
  const config = useBookConfig(bookKey);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  const updateBooknotes = useBookDataStore((s) => s.updateBooknotes);
  const getProgress = useReaderStore((s) => s.getProgress);
  const progress = useBookProgress(bookKey);
  const iconSize18 = useResponsiveSize(18);

  const [isOpen, setIsOpen] = useState(false);
  const [noteText, setNoteText] = useState('');

  const bookData = getBookData(bookKey);
  const isComic = isComicFormat(bookData?.docFormat ?? bookData?.book?.format);

  const pageNotes = useMemo(
    () => (isComic ? getPageNotes(config?.booknotes, progress?.location, progress?.page) : []),
    [isComic, config?.booknotes, progress?.location, progress?.page],
  );

  useEffect(() => {
    const onOpen = (e: CustomEvent) => {
      if (e.detail?.bookKey === bookKey) {
        setNoteText('');
        setIsOpen(true);
      }
    };
    eventDispatcher.on('open-comic-page-note', onOpen);
    return () => {
      eventDispatcher.off('open-comic-page-note', onOpen);
    };
  }, [bookKey]);

  if (!isComic) return null;

  const handleSave = () => {
    const trimmed = noteText.trim();
    if (!trimmed) return;
    const currentBookData = getBookData(bookKey);
    const currentConfig = getConfig(bookKey);
    const currentProgress = getProgress(bookKey);
    if (!currentBookData || !currentConfig || !currentProgress?.location) return;

    const pageNum = getCurrentPage(currentBookData.book!, currentProgress);
    const now = Date.now();
    const newNote: BookNote = {
      id: uniqueId(),
      type: 'annotation',
      cfi: currentProgress.location,
      text: `${_('Page')} ${pageNum}`,
      note: trimmed,
      color: 'yellow',
      style: 'highlight',
      page: currentProgress.page,
      createdAt: now,
      updatedAt: now,
    };
    const nextNotes = [...(currentConfig.booknotes ?? []), newNote];
    const updatedConfig = updateBooknotes(bookKey, nextNotes);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }
    setNoteText('');
    setIsOpen(false);
    eventDispatcher.dispatch('toast', {
      type: 'success',
      message: _('Note saved'),
      timeout: 1800,
    });
  };

  const handleDelete = (noteId: string) => {
    const currentConfig = getConfig(bookKey);
    if (!currentConfig) return;
    const now = Date.now();
    const nextNotes = (currentConfig.booknotes ?? []).map((n) =>
      n.id === noteId ? { ...n, deletedAt: now, updatedAt: now } : n,
    );
    const updatedConfig = updateBooknotes(bookKey, nextNotes);
    if (updatedConfig) {
      saveConfig(envConfig, bookKey, updatedConfig, settings);
    }
  };

  return (
    <>
      <Button
        icon={<PiNotePencil className='text-base-content' size={iconSize18} />}
        onClick={() => {
          setNoteText('');
          setIsOpen(true);
        }}
        label={_('Add Page Note')}
      />
      {isOpen && (
        <Dialog
          isOpen={isOpen}
          title={_('Add Page Note')}
          onClose={() => setIsOpen(false)}
          boxClassName='sm:max-w-md sm:h-auto'
        >
          <div className='flex flex-col gap-3 p-4'>
            {pageNotes.length > 0 && (
              <div className='flex max-h-48 flex-col gap-2 overflow-y-auto'>
                {pageNotes.map((n) => (
                  <div
                    key={n.id}
                    className='bg-base-200 flex items-start justify-between gap-2 rounded-lg p-2.5 text-sm'
                  >
                    <p className='whitespace-pre-wrap break-words'>{n.note}</p>
                    <button
                      type='button'
                      className='btn btn-ghost btn-xs text-error shrink-0'
                      onClick={() => handleDelete(n.id)}
                      aria-label={_('Delete')}
                    >
                      <RiDeleteBinLine size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              autoFocus
              rows={4}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={_('Write a note for this page...')}
              className='textarea textarea-bordered w-full resize-none text-sm'
            />
            <div className='flex justify-end gap-2'>
              <button
                type='button'
                className='btn btn-ghost btn-sm'
                onClick={() => setIsOpen(false)}
              >
                {_('Cancel')}
              </button>
              <button
                type='button'
                className='btn btn-primary btn-sm'
                disabled={!noteText.trim()}
                onClick={handleSave}
              >
                {_('Save')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
};

export default ComicPageNoteButton;
