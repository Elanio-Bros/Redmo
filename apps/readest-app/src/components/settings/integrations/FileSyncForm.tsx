import clsx from 'clsx';
import dayjs from 'dayjs';
import React from 'react';
import { MdCloudSync } from 'react-icons/md';
import { v4 as uuidv4 } from 'uuid';
import { useEnv } from '@/context/EnvContext';
import { useTranslation, type TranslationFunc } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { eventDispatcher } from '@/utils/event';
import { formatSyncFailure } from '@/services/sync/file/syncResult';
import {
  createAppDeviceSyncAdapter,
  pruneDisabledSyncCategories,
  resolveSyncCategories,
  runDeviceScopedSync,
  type DeviceSyncCategories,
} from '@/services/sync/file/deviceScopedSync';
import { FileSyncError } from '@/services/sync/file/provider';
import {
  createFileSyncProvider,
  type FileSyncBackendKind,
} from '@/services/sync/file/providerRegistry';
import type {
  DeviceSyncMode,
  FileSyncCategorySettings,
  KOSyncStrategy,
  SyncConflictResolution,
} from '@/types/settings';
import { BoxedList, SettingsRow, SettingsSelect, SettingsSwitchRow } from '../primitives';
import { recordLibraryPass, recordLibraryPassFailure } from '@/services/sync/file/runLibrarySync';

/** The settings fields the shared sync controls read/write across all file-sync backends. */
export interface FileSyncFormSettings extends FileSyncCategorySettings {
  enabled?: boolean;
  fullSync?: boolean;
  strategy?: KOSyncStrategy;
  deviceId?: string;
  lastSyncedAt?: number;
}

interface FileSyncFormProps {
  /** Which backend these controls drive (also keys the progress store + mutex). */
  kind: FileSyncBackendKind;
  /** This backend's settings slice. */
  stored: FileSyncFormSettings;
  /** Persist a patch into this backend's settings slice (must merge store-latest). */
  persist: (patch: Partial<FileSyncFormSettings>) => Promise<void>;
  /** Optional display label for the active dedicated Sync Folder / Root Path. */
  syncFolderPath?: string;
  /**
   * Disable the "Sync now" button — set when the connection needs attention
   * or is unavailable on the current platform.
   */
  syncNowDisabled?: boolean;
  /** Hide the "Sync now" status/action row (e.g. while configuring before connecting). */
  hideSyncAction?: boolean;
}

const formatSyncError = (_: TranslationFunc, e: unknown): string => {
  if (e instanceof FileSyncError) {
    switch (e.code) {
      case 'AUTH_FAILED':
        return _('Authentication failed. Reconnect in Settings.');
      case 'NOT_FOUND':
        return _('Remote resource not found');
      case 'NETWORK':
        return _('Network error');
    }
    if (typeof e.status === 'number') {
      return _('Sync failed (status {{status}})', { status: e.status });
    }
  }
  return _('Sync failed.');
};

/**
 * Provider-agnostic sync controls shared by Local Folder, WebDAV, S3, and FTP/FTPS:
 * dedicated Sync Folder summary, granular category toggles, conflict strategy,
 * and manual "Sync now" using the device-scoped conflict-free sync engine.
 */
const FileSyncForm: React.FC<FileSyncFormProps> = ({
  kind,
  stored,
  persist,
  syncFolderPath,
  syncNowDisabled = false,
  hideSyncAction = false,
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();

  const isSyncing = useFileSyncStore((s) => s.byKind[kind]?.isSyncing ?? false);
  const syncProgressLabel = useFileSyncStore((s) => s.byKind[kind]?.progressLabel ?? null);
  const syncProgressDetail = useFileSyncStore((s) => s.byKind[kind]?.progressDetail ?? null);
  const beginSync = useFileSyncStore((s) => s.beginSync);
  const updateProgress = useFileSyncStore((s) => s.updateProgress);
  const endSync = useFileSyncStore((s) => s.endSync);
  const setLastError = useFileSyncStore((s) => s.setLastError);

  const categories = resolveSyncCategories(stored);

  const toggleCategory = (field: keyof DeviceSyncCategories) => async () => {
    const nextValue = !categories[field];
    await persist({ [field]: nextValue });
    if (!nextValue && stored.enabled && stored.deviceId && !useFileSyncStore.getState().byKind[kind]?.isSyncing) {
      const nextCategories = { ...categories, [field]: false };
      void createFileSyncProvider(kind, useSettingsStore.getState().settings)
        .then((provider) => {
          if (!provider) return;
          return pruneDisabledSyncCategories(provider, stored.deviceId!, nextCategories);
        })
        .catch(() => {
          // Best-effort cleanup; full prune also runs on next sync.
        });
    }
  };

  const handleToggleFullSync = () => persist({ fullSync: !(stored.fullSync ?? false) });
  const handleStrategyChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    await persist({ strategy: e.target.value as KOSyncStrategy });
  };
  const handleSyncModeChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    await persist({ syncMode: e.target.value as DeviceSyncMode });
  };
  const handleConflictResolutionChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    await persist({ conflictResolution: e.target.value as SyncConflictResolution });
  };

  const handleSyncNow = async () => {
    if (syncNowDisabled) return;
    if (useFileSyncStore.getState().byKind[kind]?.isSyncing) return;
    if (!stored.enabled) return;

    const { libraryLoaded, library } = useLibraryStore.getState();
    const appService = await envConfig.getAppService();

    let currentLibrary = library ?? [];
    if (!libraryLoaded && appService) {
      currentLibrary = await appService.loadLibraryBooks();
      useLibraryStore.getState().setLibrary(currentLibrary);
    }

    const liveBookCount = currentLibrary.filter((b) => !b.deletedAt).length;

    let deviceId = stored.deviceId;
    if (!deviceId) {
      deviceId = uuidv4();
      await persist({ deviceId });
    }

    if (!beginSync(kind, _('Syncing {{n}} / {{total}}', { n: 0, total: liveBookCount }))) {
      return;
    }

    // Run sync in the background so the user can close Integrations and keep using the app.
    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: _('Syncing in background...'),
    });

    void (async () => {
      try {
        const provider = await createFileSyncProvider(kind, useSettingsStore.getState().settings);
        if (!provider) {
          throw new FileSyncError('Sync backend is not available on this device', 'UNKNOWN');
        }
        const adapter = createAppDeviceSyncAdapter({
          appService,
          settings: useSettingsStore.getState().settings,
          envConfig,
        });
        const strategy = stored.strategy === 'prompt' ? 'silent' : (stored.strategy ?? 'silent');
        const result = await runDeviceScopedSync(provider, adapter, currentLibrary, {
          strategy,
          syncMode: stored.syncMode ?? 'merge',
          conflictResolution: stored.conflictResolution ?? 'merge',
          categories,
          concurrency: appService?.isMobileApp ? 2 : 4,
          fullSync: stored.fullSync ?? false,
          deviceId: deviceId as string,
          backendId: kind,
          onProgress: ({ book, index, total, action }) => {
            const actionStr = action === 'downloading' ? _('Downloading') : _('Uploading');
            updateProgress(
              kind,
              _('{{action}} {{n}} / {{total}}', { action: actionStr, n: index + 1, total }),
              book.title || book.hash.slice(0, 8),
            );
          },
        });

        recordLibraryPass(kind, result);
        const failure = formatSyncFailure(result, _);
        setLastError(kind, failure);
        if (!failure) {
          await persist({ lastSyncedAt: Date.now() });
          eventDispatcher.dispatch('toast', {
            type: 'info',
            message: _('{{count}} book(s) synced', { count: result.booksSynced }),
          });
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setLastError(kind, message);
        recordLibraryPassFailure(kind, message);
        eventDispatcher.dispatch('toast', { type: 'error', message: formatSyncError(_, e) });
      } finally {
        endSync(kind);
      }
    })();
  };

  return (
    <div className='space-y-4'>
      {syncFolderPath && (
        <BoxedList title={_('Sync Folder')}>
          <SettingsRow
            asLabel={false}
            label={_('Dedicated Sync Path')}
            description={
              <span dir='ltr' className='break-all font-mono text-xs'>
                {syncFolderPath}
              </span>
            }
          />
        </BoxedList>
      )}

      <BoxedList title={_('What to Sync')}>
        <SettingsSwitchRow
          label={_('Book Files')}
          description={_('Uploads and shares book binaries across devices')}
          checked={categories.syncBooks}
          onChange={toggleCategory('syncBooks')}
        />
        <SettingsSwitchRow
          label={_('Book Covers')}
          description={_('Syncs book cover thumbnails')}
          checked={categories.syncCovers}
          onChange={toggleCategory('syncCovers')}
        />
        <SettingsSwitchRow
          label={_('Reading Progress')}
          description={_('Syncs current page and reading position')}
          checked={categories.syncProgress}
          onChange={toggleCategory('syncProgress')}
        />
        <SettingsSwitchRow
          label={_('Highlights & Notes')}
          description={_('Syncs highlights, bookmarks, and notes with deletion tombstones')}
          checked={categories.syncNotes}
          onChange={toggleCategory('syncNotes')}
        />
        <SettingsSwitchRow
          label={_('Bookshelves')}
          description={_('Syncs custom shelves, organization, and shelf order')}
          checked={categories.syncBookshelves}
          onChange={toggleCategory('syncBookshelves')}
        />
        <SettingsSwitchRow
          label={_('Custom Fonts')}
          description={_('Syncs imported custom font files')}
          checked={categories.syncFonts}
          onChange={toggleCategory('syncFonts')}
        />
        <SettingsSwitchRow
          label={_('Local Dictionaries')}
          description={_('Syncs imported offline dictionary files')}
          checked={categories.syncDictionaries}
          onChange={toggleCategory('syncDictionaries')}
        />
        <SettingsSwitchRow
          label={_('App & Reading Settings')}
          description={_('Syncs reader preferences (excludes credentials and device paths)')}
          checked={categories.syncSettings}
          onChange={toggleCategory('syncSettings')}
        />
        <SettingsSwitchRow
          label={_('Vocabulary')}
          description={_('Syncs saved words, hints, and learning status')}
          checked={categories.syncVocabulary}
          onChange={toggleCategory('syncVocabulary')}
        />
      </BoxedList>

      <BoxedList title={_('Sync Behavior')}>
        <SettingsSwitchRow
          label={_('Full Sync')}
          description={_('Re-check every book instead of only changed ones')}
          checked={stored.fullSync ?? false}
          onChange={handleToggleFullSync}
        />
        <SettingsRow label={_('Sync Mode')}>
          <SettingsSelect
            value={stored.syncMode ?? 'merge'}
            onChange={handleSyncModeChange}
            ariaLabel={_('Sync Mode')}
            options={[
              { value: 'merge', label: _('Merge') },
              { value: 'replace', label: _('Replace') },
            ]}
          />
        </SettingsRow>
        <SettingsRow label={_('On Conflict')}>
          <SettingsSelect
            value={stored.conflictResolution ?? 'merge'}
            onChange={handleConflictResolutionChange}
            ariaLabel={_('On Conflict')}
            options={[
              { value: 'merge', label: _('Merge') },
              { value: 'newest', label: _('Keep Newest') },
              { value: 'oldest', label: _('Keep Oldest') },
            ]}
          />
        </SettingsRow>
        <SettingsRow label={_('Sync Strategy')}>
          <SettingsSelect
            value={stored.strategy ?? 'silent'}
            onChange={handleStrategyChange}
            ariaLabel={_('Sync Strategy')}
            options={[
              { value: 'silent', label: _('Send and receive') },
              { value: 'send', label: _('Send only') },
              { value: 'receive', label: _('Receive only') },
            ]}
          />
        </SettingsRow>
        {!hideSyncAction && (
          <SettingsRow
            asLabel={false}
            label={
              syncProgressLabel
                ? syncProgressLabel
                : stored.lastSyncedAt
                  ? _('Synced {{time}}', { time: dayjs(stored.lastSyncedAt).fromNow() })
                  : _('Never synced')
            }
            description={
              syncProgressDetail ? (
                <span className='line-clamp-1'>{syncProgressDetail}</span>
              ) : undefined
            }
          >
            <button
              type='button'
              onClick={handleSyncNow}
              disabled={isSyncing || syncNowDisabled}
              className={clsx(
                'btn btn-ghost btn-sm eink-bordered min-h-9 gap-1.5 px-3',
                (isSyncing || syncNowDisabled) && 'opacity-60',
              )}
              title={_('Sync now')}
              aria-label={_('Sync now')}
            >
              {isSyncing ? (
                <span className='loading loading-spinner loading-xs' />
              ) : (
                <MdCloudSync className='h-4 w-4' />
              )}
              {_('Sync now')}
            </button>
          </SettingsRow>
        )}
      </BoxedList>
    </div>
  );
};

export default FileSyncForm;
