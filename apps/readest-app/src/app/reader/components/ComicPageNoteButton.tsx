import React, { useEffect, useState } from 'react';
import { PiNotePencil } from 'react-icons/pi';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { BookNote } from '@/types/book';
import { uniqueId } from '@/utils/misc';
import { getCurrentPage } from '@/utils/book';
import { eventDispatcher } from '@/utils/event';
import Button from '@/components/Button';
import Dialog from '@/components/Dialog';

const COMIC_FORMATS = new Set(['CBZ', 'CBR', 'CB7', 'CBT']);

interface ComicPageNoteButtonProps {
  bookKey: string;
}

const ComicPageNoteButton: React.FC<ComicPageNoteButtonProps> = ({ bookKey }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const getBookData = useBookDataStore((s) => s.getBookData);
  const getConfig = useBookDataStore((s) => s.getConfig);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  const updateBooknotes = useBookDataStore((s) => s.updateBooknotes);
  const getProgress = useReaderStore((s) => s.getProgress);
  const iconSize18 = useResponsiveSize(18);

  const [isOpen, setIsOpen] = useState(false);
  const [noteText, setNoteText] = useState('');

  const bookData = getBookData(bookKey);
  const isComic = Boolean(bookData?.book?.format && COMIC_FORMATS.has(bookData.book.format));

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
    const config = getConfig(bookKey);
    const progress = getProgress(bookKey);
    if (!currentBookData || !config || !progress?.location) return;

    const pageNum = getCurrentPage(currentBookData.book!, progress);
    const now = Date.now();
    const newNote: BookNote = {
      id: uniqueId(),
      type: 'annotation',
      cfi: progress.location,
      text: `${_('Page')} ${pageNum}`,
      note: trimmed,
      color: 'yellow',
      style: 'highlight',
      page: progress.page,
      createdAt: now,
      updatedAt: now,
    };
    const nextNotes = [...(config.booknotes ?? []), newNote];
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
