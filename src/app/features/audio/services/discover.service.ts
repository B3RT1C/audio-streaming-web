import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { RuntimeConfigService } from '../../../core/runtime-config.service';

export interface DiscoverItem {
  source: string;
  title: string;
  artist: string;
  album: string;
  url: string;
  artworkUrl: string;
  releasedAt: string;
}

export interface DiscoverSource {
  id: string;
  configured: boolean;
  error: string;
}

export interface DiscoverResponse {
  sources: DiscoverSource[];
  items: DiscoverItem[];
}

export interface DiscoverSetup {
  spotify: boolean;
  youtube: boolean;
  soundcloud: boolean;
  spotifyLogin?: boolean;
  youtubeLogin?: boolean;
  soundcloudLogin?: boolean;
}

export interface DiscoverKeyPatch {
  spotifyClientId?: string;
  spotifyClientSecret?: string;
  youtubeApiKey?: string;
  soundcloudClientId?: string;
  soundcloudClientSecret?: string;
  youtubeClientId?: string;
  youtubeClientSecret?: string;
  spotifyRefreshToken?: string;
  youtubeRefreshToken?: string;
  soundcloudRefreshToken?: string;
}

@Injectable({
  providedIn: 'root',
})
export class DiscoverService {
  private http = inject(HttpClient);
  private config = inject(RuntimeConfigService);

  search(query: string): Observable<DiscoverResponse> {
    const params = new HttpParams().set('q', query);
    return this.http.get<DiscoverResponse>(this.config.url('/discover/search'), { params });
  }

  releases(artist: string): Observable<DiscoverResponse> {
    const params = new HttpParams().set('artist', artist);
    return this.http.get<DiscoverResponse>(this.config.url('/discover/releases'), { params });
  }

  setup(): Observable<DiscoverSetup> {
    return this.http.get<DiscoverSetup>(this.config.url('/discover/setup'));
  }

  saveSetup(patch: DiscoverKeyPatch): Observable<DiscoverSetup> {
    return this.http.put<DiscoverSetup>(this.config.url('/discover/setup'), patch);
  }

  connectUrl(source: string, returnTo: string): string {
    const params = new HttpParams().set('returnTo', returnTo);
    return `${this.config.url(`/discover/connect/${source}`)}?${params.toString()}`;
  }

  callbackUrl(source: string): string {
    return this.config.url(`/discover/callback/${source}`);
  }

  disconnect(source: string): Observable<DiscoverSetup> {
    return this.http.post<DiscoverSetup>(this.config.url(`/discover/disconnect/${source}`), {});
  }
}

export function sourceLabel(id: string): string {
  if (id === 'spotify') {
    return 'Spotify';
  }
  if (id === 'youtube') {
    return 'YouTube';
  }
  if (id === 'soundcloud') {
    return 'SoundCloud';
  }
  return id;
}

export function discoverNote(body: DiscoverResponse): string {
  const missing = body.sources.filter((source) => !source.configured).map((source) => sourceLabel(source.id));
  const failed = body.sources.filter((source) => source.configured && source.error).map((source) => sourceLabel(source.id));
  const parts: string[] = [];
  if (missing.length) {
    parts.push(`Sin configurar: ${missing.join(', ')}. Se activan en Ajustes.`);
  }
  if (failed.length) {
    parts.push(`No respondieron: ${failed.join(', ')}.`);
  }
  return parts.join(' ');
}
