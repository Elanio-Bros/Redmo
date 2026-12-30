import clsx from 'clsx';
import React, { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { isTauriAppPlatform } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';
import { requestStoragePermission } from '@/utils/permission';
import type { LocalFolderSettings } from '@/types/settings';
import { BoxedList, SettingsRow, Tips } from '../primitives';
import FileSyncForm from './FileSyncForm';
import { persistCloudProviderEnabled } from './cloudSync';

/**
 * Local Folder Sync settings form.
 *
 * Lets the user choose a dedicated local folder (e.g. a Syncthing folder,
 * Nextcloud Desktop folder, or external drive) separate from Readest's
 * internal app data directory. Desktop and Mobile (Tauri) only.
 */
const LocalFolderForm: React.FC = () => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig, appService } = useEnv();

  const stored = settings.localFolder;
  const isNative = isTauriAppPlatform();
  const isActive = !!stored?.enabled && !!stored?.folder?.trim();
  const [isPicking, setIsPicking] = useState(false);

  const persistLocal = async (patch: Partial<LocalFolderSettings>) => {
    const latest = useSettingsStore.getState().settings;
    const next = { ...latest, localFolder: { ...latest.localFolder, ...patch } };
    setSettings(next);
    await saveSettings(envConfig, next);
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

      await persistCloudProviderEnabled(envConfig, 'local', true, (s) => ({
        ...s,
        localFolder: { ...s.localFolder, folder: selected },
      }));
      eventDispatcher.dispatch('toast', { type: 'info', message: _('Sync folder selected') });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      eventDispatcher.dispatch('toast', { type: 'error', message: msg });
    } finally {
      setIsPicking(false);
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
              'Local Folder Sync requires direct filesystem access and is only available in the Desktop or Mobile app.',
            )}
          />
        </BoxedList>
      </div>
    );
  }

  return (
    <div className='space-y-5'>
      <BoxedList title={_('Local Sync Folder')}>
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
        stored?.folder?.trim() && (
          <div className='flex justify-end'>
            <button
              type='button'
              onClick={handleEnableExisting}
              className={clsx(
                'btn btn-contrast eink-bordered',
                'min-h-11 rounded-lg border-0 px-5 text-sm font-medium',
              )}
            >
              {_('Enable Local Folder Sync')}
            </button>
          </div>
        )
      )}

      <Tips>
        <li>
          {_(
            'Choose a dedicated empty folder (or a Syncthing / Nextcloud synced folder). Readest stores device-scoped files inside its Readest subfolder without mixing with app data.',
          )}
        </li>
        <li>
          {_(
            'Each device only writes to its own namespace under devices/<deviceId>/, preventing sync conflicts when using Syncthing or external drives.',
          )}
        </li>
        {appService?.isAndroidApp && (
          <li>
            {_(
              'On Android, grant All Files Access so Readest can read and write directly inside your Syncthing or shared storage folder.',
            )}
          </li>
        )}
      </Tips>
    </div>
  );
};

export default LocalFolderForm;
