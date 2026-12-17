import { songDragChoice, songDragOffset, songDragThreshold, songDragTransform } from './song-drag';

describe('song drag', () => {
  it('moves to the next song when the drag goes left', () => {
    expect(songDragChoice(-90, 10)).toBe('next');
  });

  it('moves to the previous song when the drag goes right', () => {
    expect(songDragChoice(90, -8)).toBe('previous');
  });

  it('ignores a short drag and a mostly vertical one', () => {
    expect(songDragChoice(-40, 0)).toBeNull();
    expect(songDragChoice(-80, 90)).toBeNull();
  });

  it('lets the cover travel past half its width before changing song', () => {
    expect(songDragThreshold(400)).toBe(232);
    expect(songDragChoice(-220, 0, songDragThreshold(400))).toBeNull();
    expect(songDragChoice(-240, 0, songDragThreshold(400))).toBe('next');
  });

  it('parks the incoming cover on the opposite side of the drag', () => {
    expect(songDragOffset(-120, 1, 400)).toBe(316);
    expect(songDragOffset(120, -1, 400)).toBe(-316);
    expect(songDragOffset(-436, 1, 400)).toBe(0);
  });

  it('keeps the neighboring cover a full square away even before the stage is measured', () => {
    expect(songDragTransform(0, 0)).toBe('translate3d(0px, 0, 0)');
    expect(songDragTransform(0, -1)).toBe('translate3d(calc(-100% + -36px), 0, 0)');
    expect(songDragTransform(0, 1)).toBe('translate3d(calc(100% + 36px), 0, 0)');
  });
});