import {
  isUrlLike,
  normalizeTrack,
  normalizeTrackList,
  playableTracks,
  trackAlbum,
  trackSecondary,
  trackSubtitle,
  trackTitle,
  visibleTagNames,
} from './track';

describe('normalizeTrack', () => {
  it('keeps the 0.1 fields and maps the 0.2 metadata', () => {
    const [track] = normalizeTrackList([
      {
        id: 7,
        path: 'uploads/songs/a.mp3',
        name: 'archivo',
        extension: 'mp3',
        contentHash: 'abc',
        title: 'Canción',
        secondaryTitle: '  Song  ',
        artist: 'Artista',
        album: 'Álbum',
        durationSeconds: 84,
        trackNumber: 2,
        tags: ['Live', '  ', 3, 'Rock'],
      },
    ]);

    expect(track).toMatchObject({
      id: 7,
      name: 'archivo',
      title: 'Canción',
      secondaryTitle: 'Song',
      artist: 'Artista',
      album: 'Álbum',
      durationSeconds: 84,
      trackNumber: 2,
      tags: ['Live', 'Rock'],
    });
    expect(trackTitle(track)).toBe('Canción');
    expect(trackSecondary(track)).toBe('Song');
    expect(trackSubtitle(track)).toBe('Artista · Álbum');
  });

  it('treats a blank secondary title as unset and missing tags as an empty list', () => {
    const track = normalizeTrack({ id: 2, name: 'a.mp3', title: 'A', secondaryTitle: '   ' });
    expect(track?.secondaryTitle).toBeNull();
    expect(track?.tags).toEqual([]);
    expect(trackSecondary(track)).toBe('');
  });

  it('falls back to name when title is missing and ignores rows without an id', () => {
    expect(normalizeTrack({ name: 'Solo' })).toBeNull();
    const track = normalizeTrack({ id: 1, name: 'Solo', extension: 'mp3' });
    expect(trackTitle(track)).toBe('Solo');
    expect(track?.artist).toBeNull();
    expect(trackSubtitle(track)).toBe('');
    expect(track?.archived).toBe(false);
    expect(track?.stored).toBe(true);
  });

  it('keeps an archived flag and leaves archived songs out of a normal queue', () => {
    const archived = normalizeTrack({ id: 4, name: 'a.mp3', archived: true });
    const active = normalizeTrack({ id: 5, name: 'b.mp3', archived: false });
    expect(archived?.archived).toBe(true);
    expect(playableTracks([archived!, active!]).map((track) => track.id)).toEqual([5]);
    expect(playableTracks([archived!, active!], 4).map((track) => track.id)).toEqual([4, 5]);
    const missing = normalizeTrack({ id: 6, name: 'c.mp3', stored: false });
    expect(missing?.stored).toBe(false);
    expect(playableTracks([missing!, active!]).map((track) => track.id)).toEqual([5]);
  });
});

describe('link-only album values', () => {
  const base = {
    id: 1,
    name: 'a.m4a',
    path: '',
    extension: 'm4a',
    title: 'A',
    secondaryTitle: null,
    artist: 'Artista',
    durationSeconds: 1,
    trackNumber: null,
  };

  it('hides a YouTube link stored as album but keeps real albums', () => {
    expect(isUrlLike('youtube.com/watch?v=Pau65G1B8w0')).toBe(true);
    expect(isUrlLike('https://www.youtube.com/watch?v=x')).toBe(true);
    expect(isUrlLike('El Dorado')).toBe(false);
    expect(isUrlLike('Live at YouTube Space')).toBe(false);
    const linked = { ...base, album: 'youtube.com/watch?v=Pau65G1B8w0', tags: ['youtube.com/watch?v=Pau65G1B8w0', 'Pop'] };
    expect(trackAlbum(linked)).toBe('');
    expect(trackSubtitle(linked)).toBe('Artista');
    expect(visibleTagNames(linked)).toEqual(['Pop']);
    const real = { ...base, album: 'El Dorado', tags: [] };
    expect(trackSubtitle(real)).toBe('Artista · El Dorado');
  });

  it('does not repeat the title or the artist as chips or as album', () => {
    const single = { ...base, title: 'Majestic', album: 'MAJESTIC', tags: ['MAJESTIC', 'artista', 'Chill', '2021'] };
    expect(visibleTagNames(single)).toEqual(['Chill', '2021']);
    expect(trackSubtitle(single)).toBe('Artista');
    expect(trackAlbum(single)).toBe('MAJESTIC');
  });
});
