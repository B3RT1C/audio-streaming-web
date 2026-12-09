import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistService } from './playlist-service';

/** The playlist that holds liked songs, like Spotify's "Me gusta". Created on the first like. */
export const LIKES_PLAYLIST_NAME = 'Me gusta';

/**
 * Heart button support: keeps the ids in the "Me gusta" playlist and adds or
 * removes the current song there. Loads lazily, once, the first time it is needed.
 */
@Injectable({
  providedIn: 'root',
})
export class LikesService {
  private readonly playlists = inject(PlaylistService);
  private playlistId: number | null = null;
  private loading: Promise<void> | null = null;

  readonly likedIds = signal<ReadonlySet<number>>(new Set());
  readonly ready = signal(false);
  /** Bumps after every change so pages can refresh playlist counts. */
  readonly version = signal(0);
  readonly busy = signal(false);

  isLiked(audioId: number | null | undefined): boolean {
    return audioId != null && this.likedIds().has(audioId);
  }

  ensureLoaded(): Promise<void> {
    if (!this.loading) {
      this.loading = this.load().catch(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  async toggle(audioId: number): Promise<boolean> {
    if (this.busy()) {
      return this.isLiked(audioId);
    }
    this.busy.set(true);
    try {
      await this.ensureLoaded();
      if (this.isLiked(audioId) && this.playlistId != null) {
        await firstValueFrom(this.playlists.removeItem(this.playlistId, audioId));
        this.likedIds.update((ids) => {
          const next = new Set(ids);
          next.delete(audioId);
          return next;
        });
      } else {
        const id = await this.ensurePlaylist();
        await firstValueFrom(this.playlists.addItem(id, audioId));
        this.likedIds.update((ids) => new Set(ids).add(audioId));
      }
      this.version.update((v) => v + 1);
      return this.isLiked(audioId);
    } finally {
      this.busy.set(false);
    }
  }

  /** Keep the heart in step when membership changes outside the heart button. */
  note(audioId: number, liked: boolean): void {
    this.likedIds.update((ids) => {
      const next = new Set(ids);
      if (liked) {
        next.add(audioId);
      } else {
        next.delete(audioId);
      }
      return next;
    });
  }

  private async load(): Promise<void> {
    const all = await firstValueFrom(this.playlists.list());
    const match = all.find((playlist) => playlist.name === LIKES_PLAYLIST_NAME);
    if (!match) {
      this.ready.set(true);
      return;
    }
    this.playlistId = match.id;
    const full = await firstValueFrom(this.playlists.get(match.id));
    this.likedIds.set(new Set((full?.items ?? []).map((item) => item.audioId)));
    this.ready.set(true);
  }

  private async ensurePlaylist(): Promise<number> {
    if (this.playlistId != null) {
      return this.playlistId;
    }
    const created = await firstValueFrom(this.playlists.create(LIKES_PLAYLIST_NAME));
    if (!created) {
      throw new Error('Could not create the likes playlist');
    }
    this.playlistId = created.id;
    return created.id;
  }
}
