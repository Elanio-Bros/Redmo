import { createClient } from '@supabase/supabase-js';
import { getRuntimeConfig } from '@/services/runtimeConfig';
import { withAuthRequestTimeout } from './authRequestTimeout';

/**
 * Option A (Fork): Readest Cloud is kept strictly as an opt-in Self-Hosted Server.
 * Official `readest.com` / `vbsyxfusjjqdxkjqlysc.supabase.co` defaults and the
 * `auth-cf.readest.com` proxy are permanently removed.
 */
export const SELF_HOSTED_SERVER_STORAGE_KEY = 'fork-self-hosted-server';

export interface SelfHostedServerConfig {
  enabled: boolean;
  apiBaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

const OFFLINE_PLACEHOLDER_URL = 'https://self-hosted.invalid';
const OFFLINE_PLACEHOLDER_KEY = 'offline-fork-no-server-configured';

const READEST_OFFICIAL_HOSTS = new Set([
  'readest.supabase.co',
  'vbsyxfusjjqdxkjqlysc.supabase.co',
  'auth.readest.com',
  'auth-cf.readest.com',
]);

const isOfficialReadestHost = (url: string | undefined): boolean => {
  if (!url) return false;
  try {
    return READEST_OFFICIAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
};

export const getSelfHostedServerConfig = (): SelfHostedServerConfig | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SELF_HOSTED_SERVER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SelfHostedServerConfig>;
    if (!parsed.enabled || !parsed.supabaseUrl || !parsed.supabaseAnonKey) return null;
    return {
      enabled: true,
      apiBaseUrl: (parsed.apiBaseUrl ?? '').replace(/\/+$/, ''),
      supabaseUrl: parsed.supabaseUrl.replace(/\/+$/, ''),
      supabaseAnonKey: parsed.supabaseAnonKey,
    };
  } catch {
    return null;
  }
};

export const setSelfHostedServerConfig = (config: SelfHostedServerConfig | null): void => {
  if (typeof window === 'undefined') return;
  if (!config || !config.enabled) {
    localStorage.removeItem(SELF_HOSTED_SERVER_STORAGE_KEY);
    return;
  }
  localStorage.setItem(SELF_HOSTED_SERVER_STORAGE_KEY, JSON.stringify(config));
};

const resolveSupabaseCredentials = (): { url: string; anonKey: string; configured: boolean } => {
  const userServer = getSelfHostedServerConfig();
  const runtimeCfg = getRuntimeConfig();

  const candidateUrl =
    userServer?.supabaseUrl ||
    runtimeCfg?.supabaseUrl ||
    process.env['SUPABASE_URL'] ||
    process.env['NEXT_PUBLIC_SUPABASE_URL'] ||
    '';

  const candidateKey =
    userServer?.supabaseAnonKey ||
    runtimeCfg?.supabaseAnonKey ||
    process.env['SUPABASE_ANON_KEY'] ||
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ||
    '';

  if (!candidateUrl || !candidateKey || isOfficialReadestHost(candidateUrl)) {
    return { url: OFFLINE_PLACEHOLDER_URL, anonKey: OFFLINE_PLACEHOLDER_KEY, configured: false };
  }

  return { url: candidateUrl, anonKey: candidateKey, configured: true };
};

export const isSelfHostedServerConfigured = (): boolean => resolveSupabaseCredentials().configured;

const authFetch = withAuthRequestTimeout((input, init) => fetch(input, init));

const offlineBlockedFetch: typeof fetch = async () => {
  throw new Error('No self-hosted server configured (offline-first fork).');
};

const initialCreds = resolveSupabaseCredentials();

export const supabase = createClient(
  initialCreds.url,
  initialCreds.anonKey,
  initialCreds.configured
    ? { global: { fetch: authFetch } }
    : {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: { fetch: offlineBlockedFetch },
      },
);

export const createSupabaseClient = (accessToken?: string) => {
  const creds = resolveSupabaseCredentials();
  return createClient(creds.url, creds.anonKey, {
    auth: creds.configured
      ? undefined
      : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: creds.configured ? authFetch : offlineBlockedFetch,
      headers: accessToken
        ? {
            Authorization: `Bearer ${accessToken}`,
          }
        : {},
    },
  });
};

export const createSupabaseAdminClient = () => {
  const creds = resolveSupabaseCredentials();
  const supabaseAdminKey = process.env['SUPABASE_ADMIN_KEY'] || '';
  return createClient(creds.url, supabaseAdminKey || OFFLINE_PLACEHOLDER_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: creds.configured ? authFetch : offlineBlockedFetch,
    },
  });
};
