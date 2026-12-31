import { describe, it, expect, vi } from 'vitest';
import {
  checkGitHubReleaseUpdate,
  isReleaseVersionNewer,
  normalizeReleaseVersion,
  parseGitHubReleaseNotes,
  selectGitHubReleaseAsset,
  type GitHubReleaseAsset,
} from '@/services/updater/githubReleaseUpdater';

const SAMPLE_ASSETS: GitHubReleaseAsset[] = [
  {
    name: 'ReadestFork_1.2.0_arm64.apk',
    browser_download_url: 'https://github.com/user/repo/releases/download/v1.2.0/ReadestFork_1.2.0_arm64.apk',
    size: 42_000_000,
  },
  {
    name: 'ReadestFork_1.2.0_x64-setup.exe',
    browser_download_url: 'https://github.com/user/repo/releases/download/v1.2.0/ReadestFork_1.2.0_x64-setup.exe',
    size: 28_000_000,
  },
  {
    name: 'ReadestFork_1.2.0_amd64.AppImage',
    browser_download_url: 'https://github.com/user/repo/releases/download/v1.2.0/ReadestFork_1.2.0_amd64.AppImage',
    size: 65_000_000,
  },
  {
    name: 'ReadestFork_1.2.0_amd64.deb',
    browser_download_url: 'https://github.com/user/repo/releases/download/v1.2.0/ReadestFork_1.2.0_amd64.deb',
    size: 31_000_000,
  },
];

describe('githubReleaseUpdater', () => {
  it('normalizes tag versions and compares semver correctly', () => {
    expect(normalizeReleaseVersion('v1.2.0')).toBe('1.2.0');
    expect(isReleaseVersionNewer('v1.2.0', '1.1.9')).toBe(true);
    expect(isReleaseVersionNewer('v1.2.0', '1.2.0')).toBe(false);
    expect(isReleaseVersionNewer('v1.1.0', '1.2.0')).toBe(false);
  });

  it('picks matching assets for Android, Windows, and Linux', () => {
    const android = selectGitHubReleaseAsset(SAMPLE_ASSETS, 'android', 'aarch64');
    expect(android?.kind).toBe('apk');
    expect(android?.asset.name).toBe('ReadestFork_1.2.0_arm64.apk');

    const windows = selectGitHubReleaseAsset(SAMPLE_ASSETS, 'windows', 'x86_64');
    expect(windows?.kind).toBe('exe');
    expect(windows?.asset.name).toBe('ReadestFork_1.2.0_x64-setup.exe');

    const linuxAppImage = selectGitHubReleaseAsset(SAMPLE_ASSETS, 'linux', 'x86_64', {
      isAppImage: true,
    });
    expect(linuxAppImage?.kind).toBe('appimage');

    const linuxDeb = selectGitHubReleaseAsset(SAMPLE_ASSETS, 'linux', 'x86_64', {
      isAppImage: false,
    });
    expect(linuxDeb?.kind).toBe('deb');
  });

  it('parses markdown release notes into clean bullet points', () => {
    const notes = parseGitHubReleaseNotes(
      "## What's Changed\n- Fix sync pill\n* Add GitHub updater\n\n**Full Changelog**: https://example.com",
    );
    expect(notes).toEqual(['Fix sync pill', 'Add GitHub updater']);
  });

  it('resolves an update from GitHub latest release API', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.2.0',
        published_at: '2026-12-31T12:00:00Z',
        body: '- New settings UI\n- Background sync',
        html_url: 'https://github.com/user/repo/releases/tag/v1.2.0',
        assets: SAMPLE_ASSETS,
      }),
    });

    const resolved = await checkGitHubReleaseUpdate({
      currentVersion: '1.1.0',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(resolved).not.toBeNull();
    expect(resolved?.version).toBe('1.2.0');
    expect(resolved?.kind).toBe('apk');
    expect(resolved?.downloadUrl).toContain('ReadestFork_1.2.0_arm64.apk');
  });

  it('returns null when current version is already up to date', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.2.0',
        assets: SAMPLE_ASSETS,
      }),
    });

    const resolved = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      os: 'windows',
      arch: 'x86_64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(resolved).toBeNull();
  });
});
