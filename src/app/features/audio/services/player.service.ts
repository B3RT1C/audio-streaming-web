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
  /** Added with «Añadir a la cola», not part of the list that was playing. */
  manual: boolean;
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
  /** When the platform last paused us while we still meant to play. A second pause that soon means another app took the audio. */
  private lastExternalPause = 0;
  private static readonly MAX_INTERRUPT_RETRIES = 6;
  /** Fraction of the current volume while another sound is ducking us. */
  private static readonly DUCK_GAIN = 0.3;
  private audioSessionBound = false;
  private hiddenRetries = 0;
  private hiddenRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly MAX_HIDDEN_RETRIES = 8;
  /** Switch only in the last instant, and only while hidden, so the ending is not cut off. */
  private static readonly HANDOFF_SECONDS = 0.35;
  /** Second element holds the next song. It stays on metadata until this one has buffer to spare. */
  private bench: HTMLAudioElement | null = null;
  private benchTrackId: number | null = null;
  private benchReady = false;
  private readonly watched = new Set<HTMLAudioElement>();
  private handoff = false;
  private lastWidgetPush = 0;
  private lastPositionPublish = 0;
  /** Furthest position actually heard. A jump back to 0 must not replay the intro. */
  private anchor = 0;
  /** One recovery play while the opening second is still buffering. More than that loops it. */
  private openingHeld = false;
  /** The phone player should reload the file, not only refresh the songs that follow. */
  private nativeRestart = false;
  private nativePosition = 0;
  /** True after the phone player has been started, so later queue edits reach it. */
  private nativeEngaged = false;
  /** Bumps when the track changes so a late cover does not label the next song. */
  private artworkToken = 0;
  /** Track whose lock-screen cover was already requested, so metadata refreshes do not read the file again. */
  private artworkTrackId: number | null = null;
  private sessionArtwork: MediaImage[] = [];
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
  /** Parallel to `queue`: true when that slot was added with «Añadir a la cola». */
  private readonly manual = signal<boolean[]>([]);
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly playing = signal(false);
  /** True while the current song is waiting on the network or the decoder. */
  readonly buffering = signal(false);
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
    const manual = this.manual();
    return indices
      .map((index) => ({
        index,
        track: tracks[index],
        current: index === cursor.index,
        manual: manual[index] === true,
      }))
      .filter((item): item is PlayOrderItem => item.track != null);
  });

  constructor() {
    effect(() => {
      // Persist whenever the queue or its cursor changes.
      this.queue();
      this.cursorState();
      this.queueSource();
      this.manual();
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
    this.manual.set(restored.manual);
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
    if (this.bench) {
      this.bench.volume = value;
    }
    if (this.nativeActive() && this.intendedPlaying) {
      this.nativeCommand({ cmd: 'volume', volume: value });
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
    const level = this.effectiveVolume();
    if (this.audio) {
      this.audio.volume = level;
    }
    if (this.bench) {
      this.bench.volume = level;
    }
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(next));
    } catch {
      // Not remembered; it still applies now.
    }
  }

  bind(audio: HTMLAudioElement, bench: HTMLAudioElement | null = null): void {
    if (bench && bench !== audio) {
      bench.preload = 'auto';
      this.bench = bench;
      this.watch(bench);
    }
    if (this.audio === audio) {
      return;
    }
    this.audio = audio;
    audio.preload = 'auto';
    audio.volume = this.effectiveVolume();
    this.watch(audio);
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

  /** Listeners stay on both elements. Events from the one that is not sounding are ignored. */
  private watch(audio: HTMLAudioElement): void {
    if (this.watched.has(audio)) {
      return;
    }
    this.watched.add(audio);
    audio.addEventListener('timeupdate', () => {
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
      const position = audio.currentTime || 0;
      this.currentTime.set(position);
      if (position >= 1) {
        this.anchor = position;
        this.openingHeld = false;
      }
      this.report.sample(position, !audio.paused);
      this.publishPosition();
      if (Date.now() - this.lastSessionSave > PlayerService.SESSION_SAVE_EVERY_MS) {
        this.saveSession();
      }
      this.feedBench(audio);
      this.maybeKeepAlive(audio);
    });
    audio.addEventListener('loadedmetadata', () => {
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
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
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
      this.failedInARow = 0;
      if (this.error()) {
        this.error.set('');
      }
      this.hiddenRetries = 0;
      this.buffering.set(false);
      this.publishMetadata();
      this.upgradeCurrentArtwork();
    });
    audio.addEventListener('play', () => {
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
      if (this.interruptHold && this.platformInterrupted()) {
        audio.pause();
        return;
      }
      this.playing.set(true);
      this.publishPlaybackState();
    });
    audio.addEventListener('pause', () => {
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
      const atEnd = this.reachedEnd(audio);
      if (!this.intendedPlaying || atEnd || this.interruptHold) {
        this.playing.set(false);
        this.buffering.set(false);
        this.publishPlaybackState();
        return;
      }
      if (this.platformInterrupted()) {
        this.playing.set(false);
        this.publishPlaybackState();
        this.reactToInterruption();
        return;
      }
      const now = Date.now();
      // A video (or another player) pauses us and then pauses the restart. Stop there
      // instead of chopping the song against the other sound.
      if (now - this.lastExternalPause < 700) {
        this.playing.set(false);
        this.publishPlaybackState();
        this.reactToInterruption();
        return;
      }
      this.lastExternalPause = now;
      // The phone paused us with the screen off. play() has to happen in this turn:
      // a timer does not run once the screen is off.
      this.publishPlaybackState();
      this.resumeInPlace(audio);
    });
    audio.addEventListener('waiting', () => {
      if (audio !== this.audio || this.nativeActive() || !this.intendedPlaying) {
        return;
      }
      this.buffering.set(true);
      if ((audio.currentTime || 0) < 1 && this.anchor < 1) {
        return;
      }
      // A rebuffer is not a pause. Calling play() here cuts the song into little gaps.
      if (audio.paused && !this.interruptHold && !this.reachedEnd(audio)) {
        this.resumeInPlace(audio);
      }
    });
    audio.addEventListener('ended', () => {
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
      const position = Number.isFinite(audio.currentTime) ? audio.currentTime : this.currentTime();
      this.report.sample(position, true);
      this.onEnded();
    });
    audio.addEventListener('error', () => {
      if (audio !== this.audio || this.nativeActive()) {
        return;
      }
      this.onMediaError(audio);
    });
  }

  playTracks(tracks: Track[], startId?: number, origin?: PlayOrigin, source: QueueSource | null = null): void {
    const startIndex =
      startId == null ? 0 : Math.max(0, tracks.findIndex((track) => track.id === startId));
    this.capturePosition();
    if (origin) {
      this.report.setOrigin(origin);
    }
    this.queue.set(tracks);
    this.manual.set(Array(tracks.length).fill(false));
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
    this.manual.set(Array(tracks.length).fill(false));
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

  /**
   * Puts the track at the front of what is left to play.
   * Further songs added this way line up behind that one, still ahead of the list.
   */
  addToQueue(track: Track): void {
    this.insertTrack(track, 'end');
  }

  private insertTrack(track: Track, where: 'next' | 'end'): void {
    const tracks = this.queue();
    const cursor = this.cursorState();
    if (tracks.length === 0 || cursor.index < 0 || !this.current()) {
      this.playTracks([track], track.id);
      if (where === 'end') {
        this.manual.set([true]);
      }
      return;
    }
    const flags = this.manualFlags(tracks.length);
    const byHand = where === 'end';
    if (cursor.shuffle) {
      const order =
        cursor.order.length === tracks.length
          ? [...cursor.order]
          : shuffledIndices(tracks.length, cursor.index, Math.random);
      const position = Math.max(0, order.indexOf(cursor.index));
      const added = tracks.length;
      order.splice(this.queueInsertAt(order, position, flags, byHand), 0, added);
      this.queue.set([...tracks, track]);
      this.manual.set([...flags, byHand]);
      this.cursorState.set({ ...cursor, order, cursor: position });
      this.primeBench();
      return;
    }
    const at = this.queueInsertAt(tracks.map((_, index) => index), cursor.index, flags, byHand);
    this.queue.set([...tracks.slice(0, at), track, ...tracks.slice(at)]);
    this.manual.set([...flags.slice(0, at), byHand, ...flags.slice(at)]);
    this.cursorState.set({ ...cursor });
    this.primeBench();
  }

  /** Index in `order` where a new song goes. Manual adds sit behind the ones already waiting. */
  private queueInsertAt(order: readonly number[], currentPos: number, flags: readonly boolean[], manual: boolean): number {
    let at = currentPos + 1;
    if (manual) {
      while (at < order.length && flags[order[at]] === true) {
        at += 1;
      }
    }
    return at;
  }

  private manualFlags(length: number): boolean[] {
    const flags = this.manual();
    return Array.from({ length }, (_, index) => flags[index] === true);
  }

  toggle(): void {
    if (this.nativeActive()) {
      if (this.queue().length === 0) {
        return;
      }
      if (!this.current()) {
        this.playTracks(this.queue(), this.queue()[0]?.id, undefined, this.queueSource());
        return;
      }
      if (this.playing()) {
        this.pause();
      } else {
        this.resume();
      }
      return;
    }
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
    if (this.startFollowing('next')) {
      return;
    }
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
    if (!Number.isFinite(seconds)) {
      return;
    }
    this.capturePosition();
    const audio = this.audio;
    const duration = !this.nativeActive() && audio && Number.isFinite(audio.duration) ? audio.duration : this.duration();
    const next = Math.min(Math.max(0, seconds), duration || seconds);
    this.report.seek(next);
    this.currentTime.set(next);
    this.anchor = next;
    this.openingHeld = next < 1;
    if (this.nativeActive()) {
      this.nativeCommand({ cmd: 'seek', position: next });
      return;
    }
    if (!audio) {
      return;
    }
    audio.currentTime = next;
    this.publishPosition(true);
  }

  toggleShuffle(): void {
    const enabled = !this.cursorState().shuffle;
    this.cursorState.update((cursor) => withShuffle(cursor, this.queue().length, enabled));
    this.primeBench();
  }

  cycleRepeat(): void {
    this.cursorState.update((cursor) => ({ ...cursor, repeat: nextRepeatMode(cursor.repeat) }));
    this.primeBench();
  }

  stop(): void {
    this.capturePosition();
    this.report.seek(0);
    this.currentTime.set(0);
    this.anchor = 0;
    this.playing.set(false);
    if (this.nativeActive()) {
      this.intendedPlaying = false;
      this.nativeCommand({ cmd: 'stop' });
      return;
    }
    const audio = this.audio;
    if (!audio) {
      return;
    }
    audio.pause();
    audio.currentTime = 0;
    this.publishPlaybackState();
  }

  /** Drops one queue row. The same song can sit in the list and also be added by hand. */
  removeAt(index: number): void {
    const tracks = this.queue();
    if (index < 0 || index >= tracks.length) {
      return;
    }
    const cursor = this.cursorState();
    const wasCurrent = cursor.index === index;
    const wasPlaying = this.playing();
    const flags = this.manualFlags(tracks.length);
    const nextQueue = tracks.filter((_, at) => at !== index);
    this.queue.set(nextQueue);
    this.manual.set(flags.filter((_, at) => at !== index));
    if (wasCurrent) {
      this.capturePosition();
    }
    if (nextQueue.length === 0) {
      this.queueSource.set(null);
      this.cursorState.set(createQueueCursor(0, -1));
      this.report.close(false);
      this.clearElement();
      this.primeBench();
      return;
    }
    const shift = (old: number) => (old > index ? old - 1 : old);
    const nextIndex = wasCurrent ? Math.min(index, nextQueue.length - 1) : shift(cursor.index);
    if (cursor.shuffle && cursor.order.length === tracks.length) {
      const order = cursor.order.filter((at) => at !== index).map(shift);
      this.cursorState.set({
        ...cursor,
        index: nextIndex,
        order,
        cursor: Math.max(0, order.indexOf(nextIndex)),
      });
    } else {
      this.cursorState.set({ ...cursor, index: nextIndex });
    }
    if (wasCurrent) {
      this.loadCurrent(wasPlaying);
      return;
    }
    this.primeBench();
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
    const flags = this.manualFlags(tracks.length);
    const kept = tracks
      .map((track, index) => ({ track, manual: flags[index] }))
      .filter((item) => item.track.id !== id);
    const nextQueue = kept.map((item) => item.track);
    this.queue.set(nextQueue);
    this.manual.set(kept.map((item) => item.manual));
    if (wasCurrent) {
      this.capturePosition();
    }
    if (nextQueue.length === 0) {
      this.queueSource.set(null);
      this.cursorState.set(createQueueCursor(0, -1));
      this.report.close(false);
      this.clearElement();
      this.primeBench();
      return;
    }
    const keptIndex = nextQueue.findIndex((track) => track.id === currentId);
    const nextIndex = wasCurrent ? Math.min(removedAt, nextQueue.length - 1) : Math.max(0, keptIndex);
    this.cursorState.set(replaceQueue(nextQueue.length, nextIndex, this.cursorState(), Math.random));
    if (wasCurrent) {
      this.loadCurrent(wasPlaying);
      return;
    }
    this.primeBench();
  }

  /** Drops everything except the song that is playing (Spotify's "clear queue"). */
  clearUpcoming(): void {
    const current = this.current();
    if (!current) {
      return;
    }
    this.queue.set([current]);
    this.manual.set([this.manual()[this.cursorState().index] === true]);
    this.queueSource.set(null);
    this.cursorState.update((cursor) => ({ ...cursor, index: 0, order: cursor.shuffle ? [0] : [], cursor: 0 }));
    this.primeBench();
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
    const saved = toSavedSession(
      this.queue(),
      this.cursorState(),
      position,
      new Date(),
      this.queueSource(),
      this.manual(),
    );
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
      if (this.nativeActive()) {
        return;
      }
      const audio = this.audio;
      if (this.intendedPlaying && audio?.paused && !this.interruptHold && !this.platformInterrupted()) {
        this.resume();
      }
    });
    document.addEventListener('resume', () => {
      if (this.nativeActive()) {
        return;
      }
      const audio = this.audio;
      if (this.intendedPlaying && audio?.paused && !this.interruptHold && !this.platformInterrupted()) {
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
    if (this.startFollowing('ended')) {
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
    if (this.nativeActive() && this.intendedPlaying) {
      this.nativeRestart = false;
      this.primeBench();
    }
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
    this.buffering.set(false);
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
    const startAt = this.pendingSeek;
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
      this.anchor = 0;
      this.openingHeld = false;
      this.duration.set(track.durationSeconds ?? 0);
    if (this.nativeActive()) {
      if (startAt > 0) {
        this.currentTime.set(startAt);
        this.anchor = startAt;
      }
      if (audio) {
        audio.pause();
        audio.src = '';
        if (typeof audio.removeAttribute === 'function') {
          audio.removeAttribute('src');
        }
      }
      if (autoplay) {
        this.intendedPlaying = true;
        this.playing.set(true);
        this.nativeRestart = true;
        this.nativePosition = startAt;
        this.primeBench();
      }
      return;
    }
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
      // load() drops the media session. With the screen off the next play() is then refused,
      // so the element that just ended only receives a new source and play().
      if (!(autoplay && typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        audio.load();
      }
      // The new file replaces the session title with its own tags, often empty ("Not provided").
      this.publishMetadata();
      if (autoplay) {
        this.resume();
      }
      this.primeBench();
    };
    if (!this.offline.isSaved(track.id)) {
      apply(remote);
      return;
    }
    void this.resolver.preferLocal(track.id).then(apply);
  }

  private resume(): void {
    if (this.nativeActive()) {
      this.interruptHold = false;
      this.ducked.set(false);
      this.intendedPlaying = true;
      this.playing.set(true);
      this.nativeRestart = false;
      this.primeBench();
      return;
    }
    const audio = this.audio;
    if (!audio) {
      return;
    }
    this.interruptHold = false;
    this.ducked.set(false);
    this.intendedPlaying = true;
    this.applySessionType();
    this.publishMetadata();
    if (audio.readyState < 3) {
      this.buffering.set(true);
    }
    const pending = audio.play();
    if (pending && typeof pending.catch === 'function') {
      void pending.catch((reason: unknown) => {
        if (!this.intendedPlaying) {
          return;
        }
        if (reason instanceof Error && reason.name === 'AbortError') {
          // A newer load replaced this one. With the screen off that replacement may never start.
          if (document.visibilityState === 'hidden' && this.intendedPlaying && !this.interruptHold) {
            this.retryHiddenPlay();
          }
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
        this.buffering.set(false);
        this.logMediaError(audio, audio.error?.code ?? 0, `play() rejected: ${reason instanceof Error ? reason.name : String(reason)}`, 'play-rejected', 0);
        this.error.set(playbackErrorMessage(audio.error?.code ?? 0));
        this.playing.set(false);
      });
    }
  }

  private retryHiddenPlay(): void {
    if (
      !this.intendedPlaying
      || this.interruptHold
      || this.platformInterrupted()
      || this.hiddenRetries >= PlayerService.MAX_HIDDEN_RETRIES
      || this.hiddenRetryTimer != null
    ) {
      return;
    }
    this.hiddenRetries += 1;
    this.hiddenRetryTimer = setTimeout(() => {
      this.hiddenRetryTimer = null;
      const audio = this.audio;
      if (!this.intendedPlaying || this.interruptHold || this.platformInterrupted() || !audio?.paused || this.reachedEnd(audio)) {
        return;
      }
      this.resumeInPlace(audio);
    }, 250);
  }

  private pause(): void {
    this.intendedPlaying = false;
    this.clearInterruption();
    if (this.hiddenRetryTimer != null) {
      clearTimeout(this.hiddenRetryTimer);
      this.hiddenRetryTimer = null;
    }
    if (this.nativeActive()) {
      this.nativeCommand({ cmd: 'pause' });
    }
    this.audio?.pause();
    this.playing.set(false);
    this.buffering.set(false);
    this.publishPlaybackState();
  }

  private clearElement(): void {
    const audio = this.audio;
    this.currentTime.set(0);
    this.duration.set(0);
    this.playing.set(false);
    this.buffering.set(false);
    if (this.nativeActive()) {
      this.nativeEngaged = false;
      this.nativeCommand({ cmd: 'shutdown' });
    }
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
    const url = this.playbackObjectUrl;
    this.playbackObjectUrl = null;
    if (!url) {
      return;
    }
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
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
    const audio = this.audio;
    // Restarting play() while the other sound still owns the output is what chops the song.
    // Ducking only applies when this element is still allowed to sound.
    if (chosen === 'pause' || audio?.paused) {
      this.interruptHold = true;
      this.ducked.set(false);
      audio?.pause();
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
    this.installNativeSink();
    if (this.nativeActive()) {
      return;
    }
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
    const host = window as Window & { __musicaWidget?: (action: string, seconds?: number) => void };
    host.__musicaWidget = (action, seconds) => {
      if (action === 'play') {
        this.resume();
      } else if (action === 'pause') {
        this.pause();
      } else if (action === 'next') {
        this.next();
      } else if (action === 'previous') {
        this.previous();
      } else if (action === 'seek' && seconds != null) {
        this.seek(seconds);
      }
    };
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
    if (this.nativeActive()) {
      return;
    }
    const session = navigator.mediaSession;
    if (!session || typeof MediaMetadata === 'undefined') {
      this.publishPlaybackState();
      return;
    }
    const track = this.current();
    if (!track) {
      session.metadata = null;
      this.publishPlaybackState();
      return;
    }
    const artist = track.artist?.trim() || 'Música';
    const title = trackTitle(track);
    const album = trackAlbum(track) || trackSecondary(track) || 'Música';
    if (this.audio && typeof this.audio.setAttribute === 'function') {
      this.audio.setAttribute('title', title);
    }
    const artwork = this.artworkTrackId === track.id && this.sessionArtwork.length > 0
      ? this.sessionArtwork
      : this.iconArtwork();
    session.metadata = new MediaMetadata({
      title,
      artist,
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
   * Hidden pages stop running timers, so the next song has to start while this one is still
   * audible. Only the last fraction of a second: starting earlier cuts the ending off.
   */
  private maybeKeepAlive(audio: HTMLAudioElement): void {
    // A second element cannot take over while the phone has frozen the page: play() is refused
    // and this song is already gone. The element that is sounding starts the next one itself.
    if (this.nativeActive() || this.singleDecoder()) {
      return;
    }
    if (!this.intendedPlaying || this.interruptHold || this.handoff) {
      return;
    }
    if (this.sleepMode() === 'track') {
      return;
    }
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      return;
    }
    if (!this.durationTrusted(audio)) {
      return;
    }
    const duration = audio.duration;
    const left = duration - (audio.currentTime || 0);
    if (left < 0 || left > PlayerService.HANDOFF_SECONDS) {
      return;
    }
    if (this.repeat() === 'one') {
      audio.currentTime = 0;
      this.currentTime.set(0);
      this.anchor = 0;
      this.report.seek(0);
      return;
    }
    this.startFollowing('ended');
  }

  /**
   * Continues from the last heard position. Calling play() after a jump back to 0
   * replays the intro, and calling it again on every buffer stall loops that intro.
   */
  private resumeInPlace(audio: HTMLAudioElement): void {
    const position = audio.currentTime || 0;
    if (this.anchor > 1 && position + 0.4 < this.anchor) {
      this.pendingSeek = this.anchor;
      try {
        audio.currentTime = this.anchor;
      } catch {
        // Metadata is not in yet. loadedmetadata applies pendingSeek.
      }
    }
    if ((audio.currentTime || 0) < 1 && this.anchor < 1) {
      if (this.openingHeld) {
        return;
      }
      this.openingHeld = true;
    }
    const pending = audio.play();
    if (pending && typeof pending.catch === 'function') {
      void pending.catch(() => {
        if ((audio.currentTime || 0) < 1 && this.anchor < 1) {
          this.openingHeld = false;
        }
        if (!this.intendedPlaying || this.interruptHold || this.platformInterrupted()) {
          return;
        }
        if (document.visibilityState === 'visible' && this.anchor < 1) {
          this.playing.set(false);
          this.reactToInterruption();
          return;
        }
        this.retryHiddenPlay();
      });
    }
  }

  private reachedEnd(audio: HTMLAudioElement): boolean {
    if (audio.ended) {
      return true;
    }
    if (!this.durationTrusted(audio)) {
      return false;
    }
    return (audio.currentTime || 0) >= audio.duration - 0.3;
  }

  /** A short or partial duration at the start of a stream is not the end of the song. */
  private durationTrusted(audio: HTMLAudioElement): boolean {
    const reported = audio.duration;
    if (!Number.isFinite(reported) || reported < 2) {
      return false;
    }
    const known = this.current()?.durationSeconds ?? 0;
    return !(known >= 8 && reported < known * 0.75);
  }

  /** The song that would play if this one finished, or null when the queue stops or repeats one. */
  private followingTrack(): Track | null {
    const result = advance(this.cursorState(), this.queue().length, 'ended', 0);
    if (result.stopped || result.restart) {
      return null;
    }
    return this.queue()[result.cursor.index] ?? null;
  }

  private primeBench(): void {
    if (this.nativeActive()) {
      const restart = this.nativeRestart;
      if (!this.nativeEngaged && !restart && !this.intendedPlaying) {
        this.nativeRestart = false;
        return;
      }
      const position = restart ? this.nativePosition : this.currentTime();
      this.nativeRestart = false;
      this.nativeEngaged = true;
      this.syncNative(restart, position);
      return;
    }
    if (this.singleDecoder()) {
      this.dropBench();
      return;
    }
    const bench = this.bench;
    if (!bench || bench === this.audio) {
      return;
    }
    const next = this.followingTrack();
    if (!next) {
      this.benchTrackId = null;
      if (this.elementSrc(bench)) {
        bench.removeAttribute('src');
        bench.load();
      }
      return;
    }
    if (this.benchTrackId === next.id && this.elementSrc(bench)) {
      return;
    }
    this.benchTrackId = next.id;
    this.benchReady = false;
    bench.preload = 'metadata';
    bench.volume = this.effectiveVolume();
    if (this.offline.isSaved(next.id)) {
      const id = next.id;
      void this.resolver.preferLocal(id).then((url) => {
        if (this.benchTrackId !== id || this.bench !== bench || this.audio === bench) {
          return;
        }
        bench.preload = 'metadata';
        bench.src = url;
      });
      return;
    }
    bench.src = this.resolver.resolvePlaybackUrl(next.id);
  }

  /** The next file stays on metadata until this song has buffer to spare, so it does not stutter. */
  private feedBench(audio: HTMLAudioElement): void {
    if (this.nativeActive() || this.singleDecoder()) {
      return;
    }
    const bench = this.bench;
    if (!bench || bench === audio || this.benchReady || !this.elementSrc(bench)) {
      return;
    }
    const ahead = this.bufferedAhead(audio);
    const duration = audio.duration;
    const nearEnd = Number.isFinite(duration) && duration - (audio.currentTime || 0) <= 20;
    if (ahead < 12 && !nearEnd) {
      return;
    }
    this.benchReady = true;
    bench.preload = 'auto';
    bench.load();
  }

  /**
   * Plays the already loaded standby element and makes it the current one.
   * Returns false when there is nothing ready to take over, so the caller uses the normal path.
   */
  private startFollowing(reason: 'ended' | 'next'): boolean {
    if (this.nativeActive() || this.singleDecoder()) {
      return false;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return false;
    }
    if (this.handoff || !this.bench) {
      return false;
    }
    const audio = this.audio;
    const result = advance(
      this.cursorState(),
      this.queue().length,
      reason,
      reason === 'ended' ? (audio?.currentTime ?? 0) : 0,
    );
    if (result.stopped || result.restart) {
      return false;
    }
    const next = this.queue()[result.cursor.index];
    const bench = this.bench;
    if (!audio || !next || !bench || bench === audio) {
      return false;
    }
    this.handoff = true;
    try {
      if (this.benchTrackId !== next.id || !this.elementSrc(bench)) {
        bench.preload = 'auto';
        bench.src = this.resolver.resolvePlaybackUrl(next.id);
        this.benchTrackId = next.id;
      } else {
        bench.preload = 'auto';
      }
      if (reason === 'ended' && audio && Number.isFinite(audio.duration)) {
        this.report.sample(audio.duration, true);
      }
      this.loadGeneration += 1;
      this.audio = bench;
      this.bench = audio;
      this.benchTrackId = null;
      this.cursorState.set(result.cursor);
      this.report.open(next.id, reason === 'ended');
      this.currentTime.set(0);
      this.anchor = 0;
      this.openingHeld = false;
      this.benchReady = false;
      this.duration.set(next.durationSeconds ?? 0);
      bench.volume = this.effectiveVolume();
      this.intendedPlaying = true;
      this.errorRetries = 0;
      const pending = bench.play();
      if (pending && typeof pending.catch === 'function') {
        void pending.catch(() => {
          if (!this.intendedPlaying || this.interruptHold || this.platformInterrupted()) {
            return;
          }
          this.retryHiddenPlay();
        });
      }
      if (audio && audio !== bench) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      if (typeof bench.setAttribute === 'function') {
        bench.setAttribute('title', trackTitle(next));
      }
      this.publishMetadata();
      this.primeBench();
      return true;
    } finally {
      this.handoff = false;
    }
  }

  private installNativeSink(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const host = window as Window & {
      __musicaNative?: (queueIndex: number, position: number, duration: number, state: string) => void;
    };
    host.__musicaNative = (queueIndex, position, duration, state) => {
      this.onNativePlayback(queueIndex, position, duration, state);
    };
  }

  /** The phone player reports time and track changes. The page audio element stays silent. */
  private onNativePlayback(queueIndex: number, position: number, duration: number, state: string): void {
    if (!this.nativeActive()) {
      return;
    }
    if (!this.intendedPlaying && state !== 'paused' && state !== 'ended' && state !== 'error') {
      return;
    }
    if (Number.isFinite(position) && position >= 0) {
      this.currentTime.set(position);
      const looping = this.current();
      if (position < 1 && this.anchor > 5 && looping) {
        this.anchor = 0;
        this.report.open(looping.id, true);
      } else if (position >= 1) {
        this.anchor = position;
      }
    }
    if (Number.isFinite(duration) && duration > 1) {
      this.duration.set(duration);
    }
    if (state === 'buffering') {
      this.buffering.set(true);
    } else if (state === 'interrupted') {
      this.interruptHold = true;
      this.playing.set(false);
      this.buffering.set(false);
      return;
    } else if (state === 'playing') {
      this.interruptHold = false;
      this.buffering.set(false);
      this.playing.set(true);
    } else if (state === 'time' || state === 'track') {
      this.buffering.set(false);
      this.playing.set(true);
    } else if (state === 'paused' || state === 'ended' || state === 'error') {
      if (state === 'paused' && this.intendedPlaying) {
        this.interruptHold = true;
      }
      this.playing.set(false);
      this.buffering.set(false);
    }
    const audible = state === 'playing' || state === 'time' || state === 'buffering' || state === 'track';
    this.report.sample(position, audible && this.intendedPlaying);
    if (state !== 'error' && state !== 'ended' && queueIndex >= 0 && queueIndex !== this.cursorState().index) {
      this.alignToNativeTrack(queueIndex);
    }
    if (state === 'error') {
      this.applyAdvance('next');
      return;
    }
    if (state === 'ended') {
      this.onEnded();
      return;
    }
    if (this.sleepMode() === 'track' && this.duration() > 1 && position >= this.duration() - 0.35) {
      this.setSleep('off');
      this.pause();
    }
  }

  private alignToNativeTrack(queueIndex: number): void {
    const tracks = this.queue();
    if (queueIndex < 0 || queueIndex >= tracks.length || this.cursorState().index === queueIndex) {
      return;
    }
    const track = tracks[queueIndex];
    this.cursorState.update((cursor) => {
      if (!cursor.shuffle) {
        return { ...cursor, index: queueIndex };
      }
      const at = cursor.order.indexOf(queueIndex);
      return { ...cursor, index: queueIndex, cursor: at >= 0 ? at : cursor.cursor };
    });
    this.report.open(track.id, true);
    this.anchor = 0;
    this.openingHeld = false;
  }

  private syncNative(restart: boolean, position: number): void {
    const bridge = androidBridge();
    if (!bridge || typeof bridge.command !== 'function') {
      return;
    }
    const order = this.playOrder();
    if (order.length === 0) {
      this.nativeEngaged = false;
      bridge.command(JSON.stringify({ cmd: 'shutdown' }));
      return;
    }
    const index = Math.max(0, order.findIndex((item) => item.current));
    bridge.command(JSON.stringify({
      cmd: 'sync',
      items: order.map((item) => ({
        id: item.track.id,
        queueIndex: item.index,
        url: this.absoluteStream(item.track.id),
        title: trackTitle(item.track),
        artist: item.track.artist?.trim() || 'Música',
        album: trackAlbum(item.track) || trackSecondary(item.track) || '',
        cover: this.absoluteCover(item.track.id),
        mime: streamMime(item.track.extension),
      })),
      index,
      position: Math.max(0, position || 0),
      playing: this.intendedPlaying && !this.interruptHold,
      restart,
      repeat: this.sleepMode() === 'track' ? 'off' : this.repeat(),
      volume: this.effectiveVolume(),
    }));
  }

  private nativeCommand(body: Record<string, unknown>): void {
    const bridge = androidBridge();
    if (!bridge || typeof bridge.command !== 'function') {
      return;
    }
    bridge.command(JSON.stringify(body));
  }

  private nativeActive(): boolean {
    const bridge = androidBridge();
    return !!bridge && typeof bridge.command === 'function';
  }

  private singleDecoder(): boolean {
    if (typeof navigator === 'undefined') {
      return false;
    }
    return phoneUsesOneDecoder(navigator.userAgent || '');
  }

  /** Drop a preloaded next song without starting another decoder while this one is sounding. */
  private dropBench(): void {
    const bench = this.bench;
    this.benchTrackId = null;
    this.benchReady = false;
    if (!bench || bench === this.audio || !this.elementSrc(bench)) {
      return;
    }
    bench.pause();
    bench.removeAttribute('src');
  }

  private absoluteStream(trackId: number): string {
    const raw = this.resolver.resolvePlaybackUrl(trackId);
    try {
      return new URL(raw, typeof document === 'undefined' ? undefined : document.baseURI).toString();
    } catch {
      return raw;
    }
  }

  private bufferedAhead(audio: HTMLAudioElement): number {
    const ranges = audio.buffered;
    if (!ranges || typeof ranges.length !== 'number') {
      return 0;
    }
    const time = audio.currentTime || 0;
    try {
      for (let index = 0; index < ranges.length; index += 1) {
        if (ranges.start(index) <= time && ranges.end(index) >= time) {
          return ranges.end(index) - time;
        }
      }
    } catch {
      return 0;
    }
    return 0;
  }

  private elementSrc(audio: HTMLAudioElement): string {
    const fromAttribute = typeof audio.getAttribute === 'function' ? audio.getAttribute('src') : null;
    return audio.src || fromAttribute || '';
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
      this.sessionArtwork = [128, 192, 256, 512].map((size) => ({
        src: src.replace('size=512', `size=${size}`),
        sizes: `${size}x${size}`,
        type: 'image/jpeg',
      }));
      session.metadata = new MediaMetadata({
        title,
        artist: artist || 'Música',
        album,
        artwork: this.sessionArtwork,
      });
      this.publishAndroid(true);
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
    if (this.nativeActive()) {
      return;
    }
    const session = navigator.mediaSession;
    const audible = !!this.audio && !this.audio.paused;
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    // A real pause shows the paused control. While the screen is off, keep the session
    // marked playing so the phone does not drop the notification and freeze the page.
    const keep = this.intendedPlaying && !this.interruptHold && (audible || hidden);
    if (session) {
      session.playbackState = keep ? 'playing' : 'paused';
    }
    this.publishAndroid(true);
  }

  private publishAndroid(force: boolean): void {
    const bridge = androidBridge();
    if (!bridge || this.nativeActive() || typeof bridge.update !== 'function') {
      return;
    }
    const track = this.current();
    if (!track) {
      bridge.clear?.();
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastWidgetPush < 4000) {
      return;
    }
    this.lastWidgetPush = now;
    const audible = !!this.audio && !this.audio.paused;
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const playing = this.intendedPlaying && !this.interruptHold && (audible || hidden);
    bridge.update(JSON.stringify({
      title: trackTitle(track),
      artist: track.artist?.trim() || 'Música',
      album: trackAlbum(track) || trackSecondary(track) || '',
      playing,
      position: this.currentTime(),
      duration: this.duration() || track.durationSeconds || 0,
      cover: this.absoluteCover(track.id),
    }));
  }

  private absoluteCover(trackId: number): string {
    const raw = `${this.resolver.resolveCoverUrl(trackId)}?size=512`;
    try {
      return new URL(raw, typeof document === 'undefined' ? undefined : document.baseURI).toString();
    } catch {
      return raw;
    }
  }

  private publishPosition(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastPositionPublish < 1000) {
      this.publishAndroid(false);
      return;
    }
    this.lastPositionPublish = now;
    this.publishAndroid(force);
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

/** A phone has one audio decoder. A second element takes it and the song that was playing stops. */
export function phoneUsesOneDecoder(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod/i.test(userAgent);
}

function streamMime(extension: string): string {
  switch (extension.toLowerCase()) {
    case 'm4a':
    case 'aac':
    case 'mp4':
      return 'audio/mp4';
    case 'flac':
      return 'audio/flac';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/mpeg';
  }
}

interface NativeBridge {
  update?: (json: string) => void;
  clear?: () => void;
  command?: (json: string) => void;
}

function androidBridge(): NativeBridge | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const bridge = (window as Window & { MusicaAndroid?: NativeBridge }).MusicaAndroid;
  if (!bridge || (typeof bridge.command !== 'function' && typeof bridge.update !== 'function')) {
    return null;
  }
  return bridge;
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
