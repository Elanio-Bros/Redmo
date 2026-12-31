import { describe, expect, it } from 'vitest';
import {
  TAP_ZONE_PRESETS,
  nextTapZoneAction,
  resolveTapZoneAction,
  resolveTapZoneKey,
} from '@/utils/tapZones';
import { nextInSeries } from '@/utils/series';
import type { Book } from '@/types/book';

describe('Tap Zones (Moon+ 3x3 grid)', () => {
  const rect = { left: 0, top: 0, width: 300, height: 600 };

  it('maps coordinates across all 9 cells of the 3x3 grid', () => {
    expect(resolveTapZoneKey(50, 100, rect)).toBe('topLeft');
    expect(resolveTapZoneKey(150, 100, rect)).toBe('topCenter');
    expect(resolveTapZoneKey(250, 100, rect)).toBe('topRight');
    expect(resolveTapZoneKey(50, 300, rect)).toBe('middleLeft');
    expect(resolveTapZoneKey(150, 300, rect)).toBe('middleCenter');
    expect(resolveTapZoneKey(250, 300, rect)).toBe('middleRight');
    expect(resolveTapZoneKey(50, 500, rect)).toBe('bottomLeft');
    expect(resolveTapZoneKey(150, 500, rect)).toBe('bottomCenter');
    expect(resolveTapZoneKey(250, 500, rect)).toBe('bottomRight');
  });

  it('returns null when disabled and resolves configured action when enabled', () => {
    expect(
      resolveTapZoneAction({ enabled: false, zones: TAP_ZONE_PRESETS.classic }, 150, 300, rect),
    ).toBeNull();
    expect(
      resolveTapZoneAction({ enabled: true, zones: TAP_ZONE_PRESETS.classic }, 150, 300, rect),
    ).toBe('toggle-menu');
    expect(
      resolveTapZoneAction({ enabled: true, zones: TAP_ZONE_PRESETS.mangaRtl }, 50, 300, rect),
    ).toBe('next-page');
    expect(
      resolveTapZoneAction({ enabled: true, zones: TAP_ZONE_PRESETS.vertical }, 150, 500, rect),
    ).toBe('next-page');
  });

  it('cycles tap zone actions cleanly', () => {
    expect(nextTapZoneAction('prev-page')).toBe('next-page');
    expect(nextTapZoneAction('none')).toBe('prev-page');
  });
});

describe('nextInSeries comic filename fallback', () => {
  const makeComic = (hash: string, filename: string): Book => ({
    hash,
    format: 'CBR',
    title: filename.replace(/\.cbr$/i, ''),
    originalFilename: filename,
    author: '',
    createdAt: 1,
    updatedAt: 1,
  });

  it('finds the next numbered comic issue even without ComicInfo.xml series metadata', () => {
    const issue24 = makeComic('h24', 'Xeque-Mate #024.cbr');
    const issue25 = makeComic('h25', 'Xeque-Mate #025.cbr');
    const issue26 = makeComic('h26', 'Xeque-Mate #026.cbr');
    const other = makeComic('h99', 'Batman #025.cbr');

    expect(nextInSeries(issue24, [issue26, other, issue24, issue25])?.hash).toBe('h25');
    expect(nextInSeries(issue25, [issue26, other, issue24, issue25])?.hash).toBe('h26');
    expect(nextInSeries(issue26, [issue26, other, issue24, issue25])).toBeUndefined();
  });
});
