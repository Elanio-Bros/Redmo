import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { MdVisibility, MdVisibilityOff } from 'react-icons/md';
import { RiAlertLine } from 'react-icons/ri';
import { useEnv } from '@/context/EnvContext';
import { useTranslation, type TranslationFunc } from '@/hooks/useTranslation';
import { isTauriAppPlatform } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';
import { FileSyncError } from '@/services/sync/file/provider';
import { testFtpConnection } from '@/services/sync/providers/ftp/FtpProvider';
import { buildBasePath } from '@/services/sync/file/layout';
import type { FTPSecurityMode, FTPSettings } from '@/types/settings';
import { BoxedList, SectionTitle, SettingsRow, SettingsSelect } from '../primitives';
import FileSyncForm from './FileSyncForm';
import SelfSignedCertSwitch from './SelfSignedCertSwitch';
import { forgetCloudProviderConnection, persistCloudProviderEnabled } from './cloudSync';

const formatFtpError = (_: TranslationFunc, e: unknown): string => {
  if (e instanceof FileSyncError) {
    switch (e.code) {
      case 'AUTH_FAILED':
        return _('Authentication failed');
      case 'NOT_FOUND':
        return _('Remote sync folder not found');
      case 'NETWORK':
        return _('Network or TLS error');
    }
  }
  return e instanceof Error ? e.message : _('Connection failed');
};

/**
 * FTP / FTPS settings form.
 *
 * Supports Explicit FTPS (recommended, port 21), Implicit FTPS (port 990),
 * and Plain FTP (with a clear unencrypted warning banner). Desktop and Mobile
 * (Tauri) only — browsers cannot open raw TCP sockets.
 */
const FTPForm: React.FC = () => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig, appService } = useEnv();

  const isNative = isTauriAppPlatform();
  const stored = settings.ftp;
  const isActive = !!stored?.enabled;
  const hasSavedConnection = !!(stored?.host || stored?.username || stored?.password);

  const [host, setHost] = useState(stored?.host || '');
  const [port, setPort] = useState(String(stored?.port || 21));
  const [username, setUsername] = useState(stored?.username || '');
  const [password, setPassword] = useState(stored?.password || '');
  const [rootPath, setRootPath] = useState(stored?.rootPath || '/');
  const [security, setSecurity] = useState<FTPSecurityMode>(stored?.security || 'ftps-explicit');
  const [allowSelfSignedCert, setAllowSelfSignedCert] = useState(!!stored?.allowSelfSignedCert);
  const [showPassword, setShowPassword] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isForgetting, setIsForgetting] = useState(false);

  useEffect(() => {
    if (hasSavedConnection) return;
    setHost('');
    setPort('21');
    setUsername('');
    setPassword('');
    setRootPath('/');
    setSecurity('ftps-explicit');
    setAllowSelfSignedCert(false);
    setShowPassword(false);
  }, [hasSavedConnection]);

  const handleSecurityChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value as FTPSecurityMode;
    setSecurity(next);
    // Auto-update standard port 21 <-> 990 unless user chose a custom port.
    if (next === 'ftps-implicit' && (port === '21' || port === '')) {
      setPort('990');
    } else if (next !== 'ftps-implicit' && (port === '990' || port === '')) {
      setPort('21');
    }
  };

  const buildDraft = () => ({
    host: host.trim(),
    port: Number(port) || (security === 'ftps-implicit' ? 990 : 21),
    username: username.trim(),
    password,
    rootPath: rootPath.trim() || '/',
    security,
    allowSelfSignedCert,
  });

  const canSubmit = !!(host.trim() && username.trim());

  const handleTestConnection = async () => {
    if (!canSubmit || !isNative) return;
    setIsTesting(true);
    try {
      await testFtpConnection(buildDraft());
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: _('Connection successful'),
      });
    } catch (e) {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: `${_('Failed to connect')}: ${formatFtpError(_, e)}`,
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleConnect = async () => {
    if (!canSubmit || !isNative) return;
    setIsConnecting(true);
    const draft = buildDraft();
    try {
      await testFtpConnection(draft);
    } catch (e) {
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: `${_('Failed to connect')}: ${formatFtpError(_, e)}`,
      });
      setIsConnecting(false);
      return;
    }

    await persistCloudProviderEnabled(envConfig, 'ftp', true, (s) => ({
      ...s,
      ftp: { ...s.ftp, ...draft },
    }));
    setIsConnecting(false);
    eventDispatcher.dispatch('toast', { type: 'info', message: _('Connected') });
  };

  const handleDisconnect = async () => {
    await persistCloudProviderEnabled(envConfig, 'ftp', false);
    setShowPassword(false);
    eventDispatcher.dispatch('toast', { type: 'info', message: _('Disconnected') });
  };

  const handleForget = async () => {
    const confirmed = await appService?.ask(
      _(
        'Forget this FTP/FTPS server? Its host and credentials are removed from this device. Files on the server are not touched.',
      ),
    );
    if (!confirmed) return;
    setIsForgetting(true);
    try {
      await forgetCloudProviderConnection(envConfig, 'ftp');
    } finally {
      setIsForgetting(false);
    }
  };

  const persistFtp = async (patch: Partial<FTPSettings>) => {
    const latest = useSettingsStore.getState().settings;
    const next = { ...latest, ftp: { ...latest.ftp, ...patch } };
    setSettings(next);
    await saveSettings(envConfig, next);
  };

  if (!isNative) {
    return (
      <BoxedList>
        <SettingsRow
          asLabel={false}
          label={_('Desktop & Mobile Only')}
          description={_(
            'FTP / FTPS sync requires raw TCP/TLS sockets and is only available in the Desktop or Mobile app.',
          )}
        />
      </BoxedList>
    );
  }

  if (isActive) {
    return (
      <div className='space-y-5'>
        <FileSyncForm
          kind='ftp'
          stored={stored}
          persist={persistFtp}
          syncFolderPath={`${stored.host}:${stored.port}${buildBasePath(stored.rootPath || '/')}`}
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
      </div>
    );
  }

  return (
    <form
      className='space-y-4'
      onSubmit={(e) => {
        e.preventDefault();
        void handleConnect();
      }}
    >
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-3'>
        <div className='space-y-1.5 sm:col-span-2'>
          <SectionTitle as='label' htmlFor='ftp-host' className='block'>
            {_('Host')}
          </SectionTitle>
          <input
            id='ftp-host'
            type='text'
            placeholder='ftp.example.com'
            dir='ltr'
            className='input eink-bordered settings-content h-11 w-full focus:outline-hidden rtl:text-right'
            spellCheck='false'
            value={host}
            onChange={(e) => setHost(e.target.value)}
          />
        </div>

        <div className='space-y-1.5'>
          <SectionTitle as='label' htmlFor='ftp-port' className='block'>
            {_('Port')}
          </SectionTitle>
          <input
            id='ftp-port'
            type='number'
            min={1}
            max={65535}
            dir='ltr'
            className='input eink-bordered settings-content h-11 w-full focus:outline-hidden'
            value={port}
            onChange={(e) => setPort(e.target.value)}
          />
        </div>
      </div>

      <BoxedList>
        <SettingsRow label={_('Security')}>
          <SettingsSelect
            value={security}
            onChange={handleSecurityChange}
            ariaLabel={_('Security')}
            options={[
              { value: 'ftps-explicit', label: _('FTPS Explicit (Recommended)') },
              { value: 'ftps-implicit', label: _('FTPS Implicit') },
              { value: 'ftp', label: _('FTP (Unencrypted)') },
            ]}
          />
        </SettingsRow>
      </BoxedList>

      {security === 'ftp' && (
        <div
          role='alert'
          className='eink-bordered border-warning/50 bg-warning/10 text-base-content flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm'
        >
          <RiAlertLine className='text-warning mt-0.5 h-4 w-4 shrink-0' aria-hidden='true' />
          <span>
            {_(
              'Plain FTP transmits your username, password, and books without encryption. Use FTPS Explicit whenever your server supports TLS.',
            )}
          </span>
        </div>
      )}

      {security !== 'ftp' && (
        <SelfSignedCertSwitch
          checked={allowSelfSignedCert}
          onChange={() => setAllowSelfSignedCert((v) => !v)}
        />
      )}

      <div className='space-y-1.5'>
        <SectionTitle as='label' htmlFor='ftp-username' className='block'>
          {_('Username')}
        </SectionTitle>
        <input
          id='ftp-username'
          type='text'
          placeholder={_('Username')}
          className='input eink-bordered settings-content h-11 w-full focus:outline-hidden'
          spellCheck='false'
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete='off'
        />
      </div>

      <div className='space-y-1.5'>
        <SectionTitle as='label' htmlFor='ftp-password' className='block'>
          {_('Password')}
        </SectionTitle>
        <div className='relative'>
          <input
            id='ftp-password'
            type={showPassword ? 'text' : 'password'}
            placeholder={_('Password')}
            className='input eink-bordered settings-content h-11 w-full pe-11 focus:outline-hidden'
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete='off'
          />
          <button
            type='button'
            onClick={() => setShowPassword((v) => !v)}
            className={clsx(
              'absolute end-2 top-1/2 -translate-y-1/2',
              'flex h-9 w-9 items-center justify-center rounded-sm',
              'text-base-content/60 hover:text-base-content',
              'hover:bg-base-200/60 not-eink:transition-colors duration-150',
              'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2',
            )}
            aria-label={showPassword ? _('Hide password') : _('Show password')}
            title={showPassword ? _('Hide password') : _('Show password')}
            tabIndex={-1}
          >
            {showPassword ? (
              <MdVisibilityOff className='h-4 w-4' />
            ) : (
              <MdVisibility className='h-4 w-4' />
            )}
          </button>
        </div>
      </div>

      <div className='space-y-1.5'>
        <SectionTitle as='label' htmlFor='ftp-root-path' className='block'>
          {_('Remote Sync Folder')}
        </SectionTitle>
        <input
          id='ftp-root-path'
          type='text'
          placeholder='/'
          dir='ltr'
          className='input eink-bordered settings-content h-11 w-full focus:outline-hidden rtl:text-right'
          spellCheck='false'
          value={rootPath}
          onChange={(e) => setRootPath(e.target.value)}
        />
      </div>

      <div className='pt-2'>
        <FileSyncForm
          kind='ftp'
          stored={stored}
          persist={persistFtp}
          hideSyncAction
        />
      </div>

      <div className='flex flex-wrap items-center justify-end gap-2 pt-1'>
        {hasSavedConnection && (
          <button
            type='button'
            onClick={handleForget}
            disabled={isConnecting || isTesting}
            className='text-error me-auto min-h-11 min-w-11 cursor-pointer text-sm focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
          >
            {_('Forget')}
          </button>
        )}
        <button
          type='button'
          onClick={handleTestConnection}
          disabled={isTesting || isConnecting || isForgetting || !canSubmit}
          className='btn btn-ghost eink-bordered min-h-11 rounded-lg px-4 text-sm font-medium'
        >
          {isTesting ? <span className='loading loading-spinner loading-sm' /> : _('Test Connection')}
        </button>
        <button
          type='submit'
          disabled={isConnecting || isTesting || isForgetting || !canSubmit}
          className={clsx(
            'btn btn-contrast eink-bordered',
            'min-h-11 rounded-lg border-0 px-5 text-sm font-medium',
            'focus-visible:ring-base-content/40 focus-visible:outline-hidden focus-visible:ring-2',
            isConnecting && 'opacity-60',
          )}
        >
          {isConnecting ? <span className='loading loading-spinner loading-sm' /> : _('Connect')}
        </button>
      </div>
    </form>
  );
};

export default FTPForm;
