import { LibraryFilters } from './library-filters';

/** Where the current queue came from, shown as «Reproduciendo desde …» and used to go back to it. */
export type QueueSourceKind = 'playlist' | 'artist' | 'search' | 'ranking' | 'home' | 'library' | 'filter';

export interface QueueSource {
  kind: QueueSourceKind;
  /** Shown as returned by the API (playlist or artist names are never rewritten). */
  name: string;
  /** Playlist id for `playlist`. */
  id?: number;
  /** Search text for `search`. */
  query?: string;
  /** Library filters for `filter`, so the same view can be reopened. */
  filters?: LibraryFilters;
}

const KINDS: readonly QueueSourceKind[] = ['playlist', 'artist', 'search', 'ranking', 'home', 'library', 'filter'];

const LABELS: Record<QueueSourceKind, string> = {
  playlist: 'Reproduciendo desde playlist',
  artist: 'Reproduciendo desde artista',
  search: 'Reproduciendo desde búsqueda',
  ranking: 'Reproduciendo desde estadísticas',
  home: 'Reproduciendo desde Inicio',
  library: 'Reproduciendo desde',
  filter: 'Reproduciendo desde un filtro',
};

export function queueSourceLabel(source: QueueSource): string {
  return LABELS[source.kind];
}

/** Short form for tight places: «Chill», «Búsqueda: luna». */
export function queueSourceShort(source: QueueSource): string {
  if (source.kind === 'search') {
    return source.query ? `Búsqueda: ${source.query}` : 'Búsqueda';
  }
  return source.name;
}

export function normalizeQueueSource(raw: unknown): QueueSource | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const data = raw as Record<string, unknown>;
  const kind = data['kind'] as QueueSourceKind;
  const name = data['name'];
  if (!KINDS.includes(kind) || typeof name !== 'string' || name.trim() === '') {
    return null;
  }
  const source: QueueSource = { kind, name };
  const id = data['id'];
  if (Number.isInteger(id) && (id as number) > 0) {
    source.id = id as number;
  } else if (kind === 'playlist') {
    return null;
  }
  if (typeof data['query'] === 'string') {
    source.query = data['query'];
  }
  const filters = data['filters'];
  if (filters && typeof filters === 'object' && !Array.isArray(filters)) {
    const f = filters as Record<string, unknown>;
    const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
    source.filters = {
      q: typeof f['q'] === 'string' ? f['q'] : '',
      title: typeof f['title'] === 'string' ? f['title'] : '',
      artist: typeof f['artist'] === 'string' ? f['artist'] : '',
      tags: strings(f['tags']),
      artistTags: strings(f['artistTags']),
      playlistTags: strings(f['playlistTags']),
      tokens: Array.isArray(f['tokens'])
        ? (f['tokens'] as unknown[]).filter(
            (token): token is { type: string; value: string } =>
              !!token &&
              typeof (token as Record<string, unknown>)['type'] === 'string' &&
              typeof (token as Record<string, unknown>)['value'] === 'string',
          )
        : [],
    };
  }
  return source;
}

export function sameQueueSource(a: QueueSource | null, b: QueueSource | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A queue saved before sources existed has none. It is only named «Biblioteca» when it holds exactly
 * one of the given whole-library lists (same songs, any order); anything else stays unnamed.
 */
export function inferLibrarySource(queueIds: readonly number[], libraries: readonly (readonly number[])[]): QueueSource | null {
  if (queueIds.length < 2) {
    return null;
  }
  const queued = new Set(queueIds);
  for (const library of libraries) {
    if (library.length === queued.size && queued.size === queueIds.length && library.every((id) => queued.has(id))) {
      return { kind: 'library', name: 'Biblioteca' };
    }
  }
  return null;
}
