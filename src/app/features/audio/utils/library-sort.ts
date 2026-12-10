import { Track, trackTitle } from '../models/track';

/** How the home library list is ordered. `oldest` keeps the import order (the API order). */
export type LibrarySort = 'oldest' | 'newest' | 'title' | 'artist';

/** Playlist lists add the saved manual order. Added dates are per playlist, not the library import. */
export type PlaylistSort = LibrarySort | 'manual';

export const LIBRARY_SORT_STORAGE_KEY = 'audio-streaming.library-sort';

export const LIBRARY_SORT_OPTIONS: readonly { value: LibrarySort; label: string }[] = [
  { value: 'newest', label: 'Añadidas recientemente' },
  { value: 'oldest', label: 'Añadidas primero' },
  { value: 'title', label: 'Título (A–Z)' },
  { value: 'artist', label: 'Artista (A–Z)' },
];

export const PLAYLIST_SORT_STORAGE_KEY = 'audio-streaming.playlist-sort';

export const PLAYLIST_SORT_OPTIONS: readonly { value: PlaylistSort; label: string }[] = [
  { value: 'manual', label: 'Orden de la lista' },
  ...LIBRARY_SORT_OPTIONS,
];

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true, ignorePunctuation: true });

export function isLibrarySort(value: unknown): value is LibrarySort {
  return LIBRARY_SORT_OPTIONS.some((option) => option.value === value);
}

export function isPlaylistSort(value: unknown): value is PlaylistSort {
  return value === 'manual' || isLibrarySort(value);
}

export interface SortablePlaylistItem {
  position: number;
  audioId: number;
  addedAt?: string | null;
  audio: Track | null;
}

/** Returns a sorted copy. `manual` is the saved playlist order. Added dates ignore the library import. */
export function sortPlaylistItems<T extends SortablePlaylistItem>(items: readonly T[], sort: PlaylistSort): T[] {
  const copy = [...items];
  if (sort === 'manual') {
    return copy.sort((a, b) => a.position - b.position || a.audioId - b.audioId);
  }
  if (sort === 'newest' || sort === 'oldest') {
    const direction = sort === 'newest' ? -1 : 1;
    return copy.sort((a, b) => direction * compareAdded(a, b) || a.audioId - b.audioId);
  }
  const ranked = sortTracks(
    copy.map((item) => item.audio).filter((track): track is Track => track != null),
    sort,
  );
  const order = new Map(ranked.map((track, index) => [track.id, index]));
  return copy.sort((a, b) => {
    const left = order.get(a.audio?.id ?? -1);
    const right = order.get(b.audio?.id ?? -1);
    if (left == null || right == null) {
      if (left == null && right == null) {
        return a.audioId - b.audioId;
      }
      return left == null ? 1 : -1;
    }
    return left - right;
  });
}

/** Earlier save in this playlist sorts first. Missing dates fall back to the saved order. */
function compareAdded(left: SortablePlaylistItem, right: SortablePlaylistItem): number {
  const leftAt = addedMillis(left);
  const rightAt = addedMillis(right);
  if (leftAt !== rightAt) {
    return leftAt - rightAt;
  }
  return left.position - right.position;
}

function addedMillis(item: SortablePlaylistItem): number {
  if (item.addedAt) {
    const parsed = Date.parse(item.addedAt);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return item.position;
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
