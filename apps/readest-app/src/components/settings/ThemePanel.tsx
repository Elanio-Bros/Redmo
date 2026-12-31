import React, { useState, useEffect, useRef } from 'react';
import { FiDownload, FiUpload } from 'react-icons/fi';
import {
  applyCustomTheme,
  CustomTheme,
  customThemeToTheme,
  Theme,
  themes,
  ThemeScope,
} from '@/styles/themes';
import { useEnv } from '@/context/EnvContext';
import { useThemeStore } from '@/store/themeStore';
import { resolveThemeIsDarkMode } from '@/utils/ambientLight';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useResetViewSettings } from '@/hooks/useResetSettings';
import { useCustomTextureStore } from '@/store/customTextureStore';
import { queueReplicaBinaryUpload } from '@/services/sync/replicaBinaryUpload';
import {
  BackgroundTextureScope,
  getBackgroundTextureSettings,
  getLibraryViewSettings,
  saveSysSettings,
  saveViewSettings,
} from '@/helpers/settings';
import { useBackgroundTexture } from '@/hooks/useBackgroundTexture';
import { useEinkMode } from '@/hooks/useEinkMode';
import { useEinkRefreshSupported } from '@/hooks/useEinkRefreshSupported';
import { applyPageTurnAttributes } from '@/app/reader/hooks/useCapturedTurn';
import { manageSyntaxHighlighting } from '@/utils/highlightjs';
import { refreshViewDialogueHighlight } from '@/utils/dialogueHighlight';
import { SettingsPanelPanelProp } from './SettingsDialog';
import { useFileSelector } from '@/hooks/useFileSelector';
import { PREDEFINED_TEXTURES } from '@/styles/textures';
import { useAtmosphereStore } from '@/store/atmosphereStore';
import { DefaultHighlightColor, HighlightColor, UserHighlightColor } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import clsx from 'clsx';
import {
  BoxedList,
  NavigationRow,
  ScopeSwitch,
  SectionTitle,
  SettingsRow,
  SettingsSelect,
  SettingsSwitchRow,
} from './primitives';
import NumberInput from './NumberInput';
import SubPageHeader from './SubPageHeader';
import { HIGHLIGHT_COLOR_HEX } from '@/services/constants';
import ThemeEditor from './theme/ThemeEditor';
import ThemeModeSelector from './theme/ThemeModeSelector';
import ThemeColorSelector from './theme/ThemeColorSelector';
import BackgroundTextureSelector from './theme/BackgroundTextureSelector';
import HighlightColorsEditor from './theme/HighlightColorsEditor';
import CodeHighlightingSettings from './theme/CodeHighlightingSettings';
import DialogueHighlightSettings from './theme/DialogueHighlightSettings';
import ReadingRulerSettings from './theme/ReadingRulerSettings';
import MiscPanel from './MiscPanel';

type ThemeSubPage =
  | null
  | 'background-texture'
  | 'highlight-colors'
  | 'reading-ruler'
  | 'dialogue-highlight'
  | 'code-highlighting'
  | 'custom-css';

const ThemePanel: React.FC<SettingsPanelPanelProp> = ({ bookKey, onRegisterReset }) => {
  const _ = useTranslation();
  const {
    systemIsDarkMode,
    ambientIsDarkMode,
    getScopedTheme,
    setScopedThemeMode,
    setScopedThemeColor,
    resetThemeScopes,
    saveCustomTheme,
  } = useThemeStore();
  const { envConfig, appService } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { getView, getViewSettings } = useReaderStore();
  const viewSettings = getViewSettings(bookKey) || settings.globalViewSettings;
  const isPDF =
    !!bookKey && useBookDataStore.getState().getBookData(bookKey)?.book?.format === 'PDF';

  // The Background Image picker edits one of two scopes (issue #5306): the
  // library's own texture (#4743 fields, per-field fallback to reader/global)
  // or the reader's. The scope defaults to the page the dialog was opened
  // from but is switchable in place, so either can be edited from anywhere.
  const isLibraryContext = !bookKey;
  const [textureScope, setTextureScope] = useState<BackgroundTextureScope>(
    isLibraryContext ? 'library' : 'reader',
  );
  // Theme Mode and Theme Color share one scope switch (issue #5945): picking
  // a value here is what decouples the library from the reader, so the two
  // halves of "the theme" must never be editable for different pages at once.
  const [themeScope, setThemeScope] = useState<ThemeScope>(isLibraryContext ? 'library' : 'reader');
  const { themeMode, themeColor } = getScopedTheme(themeScope);
  // Swatches preview the scope being EDITED, which is not always the scope
  // on screen — picking a library color from inside a dark reader has to
  // show the library's light swatches.
  const scopedIsDarkMode = resolveThemeIsDarkMode(themeMode, systemIsDarkMode, ambientIsDarkMode);

  const currentBackground = getBackgroundTextureSettings(
    textureScope,
    settings,
    bookKey ? viewSettings : undefined,
  );
  const currentTextureId = currentBackground.backgroundTextureId;
  const currentBackgroundOpacity = currentBackground.backgroundOpacity;
  const currentBackgroundSize = currentBackground.backgroundSize;

  const [invertImgColorInDark, setInvertImgColorInDark] = useState(
    viewSettings.invertImgColorInDark,
  );
  const [dimImagesInDark, setDimImagesInDark] = useState(!!viewSettings.dimImagesInDark);
  const [applyThemeToPDF, setApplyThemeToPDF] = useState(!!viewSettings.applyThemeToPDF);
  const [transparentImageBackground, setTransparentImageBackground] = useState(
    !!viewSettings.transparentImageBackground,
  );
  const [blueLightFilter, setBlueLightFilter] = useState(viewSettings.blueLightFilter ?? 0);
  const [readerBrightness, setReaderBrightness] = useState(viewSettings.readerBrightness ?? 100);
  const [contrast, setContrast] = useState(viewSettings.contrast ?? 100);
  const [readerSaturation, setReaderSaturation] = useState(viewSettings.readerSaturation ?? 100);
  const [themeTransferMessage, setThemeTransferMessage] = useState<string | null>(null);
  const themeImportInputRef = useRef<HTMLInputElement | null>(null);
  const [isEink, setIsEink] = useState(viewSettings.isEink);
  const [isColorEink, setIsColorEink] = useState(viewSettings.isColorEink);
  const [einkAutoRefreshInterval, setEinkAutoRefreshInterval] = useState(
    viewSettings.einkAutoRefreshInterval,
  );
  const [hideBookshelfPageButtons, setHideBookshelfPageButtons] = useState(
    settings.hideBookshelfPageButtons,
  );
  const einkRefreshSupported = useEinkRefreshSupported();
  const { applyEinkMode } = useEinkMode();
  const [activeSubPage, setActiveSubPage] = useState<ThemeSubPage>(null);
  const [editTheme, setEditTheme] = useState<CustomTheme | null>(null);
  const [customThemes, setCustomThemes] = useState<Theme[]>([]);
  const [showCustomThemeEditor, setShowCustomThemeEditor] = useState(false);
  const [overrideColor, setOverrideColor] = useState(viewSettings.overrideColor);
  const [codeHighlighting, setcodeHighlighting] = useState(viewSettings.codeHighlighting);
  const [codeLanguage, setCodeLanguage] = useState(viewSettings.codeLanguage);
  const [dialogueHighlight, setDialogueHighlight] = useState(viewSettings.dialogueHighlight);
  const [dialogueHighlightCustomColor, setDialogueHighlightCustomColor] = useState(
    viewSettings.dialogueHighlightCustomColor,
  );
  const [dialogueHighlightColor, setDialogueHighlightColor] = useState(
    viewSettings.dialogueHighlightColor,
  );
  const [dialogueHighlightTextColor, setDialogueHighlightTextColor] = useState(
    viewSettings.dialogueHighlightTextColor,
  );
  const [dialogueHighlightCustomTextColor, setDialogueHighlightCustomTextColor] = useState(
    viewSettings.dialogueHighlightCustomTextColor,
  );
  const [dialogueHighlightItalic, setDialogueHighlightItalic] = useState(
    viewSettings.dialogueHighlightItalic,
  );
  const [dialogueHighlightWeight, setDialogueHighlightWeight] = useState(
    viewSettings.dialogueHighlightWeight ?? 'normal',
  );
  const [selectedTextureId, setSelectedTextureId] = useState(currentTextureId);
  const [backgroundOpacity, setBackgroundOpacity] = useState(currentBackgroundOpacity);
  const [backgroundSize, setBackgroundSize] = useState(currentBackgroundSize);
  const [highlightOpacity, setHighlightOpacity] = useState(viewSettings.highlightOpacity ?? 0.3);
  const [customHighlightColors, setCustomHighlightColors] = useState(
    settings.globalReadSettings.customHighlightColors,
  );
  const [userHighlightColors, setUserHighlightColors] = useState<UserHighlightColor[]>(
    settings.globalReadSettings.userHighlightColors ?? [],
  );
  const [defaultHighlightLabels, setDefaultHighlightLabels] = useState<
    Partial<Record<DefaultHighlightColor, string>>
  >(settings.globalReadSettings.defaultHighlightLabels ?? {});

  const [readingRulerEnabled, setReadingRulerEnabled] = useState(viewSettings.readingRulerEnabled);
  const [readingRulerLines, setReadingRulerLines] = useState(viewSettings.readingRulerLines);
  const [readingRulerOpacity, setReadingRulerOpacity] = useState(viewSettings.readingRulerOpacity);
  const [readingRulerColor, setReadingRulerColor] = useState(viewSettings.readingRulerColor);
  const [readingRulerStyle, setReadingRulerStyle] = useState(
    viewSettings.readingRulerStyle ?? 'band',
  );
  const [readingRulerLineColor, setReadingRulerLineColor] = useState(
    viewSettings.readingRulerLineColor ?? '#808080',
  );
  const [readingRulerLineThickness, setReadingRulerLineThickness] = useState(
    viewSettings.readingRulerLineThickness ?? 2,
  );

  const {
    textures: customTextures,
    addTexture,
    loadTexture,
    removeTexture,
    loadCustomTextures,
    saveCustomTextures,
  } = useCustomTextureStore();
  const resetToDefaults = useResetViewSettings();
  const { selectFiles } = useFileSelector(appService, _);
  const { applyBackgroundTexture } = useBackgroundTexture();
  const { activate: activateAtmosphere, deactivate: deactivateAtmosphere } = useAtmosphereStore();

  const einkAutoRefreshIntervalOptions = [
    { value: '0', label: _('Off') },
    { value: '5', label: _('Every 5 pages') },
    { value: '10', label: _('Every 10 pages') },
    { value: '15', label: _('Every 15 pages') },
    { value: '20', label: _('Every 20 pages') },
  ];
  const currentInterval = String(einkAutoRefreshInterval);
  const einkAutoRefreshIntervalChoices = einkAutoRefreshIntervalOptions.some(
    (opt) => opt.value === currentInterval,
  )
    ? einkAutoRefreshIntervalOptions
    : [...einkAutoRefreshIntervalOptions, { value: currentInterval, label: currentInterval }];

  const handleReset = () => {
    resetToDefaults({
      overrideColor: setOverrideColor,
      invertImgColorInDark: setInvertImgColorInDark,
      dimImagesInDark: setDimImagesInDark,
      applyThemeToPDF: setApplyThemeToPDF,
      transparentImageBackground: setTransparentImageBackground,
      blueLightFilter: setBlueLightFilter,
      readerBrightness: setReaderBrightness,
      contrast: setContrast,
      readerSaturation: setReaderSaturation,
      isEink: setIsEink,
      isColorEink: setIsColorEink,
      einkAutoRefreshInterval: setEinkAutoRefreshInterval,
      highlightOpacity: setHighlightOpacity,
      codeHighlighting: setcodeHighlighting,
      codeLanguage: setCodeLanguage,
      dialogueHighlight: setDialogueHighlight,
      dialogueHighlightCustomColor: setDialogueHighlightCustomColor,
      dialogueHighlightColor: setDialogueHighlightColor,
      dialogueHighlightCustomTextColor: setDialogueHighlightCustomTextColor,
      dialogueHighlightTextColor: setDialogueHighlightTextColor,
      dialogueHighlightItalic: setDialogueHighlightItalic,
      dialogueHighlightWeight: setDialogueHighlightWeight,
      readingRulerEnabled: setReadingRulerEnabled,
      readingRulerLines: setReadingRulerLines,
      readingRulerOpacity: setReadingRulerOpacity,
      readingRulerStyle: setReadingRulerStyle,
      readingRulerLineColor: setReadingRulerLineColor,
      readingRulerLineThickness: setReadingRulerLineThickness,
    });
    resetThemeScopes();
    setHideBookshelfPageButtons(false);
    setSelectedTextureId('none');
    setBackgroundOpacity(0.6);
    setBackgroundSize('cover');
    setCustomHighlightColors(HIGHLIGHT_COLOR_HEX);
    setUserHighlightColors([]);
    setDefaultHighlightLabels({});
    deactivateAtmosphere();
  };

  const handleTextureSelect = (id: string) => {
    setSelectedTextureId(id);
    const isAnimated = PREDEFINED_TEXTURES.some((t) => t.id === id && t.animated);
    if (isAnimated) {
      activateAtmosphere();
    } else {
      deactivateAtmosphere();
    }
  };

  const handleScopeChange = (scope: BackgroundTextureScope) => {
    if (scope === textureScope) return;
    // Re-seed the editing state from the new scope's stored values; the
    // equality guards in the save effects keep this from writing anything,
    // and bypassing handleTextureSelect keeps atmosphere activation a
    // click-only side effect.
    const next = getBackgroundTextureSettings(scope, settings, bookKey ? viewSettings : undefined);
    setTextureScope(scope);
    setSelectedTextureId(next.backgroundTextureId);
    setBackgroundOpacity(next.backgroundOpacity);
    setBackgroundSize(next.backgroundSize);
  };

  useEffect(() => {
    onRegisterReset(handleReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadCustomTextures(envConfig);
  }, [loadCustomTextures, envConfig]);

  useEffect(() => {
    if (invertImgColorInDark === viewSettings.invertImgColorInDark) return;
    saveViewSettings(envConfig, bookKey, 'invertImgColorInDark', invertImgColorInDark);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invertImgColorInDark]);

  useEffect(() => {
    if (dimImagesInDark === !!viewSettings.dimImagesInDark) return;
    saveViewSettings(envConfig, bookKey, 'dimImagesInDark', dimImagesInDark);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimImagesInDark]);

  useEffect(() => {
    if (applyThemeToPDF === !!viewSettings.applyThemeToPDF) return;
    saveViewSettings(envConfig, bookKey, 'applyThemeToPDF', applyThemeToPDF);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyThemeToPDF]);

  useEffect(() => {
    if (transparentImageBackground === !!viewSettings.transparentImageBackground) return;
    saveViewSettings(envConfig, bookKey, 'transparentImageBackground', transparentImageBackground);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transparentImageBackground]);

  useEffect(() => {
    if (overrideColor === viewSettings.overrideColor) return;
    saveViewSettings(envConfig, bookKey, 'overrideColor', overrideColor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overrideColor]);

  useEffect(() => {
    if (blueLightFilter === (viewSettings.blueLightFilter ?? 0)) return;
    saveViewSettings(envConfig, bookKey, 'blueLightFilter', blueLightFilter, false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueLightFilter]);

  useEffect(() => {
    if (readerBrightness === (viewSettings.readerBrightness ?? 100)) return;
    saveViewSettings(envConfig, bookKey, 'readerBrightness', readerBrightness);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readerBrightness]);

  useEffect(() => {
    if (contrast === (viewSettings.contrast ?? 100)) return;
    saveViewSettings(envConfig, bookKey, 'contrast', contrast);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contrast]);

  useEffect(() => {
    if (readerSaturation === (viewSettings.readerSaturation ?? 100)) return;
    saveViewSettings(envConfig, bookKey, 'readerSaturation', readerSaturation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readerSaturation]);

  useEffect(() => {
    if (isEink === viewSettings.isEink) return;
    const saveEink = async () => {
      await saveViewSettings(envConfig, bookKey, 'isEink', isEink);
      const view = getView(bookKey);
      const vs = getViewSettings(bookKey);
      const isFixed = !!(bookKey && useBookDataStore.getState().getBookData(bookKey)?.isFixedLayout);
      if (view && vs) applyPageTurnAttributes(view, vs, isFixed);
    };
    void saveEink();
    if (isEink) {
      getView(bookKey)?.renderer.setAttribute('eink', '');
    } else {
      getView(bookKey)?.renderer.removeAttribute('eink');
    }
    applyEinkMode(isEink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEink]);

  useEffect(() => {
    if (isColorEink === viewSettings.isColorEink) return;
    saveViewSettings(envConfig, bookKey, 'isColorEink', isColorEink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isColorEink]);

  useEffect(() => {
    if (einkAutoRefreshInterval === viewSettings.einkAutoRefreshInterval) return;
    saveViewSettings(
      envConfig,
      bookKey,
      'einkAutoRefreshInterval',
      einkAutoRefreshInterval,
      false,
      false,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [einkAutoRefreshInterval]);

  useEffect(() => {
    if (hideBookshelfPageButtons === settings.hideBookshelfPageButtons) return;
    saveSysSettings(envConfig, 'hideBookshelfPageButtons', hideBookshelfPageButtons);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hideBookshelfPageButtons]);

  useEffect(() => {
    if (highlightOpacity === viewSettings.highlightOpacity) return;
    saveViewSettings(envConfig, bookKey, 'highlightOpacity', highlightOpacity);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightOpacity]);

  useEffect(() => {
    let update = false;
    if (codeHighlighting !== viewSettings.codeHighlighting) {
      saveViewSettings(envConfig, bookKey, 'codeHighlighting', codeHighlighting);
      update = true;
    }
    if (codeLanguage !== viewSettings.codeLanguage) {
      saveViewSettings(envConfig, bookKey, 'codeLanguage', codeLanguage);
      update = true;
    }
    if (!update) return;
    const view = getView(bookKey);
    if (!view) return;
    const docs = view.renderer.getContents();
    docs.forEach(({ doc }) => manageSyntaxHighlighting(doc, viewSettings));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeHighlighting, codeLanguage]);

  // Re-wrap dialogue marks in every view affected by the save: global
  // settings fan out to all open books via saveViewSettings, and the library
  // dialog carries an empty bookKey, so refreshing only the current view
  // would leave stale or missing spans elsewhere. Each view keeps its own
  // (possibly per-book) settings, hence the per-key lookup.
  const refreshDialogueMarks = () => {
    const { bookKeys, getView, getViewSettings } = useReaderStore.getState();
    const isGlobal = getViewSettings(bookKey)?.isGlobal ?? true;
    const keys = isGlobal ? bookKeys : bookKey ? [bookKey] : [];
    const { getConfig } = useBookDataStore.getState();
    const { getSearchNavState } = useSidebarStore.getState();
    keys.forEach((key) => {
      const vs = getViewSettings(key);
      const view = getView(key);
      if (!vs || !view) return;
      refreshViewDialogueHighlight(
        view,
        vs,
        getConfig(key)?.booknotes ?? [],
        getSearchNavState(key).searchResults,
      );
    });
  };

  useEffect(() => {
    if (dialogueHighlight === viewSettings.dialogueHighlight) return;
    // A global save reaches the open books one at a time; refresh once every
    // view has the new setting.
    saveViewSettings(envConfig, bookKey, 'dialogueHighlight', dialogueHighlight).then(
      refreshDialogueMarks,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogueHighlight]);

  useEffect(() => {
    // Capture before the saves below mutate viewSettings in place.
    const customTextColorChanged =
      dialogueHighlightCustomTextColor !== viewSettings.dialogueHighlightCustomTextColor;
    const weightChanged =
      dialogueHighlightWeight !== (viewSettings.dialogueHighlightWeight ?? 'normal');
    const saves: Promise<void>[] = [];
    if (weightChanged) {
      saves.push(
        saveViewSettings(envConfig, bookKey, 'dialogueHighlightWeight', dialogueHighlightWeight),
      );
    }
    if (dialogueHighlightCustomColor !== viewSettings.dialogueHighlightCustomColor) {
      saves.push(
        saveViewSettings(
          envConfig,
          bookKey,
          'dialogueHighlightCustomColor',
          dialogueHighlightCustomColor,
        ),
      );
    }
    if (dialogueHighlightColor !== viewSettings.dialogueHighlightColor) {
      saves.push(
        saveViewSettings(envConfig, bookKey, 'dialogueHighlightColor', dialogueHighlightColor),
      );
    }
    if (viewSettings.dialogueHighlightCustomTextColor !== dialogueHighlightCustomTextColor) {
      saves.push(
        saveViewSettings(
          envConfig,
          bookKey,
          'dialogueHighlightCustomTextColor',
          dialogueHighlightCustomTextColor,
        ),
      );
    }
    if (viewSettings.dialogueHighlightItalic !== dialogueHighlightItalic) {
      saves.push(
        saveViewSettings(envConfig, bookKey, 'dialogueHighlightItalic', dialogueHighlightItalic),
      );
    }
    if (viewSettings.dialogueHighlightTextColor !== dialogueHighlightTextColor) {
      saves.push(
        saveViewSettings(
          envConfig,
          bookKey,
          'dialogueHighlightTextColor',
          dialogueHighlightTextColor,
        ),
      );
    }
    // Recoloring is pure CSS (getStyles reads these fields), so the saved
    // viewSettings refresh via saveViewSettings -> setStyles is enough when
    // the background is on and spans are guaranteed present. With the
    // background off, spans may not exist yet (text color or weight just
    // enabled marking), so re-wrap on those transitions, not on every
    // color-picker tick, since each run clears and rewrites every document.
    // Wait for every save so each open book has the new settings first.
    if (!dialogueHighlight && (customTextColorChanged || weightChanged)) {
      Promise.all(saves).then(refreshDialogueMarks);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    dialogueHighlightCustomColor,
    dialogueHighlightColor,
    dialogueHighlightCustomTextColor,
    dialogueHighlightTextColor,
    dialogueHighlightItalic,
    dialogueHighlightWeight,
  ]);

  useEffect(() => {
    if (selectedTextureId === currentTextureId) return;
    if (textureScope === 'library') {
      saveSysSettings(envConfig, 'libraryBackgroundTextureId', selectedTextureId);
    } else {
      saveViewSettings(envConfig, bookKey, 'backgroundTextureId', selectedTextureId);
    }
    applyPageBackgroundTexture();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTextureId]);

  useEffect(() => {
    if (backgroundOpacity === currentBackgroundOpacity) return;
    if (textureScope === 'library') {
      saveSysSettings(envConfig, 'libraryBackgroundOpacity', backgroundOpacity);
    } else {
      saveViewSettings(envConfig, bookKey, 'backgroundOpacity', backgroundOpacity);
    }
    applyPageBackgroundTexture();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backgroundOpacity]);

  useEffect(() => {
    if (backgroundSize === currentBackgroundSize) return;
    if (textureScope === 'library') {
      saveSysSettings(envConfig, 'libraryBackgroundSize', backgroundSize);
    } else {
      saveViewSettings(envConfig, bookKey, 'backgroundSize', backgroundSize);
    }
    applyPageBackgroundTexture();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backgroundSize]);

  useEffect(() => {
    if (readingRulerEnabled === viewSettings.readingRulerEnabled) return;
    saveViewSettings(envConfig, bookKey, 'readingRulerEnabled', readingRulerEnabled, false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerEnabled]);

  useEffect(() => {
    if (readingRulerLines === viewSettings.readingRulerLines) return;
    saveViewSettings(envConfig, bookKey, 'readingRulerLines', readingRulerLines, false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerLines]);

  useEffect(() => {
    if (readingRulerOpacity === viewSettings.readingRulerOpacity) return;
    saveViewSettings(envConfig, bookKey, 'readingRulerOpacity', readingRulerOpacity, false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerOpacity]);

  useEffect(() => {
    if (readingRulerColor === viewSettings.readingRulerColor) return;
    saveViewSettings(envConfig, bookKey, 'readingRulerColor', readingRulerColor, false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerColor]);

  useEffect(() => {
    if (readingRulerStyle === (viewSettings.readingRulerStyle ?? 'band')) return;
    saveViewSettings(envConfig, bookKey, 'readingRulerStyle', readingRulerStyle, false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerStyle]);

  useEffect(() => {
    if (readingRulerLineColor === (viewSettings.readingRulerLineColor ?? '#808080')) return;
    saveViewSettings(
      envConfig,
      bookKey,
      'readingRulerLineColor',
      readingRulerLineColor,
      false,
      false,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerLineColor]);

  useEffect(() => {
    if (readingRulerLineThickness === (viewSettings.readingRulerLineThickness ?? 2)) return;
    saveViewSettings(
      envConfig,
      bookKey,
      'readingRulerLineThickness',
      readingRulerLineThickness,
      false,
      false,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingRulerLineThickness]);

  // Re-apply the CURRENT page's resolved texture rather than the edited
  // values: editing the other page's scope must not repaint this page (the
  // shared #background-texture style element belongs to the mounted page,
  // #4743). When the library still inherits the reader value, its resolved
  // look follows reader edits live, which getLibraryViewSettings captures.
  const applyPageBackgroundTexture = () => {
    if (isLibraryContext) {
      applyBackgroundTexture(
        envConfig,
        getLibraryViewSettings(useSettingsStore.getState().settings),
      );
    } else if (textureScope === 'reader') {
      applyBackgroundTexture(envConfig, {
        ...viewSettings,
        backgroundTextureId: selectedTextureId,
        backgroundOpacity,
        backgroundSize,
      });
    }
  };

  useEffect(() => {
    const customThemes = settings.globalReadSettings.customThemes ?? [];
    setCustomThemes(customThemes.map(customThemeToTheme));
  }, [settings]);

  const handleSaveCustomTheme = (customTheme: CustomTheme) => {
    applyCustomTheme(customTheme);
    saveCustomTheme(envConfig, settings, customTheme);
    setSettings({ ...settings });
    setScopedThemeColor(themeScope, customTheme.name);
    setShowCustomThemeEditor(false);
  };

  const handleDeleteCustomTheme = (customTheme: CustomTheme) => {
    saveCustomTheme(envConfig, settings, customTheme, true);
    setSettings({ ...settings });
    setScopedThemeColor(themeScope, 'default');
    setShowCustomThemeEditor(false);
  };

  const handleEditTheme = (name: string) => {
    const customTheme = settings.globalReadSettings.customThemes.find((t) => t.name === name);
    if (customTheme) {
      setEditTheme(customTheme);
      setShowCustomThemeEditor(true);
    }
  };

  const handleExportCustomThemes = async () => {
    const list = settings.globalReadSettings.customThemes ?? [];
    if (list.length === 0) return;
    const filename = 'readest-themes.json';
    const content = JSON.stringify(list, null, 2);
    if (appService?.saveFile) {
      const saved = await appService.saveFile(filename, content, { mimeType: 'application/json' });
      if (saved) {
        setThemeTransferMessage(_('Themes exported'));
        setTimeout(() => setThemeTransferMessage(null), 2500);
      }
      return;
    }
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setThemeTransferMessage(_('Themes exported'));
    setTimeout(() => setThemeTransferMessage(null), 2500);
  };

  const handleImportCustomThemes = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
      let imported = 0;
      for (const item of items) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as CustomTheme).name === 'string' &&
          typeof (item as CustomTheme).label === 'string' &&
          (item as CustomTheme).colors?.light?.bg &&
          (item as CustomTheme).colors?.light?.fg &&
          (item as CustomTheme).colors?.light?.primary &&
          (item as CustomTheme).colors?.dark?.bg &&
          (item as CustomTheme).colors?.dark?.fg &&
          (item as CustomTheme).colors?.dark?.primary
        ) {
          const ct = item as CustomTheme;
          applyCustomTheme(ct);
          saveCustomTheme(envConfig, settings, ct);
          imported++;
        }
      }
      if (imported > 0) {
        setSettings({ ...settings });
        setThemeTransferMessage(_('Imported {{count}} themes', { count: imported }));
      } else {
        setThemeTransferMessage(_('No valid themes found in file'));
      }
    } catch {
      setThemeTransferMessage(_('Invalid JSON file'));
    }
    setTimeout(() => setThemeTransferMessage(null), 3000);
  };

  const handleImportImage = () => {
    selectFiles({ type: 'images', multiple: true }).then(async (result) => {
      if (result.error || result.files.length === 0) return;
      for (const selectedFile of result.files) {
        const textureInfo = await appService?.importImage(selectedFile.path || selectedFile.file);
        if (!textureInfo) continue;

        const customTexture = addTexture(textureInfo.path, {
          name: textureInfo.name,
          contentId: textureInfo.contentId,
          bundleDir: textureInfo.bundleDir,
          byteSize: textureInfo.byteSize,
        });
        // Save before the next await: a sync pull reloads the store from
        // settings and can land mid-import, dropping unsaved images (#7671).
        saveCustomTextures(envConfig);
        if (customTexture && !customTexture.error) {
          await loadTexture(envConfig, customTexture.id);
          if (appService) void queueReplicaBinaryUpload('texture', customTexture, appService);
        }
      }
    });
  };

  const handleDeleteCustomTexture = (textureId: string) => {
    const texture = customTextures.find((t) => t.id === textureId);
    if (removeTexture(textureId) && texture) appService?.deleteImage(texture);
    const updatedTextures = customTextures.filter((t) => t.id !== textureId);

    settings.customTextures = updatedTextures;
    setSettings(settings);

    if (selectedTextureId === textureId) {
      setSelectedTextureId('none');
    }
    saveCustomTextures(envConfig);
  };

  const saveHighlightSettings = (patch: Partial<SystemSettings['globalReadSettings']>) => {
    const { settings: current } = useSettingsStore.getState();
    // Account sync publishes when the settings reference changes.
    const next = {
      ...current,
      globalReadSettings: { ...current.globalReadSettings, ...patch },
    };
    setSettings(next);
    void saveSettings(envConfig, next);
  };

  const handleCustomHighlightColorsChange = (colors: Record<HighlightColor, string>) => {
    setCustomHighlightColors(colors);
    saveHighlightSettings({ customHighlightColors: colors });
  };

  const handleUserHighlightColorsChange = (colors: UserHighlightColor[]) => {
    setUserHighlightColors(colors);
    saveHighlightSettings({ userHighlightColors: colors });
  };

  const handleDefaultHighlightLabelsChange = (
    labels: Partial<Record<DefaultHighlightColor, string>>,
  ) => {
    setDefaultHighlightLabels(labels);
    saveHighlightSettings({ defaultHighlightLabels: labels });
  };

  const getActiveTextureLabel = () => {
    if (!selectedTextureId || selectedTextureId === 'none') return _('None');
    const predefined = PREDEFINED_TEXTURES.find((t) => t.id === selectedTextureId);
    if (predefined) return _(predefined.name);
    const custom = customTextures.find((t) => t.id === selectedTextureId);
    return custom?.name || _('Custom');
  };

  if (activeSubPage === 'background-texture') {
    return (
      <div className='my-4 space-y-4'>
        <SubPageHeader
          parentLabel={_('Theme')}
          currentLabel={_('Background Image')}
          onBack={() => setActiveSubPage(null)}
        />
        <BackgroundTextureSelector
          predefinedTextures={PREDEFINED_TEXTURES}
          customTextures={customTextures.filter((t) => !t.deletedAt)}
          scope={textureScope}
          onScopeChange={handleScopeChange}
          selectedTextureId={selectedTextureId}
          backgroundOpacity={backgroundOpacity}
          backgroundSize={backgroundSize}
          onTextureSelect={handleTextureSelect}
          onOpacityChange={setBackgroundOpacity}
          onSizeChange={setBackgroundSize}
          onImportImage={handleImportImage}
          onDeleteTexture={handleDeleteCustomTexture}
          data-setting-id='settings.color.backgroundTexture'
        />
      </div>
    );
  }

  if (activeSubPage === 'highlight-colors') {
    return (
      <div className='my-4 space-y-4'>
        <SubPageHeader
          parentLabel={_('Theme')}
          currentLabel={_('Highlight Colors')}
          onBack={() => setActiveSubPage(null)}
        />
        <HighlightColorsEditor
          customHighlightColors={customHighlightColors}
          userHighlightColors={userHighlightColors}
          defaultHighlightLabels={defaultHighlightLabels}
          highlightOpacity={highlightOpacity}
          onCustomHighlightColorsChange={handleCustomHighlightColorsChange}
          onUserHighlightColorsChange={handleUserHighlightColorsChange}
          onDefaultHighlightLabelsChange={handleDefaultHighlightLabelsChange}
          onOpacityChange={setHighlightOpacity}
          data-setting-id='settings.color.highlightColors'
        />
      </div>
    );
  }

  if (activeSubPage === 'reading-ruler') {
    return (
      <div className='my-4 space-y-4'>
        <SubPageHeader
          parentLabel={_('Theme')}
          currentLabel={_('Reading Ruler')}
          onBack={() => setActiveSubPage(null)}
        />
        <ReadingRulerSettings
          enabled={readingRulerEnabled}
          lines={readingRulerLines}
          opacity={readingRulerOpacity}
          color={readingRulerColor}
          rulerStyle={readingRulerStyle}
          lineColor={readingRulerLineColor}
          lineThickness={readingRulerLineThickness}
          onStyleChange={setReadingRulerStyle}
          onLineColorChange={setReadingRulerLineColor}
          onLineThicknessChange={setReadingRulerLineThickness}
          onEnabledChange={setReadingRulerEnabled}
          onLinesChange={setReadingRulerLines}
          onOpacityChange={setReadingRulerOpacity}
          onColorChange={setReadingRulerColor}
          data-setting-id='settings.color.readingRuler'
        />
      </div>
    );
  }

  if (activeSubPage === 'dialogue-highlight') {
    return (
      <div className='my-4 space-y-4'>
        <SubPageHeader
          parentLabel={_('Theme')}
          currentLabel={_('Dialogue Highlighting')}
          onBack={() => setActiveSubPage(null)}
        />
        <DialogueHighlightSettings
          dialogueHighlight={dialogueHighlight}
          customBackground={dialogueHighlightCustomColor}
          backgroundColor={dialogueHighlightColor}
          customTextColor={dialogueHighlightCustomTextColor}
          textColor={dialogueHighlightTextColor}
          onToggle={setDialogueHighlight}
          onCustomBackgroundToggle={setDialogueHighlightCustomColor}
          onBackgroundColorChange={setDialogueHighlightColor}
          onCustomTextColorToggle={setDialogueHighlightCustomTextColor}
          italic={dialogueHighlightItalic}
          weight={dialogueHighlightWeight}
          onWeightChange={setDialogueHighlightWeight}
          onTextColorChange={setDialogueHighlightTextColor}
          onItalicToggle={setDialogueHighlightItalic}
          data-setting-id='settings.color.dialogueHighlight'
        />
      </div>
    );
  }

  if (activeSubPage === 'code-highlighting') {
    return (
      <div className='my-4 space-y-4'>
        <SubPageHeader
          parentLabel={_('Theme')}
          currentLabel={_('Code Highlighting')}
          onBack={() => setActiveSubPage(null)}
        />
        <CodeHighlightingSettings
          codeHighlighting={codeHighlighting}
          codeLanguage={codeLanguage}
          onToggle={setcodeHighlighting}
          onLanguageChange={setCodeLanguage}
          data-setting-id='settings.color.codeHighlighting'
        />
      </div>
    );
  }

  if (activeSubPage === 'custom-css') {
    return (
      <div className='my-4 space-y-4'>
        <SubPageHeader
          parentLabel={_('Theme')}
          currentLabel={_('Custom CSS')}
          onBack={() => setActiveSubPage(null)}
        />
        <MiscPanel bookKey={bookKey} onRegisterReset={() => {}} />
      </div>
    );
  }

  return (
    // In editor mode the ThemeEditor owns its own top spacing (mt-6) and pins a
    // sticky Save/Cancel footer to the scroll bottom. Dropping the wrapper's
    // bottom margin here removes the gap between the editor's bottom edge and
    // the scroll viewport, so the footer sits flush with no bottom gap and no
    // upward jump when scrolled to the end.
    <div className={clsx('w-full', showCustomThemeEditor ? '' : 'my-4 space-y-6')}>
      {showCustomThemeEditor ? (
        <ThemeEditor
          customTheme={editTheme}
          onSave={handleSaveCustomTheme}
          onDelete={handleDeleteCustomTheme}
          onCancel={() => setShowCustomThemeEditor(false)}
        />
      ) : (
        <>
          <div className='space-y-6'>
            <div className='mb-2 flex items-center justify-between gap-2'>
              <SectionTitle>{_('Theme')}</SectionTitle>
              <ScopeSwitch label={_('Theme')} scope={themeScope} onScopeChange={setThemeScope} />
            </div>
            <ThemeModeSelector
              themeMode={themeMode}
              onThemeModeChange={(mode) => setScopedThemeMode(themeScope, mode)}
              hasAmbientLightSensor={!!appService?.hasAmbientLightSensor}
              data-setting-id='settings.color.themeMode'
            />
            <ThemeColorSelector
              themes={themes.concat(customThemes)}
              themeColor={themeColor}
              isDarkMode={scopedIsDarkMode}
              onThemeColorChange={(color) => setScopedThemeColor(themeScope, color)}
              onEditTheme={handleEditTheme}
              onCreateTheme={() => setShowCustomThemeEditor(true)}
              data-setting-id='settings.color.themeColor'
            />
            <div className='flex flex-wrap items-center justify-between gap-2 px-1'>
              <div className='flex items-center gap-2'>
                <input
                  ref={themeImportInputRef}
                  type='file'
                  accept='.json,application/json'
                  className='hidden'
                  onChange={handleImportCustomThemes}
                />
                <button
                  type='button'
                  className='btn btn-ghost btn-xs gap-1.5'
                  onClick={() => themeImportInputRef.current?.click()}
                >
                  <FiUpload size={13} />
                  <span>{_('Import Themes')}</span>
                </button>
                {customThemes.length > 0 && (
                  <button
                    type='button'
                    className='btn btn-ghost btn-xs gap-1.5'
                    onClick={handleExportCustomThemes}
                  >
                    <FiDownload size={13} />
                    <span>{_('Export Themes')}</span>
                  </button>
                )}
              </div>
              {themeTransferMessage && (
                <span className='text-primary text-xs font-medium'>{themeTransferMessage}</span>
              )}
            </div>
          </div>

          <BoxedList title={_('Colors & Display')}>
            <SettingsSwitchRow
              label={_('Override Book Color')}
              checked={overrideColor}
              onChange={() => setOverrideColor(!overrideColor)}
              data-setting-id='settings.color.overrideBookColor'
            />
            <SettingsSwitchRow
              label={_('Apply Theme to PDFs')}
              description={_('Recolor PDF pages to match the selected theme')}
              checked={applyThemeToPDF}
              onChange={() => setApplyThemeToPDF(!applyThemeToPDF)}
              data-setting-id='settings.color.applyThemeToPDF'
            />
            {scopedIsDarkMode && (
              <SettingsSwitchRow
                label={_('Dim Images in Dark Mode')}
                description={_('Reduce image brightness without inverting colors')}
                checked={dimImagesInDark}
                onChange={() => setDimImagesInDark(!dimImagesInDark)}
                data-setting-id='settings.color.dimImagesInDark'
              />
            )}
            {scopedIsDarkMode && (
              <SettingsSwitchRow
                label={_('Invert Image In Dark Mode')}
                checked={invertImgColorInDark}
                onChange={() => setInvertImgColorInDark(!invertImgColorInDark)}
                data-setting-id='settings.color.invertImageInDarkMode'
              />
            )}
            {!isPDF && (
              <SettingsSwitchRow
                label={_('Transparent Image Background')}
                checked={transparentImageBackground}
                onChange={() => setTransparentImageBackground(!transparentImageBackground)}
                data-setting-id='settings.color.transparentImageBackground'
              />
            )}
            <SettingsRow
              label={_('Blue Light Filter')}
              description={_('Warm sepia tint for comfortable night reading')}
              data-setting-id='settings.color.blueLightFilter'
            >
              <div className='flex items-center gap-3'>
                <input
                  type='range'
                  min={0}
                  max={80}
                  step={5}
                  value={blueLightFilter}
                  onChange={(e) => setBlueLightFilter(Number(e.target.value))}
                  aria-label={_('Blue Light Filter')}
                  className='range range-xs range-primary w-28 sm:w-32'
                />
                <span className='text-base-content/70 w-10 text-right text-xs tabular-nums'>
                  {blueLightFilter === 0 ? _('Off') : `${blueLightFilter}%`}
                </span>
              </div>
            </SettingsRow>
            <NumberInput
              label={`${_('Content Brightness')} (%)`}
              value={readerBrightness}
              onChange={setReaderBrightness}
              min={50}
              max={150}
              step={5}
            />
            <NumberInput
              label={`${_('Content Contrast')} (%)`}
              value={contrast}
              onChange={setContrast}
              min={50}
              max={200}
              step={5}
            />
            <SettingsRow
              label={_('Saturation')}
              description={_('Set to 0% for grayscale / black & white reading')}
              data-setting-id='settings.color.saturation'
            >
              <div className='flex items-center gap-3'>
                <input
                  type='range'
                  min={0}
                  max={150}
                  step={10}
                  value={readerSaturation}
                  onChange={(e) => setReaderSaturation(Number(e.target.value))}
                  aria-label={_('Saturation')}
                  className='range range-xs range-primary w-28 sm:w-32'
                />
                <span className='text-base-content/70 w-10 text-right text-xs tabular-nums'>
                  {readerSaturation === 0 ? _('B&W') : `${readerSaturation}%`}
                </span>
              </div>
            </SettingsRow>
            <NavigationRow
              title={_('Background Image')}
              status={getActiveTextureLabel()}
              onClick={() => setActiveSubPage('background-texture')}
              data-setting-id='settings.color.backgroundTexture'
            />
          </BoxedList>

          <BoxedList title={_('Visual Aids & Highlights')}>
            <NavigationRow
              title={_('Highlight Colors')}
              status={`${Math.round(highlightOpacity * 100)}%`}
              onClick={() => setActiveSubPage('highlight-colors')}
              data-setting-id='settings.color.highlightColors'
            />
            <NavigationRow
              title={_('Reading Ruler')}
              status={readingRulerEnabled ? _('On') : _('Off')}
              onClick={() => setActiveSubPage('reading-ruler')}
              data-setting-id='settings.color.readingRuler'
            />
            <NavigationRow
              title={_('Dialogue Highlighting')}
              status={
                dialogueHighlight || dialogueHighlightCustomTextColor || dialogueHighlightItalic
                  ? _('On')
                  : _('Off')
              }
              onClick={() => setActiveSubPage('dialogue-highlight')}
              data-setting-id='settings.color.dialogueHighlight'
            />
            <NavigationRow
              title={_('Code Highlighting')}
              status={codeHighlighting ? _('On') : _('Off')}
              onClick={() => setActiveSubPage('code-highlighting')}
              data-setting-id='settings.color.codeHighlighting'
            />
            <NavigationRow
              title={_('Custom CSS')}
              status={
                viewSettings.userStylesheet?.trim() || viewSettings.userUIStylesheet?.trim()
                  ? _('Active')
                  : _('None')
              }
              onClick={() => setActiveSubPage('custom-css')}
              data-setting-id='settings.custom.contentCss'
            />
          </BoxedList>

          <BoxedList title={_('E-Ink')} data-setting-id='settings.control.einkMode'>
            <SettingsSwitchRow
              label={_('E-Ink Mode')}
              description={_('High contrast, crisp borders and no animations')}
              checked={isEink}
              onChange={() => setIsEink(!isEink)}
              data-setting-id='settings.control.einkMode'
            />
            {isEink && (
              <>
                <SettingsSwitchRow
                  label={_('Color E-Ink Mode')}
                  checked={isColorEink}
                  onChange={() => setIsColorEink(!isColorEink)}
                  data-setting-id='settings.control.colorEinkMode'
                />
                {appService?.isAndroidApp && einkRefreshSupported && (
                  <SettingsRow
                    label={_('Auto Full Refresh')}
                    data-setting-id='settings.control.autoFullRefresh'
                  >
                    <SettingsSelect
                      value={String(einkAutoRefreshInterval)}
                      onChange={(e) => setEinkAutoRefreshInterval(Number(e.target.value))}
                      ariaLabel={_('Auto Full Refresh')}
                      options={einkAutoRefreshIntervalChoices}
                    />
                  </SettingsRow>
                )}
                <SettingsSwitchRow
                  label={_('Hide Bookshelf Buttons')}
                  description={_('Previous and Next in the library')}
                  checked={hideBookshelfPageButtons}
                  onChange={() => setHideBookshelfPageButtons(!hideBookshelfPageButtons)}
                  data-setting-id='settings.control.hideBookshelfPageButtons'
                />
              </>
            )}
          </BoxedList>

          <div className='flex justify-end pt-2'>
            <button
              type='button'
              className='btn btn-ghost btn-sm text-error'
              onClick={handleReset}
            >
              {_('Reset Settings')}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export default ThemePanel;
