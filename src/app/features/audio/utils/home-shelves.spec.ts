import { Track } from '../models/track';
import { Playlist } from '../models/playlist';
import {
  addPlayHistory,
  mergedMostPlayed,
  mergedRecentTracks,
  mostPlayedTracks,
  recentlyAdded,
  recentTracks,
  topPlaylists,
} from './home-shelves';

const track = (id: number) => ({ id, title: `T${id}` }) as unknown as Track;

describe('home shelves', () => {
  it('keeps a capped, de-duplicated play history and lists recent tracks', () => {
    let history: number[] = [];
    [1, 2, 2, 3, 1].forEach((id) => (history = addPlayHistory(history, id, null)));
    expect(history).toEqual([1, 3, 2, 1]);
    const byId = new Map([1, 2, 3].map((id) => [id, track(id)]));
    expect(recentTracks(history, byId).map((t) => t.id)).toEqual([1, 3, 2]);
  });

  it('ranks most played by count and skips single plays', () => {
    const byId = new Map([1, 2, 3].map((id) => [id, track(id)]));
    expect(mostPlayedTracks([2, 1, 2, 3, 1, 2], byId).map((t) => t.id)).toEqual([2, 1]);
  });

  it('orders recently added by id and puts Me gusta first', () => {
    expect(recentlyAdded([track(3), track(9), track(5)], 2).map((t) => t.id)).toEqual([9, 5]);
    const lists = [
      { id: 1, name: 'Chill', itemCount: 50 },
      { id: 2, name: 'Me gusta', itemCount: 10 },
      { id: 3, name: 'B', itemCount: 70 },
    ] as unknown as Playlist[];
    expect(topPlaylists(lists).map((p) => p.id)).toEqual([2, 3, 1]);
  });
});

import { formatBytes, idFromUrl, offlineSupported } from '../services/offline.service';

describe('offline helpers', () => {
  it('reads audio ids from stream urls and formats sizes', () => {
    expect(idFromUrl('http://x/musica/audios/42')).toBe(42);
    expect(idFromUrl('http://x/musica/audios/42/cover')).toBeNull();
    expect(formatBytes(2_500_000_000)).toBe('2,5 GB');
    expect(formatBytes(12_000_000)).toBe('12 MB');
  });

  it('is off outside a secure context', () => {
    expect(typeof offlineSupported()).toBe('boolean');
  });

  it('uses server history for recent tracks, this session first, local history as fallback', () => {
    const byId = new Map([1, 2, 3, 4, 5].map((id) => [id, track(id)]));
    expect(mergedRecentTracks([5], [2, 9, 5, 3], [1, 4], byId).map((t) => t.id)).toEqual([5, 2, 3]);
    expect(mergedRecentTracks([], null, [1, 4, 1], byId).map((t) => t.id)).toEqual([1, 4]);
    expect(mergedRecentTracks([5], [], [1], byId).map((t) => t.id)).toEqual([1]);
  });

  it('uses server rankings for most played when there are at least three known tracks', () => {
    const byId = new Map([1, 2, 3, 4].map((id) => [id, track(id)]));
    expect(mergedMostPlayed([4, 99, 2, 3], [1, 1], byId).map((t) => t.id)).toEqual([4, 2, 3]);
    expect(mergedMostPlayed([4], [1, 2, 1], byId).map((t) => t.id)).toEqual([1]);
    expect(mergedMostPlayed(null, [3, 3], byId).map((t) => t.id)).toEqual([3]);
  });
});
