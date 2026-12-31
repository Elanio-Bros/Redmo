import clsx from 'clsx';
import React from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useReaderStore } from '@/store/readerStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { saveSysSettings, saveViewSettings } from '@/helpers/settings';
import { SettingsPanelType } from './SettingsDialog';
import Menu from '@/components/Menu';
import MenuItem from '@/components/MenuItem';

interface DialogMenuProps {
  bookKey: string;
  activePanel: SettingsPanelType;
  setIsDropdownOpen?: (open: boolean) => void;
  onReset: () => void;
  resetLabel?: string;
}

const DialogMenu: React.FC<DialogMenuProps> = ({
  bookKey,
  activePanel,
  setIsDropdownOpen,
  onReset,
  resetLabel,
}) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { getViewSettings } = useReaderStore();
  const { getAllFonts, removeFont, saveCustomFonts } = useCustomFontStore();
  const viewSettings = getViewSettings(bookKey);
  const isSettingsGlobal = viewSettings?.isGlobal ?? true;

  const handleSetGlobal = (global: boolean) => {
    if (global !== isSettingsGlobal) {
      saveViewSettings(envConfig, bookKey, 'isGlobal', global, true, false);
    }
    setIsDropdownOpen?.(false);
  };

  const handleResetToDefaults = () => {
    onReset();
    setIsDropdownOpen?.(false);
  };

  const handleClearCustomFont = async () => {
    if (settings.fontFolders?.length) await saveSysSettings(envConfig, 'fontFolders', []);
    getAllFonts().forEach((font) => {
      if (removeFont(font.id)) {
        appService!.deleteFont(font);
      }
    });
    saveCustomFonts(envConfig);
    setIsDropdownOpen?.(false);
  };

  const handleExportSettings = async () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      globalViewSettings: settings.globalViewSettings,
      globalReadSettings: settings.globalReadSettings,
      formatScrollExceptions: settings.formatScrollExceptions,
      formatLayoutExceptions: settings.formatLayoutExceptions,
      uiFont: settings.uiFont,
      truncateNotes: settings.truncateNotes,
    };
    const filename = `readest-settings-${new Date().toISOString().slice(0, 10)}.json`;
    const content = JSON.stringify(payload, null, 2);
    setIsDropdownOpen?.(false);
    if (appService?.saveFile) {
      await appService.saveFile(filename, content, { mimeType: 'application/json' });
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
  };

  const handleImportSettings = () => {
    setIsDropdownOpen?.(false);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!parsed || typeof parsed !== 'object') return;
        const current = useSettingsStore.getState().settings;
        const next = {
          ...current,
          ...(parsed.globalViewSettings && typeof parsed.globalViewSettings === 'object'
            ? {
                globalViewSettings: {
                  ...current.globalViewSettings,
                  ...parsed.globalViewSettings,
                },
              }
            : {}),
          ...(parsed.globalReadSettings && typeof parsed.globalReadSettings === 'object'
            ? {
                globalReadSettings: {
                  ...current.globalReadSettings,
                  ...parsed.globalReadSettings,
                },
              }
            : {}),
          ...(parsed.formatScrollExceptions && typeof parsed.formatScrollExceptions === 'object'
            ? { formatScrollExceptions: parsed.formatScrollExceptions }
            : {}),
          ...(parsed.formatLayoutExceptions && typeof parsed.formatLayoutExceptions === 'object'
            ? { formatLayoutExceptions: parsed.formatLayoutExceptions }
            : {}),
          ...(typeof parsed.uiFont === 'string' ? { uiFont: parsed.uiFont } : {}),
          ...(typeof parsed.truncateNotes === 'boolean'
            ? { truncateNotes: parsed.truncateNotes }
            : {}),
        };
        setSettings(next);
        await saveSettings(envConfig, next);
      } catch {
        // Ignore invalid JSON files silently
      }
    };
    input.click();
  };

  return (
    <Menu className={clsx('dialog-menu dropdown-content no-triangle z-20 mt-2 shadow-2xl')}>
      {!!bookKey && (
        <>
          <MenuItem
            label={_('Apply to All Books')}
            toggled={isSettingsGlobal}
            onClick={() => handleSetGlobal(true)}
          />
          <MenuItem
            label={_('Apply to This Book')}
            toggled={!isSettingsGlobal}
            onClick={() => handleSetGlobal(false)}
          />
        </>
      )}
      <MenuItem label={resetLabel || _('Reset Settings')} onClick={handleResetToDefaults} />
      {activePanel === 'Font' && (
        <MenuItem label={_('Clear Custom Fonts')} onClick={handleClearCustomFont} />
      )}
      <MenuItem label={_('Export Settings')} onClick={handleExportSettings} />
      <MenuItem label={_('Import Settings')} onClick={handleImportSettings} />
    </Menu>
  );
};

export default DialogMenu;
