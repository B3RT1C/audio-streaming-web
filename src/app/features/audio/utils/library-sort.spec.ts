import { Track } from '../models/track';
import { isLibrarySort, sortTracks } from './library-sort';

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
