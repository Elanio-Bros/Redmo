import { useAuth } from '@/context/AuthContext';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useABSSync } from '@/hooks/useABSSync';
import { useBookOrbitLibrarySync } from '@/hooks/useBookOrbitLibrarySync';
import { useOPDSShelves } from '@/hooks/useOPDSShelves';
import { useOPDSSubscriptions } from '@/hooks/useOPDSSubscriptions';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useSettingsStore } from '@/store/settingsStore';
import { readBookshelves } from '@/services/bookshelves/state';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { eventDispatcher } from '@/utils/event';
import { navigateToLogin } from '@/utils/nav';
import { isSelfHostedServerConfigured } from '@/utils/supabase';

export function useLibraryRefresh(
  scroller: HTMLDivElement | null,
  pullLibrary: (fullRefresh?: boolean, verbose?: boolean) => Promise<void>,
) {
  const { user } = useAuth();
  const router = useAppRouter();
  const { checkOPDSSubscriptions } = useOPDSSubscriptions();
  const refreshOPDSShelves = useOPDSShelves();
  const { checkABSServers } = useABSSync();
  const { checkBookOrbitLibrary } = useBookOrbitLibrarySync();

  const refresh = async (fullRefresh: boolean) => {
    const { settings } = useSettingsStore.getState();
    const hasWatchedFolders = (settings.autoImportFolders?.length ?? 0) > 0;
    const hasExternalSources =
      hasWatchedFolders ||
      getActiveFileSyncBackends(settings).length > 0 ||
      settings.opdsCatalogs?.some((c) => !c.disabled && !c.deletedAt) ||
      readBookshelves(settings).some((shelf) => shelf.enabled && shelf.opds) ||
      settings.absServers?.some((s) => !s.disabled && !s.deletedAt) ||
      settings.kosync?.enabled ||
      settings.bookorbit?.enabled;
    if (!user && !hasExternalSources) {
      if (isSelfHostedServerConfigured()) navigateToLogin(router);
      return;
    }
    if (hasWatchedFolders) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = setTimeout(done, 15000);
        eventDispatcher.dispatch('rescan-watched-folders', {
          done: () => {
            clearTimeout(timer);
            done();
          },
        });
      });
    }
    await pullLibrary(fullRefresh, true);
    await checkOPDSSubscriptions(true);
    await refreshOPDSShelves();
    await checkABSServers();
    await checkBookOrbitLibrary();
  };

  usePullToRefresh(
    scroller,
    () => refresh(false),
    () => refresh(true),
  );
}
