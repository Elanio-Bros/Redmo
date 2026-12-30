/**
 * Telemetry is permanently disabled in this offline-first fork.
 * Exports are kept as no-ops so callers stay type-safe across upstream merges.
 */

export const TELEMETRY_OPT_OUT_KEY = 'readest-telemetry-opt-out';
export const TELEMETRY_DECISION_KEY = 'readest-telemetry-decision';

export type TelemetryDecision = 'opt-in' | 'opt-out' | 'pending';

export const TELEMETRY_PROMPT_BUCKET_RATE = 0;

export const hasOptedOutTelemetry = () => true;

export const getTelemetryDecision = (): TelemetryDecision | null => 'opt-out';

export const setTelemetryDecision = (_decision: TelemetryDecision) => {};

export const rollIntoTelemetryPromptBucket = (_rng: () => number = Math.random) => false;

export const captureEvent = (_event: string, _properties?: Record<string, unknown>) => {};

export const optInTelemetry = () => {};

export const optOutTelemetry = () => {};

export const applyPostHogConsent = () => {};

export const reconcileTelemetryConsent = (_telemetryEnabled: boolean) => false;
