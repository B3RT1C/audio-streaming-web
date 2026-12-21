import {
  playlistCountBadge,
  playlistMembershipCount,
  withPlaylistMembership,
} from './playlist-membership';

describe('playlist membership helpers', () => {
  it('counts membership from a set or array', () => {
    expect(playlistMembershipCount(null)).toBe(0);
    expect(playlistMembershipCount(undefined)).toBe(0);
    expect(playlistMembershipCount([])).toBe(0);
    expect(playlistMembershipCount([1, 2, 3])).toBe(3);
    expect(playlistMembershipCount(new Set([4, 5]))).toBe(2);
  });

  it('only shows a badge when the song is in at least one playlist', () => {
    expect(playlistCountBadge(0)).toBe('');
    expect(playlistCountBadge(-1)).toBe('');
    expect(playlistCountBadge(Number.NaN)).toBe('');
    expect(playlistCountBadge(1)).toBe('1');
    expect(playlistCountBadge(12.9)).toBe('12');
  });

  it('updates membership optimistically without mutating the source set', () => {
    const start = new Set([1, 2]);
    const added = withPlaylistMembership(start, 9, true);
    expect([...added].sort()).toEqual([1, 2, 9]);
    expect(start.has(9)).toBe(false);

    const removed = withPlaylistMembership(added, 2, false);
    expect([...removed].sort()).toEqual([1, 9]);
    expect(added.has(2)).toBe(true);
  });
});
