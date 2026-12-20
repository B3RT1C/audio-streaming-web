import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PLAYER_SESSION_STORAGE_KEY } from '../../utils/player-session';
import { AudioPlayer } from './audio-player';

describe('AudioPlayer', () => {
  let fixture: ComponentFixture<AudioPlayer>;
  let http: HttpTestingController;

  function flushMembershipRequests(): void {
    http.match((request) => /\/audios\/\d+\/playlists$/.test(request.url)).forEach((request) => request.flush([]));
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AudioPlayer],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    history.replaceState(history.state, '', '/');
    localStorage.removeItem('audio-streaming.play-events');
    localStorage.removeItem(PLAYER_SESSION_STORAGE_KEY);
    fixture = TestBed.createComponent(AudioPlayer);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne((request) => request.url.endsWith('/audios') && !request.params.has('q')).flush([
      {
        id: 4,
        name: 'song.mp3',
        path: 'p',
        extension: 'mp3',
        title: 'Noche',
        secondaryTitle: 'Night',
        artist: 'Luna',
        album: 'Azul',
        durationSeconds: 95,
        trackNumber: 3,
        tags: ['Directo'],
      },
    ]);
    http.expectOne((request) => request.url.endsWith('/playlists')).flush([
      {
        id: 7,
        name: 'Viaje',
        itemCount: 9,
        createdAt: '2026-11-16T00:00:00Z',
        updatedAt: '2026-11-16T00:00:00Z',
      },
    ]);
    fixture.detectChanges();
    // «Inicio» asks the server for recent / most played tracks; no history in these tests.
    http.match((request) => request.url.includes('/stats/')).forEach((request) => request.flush([]));
    flushMembershipRequests();
  });

  afterEach(() => {
    flushMembershipRequests();
    http.verify();
  });

  it('shows the library returned by the API', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Noche');
    expect(text).toContain('Night');
    expect(text).toContain('Luna');
    expect(text).toContain('Azul');
    expect(text).not.toContain('Directo');
    expect(text).toContain('1:35');
    fixture.componentInstance.showSection('search');
    http.match((request) => request.url.includes('/stats/')).forEach((request) => request.flush([]));
    http.expectOne((request) => request.method === 'GET' && request.url.includes('/tags')).flush([]);
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/artists')).flush([
      { id: 4, name: 'Luna', audioCount: 9, tags: [] },
    ]);
    fixture.detectChanges();
    const search = fixture.nativeElement.querySelector('.search-box input[type="search"]') as HTMLInputElement;
    expect(search.placeholder).toBe('Canciones, artistas, playlists o etiquetas');
    fixture.componentInstance.searchText.set('luna');
    fixture.detectChanges();
    const found = fixture.nativeElement.textContent as string;
    expect(found).toContain('Artistas');
    expect(found).toContain('Noche');
    expect(fixture.componentInstance.searchSongs().length).toBeGreaterThan(0);
    fixture.componentInstance.rememberSearch();
    expect(fixture.componentInstance.recentSearches()[0]).toBe('luna');
    fixture.componentInstance.searchText.set('');
    fixture.componentInstance.clearRecentSearches();
    const chip = fixture.nativeElement.querySelector('.playlist-chip') as HTMLElement;
    expect(chip.textContent).toContain('Viaje');
    expect(chip.textContent).toContain('9');
    http.match((request) => request.url.includes('/tag-types')).forEach((request) => request.flush([]));
  });

  it('plays a playlist from its detail, using nested audio and position order with gaps', () => {
    fixture.componentInstance.openPlaylist(7);
    http.expectOne((request) => request.url.endsWith('/playlists/7')).flush({
      id: 7,
      name: 'Viaje',
      itemCount: 2,
      items: [
        {
          position: 4,
          audioId: 4,
          audio: {
            id: 4,
            name: 'song.mp3',
            path: 'p',
            extension: 'mp3',
            title: 'Noche',
            secondaryTitle: 'Night',
            artist: 'Luna',
            album: 'Azul',
            durationSeconds: 95,
            trackNumber: 3,
            tags: ['Directo'],
          },
        },
        {
          position: 1,
          audioId: 9,
          audio: {
            id: 9,
            name: 'otra.mp3',
            path: 'p',
            extension: 'mp3',
            title: 'Amanecer',
            artist: 'Sol',
            album: 'Rojo',
            durationSeconds: 12,
            trackNumber: 1,
          },
        },
      ],
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text.indexOf('Amanecer')).toBeGreaterThan(-1);
    expect(text.indexOf('Amanecer')).toBeLessThan(text.indexOf('Noche'));
    expect(text).toContain('Night');
    expect(text).not.toContain('Directo');
    expect(text).toContain('2 canciones');
    const chip = fixture.nativeElement.querySelector('.playlist-chip') as HTMLElement;
    expect(chip.textContent).toContain('2');
    expect(chip.textContent).not.toContain('9');

    // «Reproduciendo desde playlist · Viaje» in the full player, and tapping it goes back there.
    const player = fixture.componentInstance;
    player.playActivePlaylist();
    expect(player.player.queueSource()).toEqual({ kind: 'playlist', id: 7, name: 'Viaje' });
    player.player.fullView.set(true);
    fixture.detectChanges();
    const source = fixture.nativeElement.querySelector('.full-source') as HTMLButtonElement;
    expect(source.textContent).toContain('Reproduciendo desde playlist');
    expect(source.textContent).toContain('Viaje');
    (fixture.nativeElement.querySelector('.queue-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.queue-source')?.textContent).toContain('Siguiente desde: Viaje');
    player.activePlaylist.set(null);
    source.click();
    expect(player.player.fullView()).toBe(false);
    http.expectOne((request) => request.url.endsWith('/playlists/7')).flush({ id: 7, name: 'Viaje', itemCount: 0, items: [] });
    http.match(() => true).forEach((request) => request.flush(null));
  });

  it('names the queue source after the view it was played from', () => {
    const player = fixture.componentInstance;
    expect(player.queueSourceHere()).toEqual({ kind: 'library', name: 'Biblioteca' });
    player.searchArtist('Luna');
    http.match(() => true).forEach((request) => request.flush([]));
    expect(player.queueSourceHere()).toEqual({ kind: 'artist', name: 'Luna' });
    player.showSection('search');
    http.match(() => true).forEach((request) => request.flush([]));
    player.searchText.set('noche');
    expect(player.queueSourceHere()).toEqual({ kind: 'search', name: 'noche', query: 'noche' });
  });

  it('reloads the library after an upload that answers with a message and no id', async () => {
    const file = new File(['abcd'], 'nueva.mp3', { type: 'audio/mpeg' });
    fixture.componentInstance.confirmUploadDialog([{ file, name: 'Nueva' }]);

    const post = http.expectOne((request) => request.url.endsWith('/audios') && request.method === 'POST');
    expect(post.request.body).toBeInstanceOf(FormData);
    post.flush({ message: 'File received' }, { status: 201, statusText: 'Created' });
    await fixture.whenStable();

    const reload = http.expectOne(
      (request) => request.url.endsWith('/audios') && request.method === 'GET' && !request.params.has('q'),
    );
    reload.flush([
      {
        id: 4,
        name: 'song.mp3',
        path: 'p',
        extension: 'mp3',
        title: 'Noche',
        artist: 'Luna',
        album: 'Azul',
        durationSeconds: 95,
        trackNumber: 3,
      },
      {
        id: 12,
        name: 'Nueva',
        path: 'p',
        extension: 'mp3',
        title: 'Nueva',
        artist: null,
        album: null,
        durationSeconds: 3,
        trackNumber: null,
      },
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Nueva');
  });

  it('saves a secondary title without rewriting the main title, then replaces tags', () => {
    const track = fixture.componentInstance.catalog()[0];
    fixture.componentInstance.editing.set(track);
    fixture.componentInstance.saveMetadata({
      patch: { secondaryTitle: null, artist: 'Luna', album: 'Azul', trackNumber: 3 },
      tags: ['Live'],
    });

    const patch = http.expectOne((request) => request.method === 'PATCH' && request.url.endsWith('/audios/4'));
    expect(patch.request.body).toEqual({
      secondaryTitle: null,
      artist: 'Luna',
      album: 'Azul',
      trackNumber: 3,
    });
    expect(patch.request.body.title).toBeUndefined();
    patch.flush({
      id: 4,
      name: 'song.mp3',
      title: 'Noche',
      secondaryTitle: null,
      artist: 'Luna',
      album: 'Azul',
      extension: 'mp3',
      tags: ['Directo'],
    });

    const tags = http.expectOne((request) => request.method === 'PUT' && request.url.endsWith('/audios/4/tags'));
    expect(tags.request.body).toEqual({ tags: ['Live'] });
    tags.flush({
      id: 4,
      name: 'song.mp3',
      title: 'Noche',
      secondaryTitle: null,
      extension: 'mp3',
      tags: ['Live'],
    });
    http
      .expectOne(
        (request) =>
          request.method === 'GET' &&
          request.url.endsWith('/audios') &&
          !request.params.has('q') &&
          !request.params.has('tag'),
      )
      .flush([]);
  });

  it('filters by a tag and combines that filter with the current search', async () => {
    fixture.componentInstance.showSection('tags');
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/tags')).flush([
      { id: 1, name: 'Live', type: 'free', readOnly: false, audioCount: 4, artistCount: 1, playlistCount: 2 },
    ]);
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/tag-types')).flush([
      { id: 6, key: 'free', name: 'Libre', system: true },
    ]);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Live');
    expect(text).toContain('4');

    fixture.componentInstance.query.set('noche');
    const row = [...fixture.nativeElement.querySelectorAll('button.tag-chip')].find((node) =>
      (node.textContent ?? '').includes('Live'),
    ) as HTMLButtonElement;
    row.click();
    http
      .expectOne((request) => request.params.get('f') === '#Live' && request.params.get('q') === 'noche')
      .flush([
        {
          id: 4,
          name: 'song.mp3',
          path: 'p',
          extension: 'mp3',
          title: 'Noche',
          secondaryTitle: 'Night',
          artist: 'Luna',
          album: 'Azul',
          durationSeconds: 95,
          trackNumber: 3,
          tags: ['Live'],
        },
      ]);
    fixture.detectChanges();
    expect(fixture.componentInstance.section()).toBe('home');
    expect(fixture.nativeElement.textContent).toContain('Night');
    expect(fixture.nativeElement.textContent).toContain('Se combina con la búsqueda');

    fixture.componentInstance.onSearchInput({ target: { value: 'luna' } } as unknown as Event);
    await new Promise((resolve) => setTimeout(resolve, 350));
    const searched = http.expectOne(
      (request) => request.params.get('q') === 'luna' && request.params.get('f') === '#Live',
    );
    searched.flush([]);
  });

  it('closes «Reproduciendo» when a sidebar entry is clicked', () => {
    const player = fixture.componentInstance.player;
    player.fullView.set(true);
    const button = fixture.nativeElement.querySelector('.sidebar .side-nav button') as HTMLButtonElement;
    button.click();
    expect(player.fullView()).toBe(false);
  });

  it('fills «Escuchado hace poco» and «Lo que más escuchas» from server stats', () => {
    const player = fixture.componentInstance;
    player.refreshServerShelves(true);
    http.expectOne((request) => request.url.endsWith('/stats/recent')).flush([
      { id: 4, name: 'Noche', secondaryName: 'Luna', lastPlayedAt: '2026-11-30T20:00:00Z' },
      { id: 99, name: 'Borrada', lastPlayedAt: '2026-11-29T20:00:00Z' },
    ]);
    http.expectOne((request) => request.url.endsWith('/stats/top') && request.params.get('kind') === 'audio').flush([
      { id: 4, name: 'Noche', plays: 5, listenedSeconds: 400 },
    ]);
    fixture.detectChanges();
    expect(player.homeRecent().map((track) => track.id)).toEqual([4]);
    expect(fixture.nativeElement.textContent).toContain('Escuchado hace poco');
    // A single server track is not enough for «Lo que más escuchas»: local history is used (empty here).
    expect(player.homeMostPlayed().length).toBe(0);
  });

  it('plays a song chosen in the stats ranking', () => {
    const player = fixture.componentInstance;
    player.openStatsAudio({
      row: { id: 4, name: 'Noche', plays: 3, listenedSeconds: 200 },
      rows: [
        { id: 4, name: 'Noche', plays: 3, listenedSeconds: 200 },
        { id: 99, name: 'Borrada', plays: 2, listenedSeconds: 100 },
      ],
    });
    expect(player.player.current()?.id).toBe(4);
    expect(player.player.queue().map((track) => track.id)).toEqual([4]);
    http.match(() => true).forEach((request) => request.flush(null));
  });

  it('skips archived songs when the playlist play button is pressed', () => {
    const player = fixture.componentInstance;
    player.openPlaylist(7);
    http.expectOne((request) => request.url.endsWith('/playlists/7')).flush({
      id: 7,
      name: 'Viaje',
      itemCount: 2,
      items: [
        { position: 1, audioId: 4, audio: { id: 4, name: 'a.mp3', path: 'p', extension: 'mp3', title: 'Noche', archived: true } },
        { position: 2, audioId: 9, audio: { id: 9, name: 'b.mp3', path: 'p', extension: 'mp3', title: 'Amanecer' } },
      ],
    });
    fixture.detectChanges();
    player.playActivePlaylist();
    expect(player.player.queue().map((track) => track.id)).toEqual([9]);
    expect(player.player.current()?.id).toBe(9);
    http.match(() => true).forEach((request) => request.flush(null));
  });

  it('lists artists with their counts and opens tag editing', () => {
    fixture.componentInstance.showSection('artists');
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/artists')).flush([
      { id: 4, name: 'Luna', audioCount: 9, tags: ['Live'] },
    ]);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Luna');
    expect(text).toContain('9 canciones');
    expect(text).toContain('Live');

    const edit = fixture.nativeElement.querySelector(
      'button[aria-label="Editar etiquetas de Luna"]',
    ) as HTMLButtonElement;
    edit.click();
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/tags')).flush([
      { id: 1, name: 'Live', audioCount: 4, artistCount: 1, playlistCount: 0 },
    ]);
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/tag-types')).flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Etiquetas de Luna');

    fixture.componentInstance.saveTags(['Pop']);
    const saved = http.expectOne((request) => request.method === 'PUT' && request.url.endsWith('/artists/4/tags'));
    expect(saved.request.body).toEqual({ tags: ['Pop'] });
    saved.flush({ id: 4, name: 'Luna', audioCount: 9, tags: ['Pop'] });
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/tags')).flush([
      { id: 2, name: 'Pop', audioCount: 0, artistCount: 1, playlistCount: 0 },
    ]);
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/tag-types')).flush([]);
    fixture.detectChanges();
    expect(fixture.componentInstance.artists()[0]?.tags).toEqual(['Pop']);
  });

  it('writes the active library filters into the url and asks for all of them', () => {
    fixture.componentInstance.onLibraryFilters({
      q: 'luna',
      title: 'Noche',
      artist: 'Luna',
      tags: ['Live', 'Pop'],
      artistTags: ['Jazz'],
      playlistTags: ['Viaje'],
    });
    const listed = http.expectOne(
      (request) => request.method === 'GET' && request.url.endsWith('/audios') && request.params.has('title'),
    );
    expect(listed.request.params.get('q')).toBe('luna');
    expect(listed.request.params.get('title')).toBe('Noche');
    expect(listed.request.params.get('artist')).toBe('Luna');
    expect(listed.request.params.getAll('tag')).toEqual(['Live', 'Pop']);
    expect(listed.request.params.getAll('artistTag')).toEqual(['Jazz']);
    expect(listed.request.params.getAll('playlistTag')).toEqual(['Viaje']);
    listed.flush([]);
    expect(location.search).toContain('title=Noche');
    expect(location.search).toContain('tag=Live');
    expect(location.search).toContain('tag=Pop');
    expect(location.search).toContain('artistTag=Jazz');
    expect(location.search).toContain('playlistTag=Viaje');

    fixture.componentInstance.clearLibraryFilters();
    expect(location.search).toBe('');
    expect(fixture.componentInstance.filtersActive()).toBe(false);
  });

  it('lists the artists of a shared credit and opens the one that is chosen', async () => {
    fixture.componentInstance.askArtist('Ana, Bruno');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#artist-picker-title')?.textContent).toContain('Elige un artista');
    const names = [...root.querySelectorAll('.artist-picker-list button')].map((button) => button.textContent?.trim());
    expect(names).toEqual(['Ana', 'Bruno']);
    (root.querySelectorAll('.artist-picker-list button')[1] as HTMLButtonElement).click();
    expect(fixture.componentInstance.artistPicker()).toEqual([]);
    expect(fixture.componentInstance.artistFilter()).toBe('Bruno');
    await new Promise((resolve) => setTimeout(resolve, 350));
    http.match(() => true).forEach((request) => request.flush([]));
  });

  it('loads playlist membership for the playing song and updates the badge count immediately', () => {
    const page = fixture.componentInstance;
    const track = page.catalog()[0];
    page.player.playTracks([track], track.id);
    fixture.detectChanges();
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/audios/4/playlists')).flush([7, 12]);
    fixture.detectChanges();
    expect([...page.currentPlaylistIds()].sort((a, b) => a - b)).toEqual([7, 12]);

    page.player.fullView.set(true);
    fixture.detectChanges();
    const badge = fixture.nativeElement.querySelector('.lists-badge') as HTMLElement;
    expect(badge?.textContent?.trim()).toBe('2');

    page.addingTrack.set(track);
    fixture.detectChanges();
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/audios/4/playlists')).flush([7, 12]);
    page.toggleTrackPlaylist({
      id: 7,
      name: 'Viaje',
      itemCount: 9,
      items: null,
      tags: [],
      tagItems: [],
    });
    http.expectOne((request) => request.method === 'DELETE' && request.url.endsWith('/playlists/7/items/4')).flush(null);
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/playlists')).flush([
      { id: 7, name: 'Viaje', itemCount: 8, createdAt: '2026-11-16T00:00:00Z', updatedAt: '2026-11-16T00:00:00Z' },
    ]);
    fixture.detectChanges();
    expect([...page.currentPlaylistIds()]).toEqual([12]);
    expect(fixture.nativeElement.querySelector('.lists-badge')?.textContent?.trim()).toBe('1');
  });

  it('archives the current song from the player options menu without leaving the player', () => {
    const page = fixture.componentInstance;
    const track = page.catalog()[0];
    page.player.playTracks([track], track.id);
    fixture.detectChanges();
    http.expectOne((request) => request.method === 'GET' && request.url.endsWith('/audios/4/playlists')).flush([]);
    page.player.fullView.set(true);
    fixture.detectChanges();

    const more = fixture.nativeElement.querySelector('.full-head button.more') as HTMLButtonElement;
    more.click();
    fixture.detectChanges();
    http.match((request) => request.method === 'GET' && request.url.endsWith('/playlists')).forEach((request) =>
      request.flush([
        { id: 7, name: 'Viaje', itemCount: 9, createdAt: '2026-11-16T00:00:00Z', updatedAt: '2026-11-16T00:00:00Z' },
      ]),
    );
    const deactivate = [...fixture.nativeElement.querySelectorAll('.track-sheet button')].find((node) =>
      (node as HTMLButtonElement).textContent?.trim() === 'Desactivar',
    ) as HTMLButtonElement;
    deactivate.click();
    fixture.detectChanges();

    const patch = http.expectOne((request) => request.method === 'PATCH' && request.url.endsWith('/audios/4'));
    expect(patch.request.body).toEqual({ archived: true });
    patch.flush({
      id: 4,
      name: 'song.mp3',
      path: 'p',
      extension: 'mp3',
      title: 'Noche',
      artist: 'Luna',
      album: 'Azul',
      durationSeconds: 95,
      archived: true,
    });
    fixture.detectChanges();

    expect(page.player.current()?.archived).toBe(true);
    expect(page.catalog()[0]?.archived).toBe(true);
    expect(page.player.fullView()).toBe(true);
    expect(page.player.current()?.id).toBe(4);

    (fixture.nativeElement.querySelector('.full-head button.more') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.match((request) => request.method === 'GET' && request.url.endsWith('/playlists')).forEach((request) => request.flush([]));
    http.match((request) => /\/playlists\/\d+$/.test(request.url)).forEach((request) =>
      request.flush({ id: 7, name: 'Me gusta', itemCount: 0, items: [] }),
    );
    expect(fixture.nativeElement.textContent).toContain('Activar');
  });
});

describe('sortArtists', () => {
  it('sorts A–Z ignoring leading symbols, case and accents', async () => {
    const { sortArtists } = await import('./audio-player');
    const names = sortArtists([{ name: '💖' }, { name: '!PVNDEMIK' }, { name: '⭐🍅 GOURMET RACE' }, { name: '"Weird Al" Yankovic' }, { name: 'álvaro' }, { name: 'Beta' }]).map((a) => a.name);
    expect(names).toEqual(['álvaro', 'Beta', '⭐🍅 GOURMET RACE', '!PVNDEMIK', '"Weird Al" Yankovic', '💖']);
  });
});
