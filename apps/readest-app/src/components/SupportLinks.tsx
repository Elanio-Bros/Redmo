import { FaGithub } from 'react-icons/fa';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useSettingsStore } from '@/store/settingsStore';
import { FORK_BRANDING, getForkGitHubReleaseRepo } from '@/fork/branding';
import Link from './Link';

const SupportLinks = () => {
  const iconSize = useResponsiveSize(24);
  const githubUpdateRepo = useSettingsStore((s) => s.settings.githubUpdateRepo);
  const configuredRepo = getForkGitHubReleaseRepo(githubUpdateRepo);
  const githubUrl = configuredRepo
    ? `https://github.com/${configuredRepo}`
    : FORK_BRANDING.homepageUrl;

  return (
    <div className='my-2 flex flex-col items-center gap-2'>
      <div className='flex gap-4'>
        <Link
          href={githubUrl}
          className='flex items-center gap-2 rounded-full bg-gray-800 p-1.5 text-white transition-colors hover:bg-gray-700'
          title='GitHub'
          aria-label='GitHub'
        >
          <FaGithub size={iconSize} />
        </Link>
      </div>
    </div>
  );
};

export default SupportLinks;
