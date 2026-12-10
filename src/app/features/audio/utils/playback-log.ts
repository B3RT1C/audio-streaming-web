/** What the browser reported when a song could not play, kept so it can be read later. */
export interface PlaybackLogEntry {
  at: string;
  trackId: number | null;
  /** MediaError.code (1 aborted, 2 network, 3 decode, 4 source not supported) or 0 when unknown. */
  code: number;
  codeName: string;
  message: string;
  /** Stream address without query or credentials. */
  url: string;
  position: number;
  duration: number;
  readyState: number;
  networkState: number;
  online: boolean | null;
  visible: string;
  attempt: number;
  action: 'retry' | 'skip' | 'stop' | 'ignored' | 'play-rejected';
}

export const PLAYBACK_LOG_KEY = 'audio-playback-errors';
export const PLAYBACK_LOG_MAX = 50;

const CODE_NAMES: Record<number, string> = {
  0: 'UNKNOWN',
  1: 'MEDIA_ERR_ABORTED',
  2: 'MEDIA_ERR_NETWORK',
  3: 'MEDIA_ERR_DECODE',
  4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
};

export function mediaErrorName(code: number): string {
  return CODE_NAMES[code] ?? `CODE_${code}`;
}

/** Keeps the address but drops credentials, query and fragment. */
export function safeStreamUrl(raw: string | null | undefined): string {
  if (!raw) {
    return '';
  }
  try {
    const url = new URL(raw, typeof location === 'undefined' ? 'http://localhost/' : location.href);
    return `${url.origin}${url.pathname}`;
  } catch {
    return raw.split(/[?#]/)[0];
  }
}

export function readPlaybackLog(): PlaybackLogEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PLAYBACK_LOG_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as PlaybackLogEntry[]) : [];
  } catch {
    return [];
  }
}

/** Console line plus the last {@link PLAYBACK_LOG_MAX} entries in this browser's storage. */
export function logPlaybackError(entry: PlaybackLogEntry): void {
  console.warn('[audio] playback error', entry);
  try {
    const entries = [...readPlaybackLog(), entry].slice(-PLAYBACK_LOG_MAX);
    localStorage.setItem(PLAYBACK_LOG_KEY, JSON.stringify(entries));
  } catch {
    // Storage may be full or blocked; the console line above still exists.
  }
}
