import clsx from 'clsx';
import React, { useCallback } from 'react';
import { MdCrop } from 'react-icons/md';
import { PiGear } from 'react-icons/pi';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useBookData } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { isComicFormat } from '@/types/book';
import { saveViewSettings } from '@/helpers/settings';
import { getStyles } from '@/utils/style';
import { getScrollGapAttr } from '@/utils/webtoon';
import { getCurrentRendererLayout } from '@/hooks/useDuoPose';
import { applyPageTurnAttributes } from '@/app/reader/hooks/useCapturedTurn';
import { eventDispatcher } from '@/utils/event';
import { ANDROID_BOTTOM_INSET, getPanelMaxHeight } from './utils';

interface ComicLayoutPanelProps {
  bookKey: string;
  actionTab: string;
  bottomOffset: string;
  forceMobileLayout: boolean;
  insetStyle?: React.CSSProperties;
}

type FixedReadingMode = 'paginated' | 'scrolled' | 'webtoon' | 'panel';

export const ComicLayoutPanel: React.FC<ComicLayoutPanelProps> = ({
  bookKey,
  actionTab,
  bottomOffset,
  forceMobileLayout,
  insetStyle,
}) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const bookData = useBookData(bookKey);
  const {
    getView,
    getViewSettings,
    setViewSettings,
    setHoveredBookKey,
    recreateViewer,
  } = useReaderStore();
  const { setSettingsDialogBookKey, setSettingsDialogOpen, setRequestedPanel } = useSettingsStore();

  const viewSettings = getViewSettings(bookKey);

  const handleOpenSettings = useCallback(() => {
    setHoveredBookKey('');
    setSettingsDialogBookKey(bookKey);
    setRequestedPanel('Layout');
    setSettingsDialogOpen(true);
  }, [
    bookKey,
    setHoveredBookKey,
    setSettingsDialogBookKey,
    setRequestedPanel,
    setSettingsDialogOpen,
  ]);

  if (!viewSettings) return null;

  const isComic = isComicFormat(bookData?.docFormat ?? bookData?.book?.format);
  const isPdf = bookData?.book?.format === 'PDF';
  const trimKey = isPdf ? 'trimPDFMargins' : 'trimComicMargins';

  const isWebtoon = isComic && !!viewSettings.webtoonMode;
  const isPanelView = isComic && !!viewSettings.panelView;
  const isScrolled = !!viewSettings.scrolled;
  const activeMode: FixedReadingMode = isPanelView
    ? 'panel'
    : isWebtoon
      ? 'webtoon'
      : isScrolled
        ? 'scrolled'
        : 'paginated';
  const isRtl = bookData?.bookDoc?.dir === 'rtl' || viewSettings.writingMode === 'horizontal-rl';
  const zoomMode = viewSettings.zoomMode ?? 'fit-page';
  const trimMargins = isPdf ? !!viewSettings.trimPDFMargins : !!viewSettings.trimComicMargins;
  const splitWidePages = !!viewSettings.splitWidePages;
  const lockHorizontalPan = !!viewSettings.lockHorizontalPan;
  const disableZoomEdgeTurn = viewSettings.disableZoomEdgeTurn ?? true;
  const resetZoomOnPageTurn = viewSettings.resetZoomOnPageTurn ?? true;
  const comicPureBlack = viewSettings.comicPureBlackBackground !== false;
  const zoomLevel = viewSettings.zoomLevel ?? 100;
  const contrast = viewSettings.contrast ?? 100;
  const spreadMode = viewSettings.spreadMode ?? 'auto';

  const applyReadingMode = (mode: FixedReadingMode) => {
    const view = getView(bookKey);
    const nextScrolled = mode === 'webtoon' || mode === 'scrolled';
    const nextWebtoon = mode === 'webtoon';
    const nextPanelView = mode === 'panel';

    viewSettings.scrolled = nextScrolled;
    viewSettings.webtoonMode = nextWebtoon;
    viewSettings.panelView = nextPanelView;
    if (nextScrolled) {
      viewSettings.scrolledDirection = 'vertical';
    }
    if (nextWebtoon) {
      viewSettings.zoomLevel = 100;
    }

    if (view) {
      view.renderer.setAttribute('flow', nextScrolled ? 'scrolled' : 'paginated');
      if (nextScrolled) {
        view.renderer.setAttribute('scroll-direction', 'vertical');
      } else {
        view.renderer.removeAttribute('scroll-direction');
      }
      if (nextWebtoon) {
        view.renderer.setAttribute('scale-factor', 100);
      }
      view.renderer.setAttribute('scroll-gap', getScrollGapAttr(nextWebtoon));
      view.renderer.setAttribute(
        'max-inline-size',
        `${getCurrentRendererLayout(viewSettings).maxInlineSize}px`,
      );
      view.renderer.setStyles?.(getStyles(viewSettings));
      applyPageTurnAttributes(view, viewSettings, !!bookData?.isFixedLayout);
    }

    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'scrolled', nextScrolled, false, false);
    if (isComic) {
      void saveViewSettings(envConfig, bookKey, 'webtoonMode', nextWebtoon, false, false);
      void saveViewSettings(envConfig, bookKey, 'panelView', nextPanelView, false, false);
    }
    if (nextScrolled) {
      void saveViewSettings(envConfig, bookKey, 'scrolledDirection', 'vertical', true, false);
    }
    if (nextWebtoon) {
      void saveViewSettings(envConfig, bookKey, 'zoomLevel', 100, true, false);
    }
  };

  const applyDirection = (rtl: boolean) => {
    if (rtl === isRtl) return;
    const writingMode = rtl ? 'horizontal-rl' : 'horizontal-tb';
    viewSettings.vertical = false;
    void saveViewSettings(envConfig, bookKey, 'writingMode', writingMode, true).then(() => {
      const view = getView(bookKey);
      if (view) view.book.dir = rtl ? 'rtl' : 'ltr';
      recreateViewer(envConfig, bookKey);
    });
  };

  const applyZoomMode = (mode: 'fit-page' | 'fit-width' | 'fit-height') => {
    viewSettings.zoomMode = mode;
    viewSettings.zoomLevel = 100;
    const view = getView(bookKey);
    if (view) {
      view.renderer.setAttribute('zoom', mode);
      view.renderer.setAttribute('scale-factor', 100);
    }
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'zoomMode', mode, true, false);
    void saveViewSettings(envConfig, bookKey, 'zoomLevel', 100, true, false);
  };

  const toggleTrimMargins = () => {
    const next = !trimMargins;
    viewSettings[trimKey] = next;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, trimKey, next, false, false);
  };

  const toggleSplitWidePages = () => {
    const next = !splitWidePages;
    viewSettings.splitWidePages = next;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'splitWidePages', next, false, false);
  };

  const toggleLockHorizontalPan = () => {
    const next = !lockHorizontalPan;
    viewSettings.lockHorizontalPan = next;
    getView(bookKey)?.renderer.toggleAttribute('lock-pan-x', next);
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'lockHorizontalPan', next, true, false);
  };

  const toggleDisableZoomEdgeTurn = () => {
    const next = !disableZoomEdgeTurn;
    viewSettings.disableZoomEdgeTurn = next;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'disableZoomEdgeTurn', next, true, false);
  };

  const toggleResetZoomOnPageTurn = () => {
    const next = !resetZoomOnPageTurn;
    viewSettings.resetZoomOnPageTurn = next;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'resetZoomOnPageTurn', next, true, false);
  };

  const toggleComicPureBlack = () => {
    const next = !comicPureBlack;
    viewSettings.comicPureBlackBackground = next;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'comicPureBlackBackground', next, true, false);
  };

  const applySpreadMode = (mode: 'none' | 'auto') => {
    if (mode === spreadMode) return;
    viewSettings.spreadMode = mode;
    getView(bookKey)?.renderer.setAttribute('spread', mode);
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'spreadMode', mode, true, false);
  };

  const applyZoomLevel = (next: number) => {
    const clamped = Math.max(50, Math.min(400, Math.round(next)));
    viewSettings.zoomLevel = clamped;
    getView(bookKey)?.renderer.setAttribute('scale-factor', clamped);
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'zoomLevel', clamped, true, false);
  };

  const applyContrast = (next: number) => {
    const clamped = Math.max(50, Math.min(200, Math.round(next)));
    viewSettings.contrast = clamped;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'contrast', clamped, true, true);
  };

  const openPdfCrop = () => {
    setHoveredBookKey('');
    eventDispatcher.dispatch('open-pdf-crop', { bookKey });
  };

  const bottom = appService?.isAndroidApp ? `calc(${ANDROID_BOTTOM_INSET} + 64px)` : bottomOffset;
  const classes = clsx(
    'footerbar-comic-mobile not-eink:bg-base-200 eink:bg-base-100 absolute flex w-full flex-col gap-y-4 px-4 transition-all',
    'eink:border-base-content eink:border-t',
    !forceMobileLayout && 'sm:hidden',
    'pb-4 pt-4',
    actionTab === 'font'
      ? 'pointer-events-auto translate-y-0 overflow-y-auto ease-out'
      : 'pointer-events-none invisible translate-y-full overflow-hidden ease-in',
  );

  const segBtn = (active: boolean) =>
    clsx(
      'flex-1 rounded-lg px-2 py-2 text-xs font-medium transition-colors',
      active
        ? 'bg-primary text-primary-content shadow-xs'
        : 'bg-base-300/70 text-base-content/80 hover:bg-base-300',
    );

  return (
    <div
      className={classes}
      style={{
        bottom,
        maxHeight: getPanelMaxHeight(bottom),
        ...insetStyle,
      }}
    >
      {/* Reading Mode */}
      <div className='flex flex-col gap-1.5'>
        <span className='text-base-content/70 text-xs font-medium'>{_('Reading Mode')}</span>
        <div className='flex gap-1.5'>
          <button
            type='button'
            className={segBtn(activeMode === 'paginated')}
            onClick={() => applyReadingMode('paginated')}
          >
            {_('Paged')}
          </button>
          {isComic ? (
            <>
              <button
                type='button'
                className={segBtn(activeMode === 'webtoon')}
                onClick={() => applyReadingMode('webtoon')}
              >
                {_('Seamless Scroll')}
              </button>
              <button
                type='button'
                className={segBtn(activeMode === 'panel')}
                onClick={() => applyReadingMode('panel')}
              >
                {_('Panel View')}
              </button>
            </>
          ) : (
            <button
              type='button'
              className={segBtn(activeMode === 'scrolled')}
              onClick={() => applyReadingMode('scrolled')}
            >
              {_('Scrolled')}
            </button>
          )}
        </div>
      </div>

      {/* Reading Direction (Comics only) */}
      {isComic && (
        <div className='flex flex-col gap-1.5'>
          <span className='text-base-content/70 text-xs font-medium'>{_('Reading Direction')}</span>
          <div className='flex gap-1.5'>
            <button
              type='button'
              className={segBtn(!isRtl)}
              onClick={() => applyDirection(false)}
            >
              {_('Left to Right (Comic)')}
            </button>
            <button
              type='button'
              className={segBtn(isRtl)}
              onClick={() => applyDirection(true)}
            >
              {_('Right to Left (Manga)')}
            </button>
          </div>
        </div>
      )}

      {/* Fit Mode (when not in Webtoon) */}
      {!isWebtoon && (
        <div className='flex flex-col gap-1.5'>
          <span className='text-base-content/70 text-xs font-medium'>{_('Fit')}</span>
          <div className='flex gap-1.5'>
            <button
              type='button'
              className={segBtn(zoomMode === 'fit-page')}
              onClick={() => applyZoomMode('fit-page')}
            >
              {_('Fit Page')}
            </button>
            <button
              type='button'
              className={segBtn(zoomMode === 'fit-width')}
              onClick={() => applyZoomMode('fit-width')}
            >
              {_('Fit Width')}
            </button>
            <button
              type='button'
              className={segBtn(zoomMode === 'fit-height')}
              onClick={() => applyZoomMode('fit-height')}
            >
              {_('Fit Height')}
            </button>
          </div>
        </div>
      )}

      {/* Spread Mode (Comics in Paged mode — CDisplayEx style) */}
      {isComic && activeMode === 'paginated' && (
        <div className='flex flex-col gap-1.5'>
          <span className='text-base-content/70 text-xs font-medium'>{_('Page Spread')}</span>
          <div className='flex gap-1.5'>
            <button
              type='button'
              className={segBtn(spreadMode === 'none')}
              onClick={() => applySpreadMode('none')}
            >
              {_('Single Page')}
            </button>
            <button
              type='button'
              className={segBtn(spreadMode === 'auto')}
              onClick={() => applySpreadMode('auto')}
            >
              {_('Double Page (Auto)')}
            </button>
          </div>
        </div>
      )}

      {/* Quick Zoom & Contrast steppers (CDisplayEx style) */}
      {isComic && (
        <div className='grid grid-cols-2 gap-2'>
          {!isWebtoon && (
            <div className='flex flex-col gap-1.5'>
              <span className='text-base-content/70 text-xs font-medium'>{_('Zoom')}</span>
              <div className='bg-base-300/70 flex items-center justify-between rounded-lg p-1'>
                <button
                  type='button'
                  className='btn btn-ghost btn-xs h-7 min-h-7 px-2.5 text-sm'
                  onClick={() => applyZoomLevel(zoomLevel - 25)}
                  disabled={zoomLevel <= 50}
                >
                  −
                </button>
                <button
                  type='button'
                  className='text-xs font-medium tabular-nums'
                  onClick={() => applyZoomLevel(100)}
                  title={_('Reset')}
                >
                  {Math.round(zoomLevel)}%
                </button>
                <button
                  type='button'
                  className='btn btn-ghost btn-xs h-7 min-h-7 px-2.5 text-sm'
                  onClick={() => applyZoomLevel(zoomLevel + 25)}
                  disabled={zoomLevel >= 400}
                >
                  +
                </button>
              </div>
            </div>
          )}
          <div className={clsx('flex flex-col gap-1.5', isWebtoon && 'col-span-2')}>
            <span className='text-base-content/70 text-xs font-medium'>{_('Contrast')}</span>
            <div className='bg-base-300/70 flex items-center justify-between rounded-lg p-1'>
              <button
                type='button'
                className='btn btn-ghost btn-xs h-7 min-h-7 px-2.5 text-sm'
                onClick={() => applyContrast(contrast - 10)}
                disabled={contrast <= 50}
              >
                −
              </button>
              <button
                type='button'
                className='text-xs font-medium tabular-nums'
                onClick={() => applyContrast(100)}
                title={_('Reset')}
              >
                {Math.round(contrast)}%
              </button>
              <button
                type='button'
                className='btn btn-ghost btn-xs h-7 min-h-7 px-2.5 text-sm'
                onClick={() => applyContrast(contrast + 10)}
                disabled={contrast >= 200}
              >
                +
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick switches */}
      <div className='bg-base-100/70 divide-base-300/60 flex flex-col divide-y rounded-xl px-3'>
        <label className='flex cursor-pointer items-center justify-between py-2.5'>
          <span className='text-sm'>{_('Free Zoom Pan')}</span>
          <input
            type='checkbox'
            className='toggle toggle-sm toggle-primary'
            checked={disableZoomEdgeTurn}
            onChange={toggleDisableZoomEdgeTurn}
          />
        </label>
        <label className='flex cursor-pointer items-center justify-between py-2.5'>
          <span className='text-sm'>{_('Reset Zoom on Page Turn')}</span>
          <input
            type='checkbox'
            className='toggle toggle-sm toggle-primary'
            checked={resetZoomOnPageTurn}
            onChange={toggleResetZoomOnPageTurn}
          />
        </label>
        <label className='flex cursor-pointer items-center justify-between py-2.5'>
          <span className='text-sm'>{_('Trim Margins')}</span>
          <input
            type='checkbox'
            className='toggle toggle-sm toggle-primary'
            checked={trimMargins}
            onChange={toggleTrimMargins}
          />
        </label>
        {isComic && (
          <>
            <label className='flex cursor-pointer items-center justify-between py-2.5'>
              <span className='text-sm'>{_('Split Wide Pages')}</span>
              <input
                type='checkbox'
                className='toggle toggle-sm toggle-primary'
                checked={splitWidePages}
                onChange={toggleSplitWidePages}
              />
            </label>
            <label className='flex cursor-pointer items-center justify-between py-2.5'>
              <span className='text-sm'>{_('Pure Black Background (OLED)')}</span>
              <input
                type='checkbox'
                className='toggle toggle-sm toggle-primary'
                checked={comicPureBlack}
                onChange={toggleComicPureBlack}
              />
            </label>
          </>
        )}
        <label className='flex cursor-pointer items-center justify-between py-2.5'>
          <span className='text-sm'>{_('Lock Horizontal Pan')}</span>
          <input
            type='checkbox'
            className='toggle toggle-sm toggle-primary'
            checked={lockHorizontalPan}
            onChange={toggleLockHorizontalPan}
          />
        </label>
      </div>

      <div className='flex items-center justify-between gap-2'>
        {isPdf ? (
          <button
            type='button'
            className='btn btn-ghost btn-sm text-base-content/80 h-8 min-h-8 gap-1.5 px-2 font-normal'
            onClick={openPdfCrop}
          >
            <MdCrop size={16} />
            {_('Crop PDF')}
          </button>
        ) : (
          <span />
        )}
        <button
          type='button'
          className='btn btn-ghost btn-sm text-base-content/70 h-8 min-h-8 gap-1.5 px-2 font-normal'
          onClick={handleOpenSettings}
        >
          <PiGear size={16} />
          {_('More Settings')}
        </button>
      </div>
    </div>
  );
};
