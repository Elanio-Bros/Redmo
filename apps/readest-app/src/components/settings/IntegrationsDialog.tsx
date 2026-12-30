'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import Dialog from '@/components/Dialog';
import IntegrationsPanel from './IntegrationsPanel';
import { SettingsSubPageBackScope, stepBackSettingsSubPage } from './settingsSubPageBack';

const INTEGRATIONS_DIALOG_ID = 'integrations_dialog';

export const setIntegrationsDialogVisible = (visible: boolean) => {
  const dialog = document.getElementById(INTEGRATIONS_DIALOG_ID);
  if (dialog) {
    dialog.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible } }));
  }
};

export const IntegrationsDialog: React.FC = () => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const requestedPanel = useSettingsStore((s) => s.requestedPanel);
  const setRequestedPanel = useSettingsStore((s) => s.setRequestedPanel);

  useEffect(() => {
    const dialog = document.getElementById(INTEGRATIONS_DIALOG_ID);
    if (!dialog) return;
    const handleVisibility = (e: Event) => {
      const detail = (e as CustomEvent<{ visible?: boolean }>).detail;
      setIsOpen(Boolean(detail?.visible));
    };
    dialog.addEventListener('setDialogVisibility', handleVisibility);
    return () => {
      dialog.removeEventListener('setDialogVisibility', handleVisibility);
    };
  }, []);

  // Honor deep-links that request the Integrations panel from the library
  useEffect(() => {
    if (requestedPanel === 'Integrations') {
      setRequestedPanel(null);
      setIsOpen(true);
    }
  }, [requestedPanel, setRequestedPanel]);

  const handleClose = () => {
    if (stepBackSettingsSubPage()) return;
    setIsOpen(false);
  };

  return (
    <Dialog
      id={INTEGRATIONS_DIALOG_ID}
      isOpen={isOpen}
      title={_('Integrations')}
      onClose={handleClose}
      boxClassName='sm:max-w-[540px] sm:h-[78%]'
      contentClassName='!px-4 !py-3'
    >
      <div className='w-full'>
        <SettingsSubPageBackScope>
          <IntegrationsPanel />
        </SettingsSubPageBackScope>
      </div>
    </Dialog>
  );
};

export default IntegrationsDialog;
