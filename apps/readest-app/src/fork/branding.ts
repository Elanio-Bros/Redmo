/**
 * Centralized fork identity, branding placeholders, and offline-first feature flags.
 *
 * Update `FORK_BRANDING` once the final app name, domain, and identifiers are chosen.
 * Keeping these values centralized avoids scattering fork-specific edits across
 * upstream files and simplifies future merges from `readest/readest`.
 */

export const FORK_BRANDING = {
  /** Display name shown in UI (temporary placeholder until final brand is chosen). */
  appName: 'Readest Fork',
  /** Subdirectory name under OS app data for local library/fonts/dictionaries. */
  dataSubdir: 'Readest',
  /** OPDS HTTP User-Agent header. */
  opdsUserAgent: 'ReadestFork/1.0 (OPDS Browser)',
  /**
   * Public GitHub repository (`owner/repo`) used for automatic update checks
   * and downloads via GitHub Releases (Android APK, Windows EXE/MSI, Linux AppImage/DEB).
   * Can also be injected at build time via `NEXT_PUBLIC_FORK_GITHUB_REPO` (set automatically
   * in `.github/workflows/fork-build.yml`). Leave empty to disable auto-updates.
   */
  githubReleaseRepo: '',
  /** Optional fork homepage / repository URL (empty while repo is private). */
  homepageUrl: '',
  /** Optional support email/link (empty while private). */
  supportUrl: '',
} as const;

/**
 * Resolves the configured `owner/repo` slug for GitHub Releases auto-updates.
 * Build-time env `NEXT_PUBLIC_FORK_GITHUB_REPO` takes precedence when set by CI,
 * falling back to `FORK_BRANDING.githubReleaseRepo`.
 */
export const getForkGitHubReleaseRepo = (): string => {
  const fromEnv = (process.env['NEXT_PUBLIC_FORK_GITHUB_REPO'] ?? '').trim();
  const raw = fromEnv || FORK_BRANDING.githubReleaseRepo.trim();
  return raw.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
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
