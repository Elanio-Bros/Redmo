import { Dispatch, SetStateAction, useCallback } from 'react';
import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useAppRouter } from '@/hooks/useAppRouter';
import { hasFileSyncMirror, useMakeBookAvailable } from '@/hooks/useMakeBookAvailable';
import { eventDispatcher } from '@/utils/event';
import { navigateToReader, openReaderTab, showReaderWindow } from '@/utils/nav';
import { isAbsEbook, isAudiobook } from '@/utils/audiobook';
import { hasStoragePermission, requestStoragePermission } from '@/utils/permission';

interface UseOpenBookOptions {
  setLoading: Dispatch<SetStateAction<boolean>>;
  handleBookDownload: (
    book: Book,
    options?: { redownload?: boolean; queued?: boolean },
  ) => Promise<boolean>;
}

/**
 * Shared "open this book" flow used both by per-item taps (`BookshelfItem`) and
 * the recently-read shelf. Centralizing it keeps the availability handling in
 * one place: cloud-synced books (which arrive on other devices as metadata +
 * progress without the file blob) are downloaded on demand, and a stale
 * in-place record is dropped instead of bouncing the user into a broken reader.
 * `openBook` resolves to whether this page is being left for the book.
 * With `newTab` (web only) the book opens in a browser tab of its own.
 */
export const useOpenBook = ({ setLoading, handleBookDownload }: UseOpenBookOptions) => {
  const _ = useTranslation();
  const router = useAppRouter();
  const { appService } = useEnv();
  const { settings } = useSettingsStore();
  const makeBookAvailable = useMakeBookAvailable({ setLoading, handleBookDownload });

  const openBook = useCallback(
    async (
      book: Book,
      cfi?: string,
      options?: { highlightSearchResult?: boolean; newTab?: boolean },
    ) => {
      // A streaming audiobook has no local file and no document loader path -
      // it opens in the full-screen player instead of the reader. Short-circuit
      // before any of the file-availability logic below, which assumes a real
      // file backs `book.filePath`.
      if (isAudiobook(book)) {
        router.push(`/player?id=${book.hash}`);
        return true;
      }
      // Before anything is awaited, the browser still ties the tab to the click:
      // it isn't blocked as a popup, and Chrome opens it behind the library, as
      // it does for a link.
      if (options?.newTab && book.downloadedAt && openReaderTab([book.hash])) return false;
      // In-place books point at a file outside Books/<hash>/ that the user (or
      // another app) may have moved, renamed, or deleted between sessions. Probe
      // the source before navigating: if it's gone, drop the stale record
      // instead of opening the reader only to fail and bounce back. Restricted
      // to purely-local in-place books — cloud-synced books (`uploadedAt`) still
      // go through `makeBookAvailable`'s on-demand download path.
      //
      // This dispatch is the only automatic route into `handleBookDelete('both')`,
      // which tombstones the book and lets the file sync GC its directory off the
      // remote — so a device with a file mirror must never take it (#5265). A
      // missing LOCAL file is not evidence that the user wants the REMOTE copy
      // destroyed, and there the book is very likely still on the mirror;
      // `makeBookAvailable` below fetches it back instead.
      // Fast path: when a book is already downloaded locally (not in-place),
      // skip redundant availability IPC probes so opening the reader stays
      // instant even while background sync or folder import is running.
      const isLocallyDownloaded = Boolean(book.downloadedAt) && !book.filePath;
      if (!isLocallyDownloaded) {
        if (
          book.filePath &&
          !isAbsEbook(book) &&
          !book.uploadedAt &&
          !book.deletedAt &&
          !hasFileSyncMirror()
        ) {
          const available = await appService?.isBookAvailable(book);
          if (!available) {
            // After restoring a backup across devices (e.g. PC -> Android), the
            // stored `filePath` may point to the old device's disk while the
            // actual book file was extracted into Books/<hash>/. Recover by
            // probing the internal copy before prompting deletion.
            const internalSize = await appService
              ?.getBookFileSize({ ...book, filePath: undefined })
              .catch(() => null);
            if (internalSize != null && internalSize > 0) {
              book.filePath = undefined;
            } else {
              // On Android, a newly installed app (or new package ID) lacks All
              // Files Access until granted; never prompt deletion when the
              // permission itself is missing.
              if (appService?.isAndroidApp) {
                const granted =
                  (await hasStoragePermission().catch(() => true)) ||
                  (await requestStoragePermission().catch(() => false));
                if (!granted) {
                  eventDispatcher.dispatch('toast', {
                    message: _(
                      'Storage permission is required to open this book. Grant All Files Access and try again.',
                    ),
                    type: 'warning',
                  });
                  return false;
                }
                const retryAvailable = await appService.isBookAvailable(book);
                if (retryAvailable) {
                  // Permission was just granted and the file is readable now.
                } else {
                  eventDispatcher.dispatch('toast', {
                    message: _(
                      'Book file no longer exists. Confirm deletion to remove it from the library.',
                    ),
                    type: 'info',
                  });
                  eventDispatcher.dispatch('delete-books', { ids: [book.hash] });
                  return false;
                }
              } else {
                eventDispatcher.dispatch('toast', {
                  message: _(
                    'Book file no longer exists. Confirm deletion to remove it from the library.',
                  ),
                  type: 'info',
                });
                eventDispatcher.dispatch('delete-books', { ids: [book.hash] });
                return false;
              }
            }
          }
        }
        const available = await makeBookAvailable(book);
        if (!available) return false;
      }
      if (options?.newTab && openReaderTab([book.hash])) return false;
      const params = new URLSearchParams();
      if (cfi) params.set('cfi', cfi);
      if (cfi && options?.highlightSearchResult) params.set('highlight', 'search');
      const queryParams = params.size ? params.toString() : undefined;
      if (appService?.hasWindow && settings.openBookInNewWindow) {
        showReaderWindow(appService, [book.hash], queryParams);
        return false;
      }
      navigateToReader(router, [book.hash], queryParams);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [appService, makeBookAvailable, settings.openBookInNewWindow],
  );

  return { openBook, makeBookAvailable };
};
