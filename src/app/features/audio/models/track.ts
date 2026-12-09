import { asNumber, asString, isRecord } from '../utils/json';
import { AssignedTag, assignedNames, normalizeAssignedTags, TagWrite } from '../utils/tag-assignment';

/**
 * Catalog row. 0.1 fields stay. 0.2 adds title, artist, album, duration and
 * track number. 0.3 adds secondaryTitle and tags. 0.4 filters are query
 * parameters, not new fields on the track. Adjust `normalizeTrack` if
 * the wire names move.
 */
export interface Track {
  id: number;
  path: string;
  name: string;
  extension: string;
  contentHash?: string;
  checksum?: string;
  updatedAt?: string;
  title: string | null;
  secondaryTitle: string | null;
  artist: string | null;
  album: string | null;
  durationSeconds: number | null;
  trackNumber: number | null;
  tags: string[];
  /** Typed tags when the API sends them. Plain names stay free tags. */
  tagItems?: AssignedTag[];
  /** Integrated loudness (LUFS) measured by the backend; null until analysed. */
  loudnessLufs?: number | null;
  truePeakDb?: number | null;
  /** Kept in the library, shown dimmed, and left out of shuffle while under review. */
  archived?: boolean;
  /** False when the song is only a note and its file is not on the server. */
  stored?: boolean;
}

/**
 * Body of PATCH /audios/{id}. Omitted fields stay as they are.
 * `secondaryTitle: null` (or a blank string, which the client sends as null) clears it.
 * Tags are not part of this body: use PUT /audios/{id}/tags.
 */
export interface TrackMetadataPatch {
  title?: string;
  secondaryTitle?: string | null;
  artist?: string;
  album?: string;
  trackNumber?: number | null;
  archived?: boolean;
}

export interface TrackEdit {
  patch: TrackMetadataPatch;
  /** Editable tag names. Derived tags are not included. */
  tags: string[];
  /** Typed replacement. Free tags are strings; the rest are `{ type, name }`. */
  assignments?: TagWrite[];
}

export interface TrackRow {
  audioId: number;
  track: Track | null;
}

export const API_PATHS = {
  audios: '/audios',
  playlists: '/playlists',
  artists: '/artists',
  tags: '/tags',
  tagTypes: '/tag-types',
  filterSuggest: '/filter/suggest',
  syncStatus: '/sync/status',
  plays: '/plays',
  stats: '/stats',
} as const;

export function normalizeTrackList(raw: unknown): Track[] {
  const list = Array.isArray(raw) ? raw : [];
  return list.map(normalizeTrack).filter((track): track is Track => track != null);
}

export function normalizeTrack(raw: unknown): Track | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = asNumber(raw['id']);
  if (id == null) {
    return null;
  }
  const name = asString(raw['name']) ?? asString(raw['title']) ?? '';
  const tagItems = normalizeAssignedTags(raw['tags']);
  return {
    id,
    path: asString(raw['path']) ?? '',
    name,
    extension: asString(raw['extension']) ?? '',
    contentHash: asString(raw['contentHash']) ?? undefined,
    checksum: asString(raw['checksum']) ?? undefined,
    updatedAt: asString(raw['updatedAt']) ?? undefined,
    title: asString(raw['title']),
    secondaryTitle: blankToNull(asString(raw['secondaryTitle'])),
    artist: asString(raw['artist']),
    album: asString(raw['album']),
    durationSeconds: asNumber(raw['durationSeconds']),
    trackNumber: asNumber(raw['trackNumber']),
    tags: assignedNames(tagItems),
    tagItems,
    loudnessLufs: asNumber(raw['loudnessLufs']),
    truePeakDb: asNumber(raw['truePeakDb']),
    archived: raw['archived'] === true,
    stored: raw['stored'] !== false,
  };
}

/** Songs under review stay out of shuffle and of a list queue, unless one was opened on purpose. */
export function playableTracks(tracks: readonly Track[], keepId?: number): Track[] {
  return tracks.filter((track) => track.id === keepId || (track.archived !== true && track.stored !== false));
}

export function trackTitle(track: Track | null | undefined): string {
  if (!track) {
    return 'Sin título';
  }
  const title = track.title?.trim();
  if (title) {
    return title;
  }
  const name = track.name?.trim();
  return name || 'Sin título';
}

export function trackSecondary(track: Track | null | undefined): string {
  return track?.secondaryTitle?.trim() ?? '';
}

const URL_LIKE = /^(?:https?:\/\/|www\.)|(?:^|[./])(?:youtube\.com|youtu\.be)\//i;

/** Downloaded files sometimes carry the source link as album; it is not shown as one. */
export function isUrlLike(value: string | null | undefined): boolean {
  return !!value && URL_LIKE.test(value.trim());
}

/** Album for display: blank when the stored value is only a link. The data is not changed. */
export function trackAlbum(track: Track | null | undefined): string {
  const album = track?.album?.trim() ?? '';
  return isUrlLike(album) ? '' : album;
}

/**
 * Tag names worth showing as chips. Hides link-only derived album tags and tags
 * that only repeat what the row already says (a single's album equal to its
 * title, or the artist name), so rows stay one line tall on phones.
 */
export function visibleTagNames(track: Track | null | undefined): string[] {
  if (!track) {
    return [];
  }
  const shown = new Set([foldTag(track.title), foldTag(track.artist)].filter(Boolean));
  return (track.tags ?? []).filter((tag) => !isUrlLike(tag) && !shown.has(foldTag(tag)));
}

function foldTag(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase();
}

export function trackShownAlbum(track: Track | null | undefined): string {
  const album = trackAlbum(track);
  if (!album || foldTag(album) === foldTag(track?.title)) {
    return '';
  }
  return album;
}

export function trackSubtitle(track: Track | null | undefined): string {
  if (!track) {
    return '';
  }
  const artist = track.artist?.trim() ?? '';
  const album = trackShownAlbum(track);
  if (artist && album) {
    return `${artist} · ${album}`;
  }
  return artist || album;
}

function blankToNull(value: string | null): string | null {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
