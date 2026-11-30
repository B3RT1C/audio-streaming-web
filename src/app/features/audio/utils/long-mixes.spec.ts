import { Track } from '../models/track';
import { isLongMix } from './long-mixes';

const t = (tags: string[]): Track => ({ id: 1, title: 'x', tags }) as unknown as Track;

describe('long mixes', () => {
  it('detects the long-file tags ignoring case and accents', () => {
    expect(isLongMix(t(['sesion dj']))).toBe(true);
    expect(isLongMix(t(['Recopilación']))).toBe(true);
    expect(isLongMix(t(['House']))).toBe(false);
    expect(isLongMix(t([]))).toBe(false);
  });
});
