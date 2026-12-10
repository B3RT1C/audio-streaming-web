import { AfterViewInit, Component, computed, DestroyRef, ElementRef, HostListener, inject, output, signal, ViewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { trackAlbum, trackSecondary, trackShownAlbum, trackSubtitle, trackTitle } from '../../models/track';
import { PlayerService } from '../../services/player.service';
import { LikesService } from '../../services/likes.service';
import { PlaybackResolver } from '../../services/playback-resolver';
import { coverArt } from '../../utils/cover-art';
import { formatClock } from '../../utils/format-time';
import { QueueSource, queueSourceLabel, queueSourceShort } from '../../utils/queue-source';
import { songDragChoice } from '../../utils/song-drag';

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
  readonly queueHidden = signal(readQueueHidden());
  readonly likes = inject(LikesService);
  readonly liked = computed(() => this.likes.isLiked(this.player.current()?.id));
  readonly likeError = signal('');
  readonly expanded = this.player.fullView;
  /** «Reproduciendo desde …» tapped: the page opens that view (and closes the full player). */
  readonly openSource = output<QueueSource>();
  /** Artist name tapped: the page lists that artist's songs. */
  readonly openArtist = output<string>();
  /** Lists button: the page edits which playlists hold the current song. */
  readonly openLists = output<void>();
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
    if (!track || this.missingCovers().has(track.id)) {
      return null;
    }
    return `${this.resolver.resolveCoverUrl(track.id)}?size=512`;
  });

  /** Small JPEG for the mini player; the full view uses the original picture. */
  readonly thumbUrl = computed(() => {
    const track = this.player.current();
    if (!track || this.missingCovers().has(track.id)) {
      return null;
    }
    return `${this.resolver.resolveCoverUrl(track.id)}?size=128`;
  });

  coverFailed(): void {
    const track = this.player.current();
    if (!track) {
      return;
    }
    this.missingCovers.update((ids) => new Set(ids).add(track.id));
  }

  @ViewChild('audio') audioRef!: ElementRef<HTMLAudioElement>;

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
    this.player.bind(this.audioRef.nativeElement);
  }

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
    this.expanded.set(false);
  }

  toggleQueue(): void {
    const hidden = !this.queueHidden();
    this.queueHidden.set(hidden);
    try {
      localStorage.setItem(QUEUE_HIDDEN_KEY, hidden ? '1' : '0');
    } catch {
      // The preference stays for this visit when storage is blocked.
    }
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
    if (!this.volumeOpen()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('.full-volume, .full-volume-bar')) {
      return;
    }
    this.volumeOpen.set(false);
  }

  goToSource(source: QueueSource): void {
    this.close();
    this.openSource.emit(source);
  }

  showLists(): void {
    if (!this.player.current()) {
      return;
    }
    this.openLists.emit();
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
    this.detachSongDrag();
    if (this.dragTimer != null) {
      clearTimeout(this.dragTimer);
    }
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
    } else if (event.key === 'Escape' && this.expanded()) {
      this.close();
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
    if (target?.closest?.('.queue-scroll, input[type="range"], .song-drag')) {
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
  private songDrag: { id: number; x: number; y: number; axis: 'undecided' | 'x' | 'y' } | null = null;
  private songDragHorizontal = false;
  private dragSurface: HTMLElement | null = null;
  private dragTimer: ReturnType<typeof setTimeout> | null = null;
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
    if (event.button !== 0 || !this.player.current() || this.dragTimer != null) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, label')) {
      return;
    }
    event.preventDefault();
    this.detachSongDrag();
    this.dragSurface = event.currentTarget as HTMLElement | null;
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
    this.dragX.set(dx);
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
    this.songDrag = null;
    this.songDragging.set(false);
    if (!horizontal) {
      this.dragX.set(0);
      return;
    }
    const choice = songDragChoice(dx, dy);
    if (choice == null) {
      this.dragX.set(0);
      return;
    }
    this.dragX.set(choice === 'next' ? -360 : 360);
    this.dragTimer = setTimeout(() => {
      this.dragTimer = null;
      this.songDragging.set(true);
      this.dragX.set(0);
      if (choice === 'next') {
        this.player.next();
      } else {
        this.player.previous();
      }
      queueMicrotask(() => this.songDragging.set(false));
    }, 160);
  }

  onSongDragCancel(event: PointerEvent): void {
    if (!this.songDrag || event.pointerId !== this.songDrag.id) {
      return;
    }
    this.songDrag = null;
    this.songDragging.set(false);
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

  togglePlay(event: Event): void {
    event.stopPropagation();
    this.player.toggle();
  }
}

const QUEUE_HIDDEN_KEY = 'audio-queue-hidden';

function readQueueHidden(): boolean {
  try {
    return localStorage.getItem(QUEUE_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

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
