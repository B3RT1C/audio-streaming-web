import { Track } from '../models/track';
import { addRecentSearch, filterSearchTracks, indexTracks, searchByName, searchTracks, songTagChoices } from './quick-search';

const t = (id: number, title: string, artist: string | null, album: string | null = null): Track =>
  ({ id, name: title, title, artist, album, secondaryTitle: null, tags: [] }) as unknown as Track;

describe('quick search', () => {
  const index = indexTracks([
    t(1, 'One More Time', 'Daft Punk', 'Discovery'),
    t(2, 'Around the World', 'Daft Punk'),
    t(3, 'Canción de Daft', 'Otro'),
    t(4, 'Árbol', 'Bebe'),
  ]);

  it('needs every term, ignores accents and ranks title hits first', () => {
    expect(searchTracks(index, 'daft').map((x) => x.id)).toEqual([3, 1, 2]);
    expect(searchTracks(index, 'daft discovery').map((x) => x.id)).toEqual([1]);
    expect(searchTracks(index, 'arbol').map((x) => x.id)).toEqual([4]);
    expect(searchTracks(index, '   ')).toEqual([]);
  });

  it('finds a song by its tag and lists that tag once', () => {
    const tagged = indexTracks([
      { ...t(1, 'One More Time', 'Daft Punk', 'Discovery'), tags: ['Viaje'] },
      { ...t(2, 'Around the World', 'Daft Punk'), tags: ['viaje'] },
      t(3, 'Canción de Daft', 'Otro'),
    ]);
    expect(searchTracks(tagged, 'viaje').map((item) => item.id)).toEqual([1, 2]);
    expect(songTagChoices(tagged.map((entry) => entry.track))).toEqual(['Viaje']);
    expect(filterSearchTracks(tagged, '', 'Viaje').map((item) => item.id)).toEqual([1, 2]);
    expect(filterSearchTracks(tagged, 'around', 'Viaje').map((item) => item.id)).toEqual([2]);
    expect(filterSearchTracks(tagged, '', '')).toEqual([]);
  });

  it('matches names with prefix hits first', () => {
    const names = searchByName([{ name: 'The Daft' }, { name: 'Daft Punk' }, { name: 'Bebe' }], 'daft').map((x) => x.name);
    expect(names).toEqual(['Daft Punk', 'The Daft']);
  });

  it('keeps recent searches unique, newest first and capped', () => {
    let list: string[] = [];
    for (const q of ['a', 'b', 'Á', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) {
      list = addRecentSearch(list, q);
    }
    expect(list[0]).toBe('i');
    expect(list.length).toBe(8);
    expect(list.filter((x) => x.toLowerCase() === 'a' || x === 'Á').length).toBeLessThanOrEqual(1);
  });
});
