import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { MdChevronRight } from 'react-icons/md';
import { PiPlugsConnected, PiRobot, PiSparkle } from 'react-icons/pi';
import {
  RiBookOpenLine,
  RiPlanetLine,
  RiRssLine,
  RiBookMarkedLine,
  RiMarkdownLine,
  RiSendPlaneLine,
  RiWifiLine,
  RiCloudLine,
  RiCloudFill,
  RiDatabase2Line,
  RiFolderLine,
  RiHardDrive2Line,
  RiHeadphoneLine,
  RiBookShelfLine,
  RiAlertLine,
  RiInformationLine,
  RiServerLine,
} from 'react-icons/ri';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useQuotaStats } from '@/hooks/useQuotaStats';
import { useSettingsStore } from '@/store/settingsStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useABSServerStore } from '@/store/absServerStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useLocalSendStore } from '@/store/localsendStore';
import { CatalogManager } from '@/app/opds/components/CatalogManager';
import { isTauriAppPlatform, isWebAppPlatform } from '@/services/environment';
import { grimmoryConnection } from '@/services/grimmory/GrimmoryClient';
import {
  getLocalSendAlias,
  isLocalSendEnabled,
  setLocalSendEnabled,
} from '@/services/localsend/devicePrefs';
import { isSelfHostedServerConfigured } from '@/utils/supabase';
import { navigateToLogin, navigateToProfile } from '@/utils/nav';
import { eventDispatcher } from '@/utils/event';
import ABSForm from './integrations/ABSForm';
import BookOrbitForm from './integrations/BookOrbitForm';
import GrimmoryForm from './integrations/GrimmoryForm';
import KOSyncForm from './integrations/KOSyncForm';
import NeoDBForm from './integrations/NeoDBForm';
import ObsidianForm from './integrations/ObsidianForm';
import SendToReadestForm from './integrations/SendToReadestForm';
import LocalSendForm from './integrations/LocalSendForm';
import MCPForm from './integrations/MCPForm';
import WebDAVForm from './integrations/WebDAVForm';
import S3Form from './integrations/S3Form';
import LocalFolderForm from './integrations/LocalFolderForm';
import FTPForm from './integrations/FTPForm';
import SelfHostedServerForm from './integrations/SelfHostedServerForm';
import { persistCloudProviderEnabled } from './integrations/cloudSync';
import {
  canToggleCloudProvider,
  getReadestCloudRowStatus,
  getThirdPartyRowStatus,
} from './integrations/cloudSyncStatus';
import {
  getCloudSyncProviders,
  isReadestCloudEnabled,
  resolveCloudSyncGate,
  settingsKeyForBackend,
  type CloudSyncProviderKind,
} from '@/services/sync/cloudSyncProvider';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';
import { getConnectorHealth } from '@/services/sync/dataFlow/log';
import DataFlowPage from './integrations/DataFlowPage';
import { useFlowConnectors, useFlowState } from './integrations/useFlowConnectors';
import AIServices from './AIServices';
import AIServicesRow from './AIServicesRow';
import AIPanel from './AIPanel';
import SubPageHeader from './SubPageHeader';
import { BoxedList, NavigationRow, SectionTitle, SettingLabel, Tips } from './primitives';

type SubPage =
  | 'kosync'
  | 'bookorbit'
  | 'grimmory'
  | 'local'
  | 'webdav'
  | 's3'
  | 'ftp'
  | 'readest-cloud'
  | 'self-hosted-server'
  | 'neodb'
  | 'obsidian'
  | 'opds'
  | 'audiobookshelf'
  | 'send'
  | 'localsend'
  | 'ai-services'
  | 'ai-assistant'
  | 'mcp'
  | 'data-flow'
  | null;

/**
 * Integrations panel — single point of discovery for external service config:
 * KOReader Sync, Readwise, Hardcover, and OPDS Catalogs.
 *
 * Pattern: boxed list of NavigationRows. Each row pushes the panel into an
 * inline sub-page (with breadcrumb back-navigation matching the Dictionaries
 * pattern) — no nested modals.
 *
 * TODO(design-system): Once we extract BoxedList / NavigationRow primitives,
 * this panel and CustomDictionaries should both consume them instead of
 * inlining the chassis.
 */
const IntegrationsPanel: React.FC = () => {
  const _ = useTranslation();
  const router = useAppRouter();
  const { envConfig, appService } = useEnv();
  const { user } = useAuth();
  const { settings, requestedSubPage, setRequestedSubPage } = useSettingsStore();
  const opdsCatalogs = useCustomOPDSStore((s) => s.catalogs);
  const opdsCount = opdsCatalogs.filter((c) => !c.deletedAt).length;
  const absServers = useABSServerStore((s) => s.servers);
  const absCount = absServers.filter((s) => !s.deletedAt).length;
  // The device name Nearby BookDrop announces once its service is running,
  // so the integrations row can show it in place of a bare "On".
  const localSendAlias = useLocalSendStore((s) => s.status?.alias);
  // Toggled inline here or on the BookDrop sub-page; both announce the change
  // with `localsend-prefs-changed`, which also starts/stops the service.
  const [localSendEnabled, setLocalSendEnabledState] = useState(isLocalSendEnabled);
  useEffect(() => {
    const onPrefsChanged = () => setLocalSendEnabledState(isLocalSendEnabled());
    eventDispatcher.on('localsend-prefs-changed', onPrefsChanged);
    return () => eventDispatcher.off('localsend-prefs-changed', onPrefsChanged);
  }, []);
  const isLocalSyncing = useFileSyncStore((s) => s.byKind.local?.isSyncing ?? false);
  const isWebDAVSyncing = useFileSyncStore((s) => s.byKind.webdav?.isSyncing ?? false);
  const isS3Syncing = useFileSyncStore((s) => s.byKind.s3?.isSyncing ?? false);
  const isFtpSyncing = useFileSyncStore((s) => s.byKind.ftp?.isSyncing ?? false);
  const localLastError = useFileSyncStore((s) => s.lastErrorByKind.local);
  const webdavLastError = useFileSyncStore((s) => s.lastErrorByKind.webdav);
  const s3LastError = useFileSyncStore((s) => s.lastErrorByKind.s3);
  const ftpLastError = useFileSyncStore((s) => s.lastErrorByKind.ftp);
  const selfHostedConfigured = isSelfHostedServerConfigured();
  const { userProfilePlan } = useQuotaStats();

  const [subPage, setSubPage] = useState<SubPage>(null);
  const flowConnectors = useFlowConnectors();
  const flowState = useFlowState();

  // Hydrate the OPDS store from settings so the row's catalog count is
  // accurate on first open.
  useEffect(() => {
    void useCustomOPDSStore.getState().loadCustomOPDSCatalogs(envConfig);
  }, [envConfig]);

  // Same hydration as above, for the Audiobookshelf server list.
  useEffect(() => {
    void useABSServerStore.getState().loadABSServers(envConfig);
  }, [envConfig]);

  // Deep-link consumption
  useEffect(() => {
    if (!requestedSubPage) return;
    if (
      requestedSubPage === 'kosync' ||
      requestedSubPage === 'bookorbit' ||
      requestedSubPage === 'grimmory' ||
      requestedSubPage === 'local' ||
      requestedSubPage === 'webdav' ||
      requestedSubPage === 's3' ||
      requestedSubPage === 'ftp' ||
      requestedSubPage === 'self-hosted-server' ||
      requestedSubPage === 'neodb' ||
      requestedSubPage === 'obsidian' ||
      requestedSubPage === 'opds' ||
      requestedSubPage === 'audiobookshelf' ||
      requestedSubPage === 'send' ||
      requestedSubPage === 'localsend'
    ) {
      setSubPage(requestedSubPage);
    } else if (requestedSubPage === 'cloudsync') {
      setSubPage('webdav');
    }
    setRequestedSubPage(null);
  }, [requestedSubPage, setRequestedSubPage]);

  // Sub-page wrapper matches the list-view's `my-4 w-full` so the
  // SubPageHeader's "Integrations" label lands at the exact same Y position
  // as the list-view's h2 — clicking a row reads as a navigation morph
  // rather than a layout shift.
  if (subPage === 'kosync')
    return (
      <div className='my-4 w-full'>
        <KOSyncForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'ai-services')
    return <AIServices parentLabel={_('Integrations')} onBack={() => setSubPage(null)} />;
  if (subPage === 'mcp') return <MCPForm onBack={() => setSubPage(null)} />;
  if (subPage === 'localsend')
    return (
      <div className='my-4 w-full'>
        <LocalSendForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'bookorbit')
    return (
      <div className='my-4 w-full'>
        <BookOrbitForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'grimmory')
    return (
      <div className='my-4 w-full'>
        <GrimmoryForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'local')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('Sync Folder')}
          description={_(
            'Sync your library, reading progress, highlights, bookshelves, and settings through a dedicated sync folder.',
          )}
          onBack={() => setSubPage(null)}
        />
        <LocalFolderForm />
      </div>
    );
  if (subPage === 'ftp')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('FTP / FTPS')}
          description={_(
            'Sync your library, reading progress, highlights, and bookshelves with an FTP or FTPS server.',
          )}
          onBack={() => setSubPage(null)}
        />
        <FTPForm />
      </div>
    );
  if (subPage === 'webdav')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('WebDAV')}
          description={_(
            'Sync your library, reading progress, and highlights with a WebDAV server.',
          )}
          onBack={() => setSubPage(null)}
        />
        <WebDAVForm />
        {settings.webdav?.enabled && (
          <div className='mt-5'>
            <Tips>
              <li>
                {_('{{provider}} keeps a full copy of your books, progress, and annotations.', {
                  provider: _('WebDAV'),
                })}
              </li>
              {selfHostedConfigured && (
                <li>
                  {_(
                    'App settings, reading statistics, and dictionaries still sync through your Readest account while signed in.',
                  )}
                </li>
              )}
            </Tips>
          </div>
        )}
      </div>
    );
  if (subPage === 's3')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('S3-Compatible Storage')}
          description={_(
            'Sync your library, reading progress, and highlights with an S3-compatible bucket such as Cloudflare R2, AWS S3, or MinIO.',
          )}
          onBack={() => setSubPage(null)}
        />
        <S3Form />
        <div className='mt-5'>
          <Tips>
            <li>
              {_('{{provider}} keeps a full copy of your books, progress, and annotations.', {
                provider: _('S3-Compatible Storage'),
              })}
            </li>
            {selfHostedConfigured && (
              <li>
                {_(
                  'App settings, reading statistics, and dictionaries still sync through your Readest account while signed in.',
                )}
              </li>
            )}
            <li>
              {_(
                'Make sure the bucket exists and the credentials have read/write access before connecting.',
              )}
            </li>
            {isWebAppPlatform() && (
              <li>
                {_("In the browser, the bucket must allow this site's origin in its CORS policy.")}
              </li>
            )}
          </Tips>
        </div>
      </div>
    );
  if (subPage === 'self-hosted-server')
    return <SelfHostedServerForm onBack={() => setSubPage(null)} />;
  if (subPage === 'readest-cloud')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('Readest Cloud')}
          description={_('Sync your library, reading progress, and highlights with Readest Cloud.')}
          onBack={() => setSubPage(null)}
        />
        <BoxedList>
          <NavigationRow
            title={_('Account and Storage')}
            status={_('Manage your account and stored files')}
            onClick={() => navigateToProfile(router)}
          />
        </BoxedList>
      </div>
    );
  if (subPage === 'neodb')
    return (
      <div className='my-4 w-full'>
        <NeoDBForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'obsidian')
    return (
      <div className='my-4 w-full'>
        <ObsidianForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'opds')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('OPDS Catalogs')}
          description={_('Browse and download books from online catalogs.')}
          onBack={() => setSubPage(null)}
        />
        <CatalogManager inSubPage />
      </div>
    );
  if (subPage === 'audiobookshelf')
    return (
      <div className='my-4 w-full'>
        <ABSForm onBack={() => setSubPage(null)} />
      </div>
    );
  if (subPage === 'data-flow')
    return <DataFlowPage onBack={() => setSubPage(null)} onOpenSettings={setSubPage} />;

  if (subPage === 'send')
    return (
      <div className='my-4 w-full'>
        <SendToReadestForm onBack={() => setSubPage(null)} />
      </div>
    );

  if (subPage === 'ai-assistant')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('AI Assistant')}
          description={_('Configure local or cloud AI models to chat with your books.')}
          onBack={() => setSubPage(null)}
        />
        <AIPanel />
      </div>
    );

  const flowProblems = flowConnectors.filter(
    ({ id }) => getConnectorHealth(flowState, id) === 'failed',
  ).length;
  const flowLabel =
    flowProblems > 0
      ? `${_('Data Flow')}: ${_('Needs attention')}: ${flowProblems}`
      : _('Data Flow');

  const koSyncStatus = settings.kosync?.enabled
    ? settings.kosync.username
      ? _('Connected as {{user}}', { user: settings.kosync.username })
      : _('Connected')
    : _('Not connected');

  const bookOrbitStatus = settings.bookorbit?.enabled
    ? settings.bookorbit.username
      ? _('Connected as {{user}}', { user: settings.bookorbit.username })
      : _('Connected')
    : _('Not connected');

  const grimmoryAccount = settings.grimmory?.enabled && grimmoryConnection(settings.grimmory);
  const grimmoryStatus = grimmoryAccount
    ? _('Connected as {{user}}', { user: grimmoryAccount.username })
    : _('Not connected');

  const neodbStatus =
    settings.neodb?.enabled && settings.neodb.accessToken
      ? _('Connected as {{user}}', { user: settings.neodb.username })
      : _('Not connected');
  const obsidianStatus =
    settings.obsidian?.enabled && settings.obsidian.folder ? _('On') : _('Off');

  const providers = getCloudSyncProviders(settings);
  const readestEnabled = isReadestCloudEnabled(settings);
  const cloudGate = resolveCloudSyncGate(settings, userProfilePlan ?? 'free');
  const enabledBackends = cloudGate.backends;

  /** Book files have a home when Readest Cloud is on or some backend uploads them. */
  const booksBackedUpBy = (kind: FileSyncBackendKind): boolean =>
    readestEnabled ||
    enabledBackends.some(
      (k) => k !== kind && (settings[settingsKeyForBackend(k)]?.syncBooks ?? false),
    );

  const localConfigured = !!settings.localFolder?.folder?.trim() && isTauriAppPlatform();
  const localStatus = getThirdPartyRowStatus(_, {
    enabled: !!settings.localFolder?.enabled,
    configured: localConfigured,
    syncing: isLocalSyncing,
    paused: cloudGate.paused,
    lastError: localLastError,
    syncBooks: settings.localFolder?.syncBooks ?? false,
    booksBackedUpElsewhere: booksBackedUpBy('local'),
  });
  const webdavConfigured = !!(settings.webdav?.serverUrl && settings.webdav?.username);
  const webdavStatus = getThirdPartyRowStatus(_, {
    enabled: !!settings.webdav?.enabled,
    configured: webdavConfigured,
    syncing: isWebDAVSyncing,
    paused: cloudGate.paused,
    lastError: webdavLastError,
    syncBooks: settings.webdav?.syncBooks ?? false,
    booksBackedUpElsewhere: booksBackedUpBy('webdav'),
  });
  const s3Configured = !!(
    settings.s3?.endpoint &&
    settings.s3?.bucket &&
    settings.s3?.accessKeyId &&
    settings.s3?.secretAccessKey
  );
  const s3Status = getThirdPartyRowStatus(_, {
    enabled: !!settings.s3?.enabled,
    configured: s3Configured,
    syncing: isS3Syncing,
    paused: cloudGate.paused,
    lastError: s3LastError,
    syncBooks: settings.s3?.syncBooks ?? false,
    booksBackedUpElsewhere: booksBackedUpBy('s3'),
  });
  const ftpConfigured = !!(settings.ftp?.host && settings.ftp?.username) && isTauriAppPlatform();
  const ftpStatus = getThirdPartyRowStatus(_, {
    enabled: !!settings.ftp?.enabled,
    configured: ftpConfigured,
    syncing: isFtpSyncing,
    paused: cloudGate.paused,
    lastError: ftpLastError,
    syncBooks: settings.ftp?.syncBooks ?? false,
    booksBackedUpElsewhere: booksBackedUpBy('ftp'),
  });
  const readestStatus = getReadestCloudRowStatus(_, {
    signedIn: !!user,
    planLoading: userProfilePlan === undefined,
    enabled: readestEnabled,
  });
  const selfHostedStatus = selfHostedConfigured
    ? user?.email
      ? _('Connected as {{user}}', { user: user.email })
      : _('Configured')
    : _('Off');

  const toggleCloudProvider = async (kind: CloudSyncProviderKind, next: boolean) => {
    await persistCloudProviderEnabled(envConfig, kind, next);
  };

  const opdsStatus =
    opdsCount > 0 ? _('{{count}} catalog', { count: opdsCount }) : _('No catalogs');
  const absStatus = absCount > 0 ? _('{{count}} server', { count: absCount }) : _('No servers');
  // Enabled rows show the announced device name (falling back to the stored
  // custom alias, then a bare "On" until the service reports its alias).
  const localSendName = localSendAlias || getLocalSendAlias();
  const localSendStatus = !localSendEnabled
    ? _('Off')
    : localSendName
      ? _('Visible as {{name}}', { name: localSendName })
      : _('On');

  const toggleLocalSend = (next: boolean) => {
    setLocalSendEnabled(next);
    eventDispatcher.dispatch('localsend-prefs-changed', {});
  };

  return (
    <div className='my-4 w-full space-y-6'>
      <div className='w-full px-4'>
        <div className='mb-1.5 flex items-center justify-between gap-2'>
          <h2 className='text-lg font-semibold tracking-tight'>{_('Integrations')}</h2>
          <button
            type='button'
            title={flowLabel}
            aria-label={flowLabel}
            onClick={() => setSubPage('data-flow')}
            className='btn btn-ghost touch-target h-8 min-h-8 shrink-0 gap-1 rounded-full px-1.5 font-normal'
          >
            {flowProblems > 0 ? (
              <RiAlertLine aria-hidden='true' className='h-4 w-4' />
            ) : (
              <RiInformationLine aria-hidden='true' className='h-4 w-4' />
            )}
            {flowProblems > 0 && <span className='text-sm tabular-nums'>{flowProblems}</span>}
          </button>
        </div>
        <p className='text-base-content/70 text-sm leading-relaxed'>
          {_('Connect Readest to external services for sync, highlights, and catalogs.')}
        </p>
      </div>

      {providers.length === 0 && (
        <div className='w-full'>
          <Tips>
            <li>
              {_(
                'Library sync is off. Your books, progress, and annotations stay on this device.',
              )}
            </li>
            {selfHostedConfigured && (
              <li>
                {_(
                  'App settings, reading statistics, and dictionaries still sync through your Readest account while signed in.',
                )}
              </li>
            )}
          </Tips>
        </div>
      )}

      <div className='w-full' data-setting-id='settings.integrations.localSync'>
        <SectionTitle className='mb-2'>{_('Local Sync')}</SectionTitle>
        <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
          <div
            className='divide-base-200 divide-y'
            role='group'
            aria-label={_('Local sync providers')}
          >
            <CloudProviderRow
              icon={RiFolderLine}
              title={_('Sync Folder')}
              status={localStatus}
              checked={!!settings.localFolder?.enabled}
              canToggle={canToggleCloudProvider({
                isPremium: true,
                isConfigured: localConfigured,
                isEnabled: !!settings.localFolder?.enabled,
              })}
              onToggle={(next) => toggleCloudProvider('local', next)}
              onOpen={() => setSubPage('local')}
              toggleLabel={_('Sync with Sync Folder')}
            />
            {/* Writes into a local vault folder: desktop and Android only for now. */}
            {(appService?.isDesktopApp || appService?.isAndroidApp) && (
              <IntegrationRow
                icon={RiMarkdownLine}
                title={_('Obsidian')}
                status={obsidianStatus}
                onClick={() => setSubPage('obsidian')}
              />
            )}
          </div>
        </div>
      </div>

      <div className='w-full' data-setting-id='settings.integrations.cloudSync'>
        <SectionTitle className='mb-2'>{_('Remote Sync')}</SectionTitle>
        <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
          <div
            className='divide-base-200 divide-y'
            role='group'
            aria-label={_('Remote sync providers')}
          >
            {selfHostedConfigured && (
              <CloudProviderRow
                icon={RiCloudFill}
                title={_('Readest Cloud')}
                status={readestStatus}
                checked={!!user && readestEnabled}
                canToggle={!!user}
                onToggle={(next) => toggleCloudProvider('readest', next)}
                onOpen={() => (user ? setSubPage('readest-cloud') : navigateToLogin(router))}
                toggleLabel={_('Sync with Readest Cloud')}
              />
            )}
            <CloudProviderRow
              icon={RiCloudLine}
              title={_('WebDAV')}
              status={webdavStatus}
              checked={!!settings.webdav?.enabled}
              canToggle={canToggleCloudProvider({
                isPremium: true,
                isConfigured: webdavConfigured,
                isEnabled: !!settings.webdav?.enabled,
              })}
              onToggle={(next) => toggleCloudProvider('webdav', next)}
              onOpen={() => setSubPage('webdav')}
              toggleLabel={_('Sync with WebDAV')}
            />
            <CloudProviderRow
              icon={RiDatabase2Line}
              title={_('S3 Storage')}
              status={s3Status}
              checked={!!settings.s3?.enabled}
              canToggle={canToggleCloudProvider({
                isPremium: true,
                isConfigured: s3Configured,
                isEnabled: !!settings.s3?.enabled,
              })}
              onToggle={(next) => toggleCloudProvider('s3', next)}
              onOpen={() => setSubPage('s3')}
              toggleLabel={_('Sync with S3')}
            />
            <CloudProviderRow
              icon={RiHardDrive2Line}
              title={_('FTP / FTPS')}
              status={ftpStatus}
              checked={!!settings.ftp?.enabled}
              canToggle={canToggleCloudProvider({
                isPremium: true,
                isConfigured: ftpConfigured,
                isEnabled: !!settings.ftp?.enabled,
              })}
              onToggle={(next) => toggleCloudProvider('ftp', next)}
              onOpen={() => setSubPage('ftp')}
              toggleLabel={_('Sync with FTP / FTPS')}
            />
            <IntegrationRow
              icon={RiBookOpenLine}
              title={_('KOReader')}
              status={koSyncStatus}
              onClick={() => setSubPage('kosync')}
            />
            <IntegrationRow
              icon={RiPlanetLine}
              title={_('BookOrbit')}
              status={bookOrbitStatus}
              onClick={() => setSubPage('bookorbit')}
            />
            <IntegrationRow
              icon={RiBookShelfLine}
              title={_('Grimmory')}
              status={grimmoryStatus}
              onClick={() => setSubPage('grimmory')}
            />
            <IntegrationRow
              icon={RiBookMarkedLine}
              title={_('NeoDB')}
              status={neodbStatus}
              onClick={() => setSubPage('neodb')}
            />
            <IntegrationRow
              icon={RiServerLine}
              title={_('Self-Hosted Readest')}
              status={selfHostedStatus}
              onClick={() => setSubPage('self-hosted-server')}
            />
          </div>
        </div>
      </div>

      {isTauriAppPlatform() && (
        <div className='w-full' data-setting-id='settings.integrations.localsend'>
          <SectionTitle className='mb-2'>{_('Local Network')}</SectionTitle>
          <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
            <CloudProviderRow
              icon={RiWifiLine}
              title={_('Nearby BookDrop')}
              status={localSendStatus}
              checked={localSendEnabled}
              canToggle
              onToggle={toggleLocalSend}
              onOpen={() => setSubPage('localsend')}
              toggleLabel={_('Enable Nearby BookDrop')}
            />
          </div>
        </div>
      )}

      <div className='w-full' data-setting-id='settings.integrations.catalogs'>
        <SectionTitle className='mb-2'>{_('Content Sources')}</SectionTitle>
        <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
          <div className='divide-base-200 divide-y'>
            <IntegrationRow
              icon={RiRssLine}
              title={_('OPDS Catalogs')}
              status={opdsStatus}
              onClick={() => setSubPage('opds')}
            />
            <IntegrationRow
              icon={RiHeadphoneLine}
              title={_('Audiobookshelf')}
              status={absStatus}
              onClick={() => setSubPage('audiobookshelf')}
            />
            {selfHostedConfigured && (
              <IntegrationRow
                icon={RiSendPlaneLine}
                title={_('Send to Readest')}
                status={_('Email books to your library')}
                onClick={() => setSubPage('send')}
              />
            )}
          </div>
        </div>
      </div>

      <BoxedList title={_('AI')} data-setting-id='settings.integrations.aiServices'>
        <NavigationRow
          icon={PiRobot}
          title={_('AI Assistant')}
          status={settings.aiSettings?.enabled ? _('On') : _('Off')}
          onClick={() => setSubPage('ai-assistant')}
        />
        <AIServicesRow icon={PiSparkle} onOpen={() => setSubPage('ai-services')} />
        {selfHostedConfigured && (
          <NavigationRow
            icon={PiPlugsConnected}
            title={_('MCP Server')}
            status={_('Let AI apps read your library, highlights and notes')}
            data-setting-id='settings.integrations.mcp'
            onClick={() => setSubPage('mcp')}
          />
        )}
      </BoxedList>
    </div>
  );
};

interface IntegrationRowProps {
  icon: React.ElementType;
  title: string;
  status: string;
  onClick: () => void;
}

const IntegrationRow: React.FC<IntegrationRowProps> = ({ icon: Icon, title, status, onClick }) => {
  return (
    <button
      type='button'
      onClick={onClick}
      className={clsx(
        'group flex w-full items-center gap-3 px-4 py-3 text-start',
        'transition-colors duration-150',
        'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset',
      )}
    >
      <span
        className={clsx(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
          'bg-base-200 text-base-content/70',
          'transition-colors duration-150',
          'group-hover:bg-base-300/70',
        )}
      >
        <Icon className='h-5 w-5' />
      </span>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <SettingLabel>{title}</SettingLabel>
        <span className='text-base-content/65 truncate text-[0.85em]'>{status}</span>
      </div>
      <MdChevronRight className='text-base-content/50 h-5 w-5 shrink-0 rtl:-scale-x-100' />
    </button>
  );
};

interface CloudProviderRowProps {
  icon: React.ElementType;
  title: string;
  status: string;
  /** This provider syncs the library. */
  checked: boolean;
  /** Can be toggled inline (configured, and allowed by the plan). */
  canToggle: boolean;
  onToggle: (next: boolean) => void;
  onOpen: () => void;
  /** Accessible label for the checkbox (e.g. "Sync with WebDAV"). */
  toggleLabel: string;
  /** End-aligned tier chip (e.g. "Premium") — uniform column before the checkbox. */
  badge?: string;
}

/**
 * A cloud-sync provider row (also used for Nearby BookDrop). Two controls: a
 * trailing checkbox that turns this provider's library sync on or off
 * (several may be on at once) — enabled only when it's already configured —
 * and the row body / chevron that opens its config sub-page (connect, sync
 * options, disconnect).
 */
const CloudProviderRow: React.FC<CloudProviderRowProps> = ({
  icon: Icon,
  title,
  status,
  checked,
  canToggle,
  onToggle,
  onOpen,
  toggleLabel,
  badge,
}) => {
  return (
    <div className='group flex w-full items-center gap-3 px-4 py-3'>
      <button
        type='button'
        onClick={onOpen}
        className={clsx(
          'flex min-w-0 flex-1 items-center gap-3 text-start',
          'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset',
        )}
      >
        <span
          className={clsx(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
            'bg-base-200 text-base-content/70',
            'transition-colors duration-150',
            'group-hover:bg-base-300/70',
          )}
        >
          <Icon className='h-5 w-5' />
        </span>
        <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <SettingLabel>{title}</SettingLabel>
          <span className='text-base-content/65 truncate text-[0.85em]'>{status}</span>
        </div>
      </button>
      {badge && <span className='badge badge-sm badge-ghost shrink-0'>{badge}</span>}
      <input
        type='checkbox'
        className='checkbox checkbox-sm shrink-0'
        checked={checked}
        disabled={!canToggle}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label={toggleLabel}
        title={toggleLabel}
      />
      <button
        type='button'
        onClick={onOpen}
        aria-label={title}
        className={clsx(
          'text-base-content/50 hover:text-base-content/80 shrink-0 rounded-sm',
          'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2',
        )}
      >
        <MdChevronRight className='h-5 w-5 rtl:-scale-x-100' />
      </button>
    </div>
  );
};

export default IntegrationsPanel;
