'use client';

import clsx from 'clsx';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAppRouter } from '@/hooks/useAppRouter';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/hooks/useTheme';
import { useThemeStore } from '@/store/themeStore';
import { useReaderStore } from '@/store/readerStore';
import { useQuotaStats } from '@/hooks/useQuotaStats';
import { useTranslation } from '@/hooks/useTranslation';
import { useUserActions } from '@/hooks/useUserActions';
import { navigateBackFromProfile } from '@/utils/nav';
import { isSelfHostedServerConfigured } from '@/utils/supabase';
import { Toast } from '@/components/Toast';
import LegalLinks from '@/components/LegalLinks';
import ProfileHeader from './components/Header';
import UserInfo from './components/UserInfo';
import UsageStats from './components/UsageStats';
import AccountActions from './components/AccountActions';
import StorageManager from './components/StorageManager';
import SharedLinksSection from './components/SharedLinksSection';
import { SyncPassphraseSection } from './components/SyncPassphraseSection';
import { SyncDevicesSection } from './components/SyncDevicesSection';
import { SyncCategoriesSection } from './components/SyncCategoriesSection';
import { getPlanDetails } from './utils/plan';

const ProfilePage = () => {
  const _ = useTranslation();
  const router = useAppRouter();
  const { appService } = useEnv();
  const { token, user, refresh } = useAuth();
  const { safeAreaInsets, isRoundedWindow } = useThemeStore();

  const [showStorageManager, setShowStorageManager] = useState(false);
  const [showSharedLinksManager, setShowSharedLinksManager] = useState(false);
  const searchParams = useSearchParams();
  const [showSyncManager, setShowSyncManager] = useState(
    () => searchParams?.get('section') === 'sync',
  );

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const {
    signingOut,
    handleLogout,
    handleResetPassword,
    handleUpdateEmail,
    handleConfirmDelete,
    handleDeleteAllBooks,
  } = useUserActions();

  useEffect(() => {
    if (!mounted) return;
    if (!isSelfHostedServerConfigured()) {
      router.replace('/library');
      return;
    }

    const isAuthenticated = user && token && appService;
    if (isAuthenticated || signingOut) return;

    const timer = setTimeout(() => {
      const redirect = searchParams?.get('redirect') || '/library';
      router.replace(`/auth?redirect=${encodeURIComponent(redirect)}`);
    }, 1000);

    return () => clearTimeout(timer);
  }, [mounted, user, token, appService, router, searchParams, signingOut]);

  useTheme({ systemUIVisible: false });

  const { quotas, userProfilePlan = 'free', customizationPurchased } = useQuotaStats();

  const handleGoBack = () => {
    if (showStorageManager) {
      setShowStorageManager(false);
      refresh();
    } else if (showSharedLinksManager) {
      setShowSharedLinksManager(false);
    } else if (showSyncManager && searchParams?.get('section') !== 'sync') {
      setShowSyncManager(false);
    } else {
      const readerBeneath = Object.keys(useReaderStore.getState().viewStates).length > 0;
      navigateBackFromProfile(router, searchParams?.get('redirect'), readerBeneath);
    }
  };

  const handleDeleteWithMessage = () => {
    handleConfirmDelete(_('Failed to delete user. Please try again later.'));
  };

  const handleDeleteAllBooksWithMessage = () => {
    handleDeleteAllBooks(
      _('All books deleted.'),
      _('Failed to delete books. Please try again later.'),
    );
  };

  if (!mounted || !isSelfHostedServerConfigured()) {
    return null;
  }

  if (!user || !token || !appService) {
    return (
      <div className='mx-auto max-w-4xl px-4 py-8'>
        <div className='overflow-hidden rounded-lg shadow-md'>
          <div className='flex min-h-[300px] items-center justify-center p-6'>
            <div className='text-base-content animate-pulse'>{_('Loading profile...')}</div>
          </div>
        </div>
      </div>
    );
  }

  const avatarUrl = user?.user_metadata?.['picture'] || user?.user_metadata?.['avatar_url'];
  const userFullName = user?.user_metadata?.['full_name'] || '-';
  const userEmail = user?.email || '';
  const userPlanDetails = getPlanDetails(userProfilePlan, []) || getPlanDetails('free', []);

  return (
    <div
      className={clsx(
        'bg-base-100 full-height inset-0 select-none overflow-hidden',
        appService?.hasRoundedWindow && isRoundedWindow && 'window-border rounded-window',
      )}
    >
      <div
        className={clsx('flex h-full w-full flex-col items-center overflow-y-auto')}
        style={{
          paddingTop: `${safeAreaInsets?.top || 0}px`,
        }}
      >
        <ProfileHeader onGoBack={handleGoBack} />
        <div className='w-full min-w-60 max-w-4xl py-10'>
          <div className='sm:bg-base-200 overflow-hidden rounded-lg sm:p-6 sm:shadow-md'>
            <div className='flex flex-col gap-y-8'>
              <div className='flex flex-col gap-y-8 px-6'>
                <UserInfo
                  avatarUrl={avatarUrl}
                  userFullName={userFullName}
                  userEmail={userEmail}
                  planDetails={userPlanDetails}
                />

                {!showStorageManager && !showSharedLinksManager && !showSyncManager && (
                  <UsageStats quotas={quotas} />
                )}
              </div>

              {showStorageManager ? (
                <div className='flex flex-col gap-y-8 px-6'>
                  <StorageManager key={user.id} />
                </div>
              ) : showSharedLinksManager ? (
                <div className='flex flex-col gap-y-8 px-6'>
                  <SharedLinksSection />
                </div>
              ) : showSyncManager ? (
                <div className='flex flex-col gap-y-8 px-6'>
                  <SyncCategoriesSection
                    userPlan={userProfilePlan}
                    customizationPurchased={customizationPurchased}
                  />
                  <SyncPassphraseSection />
                  <SyncDevicesSection />
                </div>
              ) : (
                <div className='flex flex-col gap-y-8 px-6'>
                  <AccountActions
                    userEmail={userEmail}
                    planName={_(userPlanDetails.name)}
                    userPlan={userProfilePlan}
                    customizationPurchased={customizationPurchased}
                    iapAvailable={false}
                    onLogout={handleLogout}
                    onResetPassword={handleResetPassword}
                    onUpdateEmail={handleUpdateEmail}
                    onConfirmDelete={handleDeleteWithMessage}
                    onConfirmDeleteAllBooks={handleDeleteAllBooksWithMessage}
                    onManageStorage={() => setShowStorageManager(true)}
                    onManageSharedLinks={() => setShowSharedLinksManager(true)}
                    onManageSync={() => setShowSyncManager(true)}
                  />
                </div>
              )}

              <LegalLinks />
            </div>
          </div>
        </div>
        <Toast />
      </div>
    </div>
  );
};

export default ProfilePage;
