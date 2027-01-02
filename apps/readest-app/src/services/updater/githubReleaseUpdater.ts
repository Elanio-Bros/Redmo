import semver from 'semver';
import { FORK_BRANDING, getForkGitHubReleaseRepo } from '@/fork/branding';
import { isUpdateNewer } from '@/utils/version';

export interface GitHubReleaseAsset {
  id?: number;
  name: string;
  browser_download_url: string;
  size?: number;
  content_type?: string;
  updated_at?: string;
  digest?: string;
}

export interface GitHubReleasePayload {
  tag_name: string;
  target_commitish?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

export type SupportedUpdateOS = 'android' | 'windows' | 'linux' | 'macos';

export interface ResolvedGitHubReleaseUpdate {
  repo: string;
  version: string;
  pubDate: string;
  notes: string;
  releaseUrl: string;
  assetName: string;
  downloadUrl: string;
  size?: number;
  kind: 'apk' | 'exe' | 'msi' | 'appimage' | 'deb';
  assetId?: number;
  assetUpdatedAt?: string;
  assetDigest?: string;
  /** True when the tag version matches the installed version, but the build SHA or asset timestamp is newer. */
  isRepublishedBuild?: boolean;
}

export const normalizeReleaseVersion = (tagName: string): string => {
  const cleaned = tagName.trim().replace(/^v/i, '');
  const coerced = semver.valid(cleaned) ?? semver.coerce(cleaned)?.version;
  return coerced ?? cleaned;
};

export const isReleaseVersionNewer = (latestVersion: string, currentVersion: string): boolean => {
  const latest = normalizeReleaseVersion(latestVersion);
  const current = normalizeReleaseVersion(currentVersion);
  if (semver.valid(latest) && semver.valid(current)) {
    return semver.gt(latest, current);
  }
  return isUpdateNewer(latest, current);
};

const matchesArch = (lowerName: string, arch: string): 'exact' | 'universal' | 'other' => {
  const isArm64 = arch === 'aarch64' || arch === 'arm64';
  const isArm32 = arch === 'arm' || arch === 'armv7';
  const isX64 = arch === 'x86_64' || arch === 'amd64' || arch === 'x64';

  const hasArm64 = /arm64|aarch64/.test(lowerName);
  const hasArm32 = /armv7|armeabi-v7a|armhf/.test(lowerName);
  const hasX64 = /x86_64|amd64|x64/.test(lowerName);

  if (isArm64 && hasArm64) return 'exact';
  if (isArm32 && hasArm32) return 'exact';
  if (isX64 && hasX64) return 'exact';
  if (/universal/.test(lowerName) || (!hasArm64 && !hasArm32 && !hasX64)) return 'universal';
  return 'other';
};

export const selectGitHubReleaseAsset = (
  assets: GitHubReleaseAsset[],
  os: string,
  arch: string,
  options?: { isAppImage?: boolean; isPortable?: boolean },
): { asset: GitHubReleaseAsset; kind: ResolvedGitHubReleaseUpdate['kind'] } | null => {
  if (!Array.isArray(assets) || assets.length === 0) return null;

  const scoreAndPick = (
    candidates: Array<{ asset: GitHubReleaseAsset; kind: ResolvedGitHubReleaseUpdate['kind']; bonus?: number }>,
  ) => {
    if (candidates.length === 0) return null;
    const ranked = candidates
      .map((entry) => {
        const lower = entry.asset.name.toLowerCase();
        const archScore = matchesArch(lower, arch);
        if (archScore === 'other') return null;
        const score = (archScore === 'exact' ? 100 : 50) + (entry.bonus ?? 0);
        return { ...entry, score };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.score - a.score);
    return ranked[0] ? { asset: ranked[0].asset, kind: ranked[0].kind } : null;
  };

  if (os === 'android') {
    const apks = assets
      .filter((a) => a.name.toLowerCase().endsWith('.apk'))
      .map((asset) => ({ asset, kind: 'apk' as const }));
    return scoreAndPick(apks);
  }

  if (os === 'windows') {
    const candidates: Array<{
      asset: GitHubReleaseAsset;
      kind: 'exe' | 'msi';
      bonus?: number;
    }> = [];
    for (const asset of assets) {
      const lower = asset.name.toLowerCase();
      if (lower.endsWith('.sig') || lower.endsWith('.zip')) continue;
      if (lower.endsWith('.exe')) {
        const isPortableAsset = lower.includes('portable');
        const bonus = options?.isPortable
          ? isPortableAsset
            ? 30
            : 5
          : isPortableAsset
            ? 5
            : 25;
        candidates.push({ asset, kind: 'exe', bonus });
      } else if (lower.endsWith('.msi')) {
        candidates.push({ asset, kind: 'msi', bonus: options?.isPortable ? 0 : 15 });
      }
    }
    return scoreAndPick(candidates);
  }

  if (os === 'linux') {
    const candidates: Array<{
      asset: GitHubReleaseAsset;
      kind: 'appimage' | 'deb';
      bonus?: number;
    }> = [];
    for (const asset of assets) {
      const lower = asset.name.toLowerCase();
      if (lower.endsWith('.sig') || lower.endsWith('.tar.gz')) continue;
      if (lower.endsWith('.appimage')) {
        candidates.push({
          asset,
          kind: 'appimage',
          bonus: options?.isAppImage ? 35 : 20,
        });
      } else if (lower.endsWith('.deb')) {
        candidates.push({
          asset,
          kind: 'deb',
          bonus: options?.isAppImage ? 5 : 30,
        });
      }
    }
    return scoreAndPick(candidates);
  }

  return null;
};

export const parseGitHubReleaseNotes = (body?: string): string[] => {
  if (!body) return [];
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('**Full Changelog**'))
    .map((line) => line.replace(/^[-*•]\s+/, '').replace(/^\d+\.\s+/, '').trim())
    .filter((line) => line.length > 0);
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

// Buffer so the normal CI build+upload duration does not flag a freshly built
// binary when only timestamp metadata is available (no build SHA embedded).
const REPUBLISHED_ASSET_GRACE_MS = 2 * 60 * 60 * 1000;
const HEX_SHA_RE = /^[0-9a-f]{7,40}$/i;

export const shasMatch = (a?: string, b?: string): boolean => {
  const sa = a?.trim().toLowerCase();
  const sb = b?.trim().toLowerCase();
  if (!sa || !sb || !HEX_SHA_RE.test(sa) || !HEX_SHA_RE.test(sb)) return false;
  return sa.startsWith(sb) || sb.startsWith(sa);
};

export const isSameVersionRepublishedBuild = (
  release: Pick<GitHubReleasePayload, 'target_commitish'>,
  asset: Pick<GitHubReleaseAsset, 'updated_at'>,
  params: { currentBuildSha?: string; currentBuildTime?: string; resolvedTagSha?: string },
): boolean => {
  const localSha = params.currentBuildSha?.trim().toLowerCase();
  if (localSha && HEX_SHA_RE.test(localSha)) {
    const remoteSha =
      (params.resolvedTagSha && HEX_SHA_RE.test(params.resolvedTagSha.trim())
        ? params.resolvedTagSha
        : undefined) ??
      (release.target_commitish && HEX_SHA_RE.test(release.target_commitish.trim())
        ? release.target_commitish
        : undefined);
    // When we know our own build SHA, only trigger on a confirmed SHA mismatch.
    // Never fall back to asset.updated_at because CI builds take >10 minutes
    // and would otherwise flag the freshly built binary as an update to itself.
    if (!remoteSha) return false;
    return !shasMatch(localSha, remoteSha);
  }

  const localTime = params.currentBuildTime ? Date.parse(params.currentBuildTime) : NaN;
  const assetTime = asset.updated_at ? Date.parse(asset.updated_at) : NaN;
  if (Number.isFinite(localTime) && Number.isFinite(assetTime)) {
    return assetTime - localTime > REPUBLISHED_ASSET_GRACE_MS;
  }

  return false;
};

const fetchTagCommitSha = async (
  fetchFn: FetchLike,
  repo: string,
  tagName: string,
): Promise<string | undefined> => {
  try {
    const url = `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(tagName)}`;
    const res = await fetchFn(url, {
      headers: {
        Accept: 'application/vnd.github.sha',
        'User-Agent': FORK_BRANDING.opdsUserAgent,
      },
    });
    if (!res.ok) return undefined;
    const text = (await res.text()).trim();
    if (HEX_SHA_RE.test(text)) return text;
    const parsed = JSON.parse(text) as { sha?: string };
    return parsed?.sha && HEX_SHA_RE.test(parsed.sha.trim()) ? parsed.sha.trim() : undefined;
  } catch {
    return undefined;
  }
};

export const checkGitHubReleaseUpdate = async (params: {
  currentVersion: string;
  currentBuildSha?: string;
  currentBuildTime?: string;
  os: string;
  arch: string;
  isAppImage?: boolean;
  isPortable?: boolean;
  repo?: string;
  throwOnNotFound?: boolean;
  fetchFn?: FetchLike;
}): Promise<ResolvedGitHubReleaseUpdate | null> => {
  const repo = (params.repo ?? getForkGitHubReleaseRepo()).trim();
  if (!repo || !repo.includes('/')) return null;

  const fetchFn = params.fetchFn ?? window.fetch.bind(window);
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const res = await fetchFn(apiUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': FORK_BRANDING.opdsUserAgent,
    },
  });

  if (res.status === 404) {
    if (params.throwOnNotFound) {
      throw new Error('GITHUB_RELEASE_NOT_FOUND');
    }
    return null;
  }
  if (!res.ok) {
    throw new Error(`GitHub release check failed (${res.status})`);
  }

  const release = (await res.json()) as GitHubReleasePayload;
  if (!release || release.draft || !release.tag_name) return null;

  const latestVersion = normalizeReleaseVersion(release.tag_name);
  const currentVersion = normalizeReleaseVersion(params.currentVersion);
  const isNewerVersion = isReleaseVersionNewer(latestVersion, currentVersion);
  const isSameVersion = latestVersion === currentVersion;

  if (!isNewerVersion && !isSameVersion) {
    return null;
  }

  const picked = selectGitHubReleaseAsset(release.assets ?? [], params.os, params.arch, {
    isAppImage: params.isAppImage,
    isPortable: params.isPortable,
  });
  if (!picked) return null;

  let isRepublishedBuild = false;
  if (!isNewerVersion) {
    let resolvedTagSha: string | undefined;
    const localSha = params.currentBuildSha?.trim();
    const hasInlineSha =
      !!release.target_commitish && HEX_SHA_RE.test(release.target_commitish.trim());
    if (localSha && HEX_SHA_RE.test(localSha) && !hasInlineSha) {
      resolvedTagSha = await fetchTagCommitSha(fetchFn, repo, release.tag_name);
    }
    isRepublishedBuild = isSameVersionRepublishedBuild(release, picked.asset, {
      ...params,
      resolvedTagSha,
    });
    if (!isRepublishedBuild) return null;
  }

  return {
    repo,
    version: latestVersion,
    pubDate: picked.asset.updated_at || release.published_at || new Date().toISOString(),
    notes: release.body || '',
    releaseUrl: release.html_url || `https://github.com/${repo}/releases/latest`,
    assetName: picked.asset.name,
    downloadUrl: picked.asset.browser_download_url,
    size: picked.asset.size,
    kind: picked.kind,
    assetId: picked.asset.id,
    assetUpdatedAt: picked.asset.updated_at,
    assetDigest: picked.asset.digest,
    ...(isRepublishedBuild ? { isRepublishedBuild: true } : {}),
  };
};
