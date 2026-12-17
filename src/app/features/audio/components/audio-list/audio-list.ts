import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  Track,
  TrackRow,
  trackAlbum,
  trackSecondary,
  trackSubtitle,
  trackTitle,
} from '../../models/track';
import { PlaybackResolver } from '../../services/playback-resolver';
import { LikesService } from '../../services/likes.service';
import { PlayerService } from '../../services/player.service';
import { coverArt } from '../../utils/cover-art';
import { formatClock } from '../../utils/format-time';
import { layoutRows, visibleRange } from '../../utils/virtual-window';
import { artistChoices } from '../../utils/artist-credit';

/** Above this size only the rows near the viewport are rendered. */
export const VIRTUAL_THRESHOLD = 100;
const ROW_BASE = 76;
const ROW_ALT = 18;

export function trackRowHeight(entry: TrackRow): number {
  let height = ROW_BASE;
  if (entry.track?.secondaryTitle?.trim()) {
    height += ROW_ALT;
  }
  return height;
}

interface VisibleRow {
  entry: TrackRow;
  index: number;
  top: number;
  height: number;
}

@Component({
  selector: 'app-audio-list',
  templateUrl: './audio-list.html',
  styleUrl: './audio-list.scss',
})
export class AudioList {
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly entries = input<TrackRow[]>([]);
  readonly selectedId = input(-1);
  readonly loading = input(false);
  readonly errorMessage = input('');
  readonly emptyMessage = input('No hay canciones.');
  readonly mode = input<'library' | 'playlist'>('library');
  /** Playlist reorder handles, shown only while the list is being edited. */
  readonly reordering = input(false);
  /** Artist names already in the library, so a band with a comma stays one name. */
  readonly knownArtists = input<readonly string[]>([]);

  readonly selected = output<Track>();
  /** The song credit, when it names more than one artist. */
  readonly artist = output<string>();
  readonly edit = output<Track>();
  readonly add = output<Track>();
  readonly remove = output<number>();
  readonly delete = output<Track>();
  readonly archive = output<Track>();
  readonly move = output<{ audioId: number; direction: -1 | 1 }>();
  readonly reordered = output<number[]>();

  readonly menuId = signal<number | null>(null);
  private readonly player = inject(PlayerService);
  private readonly resolver = inject(PlaybackResolver);
  readonly likes = inject(LikesService);
  /** Ids whose list thumbnail failed (no embedded cover). */
  private readonly missingCovers = signal<ReadonlySet<number>>(new Set());
  /** Short confirmation after a queue action. */
  readonly queueNotice = signal('');
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  readonly dragOver = signal(-1);
  private readonly range = signal({ start: 0, end: 24 });

  protected readonly titleOf = trackTitle;
  protected readonly secondaryOf = trackSecondary;
  protected readonly subtitleOf = trackSubtitle;

  artistCount(track: Track | null | undefined): number {
    return artistChoices(track?.artist ?? '', this.knownArtists()).length;
  }

  pressArtist(track: Track | null | undefined, event: Event): void {
    const credit = track?.artist?.trim() ?? '';
    if (artistChoices(credit, this.knownArtists()).length < 2) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.artist.emit(credit);
  }
  protected readonly clock = formatClock;
  protected readonly cover = coverArt;

  private dragFrom = -1;

  readonly virtual = computed(() => this.entries().length > VIRTUAL_THRESHOLD);

  readonly layout = computed(() => layoutRows(this.entries().map((entry) => trackRowHeight(entry))));

  readonly rows = computed<VisibleRow[]>(() => {
    const entries = this.entries();
    const spans = this.layout().spans;
    const range = this.virtual() ? this.range() : { start: 0, end: entries.length };
    const start = Math.max(0, Math.min(range.start, entries.length));
    const end = Math.max(start, Math.min(range.end, entries.length));
    const rows: VisibleRow[] = [];
    for (let index = start; index < end; index += 1) {
      const entry = entries[index];
      const span = spans[index];
      if (!entry || !span) {
        continue;
      }
      rows.push({ entry, index, top: span.top, height: span.height });
    }
    return rows;
  });

  constructor() {
    effect(() => {
      this.entries();
      queueMicrotask(() => this.measure());
    });
    afterNextRender(() => this.measure());
  }

  @HostListener('window:scroll')
  @HostListener('window:resize')
  measure(): void {
    if (!this.virtual()) {
      return;
    }
    const rect = this.host.nativeElement.getBoundingClientRect();
    const listTop = rect.top + window.scrollY;
    const viewTop = window.scrollY - listTop - 280;
    const viewBottom = window.scrollY + (window.innerHeight || 800) - listTop + 420;
    const next = visibleRange(this.layout().spans, viewTop, viewBottom, 6);
    const current = this.range();
    if (current.start !== next.start || current.end !== next.end) {
      this.range.set(next);
    }
  }

  openEntry(): TrackRow | null {
    const id = this.menuId();
    if (id == null) {
      return null;
    }
    return this.entries().find((entry) => entry.audioId === id) ?? null;
  }

  coverSeed(entry: TrackRow): string {
    const track = entry.track;
    return trackAlbum(track) || track?.artist?.trim() || (track ? trackTitle(track) : 'Música');
  }

  thumbUrl(entry: TrackRow): string | null {
    if (!entry.track || this.missingCovers().has(entry.audioId)) {
      return null;
    }
    return `${this.resolver.resolveCoverUrl(entry.audioId)}?size=96`;
  }

  thumbFailed(audioId: number): void {
    this.missingCovers.update((ids) => new Set(ids).add(audioId));
  }

  requestPlayNext(track: Track): void {
    this.closeMenu();
    this.player.playNext(track);
    this.notify('Sonará a continuación');
  }

  requestQueue(track: Track): void {
    this.closeMenu();
    this.player.addToQueue(track);
    this.notify('Añadida a la cola');
  }

  async requestLike(track: Track): Promise<void> {
    this.closeMenu();
    try {
      const liked = await this.likes.toggle(track.id);
      this.notify(liked ? 'Añadida a Me gusta' : 'Quitada de Me gusta');
    } catch {
      this.notify('No se pudo guardar en Me gusta');
    }
  }

  private notify(message: string): void {
    this.queueNotice.set(message);
    if (this.noticeTimer != null) {
      clearTimeout(this.noticeTimer);
    }
    this.noticeTimer = setTimeout(() => {
      this.queueNotice.set('');
      this.noticeTimer = null;
    }, 2200);
  }

  toggleMenu(audioId: number, event: Event): void {
    event.stopPropagation();
    void this.likes.ensureLoaded();
    this.menuId.update((current) => (current === audioId ? null : audioId));
  }

  closeMenu(): void {
    this.menuId.set(null);
  }

  readonly pendingDelete = signal<{ kind: 'library' | 'playlist'; audioId: number; title: string; track: Track | null } | null>(null);

  requestDelete(track: Track): void {
    this.closeMenu();
    this.pendingDelete.set({
      kind: 'library',
      audioId: track.id,
      title: trackTitle(track),
      track,
    });
  }

  requestRemove(audioId: number): void {
    this.closeMenu();
    const track = this.entries().find((entry) => entry.audioId === audioId)?.track ?? null;
    this.pendingDelete.set({
      kind: 'playlist',
      audioId,
      title: track ? trackTitle(track) : 'esta canción',
      track,
    });
  }

  cancelDelete(): void {
    this.pendingDelete.set(null);
  }

  confirmDelete(): void {
    const pending = this.pendingDelete();
    this.pendingDelete.set(null);
    if (!pending) {
      return;
    }
    if (pending.kind === 'library' && pending.track) {
      this.delete.emit(pending.track);
      return;
    }
    this.remove.emit(pending.audioId);
  }

  requestEdit(track: Track): void {
    this.closeMenu();
    this.edit.emit(track);
  }

  requestArchive(track: Track): void {
    this.closeMenu();
    this.archive.emit(track);
  }

  requestAdd(track: Track): void {
    this.closeMenu();
    this.add.emit(track);
  }

  onGripKey(index: number, event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
      return;
    }
    event.preventDefault();
    const entry = this.entries()[index];
    if (!entry) {
      return;
    }
    this.move.emit({ audioId: entry.audioId, direction: event.key === 'ArrowUp' ? -1 : 1 });
  }

  onGripDown(index: number, event: PointerEvent): void {
    if (this.mode() !== 'playlist') {
      return;
    }
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.dragFrom = index;
    this.dragOver.set(index);
  }

  onGripMove(event: PointerEvent): void {
    if (this.dragFrom < 0) {
      return;
    }
    if (event.clientY < 96) {
      window.scrollBy(0, -28);
    } else if (event.clientY > window.innerHeight - 140) {
      window.scrollBy(0, 28);
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-index]');
    if (!target) {
      return;
    }
    const index = Number(target.getAttribute('data-index'));
    if (Number.isInteger(index)) {
      this.dragOver.set(index);
    }
  }

  onGripUp(): void {
    const from = this.dragFrom;
    const to = this.dragOver();
    this.dragFrom = -1;
    this.dragOver.set(-1);
    if (from < 0 || to < 0 || from === to) {
      return;
    }
    const ids = this.entries().map((entry) => entry.audioId);
    const [moved] = ids.splice(from, 1);
    if (moved == null) {
      return;
    }
    ids.splice(to, 0, moved);
    this.reordered.emit(ids);
  }
}
