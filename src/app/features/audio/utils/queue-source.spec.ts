import { inferLibrarySource, normalizeQueueSource, queueSourceLabel, queueSourceShort } from './queue-source';

describe('queue source', () => {
  it('labels sources Spotify-style and keeps names as given', () => {
    expect(queueSourceLabel({ kind: 'playlist', id: 7, name: 'Chill' })).toBe('Reproduciendo desde playlist');
    expect(queueSourceShort({ kind: 'playlist', id: 7, name: '  Chill  ' })).toBe('  Chill  ');
    expect(queueSourceShort({ kind: 'search', name: 'luna', query: 'luna' })).toBe('Búsqueda: luna');
    expect(queueSourceLabel({ kind: 'ranking', name: 'Canciones más escuchadas' })).toBe('Reproduciendo desde estadísticas');
  });

  it('accepts saved sources and rejects junk', () => {
    expect(normalizeQueueSource({ kind: 'playlist', id: 7, name: 'Chill' })).toEqual({ kind: 'playlist', id: 7, name: 'Chill' });
    expect(normalizeQueueSource({ kind: 'playlist', name: 'Sin id' })).toBeNull();
    expect(normalizeQueueSource({ kind: 'nope', name: 'x' })).toBeNull();
    expect(normalizeQueueSource({ kind: 'artist', name: '' })).toBeNull();
    expect(normalizeQueueSource('x')).toBeNull();
    const filter = normalizeQueueSource({
      kind: 'filter',
      name: 'Rock',
      filters: { q: '', artist: 'Ana', tags: ['a', 3], tokens: [{ type: 'genre', value: 'Rock' }, { bad: 1 }] },
    });
    expect(filter?.filters).toEqual({
      q: '',
      title: '',
      artist: 'Ana',
      tags: ['a'],
      artistTags: [],
      playlistTags: [],
      tokens: [{ type: 'genre', value: 'Rock' }],
    });
  });

  it('names an old saved queue «Biblioteca» only when it is exactly the whole library', () => {
    expect(inferLibrarySource([3, 1, 2], [[1, 2, 3]])).toEqual({ kind: 'library', name: 'Biblioteca' });
    expect(inferLibrarySource([3, 1], [[1, 2, 3], [1, 3]])).toEqual({ kind: 'library', name: 'Biblioteca' });
    expect(inferLibrarySource([3, 1], [[1, 2, 3]])).toBeNull();
    expect(inferLibrarySource([1, 1, 2], [[1, 2]])).toBeNull();
    expect(inferLibrarySource([1], [[1]])).toBeNull();
  });
});
