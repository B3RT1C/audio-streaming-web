/** What our music does while something else is using the speakers. */
export type MixAction = 'pause' | 'duck' | 'ignore';

export interface MixSettings {
  /** Another app, a video, or another tab playing audio. */
  media: MixAction;
  /** A phone call. The platform often reports this together with other exclusive audio. */
  call: MixAction;
  /** A short system sound. The phone usually ducks these itself and does not tell the page. */
  notification: MixAction;
}

export const MIX_STORAGE_KEY = 'audio-streaming.mix';
export const DEFAULT_MIX: MixSettings = { media: 'pause', call: 'pause', notification: 'duck' };
const ACTIONS: readonly MixAction[] = ['pause', 'duck', 'ignore'];
const RANK: Record<MixAction, number> = { ignore: 0, duck: 1, pause: 2 };

export function normalizeMixSettings(raw: unknown): MixSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const action = (key: keyof MixSettings): MixAction =>
    ACTIONS.includes(value[key] as MixAction) ? (value[key] as MixAction) : DEFAULT_MIX[key];
  return { media: action('media'), call: action('call'), notification: action('notification') };
}

export function readMixSettings(storage: Storage | null = safeStorage()): MixSettings {
  try {
    const raw = storage?.getItem(MIX_STORAGE_KEY);
    return normalizeMixSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_MIX };
  }
}

export function saveMixSettings(settings: MixSettings, storage: Storage | null = safeStorage()): void {
  try {
    storage?.setItem(MIX_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* applies now, not remembered */
  }
}

/**
 * Exclusive playback makes other music pause. Ambient mixes with it.
 * A call can still interrupt an ambient session.
 */
export function sessionTypeFor(settings: MixSettings): 'ambient' | 'playback' {
  return settings.media === 'pause' ? 'playback' : 'ambient';
}

/** Pause wins over duck, and duck wins over doing nothing. */
export function stricter(...actions: MixAction[]): MixAction {
  return actions.reduce((best, action) => (RANK[action] > RANK[best] ? action : best));
}

/**
 * The platform sends one interruption for a call or for another app taking audio.
 * Notifications are not a separate signal. While the session mixes (`ambient`),
 * other music does not interrupt, so the event is treated as a call or a short sound.
 */
export function actionForInterruption(settings: MixSettings, session: 'ambient' | 'playback'): MixAction {
  if (session === 'ambient') {
    return stricter(settings.call, settings.notification);
  }
  return stricter(settings.call, settings.media, settings.notification);
}

/**
 * Ducking needs a volume the page can change, and a signal that the other sound ended.
 * Otherwise the closest behaviour is to pause and resume afterwards.
 */
export function appliedAction(action: MixAction, canChangeVolume: boolean, canHearEnd: boolean): MixAction {
  if (action === 'duck' && (!canChangeVolume || !canHearEnd)) {
    return 'pause';
  }
  return action;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
