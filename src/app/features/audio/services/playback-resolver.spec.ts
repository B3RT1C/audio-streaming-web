import { TestBed } from '@angular/core/testing';
import { PlaybackResolver } from './playback-resolver';

describe('PlaybackResolver', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the remote stream when the song is not saved on this device', async () => {
    vi.stubGlobal('caches', {
      open: vi.fn(async () => ({ match: vi.fn(async () => undefined) })),
    });
    const resolver = TestBed.inject(PlaybackResolver);
    const url = await resolver.preferLocal(4);
    expect(url).toContain('/audios/4');
    expect(url.startsWith('blob:')).toBe(false);
  });

  it('uses the saved file when it is already on this device', async () => {
    const createObjectURL = vi.fn(() => 'blob:local-song');
    vi.stubGlobal('caches', {
      open: vi.fn(async (name: string) => {
        expect(name).toBe('audio-offline-v1');
        return { match: vi.fn(async () => ({ blob: async () => new Blob(['a']) })) };
      }),
    });
    const original = URL.createObjectURL;
    URL.createObjectURL = createObjectURL;
    try {
      const resolver = TestBed.inject(PlaybackResolver);
      await expect(resolver.preferLocal(4)).resolves.toBe('blob:local-song');
    } finally {
      URL.createObjectURL = original;
    }
  });
});
