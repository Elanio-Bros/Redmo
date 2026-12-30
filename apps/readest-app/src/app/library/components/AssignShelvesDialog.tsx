'use client';

import clsx from 'clsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MdAdd, MdCollectionsBookmark } from 'react-icons/md';

import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { readBookshelves } from '@/services/bookshelves/state';
import {
  createManualBookshelfAndSave,
  setBookManualShelves,
} from '@/services/bookshelves/manualMembership';
import { eventDispatcher } from '@/utils/event';

type CheckboxState = 'checked' | 'unchecked' | 'indeterminate';

interface ShelfCheckboxRowProps {
  id: string;
  name: string;
  count: number;
  state: CheckboxState;
  onToggle: () => void;
}

const ShelfCheckboxRow: React.FC<ShelfCheckboxRowProps> = ({
  id,
  name,
  count,
  state,
  onToggle,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = state === 'indeterminate';
    }
  }, [state]);

  return (
    <label
      htmlFor={`assign-shelf-${id}`}
      className={clsx(
        'hover:bg-base-200/70 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2',
        'not-eink:transition-colors duration-150',
      )}
    >
      <input
        ref={inputRef}
        id={`assign-shelf-${id}`}
        type='checkbox'
        checked={state === 'checked'}
        onChange={onToggle}
        className='checkbox checkbox-sm checkbox-primary shrink-0'
      />
      <MdCollectionsBookmark aria-hidden='true' className='text-base-content/70 h-4 w-4 shrink-0' />
      <span dir='auto' className='min-w-0 flex-1 truncate text-sm font-medium'>
        {name}
      </span>
      <span className='bg-base-300/70 text-base-content/65 ms-auto shrink-0 rounded-full px-2 py-0.5 text-xs tabular-nums'>
        {count}
      </span>
    </label>
  );
};

export interface AssignShelvesDialogProps {
  isOpen: boolean;
  bookHashes: string[];
  bookTitle?: string;
  onClose: () => void;
  onSaved?: () => void;
}

const AssignShelvesDialog: React.FC<AssignShelvesDialogProps> = ({
  isOpen,
  bookHashes,
  bookTitle,
  onClose,
  onSaved,
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const settings = useSettingsStore((s) => s.settings);

  const manualShelves = useMemo(
    () => readBookshelves(settings).filter((shelf) => shelf.manual),
    [settings],
  );

  const [shelfStates, setShelfStates] = useState<Record<string, CheckboxState>>({});
  const [newShelfName, setNewShelfName] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  // Compute initial checked / unchecked / indeterminate state whenever opened
  useEffect(() => {
    if (!isOpen) return;
    const uniqueHashes = Array.from(new Set(bookHashes.filter(Boolean)));
    const initial: Record<string, CheckboxState> = {};
    for (const shelf of manualShelves) {
      const members = new Set(shelf.bookHashes ?? []);
      let inCount = 0;
      for (const hash of uniqueHashes) {
        if (members.has(hash)) inCount++;
      }
      if (inCount === 0) initial[shelf.id] = 'unchecked';
      else if (inCount === uniqueHashes.length) initial[shelf.id] = 'checked';
      else initial[shelf.id] = 'indeterminate';
    }
    setShelfStates(initial);
    setNewShelfName('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, bookHashes]);

  const handleToggleShelf = (shelfId: string) => {
    setShelfStates((prev) => {
      const current = prev[shelfId] ?? 'unchecked';
      const next: CheckboxState = current === 'checked' ? 'unchecked' : 'checked';
      return { ...prev, [shelfId]: next };
    });
  };

  const handleCreateShelf = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newShelfName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const created = await createManualBookshelfAndSave(
        useSettingsStore.getState().settings,
        envConfig,
        trimmed,
      );
      if (created) {
        setShelfStates((prev) => ({ ...prev, [created.id]: 'checked' }));
        setNewShelfName('');
      }
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to create bookshelf.'),
      });
    } finally {
      setCreating(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const decidedIds: string[] = [];
      const targetIds: string[] = [];
      for (const shelf of manualShelves) {
        const state = shelfStates[shelf.id];
        if (state === 'checked') {
          decidedIds.push(shelf.id);
          targetIds.push(shelf.id);
        } else if (state === 'unchecked') {
          decidedIds.push(shelf.id);
        }
      }
      await setBookManualShelves(
        useSettingsStore.getState().settings,
        envConfig,
        bookHashes,
        targetIds,
        decidedIds,
      );
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: _('Shelves updated'),
        timeout: 2000,
      });
      onSaved?.();
      onClose();
    } catch {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: _('Failed to update bookshelves.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const subtitle =
    bookHashes.length === 1 && bookTitle
      ? bookTitle
      : _('{{count}} book(s) selected', { count: bookHashes.length });

  return (
    <Dialog
      id='assign-shelves-dialog'
      isOpen={isOpen}
      title={_('Add to shelves')}
      onClose={onClose}
      className='z-[60]'
      boxClassName='h-auto! max-h-[85vh]! sm:max-w-md'
    >
      <div className='flex flex-col gap-4'>
        <p dir='auto' className='text-base-content/70 line-clamp-1 text-sm'>
          {subtitle}
        </p>

        {/* Inline + New shelf creator */}
        <form onSubmit={handleCreateShelf} className='flex items-center gap-2'>
          <input
            type='text'
            value={newShelfName}
            maxLength={120}
            disabled={creating || saving}
            placeholder={_('New shelf name...')}
            aria-label={_('New shelf name')}
            onChange={(e) => setNewShelfName(e.target.value)}
            className='input input-sm eink-bordered bg-base-100 h-10 min-w-0 flex-1 text-sm'
          />
          <button
            type='submit'
            disabled={!newShelfName.trim() || creating || saving}
            className='btn btn-sm btn-ghost eink-bordered h-10 min-h-10 shrink-0 gap-1 px-3'
          >
            <MdAdd aria-hidden='true' className='h-4 w-4' />
            <span>{_('New shelf')}</span>
          </button>
        </form>

        {/* Manual shelves checkbox list */}
        <div className='eink-bordered border-base-200 max-h-64 overflow-y-auto rounded-lg border p-1'>
          {manualShelves.length === 0 ? (
            <div className='text-base-content/60 px-3 py-6 text-center text-sm'>
              {_('No manual shelves yet. Create one above to organize your books.')}
            </div>
          ) : (
            <div className='flex flex-col gap-0.5'>
              {manualShelves.map((shelf) => (
                <ShelfCheckboxRow
                  key={shelf.id}
                  id={shelf.id}
                  name={shelf.name}
                  count={shelf.bookHashes?.length ?? 0}
                  state={shelfStates[shelf.id] ?? 'unchecked'}
                  onToggle={() => handleToggleShelf(shelf.id)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className='flex justify-end gap-2 pt-1'>
          <button
            type='button'
            disabled={saving}
            onClick={onClose}
            className='btn btn-ghost eink-bordered min-h-11'
          >
            {_('Cancel')}
          </button>
          <button
            type='button'
            disabled={saving || manualShelves.length === 0}
            onClick={() => void handleSave()}
            className='btn btn-primary btn-contrast eink-bordered min-h-11'
          >
            {_('Save')}
          </button>
        </div>
      </div>
    </Dialog>
  );
};

export default AssignShelvesDialog;
