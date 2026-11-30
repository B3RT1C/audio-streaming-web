import { Track } from '../models/track';

/** Tags given to long files (DJ sessions, compilations) so they can stay out of normal browsing. */
export const LONG_MIX_TAGS: readonly string[] = ['Sesión DJ', 'Recopilación'];

export const SHOW_LONG_MIXES_STORAGE_KEY = 'audio-streaming.show-long-mixes';

const fold = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('es');

const LONG_KEYS = new Set(LONG_MIX_TAGS.map(fold));

export function isLongMix(track: Track): boolean {
  return (track.tags ?? []).some((tag) => LONG_KEYS.has(fold(tag)));
}

export function readShowLongMixes(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SHOW_LONG_MIXES_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveShowLongMixes(show: boolean): void {
  try {
    localStorage.setItem(SHOW_LONG_MIXES_STORAGE_KEY, show ? '1' : '0');
  } catch {
    // Not remembered; it still applies now.
  }
}
