import React, { useMemo, useState } from 'react';
import { MdAdd, MdClose, MdDeleteOutline } from 'react-icons/md';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { saveSysSettings } from '@/helpers/settings';
import type { BookFormat } from '@/types/book';
import type { FormatLayoutExceptionConfig, FormatLayoutExceptions } from '@/types/settings';
import { BoxedList, SettingsRow, SettingsSwitchRow, Tips } from './primitives';
import SubPageHeader from './SubPageHeader';

interface LayoutFormatExceptionsSettingsProps {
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

interface GroupedLayoutRule {
  key: string;
  formats: BookFormat[];
  config: FormatLayoutExceptionConfig;
}

const LayoutFormatExceptionsSettings: React.FC<LayoutFormatExceptionsSettingsProps> = ({
  onBack,
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();

  const exceptions: FormatLayoutExceptions = settings.formatLayoutExceptions ?? {};

  const rules = useMemo<GroupedLayoutRule[]>(() => {
    const groups = new Map<string, GroupedLayoutRule>();
    for (const [key, cfg] of Object.entries(exceptions)) {
      if (!cfg || typeof cfg !== 'object') continue;
      const fmt = key as BookFormat;
      const groupKey = cfg.groupId || `single:${fmt}`;
      const existing = groups.get(groupKey);
      if (existing) {
        existing.formats.push(fmt);
      } else {
        groups.set(groupKey, {
          key: groupKey,
          formats: [fmt],
          config: cfg,
        });
      }
    }
    return Array.from(groups.values());
  }, [exceptions]);

  const availableFormats = useMemo(
    () => SUPPORTED_FORMATS.filter((fmt) => !exceptions[fmt]),
    [exceptions],
  );

  const [selectedFormats, setSelectedFormats] = useState<BookFormat[]>([]);
  const [addSpreadMode, setAddSpreadMode] = useState<'none' | 'auto'>(
    settings.globalViewSettings?.spreadMode ?? 'auto',
  );
  const [addZoomMode, setAddZoomMode] = useState<'fit-page' | 'fit-width' | 'fit-height'>(
    (settings.globalViewSettings?.zoomMode as 'fit-page' | 'fit-width' | 'fit-height') ||
      'fit-page',
  );
  const [addTrimMargins, setAddTrimMargins] = useState(
    !!(
      settings.globalViewSettings?.trimPDFMargins || settings.globalViewSettings?.trimComicMargins
    ),
  );
  const [addSplitWidePages, setAddSplitWidePages] = useState(
    !!settings.globalViewSettings?.splitWidePages,
  );
  const [addShowHeader, setAddShowHeader] = useState(
    settings.globalViewSettings?.showHeader ?? true,
  );
  const [addShowFooter, setAddShowFooter] = useState(
    settings.globalViewSettings?.showFooter ?? true,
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

  const persist = (next: FormatLayoutExceptions) => {
    void saveSysSettings(envConfig, 'formatLayoutExceptions', next);
  };

  const handleAdd = () => {
    if (effectiveSelectedFormats.length === 0) return;
    const groupId =
      effectiveSelectedFormats.length > 1
        ? `layout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : undefined;
    const nextCfg: FormatLayoutExceptionConfig = {
      enabled: true,
      ...(groupId ? { groupId } : {}),
      spreadMode: addSpreadMode,
      zoomMode: addZoomMode,
      trimMargins: addTrimMargins,
      splitWidePages: addSplitWidePages,
      showHeader: addShowHeader,
      showFooter: addShowFooter,
    };
    const next: FormatLayoutExceptions = { ...exceptions };
    for (const fmt of effectiveSelectedFormats) {
      next[fmt] = { ...nextCfg };
    }
    persist(next);
    setSelectedFormats([]);
  };

  const handleUpdateRule = (
    formats: BookFormat[],
    patch: Partial<FormatLayoutExceptionConfig>,
  ) => {
    const next: FormatLayoutExceptions = { ...exceptions };
    for (const fmt of formats) {
      const current = exceptions[fmt] ?? {};
      next[fmt] = { ...current, ...patch };
    }
    persist(next);
  };

  const handleRemoveFormats = (formats: BookFormat[]) => {
    const next: FormatLayoutExceptions = { ...exceptions };
    for (const fmt of formats) {
      delete next[fmt];
    }
    persist(next);
  };

  return (
    <div className='my-4 w-full space-y-5'>
      <SubPageHeader
        parentLabel={_('Layout')}
        currentLabel={_('Layout by Format')}
        description={_(
          'Override the global layout for specific file formats. Formats not listed here use the global setting.',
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
          <SettingsRow label={_('Page Spread')}>
            <select
              aria-label={_('Page Spread')}
              value={addSpreadMode}
              onChange={(e) => setAddSpreadMode(e.target.value as 'none' | 'auto')}
              className='select select-sm select-bordered bg-base-100 h-9 min-h-9 w-48 shrink-0 text-sm'
            >
              <option value='none'>{_('Single Page')}</option>
              <option value='auto'>{_('Double Page (Auto)')}</option>
            </select>
          </SettingsRow>
          <SettingsRow label={_('Zoom Fit')}>
            <select
              aria-label={_('Zoom Fit')}
              value={addZoomMode}
              onChange={(e) =>
                setAddZoomMode(e.target.value as 'fit-page' | 'fit-width' | 'fit-height')
              }
              className='select select-sm select-bordered bg-base-100 h-9 min-h-9 w-48 shrink-0 text-sm'
            >
              <option value='fit-page'>{_('Fit Page')}</option>
              <option value='fit-width'>{_('Fit Width')}</option>
              <option value='fit-height'>{_('Fit Height')}</option>
            </select>
          </SettingsRow>
          <SettingsSwitchRow
            label={_('Trim Margins')}
            checked={addTrimMargins}
            onChange={() => setAddTrimMargins(!addTrimMargins)}
          />
          <SettingsSwitchRow
            label={_('Split Wide Pages')}
            checked={addSplitWidePages}
            onChange={() => setAddSplitWidePages(!addSplitWidePages)}
          />
          <SettingsSwitchRow
            label={_('Show Header')}
            checked={addShowHeader}
            onChange={() => setAddShowHeader(!addShowHeader)}
          />
          <SettingsSwitchRow
            label={_('Show Footer')}
            checked={addShowFooter}
            onChange={() => setAddShowFooter(!addShowFooter)}
          />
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
            {_('No exceptions configured. All file formats follow the global layout.')}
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
                    <span className='text-base-content/75'>{_('Page Spread')}</span>
                    <select
                      aria-label={`${ruleLabel} ${_('Page Spread')}`}
                      value={cfg.spreadMode ?? 'auto'}
                      disabled={!isEnabled}
                      onChange={(e) =>
                        handleUpdateRule(formats, {
                          spreadMode: e.target.value as 'none' | 'auto',
                        })
                      }
                      className='select select-xs select-bordered bg-base-100 h-7 min-h-7 w-40 text-xs'
                    >
                      <option value='none'>{_('Single Page')}</option>
                      <option value='auto'>{_('Double Page (Auto)')}</option>
                    </select>
                  </div>
                  <div className='flex min-h-8 items-center justify-between gap-3 text-xs'>
                    <span className='text-base-content/75'>{_('Zoom Fit')}</span>
                    <select
                      aria-label={`${ruleLabel} ${_('Zoom Fit')}`}
                      value={cfg.zoomMode ?? 'fit-page'}
                      disabled={!isEnabled}
                      onChange={(e) =>
                        handleUpdateRule(formats, {
                          zoomMode: e.target.value as 'fit-page' | 'fit-width' | 'fit-height',
                        })
                      }
                      className='select select-xs select-bordered bg-base-100 h-7 min-h-7 w-40 text-xs'
                    >
                      <option value='fit-page'>{_('Fit Page')}</option>
                      <option value='fit-width'>{_('Fit Width')}</option>
                      <option value='fit-height'>{_('Fit Height')}</option>
                    </select>
                  </div>
                  <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                    <span className='text-base-content/75'>{_('Trim Margins')}</span>
                    <input
                      type='checkbox'
                      disabled={!isEnabled}
                      className='toggle toggle-xs toggle-primary'
                      checked={!!cfg.trimMargins}
                      onChange={() =>
                        handleUpdateRule(formats, { trimMargins: !cfg.trimMargins })
                      }
                    />
                  </label>
                  <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                    <span className='text-base-content/75'>{_('Split Wide Pages')}</span>
                    <input
                      type='checkbox'
                      disabled={!isEnabled}
                      className='toggle toggle-xs toggle-primary'
                      checked={!!cfg.splitWidePages}
                      onChange={() =>
                        handleUpdateRule(formats, { splitWidePages: !cfg.splitWidePages })
                      }
                    />
                  </label>
                  <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                    <span className='text-base-content/75'>{_('Show Header')}</span>
                    <input
                      type='checkbox'
                      disabled={!isEnabled}
                      className='toggle toggle-xs toggle-primary'
                      checked={cfg.showHeader ?? true}
                      onChange={() =>
                        handleUpdateRule(formats, { showHeader: !(cfg.showHeader ?? true) })
                      }
                    />
                  </label>
                  <label className='flex min-h-8 cursor-pointer items-center justify-between gap-3 text-xs'>
                    <span className='text-base-content/75'>{_('Show Footer')}</span>
                    <input
                      type='checkbox'
                      disabled={!isEnabled}
                      className='toggle toggle-xs toggle-primary'
                      checked={cfg.showFooter ?? true}
                      onChange={() =>
                        handleUpdateRule(formats, { showFooter: !(cfg.showFooter ?? true) })
                      }
                    />
                  </label>
                </div>
              </div>
            );
          })
        )}
      </BoxedList>

      <Tips>
        <li>
          {_(
            'Any format not added to this list (or in a disabled rule) automatically uses the global layout.',
          )}
        </li>
      </Tips>
    </div>
  );
};

export default LayoutFormatExceptionsSettings;
