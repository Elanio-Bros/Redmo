// @vitest-environment node
import { describe, test, expect, beforeEach, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';

vi.mock('@/utils/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/access')>();
  return {
    ...actual,
    isCloudSyncAllowed: vi.fn(actual.isCloudSyncAllowed),
  };
});

vi.mock('@/utils/supabase', () => ({
  isSelfHostedServerConfigured: vi.fn(() => false),
}));

import {
  applySyncBooksAutoEnable,
  cloudProviderDisplayName,
  cloudProvidersDisplayName,
  getActiveFileSyncBackends,
  getCloudSyncProviders,
  getEnabledFileSyncBackends,
  isReadestCloudEnabled,
  isReadestCloudStorageActive,
  resolveCloudSyncGate,
  setCachedCustomizationPurchased,
  setCachedUserPlan,
  settingsKeyForBackend,
} from '@/services/sync/cloudSyncProvider';
import { isCloudSyncAllowed } from '@/utils/access';
import { isSelfHostedServerConfigured } from '@/utils/supabase';

const makeSettings = (overrides: Partial<SystemSettings> = {}): SystemSettings =>
  ({
    localFolder: { enabled: false },
    webdav: { enabled: false },
    s3: { enabled: false },
    ftp: { enabled: false },
    ...overrides,
  }) as SystemSettings;

const s = (partial: Partial<SystemSettings>): SystemSettings => partial as SystemSettings;

beforeEach(() => {
  vi.mocked(isCloudSyncAllowed).mockReturnValue(true);
  vi.mocked(isSelfHostedServerConfigured).mockReturnValue(false);
  setCachedUserPlan('free');
  setCachedCustomizationPurchased(false);
});

describe('resolveCloudSyncGate', () => {
  test('readest is disabled by default when no self-hosted server is configured', () => {
    expect(resolveCloudSyncGate(makeSettings(), 'free')).toEqual({
      readest: false,
      backends: [],
      paused: false,
    });
  });

  test('self-hosted readest is never paused, even when cloud sync is disallowed', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    vi.mocked(isCloudSyncAllowed).mockReturnValue(false);
    expect(resolveCloudSyncGate(makeSettings(), 'free')).toEqual({
      readest: true,
      backends: [],
      paused: false,
    });
  });

  test('third-party provider stays enabled but paused when disallowed (no silent readest fallback)', () => {
    vi.mocked(isCloudSyncAllowed).mockReturnValue(false);
    const settings = makeSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    expect(resolveCloudSyncGate(settings, 'free')).toEqual({
      readest: false,
      backends: ['webdav'],
      paused: true,
    });
  });

  test('file sync backends (local, webdav, s3, ftp) are active when allowed', () => {
    const settings = makeSettings({
      localFolder: { enabled: true },
      ftp: { enabled: true },
    } as Partial<SystemSettings>);
    expect(resolveCloudSyncGate(settings, 'free')).toEqual({
      readest: false,
      backends: ['local', 'ftp'],
      paused: false,
    });
  });

  test('falls back to the cached user plan when no plan argument is given', () => {
    vi.mocked(isCloudSyncAllowed).mockImplementation((plan) => plan !== 'free');
    const settings = makeSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);

    setCachedUserPlan('free');
    expect(resolveCloudSyncGate(settings).paused).toBe(true);

    setCachedUserPlan('pro');
    expect(resolveCloudSyncGate(settings).paused).toBe(false);
  });

  test('undefined cached plan is treated as free', () => {
    vi.mocked(isCloudSyncAllowed).mockImplementation((plan) => plan !== 'free');
    const settings = makeSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    setCachedUserPlan(undefined);
    expect(resolveCloudSyncGate(settings).paused).toBe(true);
  });
});

describe('applySyncBooksAutoEnable (upgrade migration for already-enabled providers)', () => {
  test('flips syncBooks on for an enabled webdav provider, mutating the given settings', () => {
    const settings = makeSettings({
      webdav: { enabled: true, syncBooks: false },
    } as Partial<SystemSettings>);
    expect(applySyncBooksAutoEnable(settings)).toBe(true);
    expect(settings.webdav?.syncBooks).toBe(true);
  });

  test('flips syncBooks on for an enabled localFolder or ftp provider', () => {
    const settings = makeSettings({
      localFolder: { enabled: true, syncBooks: false },
      ftp: { enabled: true, syncBooks: false },
    } as Partial<SystemSettings>);
    expect(applySyncBooksAutoEnable(settings)).toBe(true);
    expect(settings.localFolder?.syncBooks).toBe(true);
    expect(settings.ftp?.syncBooks).toBe(true);
  });

  test('no-op when no file backend is enabled', () => {
    const settings = makeSettings();
    expect(applySyncBooksAutoEnable(settings)).toBe(false);
    expect(settings.webdav?.syncBooks).toBeUndefined();
  });

  test('no-op when syncBooks is already on', () => {
    const settings = makeSettings({
      webdav: { enabled: true, syncBooks: true },
    } as Partial<SystemSettings>);
    expect(applySyncBooksAutoEnable(settings)).toBe(false);
  });

  test('flips syncBooks on for every enabled provider when multiple are enabled', () => {
    const settings = makeSettings({
      webdav: { enabled: true, syncBooks: false },
      s3: { enabled: true, syncBooks: false },
    } as Partial<SystemSettings>);
    expect(applySyncBooksAutoEnable(settings)).toBe(true);
    expect(settings.webdav?.syncBooks).toBe(true);
    expect(settings.s3?.syncBooks).toBe(true);
  });
});

describe('isReadestCloudStorageActive', () => {
  test('false by default when no self-hosted server is configured', () => {
    expect(isReadestCloudStorageActive(makeSettings())).toBe(false);
  });

  test('true when self-hosted server is configured and readest is the derived provider', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    expect(isReadestCloudStorageActive(makeSettings())).toBe(true);
  });

  test('false when a third-party provider is selected and readestCloud flag is absent', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    const settings = makeSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);
    expect(isReadestCloudStorageActive(settings)).toBe(false);
  });

  test('false while paused: uploads must not silently resume to Readest Cloud', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    vi.mocked(isCloudSyncAllowed).mockReturnValue(false);
    const settings = makeSettings({ s3: { enabled: true } } as Partial<SystemSettings>);
    expect(isReadestCloudStorageActive(settings, 'free')).toBe(false);
  });
});

describe('settingsKeyForBackend', () => {
  test('maps each kept backend kind to its settings slice', () => {
    expect(settingsKeyForBackend('local')).toBe('localFolder');
    expect(settingsKeyForBackend('webdav')).toBe('webdav');
    expect(settingsKeyForBackend('s3')).toBe('s3');
    expect(settingsKeyForBackend('ftp')).toBe('ftp');
  });
});

describe('cloudProviderDisplayName', () => {
  test('names every kept provider kind', () => {
    expect(cloudProviderDisplayName('local')).toBe('Local Folder');
    expect(cloudProviderDisplayName('webdav')).toBe('WebDAV');
    expect(cloudProviderDisplayName('s3')).toBe('S3');
    expect(cloudProviderDisplayName('ftp')).toBe('FTP / FTPS');
    expect(cloudProviderDisplayName('readest')).toBe('Readest Cloud');
  });
});

describe('getEnabledFileSyncBackends', () => {
  test('lists only switched-on backends in stable local/webdav/s3/ftp order', () => {
    expect(getEnabledFileSyncBackends(s({}))).toEqual([]);
    expect(getEnabledFileSyncBackends(s({ webdav: { enabled: true } } as never))).toEqual([
      'webdav',
    ]);
    expect(
      getEnabledFileSyncBackends(
        s({
          ftp: { enabled: true },
          s3: { enabled: true },
          webdav: { enabled: true },
          localFolder: { enabled: true },
        } as never),
      ),
    ).toEqual(['local', 'webdav', 's3', 'ftp']);
    expect(
      getEnabledFileSyncBackends(
        s({ webdav: { enabled: false }, s3: { enabled: true } } as never),
      ),
    ).toEqual(['s3']);
  });
});

describe('isReadestCloudEnabled (opt-in self-hosted server)', () => {
  test('always false when self-hosted server is not configured, even if readestCloud.enabled is true', () => {
    expect(isReadestCloudEnabled(s({}))).toBe(false);
    expect(isReadestCloudEnabled(s({ readestCloud: { enabled: true } }))).toBe(false);
  });

  test('absent field with no third-party enabled means self-hosted Readest Cloud is on', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    expect(isReadestCloudEnabled(s({}))).toBe(true);
  });

  test('absent field with a third-party enabled means Readest Cloud is off (legacy exclusive)', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    expect(isReadestCloudEnabled(s({ s3: { enabled: true } as never }))).toBe(false);
  });

  test('explicit true wins over an enabled third-party provider when self-hosted is configured', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    const settings = s({
      s3: { enabled: true } as never,
      readestCloud: { enabled: true },
    });
    expect(isReadestCloudEnabled(settings)).toBe(true);
  });

  test('explicit false wins when nothing else is enabled', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    expect(isReadestCloudEnabled(s({ readestCloud: { enabled: false } }))).toBe(false);
  });
});

describe('getCloudSyncProviders', () => {
  test('returns empty list by default in offline-first mode', () => {
    expect(getCloudSyncProviders(s({}))).toEqual([]);
  });

  test('returns readest alone when self-hosted server is configured with no other backend', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    expect(getCloudSyncProviders(s({}))).toEqual(['readest']);
  });

  test('returns readest plus every enabled backend in fixed order', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    const settings = s({
      readestCloud: { enabled: true },
      ftp: { enabled: true } as never,
      webdav: { enabled: true } as never,
      localFolder: { enabled: true } as never,
    });
    expect(getCloudSyncProviders(settings)).toEqual(['readest', 'local', 'webdav', 'ftp']);
  });

  test('returns an empty list when everything is off', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    expect(getCloudSyncProviders(s({ readestCloud: { enabled: false } }))).toEqual([]);
  });
});

describe('resolveCloudSyncGate (self-hosted readest + backends together)', () => {
  test('reports readest and backends together when self-hosted is configured', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    const settings = s({
      readestCloud: { enabled: true },
      s3: { enabled: true } as never,
    });
    const gate = resolveCloudSyncGate(settings, 'pro');
    expect(gate).toEqual({ readest: true, backends: ['s3'], paused: false });
  });

  test('pauses every backend at once when cloud sync is disallowed', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    vi.mocked(isCloudSyncAllowed).mockReturnValue(false);
    const settings = s({
      readestCloud: { enabled: true },
      s3: { enabled: true } as never,
      webdav: { enabled: true } as never,
    });
    const gate = resolveCloudSyncGate(settings, 'free');
    expect(gate.readest).toBe(true);
    expect(gate.backends).toEqual(['webdav', 's3']);
    expect(gate.paused).toBe(true);
    expect(getActiveFileSyncBackends(settings, 'free')).toEqual([]);
  });
});

describe('isReadestCloudStorageActive (follows the flag, not exclusivity)', () => {
  test('follows the Readest Cloud flag when self-hosted server is configured', () => {
    vi.mocked(isSelfHostedServerConfigured).mockReturnValue(true);
    const both = s({ readestCloud: { enabled: true }, webdav: { enabled: true } as never });
    expect(isReadestCloudStorageActive(both)).toBe(true);
    const off = s({ readestCloud: { enabled: false }, webdav: { enabled: true } as never });
    expect(isReadestCloudStorageActive(off)).toBe(false);
  });
});

describe('cloudProvidersDisplayName', () => {
  test('joins provider names for the "synced via" copy', () => {
    expect(cloudProvidersDisplayName(['local', 'webdav', 's3', 'ftp'])).toBe(
      'Local Folder, WebDAV, S3, FTP / FTPS',
    );
    expect(cloudProvidersDisplayName(['readest', 's3'])).toBe('Readest Cloud, S3');
  });
});

describe('resolveCloudSyncGate — cached customization entitlement', () => {
  const webdavOn = () => makeSettings({ webdav: { enabled: true } } as Partial<SystemSettings>);

  test('passes the cached unlock through to the gate', () => {
    setCachedCustomizationPurchased(true);
    resolveCloudSyncGate(webdavOn(), 'free');
    expect(isCloudSyncAllowed).toHaveBeenCalledWith('free', true);
  });

  test('passes false once the cache is cleared on sign-out', () => {
    setCachedCustomizationPurchased(true);
    setCachedCustomizationPurchased(false);
    resolveCloudSyncGate(webdavOn(), 'free');
    expect(isCloudSyncAllowed).toHaveBeenCalledWith('free', false);
  });
});
