import { AfterViewInit, Component, computed, DestroyRef, effect, ElementRef, HostListener, inject, input, output, signal, ViewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Track, trackAlbum, trackSecondary, trackShownAlbum, trackSubtitle, trackTitle } from '../../models/track';
import { PlayerService } from '../../services/player.service';
import { LikesService } from '../../services/likes.service';
import { PlaybackResolver } from '../../services/playback-resolver';
import { coverArt } from '../../utils/cover-art';
import { formatClock } from '../../utils/format-time';
import { playlistCountBadge } from '../../utils/playlist-membership';
import { RESTART_AFTER_SECONDS } from '../../utils/playback-queue';
import { QueueSource, queueSourceLabel, queueSourceShort } from '../../utils/queue-source';
import { songDragChoice, songDragOffset, songDragThreshold, songDragTransform } from '../../utils/song-drag';

interface StageSlide {
  /** Queue index. Stays with the song when the cursor moves, so the cover does not swap elements. */
  key: number;
  id: number;
  place: -1 | 0 | 1;
  initials: string;
  background: string;
  cover: string | null;
}

interface StageBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

@Component({
  selector: 'app-player-bar',
  imports: [NgTemplateOutlet],
  templateUrl: './player-bar.html',
  styleUrl: './player-bar.scss',
  host: {
    '[class.queue-hidden]': 'queueHidden()',
  },
})
export class PlayerBar implements AfterViewInit {
  readonly player = inject(PlayerService);
  readonly queueHidden = signal(true);
  readonly likes = inject(LikesService);
  readonly liked = computed(() => this.likes.isLiked(this.player.current()?.id));
  readonly likeError = signal('');
  readonly expanded = this.player.fullView;
  /** Compact card over this page. The Android app also uses it to fill the system picture-in-picture window. */
  readonly floatOpen = signal(false);
  readonly pipFill = signal(false);
  private readonly pipDoc = signal<Document | null>(null);
  /** «Reproduciendo desde …» tapped: the page opens that view (and closes the full player). */
  readonly openSource = output<QueueSource>();
  /** Artist name tapped: the page lists that artist's songs. */
  readonly openArtist = output<string>();
  /** Lists button: the page edits which playlists hold the current song. */
  readonly openLists = output<void>();
  /** How many playlists already hold the current song (player lists badge). */
  readonly playlistCount = input(0);
  readonly editTrack = output<Track>();
  readonly archiveTrack = output<Track>();
  readonly deleteTrack = output<Track>();
  readonly trackMenuOpen = signal(false);
  readonly trackMenuNotice = signal('');
  private trackMenuNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  readonly pendingDelete = signal<Track | null>(null);
  readonly listsBadge = computed(() => playlistCountBadge(this.playlistCount()));
  readonly listsLabel = computed(() => {
    const count = this.playlistCount();
    if (count <= 0) {
      return 'Listas de la canción';
    }
    return count === 1 ? 'Listas de la canción, en 1 lista' : `Listas de la canción, en ${count} listas`;
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly sourceLabel = queueSourceLabel;
  readonly sourceShort = queueSourceShort;
  readonly volumePercent = computed(() => Math.round(this.player.volume() * 100));
  /** The full-player slider stays hidden until the volume button is pressed. */
  readonly volumeOpen = signal(false);
  readonly volumeButtonLabel = computed(() => {
    if (!this.volumeOpen()) {
      return 'Volumen';
    }
    return this.player.muted() ? 'Activar sonido' : 'Silenciar';
  });
  private readonly resolver = inject(PlaybackResolver);
  /** Track ids whose cover failed to load (no embedded picture). */
  private readonly missingCovers = signal<ReadonlySet<number>>(new Set());

  readonly coverUrl = computed(() => {
    const track = this.player.current();
    return track ? this.coverSrc(track.id, 512) : null;
  });

  /** Small JPEG for the mini player; the full view uses the original picture. */
  readonly thumbUrl = computed(() => {
    const track = this.player.current();
    return track ? this.coverSrc(track.id, 128) : null;
  });

  coverFailed(id = this.player.current()?.id): void {
    if (id == null) {
      return;
    }
    this.missingCovers.update((ids) => new Set(ids).add(id));
  }

  private coverSrc(id: number, size: number): string | null {
    if (this.missingCovers().has(id)) {
      return null;
    }
    return `${this.resolver.resolveCoverUrl(id)}?size=${size}`;
  }

  @ViewChild('audio') audioRef!: ElementRef<HTMLAudioElement>;
  @ViewChild('bench') benchRef?: ElementRef<HTMLAudioElement>;

  protected readonly titleOf = trackTitle;
  protected readonly secondaryOf = trackSecondary;
  protected readonly subtitleOf = trackSubtitle;
  protected readonly albumOf = trackShownAlbum;
  private readonly queueRow = 58;
  readonly queueStart = signal(0);
  protected readonly cover = coverArt;
  protected readonly clock = (value: number) => formatClock(value, '0:00');

  readonly progress = computed(() => {
    const duration = this.player.duration();
    if (!duration) {
      return 0;
    }
    return Math.min(100, (this.player.currentTime() / duration) * 100);
  });

  readonly visibleQueue = computed(() => {
    const items = this.player.playOrder();
    if (items.length <= 60) {
      return items;
    }
    const start = Math.min(this.queueStart(), Math.max(0, items.length - 24));
    return items.slice(start, start + 28);
  });

  readonly queuePad = computed(() => {
    const total = this.player.playOrder().length;
    if (total <= 60) {
      return { top: 0, bottom: 0 };
    }
    const start = Math.min(this.queueStart(), Math.max(0, total - 24));
    const shown = Math.min(28, total - start);
    return {
      top: start * this.queueRow,
      bottom: Math.max(0, (total - start - shown) * this.queueRow),
    };
  });

  readonly art = computed(() => {
    const track = this.player.current();
    return coverArt(trackAlbum(track) || track?.artist?.trim() || (track ? trackTitle(track) : 'Música'));
  });

  ngAfterViewInit(): void {
    this.player.bind(this.audioRef.nativeElement, this.benchRef?.nativeElement ?? null);
    const host = window as Window & { __musicaPip?: (active: boolean) => void };
    host.__musicaPip = (active) => {
      this.pipFill.set(active);
      this.floatOpen.set(active);
    };
  }

  private readonly syncPip = effect(() => {
    const title = this.player.current() ? this.titleOf(this.player.current()!) : 'Nada en reproducción';
    const time = `${this.clock(this.player.currentTime())} / ${this.clock(this.player.duration())}`;
    const mode = this.player.buffering() ? 'wait' : this.player.playing() ? 'pause' : 'play';
    const doc = this.pipDoc();
    if (!doc) {
      return;
    }
    const titleNode = doc.getElementById('pip-title');
    const timeNode = doc.getElementById('pip-time');
    const play = doc.getElementById('pip-play');
    if (titleNode) {
      titleNode.textContent = title;
    }
    if (timeNode) {
      timeNode.textContent = time;
    }
    if (play && play.dataset['mode'] !== mode) {
      play.dataset['mode'] = mode;
      play.innerHTML = mode === 'wait' ? PIP_SPIN : mode === 'pause' ? PIP_PAUSE : PIP_PLAY;
      play.setAttribute('aria-label', mode === 'wait' ? 'Cargando' : mode === 'pause' ? 'Pausar' : 'Reproducir');
    }
  });

  onSeek(event: Event): void {
    this.player.seek(Number((event.target as HTMLInputElement).value));
  }

  open(): void {
    if (this.player.current()) {
      const order = this.player.playOrder();
      const at = order.findIndex((item) => item.current);
      this.queueStart.set(Math.max(0, (at < 0 ? 0 : at) - 2));
    }
    this.expanded.set(true);
    if (this.player.current()) {
      // The list is virtual: scroll it to the current song, or a long shuffled queue looks empty.
      setTimeout(() => this.scrollQueueToStart());
      void this.likes.ensureLoaded();
    }
  }

  /** Empty space on the desktop bar opens the full player. Buttons and sliders keep their own action. */
  onDeskClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, label, [role="button"]')) {
      return;
    }
    this.open();
  }

  scrollQueueToStart(): void {
    const list = this.host.nativeElement.querySelector('.queue-scroll') as HTMLElement | null;
    if (list) {
      list.scrollTop = this.queueStart() * this.queueRow;
    }
  }

  onQueueScroll(event: Event): void {
    const top = (event.target as HTMLElement).scrollTop;
    this.queueStart.set(Math.max(0, Math.floor(top / this.queueRow) - 4));
  }

  close(): void {
    this.volumeOpen.set(false);
    this.queueHidden.set(true);
    this.closeTrackMenu();
    this.expanded.set(false);
  }

  toggleQueue(event: Event): void {
    event.stopPropagation();
    this.queueHidden.update((hidden) => !hidden);
  }

  /** First press reveals the slider. While it is open, the same button mutes. */
  onVolumeButton(event: Event): void {
    event.stopPropagation();
    if (!this.volumeOpen()) {
      this.volumeOpen.set(true);
      return;
    }
    this.player.toggleMute();
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointer(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;
    if (this.volumeOpen() && !target?.closest('.full-volume, .full-volume-bar')) {
      this.volumeOpen.set(false);
    }
    if (!this.queueHidden() && !target?.closest('.queue-menu')) {
      this.queueHidden.set(true);
    }
    if (this.trackMenuOpen() && !target?.closest('.track-sheet, .track-menu-backdrop, button.more')) {
      this.closeTrackMenu();
    }
  }

  goToSource(source: QueueSource): void {
    this.close();
    this.openSource.emit(source);
  }

  showLists(): void {
    if (!this.player.current()) {
      return;
    }
    this.closeTrackMenu();
    this.openLists.emit();
  }

  toggleTrackMenu(event: Event): void {
    event.stopPropagation();
    if (!this.player.current()) {
      return;
    }
    void this.likes.ensureLoaded();
    this.trackMenuOpen.update((open) => !open);
  }

  closeTrackMenu(): void {
    this.trackMenuOpen.set(false);
  }

  requestPlayNext(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.closeTrackMenu();
    this.player.playNext(track);
    this.notifyTrackMenu('Sonará a continuación');
  }

  requestQueue(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.closeTrackMenu();
    this.player.addToQueue(track);
    this.notifyTrackMenu('Añadida a la cola');
  }

  async requestLikeFromMenu(): Promise<void> {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.closeTrackMenu();
    try {
      const liked = await this.likes.toggle(track.id);
      this.notifyTrackMenu(liked ? 'Añadida a Me gusta' : 'Quitada de Me gusta');
    } catch {
      this.notifyTrackMenu('No se pudo guardar en Me gusta');
    }
  }

  requestEdit(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.closeTrackMenu();
    this.editTrack.emit(track);
  }

  requestArchive(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.closeTrackMenu();
    this.archiveTrack.emit(track);
  }

  requestListsFromMenu(): void {
    this.showLists();
  }

  requestDelete(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.closeTrackMenu();
    this.pendingDelete.set(track);
  }

  cancelDelete(): void {
    this.pendingDelete.set(null);
  }

  confirmDelete(): void {
    const track = this.pendingDelete();
    this.pendingDelete.set(null);
    if (!track) {
      return;
    }
    this.deleteTrack.emit(track);
  }

  private notifyTrackMenu(message: string): void {
    this.trackMenuNotice.set(message);
    if (this.trackMenuNoticeTimer != null) {
      clearTimeout(this.trackMenuNoticeTimer);
    }
    this.trackMenuNoticeTimer = setTimeout(() => {
      this.trackMenuNotice.set('');
      this.trackMenuNoticeTimer = null;
    }, 2200);
  }

  goToArtist(name: string): void {
    const artist = name.trim();
    if (!artist) {
      return;
    }
    this.close();
    this.openArtist.emit(artist);
  }

  /** Re-read every 20 s so the remaining minutes stay roughly current while the sheet is open. */
  private readonly sleepTick = signal(Date.now());
  private readonly sleepClock = setInterval(() => this.sleepTick.set(Date.now()), 20_000);
  private readonly stopSleepClock = inject(DestroyRef).onDestroy(() => {
    clearInterval(this.sleepClock);
    if (this.trackMenuNoticeTimer != null) {
      clearTimeout(this.trackMenuNoticeTimer);
    }
    this.detachSongDrag();
    this.cancelSettle();
  });
  readonly sleepText = computed(() => this.player.sleepLabel(this.sleepTick()));
  readonly sleepBadge = computed(() => {
    const mode = this.player.sleepMode();
    if (mode === 'off') {
      return '';
    }
    if (mode === 'track') {
      return '♪';
    }
    const left = Math.max(1, Math.ceil((this.player.sleepEndsAt() - this.sleepTick()) / 60_000));
    return String(left);
  });

  async toggleLike(): Promise<void> {
    const id = this.player.current()?.id;
    if (id == null) {
      return;
    }
    this.likeError.set('');
    try {
      await this.likes.toggle(id);
    } catch {
      this.likeError.set('No se pudo guardar en Me gusta.');
    }
  }

  cycleSleep(): void {
    this.player.cycleSleep();
    this.sleepTick.set(Date.now());
  }

  /**
   * Desktop shortcuts, ignored while typing: Space plays or pauses,
   * Shift+→ / Shift+← skip, Escape closes the full player.
   */
  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) {
      return;
    }
    if (event.key === ' ' || event.code === 'Space') {
      if (!this.player.current() && this.player.queue().length === 0) {
        return;
      }
      event.preventDefault();
      this.player.toggle();
    } else if (event.shiftKey && event.key === 'ArrowRight') {
      event.preventDefault();
      this.player.next();
    } else if (event.shiftKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      this.player.previous();
    } else if (event.key === 'Escape') {
      if (this.pendingDelete()) {
        event.preventDefault();
        this.cancelDelete();
        return;
      }
      if (this.trackMenuOpen()) {
        event.preventDefault();
        this.closeTrackMenu();
        return;
      }
      if (this.expanded()) {
        this.close();
      }
    }
  }

  private swipeY: number | null = null;
  private swipeX: number | null = null;
  private swipeAt = 0;

  onSwipeStart(event: TouchEvent): void {
    this.swipeY = event.touches[0]?.clientY ?? null;
    this.swipeX = event.touches[0]?.clientX ?? null;
    this.swipeAt = Date.now();
  }

  /** Mini player: swipe up opens «Reproduciendo»; swipe left/right skips to the next/previous song. */
  onMiniSwipeEnd(event: TouchEvent): void {
    const startX = this.swipeX;
    const endX = event.changedTouches[0]?.clientX;
    const dy = this.swipeDelta(event);
    const dx = startX == null || endX == null ? 0 : endX - startX;
    if (dy == null) {
      return;
    }
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && this.player.current()) {
      event.preventDefault();
      if (dx < 0) {
        this.player.next();
      } else {
        this.player.previous();
      }
      return;
    }
    if (dy < -40) {
      event.preventDefault();
      this.open();
    }
  }

  /** Swipe down from the top of «Reproduciendo» (not inside the queue list) closes it. */
  onFullSwipeEnd(event: TouchEvent): void {
    if (this.songDragHorizontal) {
      this.songDragHorizontal = false;
      this.swipeY = null;
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('.queue-scroll, input[type="range"], .stage')) {
      this.swipeY = null;
      return;
    }
    const full = event.currentTarget as HTMLElement | null;
    if (full && full.scrollTop > 0) {
      this.swipeY = null;
      return;
    }
    const dy = this.swipeDelta(event);
    if (dy != null && dy > 90) {
      this.close();
    }
  }

  readonly dragX = signal(0);
  readonly songDragging = signal(false);
  readonly stageBox = signal<StageBox>({ top: 0, left: 0, width: 0, height: 0 });
  readonly stageSlides = computed((): StageSlide[] => {
    const current = this.player.current();
    if (!current) {
      return [];
    }
    const order = this.player.playOrder();
    const at = order.findIndex((item) => item.current);
    const repeatAll = this.player.repeat() === 'all';
    const restartInstead = this.player.currentTime() > RESTART_AFTER_SECONDS;
    const neighbor = (direction: -1 | 1): { track: Track; key: number } | null => {
      if (at < 0 || (direction < 0 && restartInstead)) {
        return null;
      }
      const target = at + direction;
      const item =
        target >= 0 && target < order.length
          ? order[target]
          : repeatAll && order.length > 0
            ? order[direction > 0 ? 0 : order.length - 1]
            : null;
      return item?.track && item.track.id !== current.id ? { track: item.track, key: item.index } : null;
    };
    const face = (track: Track, place: -1 | 0 | 1, key: number): StageSlide => {
      const painted = coverArt(trackAlbum(track) || track.artist?.trim() || trackTitle(track));
      return {
        key,
        id: track.id,
        place,
        initials: painted.initials,
        background: painted.background,
        cover: this.coverSrc(track.id, 512),
      };
    };
    const slides: StageSlide[] = [];
    const previous = neighbor(-1);
    if (previous) {
      slides.push(face(previous.track, -1, previous.key));
    }
    slides.push(face(current, 0, order[at]?.index ?? current.id));
    const next = neighbor(1);
    if (next) {
      slides.push(face(next.track, 1, next.key));
    }
    return slides;
  });
  private songDrag: { id: number; x: number; y: number; axis: 'undecided' | 'x' | 'y' } | null = null;
  private songDragHorizontal = false;
  private dragSurface: HTMLElement | null = null;
  private settling = false;
  private settleGeneration = 0;
  private settleAnimations: Animation[] = [];
  private readonly onWindowDragMove = (event: PointerEvent) => this.onSongDragMove(event);
  private readonly onWindowDragUp = (event: PointerEvent) => {
    this.onSongDragEnd(event);
    this.detachSongDrag();
  };
  private readonly onWindowDragCancel = (event: PointerEvent) => {
    this.onSongDragCancel(event);
    this.detachSongDrag();
  };

  onSongDragStart(event: PointerEvent): void {
    if (event.button !== 0 || !this.player.current() || this.settling) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, label')) {
      return;
    }
    event.preventDefault();
    this.detachSongDrag();
    const surface = event.currentTarget as HTMLElement | null;
    this.dragSurface = surface;
    if (surface) {
      this.measureStage(surface);
    }
    this.songDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: 'undecided' };
    window.addEventListener('pointermove', this.onWindowDragMove);
    window.addEventListener('pointerup', this.onWindowDragUp);
    window.addEventListener('pointercancel', this.onWindowDragCancel);
  }

  onSongDragMove(event: PointerEvent): void {
    const drag = this.songDrag;
    if (!drag || event.pointerId !== drag.id) {
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (drag.axis === 'undecided') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        return;
      }
      drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (drag.axis !== 'x') {
        this.detachSongDrag();
        this.songDrag = null;
        return;
      }
      this.songDragHorizontal = true;
      if (this.dragSurface) {
        this.measureStage(this.dragSurface);
      }
      this.songDragging.set(true);
      const surface = this.dragSurface;
      if (surface && typeof surface.setPointerCapture === 'function') {
        try {
          surface.setPointerCapture(event.pointerId);
        } catch {
          // Window listeners still follow the pointer.
        }
      }
    }
    if (drag.axis !== 'x') {
      return;
    }
    this.dragX.set(this.resistEdge(dx));
  }

  /** The next song sits one cover to the right, the previous one cover to the left. */
  slideTransform(place: -1 | 0 | 1): string {
    return songDragTransform(this.dragX(), place);
  }

  private measureStage(surface: HTMLElement): void {
    const rect = surface.getBoundingClientRect();
    this.stageBox.set({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
  }

  /** A missing neighbor only nudges, so the square does not fly off into empty space. */
  private resistEdge(dx: number): number {
    const slides = this.stageSlides();
    if (dx > 0 && !slides.some((slide) => slide.place === -1)) {
      return Math.min(dx * 0.22, 72);
    }
    if (dx < 0 && !slides.some((slide) => slide.place === 1)) {
      return Math.max(dx * 0.22, -72);
    }
    return dx;
  }

  private detachSongDrag(): void {
    window.removeEventListener('pointermove', this.onWindowDragMove);
    window.removeEventListener('pointerup', this.onWindowDragUp);
    window.removeEventListener('pointercancel', this.onWindowDragCancel);
    this.dragSurface = null;
  }

  onSongDragEnd(event: PointerEvent): void {
    const drag = this.songDrag;
    if (!drag || event.pointerId !== drag.id) {
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const horizontal = drag.axis === 'x';
    const stage = this.dragSurface;
    this.songDrag = null;
    if (!horizontal) {
      this.songDragging.set(false);
      this.dragX.set(0);
      return;
    }
    const width = this.stageBox().width;
    const choice = songDragChoice(dx, dy, songDragThreshold(width));
    const place: -1 | 0 | 1 = choice === 'next' ? 1 : choice === 'previous' ? -1 : 0;
    const canSlide = place !== 0 && this.stageSlides().some((slide) => slide.place === place);
    if (!canSlide || choice == null) {
      if (choice === 'previous' && this.player.currentTime() > RESTART_AFTER_SECONDS) {
        this.player.previous();
      }
      this.settleDrag(stage, 0);
      return;
    }
    const span = Math.abs(songDragOffset(0, 1, width));
    if (Math.abs(this.dragX()) >= span - 8) {
      this.finishSongDrag(choice);
      return;
    }
    this.settleDrag(stage, choice === 'next' ? -span : span, () => this.finishSongDrag(choice));
  }

  /**
   * Glide from the finger to `target`. The CSS transition cannot do it: dropping `.dragging`
   * and changing the transform in one frame skips the interpolation and the cover teleports.
   * The Web Animation keeps the painted position, then the song change reuses the same element.
   */
  private settleDrag(stage: HTMLElement | null, target: number, done?: () => void): void {
    this.cancelSettle();
    const generation = this.settleGeneration;
    const slides = this.stageSlides();
    const arts = stage ? [...stage.querySelectorAll<HTMLElement>(':scope > .stage-art')] : [];
    const animations: Animation[] = [];
    if (arts.length === slides.length && typeof arts[0]?.animate === 'function') {
      slides.forEach((slide, index) => {
        const art = arts[index];
        const from = getComputedStyle(art).transform;
        const to = songDragTransform(target, slide.place);
        animations.push(
          art.animate([{ transform: from === 'none' ? 'translate3d(0px, 0px, 0px)' : from }, { transform: to }], {
            duration: 280,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          }),
        );
      });
    }
    this.settleAnimations = animations;
    this.settling = true;
    const commit = () => {
      if (generation !== this.settleGeneration) {
        return;
      }
      if (done) {
        done();
      } else {
        this.dragX.set(target);
      }
      requestAnimationFrame(() => {
        if (generation !== this.settleGeneration) {
          return;
        }
        for (const animation of animations) {
          animation.cancel();
        }
        if (this.settleAnimations === animations) {
          this.settleAnimations = [];
        }
        this.settling = false;
        if (this.songDrag == null) {
          this.songDragging.set(false);
        }
      });
    };
    if (animations.length === 0) {
      commit();
      return;
    }
    void Promise.all(animations.map((animation) => animation.finished.then(() => undefined, () => undefined))).then(commit);
  }

  private cancelSettle(): void {
    this.settleGeneration += 1;
    for (const animation of this.settleAnimations) {
      animation.cancel();
    }
    this.settleAnimations = [];
    this.settling = false;
  }

  private finishSongDrag(choice: 'next' | 'previous'): void {
    // Freeze the CSS transition so the song swap lands on the cover already in the slot.
    this.songDragging.set(true);
    this.dragX.set(0);
    if (choice === 'next') {
      this.player.next();
    } else {
      this.player.previous();
    }
    if (!this.settling) {
      requestAnimationFrame(() => {
        if (this.songDrag == null && !this.settling) {
          this.songDragging.set(false);
        }
      });
    }
  }

  onSongDragCancel(event: PointerEvent): void {
    if (!this.songDrag || event.pointerId !== this.songDrag.id) {
      return;
    }
    this.songDrag = null;
    this.songDragging.set(false);
    this.cancelSettle();
    this.dragX.set(0);
  }

  private swipeDelta(event: TouchEvent): number | null {
    const start = this.swipeY;
    this.swipeY = null;
    const end = event.changedTouches[0]?.clientY;
    if (start == null || end == null || Date.now() - this.swipeAt > 800) {
      return null;
    }
    return end - start;
  }

  onVolume(event: Event): void {
    this.player.setVolume(Number((event.target as HTMLInputElement).value));
  }

  playLabel(): string {
    if (this.player.buffering()) {
      return 'Cargando';
    }
    return this.player.playing() ? 'Pausar' : 'Reproducir';
  }

  pipWindowOpen(): boolean {
    const doc = this.pipDoc();
    return doc != null && !doc.defaultView?.closed;
  }

  togglePip(): void {
    if (this.pipWindowOpen()) {
      this.pipDoc()?.defaultView?.close();
      this.pipDoc.set(null);
      return;
    }
    if (this.floatOpen()) {
      this.closePip();
      return;
    }
    const android = androidPlayback();
    if (android && android.enterPip()) {
      return;
    }
    const pip = documentPictureInPicture();
    if (!pip) {
      this.pipFill.set(false);
      this.expanded.set(false);
      this.floatOpen.set(true);
      return;
    }
    void pip.requestWindow({ width: 340, height: 168 }).then((win) => {
      this.expanded.set(false);
      this.mountPip(win);
    }).catch(() => {
      this.pipFill.set(false);
      this.expanded.set(false);
      this.floatOpen.set(true);
    });
  }

  closePip(): void {
    this.floatOpen.set(false);
    this.pipFill.set(false);
  }

  private mountPip(win: Window): void {
    const doc = win.document;
    doc.documentElement.lang = 'es';
    doc.title = 'Música';
    doc.body.innerHTML = PIP_DOCUMENT;
    doc.querySelector('[data-act="previous"]')?.addEventListener('click', () => this.player.previous());
    doc.querySelector('[data-act="toggle"]')?.addEventListener('click', () => this.player.toggle());
    doc.querySelector('[data-act="next"]')?.addEventListener('click', () => this.player.next());
    win.addEventListener('pagehide', () => {
      if (this.pipDoc() === doc) {
        this.pipDoc.set(null);
      }
    });
    this.pipDoc.set(doc);
  }

  togglePlay(event: Event): void {
    event.stopPropagation();
    this.player.toggle();
  }

  skip(event: Event, direction: -1 | 1): void {
    event.stopPropagation();
    if (direction < 0) {
      this.player.previous();
      return;
    }
    this.player.next();
  }
}

interface AndroidPlayback {
  enterPip: () => boolean;
}

interface PictureInPictureApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

function androidPlayback(): AndroidPlayback | null {
  const bridge = (window as Window & { MusicaAndroid?: { enterPip?: () => boolean } }).MusicaAndroid;
  if (!bridge || typeof bridge.enterPip !== 'function') {
    return null;
  }
  return bridge as AndroidPlayback;
}

function documentPictureInPicture(): PictureInPictureApi | null {
  const pip = (window as Window & { documentPictureInPicture?: PictureInPictureApi }).documentPictureInPicture;
  return pip && typeof pip.requestWindow === 'function' ? pip : null;
}

const PIP_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6l11-6.8z"/></svg>';
const PIP_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.2v14H7zM13.8 5H17v14h-3.2z"/></svg>';
const PIP_SPIN = '<svg class="spin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';

const PIP_DOCUMENT = `<style>
  html, body { margin: 0; height: 100%; background: #121214; color: #fff; font: 15px/1.3 system-ui, sans-serif; }
  body { display: flex; flex-direction: column; justify-content: center; gap: 0.35rem; padding: 0.7rem 0.9rem; box-sizing: border-box; }
  #pip-title { margin: 0; font-weight: 680; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #pip-time { margin: 0; color: #b9b9c1; font-variant-numeric: tabular-nums; }
  .row { display: flex; align-items: center; justify-content: center; gap: 0.4rem; }
  button { width: 44px; height: 44px; border: 0; border-radius: 999px; background: transparent; color: #fff; display: grid; place-items: center; }
  #pip-play { background: #fff; color: #111; }
  svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  #pip-play svg { fill: currentColor; stroke: none; }
  #pip-play svg.spin { fill: none; stroke: currentColor; }
  .spin { fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-dasharray: 28 40; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
<p id="pip-title">Música</p>
<p id="pip-time">0:00 / 0:00</p>
<div class="row">
  <button type="button" data-act="previous" aria-label="Anterior"><svg viewBox="0 0 24 24"><path d="M6 6v12"/><path d="m17 6-8 6 8 6z"/></svg></button>
  <button type="button" id="pip-play" data-act="toggle" aria-label="Reproducir">${PIP_PLAY}</button>
  <button type="button" data-act="next" aria-label="Siguiente"><svg viewBox="0 0 24 24"><path d="M18 6v12"/><path d="m7 6 8 6-8 6z"/></svg></button>
</div>`;

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') {
    return false;
  }
  if (element.isContentEditable) {
    return true;
  }
  // Buttons and links react to Space themselves.
  return element.closest('input, textarea, select, button, a, [role="button"], [role="menuitem"]') != null;
}
