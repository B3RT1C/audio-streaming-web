import { Track } from '../models/track';
import { SortablePlaylistItem, isLibrarySort, sortPlaylistItems, sortTracks } from './library-sort';

const t = (id: number, title: string, artist: string | null): Track =>
  ({ id, name: title, path: '', extension: 'mp3', title, secondaryTitle: null, artist, album: null, durationSeconds: 1, trackNumber: null, tags: [] }) as Track;

describe('library sort', () => {
  const tracks = [t(2, 'Ébano', 'beta'), t(1, 'zeta', null), t(3, 'alfa', 'Álvaro'), t(4, 'Canción 10', 'beta'), t(5, 'Canción 9', 'beta'), t(6, '------', 'beta')];

  it('orders by id, title (accents and case ignored, numbers natural) or artist', () => {
    expect(sortTracks(tracks, 'oldest').map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(sortTracks(tracks, 'newest').map((x) => x.id)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(sortTracks(tracks, 'title').map((x) => x.id)).toEqual([3, 5, 4, 2, 1, 6]);
    expect(sortTracks(tracks, 'artist').map((x) => x.id)).toEqual([3, 5, 4, 2, 6, 1]);
    expect(tracks[0].id).toBe(2);
  });

  it('validates stored values', () => {
    expect(isLibrarySort('title')).toBe(true);
    expect(isLibrarySort('size')).toBe(false);
  });
});

describe('playlist sort', () => {
  const item = (
    audioId: number,
    position: number,
    addedAt: string,
    title: string,
    artist: string,
  ): SortablePlaylistItem => ({
    position,
    audioId,
    addedAt,
    audio: t(audioId, title, artist),
  });

  const items = [
    item(9, 1, '2026-01-02T00:00:00Z', 'zeta', 'beta'),
    item(4, 2, '2026-03-01T00:00:00Z', 'alfa', 'Álvaro'),
    item(2, 3, '2026-01-01T00:00:00Z', 'Ébano', 'beta'),
  ];

  it('keeps the saved order, and sorts added dates by this playlist rather than the song id', () => {
    expect(sortPlaylistItems(items, 'manual').map((entry) => entry.audioId)).toEqual([9, 4, 2]);
    expect(sortPlaylistItems(items, 'oldest').map((entry) => entry.audioId)).toEqual([2, 9, 4]);
    expect(sortPlaylistItems(items, 'newest').map((entry) => entry.audioId)).toEqual([4, 9, 2]);
    expect(sortPlaylistItems(items, 'title').map((entry) => entry.audioId)).toEqual([4, 2, 9]);
    expect(sortPlaylistItems(items, 'artist').map((entry) => entry.audioId)).toEqual([4, 2, 9]);
    expect(items.map((entry) => entry.audioId)).toEqual([9, 4, 2]);
  });
});
