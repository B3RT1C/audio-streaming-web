import { songDragChoice } from './song-drag';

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
});