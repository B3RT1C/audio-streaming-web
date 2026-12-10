/** Horizontal drag on the open player. A negative distance moves to the next song. */
export function songDragChoice(dx: number, dy: number): 'next' | 'previous' | null {
  if (Math.abs(dx) < 72 || Math.abs(dx) <= Math.abs(dy)) {
    return null;
  }
  return dx < 0 ? 'next' : 'previous';
}
