import { Track } from '../models/track';
import { parseSavedSession, restoreQueue, toSavedSession } from './player-session';

function track(id: number): Track {
  return {
    id,
    name: `${id}.mp3`,
    path: '',
    extension: 'mp3',
    title: `T${id}`,
    secondaryTitle: null,
    artist: 'A',
    album: null,
    durationSeconds: 100,
    trackNumber: null,
    tags: [],
  } as Track;
}

describe('player session', () => {
  const queue = [track(10), track(20), track(30)];

  it('round-trips the queue, cursor and position', () => {
    const saved = toSavedSession(queue, { index: 1, shuffle: false, repeat: 'all', order: [], cursor: 0 }, 42.7);
    const parsed = parseSavedSession(JSON.stringify(saved));
    expect(parsed).toMatchObject({ ids: [10, 20, 30], index: 1, repeat: 'all', position: 42 });
    const restored = restoreQueue(parsed!, queue);
    expect(restored?.tracks.map((t) => t.id)).toEqual([10, 20, 30]);
    expect(restored?.cursor).toEqual({ index: 1, shuffle: false, repeat: 'all', order: [], cursor: 0 });
    expect(restored?.position).toBe(42);
  });

  it('saves nothing for an empty queue and ignores junk', () => {
    expect(toSavedSession([], { index: -1, shuffle: false, repeat: 'off', order: [], cursor: 0 }, 0)).toBeNull();
    expect(parseSavedSession('not json')).toBeNull();
    expect(parseSavedSession(JSON.stringify({ v: 2, ids: [1], index: 0 }))).toBeNull();
    expect(parseSavedSession(JSON.stringify({ v: 1, ids: [1], index: 5 }))).toBeNull();
    expect(parseSavedSession(null)).toBeNull();
  });

  it('drops tracks that left the library and keeps the shuffle order', () => {
    const saved = toSavedSession(queue, { index: 2, shuffle: true, repeat: 'off', order: [2, 0, 1], cursor: 0 }, 5)!;
    const restored = restoreQueue(saved, [track(10), track(30)]);
    expect(restored?.tracks.map((t) => t.id)).toEqual([10, 30]);
    expect(restored?.cursor).toEqual({ index: 1, shuffle: true, repeat: 'off', order: [1, 0], cursor: 0 });
    expect(restored?.position).toBe(5);
  });

  it('moves to the next surviving track from the start when the current one is gone', () => {
    const saved = toSavedSession(queue, { index: 1, shuffle: false, repeat: 'off', order: [], cursor: 0 }, 50)!;
    const restored = restoreQueue(saved, [track(10), track(30)]);
    expect(restored?.cursor.index).toBe(1);
    expect(restored?.tracks[1].id).toBe(30);
    expect(restored?.position).toBe(0);
    expect(restoreQueue(saved, [track(99)])).toBeNull();
  });

  it('keeps where the queue came from, and older saves without it still restore', () => {
    const cursor = { index: 0, shuffle: false, repeat: 'off' as const, order: [], cursor: 0 };
    const saved = toSavedSession(queue, cursor, 0, new Date(), { kind: 'playlist', id: 7, name: 'Chill' });
    const restored = restoreQueue(parseSavedSession(JSON.stringify(saved))!, queue);
    expect(restored?.source).toEqual({ kind: 'playlist', id: 7, name: 'Chill' });
    const old = { ...toSavedSession(queue, cursor, 0)!, source: { kind: 'bogus' } };
    expect(restoreQueue(parseSavedSession(JSON.stringify(old))!, queue)?.source).toBeNull();
  });

  it('remembers which songs were added by hand', () => {
    const cursor = { index: 0, shuffle: false, repeat: 'off' as const, order: [], cursor: 0 };
    const saved = toSavedSession(queue, cursor, 0, new Date(), null, [false, true, true]);
    const restored = restoreQueue(parseSavedSession(JSON.stringify(saved))!, queue);
    expect(restored?.manual).toEqual([false, true, true]);
    const dropped = restoreQueue(saved!, [track(10), track(30)]);
    expect(dropped?.manual).toEqual([false, true]);
    expect(restoreQueue(parseSavedSession(JSON.stringify(toSavedSession(queue, cursor, 0)!))!, queue)?.manual).toEqual([
      false,
      false,
      false,
    ]);
  });
});
