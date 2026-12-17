import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Track } from '../models/track';
import { PLAY_QUEUE_STORAGE_KEY } from '../utils/play-event-queue';
import { PLAYBACK_LOG_KEY, readPlaybackLog, safeStreamUrl } from '../utils/playback-log';
import { PLAYER_SESSION_STORAGE_KEY } from '../utils/player-session';
import { OfflineService } from './offline.service';
import { PlaybackResolver } from './playback-resolver';
import { detectVolumeSupport, phoneUsesOneDecoder, PlayerService, VOLUME_BEFORE_MUTE_KEY, VOLUME_STORAGE_KEY } from './player.service';

describe('PlayerService', () => {
  beforeEach(() => {
    localStorage.removeItem(PLAY_QUEUE_STORAGE_KEY);
    localStorage.removeItem(PLAYER_SESSION_STORAGE_KEY);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  const tracks: Track[] = [
    {
      id: 1,
      name: 'uno.mp3',
      path: '',
      extension: 'mp3',
      title: 'Uno',
      secondaryTitle: null,
      artist: 'A',
      album: 'B',
      durationSeconds: 30,
      trackNumber: 1,
      tags: [],
    },
    {
      id: 2,
      name: 'dos.mp3',
      path: '',
      extension: 'mp3',
      title: 'Dos',
      secondaryTitle: 'Two',
      artist: 'A',
      album: 'B',
      durationSeconds: 40,
      trackNumber: 2,
      tags: ['Live'],
    },
  ];

  function fakeAudio() {
    return {
      src: '',
      currentTime: 0,
      duration: 30,
      paused: true,
      playbackRate: 1,
      play: vi.fn(() => Promise.resolve()),
      pause: vi.fn(),
      load: vi.fn(),
      removeAttribute: vi.fn(),
      getAttribute: vi.fn(() => null),
      addEventListener: vi.fn(),
    };
  }

  it('plays a saved song from this device instead of the remote stream', async () => {
    const service = TestBed.inject(PlayerService);
    const offline = TestBed.inject(OfflineService);
    const resolver = TestBed.inject(PlaybackResolver);
    vi.spyOn(offline, 'isSaved').mockReturnValue(true);
    vi.spyOn(resolver, 'preferLocal').mockResolvedValue('blob:cached-song');
    const audio = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);
    expect(audio.src).toBe('');
    await vi.waitFor(() => expect(audio.src).toBe('blob:cached-song'));
  });

  it('loads the chosen track and moves to the next one', () => {
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement);

    service.playTracks(tracks, 1);
    expect(audio.src).toContain('/audios/1');
    expect(audio.play).toHaveBeenCalled();

    service.next();
    expect(service.current()?.id).toBe(2);
    expect(audio.src).toContain('/audios/2');
  });

  it('skips a track that fails to load, but stops after a few failures in a row', () => {
    vi.useFakeTimers();
    try {
      const service = TestBed.inject(PlayerService);
      const audio = { ...fakeAudio(), getAttribute: vi.fn((): string | null => 'x') };
      const listeners = new Map<string, () => void>();
      audio.addEventListener = vi.fn((name: string, fn: () => void) => listeners.set(name, fn));
      service.bind(audio as unknown as HTMLAudioElement);

      const many = [1, 2, 3, 4, 5, 6].map((id) => ({ ...tracks[0], id, title: `T${id}` }));
      service.playTracks(many, 1);
      for (let expected = 2; expected <= 4; expected++) {
        listeners.get('error')?.();
        vi.advanceTimersByTime(1300);
        expect(service.current()?.id).toBe(expected);
      }
      listeners.get('error')?.();
      vi.advanceTimersByTime(1300);
      expect(service.current()?.id).toBe(4);
      expect(service.error()).not.toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reloads the same song from where it was after a network error, and logs what the browser said', () => {
    vi.useFakeTimers();
    localStorage.removeItem(PLAYBACK_LOG_KEY);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const service = TestBed.inject(PlayerService);
      const audio = {
        ...fakeAudio(),
        getAttribute: vi.fn((): string | null => 'x'),
        error: { code: 2, message: 'network down' },
        currentSrc: 'http://host/musica/audios/1?token=secret#frag',
        currentTime: 42,
      };
      const listeners = new Map<string, () => void>();
      audio.addEventListener = vi.fn((name: string, fn: () => void) => listeners.set(name, fn));
      service.bind(audio as unknown as HTMLAudioElement);
      service.playTracks(tracks, 1);
      audio.load.mockClear();

      listeners.get('error')?.();
      expect(service.error()).toBe('');
      vi.advanceTimersByTime(900);
      expect(service.current()?.id).toBe(1);
      expect(audio.load).toHaveBeenCalledTimes(1);
      expect(audio.src).toContain('/audios/1');

      const [entry] = readPlaybackLog();
      expect(entry).toMatchObject({ trackId: 1, code: 2, codeName: 'MEDIA_ERR_NETWORK', action: 'retry', position: 42 });
      expect(entry.url).toBe('http://host/musica/audios/1');
      expect(JSON.stringify(entry)).not.toContain('secret');
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it('shows the error code and moves on once the retries are used up', () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const service = TestBed.inject(PlayerService);
      const audio = { ...fakeAudio(), getAttribute: vi.fn((): string | null => 'x'), error: { code: 3, message: '' } };
      const listeners = new Map<string, () => void>();
      audio.addEventListener = vi.fn((name: string, fn: () => void) => listeners.set(name, fn));
      service.bind(audio as unknown as HTMLAudioElement);
      service.playTracks(tracks, 1);

      for (let i = 0; i < PlayerService.MAX_ERROR_RETRIES; i++) {
        listeners.get('error')?.();
        vi.advanceTimersByTime(3000);
        expect(service.error()).toBe('');
        expect(service.current()?.id).toBe(1);
      }
      listeners.get('error')?.();
      expect(service.error()).toContain('código 3');
      vi.advanceTimersByTime(1300);
      expect(service.current()?.id).toBe(2);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it('keeps only the address of the stream in the log', () => {
    expect(safeStreamUrl('https://user:pw@host/musica/audios/9?x=1#y')).toBe('https://host/musica/audios/9');
  });

  it('mutes and unmutes back to the previous level, remembered in this browser', () => {
    localStorage.removeItem(VOLUME_BEFORE_MUTE_KEY);
    const service = TestBed.inject(PlayerService);
    service.setVolume(0.4);
    service.toggleMute();
    expect(service.volume()).toBe(0);
    expect(service.muted()).toBe(true);
    expect(localStorage.getItem(VOLUME_STORAGE_KEY)).toBe('0');
    service.toggleMute();
    expect(service.volume()).toBe(0.4);
    expect(service.muted()).toBe(false);
    service.setVolume(0);
    localStorage.removeItem(VOLUME_BEFORE_MUTE_KEY);
    service.toggleMute();
    expect(service.volume()).toBe(1);
  });

  it('detects platforms that ignore the volume (iOS)', () => {
    const sticky = { volume: 1 } as HTMLMediaElement;
    expect(detectVolumeSupport(() => sticky)).toBe(true);
    const ios = {} as HTMLMediaElement;
    Object.defineProperty(ios, 'volume', { get: () => 1, set: () => undefined });
    expect(detectVolumeSupport(() => ios)).toBe(false);
    expect(detectVolumeSupport(() => null)).toBe(true);
  });

  it('remembers where the queue came from until the queue is replaced or cleared', () => {
    const service = TestBed.inject(PlayerService);
    service.bind(fakeAudio() as unknown as HTMLAudioElement);
    const chill = { kind: 'playlist' as const, id: 7, name: 'Chill' };
    service.playTracks(tracks, 1, undefined, chill);
    expect(service.queueSource()).toEqual(chill);
    service.toggleShuffle();
    service.next();
    expect(service.queueSource()).toEqual(chill);
    service.toggleShuffle();
    service.addToQueue({ ...tracks[0], id: 9 });
    service.playNext({ ...tracks[0], id: 8 });
    expect(service.queueSource()).toEqual(chill);
    service.clearUpcoming();
    expect(service.queueSource()).toBeNull();
    service.playShuffled(tracks, 3, undefined, { kind: 'artist', name: 'Ana' });
    expect(service.queueSource()?.name).toBe('Ana');
    service.playTracks(tracks, 2);
    expect(service.queueSource()).toBeNull();
  });

  it('plays a track next, and stacks songs added by hand at the front of the queue', () => {
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement);
    const extra = (id: number) => ({ ...tracks[0], id, title: `X${id}` });

    service.playTracks(tracks, 1);
    service.addToQueue(extra(9));
    service.addToQueue(extra(10));
    service.playNext(extra(8));
    expect(service.queue().map((t) => t.id)).toEqual([1, 8, 9, 10, 2]);
    expect(service.playOrder().map((item) => item.manual)).toEqual([false, false, true, true, false]);
    expect(service.current()?.id).toBe(1);
    service.next();
    expect(service.current()?.id).toBe(8);

    service.toggleShuffle();
    service.playNext(extra(7));
    const order = service.playOrder().map((item) => item.track.id);
    expect(order[order.indexOf(8) + 1]).toBe(7);
    service.next();
    expect(service.current()?.id).toBe(7);
  });

  it('keeps later hand-added songs behind the ones already waiting, including while shuffled', () => {
    const service = TestBed.inject(PlayerService);
    service.bind(fakeAudio() as unknown as HTMLAudioElement);
    const extra = (id: number) => ({ ...tracks[0], id, title: `X${id}` });
    service.playTracks(tracks, 1);
    service.toggleShuffle();
    service.addToQueue(extra(9));
    service.addToQueue(extra(10));
    const waiting = service.playOrder().filter((item) => !item.current);
    expect(waiting.slice(0, 2).map((item) => item.track.id)).toEqual([9, 10]);
    expect(waiting.slice(0, 2).every((item) => item.manual)).toBe(true);
    expect(waiting.slice(2).every((item) => !item.manual)).toBe(true);
    const first = service.playOrder().find((item) => item.track.id === 9);
    service.removeAt(first?.index ?? -1);
    const still = service.playOrder().filter((item) => !item.current);
    expect(still[0]?.track.id).toBe(10);
    expect(still[0]?.manual).toBe(true);
    expect(still.some((item) => item.track.id === 9)).toBe(false);
    expect(service.queue().some((track) => track.id === 1)).toBe(true);
  });

  it('starts playing when something is queued with nothing loaded', () => {
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement);
    service.addToQueue(tracks[1]);
    expect(service.current()?.id).toBe(2);
    expect(audio.src).toContain('/audios/2');
  });

  it('toggles shuffle and repeat and seeks', () => {
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);

    service.toggleShuffle();
    expect(service.shuffle()).toBe(true);
    service.cycleRepeat();
    expect(service.repeat()).toBe('all');
    service.seek(12);
    expect(audio.currentTime).toBe(12);
    expect(service.currentTime()).toBe(12);
  });

  it('plays the queue in shuffle mode without repeating until it ends', () => {
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement);
    const queue = [1, 2, 3, 4].map((id) => ({ ...tracks[0], id, name: `${id}.mp3` }));

    service.playShuffled(queue, 11);
    expect(service.shuffle()).toBe(true);
    expect(service.shuffleLabel()).toContain('Aleatorio');

    const seen = new Set<number>();
    for (let step = 0; step < queue.length; step += 1) {
      const id = service.current()?.id ?? 0;
      expect(seen.has(id)).toBe(false);
      seen.add(id);
      if (step < queue.length - 1) {
        service.next();
      }
    }
    expect(seen.size).toBe(queue.length);
    service.next();
    expect(audio.pause).toHaveBeenCalled();

    service.cycleRepeat();
    expect(service.repeat()).toBe('all');
    expect(service.shuffle()).toBe(true);
    service.cycleRepeat();
    expect(service.repeat()).toBe('one');
    expect(service.shuffle()).toBe(true);
  });

  it('drops a removed track from the queue', () => {
    const service = TestBed.inject(PlayerService);
    service.playTracks(tracks, 1);
    service.removeTrack(1);
    expect(service.queue().map((track) => track.id)).toEqual([2]);
    expect(service.current()?.id).toBe(2);
  });

  it('counts real playback across pause and seek, then reports the listen when the track changes', async () => {
    const service = TestBed.inject(PlayerService);
    const http = TestBed.inject(HttpTestingController);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    const emit = (type: string) => listeners.get(type)?.forEach((handler) => handler());
    service.bind(audio as unknown as HTMLAudioElement);

    service.playTracks(tracks, 1, { source: 'library' });
    audio.paused = false;
    for (let second = 1; second <= 8; second += 1) {
      audio.currentTime = second;
      emit('timeupdate');
    }
    audio.paused = true;
    emit('timeupdate');
    service.seek(20);
    audio.paused = false;
    audio.currentTime = 20;
    emit('timeupdate');
    for (let second = 21; second <= 24; second += 1) {
      audio.currentTime = second;
      emit('timeupdate');
    }
    service.next();

    const queued = JSON.parse(localStorage.getItem(PLAY_QUEUE_STORAGE_KEY) ?? '[]') as { listenedSeconds: number; completed: boolean; audioId: number; source: string }[];
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ listenedSeconds: 12, completed: false, audioId: 1, source: 'library' });

    await Promise.resolve();
    const request = http.expectOne((candidate) => candidate.url.endsWith('/plays'));
    expect(request.request.body).toMatchObject({ listenedSeconds: 12, clientEventId: expect.any(String) });
    request.flush({}, { status: 201, statusText: 'Created' });
    await Promise.resolve();
    await Promise.resolve();
    expect(JSON.parse(localStorage.getItem(PLAY_QUEUE_STORAGE_KEY) ?? '[]')).toEqual([]);
  });

  it('marks the listen completed when the song ends', async () => {
    const service = TestBed.inject(PlayerService);
    const http = TestBed.inject(HttpTestingController);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 30;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    const emit = (type: string) => listeners.get(type)?.forEach((handler) => handler());
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks([tracks[0]], 1, { source: 'search' });

    audio.paused = false;
    for (let second = 1; second <= 30; second += 1) {
      audio.currentTime = second;
      emit('timeupdate');
    }
    emit('ended');

    const queued = JSON.parse(localStorage.getItem(PLAY_QUEUE_STORAGE_KEY) ?? '[]') as { listenedSeconds: number; completed: boolean; source: string }[];
    expect(queued[0]).toMatchObject({ listenedSeconds: 30, completed: true, source: 'search' });
    await Promise.resolve();
    http.expectOne((candidate) => candidate.url.endsWith('/plays')).flush({}, { status: 200, statusText: 'OK' });
  });

  it('saves the queue and brings it back paused at the same spot after a reload', () => {
    const first = TestBed.inject(PlayerService);
    const audio = fakeAudio();
    first.bind(audio as unknown as HTMLAudioElement);
    first.restoreSession(tracks);
    first.playTracks(tracks, 2);
    TestBed.tick();
    audio.currentTime = 25;
    window.dispatchEvent(new Event('pagehide'));
    const saved = JSON.parse(localStorage.getItem(PLAYER_SESSION_STORAGE_KEY) ?? 'null');
    expect(saved).toMatchObject({ ids: [1, 2], index: 1, position: 25 });

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const second = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio2 = fakeAudio();
    audio2.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    second.bind(audio2 as unknown as HTMLAudioElement);
    expect(second.restoreSession(tracks)).toBe(true);
    expect(second.current()?.id).toBe(2);
    expect(audio2.src).toContain('/audios/2');
    expect(audio2.play).not.toHaveBeenCalled();
    expect(second.currentTime()).toBe(25);
    listeners.get('loadedmetadata')?.forEach((handler) => handler());
    expect(audio2.currentTime).toBe(25);
    expect(second.restoreSession(tracks)).toBe(false);
  });

  it('pauses when the sleep timer runs out or at the end of the song', () => {
    vi.useFakeTimers();
    try {
      const service = TestBed.inject(PlayerService);
      const listeners = new Map<string, (() => void)[]>();
      const audio = fakeAudio();
      audio.addEventListener = vi.fn((type: string, handler: () => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), handler]);
      });
      service.bind(audio as unknown as HTMLAudioElement);
      service.playTracks(tracks, 1);

      expect(service.cycleSleep()).toBe(15);
      expect(service.sleepLabel()).toBe('Se para en 15 min');
      vi.advanceTimersByTime(15 * 60_000);
      expect(audio.pause).toHaveBeenCalled();
      expect(service.sleepMode()).toBe('off');

      service.setSleep('track');
      audio.pause.mockClear();
      listeners.get('ended')?.forEach((handler) => handler());
      expect(service.current()?.id).toBe(1);
      expect(audio.pause).toHaveBeenCalled();
      expect(service.sleepMode()).toBe('off');

      service.setSleep(30);
      service.setSleep('off');
      audio.pause.mockClear();
      vi.advanceTimersByTime(31 * 60_000);
      expect(audio.pause).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears everything after the current song', () => {
    const service = TestBed.inject(PlayerService);
    service.bind(fakeAudio() as unknown as HTMLAudioElement);
    service.playTracks(tracks, 2);
    service.clearUpcoming();
    expect(service.queue().map((track) => track.id)).toEqual([2]);
    expect(service.current()?.id).toBe(2);
    expect(service.currentIndex()).toBe(0);
  });

  it('clamps, applies and remembers the volume', () => {
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio() as unknown as HTMLAudioElement;
    service.bind(audio);
    service.setVolume(0.4);
    expect(service.volume()).toBe(0.4);
    expect(audio.volume).toBe(0.4);
    expect(localStorage.getItem('audio-streaming.volume')).toBe('0.4');
    service.setVolume(7);
    expect(service.volume()).toBe(1);
  });

  it('levels a loud track through audio.volume and follows the settings live', () => {
    localStorage.removeItem('audio-streaming.loudness');
    localStorage.removeItem('audio-streaming.volume');
    const service = TestBed.inject(PlayerService);
    const audio = fakeAudio() as unknown as HTMLAudioElement & { volume: number };
    service.bind(audio);
    service.playTracks([{ ...tracks[0], loudnessLufs: -10 }], 1);
    TestBed.tick();
    expect(service.trackGainDb()).toBe(-6);
    expect(audio.volume).toBeCloseTo(0.501, 2);
    service.setLoudness({ targetLufs: -12 });
    TestBed.tick();
    expect(audio.volume).toBeCloseTo(0.794, 2);
    service.setLoudness({ enabled: false });
    TestBed.tick();
    expect(audio.volume).toBe(1);
    localStorage.removeItem('audio-streaming.loudness');
  });

  it('starts the next song on the standby element when the current one ends', () => {
    const service = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 30;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    const bench = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement, bench as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);

    expect(String(bench.src)).toContain('/audios/2');
    audio.currentTime = 30;
    listeners.get('ended')?.forEach((handler) => handler());

    expect(service.current()?.id).toBe(2);
    expect(bench.play).toHaveBeenCalled();
    expect(String(bench.src)).toContain('/audios/2');
  });

  it('resumes in the same turn when the phone pauses playback with the screen off', () => {
    const service = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 200;
    audio.currentTime = 40;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);
    audio.play.mockClear();

    const previous = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      listeners.get('pause')?.forEach((handler) => handler());
      expect(audio.play).toHaveBeenCalled();
    } finally {
      if (previous) {
        Object.defineProperty(document, 'visibilityState', previous);
      } else {
        delete (document as { visibilityState?: string }).visibilityState;
      }
    }
  });

  it('stops restarting when another sound pauses the song again', () => {
    const service = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 200;
    audio.currentTime = 40;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);
    audio.play.mockClear();
    audio.pause.mockClear();

    listeners.get('pause')?.forEach((handler) => handler());
    expect(audio.play).toHaveBeenCalledTimes(1);
    audio.play.mockClear();
    listeners.get('pause')?.forEach((handler) => handler());
    expect(audio.play).not.toHaveBeenCalled();
    expect(audio.pause).toHaveBeenCalled();
    expect(service.playing()).toBe(false);
  });

  it('puts the song back where it was when a pause jumps to the intro', () => {
    const service = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 200;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);

    audio.currentTime = 25;
    listeners.get('timeupdate')?.forEach((handler) => handler());
    audio.play.mockClear();
    audio.currentTime = 0;
    listeners.get('pause')?.forEach((handler) => handler());

    expect(audio.currentTime).toBe(25);
    expect(audio.play).toHaveBeenCalledTimes(1);
  });

  it('does not keep restarting the opening second after a stall', () => {
    const service = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 200;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    service.bind(audio as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);
    audio.play.mockClear();

    audio.currentTime = 0.2;
    listeners.get('pause')?.forEach((handler) => handler());
    expect(audio.play).toHaveBeenCalledTimes(1);

    audio.play.mockClear();
    audio.currentTime = 0;
    listeners.get('pause')?.forEach((handler) => handler());
    listeners.get('waiting')?.forEach((handler) => handler());
    expect(audio.play).not.toHaveBeenCalled();
  });

  it('keeps the same audio element when a song ends with the screen off', () => {
    const service = TestBed.inject(PlayerService);
    const listeners = new Map<string, (() => void)[]>();
    const audio = fakeAudio();
    audio.duration = 30;
    audio.addEventListener = vi.fn((type: string, handler: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    });
    const bench = fakeAudio();
    service.bind(audio as unknown as HTMLAudioElement, bench as unknown as HTMLAudioElement);
    service.playTracks(tracks, 1);
    audio.play.mockClear();
    audio.load.mockClear();

    const previous = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      audio.currentTime = 30;
      listeners.get('ended')?.forEach((handler) => handler());
      expect(bench.play).not.toHaveBeenCalled();
      expect(audio.load).not.toHaveBeenCalled();
      expect(audio.play).toHaveBeenCalled();
      expect(String(audio.src)).toContain('/audios/2');
      expect(service.current()?.id).toBe(2);
    } finally {
      if (previous) {
        Object.defineProperty(document, 'visibilityState', previous);
      } else {
        delete (document as { visibilityState?: string }).visibilityState;
      }
    }
  });

  it('plays through the phone player and leaves the page audio element silent', () => {
    const commands: string[] = [];
    const host = window as unknown as { MusicaAndroid?: { command: (json: string) => void } };
    host.MusicaAndroid = { command: (json) => commands.push(json) };
    try {
      const service = TestBed.inject(PlayerService);
      const audio = fakeAudio();
      service.bind(audio as unknown as HTMLAudioElement);
      service.playTracks(tracks, 1);
      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.src).toBe('');
      const payload = commands.map((json) => JSON.parse(json)).find((item) => item.cmd === 'sync');
      expect(payload.playing).toBe(true);
      expect(payload.restart).toBe(true);
      expect(payload.items[0].url).toContain('/audios/1');
      expect(payload.items[1].url).toContain('/audios/2');
      expect(payload.items[0].mime).toBe('audio/mpeg');
    } finally {
      delete host.MusicaAndroid;
    }
  });
});

describe('phoneUsesOneDecoder', () => {
  it('is true only for a phone browser', () => {
    expect(phoneUsesOneDecoder('Mozilla/5.0 (Linux; Android 14; Pixel)')).toBe(true);
    expect(phoneUsesOneDecoder('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true);
    expect(phoneUsesOneDecoder('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
  });
});
