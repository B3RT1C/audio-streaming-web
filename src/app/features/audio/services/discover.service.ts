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
    parts.push(`Sin configurar: ${missing.join(', ')}.`);
  }
  if (failed.length) {
    parts.push(`No respondieron: ${failed.join(', ')}.`);
  }
  return parts.join(' ');
}
