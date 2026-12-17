import { Track } from '../models/track';
import { QueueCursor, RepeatMode } from './playback-queue';
import { normalizeQueueSource, QueueSource } from './queue-source';

/** Where the last queue, position and modes are kept so a reloaded tab picks up where it left off. */
export const PLAYER_SESSION_STORAGE_KEY = 'audio-streaming.player-session.v1';

export interface SavedPlayerSession {
  v: 1;
  ids: number[];
  index: number;
  shuffle: boolean;
  repeat: RepeatMode;
  order: number[];
  position: number;
  savedAt: string;
  /** Where the queue came from (optional; older saves have none). */
  source?: QueueSource;
  /** Slots added with «Añadir a la cola». Missing on older saves. */
  manual?: boolean[];
}

export interface RestoredQueue {
  tracks: Track[];
  cursor: QueueCursor;
  position: number;
  source: QueueSource | null;
  manual: boolean[];
}

const REPEAT_MODES: readonly RepeatMode[] = ['off', 'all', 'one'];

export function toSavedSession(
  queue: readonly Track[],
  cursor: QueueCursor,
  position: number,
  now: Date = new Date(),
  source: QueueSource | null = null,
  manual: readonly boolean[] = [],
): SavedPlayerSession | null {
  if (queue.length === 0 || cursor.index < 0 || cursor.index >= queue.length) {
    return null;
  }
  const marks = queue.map((_, index) => manual[index] === true);
  return {
    v: 1,
    ids: queue.map((track) => track.id),
    index: cursor.index,
    shuffle: cursor.shuffle,
    repeat: cursor.repeat,
    order: cursor.shuffle ? [...cursor.order] : [],
    position: Number.isFinite(position) && position > 0 ? Math.floor(position) : 0,
    savedAt: now.toISOString(),
    ...(source ? { source } : {}),
    ...(marks.some(Boolean) ? { manual: marks } : {}),
  };
}

export function parseSavedSession(raw: string | null): SavedPlayerSession | null {
  if (!raw) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  const data = value as Partial<SavedPlayerSession>;
  if (data.v !== 1 || !Array.isArray(data.ids) || !data.ids.every(isPositiveInt)) {
    return null;
  }
  if (!Number.isInteger(data.index) || (data.index as number) < 0 || (data.index as number) >= data.ids.length) {
    return null;
  }
  const order = Array.isArray(data.order) ? data.order.filter((i) => Number.isInteger(i)) : [];
  const source = normalizeQueueSource(data.source);
  const manual =
    Array.isArray(data.manual) && data.manual.length === data.ids.length
      ? data.manual.map((mark) => mark === true)
      : undefined;
  return {
    v: 1,
    ids: data.ids,
    index: data.index as number,
    shuffle: data.shuffle === true,
    repeat: REPEAT_MODES.includes(data.repeat as RepeatMode) ? (data.repeat as RepeatMode) : 'off',
    order,
    position: typeof data.position === 'number' && data.position > 0 ? data.position : 0,
    savedAt: typeof data.savedAt === 'string' ? data.savedAt : '',
    ...(source ? { source } : {}),
    ...(manual ? { manual } : {}),
  };
}

/**
 * Rebuilds the queue from the current catalog. Tracks that no longer exist are
 * dropped; if the current one is gone, the next surviving track becomes current
 * and starts from the beginning.
 */
export function restoreQueue(saved: SavedPlayerSession, catalog: readonly Track[]): RestoredQueue | null {
  const byId = new Map(catalog.map((track) => [track.id, track]));
  const remap = new Map<number, number>();
  const tracks: Track[] = [];
  const manual: boolean[] = [];
  saved.ids.forEach((id, oldIndex) => {
    const track = byId.get(id);
    if (track) {
      remap.set(oldIndex, tracks.length);
      tracks.push(track);
      manual.push(saved.manual?.[oldIndex] === true);
    }
  });
  if (tracks.length === 0) {
    return null;
  }
  let index = remap.get(saved.index);
  let position = saved.position;
  if (index == null) {
    position = 0;
    index = 0;
    for (let old = saved.index + 1; old < saved.ids.length; old++) {
      const mapped = remap.get(old);
      if (mapped != null) {
        index = mapped;
        break;
      }
    }
  }
  const validOrder =
    saved.shuffle && saved.order.length === saved.ids.length
      ? saved.order.map((old) => remap.get(old)).filter((i): i is number => i != null)
      : [];
  const shuffle = saved.shuffle && validOrder.length === tracks.length;
  const order = shuffle ? validOrder : [];
  const cursorPosition = shuffle ? Math.max(0, order.indexOf(index)) : 0;
  return {
    tracks,
    cursor: { index, shuffle, repeat: saved.repeat, order, cursor: cursorPosition },
    position,
    source: saved.source ?? null,
    manual,
  };
}

function isPositiveInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}
