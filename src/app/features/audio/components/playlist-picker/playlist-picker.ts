import { Component, input, output } from '@angular/core';
import { Playlist } from '../../models/playlist';
import { Track, trackSecondary, trackTitle } from '../../models/track';

@Component({
  selector: 'app-playlist-picker',
  templateUrl: './playlist-picker.html',
  styleUrl: './playlist-picker.scss',
})
export class PlaylistPicker {
  readonly track = input.required<Track>();
  readonly playlists = input<Playlist[]>([]);
  readonly memberIds = input<ReadonlySet<number>>(new Set());
  readonly loading = input(false);
  readonly busyId = input<number | null>(null);

  readonly toggled = output<Playlist>();
  readonly closed = output<void>();

  protected readonly titleOf = trackTitle;
  protected readonly secondaryOf = trackSecondary;

  isMember(id: number): boolean {
    return this.memberIds().has(id);
  }

  close(): void {
    this.closed.emit();
  }

  onBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.close();
    }
  }
}
