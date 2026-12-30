import React, { useState } from 'react';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useAuth } from '@/context/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import {
  getSelfHostedServerConfig,
  isSelfHostedServerConfigured,
  setSelfHostedServerConfig,
} from '@/utils/supabase';
import { navigateToLogin, navigateToProfile } from '@/utils/nav';
import SubPageHeader from '../SubPageHeader';
import {
  BoxedList,
  NavigationRow,
  SettingsInput,
  SettingsRow,
  SettingsSwitchRow,
  Tips,
} from '../primitives';

interface SelfHostedServerFormProps {
  onBack: () => void;
}

const SelfHostedServerForm: React.FC<SelfHostedServerFormProps> = ({ onBack }) => {
  const _ = useTranslation();
  const router = useAppRouter();
  const { user } = useAuth();

  const existing = getSelfHostedServerConfig();
  const [enabled, setEnabled] = useState<boolean>(existing?.enabled ?? false);
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(existing?.apiBaseUrl ?? '');
  const [supabaseUrl, setSupabaseUrl] = useState<string>(existing?.supabaseUrl ?? '');
  const [supabaseAnonKey, setSupabaseAnonKey] = useState<string>(existing?.supabaseAnonKey ?? '');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const configured = isSelfHostedServerConfigured();

  const handleToggle = (next: boolean) => {
    setEnabled(next);
    setError(null);
    setSavedNotice(null);
    if (!next) {
      setSelfHostedServerConfig(null);
      setSavedNotice(_('Self-hosted server disabled. Reload the app to apply.'));
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);

    if (!enabled) {
      setSelfHostedServerConfig(null);
      setSavedNotice(_('Self-hosted server disabled.'));
      return;
    }

    const trimmedApi = apiBaseUrl.trim().replace(/\/+$/, '');
    const trimmedSupabase = supabaseUrl.trim().replace(/\/+$/, '');
    const trimmedKey = supabaseAnonKey.trim();

    if (!trimmedSupabase || !trimmedKey) {
      setError(_('Supabase URL and Anon Key are required to enable a self-hosted server.'));
      return;
    }

    try {
      new URL(trimmedSupabase);
      if (trimmedApi) new URL(trimmedApi);
    } catch {
      setError(_('Please enter valid http(s) URLs.'));
      return;
    }

    setSelfHostedServerConfig({
      enabled: true,
      apiBaseUrl: trimmedApi,
      supabaseUrl: trimmedSupabase,
      supabaseAnonKey: trimmedKey,
    });
    setSavedNotice(_('Saved. Reload the app to connect to your self-hosted server.'));
  };

  const handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  return (
    <div className='my-4 w-full space-y-6'>
      <SubPageHeader
        parentLabel={_('Integrations')}
        currentLabel={_('Self-Hosted Server')}
        description={_(
          'Optionally connect to your own self-hosted Readest server for account sync, Send to Readest, Share Links, and MCP.',
        )}
        onBack={onBack}
      />

      <form onSubmit={handleSave} className='space-y-6'>
        <BoxedList>
          <SettingsSwitchRow
            label={_('Enable Self-Hosted Server')}
            description={_('Off by default. No cloud server is contacted when disabled.')}
            checked={enabled}
            onChange={() => handleToggle(!enabled)}
          />
        </BoxedList>

        {enabled && (
          <BoxedList title={_('Server Configuration')}>
            <SettingsRow label={_('API Base URL')}>
              <SettingsInput
                dir='ltr'
                placeholder='https://readest.example.com'
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
              />
            </SettingsRow>
            <SettingsRow label={_('Supabase URL')}>
              <SettingsInput
                dir='ltr'
                placeholder='https://supabase.example.com'
                value={supabaseUrl}
                onChange={(e) => setSupabaseUrl(e.target.value)}
                required
              />
            </SettingsRow>
            <SettingsRow label={_('Supabase Anon Key')}>
              <SettingsInput
                dir='ltr'
                type='password'
                placeholder='eyJ...'
                value={supabaseAnonKey}
                onChange={(e) => setSupabaseAnonKey(e.target.value)}
                required
              />
            </SettingsRow>

            <div className='space-y-3 px-4 py-3'>
              {error && (
                <p role='alert' className='text-error text-sm'>
                  {error}
                </p>
              )}
              {savedNotice && (
                <p role='status' className='text-success text-sm'>
                  {savedNotice}
                </p>
              )}

              <div className='flex flex-wrap items-center gap-2'>
                <button
                  type='submit'
                  className='btn btn-contrast eink-bordered min-h-11 rounded-lg px-5 text-sm font-medium'
                >
                  {_('Save')}
                </button>
                {savedNotice && (
                  <button
                    type='button'
                    onClick={handleReload}
                    className='btn btn-ghost eink-bordered min-h-11 rounded-lg px-4 text-sm font-medium'
                  >
                    {_('Reload App')}
                  </button>
                )}
              </div>
            </div>
          </BoxedList>
        )}
      </form>

      {configured && (
        <BoxedList title={_('Account')}>
          {user ? (
            <NavigationRow
              title={_('Account and Storage')}
              status={user.email ?? _('Signed in')}
              onClick={() => navigateToProfile(router)}
            />
          ) : (
            <NavigationRow
              title={_('Sign In')}
              status={_('Sign in to your self-hosted server')}
              onClick={() => navigateToLogin(router)}
            />
          )}
        </BoxedList>
      )}

      <Tips>
        <li>
          {_(
            'This fork works 100% offline by default. You do not need an account to use WebDAV, S3, OPDS, Audiobookshelf, Local Dictionaries, or any local feature.',
          )}
        </li>
        <li>
          {_(
            'Only configure this if you run your own self-hosted Readest/Supabase stack. Official readest.com servers are never contacted.',
          )}
        </li>
      </Tips>
    </div>
  );
};

export default SelfHostedServerForm;
