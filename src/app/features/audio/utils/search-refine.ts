import { Track } from '../models/track';
import { foldText, queryTerms } from './quick-search';

export type ArchivedFilter = 'all' | 'active' | 'archived';

export interface ListenStat {
  plays: number;
  listenedSeconds: number;
}

/** Extra limits on Buscar, besides the text box and the tag. */
export interface SearchRefine {
  archived: ArchivedFilter;
  /** Minimum counted plays. Null means no limit. */
  minPlays: number | null;
  /** Minimum minutes actually listened. Null means no limit. */
  minListenedMinutes: number | null;
  /** Minimum song length in minutes. Null means no limit. */
  minDurationMinutes: number | null;
}

export const EMPTY_SEARCH_REFINE: SearchRefine = {
  archived: 'all',
  minPlays: null,
  minListenedMinutes: null,
  minDurationMinutes: null,
};

export function searchRefineActive(refine: SearchRefine): boolean {
  return (
    refine.archived !== 'all' ||
    refine.minPlays != null ||
    refine.minListenedMinutes != null ||
    refine.minDurationMinutes != null
  );
}

export function applySearchRefine(
  tracks: readonly Track[],
  stats: ReadonlyMap<number, ListenStat>,
  refine: SearchRefine,
): Track[] {
  return tracks.filter((track) => {
    if (refine.archived === 'active' && track.archived === true) {
      return false;
    }
    if (refine.archived === 'archived' && track.archived !== true) {
      return false;
    }
    const stat = stats.get(track.id);
    if (refine.minPlays != null && (stat?.plays ?? 0) < refine.minPlays) {
      return false;
    }
    if (refine.minListenedMinutes != null && (stat?.listenedSeconds ?? 0) / 60 < refine.minListenedMinutes) {
      return false;
    }
    if (refine.minDurationMinutes != null && (track.durationSeconds ?? 0) / 60 < refine.minDurationMinutes) {
      return false;
    }
    return true;
  });
}

/** Tags that can filter songs: the catalogue first, then names that only exist on tracks. */
export function buildSearchTagList(
  songTags: readonly string[],
  apiTags: readonly { name: string; audioCount: number }[],
): { name: string; count: number | null }[] {
  const byKey = new Map<string, { name: string; count: number | null }>();
  for (const tag of apiTags) {
    const key = foldText(tag.name);
    if (!key || tag.audioCount <= 0) {
      continue;
    }
    byKey.set(key, { name: tag.name, count: tag.audioCount });
  }
  for (const name of songTags) {
    const key = foldText(name);
    if (key && !byKey.has(key)) {
      byKey.set(key, { name, count: null });
    }
  }
  return [...byKey.values()].sort((left, right) => left.name.localeCompare(right.name, 'es'));
}

export const RECENT_TAGS_KEY = 'audio-streaming.recent-tags';
export const RECENT_TAGS_MAX = 5;

export function readRecentTags(): string[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(RECENT_TAGS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, RECENT_TAGS_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Newest first, no duplicates, capped at the last five tag searches. */
export function addRecentTag(list: readonly string[], name: string): string[] {
  const text = name.trim();
  if (!text) {
    return [...list];
  }
  const key = foldText(text);
  return [text, ...list.filter((item) => foldText(item) !== key)].slice(0, RECENT_TAGS_MAX);
}

export function saveRecentTags(list: readonly string[]): void {
  try {
    localStorage.setItem(RECENT_TAGS_KEY, JSON.stringify(list));
  } catch {
    // Not remembered; the choice still applies now.
  }
}

/**
 * Chips before a tag query: the selected tag, then up to five recent searches.
 * A selected tag that is also recent is shown once.
 */
export function shownSearchTags<T extends { name: string }>(
  tags: readonly T[],
  recent: readonly string[],
  selected: string,
): T[] {
  const byKey = new Map<string, T>();
  for (const tag of tags) {
    const key = foldText(tag.name);
    if (key && !byKey.has(key)) {
      byKey.set(key, tag);
    }
  }
  const chosen: T[] = [];
  const seen = new Set<string>();
  const add = (name: string): void => {
    const key = foldText(name);
    const tag = key ? byKey.get(key) : undefined;
    if (!tag || seen.has(key)) {
      return;
    }
    seen.add(key);
    chosen.push(tag);
  };
  add(selected);
  let kept = 0;
  for (const name of recent) {
    if (kept >= RECENT_TAGS_MAX) {
      break;
    }
    const key = foldText(name);
    if (!key || !byKey.has(key)) {
      continue;
    }
    add(name);
    kept += 1;
  }
  return chosen;
}

/** Narrow the tag list. An empty query keeps every tag. Each word must appear in the name. */
export function filterSearchTags<T extends { name: string }>(tags: readonly T[], query: string): T[] {
  const terms = queryTerms(query);
  if (terms.length === 0) {
    return [...tags];
  }
  return tags.filter((tag) => {
    const name = foldText(tag.name);
    return terms.every((term) => name.includes(term));
  });
}
