/**
 * Centralized fork identity, branding placeholders, and offline-first feature flags.
 *
 * Update `FORK_BRANDING` once the final app name, domain, and identifiers are chosen.
 * Keeping these values centralized avoids scattering fork-specific edits across
 * upstream files and simplifies future merges from `readest/readest`.
 */

export const FORK_BRANDING = {
  /** Display name shown in UI. */
  appName: 'Redmo',
  /** Upstream Readest version this release is based on. */
  upstreamVersion: '0.12.36',
  /** Subdirectory name under OS app data for local library/fonts/dictionaries. */
  dataSubdir: 'Readest',
  /** OPDS HTTP User-Agent header. */
  opdsUserAgent: 'Redmo/1.0 (OPDS Browser)',
  /**
   * Public GitHub repository (`owner/repo`) used for automatic update checks
   * and downloads via GitHub Releases (Android APK, Windows EXE/MSI, Linux AppImage/DEB).
   * Can also be injected at build time via `NEXT_PUBLIC_FORK_GITHUB_REPO` (set automatically
   * in `.github/workflows/fork-build.yml`). Leave empty to disable auto-updates.
   */
  githubReleaseRepo: 'Elanio-Bros/Redmo',
  /** Fork repository URL. */
  homepageUrl: 'https://github.com/Elanio-Bros/Redmo',
  /** Optional support link. */
  supportUrl: 'https://github.com/Elanio-Bros/Redmo/issues',
} as const;

export const normalizeGitHubRepoSlug = (raw?: string | null): string =>
  (raw ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

/**
 * Resolves the configured `owner/repo` slug for GitHub Releases auto-updates.
 * Priority: user setting (`settings.githubUpdateRepo`) > build-time env
 * `NEXT_PUBLIC_FORK_GITHUB_REPO` (set by CI) > `FORK_BRANDING.githubReleaseRepo`.
 */
export const getForkGitHubReleaseRepo = (userConfiguredRepo?: string | null): string => {
  if (typeof userConfiguredRepo === 'string') {
    return normalizeGitHubRepoSlug(userConfiguredRepo);
  }
  const fromEnv = normalizeGitHubRepoSlug(process.env['NEXT_PUBLIC_FORK_GITHUB_REPO']);
  if (fromEnv) return fromEnv;
  return normalizeGitHubRepoSlug(FORK_BRANDING.githubReleaseRepo);
};

export const FORK_FLAGS = {
  /**
   * Offline-first mode: all local & self-hosted features are permanently unlocked
   * with no account, subscription, or paywall checks.
   */
  offlineFirst: true,
  /**
   * Telemetry (PostHog / Sentry) is permanently disabled in this fork.
   */
  disableTelemetry: true,
  /**
   * Official upstream Readest auto-updater (`download.readest.com`) is disabled
   * so custom fork builds are never overwritten by official upstream binaries.
   */
  disableOfficialUpdater: true,
  /**
   * Option A: Readest Cloud sync is kept strictly as an opt-in Self-Hosted Server
   * configured manually by the user — never pointing at official `readest.com`.
   */
  allowOptionalSelfHostedServer: true,
} as const;
