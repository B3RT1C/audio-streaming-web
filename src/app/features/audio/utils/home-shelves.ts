import { Track } from '../models/track';
import { Playlist } from '../models/playlist';

const HISTORY_KEY = 'audio-streaming.play-history';
const HOME_KEY = 'audio-streaming.home-hidden';
const HISTORY_MAX = 200;

/** Most recent first. Only ids are kept, so titles are never copied or rewritten. */
export function readPlayHistory(storage: Storage | null = safeStorage()): number[] {
  try {
    const raw = JSON.parse(storage?.getItem(HISTORY_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((id): id is number => Number.isInteger(id) && id > 0).slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

export function addPlayHistory(history: number[], id: number, storage: Storage | null = safeStorage()): number[] {
  if (history[0] === id) {
    return history;
  }
  const next = [id, ...history].slice(0, HISTORY_MAX);
  try {
    storage?.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: keep it in memory only */
  }
  return next;
}

export function recentTracks(history: number[], byId: Map<number, Track>, limit = 12): Track[] {
  const seen = new Set<number>();
  const out: Track[] = [];
  for (const id of history) {
    const track = byId.get(id);
    if (track && !seen.has(id)) {
      seen.add(id);
      out.push(track);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Played at least twice in the stored history, most plays first (ties: most recent first). */
export function mostPlayedTracks(history: number[], byId: Map<number, Track>, limit = 12): Track[] {
  const counts = new Map<number, number>();
  history.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
  const order = [...new Set(history)];
  return order
    .filter((id) => (counts.get(id) ?? 0) >= 2 && byId.has(id))
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || order.indexOf(a) - order.indexOf(b))
    .slice(0, limit)
    .map((id) => byId.get(id) as Track);
}

/**
 * «Escuchado hace poco» with the server history: what this device played since the app opened goes
 * first (it may not be counted yet), then the server list (all devices). Without server data, the
 * local history is used as before.
 */
export function mergedRecentTracks(
  sessionIds: number[],
  serverIds: number[] | null,
  localHistory: number[],
  byId: Map<number, Track>,
  limit = 12,
): Track[] {
  if (!serverIds || serverIds.length === 0) {
    return recentTracks(localHistory, byId, limit);
  }
  return recentTracks([...sessionIds, ...serverIds], byId, limit);
}

/**
 * «Lo que más escuchas» from server rankings (ids already ordered by counted plays). Falls back to the
 * local history when the server has nothing usable yet.
 */
export function mergedMostPlayed(
  serverIds: number[] | null,
  localHistory: number[],
  byId: Map<number, Track>,
  limit = 12,
): Track[] {
  const fromServer = (serverIds ?? []).filter((id) => byId.has(id)).slice(0, limit).map((id) => byId.get(id) as Track);
  return fromServer.length >= 3 ? fromServer : mostPlayedTracks(localHistory, byId, limit);
}

export function recentlyAdded(tracks: Track[], limit = 12): Track[] {
  return [...tracks].sort((a, b) => b.id - a.id).slice(0, limit);
}

/** «Me gusta» first, then the biggest lists. */
export function topPlaylists(playlists: Playlist[], limit = 6): Playlist[] {
  return [...playlists]
    .sort((a, b) => Number(b.name === 'Me gusta') - Number(a.name === 'Me gusta') || b.itemCount - a.itemCount)
    .slice(0, limit);
}

export function readHomeHidden(storage: Storage | null = safeStorage()): boolean {
  try {
    return storage?.getItem(HOME_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveHomeHidden(hidden: boolean, storage: Storage | null = safeStorage()): void {
  try {
    storage?.setItem(HOME_KEY, hidden ? '1' : '0');
  } catch {
    /* ignore */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
