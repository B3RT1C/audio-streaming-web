import { inject, Injectable, signal } from '@angular/core';
import { Track } from '../models/track';
import { isDesktopApp, removeSongFiles, savedSongIds, saveSongFile } from './desktop-files';
import { PlaybackResolver } from './playback-resolver';

/** Must match OFFLINE_CACHE in public/sw.js. */
export const OFFLINE_CACHE = 'audio-offline-v1';

export interface OfflineProgress {
  done: number;
  total: number;
  failed: number;
}

/**
 * Keeps whole audio files in Cache Storage so sw.js can play them without a connection.
 * Browsers only allow service workers and Cache Storage on HTTPS or localhost; over plain
 * http:// on the LAN this stays off and the UI says why.
 */
@Injectable({
  providedIn: 'root',
})
export class OfflineService {
  private readonly resolver = inject(PlaybackResolver);

  readonly supported = offlineSupported();
  readonly savedIds = signal<Set<number>>(new Set());
  readonly progress = signal<OfflineProgress | null>(null);
  readonly usage = signal<{ used: number; quota: number } | null>(null);

  constructor() {
    void this.refresh();
  }

  isSaved(id: number): boolean {
    return this.savedIds().has(id);
  }

  async refresh(): Promise<void> {
    if (isDesktopApp()) {
      this.savedIds.set(new Set(await savedSongIds()));
      return;
    }
    if (!this.supported) {
      return;
    }
    try {
      const cache = await caches.open(OFFLINE_CACHE);
      const keys = await cache.keys();
      const ids = keys.map((request) => idFromUrl(request.url)).filter((id): id is number => id != null);
      this.savedIds.set(new Set(ids));
      const estimate = await navigator.storage?.estimate?.();
      if (estimate) {
        this.usage.set({ used: estimate.usage ?? 0, quota: estimate.quota ?? 0 });
      }
    } catch {
      /* storage blocked: leave it as it was */
    }
  }

  async save(tracks: Track[]): Promise<OfflineProgress> {
    if (isDesktopApp()) {
      return this.saveFiles(tracks);
    }
    const result: OfflineProgress = { done: 0, total: tracks.length, failed: 0 };
    if (!this.supported || this.progress()) {
      return result;
    }
    this.progress.set({ ...result });
    try {
      await navigator.storage?.persist?.();
      const cache = await caches.open(OFFLINE_CACHE);
      for (const track of tracks) {
        const url = this.urlFor(track.id);
        try {
          if (!(await cache.match(url))) {
            const response = await fetch(url);
            if (!response.ok) {
              throw new Error(String(response.status));
            }
            await cache.put(url, response);
          }
          this.savedIds.update((ids) => new Set(ids).add(track.id));
        } catch {
          result.failed++;
        }
        result.done++;
        this.progress.set({ ...result });
      }
    } finally {
      this.progress.set(null);
      await this.refresh();
    }
    return result;
  }

  async remove(ids: number[]): Promise<void> {
    if (isDesktopApp()) {
      await removeSongFiles(ids);
      await this.refresh();
      return;
    }
    if (!this.supported) {
      return;
    }
    const cache = await caches.open(OFFLINE_CACHE);
    await Promise.all(ids.map((id) => cache.delete(this.urlFor(id))));
    await this.refresh();
  }

  /** Removes only the downloaded audio of this app; the library and the server are not touched. */
  async clear(): Promise<void> {
    if (isDesktopApp()) {
      await removeSongFiles([...this.savedIds()]);
      await this.refresh();
      return;
    }
    if (!this.supported) {
      return;
    }
    await caches.delete(OFFLINE_CACHE);
    this.savedIds.set(new Set());
    await this.refresh();
  }

  private async saveFiles(tracks: Track[]): Promise<OfflineProgress> {
    const result: OfflineProgress = { done: 0, total: tracks.length, failed: 0 };
    if (this.progress()) {
      return result;
    }
    this.progress.set({ ...result });
    try {
      for (const track of tracks) {
        try {
          const response = await fetch(this.urlFor(track.id));
          if (!response.ok) {
            throw new Error(String(response.status));
          }
          await saveSongFile(track.id, await response.arrayBuffer());
          this.savedIds.update((ids) => new Set(ids).add(track.id));
        } catch {
          result.failed++;
        }
        result.done++;
        this.progress.set({ ...result });
      }
    } finally {
      this.progress.set(null);
      await this.refresh();
    }
    return result;
  }

  private urlFor(id: number): string {
    return new URL(this.resolver.resolvePlaybackUrl(id), location.href).href;
  }
}

export function offlineSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext === true &&
    'caches' in window &&
    'serviceWorker' in navigator
  );
}

export function idFromUrl(url: string): number | null {
  const match = /\/audios\/(\d+)(?:\?.*)?$/.exec(url);
  return match ? Number(match[1]) : null;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.round(bytes / 1e3)} kB`;
}
