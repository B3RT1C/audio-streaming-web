/** Space between the current cover and the one sliding in beside it. */
export const SONG_DRAG_GAP = 36;

/** Horizontal drag on the open player. A negative distance moves to the next song. */
export function songDragChoice(dx: number, dy: number, threshold = 72): 'next' | 'previous' | null {
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy)) {
    return null;
  }
  return dx < 0 ? 'next' : 'previous';
}

/**
 * How far the cover follows the finger before the song changes.
 * A large share of its own width, so it can travel well across the screen.
 */
export function songDragThreshold(width: number): number {
  const size = Number.isFinite(width) && width > 0 ? width : 320;
  return Math.max(200, Math.round(size * 0.58));
}

/** Pixel shift of a cover. `place` is -1 for the previous song and 1 for the next. */
export function songDragOffset(dragX: number, place: -1 | 0 | 1, width: number, gap = SONG_DRAG_GAP): number {
  const size = Number.isFinite(width) && width > 0 ? width : 0;
  return dragX + place * (size + gap);
}

/**
 * Same shift, but the neighbor uses the cover's own width. A measured width of 0
 * used to park it 36px away, so a strip of the other cover sat on top of this one.
 */
export function songDragTransform(dragX: number, place: -1 | 0 | 1, gap = SONG_DRAG_GAP): string {
  const shift = dragX + place * gap;
  if (place === 0) {
    return `translate3d(${shift}px, 0, 0)`;
  }
  return `translate3d(calc(${place * 100}% + ${shift}px), 0, 0)`;
}
