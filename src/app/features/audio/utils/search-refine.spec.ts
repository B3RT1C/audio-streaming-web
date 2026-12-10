import { Track } from '../models/track';
import { applySearchRefine, buildSearchTagList, EMPTY_SEARCH_REFINE, filterSearchTags, searchRefineActive, shownSearchTags } from './search-refine';

const track = (id: number, minutes: number, archived = false): Track =>
  ({ id, name: 'a', title: 'A', artist: null, album: null, durationSeconds: minutes * 60, archived, tags: [] }) as unknown as Track;

describe('search refine', () => {
  const stats = new Map([
    [1, { plays: 4, listenedSeconds: 600 }],
    [2, { plays: 1, listenedSeconds: 30 }],
  ]);

  it('is inactive until a limit or the archived choice is set', () => {
    expect(searchRefineActive(EMPTY_SEARCH_REFINE)).toBe(false);
    expect(searchRefineActive({ ...EMPTY_SEARCH_REFINE, minPlays: 2 })).toBe(true);
    expect(searchRefineActive({ ...EMPTY_SEARCH_REFINE, archived: 'archived' })).toBe(true);
  });

  it('filters by plays, listened minutes, duration and archived', () => {
    const tracks = [track(1, 3), track(2, 1), track(3, 8, true)];
    expect(applySearchRefine(tracks, stats, { ...EMPTY_SEARCH_REFINE, minPlays: 2 }).map((item) => item.id)).toEqual([1]);
    expect(applySearchRefine(tracks, stats, { ...EMPTY_SEARCH_REFINE, minListenedMinutes: 5 }).map((item) => item.id)).toEqual([1]);
    expect(applySearchRefine(tracks, stats, { ...EMPTY_SEARCH_REFINE, minDurationMinutes: 5 }).map((item) => item.id)).toEqual([3]);
    expect(applySearchRefine(tracks, stats, { ...EMPTY_SEARCH_REFINE, archived: 'archived' }).map((item) => item.id)).toEqual([3]);
    expect(applySearchRefine(tracks, stats, { ...EMPTY_SEARCH_REFINE, archived: 'active' }).map((item) => item.id)).toEqual([1, 2]);
  });

  it('lists catalogue tags and keeps song tags that are not in the catalogue', () => {
    expect(
      buildSearchTagList(['Viaje', 'Suelta'], [
        { name: 'viaje', audioCount: 3 },
        { name: 'Vacía', audioCount: 0 },
      ]),
    ).toEqual([
      { name: 'Suelta', count: null },
      { name: 'viaje', count: 3 },
    ]);
  });

  it('filters tag names and keeps the full list when the query is empty', () => {
    const tags = [{ name: 'Ciudad' }, { name: 'Costa' }, { name: 'Viaje' }];
    expect(filterSearchTags(tags, '').map((tag) => tag.name)).toEqual(['Ciudad', 'Costa', 'Viaje']);
    expect(filterSearchTags(tags, 'co').map((tag) => tag.name)).toEqual(['Costa']);
    expect(filterSearchTags(tags, 'viaje').map((tag) => tag.name)).toEqual(['Viaje']);
    expect(filterSearchTags(tags, 'noche')).toEqual([]);
  });

  it('shows the selected tag and the last five searches', () => {
    const tags = ['Ciudad', 'Costa', 'Taller', 'Viaje', 'Noche', 'Mar', 'Eco'].map((name) => ({ name }));
    expect(shownSearchTags(tags, ['Eco', 'Mar', 'Noche', 'Taller', 'Costa', 'Ciudad'], 'Viaje').map((tag) => tag.name)).toEqual([
      'Viaje',
      'Eco',
      'Mar',
      'Noche',
      'Taller',
      'Costa',
    ]);
    expect(shownSearchTags(tags, ['Viaje', 'Costa'], 'Viaje').map((tag) => tag.name)).toEqual(['Viaje', 'Costa']);
    expect(shownSearchTags(tags, [], '')).toEqual([]);
  });
});
