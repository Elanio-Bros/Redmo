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

  it('detects a republished build with the same tag when commit SHA differs', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.2.0',
        target_commitish: 'abcdef1234567890abcdef1234567890abcdef12',
        published_at: '2026-12-31T12:00:00Z',
        assets: SAMPLE_ASSETS,
      }),
    });

    const updated = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      currentBuildSha: '1111111111111111111111111111111111111111',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(updated?.version).toBe('1.2.0');
    expect(updated?.isRepublishedBuild).toBe(true);

    const same = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      currentBuildSha: 'abcdef1234567890abcdef1234567890abcdef12',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(same).toBeNull();
  });

  it('resolves the real tag commit SHA when target_commitish is a branch name and never falls back to updated_at', async () => {
    const assetsWithLaterDate: GitHubReleaseAsset[] = SAMPLE_ASSETS.map((a) => ({
      ...a,
      updated_at: '2026-12-31T13:00:00Z',
    }));
    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/commits/')) {
        return {
          ok: true,
          status: 200,
          text: async () => 'abcdef1234567890abcdef1234567890abcdef12\n',
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v1.2.0',
          target_commitish: 'main',
          assets: assetsWithLaterDate,
        }),
      };
    });

    // Same commit SHA (even though CI uploaded the asset 60 min after build start) -> NO false update!
    const sameBuild = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      currentBuildSha: 'abcdef1234567890abcdef1234567890abcdef12',
      currentBuildTime: '2026-12-31T12:00:00Z',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(sameBuild).toBeNull();

    // Different commit SHA -> detects republished build!
    const newerBuild = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      currentBuildSha: '1111111111111111111111111111111111111111',
      currentBuildTime: '2026-12-31T12:00:00Z',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(newerBuild?.isRepublishedBuild).toBe(true);
  });

  it('detects a republished build with the same tag when asset updated_at is newer past grace window (no SHA)', async () => {
    const assetsWithDate: GitHubReleaseAsset[] = SAMPLE_ASSETS.map((a) => ({
      ...a,
      updated_at: '2026-12-31T15:00:00Z',
    }));
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.2.0',
        assets: assetsWithDate,
      }),
    });

    const updated = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      currentBuildTime: '2026-12-31T12:00:00Z',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(updated?.isRepublishedBuild).toBe(true);

    const withinGrace = await checkGitHubReleaseUpdate({
      currentVersion: '1.2.0',
      currentBuildTime: '2026-12-31T14:30:00Z',
      os: 'android',
      arch: 'aarch64',
      repo: 'user/repo',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(withinGrace).toBeNull();
  });
});
