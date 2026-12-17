/** One phone-back step. `player` and `queue` are fixed names; dialogs use `dialog:<id>`. */
export interface ViewHistoryMark {
  audio: true;
  /** `home`, `search`, … or `playlist:<id>`. */
  screen: string;
  layers: string[];
}

export type ViewHistoryPlan =
  | { kind: 'seed'; mark: ViewHistoryMark }
  | { kind: 'replace'; mark: ViewHistoryMark }
  | { kind: 'push'; mark: ViewHistoryMark }
  | { kind: 'back'; steps: number; then?: ViewHistoryMark }
  | { kind: 'none' };

export function screenKey(view: string, playlistId: number | null): string {
  return playlistId != null ? `playlist:${playlistId}` : view;
}

export function readViewHistory(state: unknown): ViewHistoryMark | null {
  if (!state || typeof state !== 'object') {
    return null;
  }
  const mark = state as Partial<ViewHistoryMark>;
  if (mark.audio !== true || typeof mark.screen !== 'string' || !Array.isArray(mark.layers)) {
    return null;
  }
  return {
    audio: true,
    screen: mark.screen,
    layers: mark.layers.filter((layer): layer is string => typeof layer === 'string'),
  };
}

/** Keeps the order layers were opened and appends anything that just opened. */
export function desiredLayers(
  input: { player: boolean; queue: boolean; dialog: string | null },
  current: readonly string[],
): string[] {
  const dialog = input.dialog ? `dialog:${input.dialog}` : null;
  const keep = current.filter((layer) => {
    if (layer === 'player') {
      return input.player;
    }
    if (layer === 'queue') {
      return input.queue && input.player;
    }
    if (layer.startsWith('dialog:')) {
      return layer === dialog;
    }
    return false;
  });
  if (input.player && !keep.includes('player')) {
    keep.push('player');
  }
  if (input.player && input.queue && !keep.includes('queue')) {
    keep.push('queue');
  }
  if (dialog && !keep.includes(dialog)) {
    keep.push(dialog);
  }
  return keep;
}

/**
 * Decides how the document history should move.
 * Screen changes push. Leaving an open playlist for the list goes back.
 * Filter edits replace the current entry. Opening a layer pushes; closing one goes back,
 * so the phone back button closes the player, the queue or a dialog before leaving the app.
 */
export function planViewHistory(
  current: ViewHistoryMark | null,
  desired: { screen: string; layers: readonly string[] },
  urlChanged: boolean,
  screenStack: readonly string[],
): ViewHistoryPlan {
  if (!current) {
    return { kind: 'seed', mark: { audio: true, screen: desired.screen, layers: [] } };
  }
  if (current.screen !== desired.screen) {
    const backToPlaylistList =
      current.screen.startsWith('playlist:') &&
      desired.screen === 'playlists' &&
      screenStack[screenStack.length - 2] === 'playlists';
    if (backToPlaylistList) {
      return { kind: 'back', steps: current.layers.length + 1 };
    }
    const next: ViewHistoryMark = { audio: true, screen: desired.screen, layers: [] };
    if (current.layers.length > 0) {
      return { kind: 'back', steps: current.layers.length, then: next };
    }
    return { kind: 'push', mark: next };
  }
  const nextLayers = [...desired.layers];
  if (sameLayers(current.layers, nextLayers)) {
    return urlChanged
      ? { kind: 'replace', mark: { audio: true, screen: current.screen, layers: current.layers } }
      : { kind: 'none' };
  }
  if (isPrefix(current.layers, nextLayers)) {
    return { kind: 'push', mark: { audio: true, screen: current.screen, layers: nextLayers } };
  }
  if (isPrefix(nextLayers, current.layers)) {
    return { kind: 'back', steps: current.layers.length - nextLayers.length };
  }
  return {
    kind: 'back',
    steps: current.layers.length,
    then: { audio: true, screen: current.screen, layers: nextLayers },
  };
}

function sameLayers(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((layer, index) => layer === right[index]);
}

function isPrefix(prefix: readonly string[], full: readonly string[]): boolean {
  return prefix.length <= full.length && prefix.every((layer, index) => layer === full[index]);
}
