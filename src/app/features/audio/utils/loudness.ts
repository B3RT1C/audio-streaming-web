import { Track } from '../models/track';

/** Per-device «Igualar volumen» settings. */
export interface LoudnessSettings {
  enabled: boolean;
  /** Reference loudness every track is brought down to, in LUFS. Lower = more levelling, quieter overall. */
  targetLufs: number;
  /** Extra gain on top, in dB. Positive values only reduce how much loud tracks are turned down. */
  preampDb: number;
}

export const LOUDNESS_STORAGE_KEY = 'audio-streaming.loudness';
export const DEFAULT_LOUDNESS: LoudnessSettings = { enabled: true, targetLufs: -16, preampDb: 0 };
export const TARGET_MIN = -20;
export const TARGET_MAX = -10;
export const PREAMP_MIN = -6;
export const PREAMP_MAX = 6;
/** Never turn a track down more than this, whatever the analysis says. */
const MAX_CUT_DB = -24;

export function normalizeLoudnessSettings(raw: unknown): LoudnessSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const clamp = (n: unknown, min: number, max: number, fallback: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  return {
    enabled: typeof value['enabled'] === 'boolean' ? value['enabled'] : DEFAULT_LOUDNESS.enabled,
    targetLufs: clamp(value['targetLufs'], TARGET_MIN, TARGET_MAX, DEFAULT_LOUDNESS.targetLufs),
    preampDb: clamp(value['preampDb'], PREAMP_MIN, PREAMP_MAX, DEFAULT_LOUDNESS.preampDb),
  };
}

export function readLoudnessSettings(storage: Storage | null = safeStorage()): LoudnessSettings {
  try {
    const raw = storage?.getItem(LOUDNESS_STORAGE_KEY);
    return normalizeLoudnessSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_LOUDNESS };
  }
}

export function saveLoudnessSettings(settings: LoudnessSettings, storage: Storage | null = safeStorage()): void {
  try {
    storage?.setItem(LOUDNESS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* applies now, not remembered */
  }
}

/**
 * Gain in dB for a track. The player scales `audio.volume`, which cannot go above 1, so the result is
 * never positive: loud tracks are turned down to the reference and quiet ones play as they are. That also
 * makes it clipping-safe. Unanalysed tracks (null loudness) play unchanged.
 */
export function trackGainDb(track: Pick<Track, 'loudnessLufs'> | null | undefined, settings: LoudnessSettings): number {
  const lufs = track?.loudnessLufs;
  if (!settings.enabled || lufs == null || !Number.isFinite(lufs)) {
    return 0;
  }
  const wanted = settings.targetLufs - lufs + settings.preampDb;
  return Math.max(MAX_CUT_DB, Math.min(0, wanted));
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
