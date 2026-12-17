import { desiredLayers, planViewHistory, readViewHistory, screenKey, ViewHistoryMark } from './view-history';

describe('view history', () => {
  const home: ViewHistoryMark = { audio: true, screen: 'home', layers: [] };

  it('names an open playlist apart from the playlist list', () => {
    expect(screenKey('playlists', null)).toBe('playlists');
    expect(screenKey('playlists', 2)).toBe('playlist:2');
    expect(screenKey('home', null)).toBe('home');
  });

  it('reads only marks this app wrote', () => {
    expect(readViewHistory(null)).toBeNull();
    expect(readViewHistory({ audio: true, screen: 'home' })).toBeNull();
    expect(readViewHistory({ audio: true, screen: 'home', layers: ['player', 3] })).toEqual({
      audio: true,
      screen: 'home',
      layers: ['player'],
    });
  });

  it('seeds the first entry and pushes a new screen', () => {
    expect(planViewHistory(null, { screen: 'home', layers: [] }, false, [])).toEqual({ kind: 'seed', mark: home });
    expect(planViewHistory(home, { screen: 'playlists', layers: [] }, true, ['home'])).toEqual({
      kind: 'push',
      mark: { audio: true, screen: 'playlists', layers: [] },
    });
  });

  it('replaces the entry when only the filters change', () => {
    const player: ViewHistoryMark = { audio: true, screen: 'home', layers: ['player'] };
    expect(planViewHistory(player, { screen: 'home', layers: ['player'] }, true, ['home'])).toEqual({
      kind: 'replace',
      mark: player,
    });
    expect(planViewHistory(home, { screen: 'home', layers: [] }, false, ['home'])).toEqual({ kind: 'none' });
  });

  it('pushes the player, the queue and a dialog, then backs out one layer at a time', () => {
    expect(desiredLayers({ player: true, queue: false, dialog: null }, [])).toEqual(['player']);
    expect(desiredLayers({ player: true, queue: true, dialog: null }, ['player'])).toEqual(['player', 'queue']);
    expect(desiredLayers({ player: false, queue: true, dialog: null }, ['player', 'queue'])).toEqual([]);
    expect(desiredLayers({ player: true, queue: true, dialog: 'edit' }, ['player', 'queue'])).toEqual([
      'player',
      'queue',
      'dialog:edit',
    ]);

    const player: ViewHistoryMark = { audio: true, screen: 'home', layers: ['player'] };
    expect(planViewHistory(home, { screen: 'home', layers: ['player'] }, false, ['home'])).toEqual({
      kind: 'push',
      mark: player,
    });
    const queued: ViewHistoryMark = { audio: true, screen: 'home', layers: ['player', 'queue'] };
    expect(planViewHistory(player, { screen: 'home', layers: ['player', 'queue'] }, false, ['home'])).toEqual({
      kind: 'push',
      mark: queued,
    });
    expect(planViewHistory(queued, { screen: 'home', layers: ['player'] }, false, ['home'])).toEqual({
      kind: 'back',
      steps: 1,
    });
    expect(planViewHistory(queued, { screen: 'home', layers: [] }, false, ['home'])).toEqual({
      kind: 'back',
      steps: 2,
    });
  });

  it('drops open layers before entering another screen', () => {
    const player: ViewHistoryMark = { audio: true, screen: 'playlists', layers: ['player'] };
    expect(planViewHistory(player, { screen: 'artists', layers: [] }, true, ['home', 'playlists'])).toEqual({
      kind: 'back',
      steps: 1,
      then: { audio: true, screen: 'artists', layers: [] },
    });
  });

  it('returns from an open playlist to the list underneath', () => {
    const playlist: ViewHistoryMark = { audio: true, screen: 'playlist:2', layers: [] };
    expect(
      planViewHistory(playlist, { screen: 'playlists', layers: [] }, true, ['home', 'playlists', 'playlist:2']),
    ).toEqual({ kind: 'back', steps: 1 });
    const withPlayer: ViewHistoryMark = { audio: true, screen: 'playlist:2', layers: ['player'] };
    expect(
      planViewHistory(withPlayer, { screen: 'playlists', layers: [] }, true, ['home', 'playlists', 'playlist:2']),
    ).toEqual({ kind: 'back', steps: 2 });
    const artist: ViewHistoryMark = { audio: true, screen: 'artists', layers: ['player'] };
    expect(planViewHistory(artist, { screen: 'home', layers: [] }, true, ['home', 'playlists', 'artists'])).toEqual({
      kind: 'back',
      steps: 1,
      then: { audio: true, screen: 'home', layers: [] },
    });
  });
});
