import { Track, trackAlbum, trackSecondary, trackTitle, visibleTagNames } from '../models/track';

/** Search tab: instant, client-side search over what is already loaded. Library filters stay separate. */
export const RECENT_SEARCHES_KEY = 'audio-streaming.recent-searches';
export const RECENT_SEARCHES_MAX = 8;

export function foldText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function queryTerms(query: string): string[] {
  return foldText(query).split(' ').filter(Boolean);
}

export interface IndexedTrack {
  track: Track;
  text: string;
  title: string;
  /** Folded names of the tags offered as search filters. */
  tags: string[];
}

export function indexTracks(tracks: readonly Track[]): IndexedTrack[] {
  return tracks.map((track) => {
    const title = foldText(trackTitle(track));
    const tags = visibleTagNames(track).map((name) => foldText(name)).filter(Boolean);
    return {
      track,
      title,
      tags,
      text: [title, foldText(trackSecondary(track)), foldText(track.artist), foldText(trackAlbum(track)), ...tags].join(' '),
    };
  });
}

/** Unique visible tag names, accent-insensitive, in Spanish sort order. */
export function songTagChoices(tracks: readonly Track[]): string[] {
  const seen = new Map<string, string>();
  for (const track of tracks) {
    for (const tag of visibleTagNames(track)) {
      const key = foldText(tag);
      if (key && !seen.has(key)) {
        seen.set(key, tag);
      }
    }
  }
  return [...seen.values()].sort((left, right) => left.localeCompare(right, 'es'));
}

/**
 * Songs for Buscar. An empty query returns nothing unless a tag is selected,
 * in which case every song with that tag is returned (capped).
 */
export function filterSearchTracks(index: readonly IndexedTrack[], query: string, tag: string, limit = 200): Track[] {
  const key = foldText(tag);
  const scoped = key ? index.filter((entry) => entry.tags.includes(key)) : index;
  if (!query.trim()) {
    return key ? scoped.slice(0, limit).map((entry) => entry.track) : [];
  }
  return searchTracks(scoped, query, limit);
}

/** Every term must appear; titles that start with the query rank first, then title hits, then the rest. */
export function searchTracks(index: readonly IndexedTrack[], query: string, limit = 200): Track[] {
  const terms = queryTerms(query);
  if (terms.length === 0) {
    return [];
  }
  const joined = terms.join(' ');
  const scored: { track: Track; score: number; order: number }[] = [];
  index.forEach((entry, order) => {
    if (!terms.every((term) => entry.text.includes(term))) {
      return;
    }
    const score = entry.title.startsWith(joined) ? 0 : terms.every((term) => entry.title.includes(term)) ? 1 : 2;
    scored.push({ track: entry.track, score, order });
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, limit).map((item) => item.track);
}

export function searchByName<T extends { name: string }>(items: readonly T[], query: string, limit = 12): T[] {
  const terms = queryTerms(query);
  if (terms.length === 0) {
    return [];
  }
  const joined = terms.join(' ');
  return items
    .map((item, order) => ({ item, name: foldText(item.name), order }))
    .filter((entry) => terms.every((term) => entry.name.includes(term)))
    .sort((a, b) => Number(!a.name.startsWith(joined)) - Number(!b.name.startsWith(joined)) || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}

export function readRecentSearches(): string[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(RECENT_SEARCHES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, RECENT_SEARCHES_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Newest first, no duplicates (case/accents ignored), capped. */
export function addRecentSearch(list: readonly string[], query: string): string[] {
  const text = query.trim();
  if (!text) {
    return [...list];
  }
  const key = foldText(text);
  return [text, ...list.filter((item) => foldText(item) !== key)].slice(0, RECENT_SEARCHES_MAX);
}

export function saveRecentSearches(list: readonly string[]): void {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // Not remembered; nothing else depends on it.
  }
}
