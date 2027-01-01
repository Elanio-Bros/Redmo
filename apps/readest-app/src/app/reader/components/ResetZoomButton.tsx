import { TbZoomReset } from 'react-icons/tb';
import { useTranslation } from '@/hooks/useTranslation';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import type { Insets } from '@/types/misc';
import { setFixedLayoutZoom } from '../hooks/usePagination';
import { getFloatingRowOffset } from '../utils/ttsMiniPlayerPosition';

/**
 * Compact floating pill to reset zoom back to 100% on fixed-layout books
 * (comics and PDFs) when the reader toolbar is hidden.
 */
export default function ResetZoomButton({
  bookKey,
  gridInsets,
}: {
  bookKey: string;
  gridInsets: Insets;
}) {
  const _ = useTranslation();
  const isFixedLayout = useBookDataStore((s) => !!s.getBookData(bookKey)?.isFixedLayout);
  const view = useReaderStore((s) => s.getView(bookKey));
  const viewState = useReaderStore((s) => s.viewStates[bookKey]);
  const isToolbarShown = useReaderStore((s) => s.hoveredBookKey === bookKey);

  const zoomLevel = viewState?.viewSettings?.zoomLevel ?? 100;
  const roundedZoom = Math.round(zoomLevel);

  if (
    !isFixedLayout ||
    !view ||
    isToolbarShown ||
    viewState?.drawingEnabled ||
    roundedZoom === 100
  ) {
    return null;
  }

  return (
    <div
      className='clear-navigation-buttons pointer-events-none absolute z-20 flex justify-end px-4 transition-[bottom] duration-300'
      style={{
        left: gridInsets.left,
        right: gridInsets.right,
        bottom:
          gridInsets.bottom / 4 +
          12 +
          getFloatingRowOffset(viewState?.viewSettings, {
            ttsEnabled: viewState?.ttsEnabled,
            barVisible: false,
          }),
      }}
    >
      <button
        type='button'
        title={_('Reset Zoom')}
        aria-label={_('Reset Zoom')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setFixedLayoutZoom(bookKey, view, 100);
        }}
        className='bg-base-200/90 hover:bg-base-300 text-base-content eink-bordered pointer-events-auto flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-md backdrop-blur-sm transition-transform active:scale-95'
      >
        <TbZoomReset size={16} />
        <span className='tabular-nums'>{roundedZoom}%</span>
      </button>
    </div>
  );
}
