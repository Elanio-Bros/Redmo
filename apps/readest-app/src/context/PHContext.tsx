'use client';

import { type ReactNode } from 'react';

/**
 * PostHog analytics is permanently disabled in this offline-first fork.
 * Pass-through provider kept so layout trees remain clean across merges.
 */
export const initPostHog = () => {};

export const CSPostHogProvider = ({ children }: { children: ReactNode }) => {
  return <>{children}</>;
};
