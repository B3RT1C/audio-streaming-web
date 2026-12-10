import {
  actionForInterruption,
  appliedAction,
  DEFAULT_MIX,
  normalizeMixSettings,
  sessionTypeFor,
  stricter,
} from './interrupt-policy';

describe('interrupt policy', () => {
  it('keeps exclusive playback only when other music should pause', () => {
    expect(sessionTypeFor(DEFAULT_MIX)).toBe('playback');
    expect(sessionTypeFor({ ...DEFAULT_MIX, media: 'ignore' })).toBe('ambient');
    expect(sessionTypeFor({ ...DEFAULT_MIX, media: 'duck' })).toBe('ambient');
  });

  it('treats an ambient interruption as a call or a notification, not as other music', () => {
    const settings = { media: 'ignore' as const, call: 'pause' as const, notification: 'ignore' as const };
    expect(actionForInterruption(settings, 'ambient')).toBe('pause');
    expect(actionForInterruption({ ...settings, call: 'ignore', notification: 'duck' }, 'ambient')).toBe('duck');
  });

  it('lets pause win while other music and a call share one signal', () => {
    expect(stricter('ignore', 'duck', 'pause')).toBe('pause');
    expect(actionForInterruption({ media: 'ignore', call: 'duck', notification: 'ignore' }, 'playback')).toBe('duck');
    expect(actionForInterruption({ media: 'pause', call: 'ignore', notification: 'ignore' }, 'playback')).toBe('pause');
  });

  it('drops ducking when the page cannot change volume or cannot tell when the other sound ends', () => {
    expect(appliedAction('duck', false, true)).toBe('pause');
    expect(appliedAction('duck', true, false)).toBe('pause');
    expect(appliedAction('duck', true, true)).toBe('duck');
    expect(appliedAction('ignore', false, false)).toBe('ignore');
  });

  it('ignores a stored value that is not one of the three choices', () => {
    expect(normalizeMixSettings({ media: 'louder', call: 'pause', notification: 'duck' })).toEqual({
      media: 'pause',
      call: 'pause',
      notification: 'duck',
    });
  });
});
