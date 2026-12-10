import { Track } from '../models/track';

const SONG_DIR = 'offline';
const CATALOG_FILE = 'catalog.json';

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function savedSongIds(): Promise<number[]> {
  if (!isDesktopApp()) {
    return [];
  }
  const { exists, readDir, BaseDirectory } = await import('@tauri-apps/plugin-fs');
  if (!(await exists(SONG_DIR, { baseDir: BaseDirectory.AppData }))) {
    return [];
  }
  const entries = await readDir(SONG_DIR, { baseDir: BaseDirectory.AppData });
  return entries
    .map((entry) => Number(entry.name))
    .filter((id) => Number.isInteger(id) && id > 0);
}

export async function saveSongFile(id: number, bytes: ArrayBuffer): Promise<void> {
  const { mkdir, writeFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
  await mkdir(SONG_DIR, { baseDir: BaseDirectory.AppData, recursive: true });
  await writeFile(`${SONG_DIR}/${id}`, new Uint8Array(bytes), { baseDir: BaseDirectory.AppData });
}

export async function removeSongFiles(ids: number[]): Promise<void> {
  const { remove, BaseDirectory } = await import('@tauri-apps/plugin-fs');
  await Promise.all(
    ids.map((id) => remove(`${SONG_DIR}/${id}`, { baseDir: BaseDirectory.AppData }).catch(() => undefined)),
  );
}

/** URL the window can play for a song already stored in the app folder. */
export async function songPlaybackUrl(id: number): Promise<string | null> {
  if (!isDesktopApp()) {
    return null;
  }
  const { exists, BaseDirectory } = await import('@tauri-apps/plugin-fs');
  const relative = `${SONG_DIR}/${id}`;
  if (!(await exists(relative, { baseDir: BaseDirectory.AppData }))) {
    return null;
  }
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const { convertFileSrc } = await import('@tauri-apps/api/core');
  return convertFileSrc(await join(await appDataDir(), relative));
}

export async function rememberCatalog(tracks: readonly Track[]): Promise<void> {
  if (!isDesktopApp()) {
    return;
  }
  const { writeTextFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
  await writeTextFile(CATALOG_FILE, JSON.stringify(tracks), { baseDir: BaseDirectory.AppData });
}

export async function rememberedCatalog(): Promise<Track[] | null> {
  if (!isDesktopApp()) {
    return null;
  }
  try {
    const { readTextFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    const parsed: unknown = JSON.parse(await readTextFile(CATALOG_FILE, { baseDir: BaseDirectory.AppData }));
    return Array.isArray(parsed) ? (parsed as Track[]) : null;
  } catch {
    return null;
  }
}
