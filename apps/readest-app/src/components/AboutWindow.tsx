import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { MdArrowBackIosNew, MdClose } from 'react-icons/md';
import { PiDotsThreeVerticalBold } from 'react-icons/pi';
import { invoke } from '@tauri-apps/api/core';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { saveSysSettings } from '@/helpers/settings';
import { FORK_BRANDING, getForkGitHubReleaseRepo, normalizeGitHubRepoSlug } from '@/fork/branding';
import { checkForAppUpdates, checkAppReleaseNotes } from '@/helpers/updater';
import { CHECK_UPDATE_TIMEOUT_MS, UPDATE_ERROR_DISPLAY_MS } from '@/services/constants';
import { isTauriAppPlatform } from '@/services/environment';
import { getAppIconSrc } from '@/utils/appIcon';
import { parseWebViewInfo } from '@/utils/ua';
import { getAppVersion } from '@/utils/version';
import { writeTextToClipboard } from '@/utils/clipboard';
import { eventDispatcher } from '@/utils/event';
import SupportLinks from './SupportLinks';
import StoreRatingLink from './StoreRatingLink';
import Dialog from './Dialog';
import Link from './Link';

export const setAboutDialogVisible = (visible: boolean) => {
  const dialog = document.getElementById('about_window');
  if (dialog) {
    const event = new CustomEvent('setDialogVisibility', {
      detail: { visible },
    });
    dialog.dispatchEvent(event);
  }
};

type UpdateStatus = 'checking' | 'updating' | 'updated' | 'error';

export const AboutWindow = () => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings } = useSettingsStore();
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateErrorMessage, setUpdateErrorMessage] = useState<string | null>(null);
  const [githubRepoInput, setGithubRepoInput] = useState(() =>
    getForkGitHubReleaseRepo(settings.githubUpdateRepo),
  );
  const [repoSavedFeedback, setRepoSavedFeedback] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showRepoConfig, setShowRepoConfig] = useState(false);
  const [browserInfo, setBrowserInfo] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  // Closing the dialog abandons a running check: only the latest check may
  // change the status.
  const checkIdRef = useRef(0);

  useEffect(() => {
    setBrowserInfo(parseWebViewInfo(appService));

    // The User-Agent is reduced to a stub on Windows WebView2, so ask the
    // Rust side for the runtime's real version and upgrade the label when it
    // answers. The component mounts with the library/reader pages, so this
    // fires on page mount rather than when the dialog opens; the UA-derived
    // label is on screen meanwhile, so nothing blocks on it.
    let cancelled = false;
    if (isTauriAppPlatform()) {
      invoke<{ engine: string; version: string } | null>('get_webview_version')
        .then((info) => {
          if (info && !cancelled) setBrowserInfo(`${info.engine} ${info.version}`);
        })
        .catch((error) => {
          if (!cancelled) {
            console.warn('[AboutWindow] get_webview_version failed:', error);
          }
        });
    }

    const handleCustomEvent = (event: CustomEvent) => {
      setIsOpen(event.detail.visible);
    };

    const el = document.getElementById('about_window');
    if (el) {
      el.addEventListener('setDialogVisibility', handleCustomEvent as EventListener);
    }

    return () => {
      cancelled = true;
      if (el) {
        el.removeEventListener('setDialogVisibility', handleCustomEvent as EventListener);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCheckUpdate = async () => {
    const checkId = ++checkIdRef.current;
    setUpdateStatus('checking');
    setUpdateErrorMessage(null);
    // The manifest requests have no read timeout, so bound the wait here.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const hasUpdate = await Promise.race([
        checkForAppUpdates(_, false, settings.updateChannel),
        new Promise<never>((_resolve, reject) => {
          deadline = setTimeout(
            () => reject(new Error('Update check timed out')),
            CHECK_UPDATE_TIMEOUT_MS,
          );
        }),
      ]);
      if (checkId !== checkIdRef.current) return;
      if (hasUpdate) {
        handleClose();
      } else {
        setUpdateStatus('updated');
      }
    } catch (error) {
      if (checkId !== checkIdRef.current) return;
      const code = error instanceof Error ? error.message : '';
      if (code === 'NO_UPDATE_REPO_CONFIGURED') {
        setUpdateErrorMessage(_('No update repository configured. Set it in ⋮ above.'));
      } else if (code === 'GITHUB_RELEASE_NOT_FOUND') {
        setUpdateErrorMessage(_('Repository not found or has no published releases.'));
      } else {
        setUpdateErrorMessage(_('Error checking for updates'));
      }
      console.info('Error checking for updates:', error);
      setUpdateStatus('error');
    } finally {
      clearTimeout(deadline);
    }
  };

  const handleShowRecentUpdates = async () => {
    const hasNotes = await checkAppReleaseNotes(false);
    if (hasNotes) {
      handleClose();
    } else {
      setUpdateStatus('error');
    }
  };

  // The status line holds one line: show the error, then bring the button
  // back so the check can be retried without reopening the dialog.
  useEffect(() => {
    if (updateStatus !== 'error') return;
    const timer = setTimeout(() => setUpdateStatus(null), UPDATE_ERROR_DISPLAY_MS);
    return () => clearTimeout(timer);
  }, [updateStatus]);

  useEffect(() => {
    if (isOpen) {
      setGithubRepoInput(getForkGitHubReleaseRepo(settings.githubUpdateRepo));
      setRepoSavedFeedback(false);
      setShowMoreMenu(false);
      setShowRepoConfig(false);
    }
  }, [isOpen, settings.githubUpdateRepo]);

  const configuredRepo = getForkGitHubReleaseRepo(settings.githubUpdateRepo);
  const configuredRepoUrl = configuredRepo
    ? `https://github.com/${configuredRepo}`
    : FORK_BRANDING.homepageUrl;

  const handleSaveGithubRepo = async () => {
    const normalized = normalizeGitHubRepoSlug(githubRepoInput);
    setGithubRepoInput(normalized);
    await saveSysSettings(envConfig, 'githubUpdateRepo', normalized);
    setUpdateStatus(null);
    setUpdateErrorMessage(null);
    setRepoSavedFeedback(true);
    setTimeout(() => setRepoSavedFeedback(false), 2000);
  };

  const handleClose = () => {
    checkIdRef.current++;
    setIsOpen(false);
    setUpdateStatus(null);
    setShowMoreMenu(false);
    setShowRepoConfig(false);
  };

  const versionInfo = `${_('Version {{version}}', { version: getAppVersion() })} (${browserInfo})`;

  // Mobile users can't select the version string to paste it into a bug
  // report (#5285), so tapping the label copies it. The label itself stays
  // localized; the copied string is locale-neutral and names the app first.
  const handleCopyVersion = async () => {
    const copied = await writeTextToClipboard(
      `${FORK_BRANDING.appName} ${getAppVersion()} (${browserInfo})`,
    );
    if (!copied) return;
    eventDispatcher.dispatch('toast', {
      type: 'info',
      message: _('Copied to clipboard'),
      className: 'whitespace-nowrap',
      timeout: 2000,
    });
  };

  return (
    <Dialog
      id='about_window'
      isOpen={isOpen}
      title={showRepoConfig ? _('GitHub Update Repository') : _('About Redmo')}
      onClose={handleClose}
      onBack={showRepoConfig ? () => setShowRepoConfig(false) : handleClose}
      boxClassName='sm:w-[480px]! sm:max-w-(--breakpoint-sm)! sm:h-auto'
      header={
        <div className='relative flex h-11 w-full items-center justify-between'>
          {showRepoConfig ? (
            <button
              type='button'
              aria-label={_('Back')}
              onClick={() => setShowRepoConfig(false)}
              className='btn btn-ghost btn-circle flex h-8 min-h-8 w-8 items-center justify-center p-0'
            >
              <MdArrowBackIosNew className='h-4 w-4 rtl:-scale-x-100' />
            </button>
          ) : (
            <div className='w-8 shrink-0' />
          )}
          <div className='pointer-events-none absolute inset-0 flex h-11 items-center justify-center px-16'>
            <span className='line-clamp-1 text-center font-bold'>
              {showRepoConfig ? _('GitHub Update Repository') : _('About Redmo')}
            </span>
          </div>
          <div className='relative flex items-center gap-1'>
            {appService?.hasUpdater && !showRepoConfig && (
              <div className='relative'>
                <button
                  type='button'
                  aria-label={_('More options')}
                  title={_('More options')}
                  onClick={() => setShowMoreMenu((prev) => !prev)}
                  className='btn btn-ghost btn-circle flex h-7 min-h-7 w-7 items-center justify-center p-0 sm:h-6 sm:min-h-6 sm:w-6'
                >
                  <PiDotsThreeVerticalBold className='h-4 w-4' />
                </button>
                {showMoreMenu && (
                  <>
                    <div
                      className='fixed inset-0 z-20'
                      onClick={() => setShowMoreMenu(false)}
                    />
                    <div className='bg-base-100 border-base-300 eink-bordered absolute end-0 top-8 z-30 w-56 rounded-xl border p-1 shadow-xl'>
                      <button
                        type='button'
                        onClick={() => {
                          setShowMoreMenu(false);
                          setShowRepoConfig(true);
                        }}
                        className='hover:bg-base-200 flex w-full items-center rounded-lg px-3 py-2 text-start text-xs font-medium transition-colors'
                      >
                        {_('GitHub Update Repository')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            <button
              type='button'
              aria-label={_('Close')}
              aria-hidden={!isOpen}
              onClick={handleClose}
              className='bg-base-300/65 eink:bg-transparent btn btn-ghost btn-circle flex h-7 min-h-7 w-7 items-center justify-center p-0 focus:outline-hidden sm:h-6 sm:min-h-6 sm:w-6'
            >
              <MdClose className='h-4 w-4' />
            </button>
          </div>
        </div>
      }
    >
      {isOpen &&
        (showRepoConfig ? (
          <div className='flex flex-col gap-4 px-5 pb-6 pt-3'>
            <div className='space-y-2'>
              <label
                htmlFor='about-github-update-repo'
                className='text-base-content block text-sm font-medium'
              >
                {_('Repository (owner/repo or GitHub URL)')}
              </label>
              <div className='flex items-center gap-2'>
                <input
                  id='about-github-update-repo'
                  type='text'
                  dir='ltr'
                  spellCheck={false}
                  placeholder='owner/repo'
                  value={githubRepoInput}
                  onChange={(e) => setGithubRepoInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveGithubRepo();
                  }}
                  className='input input-sm input-bordered bg-base-100 h-9 min-h-9 flex-1 font-mono text-xs'
                />
                <button
                  type='button'
                  onClick={() => void handleSaveGithubRepo()}
                  className='btn btn-sm btn-primary h-9 min-h-9 px-4'
                >
                  {repoSavedFeedback ? _('Saved') : _('Save')}
                </button>
              </div>
            </div>
            <div className='bg-base-200/70 border-base-300/70 space-y-1.5 rounded-xl border p-3.5 text-xs leading-relaxed text-base-content/75'>
              <p className='text-base-content font-semibold'>{_('How automatic updates work')}</p>
              <p>
                {_(
                  'The app checks the latest public GitHub Release from this repository and downloads the installer automatically for your platform (Android APK, Windows EXE/MSI, or Linux AppImage/DEB).',
                )}
              </p>
              <p>
                {_(
                  'Leave this field empty to use the repository configured at build time or disable automatic update checks.',
                )}
              </p>
            </div>
          </div>
        ) : (
          <div className='about-content flex flex-col items-center justify-center gap-4 pb-10 sm:pb-0'>
            <div className='flex flex-1 flex-col items-center justify-end gap-2 px-8 py-2'>
              <div className='mb-2 mt-6'>
                <Image
                  src={getAppIconSrc(appService?.isEink)}
                  alt='App Logo'
                  className='h-20 w-20'
                  width={64}
                  height={64}
                />
              </div>
              <div className='flex select-text flex-col items-center'>
                <h2 className='mb-2 text-2xl font-bold'>{FORK_BRANDING.appName}</h2>
                <button
                  type='button'
                  title={_('Copy')}
                  className='text-neutral-content text-center text-sm'
                  onClick={handleCopyVersion}
                >
                  {versionInfo}
                </button>
              </div>
              <div className='my-1 h-5'>
                {!updateStatus && (
                  <button
                    className='btn btn-sm btn-primary cursor-pointer p-1 text-xs'
                    onClick={appService?.hasUpdater ? handleCheckUpdate : handleShowRecentUpdates}
                  >
                    {_('Check Update')}
                  </button>
                )}
                {updateStatus === 'updated' && (
                  <p className='text-neutral-content mt-2 text-xs'>
                    {_('Already the latest version')}
                  </p>
                )}
                {updateStatus === 'checking' && (
                  <p className='text-neutral-content mt-2 text-xs'>{_('Checking for updates...')}</p>
                )}
                {updateStatus === 'error' && (
                  <p className='text-error mt-2 text-center text-xs'>
                    {updateErrorMessage || _('Error checking for updates')}
                  </p>
                )}
              </div>
              <StoreRatingLink />
            </div>

            <hr aria-hidden='true' className='border-base-300 my-12 w-full sm:my-4' />

            <div
              className='flex flex-1 flex-col items-center justify-start gap-2 px-4 text-center'
              dir='ltr'
            >
              <p className='text-neutral-content text-sm'>
                {FORK_BRANDING.appName} — Offline-first fork of{' '}
                <Link href='https://github.com/readest/readest' className='text-blue-500 underline'>
                  Readest
                </Link>{' '}
                (base v{FORK_BRANDING.upstreamVersion})
              </p>
              <p className='text-neutral-content text-xs'>
                Original work © {new Date().getFullYear()} Bilingify LLC. Modified and distributed
                under the{' '}
                <Link
                  href='https://www.gnu.org/licenses/agpl-3.0.html'
                  className='text-blue-500 underline'
                >
                  GNU Affero General Public License v3.0
                </Link>
                .
              </p>
              <p className='text-neutral-content text-xs'>
                Source code:{' '}
                <Link href={configuredRepoUrl} className='text-blue-500 underline'>
                  {FORK_BRANDING.appName} on GitHub
                </Link>{' '}
                ·{' '}
                <Link href='https://github.com/readest/readest' className='text-blue-500 underline'>
                  Upstream Readest
                </Link>
              </p>
            </div>
            <SupportLinks />
          </div>
        ))}
    </Dialog>
  );
};
