/** How many playlists currently hold a song, for the player badge. */
export function playlistMembershipCount(ids: ReadonlySet<number> | readonly number[] | null | undefined): number {
  if (ids == null) {
    return 0;
  }
  if (Array.isArray(ids)) {
    return ids.length;
  }
  return (ids as ReadonlySet<number>).size;
}

/** Badge text when the song is in at least one playlist; otherwise hidden. */
export function playlistCountBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) {
    return '';
  }
  return String(Math.floor(count));
}

/** Apply an add/remove to a membership set without mutating the original. */
export function withPlaylistMembership(
  ids: ReadonlySet<number>,
  playlistId: number,
  present: boolean,
): ReadonlySet<number> {
  const next = new Set(ids);
  if (present) {
    next.add(playlistId);
  } else {
    next.delete(playlistId);
  }
  return next;
}
