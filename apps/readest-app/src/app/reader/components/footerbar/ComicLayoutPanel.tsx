import clsx from 'clsx';
import React, { useCallback } from 'react';
import { PiGear } from 'react-icons/pi';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useBookData } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { saveViewSettings } from '@/helpers/settings';
import { getStyles } from '@/utils/style';
import { getScrollGapAttr } from '@/utils/webtoon';
import { getCurrentRendererLayout } from '@/hooks/useDuoPose';
import { applyPageTurnAttributes } from '@/app/reader/hooks/useCapturedTurn';
import { ANDROID_BOTTOM_INSET, getPanelMaxHeight } from './utils';

interface ComicLayoutPanelProps {
  bookKey: string;
  actionTab: string;
  bottomOffset: string;
  forceMobileLayout: boolean;
  insetStyle?: React.CSSProperties;
}

type ComicReadingMode = 'paginated' | 'webtoon' | 'panel';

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

  const isWebtoon = !!viewSettings.webtoonMode;
  const isPanelView = !!viewSettings.panelView;
  const activeMode: ComicReadingMode = isPanelView
    ? 'panel'
    : isWebtoon
      ? 'webtoon'
      : 'paginated';
  const isRtl = bookData?.bookDoc?.dir === 'rtl' || viewSettings.writingMode === 'horizontal-rl';
  const zoomMode = viewSettings.zoomMode ?? 'fit-page';
  const trimMargins = !!viewSettings.trimComicMargins;
  const splitWidePages = !!viewSettings.splitWidePages;
  const lockHorizontalPan = !!viewSettings.lockHorizontalPan;

  const applyReadingMode = (mode: ComicReadingMode) => {
    const view = getView(bookKey);
    const nextScrolled = mode === 'webtoon';
    const nextWebtoon = mode === 'webtoon';
    const nextPanelView = mode === 'panel';

    viewSettings.scrolled = nextScrolled;
    viewSettings.webtoonMode = nextWebtoon;
    viewSettings.panelView = nextPanelView;
    if (nextWebtoon) {
      viewSettings.scrolledDirection = 'vertical';
      viewSettings.zoomLevel = 100;
    }

    if (view) {
      view.renderer.setAttribute('flow', nextScrolled ? 'scrolled' : 'paginated');
      if (nextWebtoon) {
        view.renderer.setAttribute('scroll-direction', 'vertical');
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
    void saveViewSettings(envConfig, bookKey, 'webtoonMode', nextWebtoon, false, false);
    void saveViewSettings(envConfig, bookKey, 'panelView', nextPanelView, false, false);
    if (nextWebtoon) {
      void saveViewSettings(envConfig, bookKey, 'scrolledDirection', 'vertical', true, false);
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
    viewSettings.trimComicMargins = next;
    setViewSettings(bookKey, { ...viewSettings });
    void saveViewSettings(envConfig, bookKey, 'trimComicMargins', next, false, false);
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
          <button
            type='button'
            className={segBtn(activeMode === 'webtoon')}
            onClick={() => applyReadingMode('webtoon')}
          >
            {_('Webtoon')}
          </button>
          <button
            type='button'
            className={segBtn(activeMode === 'panel')}
            onClick={() => applyReadingMode('panel')}
          >
            {_('Panel View')}
          </button>
        </div>
      </div>

      {/* Reading Direction */}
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

      {/* Mobile comic switches */}
      <div className='bg-base-100/70 divide-base-300/60 flex flex-col divide-y rounded-xl px-3'>
        <label className='flex cursor-pointer items-center justify-between py-2.5'>
          <span className='text-sm'>{_('Trim Margins')}</span>
          <input
            type='checkbox'
            className='toggle toggle-sm toggle-primary'
            checked={trimMargins}
            onChange={toggleTrimMargins}
          />
        </label>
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
          <span className='text-sm'>{_('Lock Horizontal Pan')}</span>
          <input
            type='checkbox'
            className='toggle toggle-sm toggle-primary'
            checked={lockHorizontalPan}
            onChange={toggleLockHorizontalPan}
          />
        </label>
      </div>

      <button
        type='button'
        className='btn btn-ghost btn-sm text-base-content/70 h-8 min-h-8 gap-1.5 self-end px-2 font-normal'
        onClick={handleOpenSettings}
      >
        <PiGear size={16} />
        {_('More Settings')}
      </button>
    </div>
  );
};
