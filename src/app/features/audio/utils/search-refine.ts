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
