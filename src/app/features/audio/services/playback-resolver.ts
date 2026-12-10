import { inject, Injectable } from '@angular/core';
import { RuntimeConfigService } from '../../../core/runtime-config.service';
import { API_PATHS } from '../models/track';
import { songPlaybackUrl } from './desktop-files';

/** Same cache name as OfflineService and public/sw.js. */
const OFFLINE_AUDIO_CACHE = 'audio-offline-v1';

@Injectable({
  providedIn: 'root',
})
export class PlaybackResolver {
  private config = inject(RuntimeConfigService);

  resolvePlaybackUrl(trackId: number): string {
    return this.config.url(`${API_PATHS.audios}/${trackId}`);
  }

  /**
   * The file already saved on this device, or the remote stream when it is not there.
   * A blob URL lets the desktop window play a cached song even if the API is another origin.
   */
  async preferLocal(trackId: number): Promise<string> {
    const file = await songPlaybackUrl(trackId);
    if (file) {
      return file;
    }
    const remote = this.absolutePlaybackUrl(trackId);
    const local = await cachedObjectUrl(remote);
    return local ?? remote;
  }

  private absolutePlaybackUrl(trackId: number): string {
    const remote = this.resolvePlaybackUrl(trackId);
    if (typeof location === 'undefined') {
      return remote;
    }
    return new URL(remote, location.href).href;
  }

  /** Embedded cover of the file; the API answers 404 when there is none. */
  resolveCoverUrl(trackId: number): string {
    return this.config.url(`${API_PATHS.audios}/${trackId}/cover`);
  }
}

async function cachedObjectUrl(remoteUrl: string): Promise<string | null> {
  if (typeof caches === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  try {
    const cache = await caches.open(OFFLINE_AUDIO_CACHE);
    const hit = await cache.match(remoteUrl);
    if (!hit) {
      return null;
    }
    return URL.createObjectURL(await hit.blob());
  } catch {
    return null;
  }
}
