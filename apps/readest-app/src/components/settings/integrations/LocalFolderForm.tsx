import clsx from 'clsx';
import React, { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { isTauriAppPlatform } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';
import { requestStoragePermission } from '@/utils/permission';
import type { LocalFolderSettings } from '@/types/settings';
import {
  hasSyncFilesInFolder,
  migrateSyncFolderFiles,
  normalizeFolderForCompare,
  type SyncFolderMigrationMode,
} from '@/services/sync/providers/local/syncFolderMigration';
import { BoxedList, SettingsRow, Tips } from '../primitives';
import FileSyncForm from './FileSyncForm';
import { persistCloudProviderEnabled } from './cloudSync';

/**
 * Sync Folder settings form.
 *
 * Lets the user choose a dedicated folder exclusively for system sync files,
 * separate from Readest's internal local data directory. Desktop and Mobile (Tauri) only.
 */
const LocalFolderForm: React.FC = () => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig, appService } = useEnv();

  const stored = settings.localFolder;
  const isNative = isTauriAppPlatform();
  const isActive = !!stored?.enabled && !!stored?.folder?.trim();
  const [isPicking, setIsPicking] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [selectedMigrationMode, setSelectedMigrationMode] = useState<
    SyncFolderMigrationMode | 'none'
  >('move');
  const [pendingChange, setPendingChange] = useState<{
    oldFolder: string;
    newFolder: string;
    targetHasSyncFiles: boolean;
  } | null>(null);

  const persistLocal = async (patch: Partial<LocalFolderSettings>) => {
    const latest = useSettingsStore.getState().settings;
    const next = { ...latest, localFolder: { ...latest.localFolder, ...patch } };
    setSettings(next);
    await saveSettings(envConfig, next);
  };

  const applyFolderSwitch = async (selected: string, toastMessage?: string) => {
    await persistCloudProviderEnabled(envConfig, 'local', true, (s) => ({
      ...s,
      localFolder: { ...s.localFolder, folder: selected },
    }));
    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: toastMessage ?? _('Sync folder selected'),
    });
  };

  const handleChooseFolder = async () => {
    if (!appService || !isNative) return;
    setIsPicking(true);
    try {
      if (appService.isAndroidApp && !(await requestStoragePermission())) {
        eventDispatcher.dispatch('toast', {
          type: 'error',
          message: _('Storage permission is required to sync with a local folder on Android.'),
        });
        return;
      }
      const selected = (await appService.selectDirectory('write'))?.trim();
      if (!selected) return;

      const previousFolder = stored?.folder?.trim() || '';
      if (
        previousFolder &&
        normalizeFolderForCompare(previousFolder) !== normalizeFolderForCompare(selected)
      ) {
        const [sourceHasFiles, targetHasSyncFiles] = await Promise.all([
          hasSyncFilesInFolder(previousFolder),
          hasSyncFilesInFolder(selected),
        ]);
        if (sourceHasFiles || targetHasSyncFiles) {
          setSelectedMigrationMode(targetHasSyncFiles ? 'merge' : 'move');
          setPendingChange({
            oldFolder: previousFolder,
            newFolder: selected,
            targetHasSyncFiles,
          });
          return;
        }
      }

      await applyFolderSwitch(selected);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      eventDispatcher.dispatch('toast', { type: 'error', message: msg });
    } finally {
      setIsPicking(false);
    }
  };

  const handleConfirmMigration = async (mode: SyncFolderMigrationMode | 'none') => {
    if (!pendingChange || isMigrating) return;
    setIsMigrating(true);
    try {
      if (mode !== 'none') {
        await migrateSyncFolderFiles(pendingChange.oldFolder, pendingChange.newFolder, mode);
      }
      const msg =
        mode === 'move'
          ? _('Sync files moved to the new folder.')
          : mode === 'copy'
            ? _('Sync files copied to the new folder.')
            : mode === 'merge'
              ? _('Sync folders merged. Run "Sync now" to finish combining changes.')
              : _('Sync folder updated.');
      await applyFolderSwitch(pendingChange.newFolder, msg);
      setPendingChange(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      eventDispatcher.dispatch('toast', { type: 'error', message: msg });
    } finally {
      setIsMigrating(false);
    }
  };

  const handleDisconnect = async () => {
    await persistCloudProviderEnabled(envConfig, 'local', false);
    eventDispatcher.dispatch('toast', { type: 'info', message: _('Disconnected') });
  };

  const handleEnableExisting = async () => {
    if (!stored?.folder?.trim()) return;
    await persistCloudProviderEnabled(envConfig, 'local', true);
    eventDispatcher.dispatch('toast', { type: 'info', message: _('Connected') });
  };

  if (!isNative) {
    return (
      <div className='space-y-4'>
        <BoxedList>
          <SettingsRow
            asLabel={false}
            label={_('Desktop & Mobile Only')}
            description={_(
              'Sync Folder requires direct filesystem access and is only available in the Desktop or Mobile app.',
            )}
          />
        </BoxedList>
      </div>
    );
  }

  return (
    <div className='space-y-5'>
      <BoxedList title={_('Sync Folder')}>
        <SettingsRow
          asLabel={false}
          label={_('Folder')}
          description={
            stored?.folder?.trim() ? (
              <span dir='ltr' className='break-all font-mono text-xs'>
                {stored.folder}
              </span>
            ) : (
              _('Not set')
            )
          }
        >
          <button
            type='button'
            onClick={handleChooseFolder}
            disabled={isPicking}
            className='btn btn-ghost btn-sm eink-bordered min-h-9 shrink-0'
          >
            {stored?.folder?.trim() ? _('Change Folder') : _('Choose Folder')}
          </button>
        </SettingsRow>
      </BoxedList>

      {isActive ? (
        <>
          <FileSyncForm
            kind='local'
            stored={stored}
            persist={persistLocal}
            syncFolderPath={`${stored.folder.replace(/[\\/]+$/, '')}/Readest`}
          />
          <div className='flex justify-end'>
            <button
              type='button'
              onClick={handleDisconnect}
              className={clsx(
                'eink-bordered',
                'min-h-11 rounded-lg px-4 text-sm font-medium',
                'text-error hover:bg-error/10',
                'not-eink:transition-colors duration-150',
                'focus-visible:ring-error/40 focus-visible:outline-hidden focus-visible:ring-2',
              )}
            >
              {_('Disconnect')}
            </button>
          </div>
        </>
      ) : (
        <>
          <FileSyncForm
            kind='local'
            stored={stored}
            persist={persistLocal}
            syncFolderPath={
              stored?.folder?.trim()
                ? `${stored.folder.replace(/[\\/]+$/, '')}/Readest`
                : undefined
            }
            hideSyncAction
          />
          {stored?.folder?.trim() && (
            <div className='flex justify-end'>
              <button
                type='button'
                onClick={handleEnableExisting}
                className={clsx(
                  'btn btn-contrast eink-bordered',
                  'min-h-11 rounded-lg border-0 px-5 text-sm font-medium',
                )}
              >
                {_('Enable Sync Folder')}
              </button>
            </div>
          )}
        </>
      )}

      <Tips>
        <li>
          {_(
            'This folder is used exclusively to store system synchronization files (inside a Readest subfolder), separate from the app local data folder.',
          )}
        </li>
        <li>
          {_(
            'Each device writes only to its own isolated folder under devices/<deviceId>/, merging changes and deletions automatically without overwriting other devices.',
          )}
        </li>
        <li>
          {_(
            'Disabling any item in "What to Sync" removes its synchronization files from this folder automatically.',
          )}
        </li>
        {appService?.isAndroidApp && (
          <li>
            {_(
              'On Android, storage access permission is required so the app can read and write synchronization files in the chosen folder.',
            )}
          </li>
        )}
      </Tips>

      {pendingChange && (
        <div
          className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4'
          role='dialog'
          aria-modal='true'
        >
          <div className='bg-base-100 border-base-300 w-full max-w-md space-y-4 rounded-2xl border p-5 shadow-2xl'>
            <h3 className='text-base font-semibold'>{_('Change Sync Folder')}</h3>
            <p className='text-base-content/80 text-sm'>
              {pendingChange.targetHasSyncFiles
                ? _(
                    'Existing synchronization files were detected in the new folder. Choose how to handle your current sync files:',
                  )
                : _('Choose what to do with the existing synchronization files from the previous folder:')}
            </p>
            <div className='bg-base-200/70 space-y-1 rounded-lg p-2.5 font-mono text-xs'>
              <div className='truncate'>
                <span className='text-base-content/60'>{_('From')}: </span>
                <span dir='ltr'>{pendingChange.oldFolder}</span>
              </div>
              <div className='truncate'>
                <span className='text-base-content/60'>{_('To')}: </span>
                <span dir='ltr'>{pendingChange.newFolder}</span>
              </div>
            </div>
            <div className='space-y-2'>
              <label className='flex flex-col gap-1.5'>
                <span className='text-base-content/70 text-xs font-medium'>{_('Action')}</span>
                <select
                  value={selectedMigrationMode}
                  disabled={isMigrating}
                  onChange={(e) =>
                    setSelectedMigrationMode(e.target.value as SyncFolderMigrationMode | 'none')
                  }
                  className='select select-bordered select-sm bg-base-100 w-full'
                >
                  {pendingChange.targetHasSyncFiles && (
                    <option value='merge'>{_('Merge')}</option>
                  )}
                  <option value='move'>{_('Move')}</option>
                  <option value='copy'>{_('Copy')}</option>
                  <option value='none'>{_('None')}</option>
                </select>
              </label>
              <p className='text-base-content/65 text-xs'>
                {selectedMigrationMode === 'merge'
                  ? _('Keeps existing files in the destination folder and combines them with the previous folder.')
                  : selectedMigrationMode === 'move'
                    ? _('Transfers synchronization files to the new folder and removes them from the old folder.')
                    : selectedMigrationMode === 'copy'
                      ? _('Duplicates synchronization files to the new folder and keeps the old folder intact.')
                      : _('Switches to the new folder without moving or copying any files.')}
              </p>
            </div>
            <div className='flex justify-end gap-2 pt-1'>
              <button
                type='button'
                disabled={isMigrating}
                onClick={() => setPendingChange(null)}
                className='btn btn-ghost btn-sm'
              >
                {_('Cancel')}
              </button>
              <button
                type='button'
                disabled={isMigrating}
                onClick={() => handleConfirmMigration(selectedMigrationMode)}
                className='btn btn-primary btn-sm'
              >
                {isMigrating ? _('Applying...') : _('Confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LocalFolderForm;
