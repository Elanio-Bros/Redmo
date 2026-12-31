export type TapZoneAction =
  | 'prev-page'
  | 'next-page'
  | 'toggle-menu'
  | 'toggle-bookmark'
  | 'toggle-tts'
  | 'none';

export type TapZoneKey =
  | 'topLeft'
  | 'topCenter'
  | 'topRight'
  | 'middleLeft'
  | 'middleCenter'
  | 'middleRight'
  | 'bottomLeft'
  | 'bottomCenter'
  | 'bottomRight';

export interface TapZonesConfig {
  enabled: boolean;
  zones: Record<TapZoneKey, TapZoneAction>;
}

export const TAP_ZONE_KEYS: TapZoneKey[] = [
  'topLeft',
  'topCenter',
  'topRight',
  'middleLeft',
  'middleCenter',
  'middleRight',
  'bottomLeft',
  'bottomCenter',
  'bottomRight',
];

export const TAP_ZONE_ACTIONS: TapZoneAction[] = [
  'prev-page',
  'next-page',
  'toggle-menu',
  'toggle-bookmark',
  'toggle-tts',
  'none',
];

export const TAP_ZONE_PRESETS: Record<
  'classic' | 'oneHandRight' | 'mangaRtl' | 'vertical' | 'bothSides',
  Record<TapZoneKey, TapZoneAction>
> = {
  classic: {
    topLeft: 'prev-page',
    topCenter: 'toggle-menu',
    topRight: 'next-page',
    middleLeft: 'prev-page',
    middleCenter: 'toggle-menu',
    middleRight: 'next-page',
    bottomLeft: 'prev-page',
    bottomCenter: 'toggle-menu',
    bottomRight: 'next-page',
  },
  oneHandRight: {
    topLeft: 'prev-page',
    topCenter: 'prev-page',
    topRight: 'next-page',
    middleLeft: 'prev-page',
    middleCenter: 'toggle-menu',
    middleRight: 'next-page',
    bottomLeft: 'next-page',
    bottomCenter: 'next-page',
    bottomRight: 'next-page',
  },
  mangaRtl: {
    topLeft: 'next-page',
    topCenter: 'toggle-menu',
    topRight: 'prev-page',
    middleLeft: 'next-page',
    middleCenter: 'toggle-menu',
    middleRight: 'prev-page',
    bottomLeft: 'next-page',
    bottomCenter: 'toggle-menu',
    bottomRight: 'prev-page',
  },
  vertical: {
    topLeft: 'prev-page',
    topCenter: 'prev-page',
    topRight: 'prev-page',
    middleLeft: 'toggle-menu',
    middleCenter: 'toggle-menu',
    middleRight: 'toggle-menu',
    bottomLeft: 'next-page',
    bottomCenter: 'next-page',
    bottomRight: 'next-page',
  },
  bothSides: {
    topLeft: 'next-page',
    topCenter: 'toggle-menu',
    topRight: 'next-page',
    middleLeft: 'next-page',
    middleCenter: 'toggle-menu',
    middleRight: 'next-page',
    bottomLeft: 'next-page',
    bottomCenter: 'next-page',
    bottomRight: 'next-page',
  },
};

export const DEFAULT_TAP_ZONES_CONFIG: TapZonesConfig = {
  enabled: false,
  zones: { ...TAP_ZONE_PRESETS.classic },
};

/**
 * Resolves a pointer coordinate `(clientX, clientY)` inside `rect` to one of the
 * 9 cells in a 3×3 Moon+ Reader style tap grid.
 */
export function resolveTapZoneKey(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): TapZoneKey {
  const rx = rect.width > 0 ? Math.min(Math.max((clientX - rect.left) / rect.width, 0), 0.9999) : 0.5;
  const ry = rect.height > 0 ? Math.min(Math.max((clientY - rect.top) / rect.height, 0), 0.9999) : 0.5;
  const col = rx < 1 / 3 ? 0 : rx < 2 / 3 ? 1 : 2;
  const row = ry < 1 / 3 ? 0 : ry < 2 / 3 ? 1 : 2;
  return TAP_ZONE_KEYS[row * 3 + col]!;
}

export function resolveTapZoneAction(
  config: TapZonesConfig | undefined,
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): TapZoneAction | null {
  if (!config?.enabled) return null;
  const key = resolveTapZoneKey(clientX, clientY, rect);
  return config.zones?.[key] ?? TAP_ZONE_PRESETS.classic[key];
}

export function nextTapZoneAction(current: TapZoneAction): TapZoneAction {
  const idx = TAP_ZONE_ACTIONS.indexOf(current);
  return TAP_ZONE_ACTIONS[(idx + 1) % TAP_ZONE_ACTIONS.length]!;
}
