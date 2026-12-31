import React, { useMemo, useState } from 'react';
import { MdAdd, MdClose, MdDeleteOutline } from 'react-icons/md';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { saveSysSettings } from '@/helpers/settings';
import { BookFormat, type PageTurnStyle } from '@/types/book';
import type {
  FormatScrollExceptionConfig,
  FormatScrollExceptionMode,
  FormatScrollExceptions,
} from '@/types/settings';
import { BoxedList, SettingsRow, SettingsSwitchRow, Tips } from './primitives';
import SubPageHeader from './SubPageHeader';

interface ScrollModeExceptionsSettingsProps {
  onBack: () => void;
}

const SUPPORTED_FORMATS: BookFormat[] = [
  'EPUB',
  'PDF',
  'CBZ',
  'CBR',
  'CB7',
  'CBT',
  'MOBI',
  'AZW',
  'AZW3',
  'FB2',
  'FBZ',
  'TXT',
  'MD',
  'HTML',
];

const normalizeEntry = (
  raw: FormatScrollExceptionMode | FormatScrollExceptionConfig | undefined,
): FormatScrollExceptionConfig | null => {
  if (!raw) return null;
  if (typeof raw === 'string') {
    if (raw === 'webtoon') return { mode: 'vertical', seamlessPages: true };
    if (raw === 'horizontal' || raw === 'vertical') return { mode: raw };
    return null;
  }
  if (raw.mode === 'horizontal' || raw.mode === 'vertical') {
    return raw;
  }
  return null;
};

interface GroupedScrollRule {
  key: string;
  formats: BookFormat[];
  config: FormatScrollExceptionConfig;
}

const ScrollModeExceptionsSettings: React.FC<ScrollModeExceptionsSettingsProps> = ({ onBack }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();

  const exceptions: FormatScrollExceptions = settings.formatScrollExceptions ?? {};

  const rules = useMemo<GroupedScrollRule[]>(() => {
    const groups = new Map<string, GroupedScrollRule>();
    for (const [key, raw] of Object.entries(exceptions)) {
      const normalized = normalizeEntry(raw);
      if (!normalized) continue;
      const fmt = key as BookFormat;
      const groupKey = normalized.groupId || `single:${fmt}`;
      const existing = groups.get(groupKey);
      if (existing) {
        existing.formats.push(fmt);
      } else {
        groups.set(groupKey, {
          key: groupKey,
          formats: [fmt],
          config: normalized,
        });
      }
    }
    return Array.from(groups.values());
  }, [exceptions]);

  const availableFormats = useMemo(
    () => SUPPORTED_FORMATS.filter((fmt) => !normalizeEntry(exceptions[fmt])),
    [exceptions],
  );

  const [selectedFormats, setSelectedFormats] = useState<BookFormat[]>([]);
  const [selectedMode, setSelectedMode] = useState<'horizontal' | 'vertical'>('vertical');
  const [addSingleSection, setAddSingleSection] = useState(
    !!settings.globalViewSettings?.noContinuousScroll,
  );
  const [addHideScrollbar, setAddHideScrollbar] = useState(
    !!settings.globalViewSettings?.hideScrollbar,
  );
  const [addSeamlessPages, setAddSeamlessPages] = useState(false);
  const [addLockHorizontalPan, setAddLockHorizontalPan] = useState(
    !!settings.globalViewSettings?.lockHorizontalPan,
  );
  const [addScrollingOverlap, setAddScrollingOverlap] = useState<number>(
    settings.globalViewSettings?.scrollingOverlap ?? 20,
  );
  const [addAnimated, setAddAnimated] = useState(
    settings.globalViewSettings?.animated ?? true,
  );
  const [addTurnStyle, setAddTurnStyle] = useState<PageTurnStyle>(
    settings.globalViewSettings?.pageTurnStyle || 'push',
  );
  const [addReadingDirection, setAddReadingDirection] = useState<'ltr' | 'rtl'>(
    settings.globalViewSettings?.writingMode === 'horizontal-rl' ? 'rtl' : 'ltr',
  );

  const effectiveSelectedFormats = useMemo(
    () => selectedFormats.filter((fmt) => availableFormats.includes(fmt)),
    [selectedFormats, availableFormats],
  );

  const toggleFormatSelection = (fmt: BookFormat) => {
    setSelectedFormats((prev) =>
      prev.includes(fmt) ? prev.filter((item) => item !== fmt) : [...prev, fmt],
    );
  };

  const turnStyleOptions: Array<{ value: PageTurnStyle; label: string }> = [
    { value: 'push', label: _('Push') },
    { value: 'slide', label: _('Slide') },
    { value: 'curl', label: _('Curl') },
  ];

  const persist = (next: FormatScrollExceptions) => {
    void saveSysSettings(envConfig, 'formatScrollExceptions', next);
  };

  const handleAdd = () => {
    if (effectiveSelectedFormats.length === 0) return;
    const groupId =
      effectiveSelectedFormats.length > 1
        ? `scroll-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : undefined;
    const nextCfg: FormatScrollExceptionConfig =
      selectedMode === 'vertical'
        ? {
            mode: 'vertical',
            enabled: true,
            ...(groupId ? { groupId } : {}),
            noContinuousScroll: addSingleSection,
            hideScrollbar: addHideScrollbar,
            seamlessPages: addSeamlessPages,
            lockHorizontalPan: addLockHorizontalPan,
            scrollingOverlap: addScrollingOverlap,
          }
        : {
            mode: 'horizontal',
            enabled: true,
            ...(groupId ? { groupId } : {}),
            animated: addAnimated,
            pageTurnStyle: addTurnStyle,
            readingDirection: addReadingDirection,
          };
    const next: FormatScrollExceptions = { ...exceptions };
    for (const fmt of effectiveSelectedFormats) {
      next[fmt] = { ...nextCfg };
    }
    persist(next);
    setSelectedFormats([]);
  };

  const handleUpdateRule = (
    formats: BookFormat[],
    patch: Partial<FormatScrollExceptionConfig>,
  ) => {
    const next: FormatScrollExceptions = { ...exceptions };
    for (const fmt of formats) {
      const current = normalizeEntry(exceptions[fmt]) ?? { mode: 'vertical' as const };
      const updated: FormatScrollExceptionConfig = { ...current, ...patch };
      if (updated.mode === 'horizontal') {
        delete updated.noContinuousScroll;
        delete updated.hideScrollbar;
        delete updated.seamlessPages;
        delete updated.lockHorizontalPan;
        delete updated.scrollingOverlap;
      } else {
        delete updated.animated;
        delete updated.pageTurnStyle;
        delete updated.readingDirection;
      }
      next[fmt] = updated;
    }
    persist(next);
  };

  const handleRemoveFormats = (formats: BookFormat[]) => {
    const next: FormatScrollExceptions = { ...exceptions };
    for (const fmt of formats) {
      delete next[fmt];
    }
    persist(next);
  };

  const modeOptions: Array<{ value: 'horizontal' | 'vertical'; label: string }> = [
    { value: 'horizontal', label: _('Horizontal (Paged)') },
    { value: 'vertical', label: _('Vertical (Scrolled)') },
  ];

  return (
    <div className='my-4 w-full space-y-5'>
      <SubPageHeader
        parentLabel={_('Behavior')}
        currentLabel={_('Scroll by Format')}
        description={_(
          'Override the global scroll mode for specific file formats. Formats not listed here use the global setting.',
        )}
        onBack={onBack}
      />

      {availableFormats.length > 0 && (
        <BoxedList title={_('Add Rule')}>
          <div className='px-4 py-3'>
            <div className='mb-2 flex items-center justify-between gap-2'>
              <span className='text-sm font-medium'>{_('File formats')}</span>
              <div className='flex items-center gap-2'>
                {effectiveSelectedFormats.length < availableFormats.length && (
                  <button
                    type='button'
                    className='text-primary text-xs hover:underline'
                    onClick={() => setSelectedFormats(availableFormats)}
                  >
                    {_('Select all')}
                  </button>
                )}
                {effectiveSelectedFormats.length > 0 && (
                  <button
                    type='button'
                    className='text-base-content/60 text-xs hover:underline'
                    onClick={() => setSelectedFormats([])}
                  >
                    {_('Clear')}
                  </button>
                )}
              </div>
            </div>
            <div className='flex flex-wrap gap-1.5'>
              {availableFormats.map((fmt) => {
                const selected = effectiveSelectedFormats.includes(fmt);
                return (
                  <button
                    key={fmt}
                    type='button'
                    aria-pressed={selected}
                    onClick={() => toggleFormatSelection(fmt)}
                    className={`btn btn-xs h-7 min-h-7 font-mono text-xs ${
                      selected
                        ? 'btn-primary btn-contrast eink-bordered'
                        : 'btn-ghost bg-base-200/80 hover:bg-base-300'
                    }`}
                  >
                    {fmt}
                  </button>
                );
              })}
            </div>
          </div>
          <SettingsRow label={_('Scroll Mode')}>
            <select
              aria-label={_('Scroll Mode')}
              value={selectedMode}
              onChange={(e) => setSelectedMode(e.target.value as 'horizontal' | 'vertical')}
              className='select select-sm select-bordered bg-base-100 h-9 min-h-9 w-48 shrink-0 text-sm'
            >
              {modeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingsRow>
          {selectedMode === 'vertical' ? (
            <>
              <SettingsSwitchRow
                label={_('Single Section Scroll')}
                checked={addSingleSection}
                onChange={() => setAddSingleSection(!addSingleSection)}
              />
              <SettingsSwitchRow
                label={_('Hide Scrollbar')}
                checked={addHideScrollbar}
                onChange={() => setAddHideScrollbar(!addHideScrollbar)}
              />
              <SettingsSwitchRow
                label={_('Lock Horizontal Pan')}
                checked={addLockHorizontalPan}
                onChange={() => setAddLockHorizontalPan(!addLockHorizontalPan)}
              />
              <SettingsRow label={_('Overlap Pixels')}>
                <input
                  type='number'
                  min={0}
                  max={200}
                  step={10}
                  aria-label={_('Overlap Pixels')}
                  value={addScrollingOverlap}
                  onChange={(e) =>
                    setAddScrollingOverlap(Math.max(0, Math.min(200, Number(e.target.value) || 0)))
                  }
                  className='input input-sm input-bordered bg-base-100 h-9 min-h-9 w-24 text-end text-sm'
                />
              </SettingsRow>
              <SettingsSwitchRow
                label={_('Seamless Pages')}
                checked={addSeamlessPages}
                onChange={() => setAddSeamlessPages(!addSeamlessPages)}
              />
            </>
          ) : (
            <>
              <SettingsSwitchRow
                label={_('Paging Animation')}
                checked={addAnimated}
                onChange={() => setAddAnimated(!addAnimated)}
              />
              <SettingsRow label={_('Animation Style')} disabled={!addAnimated}>
                <select
                  aria-label={_('Animation Style')}
                  value={addTurnStyle}
                  disabled={!addAnimated}
                  onChange={(e) => setAddTurnStyle(e.target.value as PageTurnStyle)}
                  className='select select-sm select-bordered bg-base-100 h-9 min-h-9 w-36 shrink-0 text-sm'
                >
                  {turnStyleOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </SettingsRow>
              <SettingsRow label={_('Reading Direction')}>
                <select
                  aria-label={_('Reading Direction')}
                  value={addReadingDirection}
                  onChange={(e) => setAddReadingDirection(e.target.value as 'ltr' | 'rtl')}
                  className='select select-sm select-bordered bg-base-100 h-9 min-h-9 w-44 shrink-0 text-sm'
                >
                  <option value='ltr'>{_('Left to Right')}</option>
                  <option value='rtl'>{_('Right to Left')}</option>
                </select>
              </SettingsRow>
            </>
          )}
          <div className='flex items-center justify-between gap-2 px-4 py-2.5'>
            <span className='text-base-content/60 text-xs'>
              {effectiveSelectedFormats.length > 0
                ? _('{{count}} selected', { count: effectiveSelectedFormats.length })
                : _('Select one or more formats above')}
            </span>
            <button
              type='button'
              disabled={effectiveSelectedFormats.length === 0}
              onClick={handleAdd}
              className='btn btn-primary btn-sm btn-contrast eink-bordered h-9 min-h-9 gap-1.5 px-4'
            >
              <MdAdd aria-hidden='true' className='h-4 w-4' />
              <span>{_('Add')}</span>
            </button>
          </div>
        </BoxedList>
      )}

      <BoxedList title={_('Configured Rules')}>
        {rules.length === 0 ? (
          <div className='text-base-content/60 px-4 py-4 text-sm'>
            {_('No exceptions configured. All file formats follow the global scroll mode.')}
          </div>
        ) : (
          rules.map(({ key, formats, config: cfg }) => {
            const isEnabled = cfg.enabled !== false;
            const ruleLabel = formats.join(', ');
            return (
              <div key={key} className='flex flex-col py-2'>
                <div className='flex min-h-11 flex-wrap items-center justify-between gap-2 pe-3'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    {formats.map((fmt) => (
                      <span
                        key={fmt}
                        className={`badge badge-ghost gap-1 font-mono text-xs font-semibold ${!isEnabled ? 'opacity-50' : ''}`}
                      >
                        {fmt}
                        {formats.length > 1 && (
                          <button
                            type='button'
                            onClick={() => handleRemoveFormats([fmt])}
                            aria-label={`${_('Remove')} ${fmt}`}
                            className='hover:text-error cursor-pointer'
                          >
                            <MdClose className='h-3 w-3' />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  <div className='flex items-center gap-2'>
                    <input
                      type='checkbox'
                      aria-label={_('Enable rule')}
                      title={isEnabled ? _('Disable rule') : _('Enable rule')}
                      className='toggle toggle-sm toggle-primary'
                      checked={isEnabled}
                      onChange={() => handleUpdateRule(formats, { enabled: !isEnabled })}
                    />
                    <button
                      type='button'
                      onClick={() => handleRemoveFormats(formats)}
                      aria-label={_('Remove')}
                      title={_('Remove')}
                      className='btn btn-ghost btn-circle text-error h-8 min-h-8 w-8 shrink-0 p-0'
                    >
                      <MdDeleteOutline aria-hidden='true' className='h-4 w-4' />
                    </button>
                  </div>
                </div>
                <div
                  className={`border-base-200/70 mt-1.5 space-y-1.5 border-t pe-3 pt-2 ${!isEnabled ? 'pointer-events-none opacity-50' : ''}`}
                >
                  <div className='flex min-h-8 items-center justify-between gap-3 text-xs'>
                    <span className='text-base-content/75'>{_('Scroll Mode')}</span>
                    <select
                      aria-label={`${ruleLabel} ${_('Scroll Mode')}`}
                      value={cfg.mode}
                      disabled={!isEnabled}
                      onChange={(e) =>
                        handleUpdateRule(formats, {
                          mode: e.target.value as 'horizontal' | 'vertical',
                        })
                      }
                      className='select select-xs select-bordered bg-base-100 h-7 min-h-7 w-40 text-xs'
                    >
                      {modeOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {cfg.mode === 'vertical' ? (
                    <>
                      <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Single Section Scroll')}</span>
                        <input
                          type='checkbox'
                          disabled={!isEnabled}
                          className='toggle toggle-xs toggle-primary'
                          checked={!!cfg.noContinuousScroll}
                          onChange={() =>
                            handleUpdateRule(formats, {
                              noContinuousScroll: !cfg.noContinuousScroll,
                            })
                          }
                        />
                      </label>
                      <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Hide Scrollbar')}</span>
                        <input
                          type='checkbox'
                          disabled={!isEnabled}
                          className='toggle toggle-xs toggle-primary'
                          checked={!!cfg.hideScrollbar}
                          onChange={() =>
                            handleUpdateRule(formats, {
                              hideScrollbar: !cfg.hideScrollbar,
                            })
                          }
                        />
                      </label>
                      <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Lock Horizontal Pan')}</span>
                        <input
                          type='checkbox'
                          disabled={!isEnabled}
                          className='toggle toggle-xs toggle-primary'
                          checked={!!cfg.lockHorizontalPan}
                          onChange={() =>
                            handleUpdateRule(formats, {
                              lockHorizontalPan: !cfg.lockHorizontalPan,
                            })
                          }
                        />
                      </label>
                      <div className='flex min-h-8 items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Overlap Pixels')}</span>
                        <input
                          type='number'
                          min={0}
                          max={200}
                          step={10}
                          disabled={!isEnabled}
                          aria-label={`${ruleLabel} ${_('Overlap Pixels')}`}
                          value={cfg.scrollingOverlap ?? 20}
                          onChange={(e) =>
                            handleUpdateRule(formats, {
                              scrollingOverlap: Math.max(
                                0,
                                Math.min(200, Number(e.target.value) || 0),
                              ),
                            })
                          }
                          className='input input-xs input-bordered bg-base-100 h-7 min-h-7 w-20 text-end text-xs'
                        />
                      </div>
                      <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Seamless Pages')}</span>
                        <input
                          type='checkbox'
                          disabled={!isEnabled}
                          className='toggle toggle-xs toggle-primary'
                          checked={!!cfg.seamlessPages}
                          onChange={() =>
                            handleUpdateRule(formats, {
                              seamlessPages: !cfg.seamlessPages,
                            })
                          }
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Paging Animation')}</span>
                        <input
                          type='checkbox'
                          disabled={!isEnabled}
                          className='toggle toggle-xs toggle-primary'
                          checked={cfg.animated ?? true}
                          onChange={() =>
                            handleUpdateRule(formats, {
                              animated: !(cfg.animated ?? true),
                            })
                          }
                        />
                      </label>
                      <div className='flex min-h-8 items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Animation Style')}</span>
                        <select
                          aria-label={`${ruleLabel} ${_('Animation Style')}`}
                          value={cfg.pageTurnStyle ?? 'push'}
                          disabled={!isEnabled || !(cfg.animated ?? true)}
                          onChange={(e) =>
                            handleUpdateRule(formats, {
                              pageTurnStyle: e.target.value as PageTurnStyle,
                            })
                          }
                          className='select select-xs select-bordered bg-base-100 h-7 min-h-7 w-32 text-xs'
                        >
                          {turnStyleOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className='flex min-h-8 items-center justify-between gap-3 text-xs'>
                        <span className='text-base-content/75'>{_('Reading Direction')}</span>
                        <select
                          aria-label={`${ruleLabel} ${_('Reading Direction')}`}
                          value={cfg.readingDirection ?? 'ltr'}
                          disabled={!isEnabled}
                          onChange={(e) =>
                            handleUpdateRule(formats, {
                              readingDirection: e.target.value as 'ltr' | 'rtl',
                            })
                          }
                          className='select select-xs select-bordered bg-base-100 h-7 min-h-7 w-40 text-xs'
                        >
                          <option value='ltr'>{_('Left to Right')}</option>
                          <option value='rtl'>{_('Right to Left')}</option>
                        </select>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </BoxedList>

      <Tips>
        <li>
          {_(
            'Any format not added to this list (or in a disabled rule) automatically uses the global scroll mode.',
          )}
        </li>
      </Tips>
    </div>
  );
};

export default ScrollModeExceptionsSettings;
