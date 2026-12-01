import { dbToGain, DEFAULT_LOUDNESS, normalizeLoudnessSettings, readLoudnessSettings, saveLoudnessSettings, trackGainDb } from './loudness';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: () => null,
    get length() {
      return data.size;
    },
  } as Storage;
}

describe('loudness levelling', () => {
  it('turns loud tracks down to the reference and never boosts', () => {
    expect(trackGainDb({ loudnessLufs: -8 }, DEFAULT_LOUDNESS)).toBe(-8);
    expect(trackGainDb({ loudnessLufs: -20 }, DEFAULT_LOUDNESS)).toBe(0);
    expect(trackGainDb({ loudnessLufs: null }, DEFAULT_LOUDNESS)).toBe(0);
    expect(trackGainDb({ loudnessLufs: -8 }, { ...DEFAULT_LOUDNESS, enabled: false })).toBe(0);
  });

  it('applies the reference and the preamp from settings', () => {
    expect(trackGainDb({ loudnessLufs: -8 }, { enabled: true, targetLufs: -12, preampDb: 0 })).toBe(-4);
    expect(trackGainDb({ loudnessLufs: -8 }, { enabled: true, targetLufs: -12, preampDb: 2 })).toBe(-2);
    expect(trackGainDb({ loudnessLufs: -8 }, { enabled: true, targetLufs: -12, preampDb: 6 })).toBe(0);
    expect(trackGainDb({ loudnessLufs: 10 }, DEFAULT_LOUDNESS)).toBe(-24);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
  });

  it('clamps and remembers settings per device', () => {
    expect(normalizeLoudnessSettings({ enabled: false, targetLufs: -40, preampDb: 99 })).toEqual({
      enabled: false,
      targetLufs: -20,
      preampDb: 6,
    });
    const storage = memoryStorage();
    expect(readLoudnessSettings(storage)).toEqual(DEFAULT_LOUDNESS);
    saveLoudnessSettings({ enabled: true, targetLufs: -14, preampDb: -2 }, storage);
    expect(readLoudnessSettings(storage)).toEqual({ enabled: true, targetLufs: -14, preampDb: -2 });
  });
});
