import clsx from 'clsx';
import React, { useEffect, useMemo, useState } from 'react';

import {
  CJK_EXCLUDE_PATTENS,
  CJK_FONTS_PATTENS,
  CJK_SANS_SERIF_FONTS,
  CJK_SERIF_FONTS,
  IOS_FONTS,
  LINUX_FONTS,
  MACOS_FONTS,
  MONOSPACE_FONTS,
  SANS_SERIF_FONTS,
  SERIF_FONTS,
  WINDOWS_FONTS,
} from '@/services/constants';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { getFontNameFamily, useFontPreviews } from '@/hooks/useFontPreviews';
import { useCustomFontStore } from '@/store/customFontStore';
import { getOSPlatform, isCJKEnv } from '@/utils/misc';
import { getSysFontsList } from '@/utils/bridge';
import { isCJKStr } from '@/utils/lang';
import { filterNonFreeFonts } from '@/utils/nonFreeFonts';
import { isTauriAppPlatform } from '@/services/environment';
import { useResetViewSettings } from '@/hooks/useResetSettings';
import { saveSysSettings, saveViewSettings } from '@/helpers/settings';
import { mountAdditionalFonts } from '@/styles/fonts';
import type { ViewSettings } from '@/types/book';
import { SettingsPanelPanelProp } from './SettingsDialog';
import {
  BoxedList,
  NavigationRow,
  SettingLabel,
  SettingsRow,
  SettingsSelect,
  SettingsSwitchRow,
} from './primitives';
import NumberInput from './NumberInput';
import FontDropdown from './FontDropDown';
import FallbackFonts from './FallbackFonts';
import CustomFonts from './CustomFonts';

const genCJKFontsList = (sysFonts: string[]) => {
  return Array.from(new Set([...sysFonts, ...CJK_SERIF_FONTS, ...CJK_SANS_SERIF_FONTS]))
    .filter((font) => CJK_FONTS_PATTENS.test(font) || isCJKStr(font))
    .filter((font) => !CJK_EXCLUDE_PATTENS.test(font))
    .sort((a, b) => a.localeCompare(b));
};

const isSymbolicFontName = (font: string) =>
  /emoji|icons|symbol|dingbats|ornaments|webdings|wingdings|miuiex/i.test(font);

interface FontFaceProps {
  className?: string;
  family: string;
  label: string;
  options: string[];
  moreOptions?: string[];
  selected: string;
  onSelect: (option: string) => void;
  override?: React.ComponentProps<typeof FontDropdown>['override'];
  'data-setting-id'?: string;
}

const handleFontFaceFont = (option: string, family: string) => {
  return getFontNameFamily(option, family);
};

const FontFace = ({
  className,
  family,
  label,
  options,
  moreOptions,
  selected,
  onSelect,
  override,
  'data-setting-id': settingId,
}: FontFaceProps) => {
  const _ = useTranslation();
  return (
    <div
      className={clsx('flex h-14 items-center justify-between pe-4', className)}
      data-setting-id={settingId}
    >
      <SettingLabel className='min-w-10'>{label}</SettingLabel>
      <FontDropdown
        family={family}
        options={options.map((option) => ({ option, label: _(option) }))}
        moreOptions={moreOptions?.map((option) => ({ option, label: option })) ?? []}
        selected={selected}
        onSelect={onSelect}
        onGetFontFamily={handleFontFaceFont}
        override={override}
      />
    </div>
  );
};

const FontPanel: React.FC<SettingsPanelPanelProp> = ({ bookKey, onRegisterReset }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { bookKeys, getView, getViewSettings, recreateViewer } = useReaderStore();
  const { settings, fontPanelView, setFontPanelView } = useSettingsStore();
  const { fonts: allCustomFonts, folderFonts, getFontFamilies } = useCustomFontStore();
  const viewSettings = getViewSettings(bookKey) || settings.globalViewSettings;
  const view = getView(bookKey);
  const hasCJKFont = isCJKEnv() || !!view?.language.isCJK;

  const fontFamilyOptions = [
    {
      option: 'Serif',
      label: _('Serif Font'),
    },
    {
      option: 'Sans-serif',
      label: _('Sans-Serif Font'),
    },
    {
      option: 'Monospace',
      label: _('Monospace Font'),
    },
  ];

  const fontWeightOptions = [
    { value: '100', label: `100 — ${_('Thin')}` },
    { value: '200', label: `200 — ${_('Extra Light')}` },
    { value: '300', label: `300 — ${_('Light')}` },
    { value: '400', label: `400 — ${_('Normal')}` },
    { value: '500', label: `500 — ${_('Medium')}` },
    { value: '600', label: `600 — ${_('Semi Bold')}` },
    { value: '700', label: `700 — ${_('Bold')}` },
    { value: '800', label: `800 — ${_('Extra Bold')}` },
    { value: '900', label: `900 — ${_('Heavy')}` },
  ];

  const osPlatform = getOSPlatform();
  let defaultSysFonts: string[] = [];
  switch (osPlatform) {
    case 'macos':
      defaultSysFonts = MACOS_FONTS;
      break;
    case 'windows':
      defaultSysFonts = WINDOWS_FONTS;
      break;
    case 'linux':
      defaultSysFonts = LINUX_FONTS;
      break;
    case 'ios':
      defaultSysFonts = IOS_FONTS;
      break;
    case 'android':
      defaultSysFonts = [];
      break;
    default:
      break;
  }
  const [sysFonts, setSysFonts] = useState<string[]>(defaultSysFonts);
  const [defaultFont, setDefaultFont] = useState(viewSettings.defaultFont);
  const [defaultFontSize, setDefaultFontSize] = useState(viewSettings.defaultFontSize);
  const [minFontSize, setMinFontSize] = useState(viewSettings.minimumFontSize);
  const [overrideFont, setOverrideFont] = useState(viewSettings.overrideFont);
  const [defaultCJKFont, setDefaultCJKFont] = useState(viewSettings.defaultCJKFont);
  const [fallbackFonts, setFallbackFonts] = useState(viewSettings.fallbackFonts ?? []);
  const [serifFont, setSerifFont] = useState(viewSettings.serifFont);
  const [sansSerifFont, setSansSerifFont] = useState(viewSettings.sansSerifFont);
  const [monospaceFont, setMonospaceFont] = useState(viewSettings.monospaceFont);
  const [ignorePublisherFonts, setIgnorePublisherFonts] = useState(
    viewSettings.ignorePublisherFonts ?? [],
  );
  const [fontWeight, setFontWeight] = useState(viewSettings.fontWeight);
  const [uiFont, setUiFont] = useState(settings.uiFont || 'default');
  const [textThickness, setTextThickness] = useState(viewSettings.textThickness);

  const [customFonts, setCustomFonts] = useState<string[]>(getFontFamilies());
  const CJKFonts = useMemo(
    () => genCJKFontsList([...customFonts, ...sysFonts]),
    [customFonts, sysFonts],
  );

  const resetToDefaults = useResetViewSettings();

  const handleFallbackFonts = async (fonts: string[]) => {
    setFallbackFonts(fonts);
    const hasFallback = (key: string) => !!getViewSettings(key)?.fallbackFonts?.length;
    const without = bookKeys.filter((key) => !hasFallback(key));
    await saveViewSettings(envConfig, bookKey, 'fallbackFonts', fonts);
    // A book's own font lists take them from when it is laid out (addFallbackFonts).
    for (const key of without) if (hasFallback(key)) recreateViewer(envConfig, key);
  };

  const handleTextThickness = (value: number) => {
    setTextThickness(value);
    saveViewSettings(envConfig, bookKey, 'textThickness', value);
  };

  const handleReset = () => {
    resetToDefaults({
      defaultFont: setDefaultFont,
      defaultFontSize: setDefaultFontSize,
      minimumFontSize: setMinFontSize,
      overrideFont: setOverrideFont,
      defaultCJKFont: setDefaultCJKFont,
      fallbackFonts: handleFallbackFonts,
      serifFont: setSerifFont,
      sansSerifFont: setSansSerifFont,
      monospaceFont: setMonospaceFont,
      ignorePublisherFonts: setIgnorePublisherFonts,
      fontWeight: setFontWeight,
      textThickness: handleTextThickness,
    });
    setUiFont('default');
    void saveSysSettings(envConfig, 'uiFont', '');
  };

  const handleManageCustomFonts = () => {
    setFontPanelView('custom-fonts');
  };

  const handleBackToMain = () => {
    setFontPanelView('main-fonts');
  };

  useEffect(() => {
    onRegisterReset(handleReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService]);

  useEffect(() => {
    setCustomFonts(getFontFamilies());
  }, [allCustomFonts, folderFonts, getFontFamilies]);

  useEffect(() => {
    setSerifFont(viewSettings.serifFont);
    setSansSerifFont(viewSettings.sansSerifFont);
    setMonospaceFont(viewSettings.monospaceFont);
    setDefaultCJKFont(viewSettings.defaultCJKFont);
  }, [
    viewSettings.serifFont,
    viewSettings.sansSerifFont,
    viewSettings.monospaceFont,
    viewSettings.defaultCJKFont,
  ]);

  // The lists show each font in its own letters.
  useEffect(() => {
    mountAdditionalFonts(document);
  }, []);
  useFontPreviews();

  useEffect(() => {
    if (isTauriAppPlatform() && appService && !appService.isAndroidApp) {
      getSysFontsList().then((res) => {
        if (res.error || Object.keys(res.fonts).length === 0) {
          console.error('Failed to get system fonts list:', res.error);
          return;
        }
        const processedFonts: string[] = [];
        Object.entries(res.fonts).forEach(([fontName, fontFamily]) => {
          if (!fontName || isSymbolicFontName(fontName)) return;

          const fontsInFamily = Object.entries(res.fonts).filter(
            ([_, family]) => family === fontFamily,
          );

          if (fontsInFamily.length === 1) {
            processedFonts.push(fontFamily);
          } else {
            processedFonts.push(fontName);
          }
        });
        setSysFonts([...new Set(processedFonts)].sort((a, b) => a.localeCompare(b)));
      });
    }
  }, [appService]);

  useEffect(() => {
    if (defaultFont === viewSettings.defaultFont) return;
    saveViewSettings(envConfig, bookKey, 'defaultFont', defaultFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultFont]);

  useEffect(() => {
    if (defaultCJKFont === viewSettings.defaultCJKFont) return;
    saveViewSettings(envConfig, bookKey, 'defaultCJKFont', defaultCJKFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultCJKFont]);

  useEffect(() => {
    if (defaultFontSize === viewSettings.defaultFontSize) return;
    saveViewSettings(envConfig, bookKey, 'defaultFontSize', defaultFontSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultFontSize]);

  useEffect(() => {
    if (minFontSize === viewSettings.minimumFontSize) return;
    saveViewSettings(envConfig, bookKey, 'minimumFontSize', minFontSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minFontSize]);

  useEffect(() => {
    if (fontWeight === viewSettings.fontWeight) return;
    saveViewSettings(envConfig, bookKey, 'fontWeight', fontWeight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontWeight]);

  useEffect(() => {
    if (serifFont === viewSettings.serifFont) return;
    saveViewSettings(envConfig, bookKey, 'serifFont', serifFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serifFont]);

  useEffect(() => {
    if (sansSerifFont === viewSettings.sansSerifFont) return;
    saveViewSettings(envConfig, bookKey, 'sansSerifFont', sansSerifFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sansSerifFont]);

  useEffect(() => {
    if (monospaceFont === viewSettings.monospaceFont) return;
    saveViewSettings(envConfig, bookKey, 'monospaceFont', monospaceFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monospaceFont]);

  useEffect(() => {
    if (ignorePublisherFonts === viewSettings.ignorePublisherFonts) return;
    saveViewSettings(envConfig, bookKey, 'ignorePublisherFonts', ignorePublisherFonts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ignorePublisherFonts]);

  useEffect(() => {
    if (overrideFont === viewSettings.overrideFont) return;
    saveViewSettings(envConfig, bookKey, 'overrideFont', overrideFont);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overrideFont]);

  const handleFontFamilyFont = (option: string) => {
    switch (option) {
      case 'Serif':
        return `'${serifFont}', serif`;
      case 'Sans-serif':
        return `'${sansSerifFont}', sans-serif`;
      case 'Monospace':
        return `'${monospaceFont}', monospace`;
      default:
        return '';
    }
  };

  // The panel's Override Book Font covers every category, so it locks these on.
  const overrideCategory = (family: ViewSettings['ignorePublisherFonts'][number]) => ({
    checked: overrideFont || ignorePublisherFonts.includes(family),
    disabled: overrideFont,
    onToggle: () =>
      setIgnorePublisherFonts((families) =>
        families.includes(family) ? families.filter((f) => f !== family) : [...families, family],
      ),
  });

  const handleSelectUiFont = (next: string) => {
    const normalized = next === 'default' ? '' : next;
    setUiFont(next);
    void saveSysSettings(envConfig, 'uiFont', normalized);
  };

  const previewFontFamily = handleFontFamilyFont(defaultFont) || `'${serifFont}', serif`;
  const previewFontSize = Math.max(12, Math.min(36, defaultFontSize || 16));

  if (fontPanelView === 'custom-fonts') {
    return (
      <div className='my-4 w-full'>
        <CustomFonts bookKey={bookKey} onBack={handleBackToMain} hasCJKFont={hasCJKFont} />
      </div>
    );
  }

  return (
    <div className='my-4 w-full space-y-6'>
      {/* Live Typography Preview */}
      <BoxedList title={_('Preview')}>
        <div className='px-4 py-4'>
          <p
            className='text-base-content leading-relaxed transition-all'
            style={{
              fontFamily: previewFontFamily,
              fontSize: `${previewFontSize}px`,
              fontWeight: fontWeight || 400,
            }}
          >
            {_(
              'The quick brown fox jumps over the lazy dog. Reading should feel effortless, clear, and comfortable on every screen.',
            )}
          </p>
          <p
            className='text-base-content/75 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'
            style={{ fontFamily: previewFontFamily }}
          >
            <em>{_('Italic sample')}</em>
            <strong>{_('Bold sample')}</strong>
            <code style={{ fontFamily: `'${monospaceFont}', monospace` }}>
              {_('Monospace sample')}
            </code>
          </p>
        </div>
      </BoxedList>

      {/* Typography: Size & Weight */}
      <BoxedList title={_('Typography')}>
        <NumberInput
          label={_('Default Font Size')}
          value={defaultFontSize}
          onChange={setDefaultFontSize}
          min={minFontSize}
          max={120}
          data-setting-id='settings.font.defaultFontSize'
        />
        <NumberInput
          label={_('Minimum Font Size')}
          value={minFontSize}
          onChange={setMinFontSize}
          min={1}
          max={120}
          data-setting-id='settings.font.minimumFontSize'
        />
        <SettingsRow label={_('Font Weight')} data-setting-id='settings.font.fontWeight'>
          <SettingsSelect
            ariaLabel={_('Font Weight')}
            value={String(fontWeight || 400)}
            onChange={(e) => setFontWeight(Number(e.target.value))}
            options={fontWeightOptions}
          />
        </SettingsRow>
      </BoxedList>

      {/* Book Reading Fonts */}
      <BoxedList title={_('Book Font')}>
        <SettingsSwitchRow
          label={_('Override Book Font')}
          description={_('Use your chosen font instead of the publisher font')}
          checked={overrideFont}
          onChange={() => setOverrideFont(!overrideFont)}
          data-setting-id='settings.font.overrideBookFont'
        />
        <NumberInput
          label={_('Extra Thickness')}
          value={textThickness}
          onChange={handleTextThickness}
          min={0}
          max={10}
          data-setting-id='settings.font.textThickness'
        />
        <SettingsRow label={_('Font Category')} data-setting-id='settings.font.defaultFont'>
          <FontDropdown
            options={fontFamilyOptions}
            selected={defaultFont}
            onSelect={setDefaultFont}
            onGetFontFamily={handleFontFamilyFont}
          />
        </SettingsRow>
        {/* The faces live in one child so the card's divider only separates
            them from the category above. */}
        <div>
          <FontFace
            family='serif'
            label={_('Serif Font')}
            options={[
              ...customFonts,
              ...SERIF_FONTS.filter(filterNonFreeFonts),
              ...CJK_SERIF_FONTS,
            ]}
            moreOptions={sysFonts}
            selected={serifFont}
            onSelect={setSerifFont}
            override={overrideCategory('serif')}
            data-setting-id='settings.font.serifFont'
          />
          <FontFace
            family='sans-serif'
            label={_('Sans-Serif Font')}
            options={[
              ...customFonts,
              ...SANS_SERIF_FONTS.filter(filterNonFreeFonts),
              ...CJK_SANS_SERIF_FONTS,
            ]}
            moreOptions={sysFonts}
            selected={sansSerifFont}
            onSelect={setSansSerifFont}
            override={overrideCategory('sans-serif')}
            data-setting-id='settings.font.sansSerifFont'
          />
          <FontFace
            family='monospace'
            label={_('Monospace Font')}
            options={[...customFonts, ...MONOSPACE_FONTS]}
            moreOptions={sysFonts}
            selected={monospaceFont}
            onSelect={setMonospaceFont}
            override={overrideCategory('monospace')}
            data-setting-id='settings.font.monospaceFont'
          />
        </div>
      </BoxedList>

      {/* App Interface Font (separate from book reading fonts) */}
      <BoxedList title={_('App Interface Font')}>
        <div className='flex h-14 items-center justify-between pe-4'>
          <SettingLabel className='min-w-10'>{_('Interface Font')}</SettingLabel>
          <FontDropdown
            family='sans-serif'
            options={[
              { option: 'default', label: _('Default (System)') },
              ...Array.from(
                new Set([
                  ...customFonts,
                  ...SANS_SERIF_FONTS.filter(filterNonFreeFonts),
                  ...SERIF_FONTS.filter(filterNonFreeFonts),
                  ...MONOSPACE_FONTS,
                ]),
              ).map((option) => ({ option, label: _(option) })),
            ]}
            moreOptions={sysFonts.map((option) => ({ option, label: option }))}
            selected={uiFont}
            onSelect={handleSelectUiFont}
            onGetFontFamily={(option, family) =>
              option === 'default' ? '' : handleFontFaceFont(option, family)
            }
          />
        </div>
      </BoxedList>

      <BoxedList title={_('Custom Fonts')} data-setting-id='settings.font.fonts'>
        <NavigationRow title={_('Manage Fonts')} onClick={handleManageCustomFonts} />
      </BoxedList>

      {hasCJKFont && (
        <BoxedList title={_('CJK Font')}>
          <FontFace
            family='serif'
            label={_('CJK Font')}
            // Custom Fonts can set one whose name doesn't tell that it is a CJK font.
            options={[...new Set([...CJKFonts, defaultCJKFont])]}
            selected={defaultCJKFont}
            onSelect={setDefaultCJKFont}
            data-setting-id='settings.font.cjkFont'
          />
          <FallbackFonts
            fonts={fallbackFonts}
            options={[...new Set([...customFonts, ...CJKFonts])]}
            moreOptions={sysFonts}
            onChange={handleFallbackFonts}
          />
        </BoxedList>
      )}

      <div className='flex justify-end px-1'>
        <button
          type='button'
          onClick={handleReset}
          className='btn btn-ghost btn-sm text-base-content/70 hover:text-error min-h-9 font-normal'
        >
          {_('Reset Settings')}
        </button>
      </div>
    </div>
  );
};

export default FontPanel;
