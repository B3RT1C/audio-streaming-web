import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, effect, ElementRef, HostListener, inject, OnInit, signal, untracked, viewChild, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs/operators';
import { AudioList } from '../../components/audio-list/audio-list';
import { DragScroll } from '../../directives/drag-scroll';
import { FacetSearch } from '../../components/facet-search/facet-search';
import { FilterPanel } from '../../components/filter-panel/filter-panel';
import { MetadataDialog } from '../../components/metadata-dialog/metadata-dialog';
import { PlayerBar } from '../../components/player-bar/player-bar';
import { PlaylistPicker } from '../../components/playlist-picker/playlist-picker';
import { StatsView } from '../../components/stats-view/stats-view';
import { TagTypesView } from '../../components/tag-types-view/tag-types-view';
import { TagsDialog } from '../../components/tags-dialog/tags-dialog';
import { UploadDialog } from '../../components/upload-dialog/upload-dialog';
import { Artist, FilterSuggestion, TagSummary, TagType } from '../../models/catalog';
import { createUploadDraft, UploadDraft } from '../../models/upload-draft';
import { Playlist, PlaylistItem } from '../../models/playlist';
import { playableTracks, Track, TrackEdit, TrackRow, trackTitle } from '../../models/track';
import { DEFAULT_LOUDNESS } from '../../utils/loudness';
import { rememberedCatalog, rememberCatalog } from '../../services/desktop-files';
import { formatBytes, OfflineService } from '../../services/offline.service';
import {
  addPlayHistory,
  mergedMostPlayed,
  mergedRecentTracks,
  readHomeHidden,
  readPlayHistory,
  recentlyAdded,
  saveHomeHidden,
  topPlaylists,
} from '../../utils/home-shelves';
import { StatsRank } from '../../models/stats';
import { AudioService } from '../../services/audio-service';
import { CatalogService } from '../../services/catalog-service';
import { DiscoverItem, DiscoverKeyPatch, DiscoverService, DiscoverSetup, discoverNote, sourceLabel } from '../../services/discover.service';
import { StatsService } from '../../services/stats.service';
import { rangeForPreset, StatsPreset } from '../../utils/stats-range';
import { PlayerService } from '../../services/player.service';
import { PlaylistService } from '../../services/playlist-service';
import { toUserMessage } from '../../utils/api-error';
import { coverArt } from '../../utils/cover-art';
import {
  isLibrarySort,
  isPlaylistSort,
  LIBRARY_SORT_OPTIONS,
  LIBRARY_SORT_STORAGE_KEY,
  LibrarySort,
  PLAYLIST_SORT_OPTIONS,
  PLAYLIST_SORT_STORAGE_KEY,
  PlaylistSort,
  sortPlaylistItems,
  sortTracks,
} from '../../utils/library-sort';
import { isLongMix, readShowLongMixes, saveShowLongMixes } from '../../utils/long-mixes';
import {
  addRecentSearch,
  filterSearchTracks,
  foldText,
  indexTracks,
  readRecentSearches,
  saveRecentSearches,
  searchByName,
  songTagChoices as collectSongTags,
} from '../../utils/quick-search';
import {
  applySearchRefine,
  buildSearchTagList,
  EMPTY_SEARCH_REFINE,
  addRecentTag,
  filterSearchTags,
  readRecentTags,
  saveRecentTags,
  shownSearchTags,
  ListenStat,
  SearchRefine,
  searchRefineActive,
} from '../../utils/search-refine';
import { PlaybackResolver } from '../../services/playback-resolver';
import { LikesService, LIKES_PLAYLIST_NAME } from '../../services/likes.service';
import { withPlaylistMembership } from '../../utils/playlist-membership';
import { FilterToken, tokenForTag, uniqueTokens } from '../../utils/filter-tokens';
import { PlayOrigin } from '../../utils/listen-clock';
import { inferLibrarySource, QueueSource } from '../../utils/queue-source';
import { UpdateCheckService } from '../../services/update-check.service';
import {
  emptyLibraryFilters,
  emptyNameTagFilters,
  libraryFiltersActive,
  libraryTextOnlyChange,
  LibraryFilters,
  NameTagFilters,
  nameTagFiltersActive,
  sameLibraryFilters,
  sameNameTagFilters,
  uniqueTags,
  viewFromSearch,
  viewToSearch,
  ViewState,
  writeViewSearch,
} from '../../utils/library-filters';
import { desiredLayers, planViewHistory, readViewHistory, screenKey, ViewHistoryMark } from '../../utils/view-history';
import { AssignedTag, namesToAssigned, TagWrite } from '../../utils/tag-assignment';
import { randomSeed } from '../../utils/playback-queue';
import { SEARCH_DEBOUNCE_MS } from '../../utils/search-query';
import { UPLOAD_ACCEPT, validateUploadFile } from '../../utils/upload-rules';
import { artistChoices } from '../../utils/artist-credit';
import {
  addServer,
  inDesktopApp,
  loadServerBook,
  removeServer,
  saveServerBook,
  selectServer,
  ServerBook,
  usePageServer,
} from '../../../../core/api-origin';

type Section = 'home' | 'search' | 'playlists' | 'artists' | 'tags' | 'stats' | 'more';

interface TagEditTarget {
  kind: 'artist' | 'playlist';
  id: number;
  title: string;
  tags: string[];
  assigned: AssignedTag[];
}

@Component({
  selector: 'app-audio-player',
  imports: [AudioList, DragScroll, UploadDialog, MetadataDialog, PlaylistPicker, PlayerBar, TagsDialog, FilterPanel, FacetSearch, TagTypesView, StatsView],
  templateUrl: './audio-player.html',
  styleUrl: './audio-player.scss',
  host: {
    '[class.nav-hidden]': 'navHidden()',
  },
})
export class AudioPlayer implements OnInit {
  protected readonly artistChoices = artistChoices;
  private readonly audioService = inject(AudioService);
  private readonly playlistService = inject(PlaylistService);
  private readonly catalogService = inject(CatalogService);
  private readonly discoverService = inject(DiscoverService);
  private readonly destroyRef = inject(DestroyRef);
  readonly player = inject(PlayerService);
  readonly navHidden = signal(readNavHidden());
  private readonly resolver = inject(PlaybackResolver);
  private readonly likes = inject(LikesService);
  /** Playlist cover ids that 404'd (first song has no embedded art). */
  private readonly missingPlaylistCovers = signal<ReadonlySet<number>>(new Set());

  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;
  private readonly playerBar = viewChild(PlayerBar);

  readonly accept = UPLOAD_ACCEPT;
  readonly section = signal<Section>('home');
  readonly playlistMenu = signal(false);
  readonly playlistSortOpen = signal(false);
  /** Drag handles on the open playlist. Turned on from the list menu. */
  readonly reordering = signal(false);
  readonly cover = coverArt;
  readonly trackTitle = trackTitle;

  // «Inicio»: shelves on top of Biblioteca, built from this device's play history and the catalog.
  readonly playHistory = signal<number[]>(readPlayHistory());
  readonly homeHidden = signal(readHomeHidden());
  private readonly catalogById = computed(() => new Map(this.catalog().map((track) => [track.id, track])));
  // Server history (every device) when the API answers; this device's history otherwise.
  private readonly statsService = inject(StatsService);
  readonly updates = inject(UpdateCheckService);
  readonly serverRecentIds = signal<number[] | null>(null);
  readonly serverTopIds = signal<number[] | null>(null);
  /** Played on this device since the app opened, newest first (may not be counted on the server yet). */
  readonly sessionPlays = signal<number[]>([]);
  private serverShelvesAt = 0;
  readonly homeRecent = computed(() =>
    mergedRecentTracks(this.sessionPlays(), this.serverRecentIds(), this.playHistory(), this.catalogById()),
  );
  readonly homeMostPlayed = computed(() => mergedMostPlayed(this.serverTopIds(), this.playHistory(), this.catalogById()));
  readonly homeAdded = computed(() =>
    recentlyAdded(this.showLongMixes() ? this.catalog() : this.catalog().filter((track) => !isLongMix(track))),
  );
  readonly homePlaylists = computed(() => topPlaylists(this.playlists()));

  readonly offline = inject(OfflineService);
  readonly offlineNotice = signal('');
  readonly formatBytes = formatBytes;
  readonly playlistOfflineCount = computed(() => {
    const saved = this.offline.savedIds();
    return this.playlistEntries().filter((entry) => saved.has(entry.audioId)).length;
  });

  toggleReorder(): void {
    this.playlistMenu.set(false);
    this.reordering.update((on) => !on);
  }

  async savePlaylistOffline(): Promise<void> {
    this.playlistMenu.set(false);
    const tracks = this.playlistEntries()
      .map((entry) => entry.track)
      .filter((track): track is Track => track != null);
    if (!this.offline.supported || tracks.length === 0) {
      return;
    }
    const result = await this.offline.save(tracks);
    const ok = result.done - result.failed;
    this.offlineNotice.set(
      result.failed
        ? `${ok} de ${result.total} canciones disponibles sin conexión; ${result.failed} no se pudieron descargar.`
        : `${ok} canciones disponibles sin conexión.`,
    );
  }

  async removePlaylistOffline(): Promise<void> {
    this.playlistMenu.set(false);
    await this.offline.remove(this.playlistEntries().map((entry) => entry.audioId));
    this.offlineNotice.set('Descargas de esta lista quitadas del dispositivo.');
  }

  async clearOffline(): Promise<void> {
    await this.offline.clear();
    this.offlineNotice.set('Descargas borradas de este dispositivo. Tu biblioteca no cambia.');
  }

  /** Any button in the sidebar or tab bar navigates: close «Reproduciendo» so the target is visible. */
  onNavClick(event: Event): void {
    const target = event.target as Element | null;
    if (target?.closest?.('button, a') && !target.closest('form')) {
      this.player.fullView.set(false);
    }
  }

  readonly loudnessMeasured = computed(() => this.catalog().filter((track) => track.loudnessLufs != null).length);

  onLoudnessToggle(event: Event): void {
    this.player.setLoudness({ enabled: (event.target as HTMLInputElement).checked });
  }

  onLoudnessTarget(event: Event): void {
    this.player.setLoudness({ targetLufs: Number((event.target as HTMLInputElement).value) });
  }

  onLoudnessPreamp(event: Event): void {
    this.player.setLoudness({ preampDb: Number((event.target as HTMLInputElement).value) });
  }

  gainLabel(): string {
    const db = this.player.trackGainDb();
    return db === 0 ? 'sin ajuste' : `${db.toFixed(1).replace('.', ',')} dB`;
  }

  resetLoudness(): void {
    this.player.setLoudness({ ...DEFAULT_LOUDNESS });
  }

  onMixChange(key: 'media' | 'call' | 'notification', event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'pause' || value === 'duck' || value === 'ignore') {
      this.player.setMix({ [key]: value });
    }
  }

  inputValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  readonly serverBook = signal<ServerBook>(loadServerBook(inDesktopApp()));
  readonly serverName = signal('');
  readonly serverAddress = signal('');
  readonly serverNote = signal('');

  appShell(): boolean {
    return inDesktopApp();
  }

  chooseServer(id: string): void {
    const current = this.serverBook();
    if (current.persisted && current.selectedId === id) {
      return;
    }
    const next = selectServer(current, id);
    if (!next) {
      return;
    }
    this.keepServers(next);
  }

  chooseThisPage(): void {
    const current = this.serverBook();
    if (current.persisted && current.selectedId == null) {
      return;
    }
    this.keepServers(usePageServer(current));
  }

  deleteServer(id: string): void {
    const next = removeServer(this.serverBook(), id, this.appShell());
    if (!next) {
      this.serverNote.set('Deja al menos un servidor.');
      return;
    }
    this.keepServers(next);
  }

  saveServer(event: Event): void {
    event.preventDefault();
    const result = addServer(this.serverBook(), this.serverName(), this.serverAddress());
    if (result.error) {
      this.serverNote.set(result.error);
      return;
    }
    this.serverName.set('');
    this.serverAddress.set('');
    this.keepServers(result.book);
  }

  private keepServers(next: ServerBook): void {
    const before = this.serverBook().servers.find((server) => server.id === this.serverBook().selectedId)?.url ?? null;
    const after = next.servers.find((server) => server.id === next.selectedId)?.url ?? null;
    saveServerBook(next);
    this.serverBook.set({ ...next, persisted: true });
    this.serverNote.set('');
    if (before !== after && typeof location !== 'undefined') {
      location.reload();
    }
  }

  private readonly shelfScroll = signal(0);

  @HostListener('window:resize')
  noteShelfScroll(): void {
    this.shelfScroll.update((n) => n + 1);
  }

  canScrollShelf(row: HTMLElement | undefined, direction: -1 | 1): boolean {
    this.shelfScroll();
    if (!row) {
      return false;
    }
    const max = row.scrollWidth - row.clientWidth;
    if (max <= 2) {
      return false;
    }
    return direction < 0 ? row.scrollLeft > 2 : row.scrollLeft < max - 2;
  }

  scrollShelf(row: HTMLElement, direction: -1 | 1): void {
    const amount = Math.max(row.clientWidth * 0.8, 160);
    row.scrollBy({ left: direction * amount, behavior: 'smooth' });
  }

  toggleHome(): void {
    const hidden = !this.homeHidden();
    this.homeHidden.set(hidden);
    saveHomeHidden(hidden);
  }

  playShelf(tracks: Track[], track: Track, shelf = 'Inicio'): void {
    if (this.refuseIfMissing(track)) {
      return;
    }
    this.player.playTracks(playableTracks(tracks, track.id), track.id, this.playOrigin(), { kind: 'home', name: shelf });
  }

  playlistCoverUrl(playlist: { coverAudioId?: number | null }, size: number): string | null {
    const id = playlist.coverAudioId;
    if (id == null || this.missingPlaylistCovers().has(id)) {
      return null;
    }
    return `${this.resolver.resolveCoverUrl(id)}?size=${size}`;
  }

  playlistCoverFailed(playlist: { coverAudioId?: number | null }): void {
    const id = playlist.coverAudioId;
    if (id != null) {
      this.missingPlaylistCovers.update((ids) => new Set(ids).add(id));
    }
  }
  readonly query = signal('');
  readonly facetTokens = signal<FilterToken[]>([]);
  readonly facetSuggestions = signal<FilterSuggestion[]>([]);
  readonly tagTypes = signal<TagType[]>([]);
  readonly typesLoading = signal(false);
  readonly titleFilter = signal('');
  readonly artistFilter = signal('');
  readonly songTags = signal<string[]>([]);
  readonly artistTags = signal<string[]>([]);
  readonly playlistTags = signal<string[]>([]);
  readonly results = signal<Track[]>([]);
  readonly catalog = signal<Track[]>([]);
  /** Names from the artist catalog and from songs already loaded, so a band stays one name. */
  readonly knownArtistNames = computed(() => {
    const names = new Set<string>();
    for (const artist of this.artists()) {
      const name = artist.name.trim();
      if (name) {
        names.add(name);
      }
    }
    for (const track of this.catalog()) {
      const name = track.artist?.trim();
      if (name) {
        names.add(name);
      }
    }
    return [...names];
  });
  /** More than one artist on the song the user just pressed. */
  readonly artistPicker = signal<string[]>([]);
  readonly playlists = signal<Playlist[]>([]);
  readonly playlistQuery = signal('');
  readonly playlistTagFilters = signal<string[]>([]);
  readonly playlistResults = signal<Playlist[] | null>(null);
  readonly artistQuery = signal('');
  readonly artistTagFilters = signal<string[]>([]);
  readonly artists = signal<Artist[]>([]);
  /** A–Z ignoring case, accents and leading symbols («"Weird Al"», «!PVNDEMIK» file under W and P). */
  readonly sortedArtists = computed(() => sortArtists(this.artists()));
  readonly tags = signal<TagSummary[]>([]);
  readonly artistsLoading = signal(false);
  readonly tagsLoading = signal(false);
  readonly tagsLoaded = signal(false);
  readonly activePlaylist = signal<Playlist | null>(null);
  private reorderFor: number | null = null;
  private readonly resetReorder = effect(() => {
    const id = this.activePlaylist()?.id ?? null;
    untracked(() => {
      if (this.reorderFor !== id) {
        this.reorderFor = id;
        this.reordering.set(false);
      }
    });
  });
  readonly firstLoad = signal(true);
  readonly searching = signal(false);
  readonly libraryError = signal('');
  readonly playlistError = signal('');
  readonly artistsError = signal('');
  readonly tagsError = signal('');
  readonly actionError = signal('');
  readonly uploadMessage = signal('');
  readonly uploading = signal(false);
  readonly uploadPercent = signal<number | null>(null);
  readonly uploadStatus = signal('');
  readonly isDragging = signal(false);
  readonly uploadDrafts = signal<UploadDraft[] | null>(null);
  readonly noting = signal(false);
  readonly noteTitle = signal('');
  readonly noteArtist = signal('');
  readonly notingBusy = signal(false);
  readonly editing = signal<Track | null>(null);
  readonly savingMeta = signal(false);
  readonly editingTags = signal<TagEditTarget | null>(null);
  readonly savingTags = signal(false);
  readonly addingTrack = signal<Track | null>(null);
  readonly trackPlaylistIds = signal<ReadonlySet<number>>(new Set());
  /** Playlist ids that hold the song currently in the player (for the lists badge). */
  readonly currentPlaylistIds = signal<ReadonlySet<number>>(new Set());
  readonly trackPlaylistsLoading = signal(false);
  readonly playlistToggleBusy = signal<number | null>(null);
  readonly newPlaylistName = signal('');
  readonly creatingPlaylist = signal(false);
  readonly renaming = signal(false);
  readonly renameValue = signal('');

  private libraryTimer = 0;
  private playlistTimer = 0;
  private artistTimer = 0;
  private libraryGeneration = 0;
  private suggestGeneration = 0;
  private artistOrigin = false;
  private holdingArtistOrigin = false;

  readonly tagNames = computed(() => this.tags().map((tag) => tag.name));

  readonly libraryFilters = computed<LibraryFilters>(() => ({
    q: this.query(),
    title: this.titleFilter(),
    artist: this.artistFilter(),
    tags: this.songTags(),
    artistTags: this.artistTags(),
    playlistTags: this.playlistTags(),
    tokens: this.facetTokens(),
  }));

  readonly playlistFilters = computed<NameTagFilters>(() => ({
    q: this.playlistQuery(),
    tags: this.playlistTagFilters(),
  }));

  readonly artistFilters = computed<NameTagFilters>(() => ({
    q: this.artistQuery(),
    tags: this.artistTagFilters(),
  }));

  readonly filtersActive = computed(() => libraryFiltersActive(this.libraryFilters()));
  readonly playlistFiltersActive = computed(() => nameTagFiltersActive(this.playlistFilters()));
  readonly artistFiltersActive = computed(() => nameTagFiltersActive(this.artistFilters()));

  readonly shownTracks = computed(() => (this.filtersActive() ? this.results() : this.catalog()));

  readonly visiblePlaylists = computed(() => this.playlistResults() ?? this.playlists());

  readonly sortOptions = LIBRARY_SORT_OPTIONS;
  readonly librarySort = signal<LibrarySort>(readLibrarySort());
  readonly playlistSortOptions = PLAYLIST_SORT_OPTIONS;
  readonly playlistSort = signal<PlaylistSort>(readPlaylistSort());

  /** DJ sessions and compilations stay out of the plain library list unless asked for (or filtered). */
  readonly showLongMixes = signal(readShowLongMixes());
  readonly hiddenLongMixes = computed(() =>
    this.filtersActive() || this.showLongMixes() ? 0 : this.catalog().filter(isLongMix).length,
  );
  readonly libraryTracks = computed(() => {
    const tracks = this.shownTracks();
    return this.filtersActive() || this.showLongMixes() ? tracks : tracks.filter((track) => !isLongMix(track));
  });

  readonly homeEntries = computed<TrackRow[]>(() =>
    sortTracks(this.libraryTracks(), this.librarySort()).map((track) => ({ audioId: track.id, track })),
  );

  toggleLongMixes(): void {
    const next = !this.showLongMixes();
    this.showLongMixes.set(next);
    saveShowLongMixes(next);
  }

  onLibrarySort(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (!isLibrarySort(value)) {
      return;
    }
    this.librarySort.set(value);
    rememberSort(LIBRARY_SORT_STORAGE_KEY, value);
  }

  onPlaylistSort(value: string): void {
    if (!isPlaylistSort(value)) {
      return;
    }
    this.playlistSort.set(value);
    if (value !== 'manual') {
      this.reordering.set(false);
    }
    rememberSort(PLAYLIST_SORT_STORAGE_KEY, value);
    this.playlistSortOpen.set(false);
  }

  playlistSortLabel(): string {
    const value = this.reordering() ? 'manual' : this.playlistSort();
    return this.playlistSortOptions.find((option) => option.value === value)?.label ?? 'Orden de la lista';
  }

  /** «Buscar» has its own text box; the library keeps its filters. */
  readonly searchText = signal('');
  readonly searchTag = signal('');
  readonly recentSearches = signal<string[]>(readRecentSearches());
  private readonly trackIndex = computed(() => indexTracks(this.catalog()));
  readonly songTagChoices = computed(() => collectSongTags(this.catalog()));
  readonly searchTagList = computed(() =>
    buildSearchTagList(
      this.songTagChoices(),
      this.tags().map((tag) => ({ name: tag.name, audioCount: tag.audioCount })),
    ),
  );
  readonly tagListQuery = signal('');
  readonly recentTags = signal<string[]>(readRecentTags());
  readonly visibleSearchTags = computed(() => {
    const query = this.tagListQuery().trim();
    return query
      ? filterSearchTags(this.searchTagList(), query)
      : shownSearchTags(this.searchTagList(), this.recentTags(), this.searchTag());
  });
  readonly searchRefine = signal<SearchRefine>({ ...EMPTY_SEARCH_REFINE });
  readonly searchPeriod = signal<StatsPreset>('all');
  readonly listenStats = signal<ReadonlyMap<number, ListenStat>>(new Map());
  readonly searchHasFilter = computed(
    () => this.searchText().trim() !== '' || this.searchTag() !== '' || searchRefineActive(this.searchRefine()),
  );
  readonly searchSongs = computed(() => {
    const text = this.searchText();
    const tag = this.searchTag();
    const base =
      text.trim() || tag ? filterSearchTracks(this.trackIndex(), text, tag, 5000) : searchRefineActive(this.searchRefine()) ? this.catalog() : [];
    return applySearchRefine(base, this.listenStats(), this.searchRefine()).slice(0, 200);
  });
  readonly searchArtistHits = computed(() => searchByName(this.sortedArtists(), this.searchText(), 8));
  readonly searchPlaylistHits = computed(() => searchByName(this.playlists(), this.searchText(), 8));
  readonly searchEntries = computed<TrackRow[]>(() =>
    this.searchSongs().map((track) => ({ audioId: track.id, track })),
  );

  onSearchText(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
    this.scheduleExternalSearch();
  }

  rememberSearch(): void {
    const next = addRecentSearch(this.recentSearches(), this.searchText());
    this.recentSearches.set(next);
    saveRecentSearches(next);
  }

  useRecentSearch(query: string): void {
    this.searchText.set(query);
    this.rememberSearch();
    this.scheduleExternalSearch();
  }

  onTagListQuery(event: Event): void {
    this.tagListQuery.set((event.target as HTMLInputElement).value);
  }

  /** Enter picks the only match, or the tag whose name is the whole query. */
  pickFilteredTag(): void {
    const query = foldText(this.tagListQuery());
    const visible = this.visibleSearchTags();
    const exact = visible.filter((tag) => foldText(tag.name) === query);
    const choice = exact.length === 1 ? exact[0] : visible.length === 1 ? visible[0] : null;
    if (choice) {
      this.searchTag.set(choice.name);
      this.rememberTag(choice.name);
    }
  }

  toggleSearchTag(tag: string): void {
    const turningOff = foldText(this.searchTag()) === foldText(tag);
    this.searchTag.set(turningOff ? '' : tag);
    if (!turningOff) {
      this.rememberTag(tag);
    }
  }

  private rememberTag(name: string): void {
    const next = addRecentTag(this.recentTags(), name);
    this.recentTags.set(next);
    saveRecentTags(next);
  }

  isSearchTag(tag: string): boolean {
    return this.searchTag() !== '' && foldText(this.searchTag()) === foldText(tag);
  }

  onSearchArchived(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const archived = value === 'active' || value === 'archived' ? value : 'all';
    this.searchRefine.update((current) => ({ ...current, archived }));
  }

  onSearchPeriod(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const period: StatsPreset = value === 'today' || value === '7d' || value === 'month' || value === 'year' ? value : 'all';
    this.searchPeriod.set(period);
    this.loadListenStats();
  }

  onSearchMin(key: 'minPlays' | 'minListenedMinutes' | 'minDurationMinutes', event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const parsed = raw === '' ? null : Number(raw);
    const value = parsed != null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    this.searchRefine.update((current) => ({ ...current, [key]: value }));
  }

  clearRecentSearches(): void {
    this.recentSearches.set([]);
    saveRecentSearches([]);
  }

  readonly sourceLabel = sourceLabel;
  readonly externalHits = signal<DiscoverItem[]>([]);
  readonly externalLoading = signal(false);
  readonly externalNote = signal('');
  readonly releaseArtist = signal('');
  readonly releases = signal<DiscoverItem[]>([]);
  readonly releasesLoading = signal(false);
  readonly releasesNote = signal('');
  readonly discoverSetup = signal<DiscoverSetup | null>(null);
  readonly discoverKeyNote = signal('');
  readonly discoverSaving = signal(false);
  readonly spotifyClientId = signal('');
  readonly spotifyClientSecret = signal('');
  readonly youtubeApiKey = signal('');
  readonly soundcloudClientId = signal('');
  readonly soundcloudClientSecret = signal('');
  readonly youtubeClientId = signal('');
  readonly youtubeClientSecret = signal('');
  readonly spotifyRefreshToken = signal('');
  readonly youtubeRefreshToken = signal('');
  readonly soundcloudRefreshToken = signal('');
  readonly manualSource = signal<'' | 'spotify' | 'youtube' | 'soundcloud'>('');
  private externalTimer: ReturnType<typeof setTimeout> | null = null;
  private externalSeq = 0;

  private scheduleExternalSearch(): void {
    if (this.externalTimer != null) {
      clearTimeout(this.externalTimer);
    }
    const query = this.searchText().trim();
    if (query.length < 2) {
      this.externalHits.set([]);
      this.externalNote.set('');
      this.externalLoading.set(false);
      return;
    }
    this.externalLoading.set(true);
    this.externalTimer = setTimeout(() => this.loadExternal(query), 400);
  }

  private loadExternal(query: string): void {
    const seq = ++this.externalSeq;
    this.discoverService
      .search(query)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (body) => {
          if (seq !== this.externalSeq) {
            return;
          }
          this.externalHits.set(body.items.filter((item) => item.title && item.url));
          this.externalNote.set(discoverNote(body));
          this.externalLoading.set(false);
        },
        error: () => {
          if (seq !== this.externalSeq) {
            return;
          }
          this.externalHits.set([]);
          this.externalNote.set('No se ha podido buscar fuera de la biblioteca.');
          this.externalLoading.set(false);
        },
      });
  }

  openExternal(item: DiscoverItem): void {
    if (!item.url) {
      return;
    }
    window.open(item.url, '_blank', 'noopener');
  }

  noteExternal(item: DiscoverItem): void {
    const title = item.title.trim();
    if (!title) {
      return;
    }
    this.audioService
      .note(title, item.artist)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.actionError.set('');
          this.uploadMessage.set('Canción apuntada. El archivo no está en el servidor.');
          this.loadCatalog();
        },
        error: (err: unknown) => this.actionError.set(toUserMessage('upload', err)),
      });
  }

  showReleases(name: string): void {
    if (this.releaseArtist() === name) {
      this.releaseArtist.set('');
      this.releases.set([]);
      return;
    }
    this.releaseArtist.set(name);
    this.releases.set([]);
    this.releasesNote.set('');
    this.releasesLoading.set(true);
    this.discoverService
      .releases(name)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (body) => {
          if (this.releaseArtist() !== name) {
            return;
          }
          this.releases.set(body.items.filter((item) => item.title && item.url));
          this.releasesNote.set(discoverNote(body));
          this.releasesLoading.set(false);
        },
        error: () => {
          if (this.releaseArtist() !== name) {
            return;
          }
          this.releases.set([]);
          this.releasesNote.set('No se han podido consultar las novedades.');
          this.releasesLoading.set(false);
        },
      });
  }

  openSearchArtist(name: string): void {
    this.rememberSearch();
    this.searchArtist(name);
  }

  openSearchPlaylist(id: number): void {
    this.rememberSearch();
    this.openPlaylist(id);
  }

  playSearchResult(track: Track): void {
    this.rememberSearch();
    this.playVisible(track);
  }

  readonly playlistEntries = computed<TrackRow[]>(() => {
    const playlist = this.activePlaylist();
    if (!playlist?.items) {
      return [];
    }
    const byId = new Map(this.catalog().map((track) => [track.id, track]));
    const sort = this.reordering() ? 'manual' : this.playlistSort();
    const rows = playlist.items.map((item) => ({
      ...item,
      audio: item.audio ?? byId.get(item.audioId) ?? null,
    }));
    return sortPlaylistItems(rows, sort).map((item) => ({
      audioId: item.audioId,
      track: item.audio,
    }));
  });

  readonly trackCountLabel = computed(() => {
    const playlist = this.activePlaylist();
    const count = playlist
      ? (playlist.items?.length ?? playlist.itemCount)
      : this.section() === 'search'
        ? this.searchEntries().length
        : this.homeEntries().length;
    return count === 1 ? '1 canción' : `${count} canciones`;
  });

  /** Open dialog, if any. The phone back button closes it before leaving the screen. */
  readonly historyDialog = computed(() => {
    if (this.uploadDrafts()) {
      return 'upload';
    }
    if (this.editing()) {
      return 'edit';
    }
    if (this.editingTags()) {
      return 'tags';
    }
    if (this.noting()) {
      return 'note';
    }
    if (this.addingTrack()) {
      return 'add';
    }
    if (this.playlistMenu()) {
      return 'menu';
    }
    return null;
  });

  /** Playlist id from the URL until `openPlaylist` finishes, so back does not drop it. */
  private heldPlaylistId: number | null = null;
  private readonly historyLive = signal(false);
  private screenStack: string[] = [];
  private pendingNav: { mark: ViewHistoryMark; url: string } | null = null;
  private navigating = false;
  /** A history.go is in flight. Another commit must not stack a second back on top. */
  private awaitingPop = false;

  constructor() {
    // Screen changes and overlays (player, queue, dialogs) push history so the phone back button stays in the app.
    effect(() => {
      const live = this.historyLive();
      this.player.fullView();
      this.historyDialog();
      this.playerBar()?.queueHidden();
      this.section();
      this.activePlaylist()?.id;
      if (!live) {
        return;
      }
      untracked(() => this.commitHistory());
    });
    // Remember what was played on this device for the «Inicio» shelves.
    effect(() => {
      const id = this.player.current()?.id;
      if (id != null) {
        untracked(() => {
          this.playHistory.set(addPlayHistory(this.playHistory(), id));
          this.sessionPlays.set([id, ...this.sessionPlays().filter((other) => other !== id)].slice(0, 50));
        });
      }
    });
    effect(() => {
      this.homeRecent().length;
      this.homeMostPlayed().length;
      queueMicrotask(() => requestAnimationFrame(() => this.noteShelfScroll()));
    });
    // Refresh the server-backed shelves when «Inicio» is shown (at most once a minute).
    effect(() => {
      if (this.section() === 'home') {
        untracked(() => this.refreshServerShelves());
      }
    });
    effect(() => {
      const track = this.addingTrack();
      if (!track) {
        untracked(() => {
          this.trackPlaylistIds.set(new Set());
          this.trackPlaylistsLoading.set(false);
          this.playlistToggleBusy.set(null);
        });
        return;
      }
      const id = track.id;
      untracked(() => {
        this.trackPlaylistsLoading.set(true);
        this.playlistService
          .idsContaining(id)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: (ids) => {
              if (this.addingTrack()?.id !== id) {
                return;
              }
              const membership = new Set(ids);
              this.trackPlaylistIds.set(membership);
              if (this.player.current()?.id === id) {
                this.currentPlaylistIds.set(membership);
              }
              this.trackPlaylistsLoading.set(false);
            },
            error: () => {
              if (this.addingTrack()?.id !== id) {
                return;
              }
              this.trackPlaylistsLoading.set(false);
              this.actionError.set('No se pudieron cargar las listas de la canción');
            },
          });
      });
    });
    // Keep the player lists badge accurate for the song that is playing.
    effect(() => {
      const id = this.player.current()?.id;
      if (id == null) {
        untracked(() => this.currentPlaylistIds.set(new Set()));
        return;
      }
      untracked(() => this.loadCurrentPlaylistMembership(id));
    });
    // A heart in the player changes "Me gusta": refresh the playlist counts.
    effect(() => {
      if (this.likes.version() > 0) {
        untracked(() => {
          this.reloadPlaylists();
          const id = this.player.current()?.id;
          if (id != null) {
            this.loadCurrentPlaylistMembership(id);
          }
        });
      }
    });
    this.destroyRef.onDestroy(() => {
      window.clearTimeout(this.libraryTimer);
      window.clearTimeout(this.playlistTimer);
      window.clearTimeout(this.artistTimer);
    });
  }

  toggleNav(): void {
    const hidden = !this.navHidden();
    this.navHidden.set(hidden);
    try {
      localStorage.setItem(NAV_HIDDEN_KEY, hidden ? '1' : '0');
    } catch {
      // The preference stays for this visit when storage is blocked.
    }
  }

  ngOnInit(): void {
    this.updates.start(this.destroyRef);
    const restored = viewFromSearch(location.search);
    this.heldPlaylistId = restored.playlistId;
    this.query.set(restored.library.q);
    this.titleFilter.set(restored.library.title);
    this.artistFilter.set(restored.library.artist);
    this.songTags.set(restored.library.tags);
    this.artistTags.set(restored.library.artistTags);
    this.playlistTags.set(restored.library.playlistTags);
    this.facetTokens.set(restored.library.tokens ?? []);
    this.playlistQuery.set(restored.playlists.q);
    this.playlistTagFilters.set(restored.playlists.tags);
    this.artistQuery.set(restored.artists.q);
    this.artistTagFilters.set(restored.artists.tags);
    if (restored.view !== 'home') {
      this.section.set(restored.view);
    }
    this.loadCatalog();
    if (libraryFiltersActive(restored.library)) {
      this.loadLibraryNow();
    }
    this.reloadPlaylists();
    if (nameTagFiltersActive(restored.playlists)) {
      this.loadPlaylistResults();
    }
    if (restored.view === 'artists') {
      this.loadArtists();
    }
    if (restored.view === 'tags') {
      this.loadTags();
    }
    const arrival = new URLSearchParams(location.search);
    const linked = arrival.get('discoverConnected');
    const failed = arrival.get('discoverError');
    if (linked === 'spotify' || linked === 'youtube' || linked === 'soundcloud') {
      this.discoverKeyNote.set(`${sourceLabel(linked)} conectado.`);
      this.writeUrl();
    } else if (failed === 'spotify' || failed === 'youtube' || failed === 'soundcloud') {
      this.discoverKeyNote.set(`No se ha podido conectar ${sourceLabel(failed)}.`);
      this.writeUrl();
    }
    if (restored.view === 'search' || restored.view === 'more') {
      if (restored.view === 'search') {
        this.loadTags();
        this.loadListenStats();
      } else {
        this.loadDiscoverSetup();
      }
    }
    if (restored.playlistId != null) {
      this.openPlaylist(restored.playlistId);
    }
    this.historyLive.set(true);
  }

  /** Phone / browser back. Closes the top layer, or returns to the previous screen. */
  @HostListener('window:popstate')
  onWindowPopState(): void {
    this.awaitingPop = false;
    if (this.pendingNav) {
      const pending = this.pendingNav;
      this.pendingNav = null;
      history.pushState(pending.mark, '', pending.url);
      if (this.screenStack[this.screenStack.length - 1] !== pending.mark.screen) {
        this.screenStack.push(pending.mark.screen);
      }
      return;
    }
    const mark = readViewHistory(history.state);
    if (!mark) {
      return;
    }
    this.navigating = true;
    try {
      const idx = this.screenStack.lastIndexOf(mark.screen);
      if (idx >= 0) {
        this.screenStack.splice(idx + 1);
      } else {
        this.screenStack = [mark.screen];
      }
      this.applyHistoryView(viewFromSearch(location.search));
      this.player.fullView.set(mark.layers.includes('player'));
      this.playerBar()?.queueHidden.set(!mark.layers.includes('queue'));
      if (!mark.layers.some((layer) => layer.startsWith('dialog:'))) {
        this.dismissDialogs();
      }
    } finally {
      this.navigating = false;
    }
  }

  onSearchInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.writeUrl();
    this.scheduleLibrary();
  }

  onFacetQuery(value: string): void {
    this.onSearchInput({ target: { value } } as unknown as Event);
  }

  onFacetCommit(next: { q: string; tokens: FilterToken[] }): void {
    this.query.set(next.q);
    this.facetTokens.set(uniqueTokens(next.tokens));
    this.writeUrl();
    this.loadLibraryNow();
  }

  onFacetSuggest(request: { prefix: string; q: string }): void {
    const generation = ++this.suggestGeneration;
    this.catalogService
      .suggestFilters(request.prefix, request.q)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => {
          if (generation === this.suggestGeneration) {
            this.facetSuggestions.set(rows);
          }
        },
        error: () => {
          if (generation === this.suggestGeneration) {
            this.facetSuggestions.set([]);
          }
        },
      });
  }

  openTag(tag: TagSummary): void {
    const token = tokenForTag(tag, this.tagTypes().map((type) => type.key));
    this.activePlaylist.set(null);
    this.renaming.set(false);
    this.playlistMenu.set(false);
    // Filters live in Biblioteca; «Buscar» is the quick text search.
    this.section.set('home');
    this.facetTokens.set(uniqueTokens([...this.facetTokens(), token]));
    this.writeUrl();
    this.loadLibraryNow();
  }

  onLibraryFilters(next: LibraryFilters): void {
    if (!this.holdingArtistOrigin) {
      this.artistOrigin = false;
    }
    const previous = this.libraryFilters();
    this.applyLibrary(next);
    if (sameLibraryFilters(previous, this.libraryFilters())) {
      return;
    }
    this.writeUrl();
    if (libraryTextOnlyChange(previous, this.libraryFilters())) {
      this.scheduleLibrary();
      return;
    }
    this.loadLibraryNow();
  }

  clearLibraryFilters(): void {
    this.onLibraryFilters(emptyLibraryFilters());
  }

  onPlaylistFilters(next: NameTagFilters): void {
    const previous = this.playlistFilters();
    const normalized = { q: next.q, tags: uniqueTags(next.tags) };
    if (sameNameTagFilters(previous, normalized)) {
      return;
    }
    this.playlistQuery.set(normalized.q);
    this.playlistTagFilters.set(normalized.tags);
    this.writeUrl();
    if (sameNameTagFilters({ q: previous.q, tags: normalized.tags }, previous)) {
      this.schedulePlaylists();
      return;
    }
    this.loadPlaylistResults();
  }

  clearPlaylistFilters(): void {
    this.onPlaylistFilters(emptyNameTagFilters());
  }

  onArtistFilters(next: NameTagFilters): void {
    const previous = this.artistFilters();
    const normalized = { q: next.q, tags: uniqueTags(next.tags) };
    if (sameNameTagFilters(previous, normalized)) {
      return;
    }
    this.artistQuery.set(normalized.q);
    this.artistTagFilters.set(normalized.tags);
    this.writeUrl();
    if (sameNameTagFilters({ q: previous.q, tags: normalized.tags }, previous)) {
      this.scheduleArtists();
      return;
    }
    this.loadArtists();
  }

  clearArtistFilters(): void {
    this.onArtistFilters(emptyNameTagFilters());
  }

  showLibrary(): void {
    this.showSection('home');
  }

  refreshServerShelves(force = false): void {
    const now = Date.now();
    if (!force && now - this.serverShelvesAt < 60_000) {
      return;
    }
    this.serverShelvesAt = now;
    this.statsService
      .recent(24)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => this.serverRecentIds.set(rows.map((row) => row.id)),
        error: () => this.serverRecentIds.set(null),
      });
    this.statsService
      .top('audio', {}, 24)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (ranks) => this.serverTopIds.set(ranks.filter((rank) => rank.plays >= 2).map((rank) => rank.id)),
        error: () => this.serverTopIds.set(null),
      });
  }

  showSection(section: Section): void {
    const backToPlaylistList = section === 'playlists' && this.activePlaylist() != null;
    this.heldPlaylistId = null;
    this.dismissDialogs();
    this.section.set(section);
    if (section !== 'playlists' || backToPlaylistList) {
      this.activePlaylist.set(null);
      this.renaming.set(false);
    }
    if (section === 'artists' || (section === 'search' && this.artists().length === 0)) {
      this.loadArtists();
    }
    if (section === 'tags') {
      this.loadTags();
    }
    if (section === 'search') {
      if (this.tags().length === 0) {
        this.loadTags();
      }
      this.loadListenStats();
    }
    if (section === 'more') {
      this.discoverKeyNote.set('');
      this.loadDiscoverSetup();
    }
    this.writeUrl();
  }

  loadDiscoverSetup(): void {
    this.discoverService
      .setup()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (setup) => this.discoverSetup.set(setup),
        error: () => this.discoverKeyNote.set('No se ha podido leer la configuración.'),
      });
  }

  saveDiscoverKeys(): void {
    const patch: DiscoverKeyPatch = {};
    const put = (value: string, key: keyof DiscoverKeyPatch) => {
      const text = value.trim();
      if (text) {
        patch[key] = text;
      }
    };
    put(this.spotifyClientId(), 'spotifyClientId');
    put(this.spotifyClientSecret(), 'spotifyClientSecret');
    put(this.youtubeApiKey(), 'youtubeApiKey');
    put(this.youtubeClientId(), 'youtubeClientId');
    put(this.youtubeClientSecret(), 'youtubeClientSecret');
    put(this.soundcloudClientId(), 'soundcloudClientId');
    put(this.soundcloudClientSecret(), 'soundcloudClientSecret');
    put(this.spotifyRefreshToken(), 'spotifyRefreshToken');
    put(this.youtubeRefreshToken(), 'youtubeRefreshToken');
    put(this.soundcloudRefreshToken(), 'soundcloudRefreshToken');
    if (Object.keys(patch).length === 0) {
      this.discoverKeyNote.set('Escribe una clave nueva, o pulsa Quitar.');
      return;
    }
    this.writeDiscoverKeys(patch, 'Guardado. Ya se puede buscar fuera de la biblioteca.');
  }

  toggleManual(source: 'spotify' | 'youtube' | 'soundcloud'): void {
    this.manualSource.update((current) => (current === source ? '' : source));
  }

  discoverConnectHref(source: 'spotify' | 'youtube' | 'soundcloud'): string {
    const back = `${location.origin}${location.pathname}?view=more`;
    return this.discoverService.connectUrl(source, back);
  }

  discoverCallback(source: 'spotify' | 'youtube' | 'soundcloud'): string {
    return this.discoverService.callbackUrl(source);
  }

  discoverLine(source: 'spotify' | 'youtube' | 'soundcloud'): string {
    const setup = this.discoverSetup();
    if (!setup) {
      return '';
    }
    const linked = source === 'spotify' ? setup.spotifyLogin : source === 'youtube' ? setup.youtubeLogin : setup.soundcloudLogin;
    const ready = source === 'spotify' ? setup.spotify : source === 'youtube' ? setup.youtube : setup.soundcloud;
    if (linked) {
      return 'Conectado con el login oficial.';
    }
    if (ready) {
      return 'Listo con claves.';
    }
    return 'Sin conectar.';
  }

  discoverLinked(source: 'spotify' | 'youtube' | 'soundcloud'): boolean {
    const setup = this.discoverSetup();
    if (!setup) {
      return false;
    }
    return source === 'spotify' ? !!setup.spotifyLogin : source === 'youtube' ? !!setup.youtubeLogin : !!setup.soundcloudLogin;
  }

  disconnectDiscover(source: 'spotify' | 'youtube' | 'soundcloud'): void {
    this.discoverSaving.set(true);
    this.discoverService
      .disconnect(source)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (setup) => {
          this.discoverSetup.set(setup);
          this.discoverKeyNote.set('Desconectado.');
          this.discoverSaving.set(false);
        },
        error: () => {
          this.discoverKeyNote.set('No se ha podido desconectar.');
          this.discoverSaving.set(false);
        },
      });
  }

  clearDiscoverKeys(source: 'spotify' | 'youtube' | 'soundcloud'): void {
    const patch: DiscoverKeyPatch =
      source === 'spotify'
        ? { spotifyClientId: '', spotifyClientSecret: '', spotifyRefreshToken: '' }
        : source === 'youtube'
          ? { youtubeApiKey: '', youtubeClientId: '', youtubeClientSecret: '', youtubeRefreshToken: '' }
          : { soundcloudClientId: '', soundcloudClientSecret: '', soundcloudRefreshToken: '' };
    this.writeDiscoverKeys(patch, 'Quitado.');
  }

  private writeDiscoverKeys(patch: DiscoverKeyPatch, done: string): void {
    this.discoverSaving.set(true);
    this.discoverService
      .saveSetup(patch)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (setup) => {
          this.discoverSetup.set(setup);
          this.spotifyClientId.set('');
          this.spotifyClientSecret.set('');
          this.youtubeApiKey.set('');
          this.youtubeClientId.set('');
          this.youtubeClientSecret.set('');
          this.soundcloudClientId.set('');
          this.soundcloudClientSecret.set('');
          this.spotifyRefreshToken.set('');
          this.youtubeRefreshToken.set('');
          this.soundcloudRefreshToken.set('');
          this.discoverKeyNote.set(done);
          this.discoverSaving.set(false);
        },
        error: () => {
          this.discoverKeyNote.set('No se han podido guardar las claves.');
          this.discoverSaving.set(false);
        },
      });
  }

  applyTag(name: string): void {
    this.addLibraryTag(name, 'tags');
  }

  applyArtistTag(name: string): void {
    this.addLibraryTag(name, 'artistTags');
  }

  applyPlaylistTag(name: string): void {
    this.addLibraryTag(name, 'playlistTags');
  }

  openCurrentLists(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.addingTrack.set(track);
  }

  askArtist(name: string): void {
    const names = artistChoices(name, this.knownArtistNames());
    if (names.length > 1) {
      this.artistPicker.set(names);
      return;
    }
    this.searchArtist(names[0] ?? name);
  }

  chooseArtist(name: string): void {
    this.artistPicker.set([]);
    this.searchArtist(name);
  }

  dismissArtistPicker(): void {
    this.artistPicker.set([]);
  }

  pressArtists(track: Track, event: Event): void {
    const credit = track.artist?.trim() ?? '';
    if (artistChoices(credit, this.knownArtistNames()).length < 2) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.askArtist(credit);
  }

  searchArtist(name: string): void {
    const artist = name.trim();
    if (!artist) {
      return;
    }
    this.activePlaylist.set(null);
    this.renaming.set(false);
    this.playlistMenu.set(false);
    this.section.set('home');
    this.artistOrigin = true;
    this.holdingArtistOrigin = true;
    this.onLibraryFilters({ ...this.libraryFilters(), artist });
    this.holdingArtistOrigin = false;
  }

  playFilteredRandom(): void {
    const tracks = this.section() === 'search' ? this.searchSongs() : this.libraryTracks();
    this.playShuffledList(playableTracks(tracks));
  }

  playActivePlaylistRandom(): void {
    const tracks = this.playlistEntries()
      .map((entry) => entry.track)
      .filter((entry): entry is Track => entry != null);
    this.playShuffledList(playableTracks(tracks));
  }

  openEdit(track: Track): void {
    this.editing.set(track);
    this.ensureTagCatalog();
  }

  editArtist(artist: Artist): void {
    this.editingTags.set({
      kind: 'artist',
      id: artist.id,
      title: `Etiquetas de ${artist.name}`,
      tags: artist.tags,
      assigned: artist.tagItems?.length ? artist.tagItems : namesToAssigned(artist.tags),
    });
    this.ensureTagCatalog();
  }

  editPlaylistTags(): void {
    const playlist = this.activePlaylist();
    if (!playlist) {
      return;
    }
    this.playlistMenu.set(false);
    this.editingTags.set({
      kind: 'playlist',
      id: playlist.id,
      title: `Etiquetas de ${playlist.name}`,
      tags: playlist.tags,
      assigned: playlist.tagItems?.length ? playlist.tagItems : namesToAssigned(playlist.tags),
    });
    this.ensureTagCatalog();
  }

  label(count: number, singular: string, plural: string): string {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  openPlaylist(id: number): void {
    this.offlineNotice.set('');
    this.playlistService
      .get(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (playlist) => {
          if (!playlist) {
            this.playlistError.set('No se pudo leer la lista.');
            return;
          }
          this.section.set('playlists');
          this.activePlaylist.set(playlist);
          this.playlists.update((lists) =>
            lists.map((item) =>
              item.id === playlist.id
                ? { ...item, name: playlist.name, itemCount: playlist.itemCount, tags: playlist.tags }
                : item,
            ),
          );
          this.playlistError.set('');
          this.renaming.set(false);
          this.writeUrl();
        },
        error: (err: unknown) => this.playlistError.set(toUserMessage('playlist', err)),
      });
  }

  onNewPlaylistName(event: Event): void {
    this.newPlaylistName.set((event.target as HTMLInputElement).value);
  }

  createPlaylist(event: Event): void {
    event.preventDefault();
    const name = this.newPlaylistName().trim();
    if (!name || this.creatingPlaylist()) {
      return;
    }
    this.creatingPlaylist.set(true);
    this.playlistService
      .create(name)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (created) => {
          this.creatingPlaylist.set(false);
          this.newPlaylistName.set('');
          this.actionError.set('');
          this.reloadPlaylists();
          if (created) {
            this.openPlaylist(created.id);
          }
        },
        error: (err: unknown) => {
          this.creatingPlaylist.set(false);
          this.actionError.set(toUserMessage('playlist', err));
        },
      });
  }

  startRename(): void {
    this.renameValue.set(this.activePlaylist()?.name ?? '');
    this.renaming.set(true);
  }

  onRenameInput(event: Event): void {
    this.renameValue.set((event.target as HTMLInputElement).value);
  }

  saveRename(event: Event): void {
    event.preventDefault();
    const playlist = this.activePlaylist();
    const name = this.renameValue().trim();
    if (!playlist || !name) {
      return;
    }
    this.playlistService
      .rename(playlist.id, name)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.renaming.set(false);
          this.actionError.set('');
          this.reloadPlaylists();
          this.openPlaylist(playlist.id);
        },
        error: (err: unknown) => this.actionError.set(toUserMessage('playlist', err)),
      });
  }

  deletePlaylist(): void {
    const playlist = this.activePlaylist();
    if (!playlist || !confirm(`¿Eliminar la lista "${playlist.name}"?`)) {
      return;
    }
    this.playlistService
      .delete(playlist.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.activePlaylist.set(null);
          this.renaming.set(false);
          this.writeUrl();
          this.reloadPlaylists();
        },
        error: (err: unknown) => this.actionError.set(toUserMessage('playlist', err)),
      });
  }

  playVisible(track: Track): void {
    if (this.refuseIfMissing(track)) {
      return;
    }
    const source = this.activePlaylist()
      ? this.playlistEntries()
      : this.section() === 'search'
        ? this.searchEntries()
        : this.homeEntries();
    const tracks = playableTracks(
      source.map((entry) => entry.track).filter((entry): entry is Track => entry != null),
      track.id,
    );
    const queue = this.player.queue();
    const sameQueue =
      queue.length === tracks.length && queue.every((item, index) => item.id === tracks[index]?.id);
    if (sameQueue && this.player.current()?.id === track.id) {
      this.player.toggle();
      return;
    }
    this.player.playTracks(tracks, track.id, this.playOrigin(), this.queueSourceHere());
  }

  playActivePlaylist(): void {
    const playlist = this.activePlaylist();
    const tracks = playableTracks(
      this.playlistEntries()
        .map((entry) => entry.track)
        .filter((entry): entry is Track => entry != null),
    );
    if (tracks.length === 0 || !playlist) {
      this.actionError.set('Esta lista no tiene canciones reproducibles.');
      return;
    }
    this.actionError.set('');
    this.player.playTracks(tracks, tracks[0].id, { source: 'playlist', playlistId: playlist.id }, {
      kind: 'playlist',
      id: playlist.id,
      name: playlist.name,
    });
  }

  /** Plays the chosen song from the ranking with the rest of the ranking queued; unknown ids fall back to a library filter. */
  openStatsAudio(event: { row: StatsRank; rows: StatsRank[] }): void {
    const byId = this.catalogById();
    const row = event.row;
    if (byId.has(row.id)) {
      const tracks = event.rows.map((item) => byId.get(item.id)).filter((track): track is Track => !!track);
      this.player.playTracks(tracks, row.id, this.playOrigin(), { kind: 'ranking', name: 'Canciones más escuchadas' });
      return;
    }
    const track = this.catalog().find((item) => item.id === row.id);
    const title = track?.title || track?.name || row.name;
    const artist = track?.artist ?? '';
    this.activePlaylist.set(null);
    this.section.set('home');
    this.onLibraryFilters({ ...emptyLibraryFilters(), title, artist });
  }

  openStatsArtist(row: StatsRank): void {
    this.searchArtist(row.name);
  }

  openStatsTag(row: StatsRank): void {
    const type = row.tagType?.trim();
    if (!type || !row.name) {
      return;
    }
    this.activePlaylist.set(null);
    this.section.set('home');
    this.onLibraryFilters({ ...emptyLibraryFilters(), tokens: [{ type, value: row.name }] });
  }

  openStatsPlaylist(row: StatsRank): void {
    this.openPlaylist(row.id);
  }

  moveEntry(change: { audioId: number; direction: -1 | 1 }): void {
    const playlist = this.activePlaylist();
    if (!playlist) {
      return;
    }
    const items = playlist.items ?? [];
    const index = items.findIndex((item) => item.audioId === change.audioId);
    const target = index + change.direction;
    if (index < 0 || target < 0 || target >= items.length) {
      return;
    }
    const next = items.slice();
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    this.applyOrder(playlist, next);
  }

  reorderPlaylist(audioIds: number[]): void {
    const playlist = this.activePlaylist();
    if (!playlist?.items) {
      return;
    }
    const byId = new Map(playlist.items.map((item) => [item.audioId, item]));
    const next = audioIds
      .map((audioId) => byId.get(audioId))
      .filter((item): item is PlaylistItem => item != null);
    if (next.length !== playlist.items.length) {
      return;
    }
    this.applyOrder(playlist, next);
  }

  private applyOrder(playlist: Playlist, items: PlaylistItem[]): void {
    const ordered = items.map((item, position) => ({ ...item, position: position + 1 }));
    this.activePlaylist.set({
      ...playlist,
      itemCount: ordered.length,
      items: ordered,
    });
    this.playlistService
      .reorder(
        playlist.id,
        ordered.map((item) => item.audioId),
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          if (updated) {
            this.activePlaylist.set(updated);
          }
        },
        error: (err: unknown) => {
          this.actionError.set(toUserMessage('playlist', err));
          this.openPlaylist(playlist.id);
        },
      });
  }

  removeFromPlaylist(audioId: number): void {
    const playlist = this.activePlaylist();
    if (!playlist) {
      return;
    }
    this.playlistService
      .removeItem(playlist.id, audioId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.openPlaylist(playlist.id),
        error: (err: unknown) => this.actionError.set(toUserMessage('playlist', err)),
      });
  }

  toggleTrackPlaylist(playlist: Playlist): void {
    const track = this.addingTrack();
    if (!track || this.playlistToggleBusy() != null) {
      return;
    }
    const remove = this.trackPlaylistIds().has(playlist.id);
    this.playlistToggleBusy.set(playlist.id);
    const done = (): void => {
      const present = !remove;
      this.trackPlaylistIds.update((ids) => withPlaylistMembership(ids, playlist.id, present));
      if (this.player.current()?.id === track.id) {
        this.currentPlaylistIds.update((ids) => withPlaylistMembership(ids, playlist.id, present));
      }
      this.playlistToggleBusy.set(null);
      if (playlist.name === LIKES_PLAYLIST_NAME) {
        this.likes.note(track.id, !remove);
      }
      this.reloadPlaylists();
      if (this.activePlaylist()?.id === playlist.id) {
        this.openPlaylist(playlist.id);
      }
    };
    const failed = (err: unknown): void => {
      this.playlistToggleBusy.set(null);
      this.actionError.set(toUserMessage('playlist', err));
    };
    if (remove) {
      this.playlistService.removeItem(playlist.id, track.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: done,
        error: failed,
      });
    } else {
      this.playlistService.addItem(playlist.id, track.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: done,
        error: failed,
      });
    }
  }

  saveMetadata(edit: TrackEdit): void {
    const track = this.editing();
    if (!track || this.savingMeta()) {
      return;
    }
    this.savingMeta.set(true);
    this.audioService
      .updateMetadata(track.id, edit.patch)
      .pipe(
        switchMap(() => this.audioService.replaceTags(track.id, edit.assignments ?? edit.tags)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.savingMeta.set(false);
          this.editing.set(null);
          this.actionError.set('');
          this.refreshLibrary();
          const playlist = this.activePlaylist();
          if (playlist) {
            this.openPlaylist(playlist.id);
          }
          if (this.tagsLoaded()) {
            this.loadTags();
          }
        },
        error: (err: unknown) => {
          this.savingMeta.set(false);
          this.actionError.set(toUserMessage('metadata', err));
        },
      });
  }

  saveTags(tags: readonly TagWrite[]): void {
    const target = this.editingTags();
    if (!target || this.savingTags()) {
      return;
    }
    this.savingTags.set(true);
    if (target.kind === 'playlist') {
      this.playlistService
        .replaceTags(target.id, tags)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (updated) => {
            if (updated) {
              this.activePlaylist.set(updated);
              this.playlists.update((lists) =>
                lists.map((item) =>
                  item.id === updated.id
                    ? { ...item, name: updated.name, itemCount: updated.itemCount, tags: updated.tags }
                    : item,
                ),
              );
            }
            this.finishTagSave();
          },
          error: (err: unknown) => {
            this.savingTags.set(false);
            this.actionError.set(toUserMessage('playlist', err));
          },
        });
      return;
    }
    this.catalogService
      .replaceArtistTags(target.id, tags)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          if (updated) {
            this.artists.update((list) => list.map((artist) => (artist.id === updated.id ? updated : artist)));
          }
          this.finishTagSave();
        },
        error: (err: unknown) => {
          this.savingTags.set(false);
          this.actionError.set(toUserMessage('metadata', err));
        },
      });
  }

  archiveTrack(track: Track): void {
    const archived = track.archived !== true;
    this.audioService
      .updateMetadata(track.id, { archived })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => this.rememberTrack({ ...track, ...updated, archived: updated?.archived ?? archived }),
        error: (err: unknown) => this.actionError.set(toUserMessage('metadata', err)),
      });
  }

  deleteTrack(track: Track): void {
    this.audioService
      .delete(track.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.player.removeTrack(track.id);
          this.refreshLibrary();
          const playlist = this.activePlaylist();
          if (playlist) {
            this.openPlaylist(playlist.id);
          }
        },
        error: (err: unknown) => this.actionError.set(toUserMessage('delete', err)),
      });
  }

  openFilePicker(): void {
    this.fileInput.nativeElement.click();
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.openUploadDialog(Array.from(input.files));
      input.value = '';
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    this.openUploadDialog(Array.from(event.dataTransfer?.files ?? []));
  }

  cancelUploadDialog(): void {
    if (this.uploading()) {
      return;
    }
    this.uploadDrafts.set(null);
  }

  confirmUploadDialog(drafts: UploadDraft[]): void {
    void this.submitUploads(drafts);
  }

  private openUploadDialog(files: File[]): void {
    if (files.length === 0 || this.uploading()) {
      return;
    }
    const valid: File[] = [];
    const errors: string[] = [];
    for (const file of files) {
      const problem = validateUploadFile(file);
      if (problem) {
        errors.push(`${file.name}: ${problem}`);
      } else {
        valid.push(file);
      }
    }
    this.actionError.set(errors.join(' '));
    this.uploadMessage.set('');
    if (valid.length > 0) {
      this.uploadDrafts.set(valid.map(createUploadDraft));
    }
  }

  private async submitUploads(drafts: UploadDraft[]): Promise<void> {
    if (drafts.length === 0) {
      return;
    }
    this.uploading.set(true);
    this.uploadPercent.set(0);
    this.actionError.set('');
    let completed = 0;
    let failed = 0;
    let firstFailure: string | null = null;

    for (let index = 0; index < drafts.length; index += 1) {
      const draft = drafts[index];
      this.uploadStatus.set(`Subiendo ${index + 1} de ${drafts.length}: ${draft.name}`);
      try {
        await this.uploadOne(draft, index, drafts.length);
        completed += 1;
      } catch (err: unknown) {
        failed += 1;
        firstFailure ??= toUserMessage('upload', err);
      }
    }

    this.uploading.set(false);
    this.uploadDrafts.set(null);
    this.uploadPercent.set(null);
    this.uploadStatus.set('');
    if (failed === 0) {
      this.uploadMessage.set(completed === 1 ? '1 canción añadida.' : `${completed} canciones añadidas.`);
    } else if (completed === 0) {
      this.uploadMessage.set('');
      this.actionError.set(firstFailure ?? toUserMessage('upload', null));
    } else {
      this.uploadMessage.set(`${completed} de ${drafts.length} canciones añadidas.`);
      this.actionError.set(firstFailure ?? `Fallaron ${failed} subidas.`);
    }
    if (completed > 0) {
      // 201 is only { message } and has no id, so the new track comes from a fresh list.
      this.refreshLibrary();
    }
  }

  openNote(): void {
    this.noteTitle.set('');
    this.noteArtist.set('');
    this.noting.set(true);
  }

  closeNote(): void {
    if (!this.notingBusy()) {
      this.noting.set(false);
    }
  }

  saveNote(): void {
    const title = this.noteTitle().trim();
    if (!title || this.notingBusy()) {
      return;
    }
    this.notingBusy.set(true);
    this.audioService
      .note(title, this.noteArtist())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notingBusy.set(false);
          this.noting.set(false);
          this.actionError.set('');
          this.uploadMessage.set('Canción apuntada. El archivo no está en el servidor.');
          this.loadCatalog();
        },
        error: (err: unknown) => {
          this.notingBusy.set(false);
          this.actionError.set(toUserMessage('upload', err));
        },
      });
  }

  private refuseIfMissing(track: Track): boolean {
    if (track.stored !== false) {
      return false;
    }
    this.actionError.set('Esta canción no está en el servidor');
    return true;
  }

  private uploadOne(draft: UploadDraft, index: number, total: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        if (error === undefined) {
          resolve();
        } else {
          reject(error);
        }
      };
      this.audioService
        .upload(draft.file, draft.name)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (event) => {
            const fraction = (event.percent ?? 0) / 100;
            this.uploadPercent.set(Math.round(((index + fraction) / total) * 100));
            if (event.done) {
              finish();
            }
          },
          error: (err: unknown) => finish(err),
          complete: () => finish(),
        });
    });
  }

  private addLibraryTag(name: string, key: 'tags' | 'artistTags' | 'playlistTags'): void {
    const tag = name.trim();
    if (!tag) {
      return;
    }
    const current = this.libraryFilters();
    this.activePlaylist.set(null);
    this.renaming.set(false);
    this.playlistMenu.set(false);
    this.section.set('home');
    this.onLibraryFilters({ ...current, [key]: uniqueTags([...current[key], tag]) });
  }

  private rememberTrack(track: Track): void {
    const apply = (item: Track) => (item.id === track.id ? { ...item, ...track } : item);
    this.catalog.update((list) => list.map(apply));
    this.results.update((list) => list.map(apply));
    const playlist = this.activePlaylist();
    if (playlist?.items?.some((item) => item.audioId === track.id)) {
      this.activePlaylist.set({
        ...playlist,
        items: playlist.items.map((item) =>
          item.audioId === track.id ? { ...item, audio: item.audio ? { ...item.audio, ...track } : track } : item,
        ),
      });
    }
    // Keep the playing song (and queue rows) in step when metadata like archived changes.
    this.player.syncCatalog([track]);
  }

  private loadCurrentPlaylistMembership(audioId: number): void {
    this.playlistService
      .idsContaining(audioId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (ids) => {
          if (this.player.current()?.id !== audioId) {
            return;
          }
          this.currentPlaylistIds.set(new Set(ids));
        },
        error: () => {
          // Badge stays empty rather than blocking playback.
        },
      });
  }

  private playShuffledList(tracks: Track[]): void {
    if (tracks.length === 0) {
      this.actionError.set('No hay canciones para reproducir.');
      return;
    }
    this.actionError.set('');
    const playlistId = this.activePlaylist()?.id;
    const origin: PlayOrigin = playlistId != null ? { source: 'shuffle', playlistId } : { source: 'shuffle' };
    this.player.playShuffled(tracks, randomSeed(), origin, this.queueSourceHere());
  }

  /** A queue saved before 0.6.6 has no source: name it only when it is clearly the whole library. */
  private nameRestoredQueue(catalog: Track[]): void {
    if (this.player.queueSource()) {
      return;
    }
    const all = catalog.map((track) => track.id);
    const withoutLong = catalog.filter((track) => !isLongMix(track)).map((track) => track.id);
    const inferred = inferLibrarySource(this.player.queue().map((track) => track.id), [all, withoutLong]);
    if (inferred) {
      this.player.queueSource.set(inferred);
    }
  }

  /** The view the user is looking at, as a queue source («Reproduciendo desde …»). */
  queueSourceHere(): QueueSource {
    const playlist = this.activePlaylist();
    if (playlist) {
      return { kind: 'playlist', id: playlist.id, name: playlist.name };
    }
    if (this.section() === 'search') {
      const query = this.searchText().trim();
      return { kind: 'search', name: query || 'Búsqueda', ...(query ? { query } : {}) };
    }
    const filters = this.libraryFilters();
    const artist = filters.artist.trim();
    const tokens = filters.tokens ?? [];
    const others = filters.q.trim() || filters.title.trim() || filters.tags.length || filters.artistTags.length || filters.playlistTags.length || tokens.length;
    if (artist && !others) {
      return { kind: 'artist', name: artist };
    }
    if (artist || others) {
      const parts = [
        artist,
        filters.title.trim(),
        filters.q.trim(),
        ...tokens.map((token) => token.value),
        ...filters.tags,
        ...filters.artistTags,
        ...filters.playlistTags,
      ].filter((part) => part !== '');
      return { kind: 'filter', name: parts.join(' · ') || 'Biblioteca filtrada', filters: { ...filters, tokens: [...tokens] } };
    }
    return { kind: 'library', name: 'Biblioteca' };
  }

  /** «Reproduciendo desde …» was tapped: show that view and close the full player. */
  openQueueSource(source: QueueSource): void {
    this.player.fullView.set(false);
    switch (source.kind) {
      case 'playlist':
        if (source.id != null) {
          this.openPlaylist(source.id);
        }
        return;
      case 'artist':
        this.searchArtist(source.name);
        return;
      case 'search':
        this.showSection('search');
        this.searchText.set(source.query ?? '');
        return;
      case 'ranking':
        this.showSection('stats');
        return;
      case 'filter':
        this.activePlaylist.set(null);
        this.section.set('home');
        this.onLibraryFilters(source.filters ?? emptyLibraryFilters());
        return;
      default:
        this.activePlaylist.set(null);
        this.section.set('home');
        if (source.kind === 'library' && libraryFiltersActive(this.libraryFilters())) {
          this.onLibraryFilters(emptyLibraryFilters());
        }
    }
  }

  private playOrigin(): PlayOrigin {
    const playlist = this.activePlaylist();
    if (playlist) {
      return { source: 'playlist', playlistId: playlist.id };
    }
    if (this.section() === 'search') {
      return { source: 'search' };
    }
    if (this.artistOrigin && this.section() === 'home') {
      return { source: 'artist' };
    }
    return { source: 'library' };
  }

  private applyLibrary(next: LibraryFilters): void {
    this.query.set(next.q);
    this.titleFilter.set(next.title);
    this.artistFilter.set(next.artist);
    this.songTags.set(uniqueTags(next.tags));
    this.artistTags.set(uniqueTags(next.artistTags));
    this.playlistTags.set(uniqueTags(next.playlistTags));
    this.facetTokens.set(uniqueTokens(next.tokens));
  }

  private scheduleLibrary(): void {
    window.clearTimeout(this.libraryTimer);
    this.libraryTimer = window.setTimeout(() => this.loadLibraryNow(), SEARCH_DEBOUNCE_MS);
  }

  private schedulePlaylists(): void {
    window.clearTimeout(this.playlistTimer);
    this.playlistTimer = window.setTimeout(() => this.loadPlaylistResults(), SEARCH_DEBOUNCE_MS);
  }

  private scheduleArtists(): void {
    window.clearTimeout(this.artistTimer);
    this.artistTimer = window.setTimeout(() => this.loadArtists(), SEARCH_DEBOUNCE_MS);
  }

  private loadListenStats(): void {
    const limit = Math.max(this.catalog().length, 50);
    const period = this.searchPeriod();
    const range = rangeForPreset(period === 'custom' ? 'all' : period, new Date());
    this.statsService
      .top('audio', range, limit)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (ranks) => {
          const stats = new Map<number, ListenStat>();
          for (const rank of ranks) {
            stats.set(rank.id, { plays: rank.plays, listenedSeconds: rank.listenedSeconds });
          }
          this.listenStats.set(stats);
        },
        error: () => this.listenStats.set(new Map()),
      });
  }

  private loadCatalog(): void {
    this.audioService
      .list('')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tracks) => {
          this.catalog.set(tracks);
          void rememberCatalog(tracks);
          if (!this.filtersActive()) {
            this.results.set(tracks);
          }
          if (this.player.restoreSession(tracks)) {
            this.nameRestoredQueue(tracks);
          } else {
            this.player.syncCatalog(tracks);
          }
          this.searching.set(false);
          this.firstLoad.set(false);
          this.libraryError.set('');
          if (this.section() === 'search') {
            this.loadListenStats();
          }
        },
        error: (err: unknown) => {
          void rememberedCatalog().then((saved) => {
            this.searching.set(false);
            this.firstLoad.set(false);
            if (saved && saved.length > 0) {
              this.catalog.set(saved);
              if (!this.filtersActive()) {
                this.results.set(saved);
              }
              this.player.syncCatalog(saved);
              this.libraryError.set('');
              return;
            }
            this.libraryError.set(toUserMessage('list', err));
          });
        },
      });
  }

  private loadLibraryNow(): void {
    window.clearTimeout(this.libraryTimer);
    const filters = this.libraryFilters();
    const generation = ++this.libraryGeneration;
    if (!libraryFiltersActive(filters)) {
      this.results.set(this.catalog());
      this.searching.set(false);
      return;
    }
    this.searching.set(true);
    this.libraryError.set('');
    this.audioService
      .list(filters)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tracks) => {
          if (generation !== this.libraryGeneration) {
            return;
          }
          this.results.set(tracks);
          this.searching.set(false);
          this.firstLoad.set(false);
        },
        error: (err: unknown) => {
          if (generation !== this.libraryGeneration) {
            return;
          }
          this.searching.set(false);
          this.firstLoad.set(false);
          this.libraryError.set(toUserMessage('list', err));
        },
      });
  }

  private refreshLibrary(): void {
    this.loadCatalog();
    if (this.filtersActive()) {
      this.loadLibraryNow();
    }
  }

  private reloadPlaylists(): void {
    this.playlistService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (playlists) => {
          this.playlists.set(playlists);
          this.playlistError.set('');
          const activeId = this.activePlaylist()?.id;
          if (activeId != null && !playlists.some((playlist) => playlist.id === activeId)) {
            this.activePlaylist.set(null);
          }
        },
        error: (err: unknown) => this.playlistError.set(toUserMessage('playlist', err)),
      });
    if (this.playlistFiltersActive()) {
      this.loadPlaylistResults();
    }
  }

  private loadPlaylistResults(): void {
    window.clearTimeout(this.playlistTimer);
    const filters = this.playlistFilters();
    if (!nameTagFiltersActive(filters)) {
      this.playlistResults.set(null);
      return;
    }
    this.playlistService
      .list(filters.q, filters.tags)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (playlists) => {
          this.playlistResults.set(playlists);
          this.playlistError.set('');
        },
        error: (err: unknown) => this.playlistError.set(toUserMessage('playlist', err)),
      });
  }

  private loadArtists(): void {
    window.clearTimeout(this.artistTimer);
    const filters = this.artistFilters();
    this.artistsLoading.set(true);
    this.artistsError.set('');
    this.catalogService
      .listArtists(filters.q, filters.tags)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (artists) => {
          this.artists.set(artists);
          this.artistsLoading.set(false);
        },
        error: (err: unknown) => {
          this.artistsLoading.set(false);
          this.artistsError.set(toUserMessage('list', err));
        },
      });
  }

  private loadTags(): void {
    this.tagsLoading.set(true);
    this.tagsError.set('');
    this.catalogService
      .listTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tags) => {
          this.tags.set(tags);
          this.tagsLoaded.set(true);
          this.tagsLoading.set(false);
        },
        error: (err: unknown) => {
          this.tagsLoading.set(false);
          this.tagsError.set(toUserMessage('list', err));
        },
      });
    this.loadTagTypes();
  }

  private loadTagTypes(): void {
    if (this.typesLoading()) {
      return;
    }
    this.typesLoading.set(true);
    this.catalogService
      .listTagTypes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (types) => {
          this.tagTypes.set(types);
          this.typesLoading.set(false);
        },
        error: (err: unknown) => {
          this.typesLoading.set(false);
          this.tagsError.set(this.typeError(err));
        },
      });
  }

  createTagType(draft: { name: string; key: string; color: string }): void {
    this.catalogService
      .createTagType(draft)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.tagsError.set('');
          this.typesLoading.set(false);
          this.loadTags();
        },
        error: (err: unknown) => this.tagsError.set(this.typeError(err)),
      });
  }

  renameTagType(change: { type: TagType; name: string }): void {
    if (change.type.system) {
      return;
    }
    this.catalogService
      .updateTagType(change.type.id, { name: change.name })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.tagsError.set('');
          this.typesLoading.set(false);
          this.loadTags();
        },
        error: (err: unknown) => this.tagsError.set(this.typeError(err)),
      });
  }

  deleteTagType(type: TagType): void {
    if (type.system) {
      return;
    }
    this.catalogService
      .deleteTagType(type.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.tagsError.set('');
          this.typesLoading.set(false);
          this.loadTags();
        },
        error: (err: unknown) => this.tagsError.set(this.typeError(err)),
      });
  }

  private typeError(err: unknown): string {
    if (err instanceof HttpErrorResponse && err.status === 409) {
      return 'Los tipos de sistema no se pueden modificar.';
    }
    return toUserMessage('metadata', err);
  }

  private writeUrl(): void {
    if (!this.historyLive()) {
      writeViewSearch(this.viewSnapshot());
      return;
    }
    this.commitHistory();
  }

  private viewSnapshot(): ViewState {
    return {
      view: this.section(),
      playlistId: this.currentPlaylistId(),
      library: this.libraryFilters(),
      playlists: this.playlistFilters(),
      artists: this.artistFilters(),
    };
  }

  private currentPlaylistId(): number | null {
    if (this.section() !== 'playlists') {
      return null;
    }
    return this.activePlaylist()?.id ?? this.heldPlaylistId;
  }

  /** Pushes, replaces or pops history so the phone back button matches the screen on screen. */
  private commitHistory(): void {
    if (!this.historyLive() || this.navigating || this.pendingNav || this.awaitingPop) {
      return;
    }
    const snapshot = this.viewSnapshot();
    const urlPath = location.pathname;
    const search = viewToSearch(snapshot);
    const url = `${urlPath}${search ? `?${search}` : ''}`;
    const screen = screenKey(snapshot.view, snapshot.playlistId);
    let current = readViewHistory(history.state);
    if (this.screenStack.length === 0) {
      // This visit has not recorded a screen yet. Replace the current entry so a leftover
      // mark (refresh, or another page in the same tab) cannot pop history on startup.
      const seed: ViewHistoryMark = { audio: true, screen, layers: [] };
      history.replaceState(seed, '', url);
      this.screenStack = [screen];
      current = seed;
    }
    const layers = desiredLayers(
      {
        player: this.player.fullView(),
        queue: this.player.fullView() && this.playerBar()?.queueHidden() === false,
        dialog: this.historyDialog(),
      },
      current?.layers ?? [],
    );
    const plan = planViewHistory(
      current,
      { screen, layers },
      `${urlPath}${location.search}` !== url,
      this.screenStack,
    );
    if (plan.kind === 'none') {
      return;
    }
    if (plan.kind === 'seed') {
      history.replaceState(plan.mark, '', url);
      this.screenStack = [plan.mark.screen];
      return;
    }
    if (plan.kind === 'replace') {
      history.replaceState(plan.mark, '', url);
      return;
    }
    if (plan.kind === 'push') {
      history.pushState(plan.mark, '', url);
      if (this.screenStack[this.screenStack.length - 1] !== plan.mark.screen) {
        this.screenStack.push(plan.mark.screen);
      }
      return;
    }
    this.pendingNav = plan.then ? { mark: plan.then, url } : null;
    this.awaitingPop = true;
    this.navigating = true;
    history.go(-plan.steps);
    this.navigating = false;
  }

  private applyHistoryView(state: ViewState): void {
    const previousLibrary = this.libraryFilters();
    const previousPlaylists = this.playlistFilters();
    const previousArtists = this.artistFilters();
    this.query.set(state.library.q);
    this.titleFilter.set(state.library.title);
    this.artistFilter.set(state.library.artist);
    this.songTags.set(state.library.tags);
    this.artistTags.set(state.library.artistTags);
    this.playlistTags.set(state.library.playlistTags);
    this.facetTokens.set(state.library.tokens ?? []);
    this.playlistQuery.set(state.playlists.q);
    this.playlistTagFilters.set(state.playlists.tags);
    this.artistQuery.set(state.artists.q);
    this.artistTagFilters.set(state.artists.tags);
    this.heldPlaylistId = state.playlistId;
    this.section.set(state.view);
    if (state.playlistId == null) {
      this.activePlaylist.set(null);
      this.renaming.set(false);
    } else if (this.activePlaylist()?.id !== state.playlistId) {
      this.openPlaylist(state.playlistId);
    }
    if (!sameLibraryFilters(previousLibrary, this.libraryFilters())) {
      if (libraryFiltersActive(this.libraryFilters()) || libraryFiltersActive(previousLibrary)) {
        this.loadLibraryNow();
      }
    }
    if (!sameNameTagFilters(previousPlaylists, this.playlistFilters()) && nameTagFiltersActive(this.playlistFilters())) {
      this.loadPlaylistResults();
    }
    if (state.view === 'artists' && (this.artists().length === 0 || !sameNameTagFilters(previousArtists, this.artistFilters()))) {
      this.loadArtists();
    }
    if (state.view === 'tags' && this.tags().length === 0) {
      this.loadTags();
    }
    if (state.view === 'search') {
      if (this.tags().length === 0) {
        this.loadTags();
      }
      this.loadListenStats();
    }
    if (state.view === 'more') {
      this.loadDiscoverSetup();
    }
  }

  private dismissDialogs(): void {
    this.editing.set(null);
    this.editingTags.set(null);
    this.uploadDrafts.set(null);
    this.noting.set(false);
    this.addingTrack.set(null);
    this.playlistMenu.set(false);
    this.playlistSortOpen.set(false);
    this.artistPicker.set([]);
  }

  ensureTagCatalog(): void {
    if (!this.tagsLoaded() && !this.tagsLoading()) {
      this.loadTags();
      return;
    }
    if (this.tagTypes().length === 0 && !this.typesLoading()) {
      this.loadTagTypes();
    }
  }

  private finishTagSave(): void {
    this.savingTags.set(false);
    this.editingTags.set(null);
    this.actionError.set('');
    if (this.tagsLoaded()) {
      this.loadTags();
    }
  }
}

function readLibrarySort(): LibrarySort {
  const stored = readStoredSort(LIBRARY_SORT_STORAGE_KEY);
  return isLibrarySort(stored) ? stored : 'oldest';
}

function readPlaylistSort(): PlaylistSort {
  const stored = readStoredSort(PLAYLIST_SORT_STORAGE_KEY);
  return isPlaylistSort(stored) ? stored : 'manual';
}

function readStoredSort(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function rememberSort(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; the choice still applies now.
  }
}

const ARTIST_COLLATOR = new Intl.Collator('es', { sensitivity: 'base', numeric: true, ignorePunctuation: true });

const LEADING_SYMBOLS = /^[^\p{L}\p{N}]+/u;

/** Leading emoji/symbols are skipped for ordering; names with no letters or digits go last. */
export function sortArtists<T extends { name: string }>(artists: readonly T[]): T[] {
  const key = (name: string) => name.replace(LEADING_SYMBOLS, '');
  return [...artists].sort((a, b) => {
    const left = key(a.name);
    const right = key(b.name);
    if (!left !== !right) {
      return left ? -1 : 1;
    }
    return ARTIST_COLLATOR.compare(left, right) || ARTIST_COLLATOR.compare(a.name, b.name);
  });
}

const NAV_HIDDEN_KEY = 'audio-nav-hidden';

function readNavHidden(): boolean {
  try {
    return localStorage.getItem(NAV_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}
