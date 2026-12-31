import clsx from 'clsx';
import React, { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { saveViewSettings } from '@/helpers/settings';
import {
  DEFAULT_TAP_ZONES_CONFIG,
  TAP_ZONE_ACTIONS,
  TAP_ZONE_KEYS,
  TAP_ZONE_PRESETS,
  type TapZoneAction,
  type TapZoneKey,
  type TapZonesConfig,
} from '@/utils/tapZones';
import { BoxedList, SettingsSwitchRow } from './primitives';
import SubPageHeader from './SubPageHeader';

interface TapZonesSettingsProps {
  bookKey: string;
  onBack: () => void;
}

const ACTION_BADGE_CLASSES: Record<TapZoneAction, string> = {
  'next-page': 'bg-primary/15 border-primary/40 text-primary',
  'prev-page': 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300',
  'toggle-menu': 'bg-purple-500/15 border-purple-500/40 text-purple-700 dark:text-purple-300',
  'toggle-bookmark': 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300',
  'toggle-tts': 'bg-pink-500/15 border-pink-500/40 text-pink-700 dark:text-pink-300',
  none: 'bg-base-300/40 border-base-300 text-base-content/50',
};

const TapZonesSettings: React.FC<TapZonesSettingsProps> = ({ bookKey, onBack }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { getViewSettings } = useReaderStore();
  const { settings } = useSettingsStore();
  const viewSettings = getViewSettings(bookKey) || settings.globalViewSettings;

  const [config, setConfig] = useState<TapZonesConfig>(() => ({
    enabled: viewSettings.tapZones?.enabled ?? DEFAULT_TAP_ZONES_CONFIG.enabled,
    zones: {
      ...DEFAULT_TAP_ZONES_CONFIG.zones,
      ...(viewSettings.tapZones?.zones ?? {}),
    },
  }));

  const actionLabels: Record<TapZoneAction, string> = {
    'next-page': _('Next Page'),
    'prev-page': _('Prev Page'),
    'toggle-menu': _('Menu'),
    'toggle-bookmark': _('Bookmark'),
    'toggle-tts': _('Speak'),
    none: _('None'),
  };

  const persist = (next: TapZonesConfig) => {
    setConfig(next);
    void saveViewSettings(envConfig, bookKey, 'tapZones', next, false, true);
  };

  const handleToggleEnabled = () => {
    persist({ ...config, enabled: !config.enabled });
  };

  const handleApplyPreset = (presetKey: keyof typeof TAP_ZONE_PRESETS) => {
    persist({
      enabled: true,
      zones: { ...TAP_ZONE_PRESETS[presetKey] },
    });
  };

  const handleSelectZoneAction = (key: TapZoneKey, action: TapZoneAction) => {
    persist({
      ...config,
      enabled: true,
      zones: {
        ...config.zones,
        [key]: action,
      },
    });
  };

  return (
    <div className='my-4 w-full space-y-5'>
      <SubPageHeader
        parentLabel={_('Behavior')}
        currentLabel={_('Tap Zones')}
        onBack={onBack}
      />

      <BoxedList>
        <SettingsSwitchRow
          label={_('Enable Custom Tap Zones')}
          checked={config.enabled}
          onChange={handleToggleEnabled}
        />
      </BoxedList>

      {/* Presets */}
      <div className='space-y-2'>
        <div className='text-base-content/70 px-1 text-xs font-medium'>{_('Presets')}</div>
        <div className='grid grid-cols-2 gap-2'>
          <button
            type='button'
            className='btn btn-sm bg-base-200 hover:bg-base-300 border-base-300 font-normal'
            onClick={() => handleApplyPreset('classic')}
          >
            {_('Classic (L / C / R)')}
          </button>
          <button
            type='button'
            className='btn btn-sm bg-base-200 hover:bg-base-300 border-base-300 font-normal'
            onClick={() => handleApplyPreset('oneHandRight')}
          >
            {_('One-Hand (Right)')}
          </button>
          <button
            type='button'
            className='btn btn-sm bg-base-200 hover:bg-base-300 border-base-300 font-normal'
            onClick={() => handleApplyPreset('mangaRtl')}
          >
            {_('Manga (RTL)')}
          </button>
          <button
            type='button'
            className='btn btn-sm bg-base-200 hover:bg-base-300 border-base-300 font-normal'
            onClick={() => handleApplyPreset('vertical')}
          >
            {_('Vertical (Top / Bottom)')}
          </button>
          <button
            type='button'
            className='btn btn-sm bg-base-200 hover:bg-base-300 border-base-300 col-span-2 font-normal'
            onClick={() => handleApplyPreset('bothSides')}
          >
            {_('Both Sides Advance')}
          </button>
        </div>
      </div>

      {/* Interactive 3x3 Screen Grid */}
      <div className='space-y-2'>
        <div className='text-base-content/70 px-1 text-xs'>
          {_('Tap any cell to change its action. Applies to EPUB, PDF, Comics, and all formats.')}
        </div>
        <div
          className={clsx(
            'bg-base-200/70 border-base-300 mx-auto grid aspect-[9/14] w-full max-w-[280px] grid-cols-3 grid-rows-3 gap-1.5 rounded-2xl border p-2',
            !config.enabled && 'opacity-50',
          )}
        >
          {TAP_ZONE_KEYS.map((zoneKey) => {
            const action = config.zones[zoneKey] ?? 'none';
            return (
              <div
                key={zoneKey}
                className={clsx(
                  'relative flex flex-col items-center justify-center rounded-xl border p-1.5 text-center transition-colors',
                  ACTION_BADGE_CLASSES[action],
                )}
              >
                <span className='pointer-events-none text-xs font-medium leading-tight'>
                  {actionLabels[action]}
                </span>
                <select
                  aria-label={zoneKey}
                  value={action}
                  onChange={(e) => handleSelectZoneAction(zoneKey, e.target.value as TapZoneAction)}
                  className='bg-base-100 text-base-content absolute inset-0 h-full w-full cursor-pointer opacity-0'
                >
                  {TAP_ZONE_ACTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {actionLabels[opt]}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default TapZonesSettings;
