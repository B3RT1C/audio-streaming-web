import { asNumber, asString, isRecord } from '../utils/json';
import { AssignedTag, assignedNames, normalizeAssignedTags } from '../utils/tag-assignment';
import { normalizeTrack, Track } from './track';

/**
 * Playlist wire format from audio-streaming-backend 0.3.0.
 *
 * GET /playlists returns summaries: { id, name, createdAt, updatedAt, itemCount, tags } and omits items.
 * GET/POST/PATCH /playlists/{id}, PUT /playlists/{id}/items and PUT /playlists/{id}/tags return items.
 * Each item is { position, audioId, audio, addedAt }. position is 1-based and may contain gaps.
 * addedAt is when the song was saved in this playlist; reordering does not change it.
 * audio includes secondaryTitle and tags. POST /playlists/{id}/items returns that item, not the playlist.
 */
export interface PlaylistItem {
  position: number;
  audioId: number;
  audio: Track | null;
  /** When this song was saved in this playlist. Null on payloads from older servers. */
  addedAt: string | null;
}

export interface Playlist {
  id: number;
  name: string;
  /** Track count. Summaries only have this; a loaded playlist also has items. */
  itemCount: number;
  /**
   * null when the payload omitted items (the list endpoint).
   * [] means the playlist was loaded and is empty.
   */
  items: PlaylistItem[] | null;
  tags: string[];
  tagItems?: AssignedTag[];
  /** First song's id (backend 0.5.4+), used for the playlist art. */
  coverAudioId?: number | null;
}

export function normalizePlaylistList(raw: unknown): Playlist[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map(normalizePlaylist).filter((playlist): playlist is Playlist => playlist != null);
}

export function normalizePlaylist(raw: unknown): Playlist | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = asNumber(raw['id']);
  if (id == null) {
    return null;
  }
  const name = asString(raw['name'])?.trim() || 'Sin nombre';
  const items = normalizeItems(raw['items']);
  const reported = asNumber(raw['itemCount']);
  const itemCount = items != null ? items.length : (reported ?? 0);
  const tagItems = normalizeAssignedTags(raw['tags']);
  const reportedCover = asNumber(raw['coverAudioId']);
  const coverAudioId = items != null ? (items[0]?.audioId ?? null) : (reportedCover ?? null);
  const playlist: Playlist = { id, name, itemCount, items, tags: assignedNames(tagItems), tagItems };
  if (coverAudioId != null) {
    playlist.coverAudioId = coverAudioId;
  }
  return playlist;
}

/** Body of POST /playlists/{id}/items: { position, audioId, audio }. */
export function normalizePlaylistItem(raw: unknown, index = 0): PlaylistItem | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { position: index + 1, audioId: raw, audio: null, addedAt: null };
  }
  if (!isRecord(raw)) {
    return null;
  }
  const nested = isRecord(raw['audio']) ? normalizeTrack(raw['audio']) : null;
  const audioId = asNumber(raw['audioId']) ?? nested?.id ?? null;
  if (audioId == null) {
    return null;
  }
  const position = asNumber(raw['position']) ?? index + 1;
  return { position, audioId, audio: nested, addedAt: asString(raw['addedAt']) };
}

function normalizeItems(raw: unknown): PlaylistItem[] | null {
  if (raw == null) {
    return null;
  }
  if (!Array.isArray(raw)) {
    return null;
  }
  const items: PlaylistItem[] = [];
  raw.forEach((entry, index) => {
    const item = normalizePlaylistItem(entry, index);
    if (item) {
      items.push(item);
    }
  });
  return items.sort((left, right) => left.position - right.position || left.audioId - right.audioId);
}
