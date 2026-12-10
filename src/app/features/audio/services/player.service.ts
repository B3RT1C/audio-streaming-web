import {
  dbToGain,
  LoudnessSettings,
  normalizeLoudnessSettings,
  readLoudnessSettings,
  saveLoudnessSettings,
  trackGainDb,
} from '../utils/loudness';
import {
  actionForInterruption,
  appliedAction,
  MixSettings,
  readMixSettings,
  saveMixSettings,
  sessionTypeFor,
} from '../utils/interrupt-policy';
import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { Track, trackAlbum, trackSecondary, trackTitle } from '../models/track';
import {
  advance,
  createQueueCursor,
  mulberry32,
  nextRepeatMode,
  QueueCursor,
  randomSeed,
  RepeatMode,
  replaceQueue,
  shuffledIndices,
  withShuffle,
} from '../utils/playback-queue';
import { playbackErrorMessage } from '../utils/api-error';
import { logPlaybackError, mediaErrorName, PlaybackLogEntry, safeStreamUrl } from '../utils/playback-log';
import { PlayOrigin } from '../utils/listen-clock';
import { QueueSource } from '../utils/queue-source';
import {
  parseSavedSession,
  PLAYER_SESSION_STORAGE_KEY,
  restoreQueue,
  toSavedSession,
} from '../utils/player-session';
import { OfflineService } from './offline.service';
import { PlaybackResolver } from './playback-resolver';
import { PlayReportService } from './play-report.service';

/** Sleep timer: minutes from now, until the current song ends, or off. */
export type SleepMode = 'off' | 15 | 30 | 60 | 'track';
export const SLEEP_MODES: readonly SleepMode[] = ['off', 15, 30, 60, 'track'];

export interface PlayOrderItem {
  index: number;
  track: Track;
  current: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class PlayerService {
  private resolver = inject(PlaybackResolver);
  private offline = inject(OfflineService);
  private report = inject(PlayReportService);
  /** Drops a late cache lookup when the track has already changed. */
  private loadGeneration = 0;
  /** Blob URL of the file playing from this device. Revoked when the source changes. */
  private playbackObjectUrl: string | null = null;
  private audio: HTMLAudioElement | null = null;
  private pageHideBound = false;
  /** Consecutive tracks that failed to load; stops auto-skipping after a few. */
  private failedInARow = 0;
  private skipTimer: ReturnType<typeof setTimeout> | null = null;
  static readonly MAX_AUTO_SKIPS = 3;
  /** Reloads of the same song after a network or decode error, before giving up on it. */
  private errorRetries = 0;
  private lastRetryPosition = 0;
  private errorRetryTimer: ReturnType<typeof setTimeout> | null = null;
  static readonly MAX_ERROR_RETRIES = 2;
  /** True while we want audio, including when the phone pauses it with the screen off. */
  private intendedPlaying = false;
  /** The platform paused us (call or another app) and we should not resume until it lets go. */
  private interruptHold = false;
  /** True after we reacted to an interruption, until the platform says it is over or the user stops. */
  private interruptActive = false;
  private interruptRetries = 0;
  private interruptTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly MAX_INTERRUPT_RETRIES = 6;
  /** Fraction of the current volume while another sound is ducking us. */
  private static readonly DUCK_GAIN = 0.3;
  private audioSessionBound = false;
  private hiddenRetries = 0;
  private hiddenRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly MAX_HIDDEN_RETRIES = 4;
  /** Bumps when the track changes so a late cover does not label the next song. */
  private artworkToken = 0;
  /** Track whose lock-screen cover was already requested, so metadata refreshes do not read the file again. */
  private artworkTrackId: number | null = null;
  private sessionArtwork: MediaImage[] = [];
  private prefetchedId: number | null = null;
  private prefetchAbort: AbortController | null = null;
  private readonly cursorState = signal<QueueCursor>(createQueueCursor(0, -1));
  private readonly onPageHide = () => {
    this.capturePosition();
    this.report.unload();
    this.saveSession();
  };
  /** Position to jump to once a restored track has loaded its metadata. */
  private pendingSeek = 0;
  private sessionRestoreTried = false;
  private lastSessionSave = 0;
  static readonly SESSION_SAVE_EVERY_MS = 5000;

  readonly queue = signal<Track[]>([]);
  /** Where the queue came from; null after a single-song start, «Vaciar cola» or an empty queue. */
  readonly queueSource = signal<QueueSource | null>(null);
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly playing = signal(false);
  readonly error = signal('');
  readonly sleepMode = signal<SleepMode>('off');
  /** Epoch ms when a minutes-based sleep timer pauses playback; 0 when not counting down. */
  readonly sleepEndsAt = signal(0);
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;

  readonly shuffle = computed(() => this.cursorState().shuffle);
  readonly repeat = computed(() => this.cursorState().repeat);
  readonly currentIndex = computed(() => this.cursorState().index);
  /** «Reproduciendo» (full player) is open. Navigation elsewhere closes it. */
  readonly fullView = signal(false);

  readonly current = computed(() => {
    const tracks = this.queue();
    const index = this.cursorState().index;
    return index >= 0 && index < tracks.length ? tracks[index] : null;
  });
  readonly playOrder = computed<PlayOrderItem[]>(() => {
    const tracks = this.queue();
    const cursor = this.cursorState();
    const indices =
      cursor.shuffle && cursor.order.length === tracks.length
        ? cursor.order
        : tracks.map((_, index) => index);
    return indices
      .map((index) => ({
        index,
        track: tracks[index],
        current: index === cursor.index,
      }))
      .filter((item): item is PlayOrderItem => item.track != null);
  });

  constructor() {
    effect(() => {
      // Persist whenever the queue or its cursor changes.
      this.queue();
      this.cursorState();
      this.queueSource();
      if (this.sessionRestoreTried) {
        this.saveSession();
      }
    });
  }

  /**
   * Brings back the last queue, track, position and shuffle/repeat modes after a
   * reload (phones often discard background tabs). It never starts playing on its own.
   * Does nothing once something is queued or after the first call.
   */
  restoreSession(catalog: Track[]): boolean {
    if (this.sessionRestoreTried) {
      return false;
    }
    this.sessionRestoreTried = true;
    if (this.queue().length > 0 || catalog.length === 0) {
      return false;
    }
    const saved = parseSavedSession(readSession());
    const restored = saved ? restoreQueue(saved, catalog) : null;
    if (!restored) {
      return false;
    }
    this.queue.set(restored.tracks);
    this.queueSource.set(restored.source);
    this.cursorState.set(restored.cursor);
    this.loadCurrent(false);
    this.pendingSeek = restored.position;
    if (restored.position > 0) {
      this.currentTime.set(restored.position);
      this.report.seek(restored.position);
    }
    return true;
  }

  /** 0..1, remembered in this browser. Phones usually ignore it (hardware volume). */
  readonly volume = signal(readVolume());
  /** «Igualar volumen» settings, per device. */
  readonly loudness = signal<LoudnessSettings>(readLoudnessSettings());
  /** What to do when other audio, a call, or a notification takes the speakers. */
  readonly mix = signal<MixSettings>(readMixSettings());
  /** True while another sound should leave our music quieter. */
  readonly ducked = signal(false);
  /** Level change applied to the current track, in dB (0 or negative). */
  readonly trackGainDb = computed(() => trackGainDb(this.current(), this.loudness()));
  /** What `audio.volume` gets: the user's volume, the levelling gain, and a duck while something else sounds. */
  readonly effectiveVolume = computed(() => {
    const duck = this.ducked() ? PlayerService.DUCK_GAIN : 1;
    return Math.min(1, Math.max(0, this.volume() * dbToGain(this.trackGainDb()) * duck));
  });
  private readonly applyVolume = effect(() => {
    const value = this.effectiveVolume();
    if (this.audio) {
      this.audio.volume = value;
    }
  });

  setLoudness(patch: Partial<LoudnessSettings>): void {
    const next = normalizeLoudnessSettings({ ...this.loudness(), ...patch });
    this.loudness.set(next);
    saveLoudnessSettings(next);
  }

  setMix(patch: Partial<MixSettings>): void {
    const next = { ...this.mix(), ...patch };
    this.mix.set(next);
    saveMixSettings(next);
    this.applySessionType();
  }

  /** False where the page cannot change the volume (iOS ignores `audio.volume`): the slider is hidden. */
  readonly volumeSupported = signal(detectVolumeSupport());
  readonly muted = computed(() => this.volume() === 0);

  /** Mute keeps the previous level (also across reloads) and unmute brings it back. */
  toggleMute(): void {
    if (this.volume() > 0) {
      writeStored(VOLUME_BEFORE_MUTE_KEY, String(this.volume()));
      this.setVolume(0);
      return;
    }
    const before = Number(readStored(VOLUME_BEFORE_MUTE_KEY));
    this.setVolume(Number.isFinite(before) && before > 0 && before <= 1 ? before : 1);
  }

  setVolume(value: number): void {
    const next = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
    this.volume.set(next);
    if (this.audio) {
      this.audio.volume = this.effectiveVolume();
    }
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(next));
    } catch {
      // Not remembered; it still applies now.
    }
  }

  bind(audio: HTMLAudioElement): void {
    if (this.audio === audio) {
      return;
    }
    this.audio = audio;
    audio.volume = this.effectiveVolume();
    audio.addEventListener('timeupdate', () => {
      const position = audio.currentTime || 0;
      this.currentTime.set(position);
      this.report.sample(position, !audio.paused);
      this.publishPosition();
      if (Date.now() - this.lastSessionSave > PlayerService.SESSION_SAVE_EVERY_MS) {
        this.saveSession();
      }
    });
    audio.addEventListener('loadedmetadata', () => {
      const nextDuration = audio.duration;
      this.duration.set(Number.isFinite(nextDuration) ? nextDuration : 0);
      if (this.pendingSeek > 0) {
        const target = this.pendingSeek;
        this.pendingSeek = 0;
        if (!Number.isFinite(nextDuration) || target < nextDuration - 1) {
          audio.currentTime = target;
          this.currentTime.set(target);
        }
      }
      this.publishMetadata();
      this.publishPosition();
    });
    audio.addEventListener('playing', () => {
      this.failedInARow = 0;
      if (this.error()) {
        this.error.set('');
      }
      this.hiddenRetries = 0;
      this.publishMetadata();
      this.upgradeCurrentArtwork();
      this.prefetchUpcoming();
    });
    audio.addEventListener('play', () => {
      if (this.interruptHold && this.platformInterrupted()) {
        audio.pause();
        return;
      }
      this.playing.set(true);
      this.publishPlaybackState();
    });
    audio.addEventListener('pause', () => {
      this.playing.set(false);
      this.publishPlaybackState();
      if (!this.intendedPlaying || audio.ended || audio.readyState === 0 || this.interruptHold) {
        return;
      }
      // A call or another app pauses us. The screen turning off is a different pause: keep going.
      if (this.platformInterrupted() || document.visibilityState === 'visible') {
        this.reactToInterruption();
        return;
      }
      this.retryHiddenPlay();
    });
    audio.addEventListener('ended', () => {
      const position = Number.isFinite(audio.currentTime) ? audio.currentTime : this.currentTime();
      this.report.sample(position, true);
      this.onEnded();
    });
    audio.addEventListener('error', () => this.onMediaError(audio));
    this.installMediaSession();
    this.installAudioSession();
    this.bindPageHide();
    this.report.retryPending();
    if (this.current()) {
      const restoredPosition = this.pendingSeek;
      this.loadCurrent(false);
      this.pendingSeek = restoredPosition;
    }
  }

  playTracks(tracks: Track[], startId?: number, origin?: PlayOrigin, source: QueueSource | null = null): void {
    const startIndex =
      startId == null ? 0 : Math.max(0, tracks.findIndex((track) => track.id === startId));
    this.capturePosition();
    if (origin) {
      this.report.setOrigin(origin);
    }
    this.queue.set(tracks);
    this.queueSource.set(source);
    this.cursorState.set(
      replaceQueue(tracks.length, startIndex, this.cursorState(), Math.random),
    );
    this.error.set('');
    this.loadCurrent(true);
  }

  /**
   * Plays `tracks` in a deterministic random order. The current track stays
   * first in that order, and nothing repeats until every track has played.
   */
  playShuffled(
    tracks: Track[],
    seed: number = randomSeed(),
    origin?: PlayOrigin,
    source: QueueSource | null = null,
  ): void {
    if (tracks.length === 0) {
      return;
    }
    const order = shuffledIndices(tracks.length, -1, mulberry32(seed >>> 0));
    this.capturePosition();
    if (origin) {
      this.report.setOrigin(origin);
    }
    this.queue.set(tracks);
    this.queueSource.set(source);
    this.cursorState.set({
      index: order[0] ?? 0,
      shuffle: true,
      repeat: this.cursorState().repeat,
      order,
      cursor: 0,
    });
    this.error.set('');
    this.loadCurrent(true);
  }

  /** Spotify-style "play next": the track sounds right after the current one. */
  playNext(track: Track): void {
    this.insertTrack(track, 'next');
  }

  /** Appends the track at the end of what is left to play. */
  addToQueue(track: Track): void {
    this.insertTrack(track, 'end');
  }

  private insertTrack(track: Track, where: 'next' | 'end'): void {
    const tracks = this.queue();
    const cursor = this.cursorState();
    if (tracks.length === 0 || cursor.index < 0 || !this.current()) {
      this.playTracks([track], track.id);
      return;
    }
    if (cursor.shuffle) {
      const order =
        cursor.order.length === tracks.length
          ? [...cursor.order]
          : shuffledIndices(tracks.length, cursor.index, Math.random);
      const position = Math.max(0, order.indexOf(cursor.index));
      const added = tracks.length;
      if (where === 'next') {
        order.splice(position + 1, 0, added);
      } else {
        order.push(added);
      }
      this.queue.set([...tracks, track]);
      this.cursorState.set({ ...cursor, order, cursor: position });
      return;
    }
    const at = where === 'next' ? cursor.index + 1 : tracks.length;
    const nextQueue = [...tracks.slice(0, at), track, ...tracks.slice(at)];
    this.queue.set(nextQueue);
    this.cursorState.set({ ...cursor });
  }

  toggle(): void {
    const audio = this.audio;
    if (!audio) {
      return;
    }
    if (this.queue().length === 0) {
      return;
    }
    if (!this.current() || !audio.src) {
      this.playTracks(this.queue(), this.queue()[0]?.id, undefined, this.queueSource());
      return;
    }
    if (audio.paused) {
      this.resume();
    } else {
      this.pause();
    }
  }

  next(): void {
    this.capturePosition();
    this.applyAdvance('next');
  }

  previous(): void {
    this.capturePosition();
    this.applyAdvance('previous');
  }

  jumpTo(index: number): void {
    const length = this.queue().length;
    if (index < 0 || index >= length) {
      return;
    }
    this.capturePosition();
    this.cursorState.update((cursor) => {
      if (!cursor.shuffle) {
        return { ...cursor, index };
      }
      const position = cursor.order.indexOf(index);
      return { ...cursor, index, cursor: position >= 0 ? position : cursor.cursor };
    });
    this.loadCurrent(true);
  }

  seek(seconds: number): void {
    const audio = this.audio;
    if (!audio || !Number.isFinite(seconds)) {
      return;
    }
    this.capturePosition();
    const duration = Number.isFinite(audio.duration) ? audio.duration : this.duration();
    const next = Math.min(Math.max(0, seconds), duration || seconds);
    this.report.seek(next);
    audio.currentTime = next;
    this.currentTime.set(next);
    this.publishPosition();
  }

  toggleShuffle(): void {
    const enabled = !this.cursorState().shuffle;
    this.cursorState.update((cursor) => withShuffle(cursor, this.queue().length, enabled));
  }

  cycleRepeat(): void {
    this.cursorState.update((cursor) => ({ ...cursor, repeat: nextRepeatMode(cursor.repeat) }));
  }

  stop(): void {
    const audio = this.audio;
    if (!audio) {
      this.playing.set(false);
      this.currentTime.set(0);
      return;
    }
    this.capturePosition();
    this.report.seek(0);
    audio.pause();
    audio.currentTime = 0;
    this.currentTime.set(0);
    this.playing.set(false);
    this.publishPlaybackState();
  }

  removeTrack(id: number): void {
    const tracks = this.queue();
    const removedAt = tracks.findIndex((track) => track.id === id);
    if (removedAt < 0) {
      return;
    }
    const currentId = this.current()?.id;
    const wasCurrent = currentId === id;
    const wasPlaying = this.playing();
    const nextQueue = tracks.filter((track) => track.id !== id);
    this.queue.set(nextQueue);
    if (wasCurrent) {
      this.capturePosition();
    }
    if (nextQueue.length === 0) {
      this.queueSource.set(null);
      this.cursorState.set(createQueueCursor(0, -1));
      this.report.close(false);
      this.clearElement();
      return;
    }
    const keptIndex = nextQueue.findIndex((track) => track.id === currentId);
    const nextIndex = wasCurrent ? Math.min(removedAt, nextQueue.length - 1) : Math.max(0, keptIndex);
    this.cursorState.set(replaceQueue(nextQueue.length, nextIndex, this.cursorState(), Math.random));
    if (wasCurrent) {
      this.loadCurrent(wasPlaying);
    }
  }

  /** Drops everything except the song that is playing (Spotify's "clear queue"). */
  clearUpcoming(): void {
    const current = this.current();
    if (!current) {
      return;
    }
    this.queue.set([current]);
    this.queueSource.set(null);
    this.cursorState.update((cursor) => ({ ...cursor, index: 0, order: cursor.shuffle ? [0] : [], cursor: 0 }));
  }

  syncCatalog(tracks: Track[]): void {
    const byId = new Map(tracks.map((track) => [track.id, track]));
    this.queue.update((queue) => queue.map((track) => byId.get(track.id) ?? track));
    this.publishMetadata();
  }

  repeatLabel(mode: RepeatMode = this.repeat()): string {
    if (mode === 'one') {
      return 'Repetir una';
    }
    if (mode === 'all') {
      return 'Repetir todo';
    }
    return 'Sin repetición';
  }

  shuffleLabel(): string {
    return this.shuffle()
      ? 'Aleatorio activo. Sin repetir hasta acabar la cola'
      : 'Aleatorio';
  }

  private saveSession(): void {
    this.lastSessionSave = Date.now();
    const position = this.audio && Number.isFinite(this.audio.currentTime) && this.audio.currentTime > 0
      ? this.audio.currentTime
      : this.pendingSeek || this.currentTime();
    const saved = toSavedSession(this.queue(), this.cursorState(), position, new Date(), this.queueSource());
    writeSession(saved ? JSON.stringify(saved) : null);
  }

  private capturePosition(forcePlaying = false): void {
    const audio = this.audio;
    if (!audio) {
      return;
    }
    const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    this.report.sample(position, forcePlaying || !audio.paused);
  }

  private bindPageHide(): void {
    if (this.pageHideBound || typeof window === 'undefined') {
      return;
    }
    this.pageHideBound = true;
    window.addEventListener('pagehide', this.onPageHide);
    // Mobile browsers often discard a background tab without `pagehide`: report on hide too.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.onPageHide();
        this.publishMetadata();
        return;
      }
      const audio = this.audio;
      if (this.intendedPlaying && audio?.paused && !this.interruptHold) {
        this.resume();
      }
    });
  }

  private onEnded(): void {
    if (this.sleepMode() === 'track') {
      this.setSleep('off');
      this.report.close(true);
      this.pause();
      return;
    }
    this.applyAdvance('ended');
  }

  /** Cycles off → 15 → 30 → 60 min → end of song → off. */
  cycleSleep(): SleepMode {
    const at = SLEEP_MODES.indexOf(this.sleepMode());
    const next = SLEEP_MODES[(at + 1) % SLEEP_MODES.length];
    this.setSleep(next);
    return next;
  }

  setSleep(mode: SleepMode, now: number = Date.now()): void {
    if (this.sleepTimer != null) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    this.sleepMode.set(mode);
    if (typeof mode !== 'number') {
      this.sleepEndsAt.set(0);
      return;
    }
    const ms = mode * 60_000;
    this.sleepEndsAt.set(now + ms);
    this.sleepTimer = setTimeout(() => {
      this.sleepTimer = null;
      this.sleepMode.set('off');
      this.sleepEndsAt.set(0);
      this.capturePosition();
      this.pause();
    }, ms);
  }

  sleepLabel(now: number = Date.now()): string {
    const mode = this.sleepMode();
    if (mode === 'off') {
      return 'Temporizador apagado';
    }
    if (mode === 'track') {
      return 'Se para al acabar la canción';
    }
    const left = Math.max(1, Math.ceil((this.sleepEndsAt() - now) / 60_000));
    return `Se para en ${left} min`;
  }

  private applyAdvance(reason: 'ended' | 'next' | 'previous'): void {
    const result = advance(
      this.cursorState(),
      this.queue().length,
      reason,
      this.audio?.currentTime ?? this.currentTime(),
    );
    this.cursorState.set(result.cursor);
    if (result.stopped) {
      this.report.close(reason === 'ended');
      this.pause();
      return;
    }
    if (result.restart) {
      if (reason === 'ended') {
        const id = this.current()?.id;
        if (id != null) {
          this.report.open(id, true);
          this.report.seek(0);
        }
        const audio = this.audio;
        if (audio) {
          audio.currentTime = 0;
          this.currentTime.set(0);
        }
        this.resume();
        return;
      }
      this.seek(0);
      if (this.playing()) {
        this.resume();
      }
      return;
    }
    this.loadCurrent(true, reason === 'ended' ? 'completed' : 'changed');
  }

  /**
   * The browser gave up on the stream. A dropped connection or a cut-off download is usually
   * temporary, so reload the same song from where it was a couple of times before giving up;
   * anything else (or too many failures) shows the error and moves on.
   */
  private onMediaError(audio: HTMLAudioElement): void {
    if (!audio.getAttribute('src')) {
      return;
    }
    const mediaError = audio.error;
    const code = typeof mediaError?.code === 'number' ? mediaError.code : 0;
    const track = this.current();
    const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    if (position - this.lastRetryPosition > 10) {
      this.errorRetries = 0;
    }
    const retryable = (code === 2 || code === 3) && track != null && this.errorRetries < PlayerService.MAX_ERROR_RETRIES;
    const action: PlaybackLogEntry['action'] = code === 1 ? 'ignored' : retryable ? 'retry' : 'skip';
    this.logMediaError(audio, code, mediaError?.message ?? '', action, this.errorRetries + (retryable ? 1 : 0));
    if (code === 1) {
      // The browser dropped a request because we changed the source ourselves.
      return;
    }
    if (retryable) {
      this.retryStream(position);
      return;
    }
    this.error.set(playbackErrorMessage(code));
    this.playing.set(false);
    this.skipBrokenTrack();
  }

  private retryStream(position: number): void {
    if (this.errorRetryTimer != null) {
      return;
    }
    this.errorRetries += 1;
    this.lastRetryPosition = position;
    const attempt = this.errorRetries;
    this.errorRetryTimer = setTimeout(() => {
      this.errorRetryTimer = null;
      const audio = this.audio;
      const track = this.current();
      if (!audio || !track) {
        return;
      }
      this.pendingSeek = position;
      audio.src = this.resolver.resolvePlaybackUrl(track.id);
      audio.load();
      if (this.intendedPlaying || this.playing()) {
        this.resume();
      }
    }, 800 * attempt);
  }

  private logMediaError(
    audio: HTMLAudioElement,
    code: number,
    message: string,
    action: PlaybackLogEntry['action'],
    attempt: number,
  ): void {
    logPlaybackError({
      at: new Date().toISOString(),
      trackId: this.current()?.id ?? null,
      code,
      codeName: mediaErrorName(code),
      message,
      url: safeStreamUrl(audio.currentSrc || audio.src),
      position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      readyState: audio.readyState ?? 0,
      networkState: audio.networkState ?? 0,
      online: typeof navigator === 'undefined' ? null : navigator.onLine,
      visible: typeof document === 'undefined' ? '' : document.visibilityState,
      attempt,
      action,
    });
  }

  /**
   * A missing or unreadable file should not stop the whole queue: move on to the
   * next track, but give up after a few failures in a row (e.g. the server is down).
   */
  private skipBrokenTrack(): void {
    if (this.skipTimer != null) {
      return;
    }
    this.failedInARow += 1;
    const order = this.playOrder();
    const at = order.findIndex((item) => item.current);
    const hasNext = at >= 0 && (at < order.length - 1 || this.repeat() === 'all');
    if (!hasNext || order.length < 2 || this.failedInARow > PlayerService.MAX_AUTO_SKIPS) {
      return;
    }
    this.skipTimer = setTimeout(() => {
      this.skipTimer = null;
      this.applyAdvance('next');
    }, 1200);
  }

  private loadCurrent(autoplay: boolean, end: 'completed' | 'changed' = 'changed'): void {
    this.pendingSeek = 0;
    if (this.skipTimer != null) {
      clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
    if (this.errorRetryTimer != null) {
      clearTimeout(this.errorRetryTimer);
      this.errorRetryTimer = null;
    }
    this.errorRetries = 0;
    this.lastRetryPosition = 0;
    const track = this.current();
    const audio = this.audio;
    if (!track) {
      this.report.close(end === 'completed');
      this.clearElement();
      return;
    }
    this.report.open(track.id, end === 'completed');
    this.currentTime.set(0);
    this.duration.set(track.durationSeconds ?? 0);
    this.publishMetadata();
    if (!audio) {
      return;
    }
    const title = trackTitle(track);
    if (typeof audio.setAttribute === 'function') {
      audio.setAttribute('title', title);
    }
    const generation = ++this.loadGeneration;
    const remote = this.resolver.resolvePlaybackUrl(track.id);
    const apply = (url: string): void => {
      if (generation !== this.loadGeneration || this.audio !== audio) {
        if (url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
        return;
      }
      this.releaseLocalUrl();
      if (url.startsWith('blob:')) {
        this.playbackObjectUrl = url;
      }
      audio.src = url;
      audio.load();
      // The new file replaces the session title with its own tags, often empty ("Not provided").
      this.publishMetadata();
      if (autoplay) {
        this.resume();
      }
    };
    if (!this.offline.isSaved(track.id)) {
      apply(remote);
      return;
    }
    void this.resolver.preferLocal(track.id).then(apply);
  }

  private resume(): void {
    const audio = this.audio;
    if (!audio) {
      return;
    }
    this.interruptHold = false;
    this.ducked.set(false);
    this.intendedPlaying = true;
    this.applySessionType();
    this.publishMetadata();
    const pending = audio.play();
    if (pending && typeof pending.catch === 'function') {
      void pending.catch((reason: unknown) => {
        if (!this.intendedPlaying) {
          return;
        }
        if (reason instanceof Error && reason.name === 'AbortError') {
          // A newer load replaced this one; the new request reports its own result.
          return;
        }
        if (this.interruptActive || this.platformInterrupted()) {
          this.scheduleInterruptRetry();
          return;
        }
        if (document.visibilityState === 'hidden') {
          this.retryHiddenPlay();
          return;
        }
        this.intendedPlaying = false;
        this.logMediaError(audio, audio.error?.code ?? 0, `play() rejected: ${reason instanceof Error ? reason.name : String(reason)}`, 'play-rejected', 0);
        this.error.set(playbackErrorMessage(audio.error?.code ?? 0));
        this.playing.set(false);
      });
    }
  }

  private retryHiddenPlay(): void {
    if (!this.intendedPlaying || this.hiddenRetries >= PlayerService.MAX_HIDDEN_RETRIES || this.hiddenRetryTimer != null) {
      return;
    }
    this.hiddenRetries += 1;
    this.hiddenRetryTimer = setTimeout(() => {
      this.hiddenRetryTimer = null;
      const audio = this.audio;
      if (!this.intendedPlaying || !audio?.paused) {
        return;
      }
      const pending = audio.play();
      if (pending && typeof pending.catch === 'function') {
        void pending.catch(() => this.retryHiddenPlay());
      }
    }, 800);
  }

  private pause(): void {
    this.intendedPlaying = false;
    this.clearInterruption();
    if (this.hiddenRetryTimer != null) {
      clearTimeout(this.hiddenRetryTimer);
      this.hiddenRetryTimer = null;
    }
    this.audio?.pause();
    this.playing.set(false);
    this.publishPlaybackState();
  }

  private clearElement(): void {
    const audio = this.audio;
    this.currentTime.set(0);
    this.duration.set(0);
    this.playing.set(false);
    if (!audio) {
      return;
    }
    audio.pause();
    this.releaseLocalUrl();
    audio.removeAttribute('src');
    audio.load();
    this.publishMetadata();
  }

  private releaseLocalUrl(): void {
    if (!this.playbackObjectUrl) {
      return;
    }
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(this.playbackObjectUrl);
    }
    this.playbackObjectUrl = null;
  }

  private installAudioSession(): void {
    const session = platformAudioSession();
    if (!session || this.audioSessionBound) {
      return;
    }
    this.audioSessionBound = true;
    this.applySessionType();
    session.addEventListener('statechange', () => {
      if (session.state === 'interrupted') {
        if (this.intendedPlaying) {
          this.reactToInterruption();
        }
        return;
      }
      if (session.state === 'active' && this.interruptActive) {
        this.endInterruption();
      }
    });
  }

  private applySessionType(): void {
    const session = platformAudioSession();
    if (!session) {
      return;
    }
    const next = sessionTypeFor(this.mix());
    if (session.type !== next) {
      session.type = next;
    }
  }

  private platformInterrupted(): boolean {
    return platformAudioSession()?.state === 'interrupted';
  }

  private reactToInterruption(): void {
    if (!this.intendedPlaying) {
      return;
    }
    const session = sessionTypeFor(this.mix());
    const chosen = appliedAction(
      actionForInterruption(this.mix(), session),
      this.volumeSupported(),
      platformAudioSession() != null,
    );
    this.interruptActive = true;
    this.applySessionType();
    if (chosen === 'pause') {
      this.interruptHold = true;
      this.ducked.set(false);
      this.audio?.pause();
      this.playing.set(false);
      return;
    }
    this.interruptHold = false;
    if (chosen === 'duck') {
      this.ducked.set(true);
    }
    this.playThroughInterruption();
  }

  private endInterruption(): void {
    this.interruptActive = false;
    this.interruptHold = false;
    this.ducked.set(false);
    this.clearInterruptTimer();
    if (this.intendedPlaying && this.audio?.paused) {
      this.resume();
    }
  }

  private playThroughInterruption(): void {
    const audio = this.audio;
    if (!audio || !this.intendedPlaying || this.interruptHold) {
      return;
    }
    const pending = audio.play();
    if (pending && typeof pending.catch === 'function') {
      void pending.catch(() => {
        if (this.intendedPlaying && !this.interruptHold) {
          this.scheduleInterruptRetry();
        }
      });
    }
  }

  private scheduleInterruptRetry(): void {
    if (this.interruptTimer != null || this.interruptRetries >= PlayerService.MAX_INTERRUPT_RETRIES) {
      return;
    }
    this.interruptRetries += 1;
    this.interruptTimer = setTimeout(() => {
      this.interruptTimer = null;
      if (!this.intendedPlaying || this.interruptHold || !this.audio?.paused) {
        return;
      }
      this.playThroughInterruption();
    }, 1000);
  }

  private clearInterruption(): void {
    this.interruptActive = false;
    this.interruptHold = false;
    this.ducked.set(false);
    this.interruptRetries = 0;
    this.clearInterruptTimer();
  }

  private clearInterruptTimer(): void {
    if (this.interruptTimer != null) {
      clearTimeout(this.interruptTimer);
      this.interruptTimer = null;
    }
  }

  private installMediaSession(): void {
    const session = navigator.mediaSession;
    if (!session) {
      return;
    }
    this.setHandler('play', () => this.resume());
    this.setHandler('pause', () => this.pause());
    this.setHandler('previoustrack', () => this.previous());
    this.setHandler('nexttrack', () => this.next());
    this.setHandler('stop', () => this.stop());
    this.setHandler('seekto', (details) => {
      if (details.seekTime != null) {
        this.seek(details.seekTime);
      }
    });
    this.setHandler('seekbackward', (details) => {
      this.seek(this.currentTime() - (details.seekOffset ?? 10));
    });
    this.setHandler('seekforward', (details) => {
      this.seek(this.currentTime() + (details.seekOffset ?? 10));
    });
  }

  private setHandler(
    action: MediaSessionAction,
    handler: MediaSessionActionHandler,
  ): void {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // This action is not supported on the current platform.
    }
  }

  private publishMetadata(): void {
    const session = navigator.mediaSession;
    if (!session || typeof MediaMetadata === 'undefined') {
      return;
    }
    const track = this.current();
    if (!track) {
      session.metadata = null;
      this.publishPlaybackState();
      return;
    }
    const secondary = trackSecondary(track);
    const artist = track.artist?.trim() ?? '';
    const title = trackTitle(track);
    const album = trackAlbum(track) || 'Música';
    if (this.audio && typeof this.audio.setAttribute === 'function') {
      this.audio.setAttribute('title', title);
    }
    const artwork = this.artworkTrackId === track.id && this.sessionArtwork.length > 0
      ? this.sessionArtwork
      : this.iconArtwork();
    session.metadata = new MediaMetadata({
      title,
      artist: [secondary, artist].filter(Boolean).join(' · ') || 'Música',
      album,
      artwork,
    });
    this.publishPlaybackState();
  }

  /** The lock-screen picture waits until audio has actually started, so it does not compete with the first bytes. */
  private upgradeCurrentArtwork(): void {
    const track = this.current();
    if (!track) {
      return;
    }
    const secondary = trackSecondary(track);
    this.upgradeArtwork(
      track,
      trackTitle(track),
      track.artist?.trim() ?? '',
      secondary,
      trackAlbum(track) || 'Música',
    );
  }

  /**
   * Pulls the start of the following song so the next change does not wait on a cold file.
   * One short range is enough for the disk cache; the player still streams the rest itself.
   */
  private prefetchUpcoming(): void {
    if (typeof fetch !== 'function') {
      return;
    }
    const order = this.playOrder();
    const at = order.findIndex((item) => item.current);
    if (at < 0) {
      return;
    }
    const following = order[at + 1] ?? (this.repeat() === 'all' && order.length > 1 ? order[0] : undefined);
    const track = following?.track;
    if (!track || track.stored === false || track.id === this.current()?.id || track.id === this.prefetchedId) {
      return;
    }
    if (this.offline.isSaved(track.id)) {
      this.prefetchedId = track.id;
      return;
    }
    this.prefetchedId = track.id;
    this.prefetchAbort?.abort();
    const abort = typeof AbortController === 'undefined' ? null : new AbortController();
    this.prefetchAbort = abort;
    const url = this.resolver.resolvePlaybackUrl(track.id);
    void fetch(url, {
      headers: { Range: 'bytes=0-262143' },
      signal: abort?.signal,
    }).catch(() => undefined);
  }

  /** A missing cover must not wipe the title. Add it only after it actually loads. */
  private upgradeArtwork(track: Track, title: string, artist: string, secondary: string, album: string): void {
    if (typeof Image === 'undefined') {
      return;
    }
    if (this.artworkTrackId === track.id) {
      return;
    }
    this.artworkTrackId = track.id;
    const token = ++this.artworkToken;
    const src = `${this.resolver.resolveCoverUrl(track.id)}?size=512`;
    const image = new Image();
    image.onload = () => {
      if (token !== this.artworkToken || this.current()?.id !== track.id) {
        return;
      }
      const session = navigator.mediaSession;
      if (!session || typeof MediaMetadata === 'undefined') {
        return;
      }
      this.sessionArtwork = [{ src, sizes: '512x512' }, ...this.iconArtwork()];
      session.metadata = new MediaMetadata({
        title,
        artist: [secondary, artist].filter(Boolean).join(' · ') || 'Música',
        album,
        artwork: this.sessionArtwork,
      });
    };
    image.src = src;
  }

  private iconArtwork(): MediaImage[] {
    if (typeof document === 'undefined') {
      return [];
    }
    try {
      const src = new URL('icons/icon-192.png', document.baseURI).toString();
      return [{ src, sizes: '192x192', type: 'image/png' }];
    } catch {
      return [];
    }
  }

  private publishPlaybackState(): void {
    const session = navigator.mediaSession;
    if (!session) {
      return;
    }
    session.playbackState = this.playing() ? 'playing' : 'paused';
  }

  private publishPosition(): void {
    const session = navigator.mediaSession;
    if (!session?.setPositionState) {
      return;
    }
    const duration = this.duration();
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }
    const position = Math.min(Math.max(0, this.currentTime()), duration);
    try {
      session.setPositionState({
        duration,
        playbackRate: this.audio?.playbackRate || 1,
        position,
      });
    } catch {
      // Ignore out-of-range updates while metadata is still loading.
    }
  }
}

function readSession(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(PLAYER_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSession(value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    if (value == null) {
      localStorage.removeItem(PLAYER_SESSION_STORAGE_KEY);
    } else {
      localStorage.setItem(PLAYER_SESSION_STORAGE_KEY, value);
    }
  } catch {
    // Storage full or blocked (private mode): resuming is a nice-to-have.
  }
}

export const VOLUME_STORAGE_KEY = 'audio-streaming.volume';
export const VOLUME_BEFORE_MUTE_KEY = 'audio-streaming.volume-before-mute';

/** iOS keeps `volume` at 1 whatever is set; everywhere else the value sticks. */
export function detectVolumeSupport(make: () => HTMLMediaElement | null = defaultProbe): boolean {
  try {
    const probe = make();
    if (!probe) {
      return true;
    }
    probe.volume = 0.5;
    return Math.abs(probe.volume - 0.5) < 0.01;
  } catch {
    return true;
  }
}

function defaultProbe(): HTMLMediaElement | null {
  return typeof document === 'undefined' ? null : document.createElement('audio');
}

interface PlatformAudioSession extends EventTarget {
  type: string;
  readonly state: string;
}

function platformAudioSession(): PlatformAudioSession | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const session = (navigator as Navigator & { audioSession?: PlatformAudioSession }).audioSession;
  return session ?? null;
}

function readStored(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered.
  }
}

function readVolume(): number {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(VOLUME_STORAGE_KEY);
    const value = raw == null ? NaN : Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 1;
  } catch {
    return 1;
  }
}
