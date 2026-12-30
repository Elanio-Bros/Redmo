// @vitest-environment happy-dom
import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { eventDispatcher } from '@/utils/event';
import { readFlowState } from '@/services/sync/dataFlow/log';

const h = vi.hoisted(() => {
  const book = { hash: 'h1', title: 'Dune', format: 'EPUB' };
  const config = {
    booknotes: [{ id: 'n1', type: 'annotation', text: 'x', updatedAt: 2, cfi: 'c' }],
    location: 'epubcfi(/6/4)',
  };
  const settings: Record<string, unknown> = {
    readwise: { enabled: true, accessToken: 't', includeCoverImage: false },
    notion: { enabled: true, accessToken: 't', databaseId: 'd' },
    hardcover: { enabled: true, accessToken: 't', autoSync: false },
    pagebound: { enabled: true, refreshToken: 'r', autoSync: false },
    obsidian: { enabled: true, folder: '/vault/Readest' },
  };
  const bookData = {
    getConfig: () => config,
    getBookData: () => ({ book, bookDoc: { toc: [] } }),
    setConfig: vi.fn(),
    saveConfig: vi.fn(async () => {}),
  };
  return {
    settings,
    bookData,
    readwisePush: vi.fn(),
    notionSync: vi.fn(),
    hardcoverNotes: vi.fn(),
    hardcoverProgress: vi.fn(),
    pageboundPush: vi.fn(),
    obsidianSync: vi.fn(),
  };
});

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: { getAppService: async () => ({}) },
    appService: {},
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/store/settingsStore', () => {
  const state = {
    get settings() {
      return h.settings;
    },
    setSettings: vi.fn(),
    saveSettings: vi.fn(async () => {}),
  };
  return { useSettingsStore: Object.assign(() => state, { getState: () => state }) };
});
vi.mock('@/store/bookDataStore', () => ({ ...bookDataStoreHooks(() => h.bookData) }));
vi.mock('@/store/readerProgressStore', () => ({ useBookProgress: () => null }));
vi.mock('@/utils/cover', () => ({ getPublicCoverUrl: vi.fn(async () => undefined) }));
vi.mock('@/services/nav', () => ({ findTocItemBS: () => null }));
vi.mock('@/services/readwise', () => ({
  ReadwiseClient: class {
    pushHighlights = h.readwisePush;
  },
}));
vi.mock('@/services/notion', () => ({
  NotionClient: class {
    syncBookNotes = h.notionSync;
  },
  NotionSyncStore: class {
    close = async () => {};
  },
}));
vi.mock('@/services/pagebound', () => ({
  PageboundClient: class {
    pushProgress = h.pageboundPush;
  },
  PageboundBookError: class extends Error {},
}));
vi.mock('@/services/obsidian/vaultSync', () => ({
  syncBookToVault: h.obsidianSync,
  toVaultHighlights: () => [],
}));

import { useObsidianSync } from '@/app/reader/hooks/useObsidianSync';

const fire = (event: string) =>
  act(async () => {
    await eventDispatcher.dispatch(event, { bookKey: 'k' });
  });

describe('exporters report what they moved', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('Obsidian: counts the highlights it changed in the vault', async () => {
    h.obsidianSync.mockResolvedValue(3);
    renderHook(() => useObsidianSync('k'));

    await fire('obsidian-push-all');

    expect(readFlowState().entries[0]).toMatchObject({
      connector: 'obsidian',
      direction: 'push',
      kind: 'notes',
      count: 3,
      bookTitle: 'Dune',
    });
  });

  it('Obsidian: a sync with nothing to change still reads as working', async () => {
    h.obsidianSync.mockResolvedValue(0);
    renderHook(() => useObsidianSync('k'));

    await fire('obsidian-push-all');

    expect(readFlowState().entries).toEqual([]);
    expect(readFlowState().totals['obsidian:push:notes']?.lastSuccessAt).toBeTypeOf('number');
  });

  it('Obsidian: logs a write that failed', async () => {
    h.obsidianSync.mockRejectedValue(new Error('Permission denied'));
    renderHook(() => useObsidianSync('k'));

    await fire('obsidian-push-all');

    expect(readFlowState().entries[0]).toMatchObject({
      connector: 'obsidian',
      error: 'Permission denied',
    });
  });
});
