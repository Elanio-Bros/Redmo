import clsx from 'clsx';
import React from 'react';
import { IoMdCloseCircleOutline } from 'react-icons/io';
import { MdArrowBackIosNew } from 'react-icons/md';

import { useTranslation } from '@/hooks/useTranslation';
import { getFilename } from '@/utils/path';
import BoxedList from '@/components/settings/primitives/BoxedList';
import SettingsSelect from '@/components/settings/primitives/SettingsSelect';
import { DEFAULT_FORMAT_GROUPS } from './ImportFromFolderDialog';

export interface WatchedFolder {
  /** Absolute path, exactly as stored in `settings.autoImportFolders`. */
  path: string;
  /**
   * `true` when this folder's auto-imported books go straight to the library
   * root ("Import all into library"); `false` mirrors its subfolders as groups.
   */
  flatten: boolean;
  /** Lower-case file extensions watched in this folder (undefined = all supported). */
  extensions?: string[];
  /** Target bookshelf ID for books auto-imported from this folder. */
  shelfId?: string;
}

interface WatchedFoldersPaneProps {
  folders: WatchedFolder[];
  shelves?: Array<{ id: string; label: string }>;
  activeShelfId?: string;
  onBack: () => void;
  /** Stop auto-importing from `path`. The folder stays readable in place. */
  onUnwatch: (path: string) => void;
  onSetFlatten: (path: string, flatten: boolean) => void;
  /** Update the file extensions scanned for `path`. */
  onSetFormats?: (path: string, extensions: string[]) => void;
  /** Assign which bookshelf receives new titles imported from `path`. */
  onSetShelf?: (path: string, shelfId: string) => void;
}

/**
 * Sub-page of the Import-from-Folder dialog listing every folder the user has
 * opted into auto-import, so a folder can be dropped or re-pointed without
 * hunting down its path in the picker again — until this existed, unwatching
 * meant re-selecting the exact folder and unticking a checkbox.
 *
 * Edits apply immediately (the caller persists them); Cancel on the parent
 * dialog does not roll them back, same as any settings pane.
 */
const WatchedFoldersPane: React.FC<WatchedFoldersPaneProps> = ({
  folders,
  shelves = [],
  activeShelfId,
  onBack,
  onUnwatch,
  onSetFlatten,
  onSetFormats,
  onSetShelf,
}) => {
  const _ = useTranslation();
  const visibleFolders = activeShelfId
    ? folders.filter((f) => (f.shelfId || 'default') === activeShelfId)
    : folders;

  const toggleFormatGroup = (folder: WatchedFolder, groupExts: string[]) => {
    if (!onSetFormats) return;
    const allExts = DEFAULT_FORMAT_GROUPS.flatMap((g) => g.exts);
    const current = new Set(
      folder.extensions && folder.extensions.length > 0 ? folder.extensions : allExts,
    );
    const isSelected = groupExts.some((ext) => current.has(ext));
    if (isSelected) {
      for (const ext of groupExts) current.delete(ext);
      // Keep at least one format selected
      if (current.size === 0) return;
    } else {
      for (const ext of groupExts) current.add(ext);
    }
    onSetFormats(folder.path, Array.from(current));
  };

  return (
    <div className='flex flex-col gap-3 pt-2'>
      {/* Deliberately not <SubPageHeader>: its breadcrumb repeats the parent
          label, which the dialog's own title bar already shows. */}
      <div className='flex flex-col gap-1'>
        <div className='flex items-center gap-1'>
          <button
            type='button'
            onClick={onBack}
            className='btn btn-ghost btn-sm px-1'
            aria-label={_('Back')}
            title={_('Back')}
          >
            <MdArrowBackIosNew className='h-4 w-4 rtl:-scale-x-100' />
          </button>
          <span className='text-base font-semibold tracking-tight'>{_('Watched Folders')}</span>
        </div>
        <span className='text-base-content/65 text-[0.85em] leading-relaxed'>
          {_(
            'Readest re-scans these folders when it opens or returns to the foreground and imports any new books. Each folder keeps the structure it was imported with.',
          )}
        </span>
      </div>

      {visibleFolders.length === 0 ? (
        <span className='text-base-content/65 py-4 text-center text-[0.85em]'>
          {_('No folders are watched.')}
        </span>
      ) : (
        <BoxedList>
          {visibleFolders.map((folder) => {
            const activeExts = folder.extensions && folder.extensions.length > 0
              ? new Set(folder.extensions.map((e) => e.toLowerCase()))
              : null;
            return (
              <div key={folder.path} className='flex flex-col gap-2 py-2 pe-2'>
                <div className='flex items-center gap-2'>
                  <div className='min-w-0 flex-1'>
                    <div
                      dir='auto'
                      className='truncate font-medium [text-align:-webkit-match-parent] [text-align:match-parent]'
                      title={folder.path}
                    >
                      {getFilename(folder.path) || folder.path}
                    </div>
                    {/* A path reads left to right in an RTL UI too. */}
                    <div
                      className='text-base-content/65 truncate text-[0.85em] rtl:text-right'
                      dir='ltr'
                    >
                      {folder.path}
                    </div>
                  </div>
                  <SettingsSelect
                    value={folder.flatten ? 'flatten' : 'keep'}
                    onChange={(e) => onSetFlatten(folder.path, e.target.value === 'flatten')}
                    options={[
                      { value: 'keep', label: _('Groups') },
                      { value: 'flatten', label: _('Flat') },
                    ]}
                    ariaLabel={_('Folder Structure')}
                  />
                  <button
                    type='button'
                    onClick={() => onUnwatch(folder.path)}
                    className='btn btn-ghost btn-sm shrink-0 px-1'
                    aria-label={_('Stop watching')}
                    title={_('Stop watching')}
                  >
                    <IoMdCloseCircleOutline className='text-base-content/75 h-5 w-5' />
                  </button>
                </div>
                {onSetShelf && shelves.length > 0 && (
                  <div className='flex items-center justify-between gap-2 text-xs'>
                    <span className='text-base-content/65'>{_('Bookshelf')}</span>
                    <SettingsSelect
                      value={folder.shelfId || shelves[0]?.id || 'default'}
                      onChange={(e) => onSetShelf(folder.path, e.target.value)}
                      options={shelves.map((s) => ({ value: s.id, label: s.label }))}
                      ariaLabel={_('Bookshelf')}
                    />
                  </div>
                )}
                {onSetFormats && (
                  <div className='flex flex-wrap gap-1.5'>
                    {DEFAULT_FORMAT_GROUPS.map((group) => {
                      const active =
                        !activeExts || group.exts.some((ext) => activeExts.has(ext));
                      return (
                        <button
                          key={group.id}
                          type='button'
                          onClick={() => toggleFormatGroup(folder, group.exts)}
                          className={clsx(
                            'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                            active
                              ? 'border-primary/40 bg-primary/15 text-primary'
                              : 'border-base-300 bg-base-200/40 text-base-content/55 hover:text-base-content',
                          )}
                        >
                          {group.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </BoxedList>
      )}
    </div>
  );
};

export default WatchedFoldersPane;
