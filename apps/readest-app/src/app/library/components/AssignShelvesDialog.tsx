'use client';

import clsx from 'clsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MdAdd, MdCollectionsBookmark, MdLibraryBooks } from 'react-icons/md';

import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { bookshelfName, DEFAULT_BOOKSHELF_ID } from '@/services/bookshelves/definitions';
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
  isDefault?: boolean;
  state: CheckboxState;
  onToggle: () => void;
}

const ShelfCheckboxRow: React.FC<ShelfCheckboxRowProps> = ({
  id,
  name,
  count,
  isDefault = false,
  state,
  onToggle,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = state === 'indeterminate';
    }
  }, [state]);

  const Icon = isDefault ? MdLibraryBooks : MdCollectionsBookmark;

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
      <Icon aria-hidden='true' className='text-base-content/70 h-4 w-4 shrink-0' />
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
  const library = useLibraryStore((s) => s.library);

  const allShelves = useMemo(() => readBookshelves(settings), [settings]);
  const defaultShelf = useMemo(
    () => allShelves.find((shelf) => shelf.id === DEFAULT_BOOKSHELF_ID),
    [allShelves],
  );
  const manualShelves = useMemo(
    () => allShelves.filter((shelf) => shelf.manual),
    [allShelves],
  );
  const assignableShelves = useMemo(
    () => (defaultShelf ? [defaultShelf, ...manualShelves] : manualShelves),
    [defaultShelf, manualShelves],
  );
  const defaultBookCount = useMemo(() => {
    if (!defaultShelf) return 0;
    const excluded = new Set(defaultShelf.excludedBookHashes ?? []);
    return library.filter((b) => !b.deletedAt && !excluded.has(b.hash)).length;
  }, [library, defaultShelf]);

  const [shelfStates, setShelfStates] = useState<Record<string, CheckboxState>>({});
  const [showMinShelfHint, setShowMinShelfHint] = useState(false);
  const [newShelfName, setNewShelfName] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  // Compute initial checked / unchecked / indeterminate state whenever opened
  useEffect(() => {
    if (!isOpen) return;
    const uniqueHashes = Array.from(new Set(bookHashes.filter(Boolean)));
    const initial: Record<string, CheckboxState> = {};
    for (const shelf of assignableShelves) {
      let inCount = 0;
      if (shelf.id === DEFAULT_BOOKSHELF_ID) {
        const excluded = new Set(shelf.excludedBookHashes ?? []);
        for (const hash of uniqueHashes) {
          if (!excluded.has(hash)) inCount++;
        }
      } else {
        const members = new Set(shelf.bookHashes ?? []);
        for (const hash of uniqueHashes) {
          if (members.has(hash)) inCount++;
        }
      }
      if (inCount === 0) initial[shelf.id] = 'unchecked';
      else if (inCount === uniqueHashes.length) initial[shelf.id] = 'checked';
      else initial[shelf.id] = 'indeterminate';
    }
    setShelfStates(initial);
    setShowMinShelfHint(false);
    setNewShelfName('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, bookHashes]);

  const handleToggleShelf = (shelfId: string) => {
    setShelfStates((prev) => {
      const current = prev[shelfId] ?? 'unchecked';
      const next: CheckboxState = current === 'checked' ? 'unchecked' : 'checked';
      if (next === 'unchecked') {
        const remainingSelected = assignableShelves.some(
          (s) => s.id !== shelfId && (prev[s.id] === 'checked' || prev[s.id] === 'indeterminate'),
        );
        if (!remainingSelected) {
          setShowMinShelfHint(true);
          return prev;
        }
      }
      setShowMinShelfHint(false);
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
        setShowMinShelfHint(false);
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

  const hasAtLeastOneShelf = assignableShelves.some(
    (s) => shelfStates[s.id] === 'checked' || shelfStates[s.id] === 'indeterminate',
  );

  const handleSave = async () => {
    if (saving || !hasAtLeastOneShelf) return;
    setSaving(true);
    try {
      const decidedIds: string[] = [];
      const targetIds: string[] = [];
      for (const shelf of assignableShelves) {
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
            className='input input-sm eink-bordered bg-base-100 h-11 min-w-0 flex-1 text-sm'
          />
          <button
            type='submit'
            disabled={!newShelfName.trim() || creating || saving}
            className='btn btn-sm btn-ghost eink-bordered h-11 min-h-11 shrink-0 gap-1 px-3'
          >
            <MdAdd aria-hidden='true' className='h-4 w-4' />
            <span>{_('New shelf')}</span>
          </button>
        </form>

        {/* Assignable shelves checkbox list (Default + manual shelves) */}
        <div className='eink-bordered border-base-300/70 max-h-64 overflow-y-auto rounded-lg border p-1'>
          {assignableShelves.length === 0 ? (
            <div className='text-base-content/60 px-3 py-6 text-center text-sm'>
              {_('No manual shelves yet. Create one above to organize your books.')}
            </div>
          ) : (
            <div className='flex flex-col gap-0.5'>
              {assignableShelves.map((shelf) => {
                const isDefault = shelf.id === DEFAULT_BOOKSHELF_ID;
                return (
                  <ShelfCheckboxRow
                    key={shelf.id}
                    id={shelf.id}
                    name={isDefault ? _(bookshelfName(shelf)) : shelf.name}
                    count={isDefault ? defaultBookCount : (shelf.bookHashes?.length ?? 0)}
                    isDefault={isDefault}
                    state={shelfStates[shelf.id] ?? 'unchecked'}
                    onToggle={() => handleToggleShelf(shelf.id)}
                  />
                );
              })}
            </div>
          )}
        </div>

        {showMinShelfHint && (
          <p role='status' className='text-warning text-xs'>
            {_('A book must belong to at least one shelf. To remove it completely, delete the book.')}
          </p>
        )}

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
            disabled={saving || !hasAtLeastOneShelf}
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
