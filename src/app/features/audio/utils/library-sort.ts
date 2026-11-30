import { Track, trackTitle } from '../models/track';

/** How the home library list is ordered. `oldest` keeps the import order (the API order). */
export type LibrarySort = 'oldest' | 'newest' | 'title' | 'artist';

export const LIBRARY_SORT_STORAGE_KEY = 'audio-streaming.library-sort';

export const LIBRARY_SORT_OPTIONS: readonly { value: LibrarySort; label: string }[] = [
  { value: 'newest', label: 'Añadidas recientemente' },
  { value: 'oldest', label: 'Añadidas primero' },
  { value: 'title', label: 'Título (A–Z)' },
  { value: 'artist', label: 'Artista (A–Z)' },
];

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true, ignorePunctuation: true });

export function isLibrarySort(value: unknown): value is LibrarySort {
  return LIBRARY_SORT_OPTIONS.some((option) => option.value === value);
}

/** Returns a sorted copy; never mutates the input. Blank artists go last. */
export function sortTracks(tracks: readonly Track[], sort: LibrarySort): Track[] {
  const copy = [...tracks];
  switch (sort) {
    case 'newest':
      return copy.sort((a, b) => b.id - a.id);
    case 'title':
      return copy.sort((a, b) => byText(trackTitle(a), trackTitle(b)) || a.id - b.id);
    case 'artist':
      return copy.sort((a, b) => {
        return byText(a.artist ?? '', b.artist ?? '') || byText(trackTitle(a), trackTitle(b)) || a.id - b.id;
      });
    default:
      return copy.sort((a, b) => a.id - b.id);
  }
}

const HAS_WORD = /[\p{L}\p{N}]/u;

/** Collator order, but blank or symbol-only text ("------") goes last. */
function byText(left: string, right: string): number {
  const leftWord = HAS_WORD.test(left);
  const rightWord = HAS_WORD.test(right);
  if (leftWord !== rightWord) {
    return leftWord ? -1 : 1;
  }
  return collator.compare(left.trim(), right.trim());
}
